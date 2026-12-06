import { useMemo, useState } from 'react';
import type { ColumnProfile } from '../types/dashboard';

interface AnalyticsChartsProps {
  rows: Record<string, string | number | null>[];
  columns: ColumnProfile[];
  selectedMetric: string;
  selectedDimension: string;
  onChangeDimension: (col: string) => void;
  activeCategoryFilter: string;
  onSelectCategoryFilter: (value: string) => void;
}

type AggregationMode = 'sum' | 'avg' | 'count';

function formatCompact(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return Number.isInteger(val) ? val.toLocaleString('es-CO') : val.toFixed(2);
}

export function AnalyticsCharts({
  rows,
  columns,
  selectedMetric,
  selectedDimension,
  onChangeDimension,
  activeCategoryFilter,
  onSelectCategoryFilter,
}: AnalyticsChartsProps) {
  const [aggregation, setAggregation] = useState<AggregationMode>('sum');
  const [hoveredBar, setHoveredBar] = useState<string | null>(null);
  const [hoveredPointIdx, setHoveredPointIdx] = useState<number | null>(null);

  const dimensionCandidates = useMemo(
    () => columns.filter((c) => c.kind === 'category' || c.kind === 'text'),
    [columns]
  );

  const dateColumn = useMemo(
    () => columns.find((c) => c.kind === 'date')?.key ?? null,
    [columns]
  );

  const groupedBars = useMemo(() => {
    if (!selectedDimension) return [];
    const buckets = new Map<string, { sum: number; count: number }>();

    for (const row of rows) {
      const rawKey = row[selectedDimension];
      const key =
        rawKey === null || rawKey === undefined || String(rawKey).trim() === ''
          ? '(Sin dato)'
          : String(rawKey);
      const current = buckets.get(key) ?? { sum: 0, count: 0 };
      const numVal = selectedMetric ? Number(row[selectedMetric]) : 1;
      current.sum += Number.isFinite(numVal) ? numVal : 0;
      current.count += 1;
      buckets.set(key, current);
    }

    const entries = Array.from(buckets.entries()).map(([label, stats]) => {
      const value =
        aggregation === 'count'
          ? stats.count
          : aggregation === 'avg'
            ? stats.count > 0
              ? stats.sum / stats.count
              : 0
            : stats.sum;
      return { label, value, count: stats.count };
    });

    entries.sort((a, b) => b.value - a.value);
    return entries.slice(0, 8);
  }, [rows, selectedDimension, selectedMetric, aggregation]);

  const maxBarValue = useMemo(
    () => Math.max(1, ...groupedBars.map((b) => Math.abs(b.value))),
    [groupedBars]
  );

  const trendSeries = useMemo(() => {
    if (!selectedMetric) return [];
    if (dateColumn) {
      const byDate = new Map<string, number>();
      for (const row of rows) {
        const d = row[dateColumn];
        const v = Number(row[selectedMetric]);
        if (!d || !Number.isFinite(v)) continue;
        const key = String(d).slice(0, 10);
        byDate.set(key, (byDate.get(key) ?? 0) + v);
      }
      return Array.from(byDate.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-24)
        .map(([label, value]) => ({ label, value }));
    }

    // Fallback: sequential slices if no date column exists in the Excel
    return rows
      .slice(0, 20)
      .map((row, idx) => ({
        label: selectedDimension && row[selectedDimension] ? String(row[selectedDimension]) : `#${idx + 1}`,
        value: Number(row[selectedMetric]) || 0,
      }));
  }, [rows, dateColumn, selectedMetric, selectedDimension]);

  const svgWidth = 560;
  const svgHeight = 220;
  const padX = 42;
  const padY = 22;

  const trendCoords = useMemo(() => {
    if (trendSeries.length === 0) return [];
    const values = trendSeries.map((p) => p.value);
    const minVal = Math.min(0, ...values);
    const maxVal = Math.max(1, ...values);
    const span = maxVal - minVal || 1;
    const innerW = svgWidth - padX * 2;
    const innerH = svgHeight - padY * 2;

    return trendSeries.map((pt, idx) => {
      const x =
        trendSeries.length === 1
          ? padX + innerW / 2
          : padX + (idx / (trendSeries.length - 1)) * innerW;
      const y = padY + innerH - ((pt.value - minVal) / span) * innerH;
      return { ...pt, x, y };
    });
  }, [trendSeries]);

  const linePath = useMemo(() => {
    if (trendCoords.length === 0) return '';
    return trendCoords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  }, [trendCoords]);

  const areaPath = useMemo(() => {
    if (trendCoords.length === 0) return '';
    const baseY = svgHeight - padY;
    const first = trendCoords[0];
    const last = trendCoords[trendCoords.length - 1];
    return `${linePath} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;
  }, [linePath, trendCoords]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Category Breakdown */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Distribución por categoría
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Haz clic en una barra para filtrar la tabla
              </p>
            </div>

            <div className="flex items-center gap-2">
              {dimensionCandidates.length > 0 && (
                <select
                  aria-label="Columna de agrupación"
                  value={selectedDimension}
                  onChange={(e) => onChangeDimension(e.target.value)}
                  className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  {dimensionCandidates.map((col) => (
                    <option key={col.key} value={col.key}>
                      {col.label}
                    </option>
                  ))}
                </select>
              )}

              <div className="flex items-center bg-slate-100 p-0.5 rounded-lg">
                {(['sum', 'avg', 'count'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setAggregation(mode)}
                    className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      aggregation === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode === 'sum' ? 'Suma' : mode === 'avg' ? 'Prom.' : 'Conteo'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {groupedBars.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-400">
              No hay columnas categóricas para agrupar en esta hoja.
            </div>
          ) : (
            <div className="space-y-2.5">
              {groupedBars.map((bar) => {
                const widthPct = Math.max(4, Math.round((Math.abs(bar.value) / maxBarValue) * 100));
                const isActive = activeCategoryFilter === bar.label;
                const isHovered = hoveredBar === bar.label;
                return (
                  <button
                    key={bar.label}
                    type="button"
                    onClick={() =>
                      onSelectCategoryFilter(isActive ? '' : bar.label)
                    }
                    onMouseEnter={() => setHoveredBar(bar.label)}
                    onMouseLeave={() => setHoveredBar(null)}
                    className={`w-full text-left group rounded-lg p-1.5 -mx-1.5 transition-colors ${
                      isActive ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1 gap-3">
                      <span
                        className={`truncate font-medium ${
                          isActive ? 'text-blue-700' : 'text-slate-700'
                        }`}
                      >
                        {bar.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-900 font-medium shrink-0">
                        {formatCompact(bar.value)}
                        <span className="text-slate-400 font-normal ml-1.5">
                          ({bar.count})
                        </span>
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-sm overflow-hidden">
                      <div
                        className={`h-full rounded-sm transition-all duration-200 ${
                          isActive
                            ? 'bg-blue-700'
                            : isHovered
                              ? 'bg-blue-600'
                              : 'bg-slate-800'
                        }`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Time / Sequence Trend */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {dateColumn
                  ? `Evolución temporal (${dateColumn})`
                  : 'Comportamiento por registro'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {selectedMetric
                  ? `Métrica: ${selectedMetric}`
                  : 'Selecciona una columna numérica'}
              </p>
            </div>
            {hoveredPointIdx !== null && trendCoords[hoveredPointIdx] && (
              <div className="text-right">
                <div className="text-xs text-slate-500">
                  {trendCoords[hoveredPointIdx].label}
                </div>
                <div className="text-sm font-mono tabular-nums font-semibold text-blue-700">
                  {trendCoords[hoveredPointIdx].value.toLocaleString('es-CO')}
                </div>
              </div>
            )}
          </div>

          {trendCoords.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-400">
              No hay columnas numéricas suficientes para graficar la tendencia.
            </div>
          ) : (
            <div className="w-full">
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full h-56 overflow-visible"
                role="img"
                aria-label="Gráfico de tendencia"
              >
                <defs>
                  <linearGradient id="flowAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1d4ed8" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {/* Horizontal guide lines */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = padY + (svgHeight - padY * 2) * t;
                  return (
                    <line
                      key={t}
                      x1={padX}
                      y1={y}
                      x2={svgWidth - padX}
                      y2={y}
                      stroke="#e2e8f0"
                      strokeWidth="1"
                      strokeDasharray={t === 1 ? undefined : '3 3'}
                    />
                  );
                })}

                <path d={areaPath} fill="url(#flowAreaGrad)" />
                <path
                  d={linePath}
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {trendCoords.map((pt, idx) => {
                  const active = hoveredPointIdx === idx;
                  return (
                    <g
                      key={`${pt.label}-${idx}`}
                      onMouseEnter={() => setHoveredPointIdx(idx)}
                      onMouseLeave={() => setHoveredPointIdx(null)}
                      className="cursor-pointer"
                    >
                      <circle cx={pt.x} cy={pt.y} r="10" fill="transparent" />
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={active ? '5' : '3.2'}
                        fill={active ? '#1d4ed8' : '#ffffff'}
                        stroke="#1d4ed8"
                        strokeWidth="2"
                      />
                    </g>
                  );
                })}
              </svg>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 px-2 mt-1">
                <span>{trendCoords[0]?.label}</span>
                {trendCoords.length > 2 && (
                  <span>{trendCoords[Math.floor(trendCoords.length / 2)]?.label}</span>
                )}
                <span>{trendCoords[trendCoords.length - 1]?.label}</span>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
