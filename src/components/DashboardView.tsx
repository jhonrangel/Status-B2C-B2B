import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Download,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { DatasetSnapshot, IngestionSource } from '../types/dashboard';
import { AnalyticsCharts } from './AnalyticsCharts';

interface DashboardViewProps {
  dataset: DatasetSnapshot | null;
  isLoading: boolean;
  isRefreshing: boolean;
  autoRefreshSec: number;
  onChangeAutoRefresh: (sec: number) => void;
  onRefreshNow: () => void;
  onOpenConnector?: () => void;
  onLoadSample?: () => void;
}

const SOURCE_LABELS: Record<IngestionSource, string> = {
  upload: 'Carga manual',
  api: 'API Webhook',
  sftp: 'SFTP automático',
  gmail: 'Gmail automático',
  sample: 'Ejemplo BusinessObjects',
};

function formatNumber(val: number): string {
  if (Number.isInteger(val)) return val.toLocaleString('es-CO');
  return val.toLocaleString('es-CO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-CO', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function DashboardView({
  dataset,
  isLoading,
  isRefreshing,
  autoRefreshSec,
  onChangeAutoRefresh,
  onRefreshNow,
  onOpenConnector,
  onLoadSample,
}: DashboardViewProps) {
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [selectedMetric, setSelectedMetric] = useState<string>('');
  const [selectedDimension, setSelectedDimension] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilterCol, setCategoryFilterCol] = useState<string>('');
  const [categoryFilterVal, setCategoryFilterVal] = useState<string>('');
  const [sortCol, setSortCol] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState<number>(1);
  const pageSize = 25;

  const activeSheet = useMemo(() => {
    if (!dataset || dataset.sheets.length === 0) return null;
    return (
      dataset.sheets.find((s) => s.name === selectedSheetName) ??
      dataset.sheets[0]
    );
  }, [dataset, selectedSheetName]);

  useEffect(() => {
    if (!dataset || dataset.sheets.length === 0) return;
    setSelectedSheetName(dataset.activeSheet || dataset.sheets[0].name);
    setSearchQuery('');
    setCategoryFilterVal('');
    setPage(1);
  }, [dataset?.id]);

  useEffect(() => {
    if (!activeSheet) return;
    const numericCols = activeSheet.columns.filter((c) => c.kind === 'number');
    const catCols = activeSheet.columns.filter(
      (c) => c.kind === 'category' || c.kind === 'text'
    );

    if (!numericCols.some((c) => c.key === selectedMetric)) {
      setSelectedMetric(numericCols[0]?.key ?? '');
    }
    if (!catCols.some((c) => c.key === selectedDimension)) {
      const preferredCat =
        catCols.find((c) => c.kind === 'category') ?? catCols[0];
      setSelectedDimension(preferredCat?.key ?? '');
      setCategoryFilterCol(preferredCat?.key ?? '');
    } else if (!categoryFilterCol) {
      setCategoryFilterCol(selectedDimension);
    }
    setPage(1);
  }, [activeSheet]);

  const numericColumns = useMemo(
    () => activeSheet?.columns.filter((c) => c.kind === 'number') ?? [],
    [activeSheet]
  );

  const filteredRows = useMemo(() => {
    if (!activeSheet) return [];
    const q = searchQuery.trim().toLowerCase();
    const rows = activeSheet.rows.filter((row) => {
      if (categoryFilterVal && selectedDimension) {
        const cellVal =
          row[selectedDimension] === null || row[selectedDimension] === undefined
            ? '(Sin dato)'
            : String(row[selectedDimension]);
        if (cellVal !== categoryFilterVal) return false;
      }
      if (!q) return true;
      return activeSheet.columns.some((col) => {
        const val = row[col.key];
        return val !== null && val !== undefined && String(val).toLowerCase().includes(q);
      });
    });

    if (sortCol) {
      return [...rows].sort((a, b) => {
        const va = a[sortCol];
        const vb = b[sortCol];
        if (va === vb) return 0;
        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;
        if (typeof va === 'number' && typeof vb === 'number') {
          return sortDir === 'asc' ? va - vb : vb - va;
        }
        const cmp = String(va).localeCompare(String(vb), 'es');
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return rows;
  }, [
    activeSheet,
    searchQuery,
    categoryFilterVal,
    selectedDimension,
    sortCol,
    sortDir,
  ]);

  const metricStats = useMemo(() => {
    if (!selectedMetric || filteredRows.length === 0) {
      return { sum: 0, avg: 0, max: 0, min: 0, count: 0 };
    }
    let sum = 0;
    let count = 0;
    let max = Number.NEGATIVE_INFINITY;
    let min = Number.POSITIVE_INFINITY;
    for (const row of filteredRows) {
      const val = row[selectedMetric];
      if (typeof val === 'number' && Number.isFinite(val)) {
        sum += val;
        count += 1;
        if (val > max) max = val;
        if (val < min) min = val;
      }
    }
    if (count === 0) return { sum: 0, avg: 0, max: 0, min: 0, count: 0 };
    return { sum, avg: sum / count, max, min, count };
  }, [filteredRows, selectedMetric]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pagedRows = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, page, totalPages]);

  const handleSort = (colKey: string) => {
    if (sortCol === colKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(colKey);
      setSortDir('desc');
    }
  };

  const handleExportCsv = () => {
    if (!activeSheet || filteredRows.length === 0) return;
    const headers = activeSheet.columns.map((c) => c.label);
    const escapeCsv = (val: unknown) => {
      const s = val === null || val === undefined ? '' : String(val);
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const lines = [
      headers.map(escapeCsv).join(','),
      ...filteredRows.map((row) =>
        activeSheet.columns.map((col) => escapeCsv(row[col.key])).join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeSheet.name}_filtrado.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="bg-white border border-slate-200 rounded-xl p-5 h-28 animate-pulse"
            />
          ))}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl h-72 animate-pulse" />
      </div>
    );
  }

  if (!dataset || !activeSheet) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto mt-8">
        <h2 className="text-xl font-semibold text-slate-900">
          No hay reportes Excel cargados todavía
        </h2>
        <p className="text-sm text-slate-500 mt-2 max-w-md mx-auto">
          Sube un archivo de BusinessObjects (.xlsx / .csv), configura el puente automático desde SFTP o carga la plantilla de ejemplo para visualizar tus indicadores.
        </p>
        {(onOpenConnector || onLoadSample) && (
          <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
            {onOpenConnector && (
              <button
                type="button"
                onClick={onOpenConnector}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                Subir Excel
              </button>
            )}
            {onLoadSample && (
              <button
                type="button"
                onClick={onLoadSample}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Cargar ejemplo BusinessObjects
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Dataset Toolbar & Metadata */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
            <span className="font-medium text-slate-700">
              {SOURCE_LABELS[dataset.source]}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Actualizado: {formatDateTime(dataset.uploadedAt)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {activeSheet.rowCount.toLocaleString('es-CO')} filas
            </span>
          </div>
          <h1 className="text-lg font-semibold text-slate-900 truncate mt-0.5">
            {dataset.fileName}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {dataset.sheets.length > 1 && (
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
              {dataset.sheets.map((sheet) => (
                <button
                  key={sheet.name}
                  type="button"
                  onClick={() => {
                    setSelectedSheetName(sheet.name);
                    setCategoryFilterVal('');
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    activeSheet.name === sheet.name
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sheet.name}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <label
              htmlFor="auto-refresh-select"
              className="text-xs text-slate-500 whitespace-nowrap"
            >
              Auto-actualización:
            </label>
            <select
              id="auto-refresh-select"
              value={autoRefreshSec}
              onChange={(e) => onChangeAutoRefresh(Number(e.target.value))}
              className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            >
              <option value={0}>Manual</option>
              <option value={15}>Cada 15 s</option>
              <option value={30}>Cada 30 s</option>
              <option value={60}>Cada 1 min</option>
              <option value={300}>Cada 5 min</option>
            </select>

            <button
              type="button"
              onClick={onRefreshNow}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              Actualizar
            </button>
          </div>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">
            Registros visibles
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {filteredRows.length.toLocaleString('es-CO')}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            De {activeSheet.rows.length.toLocaleString('es-CO')} en hoja "{activeSheet.name}"
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Total acumulado
            </span>
            {numericColumns.length > 0 && (
              <select
                aria-label="Seleccionar métrica principal"
                value={selectedMetric}
                onChange={(e) => setSelectedMetric(e.target.value)}
                className="text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md px-2 py-0.5 max-w-[140px] truncate focus:outline-none"
              >
                {numericColumns.map((col) => (
                  <option key={col.key} value={col.key}>
                    {col.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {selectedMetric ? formatNumber(metricStats.sum) : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1 truncate">
            {selectedMetric ? `Suma de ${selectedMetric}` : 'Sin columnas numéricas'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">
            Promedio por fila
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {selectedMetric ? formatNumber(metricStats.avg) : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            Sobre {metricStats.count.toLocaleString('es-CO')} valores válidos
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">
            Rango (Mín · Máx)
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {selectedMetric ? formatNumber(metricStats.max) : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {selectedMetric
              ? `Mínimo: ${formatNumber(metricStats.min)}`
              : 'Sin rango numérico'}
          </div>
        </div>
      </div>

      {/* Charts */}
      <AnalyticsCharts
        rows={filteredRows}
        columns={activeSheet.columns}
        selectedMetric={selectedMetric}
        selectedDimension={selectedDimension}
        onChangeDimension={(col) => {
          setSelectedDimension(col);
          setCategoryFilterVal('');
          setPage(1);
        }}
        activeCategoryFilter={categoryFilterVal}
        onSelectCategoryFilter={(val) => {
          setCategoryFilterVal(val);
          setPage(1);
        }}
      />

      {/* Data Grid */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              Detalle de registros
            </h2>
            {categoryFilterVal && (
              <button
                type="button"
                onClick={() => {
                  setCategoryFilterVal('');
                  setPage(1);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-md hover:bg-blue-100 transition-colors"
              >
                Filtro: {selectedDimension} = {categoryFilterVal}
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Buscar en columnas..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70">
                {activeSheet.columns.map((col) => (
                  <th
                    key={col.key}
                    className={`px-4 py-2.5 text-xs font-semibold text-slate-600 whitespace-nowrap select-none ${
                      col.kind === 'number' ? 'text-right' : 'text-left'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(col.key)}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 transition-colors ${
                        col.kind === 'number' ? 'flex-row-reverse' : ''
                      }`}
                    >
                      <span>{col.label}</span>
                      <ArrowDownUp className="w-3 h-3 text-slate-400" />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {pagedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={activeSheet.columns.length}
                    className="px-4 py-10 text-center text-slate-500"
                  >
                    No hay filas que coincidan con el filtro actual.
                  </td>
                </tr>
              ) : (
                pagedRows.map((row, idx) => (
                  <tr
                    key={idx}
                    className="hover:bg-slate-50/80 transition-colors h-10"
                  >
                    {activeSheet.columns.map((col) => {
                      const val = row[col.key];
                      const isNum = col.kind === 'number' && typeof val === 'number';
                      return (
                        <td
                          key={col.key}
                          className={`px-4 py-2 whitespace-nowrap max-w-[260px] truncate ${
                            isNum
                              ? 'text-right font-mono tabular-nums text-slate-900'
                              : 'text-slate-700'
                          }`}
                          title={val !== null && val !== undefined ? String(val) : ''}
                        >
                          {val === null || val === undefined ? (
                            <span className="text-slate-300">—</span>
                          ) : isNum ? (
                            formatNumber(val)
                          ) : (
                            String(val)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span className="font-mono tabular-nums">
            Página {Math.min(page, totalPages)} de {totalPages} ·{' '}
            {filteredRows.length.toLocaleString('es-CO')} resultados
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40"
            >
              Anterior
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40"
            >
              Siguiente
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
