import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileSpreadsheet,
  Search,
  Download,
  ArrowUpDown,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Package,
  Calendar,
  ExternalLink,
  RefreshCw,
  Filter,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  CONTROL_DELIVERY_LABELS,
  CONTROL_DELIVERY_STATUSES,
  CONTROL_PROCESS_SITUATION_LABELS,
  CONTROL_PROCESS_SITUATIONS,
  formatBRL,
  formatDateBR,
  type ControlDeliveryStatus,
  type ControlProcessSituation,
  type ControlSheetResponse,
  type ControlSheetRow,
  type Supplier,
} from '@cozam/shared';
import { api, getErrorMessage } from '../../lib/api.js';
import { useAuth } from '../../contexts/AuthContext.js';
import { exportControlSheetToExcel } from '../../lib/export/controlSheetExcel.js';

type SheetTab = 'ordens' | 'processos';
type SortOption = 'seq_asc' | 'seq_desc' | 'deadline_asc' | 'value_desc' | 'municipality_asc';

const SITUATION_BADGE_STYLES: Record<
  ControlProcessSituation,
  { pill: string; dot: string; rowAccent: string }
> = {
  ATESTADO_E_ASSINADO: {
    pill: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    dot: 'bg-emerald-500',
    rowAccent: 'border-l-4 border-l-emerald-500',
  },
  SOMENTE_ATESTADO: {
    pill: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
    dot: 'bg-sky-500',
    rowAccent: 'border-l-4 border-l-sky-500',
  },
  FALTA_ATESTO_OU_ASSINATURA: {
    pill: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    dot: 'bg-amber-500',
    rowAccent: 'border-l-4 border-l-amber-500',
  },
  NAO_DESCEU_FINANCEIRO: {
    pill: 'bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
    dot: 'bg-orange-500',
    rowAccent: 'border-l-4 border-l-orange-500',
  },
  AGUARDANDO_ATESTO: {
    pill: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dot: 'bg-slate-400',
    rowAccent: 'border-l-4 border-l-slate-300 dark:border-l-slate-700',
  },
  CANCELADO_DEVOLVIDO: {
    pill: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
    dot: 'bg-rose-500',
    rowAccent: 'border-l-4 border-l-rose-500',
  },
};

const DELIVERY_SELECT_STYLES: Record<ControlDeliveryStatus, string> = {
  PENDENTE:
    'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600',
  PARCIAL:
    'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700',
  ENTREGUE:
    'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700',
  CANCELADO:
    'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-700',
};

function InlineTextCell({
  value,
  placeholder,
  disabled,
  onSave,
}: {
  value: string | null;
  placeholder: string;
  disabled: boolean;
  onSave: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value || '');
  const [editing, setEditing] = useState(false);

  React.useEffect(() => {
    if (!editing) {
      setDraft(value || '');
    }
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed !== (value || '').trim()) {
      onSave(trimmed);
    }
  };

  if (disabled) {
    return (
      <span className="text-xs text-slate-600 dark:text-slate-300">
        {value || <span className="text-slate-400 dark:text-slate-500">—</span>}
      </span>
    );
  }

  if (editing) {
    return (
      <input
        type="text"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setDraft(value || '');
            setEditing(false);
          }
        }}
        placeholder={placeholder}
        className="w-full min-w-[140px] px-2 py-1 text-xs rounded-md border border-emerald-500 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title="Clique para editar"
      className="w-full text-left px-2 py-1 rounded-md text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 cursor-text"
    >
      {value ? (
        <span className="line-clamp-2">{value}</span>
      ) : (
        <span className="text-slate-400 dark:text-slate-500 italic">{placeholder}</span>
      )}
    </button>
  );
}

export function PlanilhaControlePage() {
  const { can } = useAuth();
  const canEdit = can('supply_orders.write');
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<SheetTab>('ordens');
  const [search, setSearch] = useState('');
  const [year, setYear] = useState('');
  const [municipality, setMunicipality] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [deliveryStatus, setDeliveryStatus] = useState('');
  const [processSituation, setProcessSituation] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('seq_asc');
  const [exporting, setExporting] = useState(false);

  const { data: suppliers = [] } = useQuery<Supplier[]>({
    queryKey: ['suppliers-control-sheet'],
    queryFn: () => api.get<Supplier[]>('/suppliers'),
  });

  const { data: municipalitiesData } = useQuery({
    queryKey: ['municipalities-control-sheet'],
    queryFn: () => api.get<{ municipalities: string[] }>('/invoices/municipalities'),
  });

  const queryKey = ['control-sheet', year, municipality, supplierId, deliveryStatus, processSituation, search];

  const { data, isLoading, isFetching, refetch } = useQuery<ControlSheetResponse>({
    queryKey,
    queryFn: () =>
      api.get<ControlSheetResponse>('/control-sheet', {
        year,
        municipality,
        supplier_id: supplierId,
        delivery_status: deliveryStatus,
        process_situation: processSituation,
        search,
      }),
  });

  const patchMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Record<string, any> }) =>
      api.patch(`/control-sheet/${id}`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['control-sheet'] });
      toast.success('Planilha atualizada!');
    },
    onError: (err) => {
      toast.error(getErrorMessage(err));
    },
  });

  const updateField = (id: string, payload: Record<string, any>) => {
    patchMutation.mutate({ id, payload });
  };

  const sortedRows = useMemo(() => {
    const list = [...(data?.rows || [])];
    list.sort((a, b) => {
      if (sortBy === 'seq_asc') {
        if (a.order_year !== b.order_year) return b.order_year - a.order_year;
        if (a.order_sequence !== b.order_sequence) return a.order_sequence - b.order_sequence;
        return a.of_number.localeCompare(b.of_number, 'pt-BR', { numeric: true });
      }
      if (sortBy === 'seq_desc') {
        if (a.order_year !== b.order_year) return b.order_year - a.order_year;
        if (a.order_sequence !== b.order_sequence) return b.order_sequence - a.order_sequence;
        return b.of_number.localeCompare(a.of_number, 'pt-BR', { numeric: true });
      }
      if (sortBy === 'deadline_asc') {
        const da = a.computed_deadline_date || '9999-12-31';
        const db = b.computed_deadline_date || '9999-12-31';
        return da.localeCompare(db);
      }
      if (sortBy === 'value_desc') {
        return (b.total_value || 0) - (a.total_value || 0);
      }
      if (sortBy === 'municipality_asc') {
        return (a.municipality || 'ZZZ').localeCompare(b.municipality || 'ZZZ', 'pt-BR');
      }
      return 0;
    });
    return list;
  }, [data?.rows, sortBy]);

  const municipalitiesList = useMemo(() => {
    const fromRows = (data?.rows || []).map((r) => r.municipality).filter(Boolean) as string[];
    const fromApi = municipalitiesData?.municipalities || [];
    return Array.from(
      new Set(['Santana do Mundaú', 'Branquinha', 'União dos Palmares', 'Carneiros', ...fromApi, ...fromRows])
    ).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [data?.rows, municipalitiesData]);

  const hasFilters = Boolean(search || year || municipality || supplierId || deliveryStatus || processSituation);

  const clearFilters = () => {
    setSearch('');
    setYear('');
    setMunicipality('');
    setSupplierId('');
    setDeliveryStatus('');
    setProcessSituation('');
  };

  const handleExportExcel = async () => {
    if (sortedRows.length === 0) {
      toast.error('Não há registros para exportar.');
      return;
    }
    setExporting(true);
    try {
      const parts: string[] = [];
      if (year) parts.push(`Ano: ${year}`);
      if (municipality) parts.push(`Município: ${municipality}`);
      if (deliveryStatus) parts.push(`Entrega: ${CONTROL_DELIVERY_LABELS[deliveryStatus as ControlDeliveryStatus]}`);
      if (processSituation)
        parts.push(`Situação: ${CONTROL_PROCESS_SITUATION_LABELS[processSituation as ControlProcessSituation]}`);
      await exportControlSheetToExcel(sortedRows, parts.join(' • '));
      toast.success('Planilha Excel gerada com sucesso!');
    } catch {
      toast.error('Erro ao gerar planilha Excel.');
    } finally {
      setExporting(false);
    }
  };

  const summary = data?.summary;

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight font-heading flex items-center gap-2.5">
            <FileSpreadsheet className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
            Planilha de Controle de Ordens &amp; Processos
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Alimentada automaticamente pelas Ordens de Fornecimento, Contratos e Notas Fiscais do sistema.
            {canEdit && ' Clique nas células editáveis para atualizar status, prazos e observações em tempo real.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting || sortedRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-bold transition-colors shadow-xs disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Gerando Excel...' : 'Exportar Planilha (.xlsx)'}
          </button>
        </div>
      </div>

      {/* KPIs Resumidos */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-2xs font-bold uppercase text-slate-500 dark:text-slate-400">Ordens na Planilha</span>
          <p className="text-xl font-extrabold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
            {summary?.total_orders ?? 0}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60">
          <span className="text-2xs font-bold uppercase text-rose-700 dark:text-rose-400 flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" /> Cobrar (Atrasadas)
          </span>
          <p className="text-xl font-extrabold text-rose-700 dark:text-rose-300 mt-0.5 tabular-nums">
            {summary?.to_charge_count ?? 0}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60">
          <span className="text-2xs font-bold uppercase text-amber-700 dark:text-amber-400 flex items-center gap-1">
            <Package className="w-3 h-3" /> Entrega Parcial
          </span>
          <p className="text-xl font-extrabold text-amber-700 dark:text-amber-300 mt-0.5 tabular-nums">
            {summary?.partial_count ?? 0}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60">
          <span className="text-2xs font-bold uppercase text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" /> Entregues
          </span>
          <p className="text-xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5 tabular-nums">
            {summary?.delivered_count ?? 0}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-2xs font-bold uppercase text-slate-500 dark:text-slate-400">Valor Total (OFs)</span>
          <p className="text-base font-extrabold text-slate-900 dark:text-slate-100 mt-1 tabular-nums truncate">
            {formatBRL(summary?.total_value ?? 0)}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-2xs font-bold uppercase text-indigo-600 dark:text-indigo-400">Saldo Restante</span>
          <p className="text-base font-extrabold text-indigo-700 dark:text-indigo-300 mt-1 tabular-nums truncate">
            {formatBRL(summary?.remaining_value ?? 0)}
          </p>
        </div>
      </div>

      {/* Legenda de Situação do Processo (clicável para filtrar) */}
      <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
        <span className="text-2xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1 flex items-center gap-1">
          <Filter className="w-3 h-3" /> Legenda / Filtrar Situação:
        </span>
        {CONTROL_PROCESS_SITUATIONS.map((sit) => {
          const isSelected = processSituation === sit;
          const style = SITUATION_BADGE_STYLES[sit];
          return (
            <button
              key={sit}
              type="button"
              onClick={() => setProcessSituation(isSelected ? '' : sit)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-2xs font-bold border transition-all cursor-pointer ${
                style.pill
              } ${isSelected ? 'ring-2 ring-offset-1 ring-emerald-500 dark:ring-offset-slate-900 scale-[1.02]' : 'opacity-85 hover:opacity-100'}`}
            >
              <span className={`w-2 h-2 rounded-full ${style.dot}`} />
              {CONTROL_PROCESS_SITUATION_LABELS[sit]}
            </button>
          );
        })}
      </div>

      {/* Barra de Abas + Ordenação */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('ordens')}
            className={`px-4 py-2.5 text-sm font-bold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'ordens'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Controle de Ordens ({sortedRows.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('processos')}
            className={`px-4 py-2.5 text-sm font-bold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'processos'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Controle de Processos &amp; NFs ({sortedRows.length})
          </button>
        </div>

        <div className="flex items-center gap-2 pb-2 sm:pb-0">
          <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="seq_asc">Ordem: Nº Crescente (1 → N)</option>
            <option value="seq_desc">Ordem: Nº Decrescente (N → 1)</option>
            <option value="deadline_asc">Prazo Final: Mais Urgente</option>
            <option value="value_desc">Valor: Maior → Menor</option>
            <option value="municipality_asc">Município: A → Z</option>
          </select>
        </div>
      </div>

      {/* Filtros */}
      <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar OF, processo, NF, empresa, obs..."
            className="w-full text-xs pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <select
          value={year}
          onChange={(e) => setYear(e.target.value)}
          className="text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
        >
          <option value="">Todos os Anos</option>
          {(data?.years || []).map((y) => (
            <option key={y} value={String(y)}>
              Exercício {y}
            </option>
          ))}
        </select>

        <select
          value={municipality}
          onChange={(e) => setMunicipality(e.target.value)}
          className="text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
        >
          <option value="">Todos os Municípios</option>
          {municipalitiesList.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <select
          value={supplierId}
          onChange={(e) => setSupplierId(e.target.value)}
          className="text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
        >
          <option value="">Todas as Empresas</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2">
          <select
            value={deliveryStatus}
            onChange={(e) => setDeliveryStatus(e.target.value)}
            className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          >
            <option value="">Entrega: Todas</option>
            {CONTROL_DELIVERY_STATUSES.map((st) => (
              <option key={st} value={st}>
                {CONTROL_DELIVERY_LABELS[st]}
              </option>
            ))}
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              title="Limpar filtros"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Tabela da Planilha */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        {isLoading ? (
          <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            Carregando planilha de controle...
          </div>
        ) : sortedRows.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FileSpreadsheet className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              Nenhuma Ordem de Fornecimento encontrada para os filtros atuais.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              As novas ordens lançadas no sistema aparecerão aqui automaticamente em sequência.
            </p>
          </div>
        ) : activeTab === 'ordens' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-slate-800/90 text-2xs uppercase font-bold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-3 py-3 whitespace-nowrap">Ordem (OF)</th>
                  <th className="px-3 py-3 whitespace-nowrap">Município</th>
                  <th className="px-3 py-3 whitespace-nowrap">Empresa</th>
                  <th className="px-3 py-3 whitespace-nowrap">Prazo Final</th>
                  <th className="px-3 py-3 whitespace-nowrap text-center">Status</th>
                  <th className="px-3 py-3 whitespace-nowrap">Entrega</th>
                  <th className="px-3 py-3 whitespace-nowrap text-right">Valor OF / Faturado</th>
                  <th className="px-3 py-3 whitespace-nowrap">Quantitativo Restante</th>
                  <th className="px-3 py-3 whitespace-nowrap">Obs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sortedRows.map((row) => {
                  const sitStyle = SITUATION_BADGE_STYLES[row.process_situation];
                  return (
                    <tr
                      key={row.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${sitStyle.rowAccent}`}
                    >
                      {/* Ordem */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Link
                          to={`/ordens/${row.id}`}
                          className="font-bold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                        >
                          {row.of_number}
                          <ExternalLink className="w-3 h-3 opacity-60" />
                        </Link>
                        <div className="text-2xs text-slate-500 dark:text-slate-400">
                          Emissão: {formatDateBR(row.issue_date)}
                        </div>
                      </td>

                      {/* Município */}
                      <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {row.municipality || <span className="text-slate-400 dark:text-slate-500">—</span>}
                      </td>

                      {/* Empresa */}
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 max-w-[200px] truncate">
                          {row.supplier_name}
                        </div>
                        {row.contract_number && (
                          <div className="text-2xs text-slate-500 dark:text-slate-400">
                            Contrato {row.contract_number}
                          </div>
                        )}
                      </td>

                      {/* Prazo Final */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {canEdit ? (
                          <input
                            type="date"
                            value={row.delivery_deadline_date || row.computed_deadline_date || ''}
                            onChange={(e) =>
                              updateField(row.id, {
                                delivery_deadline_date: e.target.value || null,
                              })
                            }
                            className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200">
                            <Calendar className="w-3 h-3 text-slate-400" />
                            {row.computed_deadline_date ? formatDateBR(row.computed_deadline_date) : '—'}
                          </span>
                        )}
                        {row.days_until_deadline !== null &&
                          row.delivery_status !== 'ENTREGUE' &&
                          row.delivery_status !== 'CANCELADO' && (
                            <div
                              className={`text-2xs font-semibold mt-0.5 ${
                                row.days_until_deadline < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : row.days_until_deadline <= 5
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {row.days_until_deadline < 0
                                ? `${Math.abs(row.days_until_deadline)}d em atraso`
                                : row.days_until_deadline === 0
                                ? 'Vence hoje'
                                : `${row.days_until_deadline}d restantes`}
                            </div>
                          )}
                      </td>

                      {/* Status (Cobrar / Entregue / No Prazo) */}
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {row.action_status === 'COBRAR' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-2xs font-extrabold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                            <AlertTriangle className="w-3 h-3" /> Cobrar
                          </span>
                        )}
                        {row.action_status === 'ENTREGUE' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-2xs font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            <CheckCircle2 className="w-3 h-3" /> Entregue
                          </span>
                        )}
                        {row.action_status === 'NO_PRAZO' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-2xs font-extrabold bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                            <Clock className="w-3 h-3" /> No Prazo
                          </span>
                        )}
                        {row.action_status === 'CANCELADO' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-2xs font-extrabold bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
                            Cancelado
                          </span>
                        )}
                      </td>

                      {/* Entrega (Pendente / Parcial / Entregue / Cancelado) */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {canEdit ? (
                          <select
                            value={row.delivery_status}
                            onChange={(e) =>
                              updateField(row.id, {
                                delivery_status: e.target.value as ControlDeliveryStatus,
                              })
                            }
                            className={`text-xs font-bold px-2 py-1 rounded-md border focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer ${
                              DELIVERY_SELECT_STYLES[row.delivery_status]
                            }`}
                          >
                            {CONTROL_DELIVERY_STATUSES.map((st) => (
                              <option
                                key={st}
                                value={st}
                                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                              >
                                {CONTROL_DELIVERY_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span
                            className={`inline-block text-2xs font-bold px-2 py-0.5 rounded-md border ${
                              DELIVERY_SELECT_STYLES[row.delivery_status]
                            }`}
                          >
                            {CONTROL_DELIVERY_LABELS[row.delivery_status]}
                          </span>
                        )}
                      </td>

                      {/* Valor OF / Faturado */}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {row.total_value !== null ? formatBRL(row.total_value) : '—'}
                        </div>
                        <div className="text-2xs text-slate-500 dark:text-slate-400">
                          NF: {formatBRL(row.invoices_total)}
                        </div>
                      </td>

                      {/* Quantitativo Restante */}
                      <td className="px-3 py-2.5 min-w-[200px]">
                        <div className="space-y-1">
                          {row.items_count > 0 && (
                            <div className="text-2xs font-semibold text-indigo-700 dark:text-indigo-300 tabular-nums">
                              Itens restantes:{' '}
                              {row.items_remaining_qty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} /{' '}
                              {row.items_total_qty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                            </div>
                          )}
                          {row.remaining_value !== null && row.total_value !== null && (
                            <div
                              className={`text-2xs font-bold tabular-nums ${
                                row.remaining_value > 0
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {row.remaining_value > 0
                                ? `Restam ${formatBRL(row.remaining_value)}`
                                : 'Totalmente faturada'}
                            </div>
                          )}
                          <InlineTextCell
                            value={row.remaining_quantity_note}
                            placeholder="+ anotar restante..."
                            disabled={!canEdit}
                            onSave={(val) => updateField(row.id, { remaining_quantity_note: val })}
                          />
                        </div>
                      </td>

                      {/* Observações */}
                      <td className="px-3 py-2.5 min-w-[180px]">
                        <InlineTextCell
                          value={row.control_notes}
                          placeholder="+ adicionar obs..."
                          disabled={!canEdit}
                          onSave={(val) => updateField(row.id, { control_notes: val })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* ABA 2: CONTROLE DE PROCESSOS & NFs */
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-slate-800/90 text-2xs uppercase font-bold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-3 py-3 whitespace-nowrap">Nº de Proc.</th>
                  <th className="px-3 py-3 whitespace-nowrap">Ordem (OF)</th>
                  <th className="px-3 py-3 whitespace-nowrap">Empresa</th>
                  <th className="px-3 py-3 whitespace-nowrap">Nota Fiscal</th>
                  <th className="px-3 py-3 whitespace-nowrap">Emissão NF</th>
                  <th className="px-3 py-3 whitespace-nowrap">Município</th>
                  <th className="px-3 py-3 whitespace-nowrap text-right">Valor</th>
                  <th className="px-3 py-3 whitespace-nowrap">Situação / Atesto</th>
                  <th className="px-3 py-3 whitespace-nowrap">Conferência / Protocolo</th>
                  <th className="px-3 py-3 whitespace-nowrap">Observações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sortedRows.map((row) => {
                  const sitStyle = SITUATION_BADGE_STYLES[row.process_situation];
                  return (
                    <tr
                      key={row.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${sitStyle.rowAccent}`}
                    >
                      {/* Nº Proc */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Link
                          to={`/processos/${row.process_id}`}
                          className="font-bold text-indigo-700 dark:text-indigo-400 hover:underline inline-flex items-center gap-1"
                        >
                          {row.process_number}
                          <ExternalLink className="w-3 h-3 opacity-60" />
                        </Link>
                      </td>

                      {/* OF */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Link
                          to={`/ordens/${row.id}`}
                          className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          {row.of_number}
                        </Link>
                      </td>

                      {/* Empresa */}
                      <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-slate-100 max-w-[190px] truncate">
                        {row.supplier_name}
                      </td>

                      {/* NF */}
                      <td className="px-3 py-2.5 whitespace-nowrap font-mono text-slate-800 dark:text-slate-200">
                        {row.invoice_numbers || <span className="text-slate-400 dark:text-slate-500">Sem NF</span>}
                      </td>

                      {/* Emissão NF */}
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {row.latest_invoice_date ? formatDateBR(row.latest_invoice_date) : '—'}
                      </td>

                      {/* Município */}
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-800 dark:text-slate-200">
                        {row.municipality || '—'}
                      </td>

                      {/* Valor */}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {formatBRL(row.invoices_total > 0 ? row.invoices_total : row.total_value ?? 0)}
                        </div>
                        {row.paid_total > 0 && (
                          <div className="text-2xs text-emerald-700 dark:text-emerald-400">
                            Pago: {formatBRL(row.paid_total)}
                          </div>
                        )}
                      </td>

                      {/* Situação / Atesto */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {canEdit ? (
                          <select
                            value={row.process_situation}
                            onChange={(e) =>
                              updateField(row.id, {
                                process_situation: e.target.value as ControlProcessSituation,
                              })
                            }
                            className={`text-xs font-bold px-2 py-1 rounded-md border focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer ${sitStyle.pill}`}
                          >
                            {CONTROL_PROCESS_SITUATIONS.map((sit) => (
                              <option
                                key={sit}
                                value={sit}
                                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                              >
                                {CONTROL_PROCESS_SITUATION_LABELS[sit]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={`inline-block text-2xs font-bold px-2.5 py-0.5 rounded-full border ${sitStyle.pill}`}>
                            {CONTROL_PROCESS_SITUATION_LABELS[row.process_situation]}
                          </span>
                        )}
                      </td>

                      {/* Conferência / Protocolo */}
                      <td className="px-3 py-2.5 min-w-[160px]">
                        <InlineTextCell
                          value={row.protocol_conference}
                          placeholder="+ protocolo / envio..."
                          disabled={!canEdit}
                          onSave={(val) => updateField(row.id, { protocol_conference: val })}
                        />
                      </td>

                      {/* Observações */}
                      <td className="px-3 py-2.5 min-w-[180px]">
                        <InlineTextCell
                          value={row.control_notes}
                          placeholder="+ adicionar obs..."
                          disabled={!canEdit}
                          onSave={(val) => updateField(row.id, { control_notes: val })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
