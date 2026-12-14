import ExcelJS from 'exceljs';
import {
  CONTROL_DELIVERY_LABELS,
  CONTROL_PROCESS_SITUATION_LABELS,
  formatDateBR,
  type ControlProcessSituation,
  type ControlSheetRow,
} from '@cozam/shared';
import { BRAND } from '../../config/brand.js';

const SITUATION_FILL_ARGB: Record<ControlProcessSituation, { bg: string; fg: string }> = {
  ATESTADO_E_ASSINADO: { bg: 'FFD1FAE5', fg: 'FF065F46' },
  SOMENTE_ATESTADO: { bg: 'FFE0F2FE', fg: 'FF075985' },
  FALTA_ATESTO_OU_ASSINATURA: { bg: 'FFFEF3C7', fg: 'FF92400E' },
  NAO_DESCEU_FINANCEIRO: { bg: 'FFFFEDD5', fg: 'FF9A3412' },
  AGUARDANDO_ATESTO: { bg: 'FFF1F5F9', fg: 'FF334155' },
  CANCELADO_DEVOLVIDO: { bg: 'FFFFE4E6', fg: 'FF9F1239' },
};

const ACTION_LABELS: Record<ControlSheetRow['action_status'], string> = {
  ENTREGUE: 'Entregue',
  COBRAR: 'Cobrar',
  NO_PRAZO: 'No Prazo',
  CANCELADO: 'Cancelado',
};

function formatRemainingText(row: ControlSheetRow): string {
  const parts: string[] = [];
  if (row.items_count > 0) {
    parts.push(
      `${row.items_remaining_qty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} / ${row.items_total_qty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} itens`
    );
  }
  if (row.remaining_value !== null && row.total_value !== null) {
    const val = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(row.remaining_value);
    parts.push(`Saldo: ${val}`);
  }
  if (row.remaining_quantity_note) {
    parts.push(row.remaining_quantity_note);
  }
  return parts.join(' | ') || '-';
}

export async function exportControlSheetToExcel(rows: ControlSheetRow[], filterDescription?: string): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = BRAND.acronym;
  workbook.created = new Date();

  // =========================================================================
  // ABA 1: CONTROLE DE ORDENS
  // =========================================================================
  const ordersSheet = workbook.addWorksheet('CONTROLE DE ORDENS', {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
  });

  ordersSheet.addRow([`${BRAND.name} — PLANILHA DE CONTROLE DE ORDENS`]);
  ordersSheet.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF258900' } };

  ordersSheet.addRow([
    `Gerado em ${new Date().toLocaleString('pt-BR')}${filterDescription ? `  |  ${filterDescription}` : ''}`,
  ]);
  ordersSheet.getRow(2).font = { italic: true, size: 9, color: { argb: 'FF64748B' } };
  ordersSheet.addRow([]);

  const ordersHeader = ordersSheet.addRow([
    'ORDEM (OF)',
    'MUNICÍPIO',
    'EMPRESA',
    'EMISSÃO OF',
    'PRAZO FINAL DA ORDEM',
    'STATUS',
    'ENTREGA',
    'VALOR DA ORDEM',
    'VALOR FATURADO',
    'SALDO RESTANTE (R$)',
    'QUANTITATIVO RESTANTE',
    'OBS',
  ]);
  ordersHeader.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  ordersHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  ordersHeader.alignment = { vertical: 'middle', horizontal: 'center' };
  ordersHeader.height = 24;

  for (const r of rows) {
    const row = ordersSheet.addRow([
      r.of_number,
      r.municipality || '-',
      r.supplier_name,
      formatDateBR(r.issue_date),
      r.computed_deadline_date ? formatDateBR(r.computed_deadline_date) : '-',
      ACTION_LABELS[r.action_status],
      CONTROL_DELIVERY_LABELS[r.delivery_status] || r.delivery_status,
      r.total_value ?? 0,
      r.invoices_total ?? 0,
      r.remaining_value ?? 0,
      formatRemainingText(r),
      r.control_notes || '',
    ]);

    // Formatação monetária
    [8, 9, 10].forEach((colIdx) => {
      const cell = row.getCell(colIdx);
      cell.numFmt = '"R$" #,##0.00;[Red]-"R$" #,##0.00;"R$" 0.00';
      cell.alignment = { horizontal: 'right' };
    });

    // Destaque visual na coluna Status (Cobrar / Entregue)
    const statusCell = row.getCell(6);
    statusCell.alignment = { horizontal: 'center' };
    if (r.action_status === 'COBRAR') {
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE4E6' } };
      statusCell.font = { bold: true, color: { argb: 'FF9F1239' } };
    } else if (r.action_status === 'ENTREGUE') {
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
      statusCell.font = { bold: true, color: { argb: 'FF065F46' } };
    } else if (r.action_status === 'NO_PRAZO') {
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } };
      statusCell.font = { bold: true, color: { argb: 'FF075985' } };
    }

    // Destaque na coluna Entrega
    const deliveryCell = row.getCell(7);
    deliveryCell.alignment = { horizontal: 'center' };
    if (r.delivery_status === 'PARCIAL') {
      deliveryCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      deliveryCell.font = { bold: true, color: { argb: 'FF92400E' } };
    }
  }

  // Linha de Totais
  const totalOf = rows.reduce((acc, r) => acc + (r.total_value || 0), 0);
  const totalInv = rows.reduce((acc, r) => acc + (r.invoices_total || 0), 0);
  const totalRem = rows.reduce((acc, r) => acc + (r.remaining_value || 0), 0);
  const totalsRow = ordersSheet.addRow([
    'TOTAL GERAL',
    `${rows.length} ordem(ns)`,
    '',
    '',
    '',
    '',
    '',
    totalOf,
    totalInv,
    totalRem,
    '',
    '',
  ]);
  totalsRow.font = { bold: true };
  totalsRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  [8, 9, 10].forEach((colIdx) => {
    const cell = totalsRow.getCell(colIdx);
    cell.numFmt = '"R$" #,##0.00;[Red]-"R$" #,##0.00;"R$" 0.00';
    cell.alignment = { horizontal: 'right' };
  });

  ordersSheet.columns = [
    { width: 16 },
    { width: 22 },
    { width: 28 },
    { width: 13 },
    { width: 18 },
    { width: 14 },
    { width: 14 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 32 },
    { width: 36 },
  ];

  // =========================================================================
  // ABA 2: CONTROLE DE PROCESSOS & NFs (inspirada em LICITAÇÃO 2026)
  // =========================================================================
  const procSheet = workbook.addWorksheet('CONTROLE DE PROCESSOS', {
    views: [{ state: 'frozen', ySplit: 6, showGridLines: true }],
  });

  // Legenda colorida no topo (espelhando a planilha de referência)
  const legendItems: ControlProcessSituation[] = [
    'ATESTADO_E_ASSINADO',
    'SOMENTE_ATESTADO',
    'FALTA_ATESTO_OU_ASSINATURA',
    'NAO_DESCEU_FINANCEIRO',
    'CANCELADO_DEVOLVIDO',
  ];
  procSheet.addRow([`${BRAND.name} — CONTROLE DE PROCESSOS, NFs E ATESTOS`]);
  procSheet.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF258900' } };

  const legendRow = procSheet.addRow(legendItems.map((s) => CONTROL_PROCESS_SITUATION_LABELS[s]));
  legendItems.forEach((s, idx) => {
    const cell = legendRow.getCell(idx + 1);
    const colors = SITUATION_FILL_ARGB[s];
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors.bg } };
    cell.font = { bold: true, size: 9, color: { argb: colors.fg } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  legendRow.height = 20;

  procSheet.addRow([]);
  procSheet.addRow([]);
  procSheet.addRow([]);

  const procHeader = procSheet.addRow([
    'Nº DE PROC.',
    'ORDEM (OF)',
    'EMPRESA',
    'NOTA FISCAL',
    'EMISSÃO NF',
    'MUNICÍPIO',
    'VALOR (OF)',
    'VALOR FATURADO (NF)',
    'SITUAÇÃO',
    'ENTREGA',
    'CONFERÊNCIA NO PROTOCOLO',
    'OBSERVAÇÕES',
  ]);
  procHeader.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  procHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF258900' } };
  procHeader.alignment = { vertical: 'middle', horizontal: 'center' };
  procHeader.height = 24;

  for (const r of rows) {
    const row = procSheet.addRow([
      r.process_number,
      r.of_number,
      r.supplier_name,
      r.invoice_numbers || '-',
      r.latest_invoice_date ? formatDateBR(r.latest_invoice_date) : '-',
      r.municipality || '-',
      r.total_value ?? 0,
      r.invoices_total ?? 0,
      CONTROL_PROCESS_SITUATION_LABELS[r.process_situation] || r.process_situation,
      CONTROL_DELIVERY_LABELS[r.delivery_status] || r.delivery_status,
      r.protocol_conference || '',
      r.control_notes || '',
    ]);

    [7, 8].forEach((colIdx) => {
      const cell = row.getCell(colIdx);
      cell.numFmt = '"R$" #,##0.00;[Red]-"R$" #,##0.00;"R$" 0.00';
      cell.alignment = { horizontal: 'right' };
    });

    const sitCell = row.getCell(9);
    const sitColors = SITUATION_FILL_ARGB[r.process_situation] || SITUATION_FILL_ARGB.AGUARDANDO_ATESTO;
    sitCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sitColors.bg } };
    sitCell.font = { bold: true, color: { argb: sitColors.fg } };
    sitCell.alignment = { horizontal: 'center' };
  }

  procSheet.columns = [
    { width: 18 },
    { width: 16 },
    { width: 28 },
    { width: 18 },
    { width: 14 },
    { width: 22 },
    { width: 18 },
    { width: 20 },
    { width: 30 },
    { width: 14 },
    { width: 26 },
    { width: 36 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `controle_ordens_processos_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
