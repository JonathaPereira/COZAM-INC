import { Router } from 'express';
import { z } from 'zod';
import {
  CONTROL_DELIVERY_STATUSES,
  CONTROL_PROCESS_SITUATIONS,
  type ControlActionStatus,
  type ControlDeliveryStatus,
  type ControlProcessSituation,
  type ControlSheetResponse,
  type ControlSheetRow,
} from '@cozam/shared';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { getPool } from '../db/pool.js';
import { runInTransaction } from '../db/transaction.js';
import { AppError } from '../middleware/errors.js';

export const controlSheetRouter = Router();

const patchControlSheetSchema = z.object({
  delivery_deadline_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de prazo inválida (use AAAA-MM-DD).')
    .nullable()
    .optional(),
  delivery_status: z.enum(CONTROL_DELIVERY_STATUSES).optional(),
  process_situation: z.enum(CONTROL_PROCESS_SITUATIONS).optional(),
  remaining_quantity_note: z.string().trim().max(500).nullable().optional(),
  protocol_conference: z.string().trim().max(300).nullable().optional(),
  control_notes: z.string().trim().max(1000).nullable().optional(),
  authorized_by: z.string().trim().max(150).nullable().optional(),
});

/**
 * Extrai o número sequencial de uma OF (ex: "OF 012/2026" -> 12, "3" -> 3)
 * para ordenação numérica verdadeira (1, 2, 3, ..., 10, 11).
 */
function extractOrderSequence(ofNumber: string | null | undefined): number {
  if (!ofNumber) return 0;
  const match = String(ofNumber).match(/(\d+)/);
  if (!match) return 0;
  const parsed = parseInt(match[1], 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Calcula data limite estimada quando delivery_deadline_date não foi definida manualmente,
 * usando o prazo em dias do contrato ou o número de dias informado em delivery_deadline (ex: "15 DIAS CORRIDOS").
 */
function computeDeadlineDate(
  issueDate: string | Date | null,
  explicitDeadlineDate: string | Date | null,
  contractDeadlineDays: number | null,
  deadlineText: string | null
): string | null {
  if (explicitDeadlineDate) {
    return typeof explicitDeadlineDate === 'string'
      ? explicitDeadlineDate.slice(0, 10)
      : explicitDeadlineDate.toISOString().slice(0, 10);
  }
  if (!issueDate) return null;
  const baseStr = typeof issueDate === 'string' ? issueDate.slice(0, 10) : issueDate.toISOString().slice(0, 10);
  const base = new Date(`${baseStr}T12:00:00Z`);
  if (Number.isNaN(base.getTime())) return null;

  let days = Number(contractDeadlineDays || 0);
  if (!days || Number.isNaN(days)) {
    const match = String(deadlineText || '').match(/(\d+)/);
    days = match ? parseInt(match[1], 10) : 15;
  }
  if (Number.isNaN(days) || days <= 0) days = 15;

  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function normalizeDateStr(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val.slice(0, 10);
  return val.toISOString().slice(0, 10);
}

controlSheetRouter.get('/control-sheet', authenticate, requirePermission('processes.view'), async (req, res, next) => {
  try {
    const pool = getPool();
    const yearParam = typeof req.query.year === 'string' ? req.query.year.trim() : '';
    const municipality = typeof req.query.municipality === 'string' ? req.query.municipality.trim() : '';
    const supplierId = typeof req.query.supplier_id === 'string' ? req.query.supplier_id.trim() : '';
    const deliveryStatus = typeof req.query.delivery_status === 'string' ? req.query.delivery_status.trim() : '';
    const processSituation = typeof req.query.process_situation === 'string' ? req.query.process_situation.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const where: string[] = ['1=1'];
    const params: any[] = [];

    if (yearParam && /^\d{4}$/.test(yearParam)) {
      params.push(Number(yearParam));
      where.push(`extract(year from so.issue_date)::int = $${params.length}`);
    }
    if (supplierId) {
      params.push(supplierId);
      where.push(`so.supplier_id = $${params.length}`);
    }
    if (municipality) {
      params.push(`%${municipality}%`);
      where.push(
        `(coalesce(so.municipality, d.name, '') ilike $${params.length} or exists (select 1 from public.invoices i where i.supply_order_id = so.id and i.municipality ilike $${params.length}))`
      );
    }
    if (deliveryStatus) {
      params.push(deliveryStatus);
      where.push(`so.delivery_status = $${params.length}`);
    }
    if (processSituation) {
      params.push(processSituation);
      where.push(`so.process_situation = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      where.push(`(
        so.of_number ilike $${params.length}
        or ap.process_number ilike $${params.length}
        or s.name ilike $${params.length}
        or coalesce(so.municipality, d.name, '') ilike $${params.length}
        or coalesce(so.control_notes, so.notes, '') ilike $${params.length}
        or coalesce(so.remaining_quantity_note, '') ilike $${params.length}
        or coalesce(so.protocol_conference, '') ilike $${params.length}
        or exists (
          select 1 from public.invoices i
          where i.supply_order_id = so.id and i.cancelled_at is null and i.invoice_number ilike $${params.length}
        )
      )`);
    }

    const [result, yearsRes] = await Promise.all([
      pool.query(
        `select
            so.id,
            so.of_number,
            so.issue_date,
            extract(year from so.issue_date)::int as order_year,
            so.delivery_deadline as delivery_deadline_text,
            so.delivery_deadline_date,
            so.total_value,
            so.status as order_status,
            so.delivery_status,
            so.process_situation,
            so.remaining_quantity_note,
            so.protocol_conference,
            coalesce(so.control_notes, so.notes) as control_notes,
            so.authorized_by,
            so.empenho_number,
            coalesce(
              nullif(trim(so.municipality), ''),
              nullif(trim(d.name), ''),
              (select string_agg(distinct i.municipality, ', ') from public.invoices i where i.supply_order_id = so.id and i.cancelled_at is null and i.municipality is not null and trim(i.municipality) <> '')
            ) as resolved_municipality,
            so.supplier_id,
            s.name as supplier_name,
            so.process_id,
            ap.process_number,
            ap.status as process_status,
            so.contract_id,
            c.contract_number,
            c.delivery_deadline_days as contract_delivery_deadline_days,
            pp.bidding_number as procurement_bidding_number,
            (select count(*)::int from public.invoices i where i.supply_order_id = so.id and i.cancelled_at is null) as invoices_count,
            (select coalesce(sum(i.amount), 0) from public.invoices i where i.supply_order_id = so.id and i.cancelled_at is null) as invoices_total,
            (select coalesce(sum(p.amount), 0)
               from public.payments p
               join public.invoices i on i.id = p.invoice_id
              where i.supply_order_id = so.id and i.cancelled_at is null and p.status = 'VALIDO') as paid_total,
            (select string_agg(i.invoice_number, ', ' order by i.issue_date asc nulls last, i.created_at asc)
               from public.invoices i
              where i.supply_order_id = so.id and i.cancelled_at is null) as invoice_numbers,
            (select max(i.issue_date)
               from public.invoices i
              where i.supply_order_id = so.id and i.cancelled_at is null) as latest_invoice_date,
            (select count(*)::int from public.supply_order_items soi where soi.supply_order_id = so.id) as items_count,
            (select coalesce(sum(soi.quantity), 0) from public.supply_order_items soi where soi.supply_order_id = so.id) as items_total_qty,
            (select coalesce(sum(coalesce(soi.delivered_quantity, 0)), 0) from public.supply_order_items soi where soi.supply_order_id = so.id) as items_delivered_qty
          from public.supply_orders so
          join public.suppliers s on s.id = so.supplier_id
          join public.administrative_processes ap on ap.id = so.process_id
          left join public.contracts c on c.id = so.contract_id
          left join public.procurement_processes pp on pp.id = c.procurement_id
          left join public.destinations d on d.id = so.destination_id
         where ${where.join(' and ')}
         order by extract(year from so.issue_date) desc, so.issue_date asc, so.created_at asc`,
        params
      ),
      pool.query(
        `select distinct extract(year from issue_date)::int as y
           from public.supply_orders
          where issue_date is not null
          order by y desc`
      ),
    ]);

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(`${todayStr}T12:00:00Z`).getTime();

    const rows: ControlSheetRow[] = result.rows.map((r) => {
      const issueDate = normalizeDateStr(r.issue_date) || todayStr;
      const explicitDeadline = normalizeDateStr(r.delivery_deadline_date);
      const computedDeadline = computeDeadlineDate(
        issueDate,
        explicitDeadline,
        r.contract_delivery_deadline_days !== null ? Number(r.contract_delivery_deadline_days) : null,
        r.delivery_deadline_text
      );

      let daysUntilDeadline: number | null = null;
      if (computedDeadline) {
        const deadlineMs = new Date(`${computedDeadline}T12:00:00Z`).getTime();
        daysUntilDeadline = Math.round((deadlineMs - todayMs) / (1000 * 60 * 60 * 24));
      }

      const orderStatus = r.order_status || 'CONFIRMADA';
      const deliveryStatusVal: ControlDeliveryStatus =
        orderStatus === 'CANCELADA'
          ? 'CANCELADO'
          : (r.delivery_status as ControlDeliveryStatus) || 'PENDENTE';

      const processSituationVal: ControlProcessSituation =
        orderStatus === 'CANCELADA' && r.process_situation === 'AGUARDANDO_ATESTO'
          ? 'CANCELADO_DEVOLVIDO'
          : (r.process_situation as ControlProcessSituation) || 'AGUARDANDO_ATESTO';

      let actionStatus: ControlActionStatus = 'NO_PRAZO';
      if (deliveryStatusVal === 'CANCELADO' || orderStatus === 'CANCELADA') {
        actionStatus = 'CANCELADO';
      } else if (deliveryStatusVal === 'ENTREGUE') {
        actionStatus = 'ENTREGUE';
      } else if (daysUntilDeadline !== null && daysUntilDeadline < 0) {
        actionStatus = 'COBRAR';
      }

      const totalValue = r.total_value !== null ? Number(r.total_value) : null;
      const invoicesTotal = Number(r.invoices_total || 0);
      const paidTotal = Number(r.paid_total || 0);
      const remainingValue = totalValue !== null ? Math.max(0, Number((totalValue - invoicesTotal).toFixed(2))) : null;

      const itemsTotalQty = Number(r.items_total_qty || 0);
      const itemsDeliveredQty = Number(r.items_delivered_qty || 0);
      const itemsRemainingQty = Math.max(0, Number((itemsTotalQty - itemsDeliveredQty).toFixed(3)));

      return {
        id: r.id,
        of_number: r.of_number,
        order_sequence: extractOrderSequence(r.of_number),
        order_year: Number(r.order_year || new Date().getFullYear()),
        issue_date: issueDate,
        delivery_deadline_date: explicitDeadline,
        computed_deadline_date: computedDeadline,
        delivery_deadline_text: r.delivery_deadline_text || null,
        municipality: r.resolved_municipality || null,
        supplier_id: r.supplier_id,
        supplier_name: r.supplier_name,
        process_id: r.process_id,
        process_number: r.process_number,
        process_status: r.process_status,
        contract_id: r.contract_id || null,
        contract_number: r.contract_number || null,
        procurement_bidding_number: r.procurement_bidding_number || null,
        total_value: totalValue,
        invoices_count: Number(r.invoices_count || 0),
        invoices_total: invoicesTotal,
        paid_total: paidTotal,
        remaining_value: remainingValue,
        invoice_numbers: r.invoice_numbers || null,
        latest_invoice_date: normalizeDateStr(r.latest_invoice_date),
        items_count: Number(r.items_count || 0),
        items_total_qty: itemsTotalQty,
        items_delivered_qty: itemsDeliveredQty,
        items_remaining_qty: itemsRemainingQty,
        order_status: orderStatus,
        delivery_status: deliveryStatusVal,
        process_situation: processSituationVal,
        remaining_quantity_note: r.remaining_quantity_note || null,
        protocol_conference: r.protocol_conference || null,
        control_notes: r.control_notes || null,
        authorized_by: r.authorized_by || null,
        empenho_number: r.empenho_number || null,
        action_status: actionStatus,
        days_until_deadline: daysUntilDeadline,
      };
    });

    // Ordenação padrão: ano descrescente e número sequencial da ordem crescente (1, 2, 3...)
    rows.sort((a, b) => {
      if (a.order_year !== b.order_year) return b.order_year - a.order_year;
      if (a.order_sequence !== b.order_sequence) return a.order_sequence - b.order_sequence;
      return a.of_number.localeCompare(b.of_number, 'pt-BR', { numeric: true });
    });

    const summary = {
      total_orders: rows.length,
      to_charge_count: rows.filter((r) => r.action_status === 'COBRAR').length,
      partial_count: rows.filter((r) => r.delivery_status === 'PARCIAL').length,
      delivered_count: rows.filter((r) => r.delivery_status === 'ENTREGUE').length,
      cancelled_count: rows.filter((r) => r.delivery_status === 'CANCELADO').length,
      total_value: Number(rows.reduce((acc, r) => acc + (r.total_value || 0), 0).toFixed(2)),
      invoiced_value: Number(rows.reduce((acc, r) => acc + r.invoices_total, 0).toFixed(2)),
      remaining_value: Number(rows.reduce((acc, r) => acc + (r.remaining_value || 0), 0).toFixed(2)),
    };

    const payload: ControlSheetResponse = {
      rows,
      summary,
      years: yearsRes.rows.map((r) => Number(r.y)).filter((y) => !Number.isNaN(y)),
    };

    res.json(payload);
  } catch (err) {
    next(err);
  }
});

controlSheetRouter.patch(
  '/control-sheet/:id',
  authenticate,
  requirePermission('supply_orders.write'),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const parsed = patchControlSheetSchema.parse(req.body);

      const fields: string[] = [];
      const values: any[] = [];

      const pushField = (column: string, value: any) => {
        values.push(value);
        fields.push(`${column} = $${values.length}`);
      };

      if (parsed.delivery_deadline_date !== undefined) {
        pushField('delivery_deadline_date', parsed.delivery_deadline_date);
      }
      if (parsed.delivery_status !== undefined) {
        pushField('delivery_status', parsed.delivery_status);
      }
      if (parsed.process_situation !== undefined) {
        pushField('process_situation', parsed.process_situation);
      }
      if (parsed.remaining_quantity_note !== undefined) {
        pushField('remaining_quantity_note', parsed.remaining_quantity_note || null);
      }
      if (parsed.protocol_conference !== undefined) {
        pushField('protocol_conference', parsed.protocol_conference || null);
      }
      if (parsed.control_notes !== undefined) {
        pushField('control_notes', parsed.control_notes || null);
      }
      if (parsed.authorized_by !== undefined) {
        pushField('authorized_by', parsed.authorized_by || null);
      }

      if (fields.length === 0) {
        throw new AppError('Nenhum campo informado para atualização.', { code: 'DADOS_INVALIDOS', status: 400 });
      }

      const updated = await runInTransaction(
        { actorId: req.user!.id, requestId: req.requestId },
        async (client) => {
          values.push(id);
          const result = await client.query(
            `update public.supply_orders
                set ${fields.join(', ')},
                    updated_at = now()
              where id = $${values.length}
              returning id, delivery_deadline_date, delivery_status, process_situation,
                        remaining_quantity_note, protocol_conference, control_notes, authorized_by`,
            values
          );

          if (result.rowCount === 0) {
            throw new AppError('Ordem de Fornecimento não encontrada.', { code: 'NAO_ENCONTRADO', status: 404 });
          }

          return result.rows[0] as Record<string, any>;
        }
      );

      res.json({
        ...updated,
        delivery_deadline_date: normalizeDateStr(updated.delivery_deadline_date),
      });
    } catch (err) {
      next(err);
    }
  }
);
