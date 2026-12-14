-- =============================================================================
-- Migration: Campos de controle operacional na tabela supply_orders
-- para a Planilha de Controle de Ordens e Processos (inspirada na planilha
-- interna de acompanhamento de ordens, prazos, entregas e atestos).
-- =============================================================================

ALTER TABLE public.supply_orders
  ADD COLUMN IF NOT EXISTS delivery_deadline_date date,
  ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'PENDENTE',
  ADD COLUMN IF NOT EXISTS process_situation text NOT NULL DEFAULT 'AGUARDANDO_ATESTO',
  ADD COLUMN IF NOT EXISTS remaining_quantity_note text,
  ADD COLUMN IF NOT EXISTS protocol_conference text,
  ADD COLUMN IF NOT EXISTS control_notes text,
  ADD COLUMN IF NOT EXISTS authorized_by text;

ALTER TABLE public.supply_orders
  DROP CONSTRAINT IF EXISTS supply_orders_delivery_status_check,
  ADD CONSTRAINT supply_orders_delivery_status_check CHECK (
    delivery_status IN ('PENDENTE', 'PARCIAL', 'ENTREGUE', 'CANCELADO')
  );

ALTER TABLE public.supply_orders
  DROP CONSTRAINT IF EXISTS supply_orders_process_situation_check,
  ADD CONSTRAINT supply_orders_process_situation_check CHECK (
    process_situation IN (
      'AGUARDANDO_ATESTO',
      'ATESTADO_E_ASSINADO',
      'SOMENTE_ATESTADO',
      'FALTA_ATESTO_OU_ASSINATURA',
      'NAO_DESCEU_FINANCEIRO',
      'CANCELADO_DEVOLVIDO'
    )
  );

-- Sincroniza registros já entregues ou cancelados no campo status existente
UPDATE public.supply_orders
   SET delivery_status = 'ENTREGUE'
 WHERE status = 'ENTREGUE' AND delivery_status = 'PENDENTE';

UPDATE public.supply_orders
   SET delivery_status = 'CANCELADO',
       process_situation = 'CANCELADO_DEVOLVIDO'
 WHERE status = 'CANCELADA' AND delivery_status = 'PENDENTE';
