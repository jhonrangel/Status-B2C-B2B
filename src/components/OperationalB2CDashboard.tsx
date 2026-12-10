import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Edit3,
  Filter,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  TableProperties,
  TrendingUp,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ColumnProfile,
  DatasetSnapshot,
  IngestionSource,
  ParsedSheet,
} from '../types/dashboard';
import { DashboardView } from './DashboardView';

interface OperationalB2CDashboardProps {
  dataset: DatasetSnapshot | null;
  isAdmin?: boolean;
  cloudSyncStatus?: 'local' | 'server' | 'cloud';
  confirmationsOverrides?: Record<string, number>;
  onSaveConfirmationsOverride?: (dateKey: string, value: number | null) => Promise<void>;
  isLoading: boolean;
  isRefreshing: boolean;
  autoRefreshSec: number;
  onChangeAutoRefresh: (sec: number) => void;
  onRefreshNow: () => void;
  onOpenConnector?: () => void;
  onPublishOnline?: () => void;
  onQuickUploadFile?: (file: File) => Promise<void>;
  onLoadSample?: () => void;
}

interface ColumnMap {
  creationDate: string;
  stagedDate: string;
  wd: string;
  statusWd: string;
  orderType: string;
  family: string;
  personalizacion: string;
  serviceLevel: string;
  carrier: string;
  outboundOrder: string;
  totalOrders: string;
  qtyRequested: string;
  qtyCancel: string;
  inProcess: string;
  inPicking: string;
  inPacking: string;
  inLoading: string;
  loaded: string;
  confirmations: string;
}

type BoardSubView = 'b2c' | 'sheet1' | 'sheet2' | 'sheet3' | 'raw';

const NOT_LOAD_COMPLETE_FILTER = '__NOT_LOAD_COMPLETE__';
const EMPTY_STATUS_FILTER = '__EMPTY_STATUS__';

const PIE_PALETTE_4 = ['#B9D6EC', '#7BAFD4', '#4B83B0', '#2A608C', '#1B4970', '#062E5D'];
const PIE_PALETTE_3 = ['#B9D6EC', '#5588B5', '#1B4970', '#062E5D'];

const SOURCE_LABELS: Record<IngestionSource, string> = {
  upload: 'Base de datos en línea',
  api: 'API Webhook',
  sftp: 'SFTP automático',
  gmail: 'Actualización automática',
  sample: 'RESUMEN B2C ECOM',
};

const CUSTOM_ORDER_TYPE_STORAGE_KEY = 'flowsync_custom_ordertype_col';

function normalizeKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, '');
}

function normalizeOrderId(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  if (!s) return '';
  return /^\d+\.0+$/.test(s) ? s.replace(/\.0+$/, '') : s;
}

function isCancelledStatusLabel(status: string): boolean {
  const norm = normalizeKey(status);
  return norm === 'cancelado' || norm === 'cancelled' || norm === 'canceled';
}

function findBestColumn(columns: ColumnProfile[], candidates: string[]): string {
  const lowerMap = new Map(columns.map((c) => [normalizeKey(c.key), c.key]));
  for (const cand of candidates) {
    const exact = lowerMap.get(normalizeKey(cand));
    if (exact) return exact;
  }
  for (const cand of candidates) {
    const norm = normalizeKey(cand);
    for (const col of columns) {
      if (normalizeKey(col.key).includes(norm)) {
        return col.key;
      }
    }
  }
  return '';
}

function findOrderTypeColumnByValues(
  columns: ColumnProfile[],
  rows: Record<string, string | number | null>[],
  excludedKeys: Set<string>
): string {
  const knownTokenRe =
    /^(ac1|acx|pwl|com|ss1(?:_?smart_?store)?|ss2(?:_?smart_?store)?|smart_?store|single|wall|big)$/i;
  const sampleRows = rows.slice(0, 400);
  let bestKey = '';
  let bestScore = 0;

  for (const col of columns) {
    if (excludedKeys.has(col.key)) continue;
    if (col.kind === 'number' || col.kind === 'date') continue;
    let nonEmpty = 0;
    let matches = 0;
    for (const r of sampleRows) {
      const raw = r[col.key];
      if (raw === null || raw === undefined) continue;
      const val = String(raw).trim();
      if (!val) continue;
      nonEmpty += 1;
      if (knownTokenRe.test(val)) {
        matches += 1;
      }
    }
    if (nonEmpty >= 2 && matches >= 2 && matches / nonEmpty >= 0.25) {
      const score = matches / nonEmpty;
      if (score > bestScore) {
        bestScore = score;
        bestKey = col.key;
      }
    }
  }
  return bestKey;
}

function hasCol(sheet: ParsedSheet, namePart: string): boolean {
  const target = normalizeKey(namePart);
  return sheet.columns.some((c) => normalizeKey(c.key).includes(target));
}

function formatDotInt(val: number): string {
  return Math.round(val).toLocaleString('es-CO');
}

function formatPct(val: number): string {
  return `${val.toFixed(2).replace('.', ',')}%`;
}

function formatShortDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatChartDay(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${Number(m[3])} ${months[monthIdx]}`;
}

function getTodayIsoDate(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const STAGE_METRIC_KEYS = new Set([
  'vqtystage',
  'qtystage',
  'qtystaged',
  'vqtystaged',
  'stage',
  'staged',
]);

const SPANISH_MONTH_ABBR: Record<string, number> = {
  ene: 1,
  jan: 1,
  feb: 2,
  mar: 3,
  abr: 4,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  ago: 8,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dic: 12,
  dec: 12,
};

function toIsoDatePart(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';
  const iso = str.match(/^(\d{4})[\/\-.](\d{2})[\/\-.](\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = str.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?:\b|[T\s])/);
  if (dmy && dmy[1].length !== 4) {
    const p1 = Number(dmy[1]);
    const p2 = Number(dmy[2]);
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    let day = p1;
    let month = p2;
    if (p2 > 12 && p1 <= 12) {
      month = p1;
      day = p2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const dMonY = str.match(/^(\d{1,2})[\/\-\s]+([a-záéíóú]{3,4})[\/\-\s]+(\d{2,4})(?:\b|[T\s])/i);
  if (dMonY) {
    const day = Number(dMonY[1]);
    const monthKey = dMonY[2].toLowerCase().slice(0, 4);
    const month = SPANISH_MONTH_ABBR[monthKey] ?? SPANISH_MONTH_ABBR[monthKey.slice(0, 3)];
    const year = dMonY[3].length === 2 ? `20${dMonY[3]}` : dMonY[3];
    if (month && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return '';
}

function parseFlexNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (raw === null || raw === undefined) return 0;
  const s = String(raw).trim();
  if (!s) return 0;
  const direct = Number(s);
  if (Number.isFinite(direct)) return direct;
  if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    const n = Number(s.replaceAll('.', ''));
    if (Number.isFinite(n)) return n;
  }
  const cleaned = Number(s.replace(/,/g, ''));
  return Number.isFinite(cleaned) ? cleaned : 0;
}

function formatTimestampEs(iso: string): string {
  try {
    const d = new Date(iso);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
  } catch {
    return iso;
  }
}

interface DecomposedStage {
  inProcess: number;
  inPicking: number;
  inPacking: number;
  staged: number;
  inLoading: number;
  loaded: number;
}

function decomposeOperationalRow(params: {
  net: number;
  rowStatusRaw: string;
  hasStatusCol: boolean;
  pendRaw: number;
  pickRaw: number;
  packRaw: number;
  stageRaw: number;
  loadRaw: number;
  shipRaw: number;
}): DecomposedStage {
  const {
    net,
    rowStatusRaw,
    hasStatusCol,
    pendRaw,
    pickRaw,
    packRaw,
    stageRaw,
    loadRaw,
    shipRaw,
  } = params;
  if (net <= 0) {
    return { inProcess: 0, inPicking: 0, inPacking: 0, staged: 0, inLoading: 0, loaded: 0 };
  }

  const statusLower = rowStatusRaw.trim().toLowerCase();
  const statusNorm = normalizeKey(rowStatusRaw);

  // 1. Load Complete -> únicamente Loaded (ya despachado); todas las demás columnas en 0
  if (statusLower === 'load complete') {
    const loaded = Math.min(net, shipRaw > 0 ? shipRaw : loadRaw > 0 ? loadRaw : net);
    return { inProcess: 0, inPicking: 0, inPacking: 0, staged: 0, inLoading: 0, loaded };
  }

  // 2. In Loading / Loading -> únicamente In Loading; demás columnas en 0
  if (statusNorm === 'inloading' || statusNorm === 'loading') {
    const inLoading = Math.min(net, loadRaw > 0 ? loadRaw : net);
    return { inProcess: 0, inPicking: 0, inPacking: 0, staged: 0, inLoading, loaded: 0 };
  }

  // 3. Staged -> únicamente Staged (v_QtyStage); demás columnas en 0
  if (statusLower === 'staged') {
    const staged = Math.min(net, stageRaw > 0 ? stageRaw : packRaw > 0 ? packRaw : net);
    return { inProcess: 0, inPicking: 0, inPacking: 0, staged, inLoading: 0, loaded: 0 };
  }

  // 4. In-Process -> Qty Pending alimenta In Picking; Qty in Picking alimenta In Packing
  if (statusNorm === 'inprocess') {
    const inPacking = Math.min(net, pickRaw > 0 ? pickRaw : packRaw);
    const remainingForPick = Math.max(0, net - inPacking);
    const inPicking = pendRaw > 0 ? Math.min(remainingForPick, pendRaw) : remainingForPick;
    return { inProcess: 0, inPicking, inPacking, staged: 0, inLoading: 0, loaded: 0 };
  }

  // 5. Pending / Ready / Sin estado (antes de In-Process) -> Pending
  if (
    hasStatusCol &&
    (statusLower === '' ||
      statusLower === 'pending' ||
      statusLower === 'pendiente' ||
      statusLower === 'ready')
  ) {
    const inProcess = pendRaw > 0 ? Math.min(net, pendRaw) : net;
    return { inProcess, inPicking: 0, inPacking: 0, staged: 0, inLoading: 0, loaded: 0 };
  }

  // Fallback genérico para Excels sin Status estándar
  const loaded = Math.min(net, shipRaw);
  const rem = Math.max(0, net - loaded);
  const activeRawSum = pendRaw + pickRaw + packRaw + stageRaw + loadRaw;
  if (activeRawSum > 0 && activeRawSum <= rem + 0.01) {
    return {
      inProcess: pendRaw + Math.max(0, rem - activeRawSum),
      inPicking: pickRaw,
      inPacking: packRaw,
      staged: stageRaw,
      inLoading: loadRaw,
      loaded,
    };
  }
  return { inProcess: rem, inPicking: 0, inPacking: 0, staged: 0, inLoading: 0, loaded };
}

interface CancellationsLookup {
  map: Map<string, number>;
  byOrder: Map<string, number>;
  orderSet: Set<string>;
  hasQtyCol: boolean;
  total: number;
}

function resolveRowCancellation(
  r: Record<string, string | number | null>,
  colMap: ColumnMap,
  cancellations: CancellationsLookup
) {
  const rawStatus = colMap.statusWd ? String(r[colMap.statusWd] ?? '').trim() : '';
  const orderId = colMap.outboundOrder ? normalizeOrderId(r[colMap.outboundOrder]) : '';
  const req = colMap.qtyRequested ? Math.max(0, parseFlexNumber(r[colMap.qtyRequested])) : 0;
  const cancelColVal = colMap.qtyCancel ? Math.max(0, parseFlexNumber(r[colMap.qtyCancel])) : 0;
  const inCancelSheet = Boolean(orderId && cancellations.orderSet.has(orderId));
  const cancelFromSheet = orderId ? cancellations.byOrder.get(orderId) ?? 0 : 0;

  const isEmptyAndInCancel = rawStatus === '' && inCancelSheet;
  const cancelRaw = isEmptyAndInCancel
    ? cancellations.hasQtyCol
      ? Math.max(cancelColVal, cancelFromSheet)
      : Math.max(cancelColVal, cancelFromSheet, req)
    : cancelColVal > 0
      ? cancelColVal
      : cancelFromSheet;
  const cancel = Math.min(req, cancelRaw);
  const net = Math.max(0, req - cancel);
  const effectiveStatus =
    isEmptyAndInCancel || (rawStatus === '' && req > 0 && cancel >= req)
      ? 'Cancelado'
      : rawStatus;

  return {
    rawStatus,
    effectiveStatus,
    orderId,
    req,
    cancel,
    net,
    isCrossedCancelled: isEmptyAndInCancel,
  };
}

interface PieSlice {
  label: string;
  value: number;
  pct: number;
  color: string;
  path: string;
  labelX: number;
  labelY: number;
  textAnchor: 'start' | 'middle' | 'end';
}

function buildPieSlices(
  entries: { label: string; value: number }[],
  cx: number,
  cy: number,
  radius: number
): PieSlice[] {
  const total = entries.reduce((s, e) => s + Math.max(0, e.value), 0);
  if (total <= 0) return [];
  const palette = entries.length <= 3 ? PIE_PALETTE_3 : PIE_PALETTE_4;

  let currentAngle = -Math.PI / 2;
  return entries.map((entry, idx) => {
    const val = Math.max(0, entry.value);
    const fraction = val / total;
    const sweep = fraction * Math.PI * 2;
    const startAngle = currentAngle;
    const endAngle = currentAngle + sweep;
    const midAngle = startAngle + sweep / 2;
    currentAngle = endAngle;

    const labelR = radius + 14;
    const labelX = cx + labelR * Math.cos(midAngle);
    const labelY = cy + labelR * Math.sin(midAngle) + 3;
    const cosMid = Math.cos(midAngle);
    const textAnchor: 'start' | 'middle' | 'end' =
      cosMid > 0.25 ? 'start' : cosMid < -0.25 ? 'end' : 'middle';

    if (entries.length === 1 || fraction >= 0.9999) {
      const path = [
        `M ${cx} ${cy - radius}`,
        `A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius}`,
        `L ${cx} ${cy}`,
        'Z',
      ].join(' ');
      return {
        label: entry.label,
        value: val,
        pct: 100,
        color: palette[idx % palette.length],
        path,
        labelX: cx,
        labelY: cy - radius - 10,
        textAnchor: 'middle',
      };
    }

    const x1 = cx + radius * Math.cos(startAngle);
    const y1 = cy + radius * Math.sin(startAngle);
    const x2 = cx + radius * Math.cos(endAngle);
    const y2 = cy + radius * Math.sin(endAngle);
    const largeArc = sweep > Math.PI ? 1 : 0;

    const path = [
      `M ${cx} ${cy}`,
      `L ${x1.toFixed(2)} ${y1.toFixed(2)}`,
      `A ${radius} ${radius} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      'Z',
    ].join(' ');

    return {
      label: entry.label,
      value: val,
      pct: fraction * 100,
      color: palette[idx % palette.length],
      path,
      labelX,
      labelY,
      textAnchor,
    };
  });
}

function pctCellClass(pct: number): string {
  if (pct >= 99.95) return 'bg-emerald-100/90 text-emerald-800 font-semibold';
  if (pct >= 80) return 'bg-amber-100/80 text-amber-800 font-semibold';
  return 'bg-rose-100/90 text-rose-700 font-semibold';
}

function progressBarColor(pct: number): string {
  if (pct >= 90) return 'bg-emerald-500';
  if (pct >= 45) return 'bg-amber-500';
  return 'bg-rose-500';
}

function progressTextColor(pct: number): string {
  if (pct >= 90) return 'text-emerald-700';
  if (pct >= 45) return 'text-amber-700';
  return 'text-rose-700';
}

export function OperationalB2CDashboard({
  dataset,
  isAdmin: _isAdmin = false,
  cloudSyncStatus = 'server',
  confirmationsOverrides = {},
  onSaveConfirmationsOverride,
  isLoading,
  isRefreshing,
  autoRefreshSec,
  onChangeAutoRefresh,
  onRefreshNow,
  onOpenConnector,
  onPublishOnline: _onPublishOnline,
  onQuickUploadFile,
  onLoadSample,
}: OperationalB2CDashboardProps) {
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const [subView, setSubView] = useState<BoardSubView>('b2c');
  const [showHeaderActions, setShowHeaderActions] = useState<boolean>(false);
  const [showSheetsPanel, setShowSheetsPanel] = useState<boolean>(false);
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [showMapper, setShowMapper] = useState(false);
  const [hoveredPointIdx, setHoveredPointIdx] = useState<number | null>(null);
  const [hoveredWd, setHoveredWd] = useState<string | null>(null);
  const [hoveredRowDate, setHoveredRowDate] = useState<string | null>(null);
  const [pie1Mode, setPie1Mode] = useState<'orderType' | 'family' | 'personalizacion'>('orderType');
  const [pie2Mode, setPie2Mode] = useState<'carrier' | 'serviceLevel'>('carrier');
  const [trendMode, setTrendMode] = useState<'stage' | 'shipped'>('stage');
  const [tableIncludeCompleted, setTableIncludeCompleted] = useState<boolean>(true);
  const [isQuickUploading, setIsQuickUploading] = useState(false);
  const [isEditingManualConfirm, setIsEditingManualConfirm] = useState(false);
  const [manualConfirmInput, setManualConfirmInput] = useState('');
  const [isSavingManualConfirm, setIsSavingManualConfirm] = useState(false);
  const [manualConfirmError, setManualConfirmError] = useState('');

  // Filters matching Operational Status (B2C)
  const [stagedFilter, setStagedFilter] = useState<string>('');
  const [wdFilter, setWdFilter] = useState<string>('');
  const [orderTypeFilter, setOrderTypeFilter] = useState<string>('');
  const [familyFilter, setFamilyFilter] = useState<string>('');
  const [statusWdFilter, setStatusWdFilter] = useState<string>('');
  const [personalizacionFilter, setPersonalizacionFilter] = useState<string>('');
  const [serviceLevelFilter, setServiceLevelFilter] = useState<string>('');
  const [carrierFilter, setCarrierFilter] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  const [colMap, setColMap] = useState<ColumnMap>({
    creationDate: '',
    stagedDate: '',
    wd: '',
    statusWd: '',
    orderType: '',
    family: '',
    personalizacion: '',
    serviceLevel: '',
    carrier: '',
    outboundOrder: '',
    totalOrders: '',
    qtyRequested: '',
    qtyCancel: '',
    inProcess: '',
    inPicking: '',
    inPacking: '',
    inLoading: '',
    loaded: '',
    confirmations: '',
  });

  // Automatically identify the 3 sheets of RESUMEN B2C ECOM
  const detectedSheets = useMemo(() => {
    if (!dataset || dataset.sheets.length === 0) {
      return { summaryWd: null, detailCabecera: null, cancellations: null };
    }
    const sheets = dataset.sheets;
    const summaryWd =
      sheets.find(
        (s) =>
          hasCol(s, 'Working Day') &&
          hasCol(s, 'Qty Orders') &&
          !hasCol(s, 'Outbound Order') &&
          !hasCol(s, 'OutboundOrderType')
      ) ?? null;
    const cancellations =
      sheets.find(
        (s) =>
          (hasCol(s, 'Cancel Date') ||
            hasCol(s, 'Cancel Qty') ||
            hasCol(s, 'Fecha Cancel') ||
            /cancel/i.test(s.name)) &&
          !hasCol(s, 'Qty Requested') &&
          !hasCol(s, 'OutboundOrderType') &&
          s !== summaryWd
      ) ?? null;
    const detailCabecera =
      sheets.find(
        (s) =>
          (hasCol(s, 'OutboundOrderType') ||
            (hasCol(s, 'Outbound Order') &&
              (hasCol(s, 'Qty Requested') || hasCol(s, 'Status') || hasCol(s, 'Working Day')))) &&
          s !== cancellations &&
          s !== summaryWd
      ) ??
      sheets.find((s) => hasCol(s, 'Outbound Order') && s !== cancellations) ??
      sheets.find((s) => s !== summaryWd && s !== cancellations) ??
      sheets[0];

    return { summaryWd, detailCabecera, cancellations };
  }, [dataset]);

  const activeSheet = useMemo(() => {
    if (!dataset || dataset.sheets.length === 0) return null;
    if (selectedSheetName) {
      return (
        dataset.sheets.find((s) => s.name === selectedSheetName) ??
        detectedSheets.detailCabecera ??
        dataset.sheets[0]
      );
    }
    return detectedSheets.detailCabecera ?? dataset.sheets[0];
  }, [dataset, selectedSheetName, detectedSheets]);

  useEffect(() => {
    if (!dataset || dataset.sheets.length === 0) return;
    setSelectedSheetName(detectedSheets.detailCabecera?.name ?? dataset.sheets[0].name);
  }, [dataset?.id, detectedSheets.detailCabecera?.name]);

  // Auto-map BusinessObjects Sheet 2 Cabecera headers & fallback Excel headers
  useEffect(() => {
    if (!activeSheet) return;
    const cols = activeSheet.columns;
    const numCols = cols.filter((c) => c.kind === 'number').map((c) => c.key);
    const catCols = cols.filter((c) => c.kind === 'category' || c.kind === 'text').map((c) => c.key);
    const dateColFallback = cols.find((c) => c.kind === 'date')?.key ?? '';

    const creationDateCol =
      findBestColumn(cols, [
        'Creation Date',
        'Creation_date',
        'CreationDate',
        'Creation_Date_Dia_Act',
        'Fecha Creacion',
        'Fecha de Creacion',
        'Fecha',
      ]) || dateColFallback;
    const stagedDateCol = findBestColumn(cols, [
      'stagedate',
      'StageDate',
      'Stage Date',
      'Stage_Date',
      'Stgdte',
      'StgDte',
      'StageDte',
      'Stage_Dte',
      'StgDate',
      'Stg_Date',
      'Staged Date1',
      'Stage Date1',
      'Staged_Date',
      'Staged Date',
      'Fecha Stage',
      'FechaStage',
      'Fecha_Stage',
      'InsertedDate',
    ]);
    const wdCol = findBestColumn(cols, ['Working Day', 'WD', 'Wave']) || catCols[0] || '';
    const statusWdCol = findBestColumn(cols, ['Status', 'StatusWD', 'Status_WD', 'Estado']);
    const personalizacionCol = findBestColumn(cols, ['Personalizacion', 'Personalización', 'Rush']);
    const serviceLevelCol = findBestColumn(cols, ['Service Level', 'Service_Level', 'ServiceLevel']);
    const carrierCol = findBestColumn(cols, ['Carrier', 'Transportadora', 'Courier']);
    const outboundOrderCol = findBestColumn(cols, ['Outbound Order', 'OutboundOrder', 'Order_ID']);

    let savedCustomOrderTypeCol = '';
    try {
      const stored = window.localStorage.getItem(CUSTOM_ORDER_TYPE_STORAGE_KEY) || '';
      if (stored && cols.some((c) => c.key === stored)) {
        savedCustomOrderTypeCol = stored;
      }
    } catch {
      // ignore storage access issues
    }

    const orderTypeByHeader = findBestColumn(cols, [
      'OutboundOrderType',
      'Outbound Order Type',
      'Outbound_Order_Type',
      'OutbOrderType',
      'OBOrderType',
      'OrdTyp',
      'Ord Type',
      'Ord_Typ',
      'OrderType',
      'Order Type',
      'Order_Type',
      'OrderTyp',
      'Tipo Orden',
      'Tipo de Orden',
      'Tipo_Orden',
      'Tipo Pedido',
      'Tipo de Pedido',
      'Order Category',
      'DocType',
      'Document Type',
    ]);

    const excludedForOrderType = new Set(
      [
        creationDateCol,
        stagedDateCol,
        wdCol,
        statusWdCol,
        personalizacionCol,
        serviceLevelCol,
        carrierCol,
        outboundOrderCol,
      ].filter(Boolean)
    );

    const detectedOrderTypeCol =
      orderTypeByHeader ||
      findOrderTypeColumnByValues(cols, activeSheet.rows, excludedForOrderType) ||
      savedCustomOrderTypeCol;

    const detected: ColumnMap = {
      creationDate: creationDateCol,
      stagedDate: stagedDateCol,
      wd: wdCol,
      statusWd: statusWdCol,
      orderType: detectedOrderTypeCol || '',
      family: findBestColumn(cols, [
        'Family',
        'Familia',
        'Product Family',
        'Familia Producto',
        'Categoria',
        'Categoría',
        'Category',
        'Division',
        'División',
        'Business Unit',
        'Linea',
        'Línea',
        'Segmento',
        'Segment',
      ]),
      personalizacion: personalizacionCol,
      serviceLevel: serviceLevelCol,
      carrier: carrierCol,
      outboundOrder: outboundOrderCol,
      totalOrders: findBestColumn(cols, ['Qty Orders', 'Total_Orders', 'TotalOrders']),
      qtyRequested:
        findBestColumn(cols, ['Qty Requested', 'Qty_Requested', 'QtyRequested']) ||
        numCols[0] ||
        '',
      qtyCancel: findBestColumn(cols, ['Cancelled', 'Qty Cancel', 'Qty_Cancel', 'Cancel Qty']),
      inProcess: findBestColumn(cols, [
        'Qty Pending',
        'Qty_Pending',
        'QtyPending',
        'Pending',
        'In Process',
        'In_Process',
      ]),
      inPicking: findBestColumn(cols, ['Qty in Picking', 'In Picking', 'In_Picking']),
      inPacking: findBestColumn(cols, ['Qty in Packing', 'In Packing', 'In_Packing']),
      inLoading: findBestColumn(cols, ['Qty in Loading', 'In Loading', 'In_Loading']),
      loaded:
        findBestColumn(cols, ['ShippedQuantity', 'Loaded', 'Cargado', 'Confirmations']) ||
        numCols[1] ||
        '',
      confirmations:
        findBestColumn(cols, [
          'v_QtyStage',
          'v_Qty_Stage',
          'vQtyStage',
          'QtyStage',
          'Qty Stage',
          'Qty Staged',
          'v_QtyStaged',
          'Confirmations',
          'Stage',
          'ShippedQuantity',
          'Qty Requested',
        ]) ||
        numCols[0] ||
        '',
    };
    setColMap(detected);
    setPie1Mode('orderType');
    setPie2Mode(detected.carrier ? 'carrier' : 'serviceLevel');
    const hasDedicatedStageDate = Boolean(
      detected.stagedDate && normalizeKey(detected.stagedDate) !== 'inserteddate'
    );
    const hasStageMetric = Boolean(
      detected.confirmations && STAGE_METRIC_KEYS.has(normalizeKey(detected.confirmations))
    );
    setTrendMode(hasDedicatedStageDate && hasStageMetric ? 'stage' : 'shipped');

    if (detected.statusWd) {
      const hasLoadComplete = activeSheet.rows.some(
        (r) => String(r[detected.statusWd] ?? '').trim().toLowerCase() === 'load complete'
      );
      const hasPending = activeSheet.rows.some(
        (r) => String(r[detected.statusWd] ?? '').trim().toLowerCase() === 'pending'
      );
      setStatusWdFilter(
        hasLoadComplete ? NOT_LOAD_COMPLETE_FILTER : hasPending ? 'Pending' : ''
      );
    } else {
      setStatusWdFilter('');
    }
    setStagedFilter('');
    setWdFilter('');
    setOrderTypeFilter('');
    setFamilyFilter('');
    setPersonalizacionFilter('');
    setServiceLevelFilter('');
    setCarrierFilter('');
    setTableIncludeCompleted(true);

    // Default to Current Month (MTD) when the Excel includes prior-month history (matches Tableau MTD scope)
    if (detected.creationDate) {
      let minDate = '';
      let maxDate = '';
      for (const r of activeSheet.rows) {
        const d = toIsoDatePart(r[detected.creationDate]);
        if (!d) continue;
        if (!minDate || d < minDate) minDate = d;
        if (!maxDate || d > maxDate) maxDate = d;
      }
      if (maxDate) {
        const mtdStart = `${maxDate.slice(0, 7)}-01`;
        if (minDate && minDate < mtdStart) {
          setDateFrom(mtdStart);
          setDateTo(maxDate);
        } else {
          setDateFrom('');
          setDateTo('');
        }
      } else {
        setDateFrom('');
        setDateTo('');
      }
    } else {
      setDateFrom('');
      setDateTo('');
    }
  }, [activeSheet]);

  const mtdBounds = useMemo(() => {
    if (!activeSheet || !colMap.creationDate) {
      return { startDate: '', maxDate: '', hasPriorMonth: false };
    }
    let minDate = '';
    let maxDate = '';
    for (const r of activeSheet.rows) {
      const d = toIsoDatePart(r[colMap.creationDate]);
      if (!d) continue;
      if (!minDate || d < minDate) minDate = d;
      if (!maxDate || d > maxDate) maxDate = d;
    }
    if (!maxDate) return { startDate: '', maxDate: '', hasPriorMonth: false };
    const startDate = `${maxDate.slice(0, 7)}-01`;
    return {
      startDate,
      maxDate,
      hasPriorMonth: Boolean(minDate && minDate < startDate),
    };
  }, [activeSheet, colMap.creationDate]);

  // Cancellations indexed by Creation Date and Outbound Order from Sheet 3 (Hoja 3: Cancelado)
  const cancellationsByDate = useMemo<CancellationsLookup>(() => {
    const map = new Map<string, number>();
    const byOrder = new Map<string, number>();
    const orderSet = new Set<string>();
    const cancelSheet = detectedSheets.cancellations;
    if (!cancelSheet) {
      return { map, byOrder, orderSet, hasQtyCol: false, total: 0 };
    }
    const dateKey =
      findBestColumn(cancelSheet.columns, ['Creation Date', 'Cancel Date', 'InsertedDate']) || '';
    const orderKey =
      findBestColumn(cancelSheet.columns, [
        'Outbound Order',
        'OutboundOrder',
        'Order_ID',
        'Order ID',
        'Orden',
      ]) || '';
    const qtyKey =
      findBestColumn(cancelSheet.columns, ['Cancel Qty', 'Cancelled', 'Qty Cancel']) || '';

    const cabeceraReqByOrder = new Map<string, number>();
    if (!qtyKey && activeSheet && colMap.outboundOrder && colMap.qtyRequested) {
      for (const row of activeSheet.rows) {
        const ord = normalizeOrderId(row[colMap.outboundOrder]);
        if (!ord) continue;
        const req = Math.max(0, parseFlexNumber(row[colMap.qtyRequested]));
        cabeceraReqByOrder.set(ord, (cabeceraReqByOrder.get(ord) ?? 0) + req);
      }
    }

    const seenForReqLookup = new Set<string>();
    let total = 0;
    for (const r of cancelSheet.rows) {
      const ord = orderKey ? normalizeOrderId(r[orderKey]) : '';
      if (ord) orderSet.add(ord);
      let qty: number;
      if (qtyKey) {
        qty = Math.max(0, parseFlexNumber(r[qtyKey]));
      } else if (ord && cabeceraReqByOrder.has(ord)) {
        if (!seenForReqLookup.has(ord)) {
          seenForReqLookup.add(ord);
          qty = cabeceraReqByOrder.get(ord) ?? 1;
        } else {
          qty = 0;
        }
      } else {
        qty = 1;
      }
      total += qty;
      if (dateKey) {
        const d = toIsoDatePart(r[dateKey]) || String(r[dateKey] ?? '').slice(0, 10);
        if (d) map.set(d, (map.get(d) ?? 0) + qty);
      }
      if (ord) {
        byOrder.set(ord, (byOrder.get(ord) ?? 0) + qty);
      }
    }
    return { map, byOrder, orderSet, hasQtyCol: Boolean(qtyKey), total };
  }, [detectedSheets.cancellations, activeSheet, colMap.outboundOrder, colMap.qtyRequested]);

  const uniqueValues = useMemo(() => {
    const getUniques = (colKey: string) => {
      if (!activeSheet || !colKey) return [];
      const set = new Set<string>();
      for (const r of activeSheet.rows) {
        const v = r[colKey];
        if (v !== null && v !== undefined && String(v).trim() !== '') {
          set.add(String(v));
        }
      }
      return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
    };

    const statusSet = new Set<string>();
    let hasEmptyStatus = false;
    if (activeSheet && colMap.statusWd) {
      for (const r of activeSheet.rows) {
        const { effectiveStatus } = resolveRowCancellation(r, colMap, cancellationsByDate);
        if (effectiveStatus === '') {
          hasEmptyStatus = true;
        } else {
          statusSet.add(effectiveStatus);
        }
      }
    }
    const rawStatusList = Array.from(statusSet).sort((a, b) => a.localeCompare(b, 'es'));
    const hasLoadComplete = rawStatusList.some((s) => s.trim().toLowerCase() === 'load complete');
    const statusOptions: { value: string; label: string }[] = [];
    if (hasLoadComplete) {
      statusOptions.push({
        value: NOT_LOAD_COMPLETE_FILTER,
        label: '≠ Load Complete (En curso)',
      });
    }
    statusOptions.push({ value: 'In-Process', label: 'In-Process' });
    for (const st of rawStatusList) {
      if (normalizeKey(st) === 'inprocess') continue;
      statusOptions.push({ value: st, label: st });
    }
    if (hasEmptyStatus) {
      statusOptions.push({ value: EMPTY_STATUS_FILTER, label: '(Sin estado)' });
    }

    const getUniqueDates = (colKey: string) => {
      if (!activeSheet || !colKey) return [];
      const set = new Set<string>();
      for (const r of activeSheet.rows) {
        const d = toIsoDatePart(r[colKey]);
        if (d) set.add(d);
      }
      return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
    };

    return {
      staged: getUniqueDates(colMap.stagedDate),
      statusWd: statusOptions,
      orderType: getUniques(colMap.orderType),
      family: getUniques(colMap.family),
      personalizacion: getUniques(colMap.personalizacion),
      serviceLevel: getUniques(colMap.serviceLevel),
      carrier: getUniques(colMap.carrier),
    };
  }, [activeSheet, colMap, cancellationsByDate]);

  const scopedAllRows = useMemo(() => {
    if (!activeSheet) return [];
    return activeSheet.rows.filter((row) => {
      if (stagedFilter && colMap.stagedDate && toIsoDatePart(row[colMap.stagedDate]) !== stagedFilter)
        return false;
      if (wdFilter && colMap.wd && String(row[colMap.wd] ?? '') !== wdFilter) return false;
      if (orderTypeFilter && colMap.orderType && String(row[colMap.orderType] ?? '') !== orderTypeFilter)
        return false;
      if (familyFilter && colMap.family && String(row[colMap.family] ?? '') !== familyFilter)
        return false;
      if (
        personalizacionFilter &&
        colMap.personalizacion &&
        String(row[colMap.personalizacion] ?? '') !== personalizacionFilter
      )
        return false;
      if (
        serviceLevelFilter &&
        colMap.serviceLevel &&
        String(row[colMap.serviceLevel] ?? '') !== serviceLevelFilter
      )
        return false;
      if (carrierFilter && colMap.carrier && String(row[colMap.carrier] ?? '') !== carrierFilter)
        return false;
      if (colMap.creationDate && (dateFrom || dateTo)) {
        const d = toIsoDatePart(row[colMap.creationDate]);
        if (!d) return false;
        if (dateFrom && d < dateFrom) return false;
        if (dateTo && d > dateTo) return false;
      }
      return true;
    });
  }, [
    activeSheet,
    colMap,
    stagedFilter,
    wdFilter,
    orderTypeFilter,
    familyFilter,
    personalizacionFilter,
    serviceLevelFilter,
    carrierFilter,
    dateFrom,
    dateTo,
  ]);

  const filteredRows = useMemo(() => {
    return scopedAllRows.filter((row) => {
      if (statusWdFilter && colMap.statusWd) {
        const { effectiveStatus } = resolveRowCancellation(row, colMap, cancellationsByDate);
        if (statusWdFilter === NOT_LOAD_COMPLETE_FILTER) {
          if (
            effectiveStatus.toLowerCase() === 'load complete' ||
            isCancelledStatusLabel(effectiveStatus)
          ) {
            return false;
          }
        } else if (statusWdFilter === EMPTY_STATUS_FILTER) {
          if (effectiveStatus !== '') return false;
        } else if (normalizeKey(statusWdFilter) === 'inprocess') {
          if (normalizeKey(effectiveStatus) !== 'inprocess') return false;
        } else if (effectiveStatus !== statusWdFilter) {
          return false;
        }
      }
      return true;
    });
  }, [scopedAllRows, colMap, cancellationsByDate, statusWdFilter]);

  const isStageConfirmationsCol = Boolean(
    colMap.confirmations && STAGE_METRIC_KEYS.has(normalizeKey(colMap.confirmations))
  );

  const isDedicatedStageDateCol = Boolean(
    colMap.stagedDate && normalizeKey(colMap.stagedDate) !== 'inserteddate'
  );

  // Trend series: either Stage day-by-day (stagedate + v_QtyStage) or Dispatched (ShippedQuantity by Creation Date)
  const last7DaysSeries = useMemo(() => {
    const useStageSeries = trendMode === 'stage' && isStageConfirmationsCol && colMap.stagedDate;
    const dateKey = useStageSeries ? colMap.stagedDate : colMap.creationDate;
    const metricKey = useStageSeries
      ? colMap.confirmations
      : isStageConfirmationsCol
        ? colMap.loaded || colMap.confirmations
        : colMap.confirmations || colMap.loaded;
    if (!activeSheet || !dateKey || !metricKey) return [];

    const byDate = new Map<string, number>();
    for (const row of activeSheet.rows) {
      if (
        !useStageSeries &&
        stagedFilter &&
        colMap.stagedDate &&
        toIsoDatePart(row[colMap.stagedDate]) !== stagedFilter
      )
        continue;
      if (wdFilter && colMap.wd && String(row[colMap.wd] ?? '') !== wdFilter) continue;
      if (orderTypeFilter && colMap.orderType && String(row[colMap.orderType] ?? '') !== orderTypeFilter)
        continue;
      if (familyFilter && colMap.family && String(row[colMap.family] ?? '') !== familyFilter) continue;
      if (
        personalizacionFilter &&
        colMap.personalizacion &&
        String(row[colMap.personalizacion] ?? '') !== personalizacionFilter
      )
        continue;
      if (
        serviceLevelFilter &&
        colMap.serviceLevel &&
        String(row[colMap.serviceLevel] ?? '') !== serviceLevelFilter
      )
        continue;
      if (carrierFilter && colMap.carrier && String(row[colMap.carrier] ?? '') !== carrierFilter)
        continue;

      const d = toIsoDatePart(row[dateKey]);
      if (!d) continue;
      const val = Math.max(0, parseFlexNumber(row[metricKey]));
      if (useStageSeries && val <= 0 && !byDate.has(d)) continue;
      byDate.set(d, (byDate.get(d) ?? 0) + val);
    }
    return Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7)
      .map(([date, value]) => ({ date, label: formatChartDay(date), value }));
  }, [
    activeSheet,
    colMap,
    trendMode,
    isStageConfirmationsCol,
    stagedFilter,
    wdFilter,
    orderTypeFilter,
    familyFilter,
    personalizacionFilter,
    serviceLevelFilter,
    carrierFilter,
  ]);

  const last7DaysTotal = useMemo(
    () => last7DaysSeries.reduce((sum, pt) => sum + pt.value, 0),
    [last7DaysSeries]
  );

  const statusBreakdown = useMemo(() => {
    if (!activeSheet || !colMap.statusWd) return [];
    const metricKey = colMap.qtyRequested || colMap.confirmations || colMap.totalOrders;
    const counts = new Map<string, { label: string; rows: number; units: number }>();
    let totalRows = 0;
    let totalUnits = 0;
    let notLoadRows = 0;
    let notLoadUnits = 0;
    let hasLoadComplete = false;

    for (const row of scopedAllRows) {
      const { effectiveStatus } = resolveRowCancellation(row, colMap, cancellationsByDate);
      const val = metricKey ? Number(row[metricKey]) || 0 : 1;
      totalRows += 1;
      totalUnits += val;

      const isLoadComp = effectiveStatus.toLowerCase() === 'load complete';
      const isCanc = isCancelledStatusLabel(effectiveStatus);
      if (isLoadComp) {
        hasLoadComplete = true;
      } else if (!isCanc) {
        notLoadRows += 1;
        notLoadUnits += val;
      }

      const isInProc = normalizeKey(effectiveStatus) === 'inprocess';
      const key =
        effectiveStatus === '' ? EMPTY_STATUS_FILTER : isInProc ? 'In-Process' : effectiveStatus;
      const label =
        effectiveStatus === '' ? 'Sin estado' : isInProc ? 'In-Process' : effectiveStatus;
      const cur = counts.get(key) ?? { label, rows: 0, units: 0 };
      cur.rows += 1;
      cur.units += val;
      counts.set(key, cur);
    }

    const items: { value: string; label: string; rows: number; units: number }[] = [];
    if (hasLoadComplete) {
      items.push({
        value: NOT_LOAD_COMPLETE_FILTER,
        label: '≠ Load Complete (En curso)',
        rows: notLoadRows,
        units: notLoadUnits,
      });
    }
    const inProcessEntry = counts.get('In-Process') ?? {
      label: 'In-Process',
      rows: 0,
      units: 0,
    };
    items.push({ value: 'In-Process', ...inProcessEntry });
    counts.delete('In-Process');

    const sortedStatuses = Array.from(counts.entries())
      .map(([value, info]) => ({ value, ...info }))
      .sort((a, b) => b.units - a.units);
    items.push(...sortedStatuses);
    items.push({ value: '', label: 'Todo', rows: totalRows, units: totalUnits });
    return items;
  }, [activeSheet, colMap, scopedAllRows, cancellationsByDate]);

  const latestDayDate = useMemo(() => {
    if (last7DaysSeries.length === 0) return '';
    return last7DaysSeries[last7DaysSeries.length - 1].date;
  }, [last7DaysSeries]);

  // Confirmations = lo que en la fecha de hoy (o en el Stage Date seleccionado) pasó a Stage (v_QtyStage)
  const todayStageStats = useMemo(() => {
    const todayIso = getTodayIsoDate();
    if (!activeSheet || !colMap.confirmations) {
      return {
        targetDate: stagedFilter || todayIso,
        todayIso,
        isToday: true,
        totalPassedToStage: 0,
        currentlyInStage: 0,
        alreadyLoaded: 0,
        totalStagedBacklog: 0,
        displayValue: 0,
        deltaPct: null as number | null,
      };
    }

    const stageDateCol = colMap.stagedDate || colMap.creationDate;
    const stageMetricKey = colMap.confirmations;

    const dimFilteredRows = activeSheet.rows.filter((row) => {
      if (wdFilter && colMap.wd && String(row[colMap.wd] ?? '') !== wdFilter) return false;
      if (orderTypeFilter && colMap.orderType && String(row[colMap.orderType] ?? '') !== orderTypeFilter)
        return false;
      if (familyFilter && colMap.family && String(row[colMap.family] ?? '') !== familyFilter)
        return false;
      if (
        personalizacionFilter &&
        colMap.personalizacion &&
        String(row[colMap.personalizacion] ?? '') !== personalizacionFilter
      )
        return false;
      if (
        serviceLevelFilter &&
        colMap.serviceLevel &&
        String(row[colMap.serviceLevel] ?? '') !== serviceLevelFilter
      )
        return false;
      if (carrierFilter && colMap.carrier && String(row[colMap.carrier] ?? '') !== carrierFilter)
        return false;
      return true;
    });

    let targetDate = stagedFilter;
    if (!targetDate) {
      if (isDedicatedStageDateCol) {
        // Toma directamente la fecha de hoy cuando existe stagedate en el Excel
        targetDate = todayIso;
      } else if (stageDateCol) {
        for (const r of activeSheet.rows) {
          const d = toIsoDatePart(r[stageDateCol]);
          if (d && parseFlexNumber(r[stageMetricKey]) > 0) {
            if (!targetDate || d > targetDate) targetDate = d;
          }
        }
        if (!targetDate) {
          for (const r of activeSheet.rows) {
            const d = toIsoDatePart(r[stageDateCol]);
            if (d && (!targetDate || d > targetDate)) {
              targetDate = d;
            }
          }
        }
      }
      if (!targetDate) targetDate = todayIso;
    }

    const extractStageUnits = (r: Record<string, string | number | null>): number => {
      const rawCell = r[stageMetricKey];
      const rawStage = Math.max(0, parseFlexNumber(rawCell));
      if (rawStage > 0) return rawStage;
      const isBlankCell = rawCell === null || rawCell === undefined || String(rawCell).trim() === '';
      if (!isBlankCell) return 0;
      const statusLower = colMap.statusWd ? String(r[colMap.statusWd] ?? '').trim().toLowerCase() : '';
      if (
        isDedicatedStageDateCol &&
        (statusLower === 'staged' ||
          statusLower === 'load complete' ||
          statusLower === 'in loading' ||
          statusLower === 'loading') &&
        colMap.qtyRequested
      ) {
        return Math.max(0, parseFlexNumber(r[colMap.qtyRequested]));
      }
      return 0;
    };

    let totalPassedToStage = 0;
    let currentlyInStage = 0;
    let alreadyLoaded = 0;
    let statusFilteredToday = 0;

    for (const r of dimFilteredRows) {
      const d = stageDateCol ? toIsoDatePart(r[stageDateCol]) : '';
      if (targetDate && d !== targetDate) continue;
      const { effectiveStatus } = resolveRowCancellation(r, colMap, cancellationsByDate);
      const statusLower = effectiveStatus.toLowerCase();
      const val = extractStageUnits(r);
      totalPassedToStage += val;

      if (statusLower === 'load complete') {
        alreadyLoaded += val;
      } else if (statusLower === 'staged') {
        currentlyInStage += val;
      }

      if (!statusWdFilter || statusWdFilter === NOT_LOAD_COMPLETE_FILTER) {
        if (!isCancelledStatusLabel(effectiveStatus)) {
          statusFilteredToday += val;
        }
      } else if (statusWdFilter === EMPTY_STATUS_FILTER) {
        if (effectiveStatus === '') statusFilteredToday += val;
      } else if (normalizeKey(statusWdFilter) === 'inprocess') {
        if (normalizeKey(effectiveStatus) === 'inprocess') statusFilteredToday += val;
      } else if (effectiveStatus === statusWdFilter) {
        statusFilteredToday += val;
      }
    }

    const totalStagedBacklog = scopedAllRows.reduce((sum, r) => {
      const st = colMap.statusWd ? String(r[colMap.statusWd] ?? '').trim().toLowerCase() : '';
      if (colMap.statusWd && st !== 'staged') return sum;
      return sum + Math.max(0, parseFlexNumber(r[stageMetricKey]));
    }, 0);

    let prevDate = '';
    if (stageDateCol && targetDate) {
      for (const r of dimFilteredRows) {
        const d = toIsoDatePart(r[stageDateCol]);
        if (d && d < targetDate && (!prevDate || d > prevDate)) {
          prevDate = d;
        }
      }
    }
    let prevTotal = 0;
    if (prevDate && stageDateCol) {
      for (const r of dimFilteredRows) {
        if (toIsoDatePart(r[stageDateCol]) === prevDate) {
          prevTotal += extractStageUnits(r);
        }
      }
    }

    const isDefaultConfirmationsScope =
      !statusWdFilter ||
      statusWdFilter === NOT_LOAD_COMPLETE_FILTER ||
      normalizeKey(statusWdFilter) === 'inprocess' ||
      normalizeKey(statusWdFilter) === 'pending';

    const deltaPct =
      prevTotal > 0 && isDefaultConfirmationsScope
        ? ((totalPassedToStage - prevTotal) / prevTotal) * 100
        : null;

    const displayValue = isDefaultConfirmationsScope
      ? totalPassedToStage
      : statusFilteredToday;

    return {
      targetDate,
      todayIso,
      isToday: targetDate === todayIso,
      totalPassedToStage,
      currentlyInStage,
      alreadyLoaded,
      totalStagedBacklog,
      displayValue,
      deltaPct,
    };
  }, [
    activeSheet,
    colMap,
    isDedicatedStageDateCol,
    wdFilter,
    orderTypeFilter,
    familyFilter,
    personalizacionFilter,
    serviceLevelFilter,
    carrierFilter,
    stagedFilter,
    statusWdFilter,
    scopedAllRows,
    cancellationsByDate,
  ]);

  const latestDayConfirmations = useMemo(() => {
    if (isStageConfirmationsCol && colMap.confirmations) {
      return todayStageStats.displayValue;
    }
    if (last7DaysSeries.length > 0) {
      return last7DaysSeries[last7DaysSeries.length - 1].value;
    }
    if (!colMap.confirmations) return 0;
    return filteredRows.reduce((s, r) => s + (Number(r[colMap.confirmations]) || 0), 0);
  }, [
    isStageConfirmationsCol,
    todayStageStats.displayValue,
    last7DaysSeries,
    filteredRows,
    colMap.confirmations,
  ]);

  const confirmationsDeltaPct = useMemo(() => {
    if (isStageConfirmationsCol) return todayStageStats.deltaPct;
    if (last7DaysSeries.length < 2) return null;
    const prev = last7DaysSeries[last7DaysSeries.length - 2].value;
    const curr = last7DaysSeries[last7DaysSeries.length - 1].value;
    if (prev <= 0) return null;
    return ((curr - prev) / prev) * 100;
  }, [isStageConfirmationsCol, todayStageStats.deltaPct, last7DaysSeries]);

  const wdOpenStats = useMemo(() => {
    const allByWd = new Map<
      string,
      { net: number; confirmed: number; hasNonLoadComplete: boolean }
    >();

    if (activeSheet && colMap.wd && scopedAllRows.length > 0) {
      for (const r of scopedAllRows) {
        const wdVal = String(r[colMap.wd] ?? '').trim();
        if (!wdVal) continue;
        const { net, effectiveStatus } = resolveRowCancellation(r, colMap, cancellationsByDate);
        const statusNorm = effectiveStatus.toLowerCase();
        const shipped = colMap.loaded ? Math.max(0, Number(r[colMap.loaded]) || 0) : 0;
        const confirmed = Math.min(
          net,
          shipped > 0 ? shipped : statusNorm === 'load complete' ? net : 0
        );
        const cur = allByWd.get(wdVal) ?? {
          net: 0,
          confirmed: 0,
          hasNonLoadComplete: false,
        };
        cur.net += net;
        cur.confirmed += confirmed;
        if (statusNorm !== 'load complete' && !isCancelledStatusLabel(effectiveStatus)) {
          cur.hasNonLoadComplete = true;
        }
        allByWd.set(wdVal, cur);
      }
    } else if (detectedSheets.summaryWd) {
      const wdCol = findBestColumn(detectedSheets.summaryWd.columns, ['Working Day', 'WD']);
      const reqCol = findBestColumn(detectedSheets.summaryWd.columns, ['Qty Requested', 'Requested']);
      const cancelCol = findBestColumn(detectedSheets.summaryWd.columns, ['Cancelled', 'Cancel']);
      const pendCol = findBestColumn(detectedSheets.summaryWd.columns, ['Qty Pending', 'Pending']);
      const loadPctCol = findBestColumn(detectedSheets.summaryWd.columns, ['% Loading', 'Col_11']);
      if (wdCol) {
        for (const r of detectedSheets.summaryWd.rows) {
          const wdVal = String(r[wdCol] ?? '').trim();
          if (!wdVal) continue;
          const req = reqCol ? Math.max(0, Number(r[reqCol]) || 0) : 0;
          const cancel = cancelCol ? Math.max(0, Number(r[cancelCol]) || 0) : 0;
          const net = Math.max(0, req - cancel);
          const pending = pendCol ? Math.max(0, Number(r[pendCol]) || 0) : 0;
          const loadPct = loadPctCol ? Number(r[loadPctCol]) : NaN;
          const isDone =
            (Number.isFinite(loadPct) && loadPct >= 99.95) ||
            (pendCol !== '' && pending === 0 && net > 0);
          allByWd.set(wdVal, {
            net,
            confirmed: isDone ? net : Math.max(0, net - pending),
            hasNonLoadComplete: !isDone,
          });
        }
      }
    }

    const wdWaveKeys = Array.from(allByWd.keys()).filter((wd) => /^wd/i.test(wd));
    const hasExplicitWdWaves = wdWaveKeys.length > 0;
    const preWaveCodes = hasExplicitWdWaves
      ? Array.from(allByWd.keys())
          .filter((wd) => !/^wd/i.test(wd))
          .sort((a, b) => a.localeCompare(b))
      : [];

    const completed100Wds: string[] = [];
    const activeWds: string[] = [];
    const completionMap = new Map<string, { pct: number; is100: boolean }>();

    for (const [wd, info] of Array.from(allByWd.entries()).sort(([a], [b]) => a.localeCompare(b))) {
      const pct = info.net > 0 ? (info.confirmed / info.net) * 100 : info.hasNonLoadComplete ? 0 : 100;
      const is100 = pct >= 99.95 || (!info.hasNonLoadComplete && info.net > 0);
      completionMap.set(wd, { pct: Math.min(100, pct), is100 });
      if (hasExplicitWdWaves && !/^wd/i.test(wd)) continue;
      if (is100) {
        completed100Wds.push(wd);
      } else {
        activeWds.push(wd);
      }
    }

    return {
      totalWds: completed100Wds.length + activeWds.length,
      completed100Wds,
      activeWds,
      preWaveCodes,
      completionMap,
    };
  }, [detectedSheets.summaryWd, activeSheet, scopedAllRows, colMap, cancellationsByDate]);

  const cancelledMtd = useMemo(() => {
    if (cancellationsByDate.total > 0) return cancellationsByDate.total;
    if (detectedSheets.summaryWd) {
      const cancelCol = findBestColumn(detectedSheets.summaryWd.columns, ['Cancelled', 'Cancel']);
      if (cancelCol) {
        return detectedSheets.summaryWd.rows.reduce((s, r) => s + (Number(r[cancelCol]) || 0), 0);
      }
    }
    if (!activeSheet || !colMap.qtyCancel) return 0;
    return activeSheet.rows.reduce((s, r) => s + (Number(r[colMap.qtyCancel]) || 0), 0);
  }, [cancellationsByDate.total, detectedSheets.summaryWd, activeSheet, colMap.qtyCancel]);

  const splitByWd = useMemo(() => {
    if (!colMap.wd) return [];
    const normConf = colMap.confirmations ? normalizeKey(colMap.confirmations) : '';
    const usesStageConfirmations = STAGE_METRIC_KEYS.has(normConf);
    const usesDedicatedConfirmations = normConf === 'confirmations' || usesStageConfirmations;
    const metricKey = usesDedicatedConfirmations
      ? colMap.confirmations
      : colMap.qtyRequested || colMap.confirmations || colMap.totalOrders;

    const sourceRows =
      !usesStageConfirmations &&
      normConf === 'confirmations' &&
      latestDayDate &&
      !dateFrom &&
      !dateTo
        ? filteredRows.filter((r) => String(r[colMap.creationDate] ?? '').slice(0, 10) === latestDayDate)
        : filteredRows;

    const map = new Map<string, number>();
    for (const r of sourceRows) {
      const key = String(r[colMap.wd] ?? '').trim() || '(Sin WD)';
      const val = metricKey ? Number(r[metricKey]) || 0 : 1;
      map.set(key, (map.get(key) ?? 0) + val);
    }
    const allEntries = Array.from(map.entries())
      .map(([wd, value]) => ({ wd, value }))
      .sort((a, b) => a.wd.localeCompare(b.wd));

    if (usesStageConfirmations) {
      const nonZero = allEntries.filter((e) => e.value > 0);
      if (nonZero.length > 0) return nonZero;
      if (colMap.qtyRequested && sourceRows.length > 0) {
        const reqMap = new Map<string, number>();
        for (const r of sourceRows) {
          const key = String(r[colMap.wd] ?? '').trim() || '(Sin WD)';
          const val = Number(r[colMap.qtyRequested]) || 0;
          reqMap.set(key, (reqMap.get(key) ?? 0) + val);
        }
        return Array.from(reqMap.entries())
          .map(([wd, value]) => ({ wd, value }))
          .sort((a, b) => a.wd.localeCompare(b.wd));
      }
    }
    return allEntries;
  }, [filteredRows, colMap, latestDayDate, dateFrom, dateTo]);

  const splitByWdTotal = useMemo(
    () => splitByWd.reduce((s, x) => s + x.value, 0),
    [splitByWd]
  );

  const splitByWdMax = useMemo(
    () => Math.max(1, ...splitByWd.map((x) => x.value)),
    [splitByWd]
  );

  const activePie1Col =
    pie1Mode === 'orderType'
      ? colMap.orderType
      : pie1Mode === 'family'
        ? colMap.family || colMap.orderType || colMap.personalizacion
        : colMap.personalizacion || colMap.orderType || colMap.family;
  const effectivePie1Kind: 'orderType' | 'family' | 'personalizacion' = pie1Mode;

  const pie1ModeOptions = useMemo(() => {
    const opts: { value: 'orderType' | 'family' | 'personalizacion'; label: string }[] = [
      { value: 'orderType', label: 'OrdTyp' },
    ];
    const seenCols = new Set<string>();
    if (colMap.orderType) seenCols.add(colMap.orderType);
    if (colMap.family && !seenCols.has(colMap.family)) {
      seenCols.add(colMap.family);
      opts.push({ value: 'family', label: 'Familia' });
    }
    if (colMap.personalizacion && !seenCols.has(colMap.personalizacion)) {
      seenCols.add(colMap.personalizacion);
      opts.push({ value: 'personalizacion', label: 'Personaliz.' });
    }
    return opts.length > 1 ? opts : undefined;
  }, [colMap.orderType, colMap.family, colMap.personalizacion]);

  const activePie2Col =
    pie2Mode === 'carrier'
      ? colMap.carrier || colMap.serviceLevel || colMap.family
      : colMap.serviceLevel || colMap.carrier || colMap.family;

  const orderTypeEntries = useMemo(() => {
    if (!activePie1Col) return [];
    const metricKey = colMap.qtyRequested || colMap.totalOrders || colMap.confirmations;
    const map = new Map<string, number>();
    for (const r of filteredRows) {
      const k = String(r[activePie1Col] ?? '').trim() || '(Sin dato)';
      const v = metricKey ? Number(r[metricKey]) || 0 : 1;
      map.set(k, (map.get(k) ?? 0) + v);
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredRows, colMap, activePie1Col]);

  const familyEntries = useMemo(() => {
    if (!activePie2Col) return [];
    const metricKey = colMap.qtyRequested || colMap.totalOrders || colMap.confirmations;
    const map = new Map<string, number>();
    for (const r of filteredRows) {
      const k = String(r[activePie2Col] ?? '').trim() || '(Sin dato)';
      const v = metricKey ? Number(r[metricKey]) || 0 : 1;
      map.set(k, (map.get(k) ?? 0) + v);
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredRows, colMap, activePie2Col]);

  const orderTypePie = useMemo(
    () => buildPieSlices(orderTypeEntries, 95, 62, 36),
    [orderTypeEntries]
  );
  const familyPie = useMemo(
    () => buildPieSlices(familyEntries, 95, 62, 36),
    [familyEntries]
  );

  const isShowingFullTable =
    tableIncludeCompleted && (statusWdFilter === NOT_LOAD_COMPLETE_FILTER || statusWdFilter === '');

  const tableSourceRows = isShowingFullTable ? scopedAllRows : filteredRows;

  const dailySummaryRows = useMemo(() => {
    const groupKey = colMap.creationDate;
    const map = new Map<
      string,
      {
        date: string;
        ordersSet: Set<string>;
        rowCount: number;
        totalOrdersSum: number;
        qtyRequested: number;
        qtyCancel: number;
        inProcess: number;
        inPicking: number;
        inPacking: number;
        staged: number;
        inLoading: number;
        loaded: number;
      }
    >();

    for (const r of tableSourceRows) {
      const rawDate = groupKey ? String(r[groupKey] ?? '').trim() : '';
      const d = groupKey ? toIsoDatePart(r[groupKey]) || rawDate || '(Sin fecha)' : 'Total';
      const cur = map.get(d) ?? {
        date: d,
        ordersSet: new Set<string>(),
        rowCount: 0,
        totalOrdersSum: 0,
        qtyRequested: 0,
        qtyCancel: 0,
        inProcess: 0,
        inPicking: 0,
        inPacking: 0,
        staged: 0,
        inLoading: 0,
        loaded: 0,
      };
      cur.rowCount += 1;
      const orderId = colMap.outboundOrder ? String(r[colMap.outboundOrder] ?? '').trim() : '';
      if (orderId) {
        cur.ordersSet.add(orderId);
      }
      if (colMap.totalOrders) {
        cur.totalOrdersSum += Number(r[colMap.totalOrders]) || 0;
      }

      const { req, cancel, net, effectiveStatus } = resolveRowCancellation(
        r,
        colMap,
        cancellationsByDate
      );

      const stageCounts = decomposeOperationalRow({
        net,
        rowStatusRaw: effectiveStatus,
        hasStatusCol: Boolean(colMap.statusWd),
        pendRaw: colMap.inProcess ? Math.max(0, Number(r[colMap.inProcess]) || 0) : 0,
        pickRaw: colMap.inPicking ? Math.max(0, Number(r[colMap.inPicking]) || 0) : 0,
        packRaw: colMap.inPacking ? Math.max(0, Number(r[colMap.inPacking]) || 0) : 0,
        stageRaw:
          isStageConfirmationsCol && colMap.confirmations
            ? Math.max(0, Number(r[colMap.confirmations]) || 0)
            : 0,
        loadRaw: colMap.inLoading ? Math.max(0, Number(r[colMap.inLoading]) || 0) : 0,
        shipRaw: colMap.loaded ? Math.max(0, Number(r[colMap.loaded]) || 0) : 0,
      });

      cur.qtyRequested += req;
      cur.qtyCancel += cancel;
      cur.inProcess += stageCounts.inProcess;
      cur.inPicking += stageCounts.inPicking;
      cur.inPacking += stageCounts.inPacking;
      cur.staged += stageCounts.staged;
      cur.inLoading += stageCounts.inLoading;
      cur.loaded += stageCounts.loaded;
      map.set(d, cur);
    }

    return Array.from(map.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((row) => {
        const ordersCount = colMap.totalOrders
          ? row.totalOrdersSum
          : row.ordersSet.size > 0
            ? row.ordersSet.size
            : row.rowCount;
        const cancelFromSheet3 = cancellationsByDate.map.get(row.date) ?? 0;
        const qtyCancel = row.qtyCancel > 0 ? row.qtyCancel : cancelFromSheet3;
        const denom = Math.max(0, row.qtyRequested - qtyCancel);
        const inHouseDone = row.loaded + row.inLoading + row.staged + row.inPacking + row.inPicking;
        return {
          date: row.date,
          totalOrders: ordersCount,
          qtyRequested: row.qtyRequested,
          qtyCancel,
          inProcess: row.inProcess,
          inPicking: row.inPicking,
          inPacking: row.inPacking,
          staged: row.staged,
          inLoading: row.inLoading,
          loaded: row.loaded,
          pickPct: denom > 0 ? (row.inPicking / denom) * 100 : 0,
          inHousePct: denom > 0 ? (inHouseDone / denom) * 100 : 0,
          shippedPct: denom > 0 ? (row.loaded / denom) * 100 : 0,
          progressPct: denom > 0 ? (row.loaded / denom) * 100 : 0,
        };
      });
  }, [
    tableSourceRows,
    colMap,
    isStageConfirmationsCol,
    cancellationsByDate,
  ]);

  const grandTotals = useMemo(() => {
    const acc = {
      totalOrders: 0,
      qtyRequested: 0,
      qtyCancel: 0,
      inProcess: 0,
      inPicking: 0,
      inPacking: 0,
      staged: 0,
      inLoading: 0,
      loaded: 0,
    };
    for (const r of dailySummaryRows) {
      acc.totalOrders += r.totalOrders;
      acc.qtyRequested += r.qtyRequested;
      acc.qtyCancel += r.qtyCancel;
      acc.inProcess += r.inProcess;
      acc.inPicking += r.inPicking;
      acc.inPacking += r.inPacking;
      acc.staged += r.staged;
      acc.inLoading += r.inLoading;
      acc.loaded += r.loaded;
    }
    return acc;
  }, [dailySummaryRows]);

  const outOfRangePendingUnits = useMemo(() => {
    if (!activeSheet || !colMap.creationDate || (!dateFrom && !dateTo)) return 0;
    let total = 0;
    for (const r of activeSheet.rows) {
      if (stagedFilter && colMap.stagedDate && toIsoDatePart(r[colMap.stagedDate]) !== stagedFilter)
        continue;
      if (wdFilter && colMap.wd && String(r[colMap.wd] ?? '') !== wdFilter) continue;
      if (orderTypeFilter && colMap.orderType && String(r[colMap.orderType] ?? '') !== orderTypeFilter)
        continue;
      if (familyFilter && colMap.family && String(r[colMap.family] ?? '') !== familyFilter)
        continue;
      if (
        personalizacionFilter &&
        colMap.personalizacion &&
        String(r[colMap.personalizacion] ?? '') !== personalizacionFilter
      )
        continue;
      if (
        serviceLevelFilter &&
        colMap.serviceLevel &&
        String(r[colMap.serviceLevel] ?? '') !== serviceLevelFilter
      )
        continue;
      if (carrierFilter && colMap.carrier && String(r[colMap.carrier] ?? '') !== carrierFilter)
        continue;

      const d = toIsoDatePart(r[colMap.creationDate]);
      const inRange = (!dateFrom || (d && d >= dateFrom)) && (!dateTo || (d && d <= dateTo));
      if (inRange) continue;

      const { net, effectiveStatus } = resolveRowCancellation(r, colMap, cancellationsByDate);
      if (isCancelledStatusLabel(effectiveStatus) || net <= 0) continue;
      const dec = decomposeOperationalRow({
        net,
        rowStatusRaw: effectiveStatus,
        hasStatusCol: Boolean(colMap.statusWd),
        pendRaw: colMap.inProcess ? Math.max(0, Number(r[colMap.inProcess]) || 0) : 0,
        pickRaw: colMap.inPicking ? Math.max(0, Number(r[colMap.inPicking]) || 0) : 0,
        packRaw: colMap.inPacking ? Math.max(0, Number(r[colMap.inPacking]) || 0) : 0,
        stageRaw:
          isStageConfirmationsCol && colMap.confirmations
            ? Math.max(0, Number(r[colMap.confirmations]) || 0)
            : 0,
        loadRaw: colMap.inLoading ? Math.max(0, Number(r[colMap.inLoading]) || 0) : 0,
        shipRaw: colMap.loaded ? Math.max(0, Number(r[colMap.loaded]) || 0) : 0,
      });
      total += dec.inProcess;
    }
    return total;
  }, [
    activeSheet,
    colMap,
    dateFrom,
    dateTo,
    stagedFilter,
    wdFilter,
    orderTypeFilter,
    familyFilter,
    personalizacionFilter,
    serviceLevelFilter,
    carrierFilter,
    isStageConfirmationsCol,
    cancellationsByDate,
  ]);

  const crossedCancelledSummary = useMemo(() => {
    let rows = 0;
    let units = 0;
    let inScopeUnits = 0;
    if (!activeSheet) return { rows, units, inScopeUnits };
    for (const r of activeSheet.rows) {
      const res = resolveRowCancellation(r, colMap, cancellationsByDate);
      if (res.isCrossedCancelled) {
        rows += 1;
        units += res.cancel;
      }
    }
    for (const r of tableSourceRows) {
      const res = resolveRowCancellation(r, colMap, cancellationsByDate);
      if (res.isCrossedCancelled) {
        inScopeUnits += res.cancel;
      }
    }
    return { rows, units, inScopeUnits };
  }, [activeSheet, tableSourceRows, colMap, cancellationsByDate]);

  const hasLoadedUnits = grandTotals.loaded > 0;

  const overallProgressPct = useMemo(() => {
    const denom = Math.max(0, grandTotals.qtyRequested - grandTotals.qtyCancel);
    if (denom <= 0) return 0;
    if (grandTotals.loaded > 0) {
      return (grandTotals.loaded / denom) * 100;
    }
    const inHouseDone =
      grandTotals.inLoading > 0
        ? grandTotals.inLoading
        : grandTotals.staged > 0
          ? grandTotals.staged
          : grandTotals.inPacking > 0
            ? grandTotals.inPacking
            : grandTotals.inPicking;
    return (inHouseDone / denom) * 100;
  }, [grandTotals]);

  const inCourseAnalysis = useMemo(() => {
    const decomposeRows = (rows: Record<string, string | number | null>[]) => {
      const ordersSet = new Set<string>();
      const confirmedOrdersSet = new Set<string>();
      const activeOrdersSet = new Set<string>();
      let rowOrdersFallback = 0;
      let confirmedOrdersFallback = 0;
      let activeOrdersFallback = 0;
      let totalRequested = 0;
      let totalCancel = 0;
      let totalNet = 0;
      let confirmedUnits = 0;
      let activeTotal = 0;

      let inProcessNow = 0;
      let inPickingNow = 0;
      let inPackingNow = 0;
      let inStageNow = 0;
      let inLoadingNow = 0;

      for (const r of rows) {
        const { req, cancel, net, orderId, effectiveStatus } = resolveRowCancellation(
          r,
          colMap,
          cancellationsByDate
        );
        if (orderId) ordersSet.add(orderId);
        const orderWeight = colMap.totalOrders ? Number(r[colMap.totalOrders]) || 0 : 1;
        rowOrdersFallback += orderWeight;

        const stageCounts = decomposeOperationalRow({
          net,
          rowStatusRaw: effectiveStatus,
          hasStatusCol: Boolean(colMap.statusWd),
          pendRaw: colMap.inProcess ? Math.max(0, Number(r[colMap.inProcess]) || 0) : 0,
          pickRaw: colMap.inPicking ? Math.max(0, Number(r[colMap.inPicking]) || 0) : 0,
          packRaw: colMap.inPacking ? Math.max(0, Number(r[colMap.inPacking]) || 0) : 0,
          stageRaw:
            isStageConfirmationsCol && colMap.confirmations
              ? Math.max(0, Number(r[colMap.confirmations]) || 0)
              : 0,
          loadRaw: colMap.inLoading ? Math.max(0, Number(r[colMap.inLoading]) || 0) : 0,
          shipRaw: colMap.loaded ? Math.max(0, Number(r[colMap.loaded]) || 0) : 0,
        });

        totalRequested += req;
        totalCancel += cancel;
        totalNet += net;

        const rowConfirmed = stageCounts.loaded;
        const rowRemaining = Math.max(0, net - rowConfirmed);
        confirmedUnits += rowConfirmed;
        activeTotal += rowRemaining;

        if (rowConfirmed > 0 && rowRemaining === 0) {
          confirmedOrdersFallback += orderWeight;
        }
        if (rowRemaining > 0) {
          activeOrdersFallback += orderWeight;
        }
        if (rowConfirmed > 0 && orderId) confirmedOrdersSet.add(orderId);
        if (rowRemaining > 0 && orderId) activeOrdersSet.add(orderId);

        inProcessNow += stageCounts.inProcess;
        inPickingNow += stageCounts.inPicking;
        inPackingNow += stageCounts.inPacking;
        inStageNow += stageCounts.staged;
        inLoadingNow += stageCounts.inLoading;
      }

      return {
        totalOrders: colMap.totalOrders ? rowOrdersFallback : ordersSet.size || rows.length,
        confirmedOrders: colMap.totalOrders ? confirmedOrdersFallback : confirmedOrdersSet.size,
        activeOrders: colMap.totalOrders ? activeOrdersFallback : activeOrdersSet.size,
        totalRequested,
        totalCancel,
        totalNet,
        confirmedUnits,
        activeTotal,
        inProcessNow,
        inPickingNow,
        inPackingNow,
        inStageNow,
        inLoadingNow,
      };
    };

    const globalScope = decomposeRows(scopedAllRows);
    const activeScope = decomposeRows(filteredRows);

    let topBacklogDate = '';
    let topBacklogUnits = 0;
    for (const r of dailySummaryRows) {
      const backlog = Math.max(0, r.qtyRequested - r.qtyCancel - r.loaded);
      if (backlog > topBacklogUnits) {
        topBacklogUnits = backlog;
        topBacklogDate = r.date;
      }
    }

    const stages = [
      { key: 'Pending', units: activeScope.inProcessNow },
      { key: 'In Picking', units: activeScope.inPickingNow },
      { key: 'In Packing', units: activeScope.inPackingNow },
      { key: 'En Stage', units: activeScope.inStageNow },
      { key: 'In Loading', units: activeScope.inLoadingNow },
    ].sort((a, b) => b.units - a.units);

    const dominant = stages[0];
    let bottleneck = 'Operación balanceada';
    if (activeScope.activeTotal > 0 && dominant && dominant.units > 0) {
      const share = ((dominant.units / activeScope.activeTotal) * 100).toFixed(1);
      bottleneck = `Mayor carga actual en ${dominant.key} (${formatDotInt(dominant.units)} unids · ${share}%)`;
    } else if (globalScope.confirmedUnits > 0 && activeScope.activeTotal === 0) {
      bottleneck = '100% Confirmado / Despachado en el alcance';
    }

    return {
      globalScope,
      activeScope,
      topBacklogDate,
      bottleneck,
    };
  }, [
    scopedAllRows,
    filteredRows,
    dailySummaryRows,
    colMap,
    isStageConfirmationsCol,
    cancellationsByDate,
  ]);

  const cancelRatePct = useMemo(() => {
    if (grandTotals.qtyRequested <= 0) return 0;
    return (cancelledMtd / grandTotals.qtyRequested) * 100;
  }, [cancelledMtd, grandTotals.qtyRequested]);

  const trendSvg = useMemo(() => {
    const width = 440;
    const height = 132;
    const padX = 34;
    const padTop = 22;
    const padBottom = 22;
    if (last7DaysSeries.length === 0) {
      return { width, height, points: [], linePath: '', areaPath: '', padBottom };
    }
    const vals = last7DaysSeries.map((p) => p.value);
    const minVal = Math.min(...vals) * 0.8;
    const maxVal = Math.max(1, ...vals) * 1.12;
    const span = maxVal - minVal || 1;
    const innerW = width - padX * 2;
    const innerH = height - padTop - padBottom;
    const baselineY = height - padBottom;

    const points = last7DaysSeries.map((pt, idx) => {
      const x =
        last7DaysSeries.length === 1
          ? padX + innerW / 2
          : padX + (idx / (last7DaysSeries.length - 1)) * innerW;
      const y = padTop + innerH - ((pt.value - minVal) / span) * innerH;
      return { ...pt, x, y };
    });

    const linePath = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${baselineY} L ${points[0].x.toFixed(1)} ${baselineY} Z`
        : '';

    return { width, height, points, linePath, areaPath, padBottom };
  }, [last7DaysSeries]);

  const exportB2CCsv = () => {
    if (dailySummaryRows.length === 0) return;
    const header = [
      'Creation_date',
      'Total_Orders',
      'Qty Requested',
      'Qty Cancel',
      'Pending',
      'In Picking',
      'In Packing',
      ...(isStageConfirmationsCol ? ['Staged (v_QtyStage)'] : []),
      'In Loading',
      'Loaded',
      '%progress',
    ].join(',');
    const lines = dailySummaryRows.map((r) =>
      [
        formatShortDate(r.date),
        r.totalOrders,
        r.qtyRequested,
        r.qtyCancel,
        r.inProcess,
        r.inPicking,
        r.inPacking,
        ...(isStageConfirmationsCol ? [r.staged] : []),
        r.inLoading,
        r.loaded,
        formatPct(hasLoadedUnits ? r.shippedPct : r.inHousePct),
      ].join(',')
    );
    const blob = new Blob([[header, ...lines].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ADIDAS_Operational_Status_B2C_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return (
      <div className="space-y-3">
        <div className="h-14 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-2.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-56 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!dataset || !activeSheet) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center max-w-2xl mx-auto mt-8 shadow-xs">
        <h2 className="text-xl font-semibold text-slate-900">
          Operational Status (B2C) · ADIDAS sin datos cargados
        </h2>
        <p className="text-sm text-slate-500 mt-2">
          Sube tu archivo Excel ADIDAS (.xlsx / .csv) para ver el análisis operativo en tiempo real.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
          <button
            type="button"
            onClick={() => quickFileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#003366] hover:bg-[#00244d] rounded-xl cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Cargar Excel ADIDAS
          </button>
        </div>
      </div>
    );
  }

  const hasAnyFilter = Boolean(
    wdFilter ||
      orderTypeFilter ||
      familyFilter ||
      stagedFilter ||
      personalizacionFilter ||
      serviceLevelFilter ||
      carrierFilter ||
      dateFrom ||
      dateTo
  );

  const clearAllFilters = () => {
    setWdFilter('');
    setOrderTypeFilter('');
    setFamilyFilter('');
    setStagedFilter('');
    setPersonalizacionFilter('');
    setServiceLevelFilter('');
    setCarrierFilter('');
    setDateFrom('');
    setDateTo('');
  };

  const triggerQuickUpload = () => {
    if (onQuickUploadFile) {
      quickFileInputRef.current?.click();
    } else if (onOpenConnector) {
      onOpenConnector();
    }
  };

  return (
    <div className="space-y-2.5">
      <input
        ref={quickFileInputRef}
        type="file"
        accept=".xlsx,.xlsm,.xlsb,.xls,.csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && onQuickUploadFile) {
            setIsQuickUploading(true);
            void onQuickUploadFile(file).finally(() => setIsQuickUploading(false));
          }
          e.target.value = '';
        }}
      />

      {/* Compact Executive Header Bar with Kuehne+Nagel & ADIDAS Identity */}
      <motion.section
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="bg-[#062E5D] text-white rounded-xl px-3 sm:px-4 py-2.5 shadow-sm border border-[#0E4380]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
            <img
              src="/assets/aistudio/image_6bf07fe9.png"
              alt="Kuehne+Nagel"
              referrerPolicy="no-referrer"
              className="h-7 sm:h-8 w-auto object-contain rounded shrink-0"
            />
            <div className="bg-white rounded-lg px-2 py-1 shadow-xs border border-white/80 flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/image_f4c330bb.png"
                alt="ADIDAS"
                referrerPolicy="no-referrer"
                className="h-6 sm:h-7 w-auto object-contain mix-blend-multiply"
              />
            </div>
            <div className="h-7 w-px bg-white/20 hidden sm:block" />
            <div className="min-w-0">
              <h1 className="font-display text-sm sm:text-base lg:text-lg font-bold tracking-tight text-white truncate">
                Operational Status (B2C) · ADIDAS
              </h1>
              <div className="text-[11px] text-sky-200/85 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 truncate">
                <span
                  className={
                    cloudSyncStatus === 'local' && dataset.source !== 'sample'
                      ? 'text-amber-300 font-semibold'
                      : 'text-emerald-300 font-semibold'
                  }
                >
                  {dataset.source === 'sample'
                    ? 'Plantilla de referencia'
                    : cloudSyncStatus === 'cloud'
                      ? 'En línea · Base de datos + Nube'
                      : cloudSyncStatus === 'server'
                        ? 'En línea · Base de datos'
                        : 'Vista local'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono truncate max-w-[160px] sm:max-w-xs">{dataset.fileName}</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="hidden sm:inline">
                  {SOURCE_LABELS[dataset.source]}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 ml-auto">
            <motion.div
              key={dataset.uploadedAt}
              initial={{ opacity: 0.45, scale: 0.96, y: -3 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="kn-update-badge bg-white/12 border border-white/25 rounded-xl px-3 sm:px-3.5 py-1.5 flex items-center gap-2 sm:gap-2.5 shrink-0"
            >
              <Clock className="w-4 h-4 text-sky-300 shrink-0" />
              <div className="leading-tight">
                <div className="text-[9px] sm:text-[10px] font-semibold uppercase tracking-wider text-sky-200/90">
                  Last Update
                </div>
                <div className="text-sm sm:text-base lg:text-[17px] font-mono font-bold tabular-nums text-white tracking-tight">
                  {formatTimestampEs(dataset.uploadedAt)}
                </div>
              </div>
            </motion.div>

            <button
              type="button"
              onClick={() => setShowHeaderActions((v) => !v)}
              aria-expanded={showHeaderActions}
              className={`kn-tab-hover inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showHeaderActions
                  ? 'bg-white text-[#062E5D] border-white shadow-xs'
                  : 'bg-white/12 hover:bg-white/20 text-white border-white/25'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Acciones</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  showHeaderActions ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>
        </div>

        {/* Collapsible Header Action Buttons (hidden by default to maximize dashboard space) */}
        <AnimatePresence initial={false}>
          {showHeaderActions && (
            <motion.div
              key="header-actions-drawer"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="mt-2.5 pt-2.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={triggerQuickUpload}
                  disabled={isQuickUploading || isRefreshing}
                  className="kn-tab-hover inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap bg-white text-[#062E5D] hover:bg-sky-50 border-white shadow-2xs disabled:opacity-60 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isQuickUploading ? 'Guardando en línea...' : 'Cargar Excel'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (subView !== 'b2c') {
                      setSubView('b2c');
                      setShowSheetsPanel(false);
                    } else {
                      setShowSheetsPanel((v) => !v);
                    }
                  }}
                  className={`kn-tab-hover inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    showSheetsPanel || subView !== 'b2c'
                      ? 'bg-white text-[#062E5D] border-white'
                      : 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                  }`}
                >
                  <TableProperties className="w-3.5 h-3.5" />
                  <span>{subView !== 'b2c' ? 'Volver al Dashboard' : 'Ver hojas Excel'}</span>
                </button>

                {subView === 'b2c' && (
                  <button
                    type="button"
                    onClick={() => setShowMapper((v) => !v)}
                    className="kn-tab-hover inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-100 bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Mapear columnas</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Auto-actualización"
                  value={autoRefreshSec}
                  onChange={(e) => onChangeAutoRefresh(Number(e.target.value))}
                  className="text-xs font-medium text-white bg-white/10 border border-white/20 rounded-lg px-2.5 py-1.5 focus:outline-none hover:bg-white/15 cursor-pointer"
                >
                  <option value={0} className="text-slate-900">Auto: Manual</option>
                  <option value={15} className="text-slate-900">Auto: 15s</option>
                  <option value={30} className="text-slate-900">Auto: 30s</option>
                  <option value={60} className="text-slate-900">Auto: 1 min</option>
                  <option value={300} className="text-slate-900">Auto: 5 min</option>
                </select>

                <button
                  type="button"
                  onClick={onRefreshNow}
                  disabled={isRefreshing}
                  className="kn-tab-hover inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  <span>Actualizar</span>
                </button>

                <button
                  type="button"
                  onClick={exportB2CCsv}
                  className="kn-tab-hover inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#062E5D] bg-white hover:bg-sky-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Hidden by default: revealed when user opens "Ver hojas Excel" */}
        <AnimatePresence initial={false}>
          {(showSheetsPanel || subView !== 'b2c') && (
            <motion.div
              key="sheets-drawer"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="mt-2.5 pt-2.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1 bg-black/20 p-1 rounded-lg overflow-x-auto max-w-full">
                <button
                  type="button"
                  onClick={() => setSubView('b2c')}
                  className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                    subView === 'b2c'
                      ? 'bg-white text-[#062E5D]'
                      : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                  }`}
                >
                  Operational Status (B2C)
                </button>
                {detectedSheets.summaryWd && (
                  <button
                    type="button"
                    onClick={() => setSubView('sheet1')}
                    className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                      subView === 'sheet1'
                        ? 'bg-white text-[#062E5D]'
                        : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    Hoja 1 · Resumen WD
                  </button>
                )}
                {detectedSheets.detailCabecera && (
                  <button
                    type="button"
                    onClick={() => setSubView('sheet2')}
                    className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                      subView === 'sheet2'
                        ? 'bg-white text-[#062E5D]'
                        : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    Hoja 2 · Cabecera
                  </button>
                )}
                {detectedSheets.cancellations && (
                  <button
                    type="button"
                    onClick={() => setSubView('sheet3')}
                    className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                      subView === 'sheet3'
                        ? 'bg-white text-[#062E5D]'
                        : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    Hoja 3 · Cancelaciones
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSubView('raw')}
                  className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                    subView === 'raw'
                      ? 'bg-white text-[#062E5D]'
                      : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                  }`}
                >
                  Explorador completo
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSubView('b2c');
                  setShowSheetsPanel(false);
                }}
                className="text-xs text-sky-200 hover:text-white"
              >
                Ocultar pestañas
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>

      <AnimatePresence mode="wait" initial={false}>
        {/* Sub-view: Raw Explorer */}
        {subView === 'raw' && (
          <motion.div
            key="subview-raw"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <DashboardView
              dataset={dataset}
              isLoading={isLoading}
              isRefreshing={isRefreshing}
              autoRefreshSec={autoRefreshSec}
              onChangeAutoRefresh={onChangeAutoRefresh}
              onRefreshNow={onRefreshNow}
              onOpenConnector={triggerQuickUpload}
              onLoadSample={onLoadSample}
            />
          </motion.div>
        )}

        {/* Sub-view: Hoja 1 Resumen WD */}
        {subView === 'sheet1' && detectedSheets.summaryWd && (
          <motion.div
            key="subview-sheet1"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <Sheet1SummaryTable sheet={detectedSheets.summaryWd} />
          </motion.div>
        )}

        {/* Sub-view: Hoja 2 Cabecera */}
        {subView === 'sheet2' && detectedSheets.detailCabecera && (
          <motion.div
            key="subview-sheet2"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <SimpleSheetTable
              title={`Hoja 2 · ${detectedSheets.detailCabecera.name} (${detectedSheets.detailCabecera.rowCount} filas)`}
              sheet={detectedSheets.detailCabecera}
            />
          </motion.div>
        )}

        {/* Sub-view: Hoja 3 Cancelaciones */}
        {subView === 'sheet3' && detectedSheets.cancellations && (
          <motion.div
            key="subview-sheet3"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <SimpleSheetTable
              title={`Hoja 3 · ${detectedSheets.cancellations.name} (${detectedSheets.cancellations.rowCount} cancelaciones)`}
              sheet={detectedSheets.cancellations}
            />
          </motion.div>
        )}

        {/* Sub-view: Operational Status (B2C) — Compact Single-Screen Layout */}
        {subView === 'b2c' && (
          <motion.div
            key={`subview-b2c-${dataset.id}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-2.5"
          >

            {activeSheet.truncated && (
              <div className="bg-amber-50 border border-amber-200 text-amber-950 rounded-lg px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                <span>
                  Vista previa en la nube ({formatDotInt(activeSheet.rows.length)} de{' '}
                  {formatDotInt(activeSheet.rowCount)} filas). Sube el Excel directamente en este servidor si quieres analizar el 100% de las filas sin recorte.
                </span>
                <button
                  type="button"
                  onClick={triggerQuickUpload}
                  className="px-2.5 py-1 text-xs font-semibold bg-[#062E5D] text-white rounded-md hover:bg-[#0A3B75]"
                >
                  Cargar Excel completo
                </button>
              </div>
            )}

            <AnimatePresence initial={false}>
              {showMapper && (
                <motion.div
                  key="column-mapper"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Mapeo de columnas de Hoja ({activeSheet.name})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowMapper(false)}
                      className="text-xs text-slate-500 hover:text-slate-800"
                    >
                      Cerrar
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                    {(
                      [
                        ['creationDate', 'Creation Date'],
                        ['stagedDate', 'Staged Date / InsertedDate'],
                        ['wd', 'Working Day'],
                        ['statusWd', 'Status'],
                        ['orderType', 'OutboundOrderType'],
                        ['personalizacion', 'Personalización / Rush'],
                        ['family', 'Family / Categoría'],
                        ['confirmations', 'Confirmations (v_QtyStage)'],
                        ['outboundOrder', 'Outbound Order'],
                        ['qtyRequested', 'Qty Requested'],
                        ['inProcess', 'Qty Pending'],
                        ['inPicking', 'Qty in Picking'],
                        ['loaded', 'ShippedQuantity'],
                      ] as [keyof ColumnMap, string][]
                    ).map(([field, label]) => (
                      <div key={field}>
                        <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                          {label}
                        </label>
                        <select
                          value={colMap[field]}
                          onChange={(e) =>
                            setColMap((prev) => ({ ...prev, [field]: e.target.value }))
                          }
                          className="w-full text-xs bg-slate-50 border border-slate-200 rounded px-2 py-1"
                        >
                          <option value="">(Ninguna)</option>
                          {activeSheet.columns.map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Row 1: Exact 4-Box KPI Strip Matching Reference Layout */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 items-stretch">
              {/* Stage Date */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: 0.02, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-2 bg-white border border-slate-300 hover:border-[#062E5D] rounded-lg px-3 py-2 flex flex-col justify-between kn-card-hover group"
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-[#062E5D] transition-colors truncate">
                    {isDedicatedStageDateCol ? colMap.stagedDate : 'Stage Date'}
                  </span>
                  {!isDedicatedStageDateCol && colMap.stagedDate && (
                    <span
                      title={`El Excel actual no incluye columna "stagedate"; usando "${colMap.stagedDate}"`}
                      className="text-[9px] font-semibold px-1 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0"
                    >
                      Sin stagedate
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {stagedFilter && (
                    <button
                      type="button"
                      onClick={() => setStagedFilter('')}
                      className="text-[10px] font-semibold text-[#002E63] hover:underline cursor-pointer"
                    >
                      Hoy
                    </button>
                  )}
                  <Calendar className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#062E63] transition-colors" />
                </div>
              </div>
              <select
                aria-label="Filtrar por Stage Date"
                value={stagedFilter}
                onChange={(e) => setStagedFilter(e.target.value)}
                className="w-full mt-2 text-xs font-medium border border-slate-200 bg-slate-50 hover:bg-white rounded-md px-2 py-1.5 text-slate-800 focus:outline-none focus:border-[#062E5D] transition-colors cursor-pointer"
              >
                <option value="">
                  {isDedicatedStageDateCol
                    ? `Hoy (${formatShortDate(todayStageStats.todayIso)})`
                    : '(Todo)'}
                </option>
                {uniqueValues.staged.map((v) => (
                  <option key={v} value={v}>
                    {formatShortDate(v)}
                  </option>
                ))}
              </select>
            </motion.div>

            {/* Unids Confirmations — Solid Navy Hero Card (Stage del día actual + ajuste manual en línea) */}
            {(() => {
              const overrideDateKey = todayStageStats.targetDate || getTodayIsoDate();
              const hasManualOverride = Object.prototype.hasOwnProperty.call(
                confirmationsOverrides,
                overrideDateKey
              );
              const manualVal = hasManualOverride
                ? confirmationsOverrides[overrideDateKey]
                : null;
              const displayedConfirmations =
                manualVal !== null ? manualVal : latestDayConfirmations;

              return (
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.24, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
                  title={
                    isStageConfirmationsCol
                      ? `Stage (${formatShortDate(overrideDateKey)}): ${formatDotInt(todayStageStats.totalPassedToStage)} unids Excel (${formatDotInt(todayStageStats.currentlyInStage)} en Stage + ${formatDotInt(todayStageStats.alreadyLoaded)} despachadas) · Acum. Stage: ${formatDotInt(todayStageStats.totalStagedBacklog)}`
                      : undefined
                  }
                  className="lg:col-span-4 bg-[#002E63] text-white rounded-lg border border-[#0B4180] hover:border-sky-400/60 overflow-hidden flex flex-col justify-between kn-card-hover kn-navy-sheen group cursor-default"
                >
                  <div className="bg-[#00234D] px-3 py-1 border-b border-white/10 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-bold tracking-wide text-white truncate">
                        Unids Confirmations
                      </span>
                      {manualVal !== null && (
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200 border border-amber-300/30">
                          Manual
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {overrideDateKey && (
                        <span className="text-[10px] font-mono font-semibold text-sky-200 bg-white/10 px-1.5 py-0.5 rounded">
                          {todayStageStats.isToday ? 'Hoy' : 'Stage'} · {formatShortDate(overrideDateKey)}
                        </span>
                      )}
                      {onSaveConfirmationsOverride && (
                        <button
                          type="button"
                          title="Alimentar o ajustar Confirmations manualmente"
                          onClick={() => {
                            setManualConfirmError('');
                            setManualConfirmInput(String(Math.round(displayedConfirmations)));
                            setIsEditingManualConfirm((v) => !v);
                          }}
                          className="p-1 rounded hover:bg-white/15 text-sky-200 hover:text-white transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditingManualConfirm ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!onSaveConfirmationsOverride) return;
                        const parsed = Number(manualConfirmInput.replace(/[.\s]/g, '').replace(',', '.'));
                        if (!Number.isFinite(parsed) || parsed < 0) {
                          setManualConfirmError('Número válido requerido');
                          return;
                        }
                        setIsSavingManualConfirm(true);
                        setManualConfirmError('');
                        try {
                          await onSaveConfirmationsOverride(overrideDateKey, Math.round(parsed));
                          setIsEditingManualConfirm(false);
                        } catch (err) {
                          setManualConfirmError(
                            err instanceof Error ? err.message : 'Error al guardar'
                          );
                        } finally {
                          setIsSavingManualConfirm(false);
                        }
                      }}
                      className="px-3 py-2 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          autoFocus
                          value={manualConfirmInput}
                          onChange={(e) => setManualConfirmInput(e.target.value)}
                          placeholder="Ej: 3799"
                          className="flex-1 min-w-0 bg-white/15 border border-sky-300/40 rounded-md px-2.5 py-1 text-sm font-mono font-bold text-white placeholder-sky-200/50 focus:outline-none focus:border-white"
                        />
                        <button
                          type="submit"
                          disabled={isSavingManualConfirm}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Guardar
                        </button>
                        {manualVal !== null && onSaveConfirmationsOverride && (
                          <button
                            type="button"
                            disabled={isSavingManualConfirm}
                            title="Volver al cálculo automático del Excel"
                            onClick={async () => {
                              setIsSavingManualConfirm(true);
                              try {
                                await onSaveConfirmationsOverride(overrideDateKey, null);
                                setIsEditingManualConfirm(false);
                              } finally {
                                setIsSavingManualConfirm(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white/15 hover:bg-white/25 text-white rounded-md cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Auto
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setIsEditingManualConfirm(false)}
                          className="p-1 rounded hover:bg-white/15 text-sky-200 hover:text-white cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-sky-200/85">
                        <span>
                          Excel ({colMap.stagedDate || 'Stage'}): {formatDotInt(latestDayConfirmations)}
                        </span>
                        {manualConfirmError && (
                          <span className="text-rose-300 font-semibold">{manualConfirmError}</span>
                        )}
                      </div>
                    </form>
                  ) : (
                    <div className="px-4 py-2 flex flex-col items-center justify-center relative">
                      <span className="font-display text-3xl font-bold font-mono tabular-nums tracking-tight group-hover:scale-105 transition-transform duration-200">
                        {formatDotInt(displayedConfirmations)}
                      </span>
                      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-sky-100">
                        {manualVal !== null ? (
                          <>
                            <span className="text-sky-200">
                              Excel ({formatShortDate(overrideDateKey)}):{' '}
                              <strong className="text-white">{formatDotInt(latestDayConfirmations)}</strong>
                            </span>
                            <span className="text-sky-300/60">·</span>
                            <span className="text-sky-200/80">
                              Acum. Stage: {formatDotInt(todayStageStats.totalStagedBacklog)}
                            </span>
                          </>
                        ) : isStageConfirmationsCol ? (
                          <>
                            {!isDedicatedStageDateCol && (
                              <>
                                <span className="text-amber-200 font-semibold">
                                  Sin col. stagedate ({colMap.stagedDate || 'Creation'})
                                </span>
                                <span className="text-sky-300/60">·</span>
                              </>
                            )}
                            <span className="text-sky-200">
                              En Stage: <strong className="text-white">{formatDotInt(todayStageStats.currentlyInStage)}</strong>
                            </span>
                            <span className="text-sky-300/60">·</span>
                            <span className="text-emerald-300">
                              Despachado: <strong>{formatDotInt(todayStageStats.alreadyLoaded)}</strong>
                            </span>
                            <span className="text-sky-300/60 hidden sm:inline">·</span>
                            <span className="text-sky-200/80 hidden sm:inline">
                              Acum. Stage: {formatDotInt(todayStageStats.totalStagedBacklog)}
                            </span>
                          </>
                        ) : confirmationsDeltaPct !== null ? (
                          <span className="inline-flex items-center gap-1">
                            {confirmationsDeltaPct >= 0 ? (
                              <ArrowUpRight className="w-3 h-3 text-emerald-300" />
                            ) : (
                              <ArrowDownRight className="w-3 h-3 text-amber-300" />
                            )}
                            {confirmationsDeltaPct >= 0 ? '+' : '-'}
                            {Math.abs(confirmationsDeltaPct).toFixed(1)}% vs día anterior
                          </span>
                        ) : (
                          <span>Confirmaciones acumuladas</span>
                        )}
                      </div>
                    </div>
                  )}
                </motion.div>
              );
            })()}

            {/* WD Open — Solid Navy Card (incluye WDs al 100%) */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              title={
                wdOpenStats.completed100Wds.length > 0
                  ? `WD al 100% (WD Open): ${wdOpenStats.completed100Wds.join(', ')} · En curso: ${wdOpenStats.activeWds.join(', ') || 'Ninguno'}${
                      wdOpenStats.preWaveCodes.length > 0
                        ? ` · Sin ola WD: ${wdOpenStats.preWaveCodes.join(', ')}`
                        : ''
                    }`
                  : `WDs activos: ${wdOpenStats.activeWds.join(', ') || 'Ninguno'}`
              }
              className="lg:col-span-3 bg-[#002E63] text-white rounded-lg border border-[#0B4180] hover:border-sky-400/60 overflow-hidden flex flex-col justify-between kn-card-hover kn-navy-sheen group cursor-default"
            >
              <div className="bg-[#00234D] px-3 py-1 border-b border-white/10 flex items-center justify-between">
                <span className="text-xs font-bold tracking-wide text-white mx-auto">
                  WD Open
                </span>
              </div>
              <div className="px-3 py-2 flex flex-col items-center justify-center relative">
                <span className="font-display text-3xl font-bold font-mono tabular-nums text-white group-hover:scale-105 transition-transform duration-200">
                  {wdOpenStats.totalWds}
                </span>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-sky-100">
                  {wdOpenStats.completed100Wds.length > 0 ? (
                    <>
                      <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        Al 100%: {wdOpenStats.completed100Wds.length}
                      </span>
                      <span className="text-sky-300/60">·</span>
                      <span className="inline-flex items-center gap-1 text-sky-200">
                        <Layers className="w-3 h-3 shrink-0 text-sky-300" />
                        En curso: {wdOpenStats.activeWds.length}
                      </span>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-sky-200">
                      <Layers className="w-3 h-3 text-sky-300" />
                      {formatDotInt(inCourseAnalysis.activeScope.inPickingNow + inCourseAnalysis.activeScope.inPackingNow)} unids activas
                    </span>
                  )}
                </div>
              </div>
            </motion.div>

            {/* Unids Cancelled (MTD) — Solid Navy Card */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-3 bg-[#002E63] text-white rounded-lg border border-[#0B4180] hover:border-sky-400/60 overflow-hidden flex flex-col justify-between kn-card-hover kn-navy-sheen group cursor-default"
            >
              <div className="bg-[#00234D] px-3 py-1 border-b border-white/10 flex items-center justify-between">
                <span className="text-xs font-bold tracking-wide text-white mx-auto">
                  Unids Cancelled (MTD)
                </span>
              </div>
              <div className="px-4 py-2.5 flex flex-col items-center justify-center relative">
                <span className="font-display text-3xl font-bold font-mono tabular-nums text-white group-hover:scale-105 transition-transform duration-200">
                  {formatDotInt(cancelledMtd)}
                </span>
                <div className="mt-0.5 h-4 flex items-center justify-center text-[11px] font-mono tabular-nums text-sky-200/80 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                  <XCircle className="w-3 h-3 mr-1 text-rose-300" />
                  Tasa {formatPct(cancelRatePct)} MTD
                </div>
              </div>
            </motion.div>
          </div>

          {/* Row 2: 4-Panel Charts Row Matching Reference Proportions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-stretch">
            {/* Split by WD */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.26, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-2 bg-white border border-slate-300 hover:border-[#062E5D]/70 rounded-lg flex flex-col overflow-hidden kn-card-hover"
            >
              <div className="px-3 py-1.5 flex items-center justify-between bg-[#002E63] text-white">
                <h2 className="text-xs font-bold tracking-wide mx-auto">Split by WD</h2>
                {wdFilter && (
                  <button
                    type="button"
                    onClick={() => setWdFilter('')}
                    className="text-[10px] text-sky-200 hover:text-white underline ml-1"
                  >
                    Todo
                  </button>
                )}
              </div>

              <div className="flex-1 flex flex-col justify-between text-xs">
                <div>
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-600 border-b border-slate-200 bg-slate-50">
                    WD
                  </div>
                  <div className="divide-y divide-slate-100">
                    {splitByWd.length === 0 ? (
                      <div className="px-3 py-4 text-slate-400 text-center">Sin datos</div>
                    ) : (
                      splitByWd.map((item) => {
                        const active = wdFilter === item.wd;
                        const hovered = hoveredWd === item.wd;
                        const barWidth = Math.max(6, Math.round((item.value / splitByWdMax) * 100));
                        const pctShare =
                          splitByWdTotal > 0 ? (item.value / splitByWdTotal) * 100 : 0;
                        const wdCompletion = wdOpenStats.completionMap.get(item.wd);
                        return (
                          <button
                            key={item.wd}
                            type="button"
                            onMouseEnter={() => setHoveredWd(item.wd)}
                            onMouseLeave={() => setHoveredWd(null)}
                            onClick={() => setWdFilter(active ? '' : item.wd)}
                            className={`relative w-full flex items-center justify-between px-3 py-2.5 transition-all duration-150 text-left overflow-hidden cursor-pointer ${
                              active
                                ? 'bg-blue-50 text-[#002E63] font-bold shadow-[inset_3px_0_0_#002E63]'
                                : hovered
                                  ? 'bg-sky-50/80 text-[#002E63] shadow-[inset_3px_0_0_#3B82F6]'
                                  : 'text-slate-800'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                                active
                                  ? 'bg-sky-300/35'
                                  : hovered
                                    ? 'bg-sky-200/45'
                                    : 'bg-slate-100/75'
                              }`}
                              style={{ width: `${hovered || active ? Math.min(100, barWidth + 8) : barWidth}%` }}
                            />
                            <span className="relative truncate font-medium flex items-center gap-1">
                              <span className="truncate">{item.wd}</span>
                              {wdCompletion?.is100 && (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                                  100%
                                </span>
                              )}
                            </span>
                            <span className="relative font-mono tabular-nums font-semibold flex items-center gap-1.5">
                              {hovered && (
                                <span className="text-[10px] text-sky-700 font-normal">
                                  {pctShare.toFixed(1)}%
                                </span>
                              )}
                              <span>{formatDotInt(item.value)}</span>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {(() => {
                  const shownSet = new Set(splitByWd.map((s) => s.wd));
                  const hidden100 = wdOpenStats.completed100Wds.filter((wd) => !shownSet.has(wd));
                  if (hidden100.length === 0) return null;
                  return (
                    <div className="px-3 py-1.5 border-t border-emerald-200 bg-emerald-50/70 text-[10px] text-emerald-900">
                      <div className="font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" />
                        <span>WD Open al 100% ({hidden100.length}):</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {hidden100.map((wd) => (
                          <button
                            key={wd}
                            type="button"
                            onClick={() => {
                              setStatusWdFilter('');
                              setWdFilter(wd);
                            }}
                            className="px-1.5 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-mono font-semibold cursor-pointer"
                          >
                            {wd}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <div className="flex items-center justify-between px-3 py-2 border-t border-slate-200 bg-slate-50 font-bold text-slate-900">
                  <span>Total general</span>
                  <span className="font-mono tabular-nums">{formatDotInt(splitByWdTotal)}</span>
                </div>
              </div>
            </motion.div>

            {/* Confirmations Last 7 Days Interactive Line/Area Chart */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.26, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-4 bg-white border border-slate-300 hover:border-[#062E5D]/70 rounded-lg flex flex-col overflow-hidden kn-card-hover"
            >
              <div className="px-3 py-1.5 flex items-center justify-between gap-2 bg-[#002E63] text-white">
                <div className="flex items-center gap-2 min-w-0">
                  <TrendingUp className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <h2 className="text-xs font-bold tracking-wide truncate">
                    {trendMode === 'stage' && isStageConfirmationsCol && colMap.stagedDate
                      ? 'Confirmations por día (Stage Date)'
                      : isStageConfirmationsCol
                        ? 'Despachado últimos 7 días (Shipped)'
                        : 'Confirmations Last 7 Days'}
                  </h2>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isStageConfirmationsCol && colMap.stagedDate && (
                    <div className="flex items-center bg-black/25 p-0.5 rounded text-[10px]">
                      <button
                        type="button"
                        onClick={() => setTrendMode('stage')}
                        className={`kn-tab-hover px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                          trendMode === 'stage'
                            ? 'bg-white text-[#002E63] font-semibold'
                            : 'text-sky-100/80 hover:text-white'
                        }`}
                      >
                        Stage/día
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrendMode('shipped')}
                        className={`kn-tab-hover px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                          trendMode === 'shipped'
                            ? 'bg-white text-[#002E63] font-semibold'
                            : 'text-sky-100/80 hover:text-white'
                        }`}
                      >
                        Shipped
                      </button>
                    </div>
                  )}
                  {last7DaysSeries.length > 0 && (
                    <span className="text-[11px] font-mono tabular-nums text-sky-200 whitespace-nowrap">
                      7d: <strong className="text-white">{formatDotInt(last7DaysTotal)}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex-1 px-2.5 py-1.5 flex flex-col justify-center relative">
                {trendSvg.points.length === 0 ? (
                  <div className="h-36 flex items-center justify-center text-xs text-slate-400">
                    Sin serie de fechas disponible
                  </div>
                ) : (
                  <svg
                    viewBox={`0 0 ${trendSvg.width} ${trendSvg.height}`}
                    className="w-full h-40 overflow-visible"
                    role="img"
                    aria-label="Confirmations últimos 7 días"
                  >
                    <defs>
                      <linearGradient id="b2cAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>

                    {[0.25, 0.5, 0.75, 1].map((ratio) => {
                      const y =
                        22 + (trendSvg.height - 22 - trendSvg.padBottom) * ratio;
                      return (
                        <line
                          key={ratio}
                          x1="20"
                          y1={y}
                          x2={trendSvg.width - 14}
                          y2={y}
                          stroke="#e2e8f0"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                      );
                    })}

                    <path d={trendSvg.areaPath} fill="url(#b2cAreaGrad)" />
                    <path
                      d={trendSvg.linePath}
                      fill="none"
                      stroke="#002E63"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />

                    {/* Vertical hover crosshair guide */}
                    {hoveredPointIdx !== null && trendSvg.points[hoveredPointIdx] && (
                      <line
                        x1={trendSvg.points[hoveredPointIdx].x}
                        y1={16}
                        x2={trendSvg.points[hoveredPointIdx].x}
                        y2={trendSvg.height - trendSvg.padBottom}
                        stroke="#3B82F6"
                        strokeDasharray="3 3"
                        strokeWidth="1.2"
                      />
                    )}

                    {trendSvg.points.map((pt, i) => {
                      const isPeak = pt.y < 38;
                      const isHovered = hoveredPointIdx === i;
                      const isStageChart =
                        trendMode === 'stage' && isStageConfirmationsCol && Boolean(colMap.stagedDate);
                      const isSelectedDate = isStageChart
                        ? stagedFilter === pt.date
                        : dateFrom === pt.date && dateTo === pt.date;
                      return (
                        <g
                          key={pt.date}
                          onMouseEnter={() => setHoveredPointIdx(i)}
                          onMouseLeave={() => setHoveredPointIdx(null)}
                          onClick={() => {
                            if (isStageChart) {
                              setStagedFilter(isSelectedDate ? '' : pt.date);
                            } else if (isSelectedDate) {
                              setDateFrom('');
                              setDateTo('');
                            } else {
                              setDateFrom(pt.date);
                              setDateTo(pt.date);
                            }
                          }}
                          className="cursor-pointer"
                        >
                          {/* Invisible wide hover target for smooth pointer capture */}
                          <rect
                            x={pt.x - 24}
                            y={10}
                            width={48}
                            height={trendSvg.height - 16}
                            fill="transparent"
                          />
                          {(isHovered || isSelectedDate) && (
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={10}
                              fill="#3B82F6"
                              fillOpacity="0.22"
                            />
                          )}
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={isHovered || isSelectedDate ? 5.6 : 3.8}
                            fill={isHovered || isSelectedDate ? '#2563EB' : '#002E63'}
                            stroke="#ffffff"
                            strokeWidth="1.8"
                            className="transition-all duration-150"
                          />
                          <text
                            x={pt.x}
                            y={isPeak ? pt.y + 14 : pt.y - 9}
                            textAnchor="middle"
                            fontSize={isHovered ? '11' : '9.8'}
                            fontWeight="700"
                            fill={isHovered ? '#1D4ED8' : '#06213E'}
                            className="font-mono tabular-nums transition-all duration-150"
                          >
                            {formatDotInt(pt.value)}
                          </text>
                          <text
                            x={pt.x}
                            y={trendSvg.height - 4}
                            textAnchor="middle"
                            fontSize="9"
                            fontWeight={isHovered ? '700' : '500'}
                            fill={isHovered ? '#002E63' : '#64748b'}
                          >
                            {pt.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                )}

                {hoveredPointIdx !== null && trendSvg.points[hoveredPointIdx] && (
                  <div className="absolute top-1.5 right-2.5 bg-[#002E63] text-white text-[11px] font-mono tabular-nums px-2.5 py-1 rounded-md shadow-lg border border-sky-400/40 pointer-events-none">
                    <span>{formatShortDate(trendSvg.points[hoveredPointIdx].date)}</span>
                    <span className="mx-1.5 text-sky-300">·</span>
                    <span className="font-bold">
                      {formatDotInt(trendSvg.points[hoveredPointIdx].value)}
                    </span>
                    {hoveredPointIdx > 0 &&
                      trendSvg.points[hoveredPointIdx - 1].value > 0 && (
                        <span className="ml-1.5 text-sky-200">
                          (
                          {(
                            ((trendSvg.points[hoveredPointIdx].value -
                              trendSvg.points[hoveredPointIdx - 1].value) /
                              trendSvg.points[hoveredPointIdx - 1].value) *
                            100
                          ).toFixed(1)}
                          %)
                        </span>
                      )}
                  </div>
                )}
              </div>
            </motion.div>

            {/* Split by OutboundOrderType (OrdTyp) / Familia / Personalización */}
            <PieBreakdownCard
              title={
                effectivePie1Kind === 'orderType'
                  ? 'Split by Order Type (OrdTyp)'
                  : effectivePie1Kind === 'family'
                    ? 'Split by Familia'
                    : 'Split by Personalización'
              }
              slices={orderTypePie}
              activeLabel={
                effectivePie1Kind === 'orderType'
                  ? orderTypeFilter
                  : effectivePie1Kind === 'family'
                    ? familyFilter
                    : personalizacionFilter
              }
              animDelay={0.22}
              modeOptions={pie1ModeOptions}
              activeMode={effectivePie1Kind}
              onChangeMode={(m) =>
                setPie1Mode(m as 'orderType' | 'family' | 'personalizacion')
              }
              emptyContent={
                effectivePie1Kind === 'orderType' && !colMap.orderType ? (
                  <div className="w-full py-3 px-2 flex flex-col items-center justify-center text-center gap-2">
                    <p className="text-[11px] font-medium text-slate-600 leading-snug">
                      Este Excel no trae la columna{' '}
                      <span className="font-bold text-[#002E63]">OutboundOrderType</span>.
                    </p>
                    <select
                      aria-label="Seleccionar columna para Order Type"
                      value=""
                      onChange={(e) => {
                        const chosen = e.target.value;
                        if (!chosen) return;
                        setColMap((prev) => ({ ...prev, orderType: chosen }));
                        try {
                          window.localStorage.setItem(CUSTOM_ORDER_TYPE_STORAGE_KEY, chosen);
                        } catch {
                          // ignore
                        }
                      }}
                      className="w-full max-w-[205px] text-[11px] bg-slate-50 border border-slate-300 rounded px-2 py-1 text-slate-800 focus:outline-none focus:border-[#002E63]"
                    >
                      <option value="">Elegir columna de Order Type...</option>
                      {activeSheet.columns
                        .filter((c) => c.kind !== 'number' && c.kind !== 'date')
                        .map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                    </select>
                  </div>
                ) : undefined
              }
              onToggleLabel={(label) => {
                if (effectivePie1Kind === 'orderType') {
                  setOrderTypeFilter(orderTypeFilter === label ? '' : label);
                } else if (effectivePie1Kind === 'family') {
                  setFamilyFilter(familyFilter === label ? '' : label);
                } else {
                  setPersonalizacionFilter(personalizacionFilter === label ? '' : label);
                }
              }}
            />

            {/* Split by Carrier / Service Level */}
            <PieBreakdownCard
              title={
                pie2Mode === 'carrier' && colMap.carrier
                  ? 'Split by Carrier'
                  : colMap.serviceLevel
                    ? 'Split by Service Level'
                    : 'Split by Familia'
              }
              slices={familyPie}
              activeLabel={
                pie2Mode === 'carrier' && colMap.carrier
                  ? carrierFilter
                  : colMap.serviceLevel
                    ? serviceLevelFilter
                    : familyFilter
              }
              animDelay={0.26}
              modeOptions={
                colMap.carrier && colMap.serviceLevel
                  ? [
                      { value: 'carrier', label: 'Carrier' },
                      { value: 'serviceLevel', label: 'Service' },
                    ]
                  : undefined
              }
              activeMode={pie2Mode}
              onChangeMode={(m) => setPie2Mode(m as 'carrier' | 'serviceLevel')}
              onToggleLabel={(label) => {
                if (pie2Mode === 'carrier' && colMap.carrier) {
                  setCarrierFilter(carrierFilter === label ? '' : label);
                } else if (colMap.serviceLevel) {
                  setServiceLevelFilter(serviceLevelFilter === label ? '' : label);
                } else {
                  setFamilyFilter(familyFilter === label ? '' : label);
                }
              }}
            />
          </div>

          {/* Row 3: Exact 5-Box Filter Strip */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 items-stretch"
          >
            <div className="bg-white border border-slate-300 hover:border-[#062E5D] rounded-lg px-2.5 py-1.5 transition-colors">
              <div className="flex items-center justify-between gap-1.5 text-[11px] font-bold text-slate-800">
                <span>Creation_Date_Dia_Act</span>
                <div className="flex items-center gap-1">
                  {mtdBounds.hasPriorMonth && (
                    <button
                      type="button"
                      onClick={() => {
                        if (dateFrom === mtdBounds.startDate && dateTo === mtdBounds.maxDate) {
                          setDateFrom('');
                          setDateTo('');
                        } else {
                          setDateFrom(mtdBounds.startDate);
                          setDateTo(mtdBounds.maxDate);
                        }
                      }}
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                        dateFrom === mtdBounds.startDate && dateTo === mtdBounds.maxDate
                          ? 'bg-[#002E63] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-sky-50 hover:text-[#002E63]'
                      }`}
                    >
                      {dateFrom === mtdBounds.startDate && dateTo === mtdBounds.maxDate ? 'MTD' : 'Ver MTD'}
                    </button>
                  )}
                  <Filter className="w-3 h-3 text-slate-400" />
                </div>
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
                <input
                  type="date"
                  aria-label="Fecha desde"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full bg-slate-50 hover:bg-white border border-slate-200 rounded px-1 py-0.5 text-[11px] focus:outline-none focus:border-[#002E63]"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="date"
                  aria-label="Fecha hasta"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full bg-slate-50 hover:bg-white border border-slate-200 rounded px-1 py-0.5 text-[11px] focus:outline-none focus:border-[#002E63]"
                />
              </div>
            </div>

            {[
              {
                label: 'StatusWD',
                value: statusWdFilter,
                onChange: setStatusWdFilter,
                options: uniqueValues.statusWd,
              },
              effectivePie1Kind === 'orderType'
                ? {
                    label: 'OutboundOrderType',
                    value: orderTypeFilter,
                    onChange: setOrderTypeFilter,
                    options: uniqueValues.orderType.map((v) => ({ value: v, label: v })),
                  }
                : effectivePie1Kind === 'family'
                  ? {
                      label: 'Familia',
                      value: familyFilter,
                      onChange: setFamilyFilter,
                      options: uniqueValues.family.map((v) => ({ value: v, label: v })),
                    }
                  : {
                      label: 'Personalizacion',
                      value: personalizacionFilter,
                      onChange: setPersonalizacionFilter,
                      options: uniqueValues.personalizacion.map((v) => ({ value: v, label: v })),
                    },
              {
                label: 'Service Level',
                value: serviceLevelFilter,
                onChange: setServiceLevelFilter,
                options: uniqueValues.serviceLevel.map((v) => ({ value: v, label: v })),
              },
              {
                label: 'Carrier',
                value: carrierFilter,
                onChange: setCarrierFilter,
                options: uniqueValues.carrier.map((v) => ({ value: v, label: v })),
              },
            ].map((ctrl) => (
              <div
                key={ctrl.label}
                className={`bg-white border rounded-lg px-2.5 py-1.5 transition-colors ${
                  ctrl.value
                    ? 'border-[#002E63] ring-1 ring-[#002E63]/15'
                    : 'border-slate-300 hover:border-[#062E5D]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-bold text-slate-800">
                    {ctrl.label}
                  </label>
                  {ctrl.value && (
                    <button
                      type="button"
                      onClick={() => ctrl.onChange('')}
                      className="text-[10px] text-[#002E63] hover:underline"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
                <select
                  value={ctrl.value}
                  onChange={(e) => ctrl.onChange(e.target.value)}
                  className="w-full mt-1 text-xs border border-slate-200 rounded bg-slate-50 hover:bg-white px-2 py-0.5 text-slate-800 focus:outline-none focus:border-[#002E63] cursor-pointer"
                >
                  <option value="">(Todo)</option>
                  {ctrl.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </motion.div>
          {hasAnyFilter && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#002E63] hover:underline"
              >
                <X className="w-3 h-3" />
                Limpiar filtros activos
              </button>
            </div>
          )}

          {/* Row 3.5: ADIDAS Status Breakdown Segmented Strip with tactile tab hover */}
          {statusBreakdown.length > 0 && (
            <div className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {statusBreakdown.map((item) => {
                  const isActive = statusWdFilter === item.value;
                  return (
                    <button
                      key={item.value || 'all'}
                      type="button"
                      onClick={() => setStatusWdFilter(item.value)}
                      className={`kn-tab-hover inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#002E63] text-white font-semibold shadow-2xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-sky-50 hover:text-[#002E63]'
                      }`}
                    >
                      <span>{item.label}</span>
                      <span
                        className={`font-mono tabular-nums ${
                          isActive ? 'text-sky-200' : 'text-slate-500'
                        }`}
                      >
                        {formatDotInt(item.units)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                {formatDotInt(filteredRows.length)} órdenes visibles
              </span>
            </div>
          )}

          {/* Row 4: Interactive Daily Summary Table (Cuadre Completo MTD / En Curso) */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, delay: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white border border-slate-300 rounded-lg shadow-2xs overflow-hidden"
          >
            {(statusWdFilter === NOT_LOAD_COMPLETE_FILTER || statusWdFilter === '') && (
              <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#002E63]">
                    {isShowingFullTable
                      ? 'Tabla Diaria · Vista Completa (incluye Load Complete / Loaded)'
                      : 'Tabla Diaria · Solo órdenes en curso (≠ Load Complete)'}
                  </span>
                  <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                    Pending (Creation Date): <strong>{formatDotInt(grandTotals.inProcess)}</strong>
                  </span>
                  {crossedCancelledSummary.inScopeUnits > 0 && (
                    <span
                      title="Órdenes con Status vacío en Cabecera cruzadas con la hoja Cancelado (excluidas de Pending)"
                      className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200"
                    >
                      Cruce Cancelado: <strong>{formatDotInt(crossedCancelledSummary.inScopeUnits)}</strong> unids
                    </span>
                  )}
                  {outOfRangePendingUnits > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom('');
                        setDateTo('');
                      }}
                      title="Hay unidades Pending con Creation Date anterior al filtro de fecha actual. Clic para mostrar todas las fechas."
                      className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 transition-colors cursor-pointer"
                    >
                      +{formatDotInt(outOfRangePendingUnits)} Pending fuera de rango · Ver todo
                    </button>
                  )}
                </div>
                <div className="inline-flex items-center bg-slate-200/70 p-0.5 rounded-md">
                  <button
                    type="button"
                    onClick={() => setTableIncludeCompleted(true)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      tableIncludeCompleted
                        ? 'bg-[#002E63] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Vista Completa
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableIncludeCompleted(false)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      !tableIncludeCompleted
                        ? 'bg-[#002E63] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Solo En curso
                  </button>
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#002E63] text-white">
                    <th className="px-3 py-2 text-left font-bold whitespace-nowrap">
                      Creation_date
                    </th>
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                      Total_Orders
                    </th>
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                      Qty Requested
                    </th>
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                      Qty Cancel
                    </th>
                    <th
                      title="Unidades en Pending agrupadas por Creation_date"
                      className="px-3 py-2 text-right font-bold whitespace-nowrap"
                    >
                      Pending
                    </th>
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                      In Picking
                    </th>
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                      In Packing
                    </th>
                    {isStageConfirmationsCol && (
                      <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                        Staged
                      </th>
                    )}
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                      In Loading
                    </th>
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap">
                      Loaded
                    </th>
                    <th className="px-3 py-2 text-right font-bold whitespace-nowrap min-w-[140px]">
                      {hasLoadedUnits ? '%progress (Despacho)' : '% Avance (Stage/Pack)'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dailySummaryRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={isStageConfirmationsCol ? 11 : 10}
                        className="px-4 py-6 text-center text-slate-500"
                      >
                        No hay registros que coincidan con los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    dailySummaryRows.map((row, idx) => {
                      const isRowHovered = hoveredRowDate === row.date;
                      const isDateFiltered = dateFrom === row.date && dateTo === row.date;
                      const displayPct = hasLoadedUnits ? row.shippedPct : row.inHousePct;
                      return (
                        <tr
                          key={row.date}
                          onMouseEnter={() => setHoveredRowDate(row.date)}
                          onMouseLeave={() => setHoveredRowDate(null)}
                          onClick={() => {
                            if (isDateFiltered) {
                              setDateFrom('');
                              setDateTo('');
                            } else {
                              setDateFrom(row.date);
                              setDateTo(row.date);
                            }
                          }}
                          title={`Clic para filtrar esta fecha · Pick: ${formatPct(row.pickPct)} · Stage/Pack: ${formatPct(row.inHousePct)}`}
                          className={`cursor-pointer transition-all duration-150 ${
                            isDateFiltered
                              ? 'bg-sky-50 shadow-[inset_3px_0_0_#002E63]'
                              : isRowHovered
                                ? 'bg-sky-50/75 shadow-[inset_3px_0_0_#2563EB]'
                                : idx % 2 === 1
                                  ? 'bg-slate-50/80'
                                  : 'bg-white'
                          }`}
                        >
                          <td className="px-3 py-2 font-semibold text-slate-900 font-mono tabular-nums whitespace-nowrap">
                            {formatShortDate(row.date)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 font-medium">
                            {formatDotInt(row.totalOrders)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 font-semibold">
                            {formatDotInt(row.qtyRequested)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-rose-700">
                            {formatDotInt(row.qtyCancel)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700 font-medium">
                            {formatDotInt(row.inProcess)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                            {formatDotInt(row.inPicking)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                            {formatDotInt(row.inPacking)}
                          </td>
                          {isStageConfirmationsCol && (
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[#002E63] font-semibold">
                              {formatDotInt(row.staged)}
                            </td>
                          )}
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                            {formatDotInt(row.inLoading)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 font-medium">
                            {formatDotInt(row.loaded)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            <div className="flex items-center justify-end gap-2">
                              <div
                                className={`w-14 h-1.5 bg-slate-200/80 rounded-full overflow-hidden transition-opacity duration-150 ${
                                  isRowHovered || isDateFiltered ? 'opacity-100' : 'opacity-75'
                                }`}
                              >
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${progressBarColor(
                                    displayPct
                                  )}`}
                                  style={{
                                    width: `${Math.min(100, Math.max(0, displayPct))}%`,
                                  }}
                                />
                              </div>
                              <span
                                className={`font-semibold ${
                                  isRowHovered ? 'text-[#002E63]' : progressTextColor(displayPct)
                                }`}
                              >
                                {formatPct(displayPct)}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {dailySummaryRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100/90 border-t border-slate-300 font-bold text-slate-900">
                      <td className="px-3 py-2 whitespace-nowrap">Total general</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                        {formatDotInt(grandTotals.totalOrders)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                        {formatDotInt(grandTotals.qtyRequested)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-rose-700">
                        {formatDotInt(grandTotals.qtyCancel)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                        {formatDotInt(grandTotals.inProcess)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                        {formatDotInt(grandTotals.inPicking)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                        {formatDotInt(grandTotals.inPacking)}
                      </td>
                      {isStageConfirmationsCol && (
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[#002E63]">
                          {formatDotInt(grandTotals.staged)}
                        </td>
                      )}
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                        {formatDotInt(grandTotals.inLoading)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                        {formatDotInt(grandTotals.loaded)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        <span className={progressTextColor(overallProgressPct)}>
                          {formatPct(overallProgressPct)}
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </motion.div>

          {/* Row 5 (Below Table): Reconciled Confirmado & Active In-Course Pipeline Analysis + Stage Time */}
          {scopedAllRows.length > 0 && (() => {
            const g = inCourseAnalysis.globalScope;
            const a = inCourseAnalysis.activeScope;
            const confirmedGlobalPct = g.totalNet > 0 ? (g.confirmedUnits / g.totalNet) * 100 : 0;
            const activeGlobalPct = g.totalNet > 0 ? (g.activeTotal / g.totalNet) * 100 : 0;
            const stageDenom = Math.max(1, a.activeTotal);
            const isFullCheck =
              Math.round(
                a.confirmedUnits +
                  a.inProcessNow +
                  a.inPickingNow +
                  a.inPackingNow +
                  a.inStageNow +
                  a.inLoadingNow
              ) === Math.round(a.totalNet);
            return (
              <div className="bg-white border border-slate-300 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 font-bold text-[#002E63]">
                    <span>Análisis Operativo Integral · Confirmado & En Curso Actual</span>
                    <span className="text-slate-400 font-normal">·</span>
                    <span className="font-medium text-slate-600">
                      {statusWdFilter === NOT_LOAD_COMPLETE_FILTER
                        ? 'En curso (≠ Load Complete)'
                        : statusWdFilter === EMPTY_STATUS_FILTER
                          ? 'Sin estado'
                          : statusWdFilter || 'Todas las órdenes'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      <strong className="text-slate-800">Foco actual:</strong> {inCourseAnalysis.bottleneck}
                    </span>
                    {inCourseAnalysis.topBacklogDate && (
                      <>
                        <span className="text-slate-400">·</span>
                        <span>
                          Mayor pendiente: <strong className="font-mono">{formatShortDate(inCourseAnalysis.topBacklogDate)}</strong>
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Global Reconciliation Strip: Confirmado + En Curso Actual = Total Neto */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/40 text-xs">
                  <div className="px-3 py-2">
                    <div className="text-[11px] text-slate-500 font-medium">Total Neto Alcance (Req - Cancel)</div>
                    <div className="mt-0.5 flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                        {formatDotInt(g.totalNet)} unids
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {formatDotInt(g.totalOrders)} órd.
                      </span>
                    </div>
                  </div>

                  <div className="px-3 py-2">
                    <div className="flex items-center justify-between text-[11px] text-emerald-800 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        Confirmado / Despachado
                      </span>
                      <span className="font-mono tabular-nums">{formatPct(confirmedGlobalPct)}</span>
                    </div>
                    <div className="mt-0.5 flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold font-mono tabular-nums text-emerald-700">
                        {formatDotInt(g.confirmedUnits)} unids
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {formatDotInt(g.confirmedOrders)} órd. Load Complete
                      </span>
                    </div>
                  </div>

                  <div className="px-3 py-2">
                    <div className="flex items-center justify-between text-[11px] text-[#002E63] font-semibold">
                      <span>En Curso Actual (Bodega)</span>
                      <span className="font-mono tabular-nums">{formatPct(activeGlobalPct)}</span>
                    </div>
                    <div className="mt-0.5 flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold font-mono tabular-nums text-[#002E63]">
                        {formatDotInt(g.activeTotal)} unids
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {formatDotInt(g.activeOrders)} órd. activas
                      </span>
                    </div>
                  </div>

                  <div className="px-3 py-2">
                    <div className="text-[11px] text-slate-500 font-medium">Cuadre Operativo (Vista Actual)</div>
                    <div className="mt-0.5 flex items-baseline justify-between gap-2">
                      <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {formatDotInt(a.activeTotal)} en curso
                      </span>
                      <span
                        className={`text-[11px] font-mono font-semibold ${
                          isFullCheck ? 'text-emerald-700' : 'text-slate-600'
                        }`}
                      >
                        {isFullCheck ? 'Cuadre exacto 100%' : `Neto: ${formatDotInt(a.totalNet)}`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 5-Stage Exclusive Active Pipeline */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 text-xs">
                  {/* 1. Pending */}
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-600 font-semibold">
                      <span>1. Pending</span>
                      <span className="font-mono tabular-nums text-amber-700">
                        {formatPct((a.inProcessNow / stageDenom) * 100)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold font-mono tabular-nums text-amber-700">
                        {formatDotInt(a.inProcessNow)}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        Pending / Ready / Sin estado
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-500 rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, (a.inProcessNow / stageDenom) * 100)}%` }}
                      />
                    </div>
                  </div>

                  {/* 2. In Picking */}
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-600 font-semibold">
                      <span>2. In Picking</span>
                      <span className="font-mono tabular-nums text-sky-700">
                        {formatPct((a.inPickingNow / stageDenom) * 100)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold font-mono tabular-nums text-sky-700">
                        {formatDotInt(a.inPickingNow)}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        In-Process · Qty Pending
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-sky-500 rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, (a.inPickingNow / stageDenom) * 100)}%` }}
                      />
                    </div>
                  </div>

                  {/* 3. In Packing */}
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-600 font-semibold">
                      <span>3. In Packing</span>
                      <span className="font-mono tabular-nums text-indigo-700">
                        {formatPct((a.inPackingNow / stageDenom) * 100)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold font-mono tabular-nums text-indigo-700">
                        {formatDotInt(a.inPackingNow)}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        In-Process · Qty in Picking
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-500 rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, (a.inPackingNow / stageDenom) * 100)}%` }}
                      />
                    </div>
                  </div>

                  {/* 4. En Stage */}
                  <div className="px-3 py-2.5 bg-sky-50/40">
                    <div className="flex items-center justify-between text-[11px] text-[#002E63] font-bold">
                      <span>4. En Stage</span>
                      <span className="font-mono tabular-nums">
                        {formatPct((a.inStageNow / stageDenom) * 100)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold font-mono tabular-nums text-[#002E63]">
                        {formatDotInt(a.inStageNow)}
                      </span>
                      <span className="text-[10px] font-mono text-slate-600">
                        Staged · v_QtyStage
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#002E63] rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, (a.inStageNow / stageDenom) * 100)}%` }}
                      />
                    </div>
                  </div>

                  {/* 5. In Loading */}
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-600 font-semibold">
                      <span>5. In Loading</span>
                      <span className="font-mono tabular-nums text-emerald-700">
                        {formatPct((a.inLoadingNow / stageDenom) * 100)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold font-mono tabular-nums text-emerald-700">
                        {formatDotInt(a.inLoadingNow)}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        Status · In Loading
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, (a.inLoadingNow / stageDenom) * 100)}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}

function PieBreakdownCard({
  title,
  slices,
  activeLabel,
  animDelay = 0.2,
  modeOptions,
  activeMode,
  onChangeMode,
  emptyContent,
  onToggleLabel,
}: {
  title: string;
  slices: PieSlice[];
  activeLabel: string;
  animDelay?: number;
  modeOptions?: { value: string; label: string }[];
  activeMode?: string;
  onChangeMode?: (mode: string) => void;
  emptyContent?: React.ReactNode;
  onToggleLabel: (label: string) => void;
}) {
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const focusLabel = hoveredLabel ?? (activeLabel || null);
  const focusedSlice = slices.find((s) => s.label === focusLabel) ?? null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, delay: animDelay, ease: [0.16, 1, 0.3, 1] }}
      className="lg:col-span-3 bg-white border border-slate-300 hover:border-[#062E5D]/70 rounded-lg flex flex-col overflow-hidden kn-card-hover"
    >
      <div className="px-3 py-1.5 flex items-center justify-between gap-2 bg-[#002E63] text-white">
        <h2 className="text-xs font-bold tracking-wide truncate">{title}</h2>
        <div className="flex items-center gap-1.5 shrink-0">
          {modeOptions && onChangeMode && (
            <div className="flex items-center bg-black/25 p-0.5 rounded text-[10px]">
              {modeOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeMode(opt.value)}
                  className={`kn-tab-hover px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                    activeMode === opt.value
                      ? 'bg-white text-[#002E63] font-semibold'
                      : 'text-sky-100/80 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          {activeLabel && (
            <button
              type="button"
              onClick={() => onToggleLabel(activeLabel)}
              className="text-[10px] text-sky-200 hover:text-white underline"
            >
              Todo
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 px-2 pt-1.5 pb-1 flex flex-col items-center justify-center relative">
        {slices.length === 0 ? (
          emptyContent ?? (
            <div className="w-full h-32 flex items-center justify-center text-xs text-slate-400">
              Sin datos
            </div>
          )
        ) : (
          <>
            {focusedSlice && (
              <div className="absolute top-1.5 right-2 bg-[#002E63] text-white text-[10px] font-mono tabular-nums px-2 py-0.5 rounded shadow-md pointer-events-none z-10">
                {focusedSlice.label} · {formatPct(focusedSlice.pct)} ·{' '}
                {formatDotInt(focusedSlice.value)}
              </div>
            )}
            <svg viewBox="0 0 190 124" className="w-full max-w-[235px] h-32 overflow-visible">
              {slices.map((slice) => {
                const isFocused = focusLabel === slice.label;
                const isDimmed = Boolean(focusLabel && !isFocused);
                return (
                  <g
                    key={slice.label}
                    onMouseEnter={() => setHoveredLabel(slice.label)}
                    onMouseLeave={() => setHoveredLabel(null)}
                    onClick={() => onToggleLabel(slice.label)}
                    className="cursor-pointer"
                  >
                    <path
                      d={slice.path}
                      fill={slice.color}
                      stroke="#ffffff"
                      strokeWidth={isFocused ? '1.8' : '1'}
                      opacity={isDimmed ? 0.5 : 1}
                      style={{
                        transformOrigin: '95px 62px',
                        transform: isFocused ? 'scale(1.08)' : 'scale(1)',
                        filter: isFocused
                          ? 'drop-shadow(0 4px 8px rgba(0, 46, 99, 0.32))'
                          : 'none',
                        transition: 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease',
                      }}
                    />
                    {(slice.pct >= 4 || isFocused) && (
                      <text
                        x={slice.labelX}
                        y={slice.labelY}
                        textAnchor={slice.textAnchor}
                        fontSize={isFocused ? '10.5' : '9.5'}
                        fontWeight={isFocused ? '700' : '600'}
                        fill={isFocused ? '#002E63' : '#1e293b'}
                        className="font-mono tabular-nums pointer-events-none select-none"
                      >
                        {formatPct(slice.pct)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </>
        )}
      </div>

      {/* Bottom Horizontal Legend Strip matching reference */}
      {slices.length > 0 && (
        <div className="px-2 py-1.5 border-t border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px]">
          {slices.map((slice) => {
            const isSelected = activeLabel === slice.label;
            const isHovered = hoveredLabel === slice.label;
            return (
              <button
                key={slice.label}
                type="button"
                onMouseEnter={() => setHoveredLabel(slice.label)}
                onMouseLeave={() => setHoveredLabel(null)}
                onClick={() => onToggleLabel(slice.label)}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-[#002E63] text-white font-semibold'
                    : isHovered
                      ? 'bg-sky-100 text-[#002E63] font-semibold'
                      : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0 border border-black/10"
                  style={{ backgroundColor: slice.color }}
                />
                <span>{slice.label}</span>
                <span
                  className={`font-mono text-[10px] ${
                    isSelected ? 'text-sky-200' : 'text-slate-400'
                  }`}
                >
                  {slice.pct.toFixed(1)}%
                </span>
              </button>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}

function Sheet1SummaryTable({ sheet }: { sheet: ParsedSheet }) {
  const wdKey = findBestColumn(sheet.columns, ['Working Day', 'WD']);
  const ordersKey = findBestColumn(sheet.columns, ['Qty Orders', 'Orders']);
  const reqKey = findBestColumn(sheet.columns, ['Qty Requested', 'Requested']);
  const cancelKey = findBestColumn(sheet.columns, ['Cancelled', 'Cancel']);
  const pendingKey = findBestColumn(sheet.columns, ['Qty Pending', 'Pending']);
  const pickKey = findBestColumn(sheet.columns, ['Qty in Picking', 'Picking']);
  const pickPctKey = findBestColumn(sheet.columns, ['% Picking', 'Col_7']);
  const packKey = findBestColumn(sheet.columns, ['Qty in Packing', 'Packing']);
  const packPctKey = findBestColumn(sheet.columns, ['% Packing', 'Col_9']);
  const loadKey = findBestColumn(sheet.columns, ['Qty in Loading', 'Loading']);
  const loadPctKey = findBestColumn(sheet.columns, ['% Loading', 'Col_11']);

  const totals = useMemo(() => {
    const acc = { orders: 0, req: 0, cancel: 0, pending: 0, pick: 0, pack: 0, load: 0 };
    for (const r of sheet.rows) {
      acc.orders += ordersKey ? Number(r[ordersKey]) || 0 : 0;
      acc.req += reqKey ? Number(r[reqKey]) || 0 : 0;
      acc.cancel += cancelKey ? Number(r[cancelKey]) || 0 : 0;
      acc.pending += pendingKey ? Number(r[pendingKey]) || 0 : 0;
      acc.pick += pickKey ? Number(r[pickKey]) || 0 : 0;
      acc.pack += packKey ? Number(r[packKey]) || 0 : 0;
      acc.load += loadKey ? Number(r[loadKey]) || 0 : 0;
    }
    return acc;
  }, [sheet.rows, ordersKey, reqKey, cancelKey, pendingKey, pickKey, packKey, loadKey]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
      <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Hoja 1 · Resumen por Working Day ({sheet.name})
          </h2>
          <p className="text-[11px] text-slate-400">
            Avance porcentual de Picking, Packing y Loading sobre unidades activas
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500">
          {sheet.rows.length} registros
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#062E5D] text-white">
              <th className="px-3 py-2 text-left font-semibold">Working Day</th>
              <th className="px-3 py-2 text-right font-semibold">Qty Orders</th>
              <th className="px-3 py-2 text-right font-semibold">Qty Requested</th>
              <th className="px-3 py-2 text-right font-semibold">Cancelled</th>
              <th className="px-3 py-2 text-right font-semibold">Qty Pending</th>
              <th className="px-3 py-2 text-right font-semibold" colSpan={2}>
                Qty in Picking
              </th>
              <th className="px-3 py-2 text-right font-semibold" colSpan={2}>
                Qty in Packing
              </th>
              <th className="px-3 py-2 text-right font-semibold" colSpan={2}>
                Qty in Loading
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sheet.rows.map((r, idx) => {
              const req = reqKey ? Number(r[reqKey]) || 0 : 0;
              const cancel = cancelKey ? Number(r[cancelKey]) || 0 : 0;
              const pending = pendingKey ? Number(r[pendingKey]) || 0 : 0;
              const pick = pickKey ? Number(r[pickKey]) || 0 : 0;
              const pack = packKey ? Number(r[packKey]) || 0 : 0;
              const load = loadKey ? Number(r[loadKey]) || 0 : 0;
              const denom = Math.max(0, req - cancel);
              const rawPickPct = pickPctKey && r[pickPctKey] !== null && r[pickPctKey] !== undefined && r[pickPctKey] !== '' ? Number(r[pickPctKey]) : null;
              const rawPackPct = packPctKey && r[packPctKey] !== null && r[packPctKey] !== undefined && r[packPctKey] !== '' ? Number(r[packPctKey]) : null;
              const rawLoadPct = loadPctKey && r[loadPctKey] !== null && r[loadPctKey] !== undefined && r[loadPctKey] !== '' ? Number(r[loadPctKey]) : null;
              const pctPick = rawPickPct !== null && Number.isFinite(rawPickPct) ? rawPickPct : denom > 0 ? (pick / denom) * 100 : 0;
              const pctPack = rawPackPct !== null && Number.isFinite(rawPackPct) ? rawPackPct : denom > 0 ? (pack / denom) * 100 : 0;
              const pctLoad = rawLoadPct !== null && Number.isFinite(rawLoadPct) ? rawLoadPct : denom > 0 ? (load / denom) * 100 : 0;
              const showPickPct = rawPickPct !== null || pick > 0;
              const showPackPct = rawPackPct !== null || pack > 0;
              const showLoadPct = rawLoadPct !== null || load > 0;

              return (
                <tr key={idx} className={idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'}>
                  <td className="px-3 py-2 font-semibold text-slate-900 whitespace-nowrap">
                    {wdKey ? String(r[wdKey] ?? '') : ''}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                    {formatDotInt(ordersKey ? Number(r[ordersKey] || 0) : 0)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 font-medium">
                    {formatDotInt(req)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                    {cancel > 0 ? formatDotInt(cancel) : ''}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono tabular-nums ${
                      pending > 0 ? 'text-rose-700 font-bold' : 'text-slate-600'
                    }`}
                  >
                    {formatDotInt(pending)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                    {formatDotInt(pick)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono tabular-nums ${
                      showPickPct ? pctCellClass(pctPick) : 'text-slate-400'
                    }`}
                  >
                    {showPickPct ? formatPct(pctPick) : ''}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                    {formatDotInt(pack)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono tabular-nums ${
                      showPackPct ? pctCellClass(pctPack) : 'text-slate-400'
                    }`}
                  >
                    {showPackPct ? formatPct(pctPack) : ''}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                    {formatDotInt(load)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono tabular-nums ${
                      showLoadPct ? pctCellClass(pctLoad) : 'text-slate-400'
                    }`}
                  >
                    {showLoadPct ? formatPct(pctLoad) : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-sky-50 border-t-2 border-sky-200 font-bold text-slate-900">
              <td className="px-3 py-2">Suma:</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.orders)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.req)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.cancel)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums text-rose-700">
                {formatDotInt(totals.pending)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.pick)}
              </td>
              <td />
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.pack)}
              </td>
              <td />
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.load)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function SimpleSheetTable({ title, sheet }: { title: string; sheet: ParsedSheet }) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sheet.rows;
    return sheet.rows.filter((r) =>
      sheet.columns.some((col) => String(r[col.key] ?? '').toLowerCase().includes(q))
    );
  }, [sheet, search]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-700">{title}</div>
          <span className="text-[11px] font-mono text-slate-500">
            · Mostrando {Math.min(150, filtered.length)} de {formatDotInt(filtered.length)}
          </span>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar orden, WD o carrier..."
            className="text-xs bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 w-60 focus:outline-none focus:border-[#003366]"
          />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#062E5D] text-white">
              {sheet.columns.map((col) => (
                <th
                  key={col.key}
                  className={`px-3 py-2 font-semibold whitespace-nowrap ${
                    col.kind === 'number' ? 'text-right' : 'text-left'
                  }`}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.slice(0, 150).map((r, idx) => (
              <tr
                key={idx}
                className={`hover:bg-blue-50/40 ${idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'}`}
              >
                {sheet.columns.map((col) => {
                  const v = r[col.key];
                  const isDate = col.kind === 'date' && typeof v === 'string';
                  return (
                    <td
                      key={col.key}
                      className={`px-3 py-1.5 whitespace-nowrap ${
                        col.kind === 'number'
                          ? 'text-right font-mono tabular-nums text-slate-900'
                          : 'text-slate-800'
                      }`}
                    >
                      {v === null || v === undefined
                        ? ''
                        : isDate
                          ? formatShortDate(v)
                          : String(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
