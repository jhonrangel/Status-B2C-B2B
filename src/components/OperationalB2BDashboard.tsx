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

interface OperationalB2BDashboardProps {
  dataset: DatasetSnapshot | null;
  cloudSyncStatus?: 'local' | 'server' | 'cloud';
  confirmationsOverrides?: Record<string, number>;
  onSaveConfirmationsOverride?: (dateKey: string, value: number | null) => Promise<void>;
  isLoading: boolean;
  isRefreshing: boolean;
  autoRefreshSec: number;
  onChangeAutoRefresh: (sec: number) => void;
  onRefreshNow: () => void;
  onQuickUploadFile?: (file: File) => Promise<void>;
}

interface B2bColumnMap {
  entdte: string;
  deptno: string;
  schbat: string;
  stgdte: string;
  status: string;
  ordtyp: string;
  ordQty: string;
  requestQty: string;
  inProcess: string;
  inPicking: string;
  inPacking: string;
  instgqty: string;
  inloadqty: string;
  clienteCol: string;
  familyCol: string;
  cancelCol: string;
}

type B2bSubView = 'b2b' | 'sheet1' | 'sheet2' | 'raw';

const NOT_LOAD_COMPLETE_FILTER = '__NOT_LOAD_COMPLETE__';
const EMPTY_STATUS_FILTER = '__EMPTY_STATUS__';
const CUSTOM_B2B_ORDTYP_STORAGE_KEY = 'flowsync_b2b_custom_ordtyp_col';

const LIGHT_PIE_PALETTE_4 = ['#B9D6EC', '#7BAFD4', '#4B83B0', '#2A608C', '#1B4970', '#021836'];
const LIGHT_PIE_PALETTE_3 = ['#B9D6EC', '#5588B5', '#1B4970', '#021836'];

const SOURCE_LABELS: Record<IngestionSource, string> = {
  upload: 'Base de datos en línea',
  api: 'API Webhook',
  sftp: 'SFTP automático',
  gmail: 'Actualización automática',
  sample: 'Plantilla B2B',
};

function normalizeKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, '');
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

function findB2bOrdtypColumnByValues(
  columns: ColumnProfile[],
  rows: Record<string, string | number | null>[],
  excludedKeys: Set<string>
): string {
  const knownTokenRe =
    /^(ac1|acx|pwl|com|b2b|loc|nac|ss1(?:_?smart_?store)?|ss2(?:_?smart_?store)?|smart_?store|single|wall|big|ecomm?|retail|wholesale|cross\s*dock)$/i;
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
      if (knownTokenRe.test(val)) matches += 1;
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

function parseSchbatInfo(schbatRaw: string): {
  cliente: string;
  familia: string;
} {
  const clean = schbatRaw.trim();
  if (!clean) return { cliente: '(Sin dato)', familia: '(Sin dato)' };
  const parts = clean.split('-').map((p) => p.trim()).filter(Boolean);
  if (parts.length <= 1) return { cliente: clean, familia: '(Sin dato)' };

  const startIdx = /^wd\d+/i.test(parts[0]) ? 1 : 0;
  const cliente = parts[startIdx] || clean;
  const tail = parts.slice(startIdx + 1);
  if (tail.length === 0) {
    return { cliente: cliente.toUpperCase(), familia: '(Sin dato)' };
  }
  const last = tail[tail.length - 1].toUpperCase();
  const familia =
    last === 'FTW' || last === 'TXT' || last === 'TXTACC' || last === 'ACC' || last === 'PRIORIDAD'
      ? last
      : tail.join('-').toUpperCase();

  return { cliente: cliente.toUpperCase(), familia };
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

interface B2bDecomposedStage {
  cancel: number;
  pending: number;
  inPicking: number;
  inPacking: number;
  staged: number;
  inLoading: number;
  loaded: number;
}

function decomposeB2bRow(params: {
  req: number;
  cancelRaw: number;
  statusRaw: string;
  pendRaw: number;
  pickRaw: number;
  packRaw: number;
  stgRaw: number;
  loadRaw: number;
}): B2bDecomposedStage {
  const { req, cancelRaw, statusRaw, pendRaw, pickRaw, packRaw, stgRaw, loadRaw } = params;
  const statusLower = statusRaw.trim().toLowerCase();
  const statusNorm = normalizeKey(statusRaw);

  if (statusLower === 'cancel' || statusLower === 'cancelled' || statusLower === 'cancelado') {
    const cancel = Math.max(req, cancelRaw);
    return { cancel, pending: 0, inPicking: 0, inPacking: 0, staged: 0, inLoading: 0, loaded: 0 };
  }

  const cancel = Math.min(req, Math.max(0, cancelRaw));
  const net = Math.max(0, req - cancel);
  if (net <= 0) {
    return { cancel, pending: 0, inPicking: 0, inPacking: 0, staged: 0, inLoading: 0, loaded: 0 };
  }

  // 1. Load Complete / Shipped / Closed -> Loaded (despachado)
  if (
    statusLower === 'load complete' ||
    statusLower === 'shipped' ||
    statusLower === 'closed' ||
    statusNorm === 'loadcomplete'
  ) {
    const loaded = Math.min(net, loadRaw > 0 ? loadRaw : net);
    return { cancel, pending: 0, inPicking: 0, inPacking: 0, staged: 0, inLoading: 0, loaded };
  }

  // 2. In Loading / Loading -> In Loading
  if (statusNorm === 'inloading' || statusNorm === 'loading') {
    const inLoading = Math.min(net, loadRaw > 0 ? loadRaw : net);
    return { cancel, pending: 0, inPicking: 0, inPacking: 0, staged: 0, inLoading, loaded: 0 };
  }

  // 3. Staged -> Staged (Instgqty), preserving any residual in Picking / Packing / Loading
  if (statusLower === 'staged') {
    const staged = Math.min(net, stgRaw > 0 ? stgRaw : net);
    const remAfterStg = Math.max(0, net - staged);
    const inLoading = Math.min(remAfterStg, Math.max(0, loadRaw));
    const remAfterLoad = Math.max(0, remAfterStg - inLoading);
    const inPicking = Math.min(remAfterLoad, Math.max(0, pickRaw));
    const inPacking = Math.max(0, remAfterLoad - inPicking);
    return { cancel, pending: 0, inPicking, inPacking, staged, inLoading, loaded: 0 };
  }

  // 4. In-Process / Pending / Ready / Sin estado:
  // En B2B: In Picking = pendiente de picking; In Packing = acumulado que salió de picking;
  // Instgqty = en Stage; Inloadqty = en Loading (antes de Load Complete);
  // Empacado actual = max(0, In Packing - Instgqty - Inloadqty); Pending = restante sin iniciar picking
  const inPicking = Math.min(net, Math.max(0, pickRaw));
  const afterPickCap = Math.max(0, net - inPicking);
  const inLoading = Math.min(afterPickCap, Math.max(0, loadRaw));
  const afterLoadCap = Math.max(0, afterPickCap - inLoading);
  const staged = Math.min(afterLoadCap, Math.max(0, stgRaw));
  const afterStgCap = Math.max(0, afterLoadCap - staged);

  const packRemaining =
    packRaw > 0
      ? Math.min(afterStgCap, Math.max(0, packRaw - stgRaw - loadRaw))
      : 0;

  const afterPackCap = Math.max(0, afterStgCap - packRemaining);
  const pending =
    pendRaw > 0 ? Math.min(afterPackCap, pendRaw) + Math.max(0, afterPackCap - pendRaw) : afterPackCap;

  return {
    cancel,
    pending,
    inPicking,
    inPacking: packRemaining,
    staged,
    inLoading,
    loaded: 0,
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
  const palette = entries.length <= 3 ? LIGHT_PIE_PALETTE_3 : LIGHT_PIE_PALETTE_4;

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

function lightPctCellClass(pct: number): string {
  if (pct >= 99.95) return 'bg-emerald-100/90 text-emerald-800 font-semibold';
  if (pct >= 80) return 'bg-amber-100/80 text-amber-800 font-semibold';
  return 'bg-rose-100/90 text-rose-700 font-semibold';
}

function lightProgressBarColor(pct: number): string {
  if (pct >= 90) return 'bg-emerald-500';
  if (pct >= 45) return 'bg-amber-500';
  return 'bg-rose-500';
}

function lightProgressTextColor(pct: number): string {
  if (pct >= 90) return 'text-emerald-700';
  if (pct >= 45) return 'text-amber-700';
  return 'text-rose-700';
}

export function OperationalB2BDashboard({
  dataset,
  cloudSyncStatus = 'server',
  confirmationsOverrides = {},
  onSaveConfirmationsOverride,
  isLoading,
  isRefreshing,
  autoRefreshSec,
  onChangeAutoRefresh,
  onRefreshNow,
  onQuickUploadFile,
}: OperationalB2BDashboardProps) {
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const [subView, setSubView] = useState<B2bSubView>('b2b');
  const [showHeaderActions, setShowHeaderActions] = useState(false);
  const [showSheetsPanel, setShowSheetsPanel] = useState(false);
  const [showMapper, setShowMapper] = useState(false);
  const [hoveredPointIdx, setHoveredPointIdx] = useState<number | null>(null);
  const [hoveredWd, setHoveredWd] = useState<string | null>(null);
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null);
  const [wdMode, setWdMode] = useState<'deptno' | 'schbat'>('deptno');
  const [pie1Mode, setPie1Mode] = useState<'ordtyp' | 'cliente' | 'schbat'>('cliente');
  const [pie2Mode, setPie2Mode] = useState<'familia' | 'deptno'>('familia');
  const [trendMode, setTrendMode] = useState<'stage' | 'shipped'>('stage');
  const [tableIncludeCompleted, setTableIncludeCompleted] = useState(true);
  const [tableGroupMode, setTableGroupMode] = useState<'entdte' | 'schbat'>('entdte');
  const [isQuickUploading, setIsQuickUploading] = useState(false);

  const [isEditingManualConfirm, setIsEditingManualConfirm] = useState(false);
  const [manualConfirmInput, setManualConfirmInput] = useState('');
  const [isSavingManualConfirm, setIsSavingManualConfirm] = useState(false);
  const [manualConfirmError, setManualConfirmError] = useState('');

  // B2B Filters
  const [stagedFilter, setStagedFilter] = useState('');
  const [wdFilter, setWdFilter] = useState('');
  const [schbatFilter, setSchbatFilter] = useState('');
  const [ordtypFilter, setOrdtypFilter] = useState('');
  const [clienteFilter, setClienteFilter] = useState('');
  const [familyFilter, setFamilyFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [colMap, setColMap] = useState<B2bColumnMap>({
    entdte: '',
    deptno: '',
    schbat: '',
    stgdte: '',
    status: '',
    ordtyp: '',
    ordQty: '',
    requestQty: '',
    inProcess: '',
    inPicking: '',
    inPacking: '',
    instgqty: '',
    inloadqty: '',
    clienteCol: '',
    familyCol: '',
    cancelCol: '',
  });

  // Identify Hoja 1 (data) & Hoja 2 (resumen por Schbat)
  const detectedSheets = useMemo(() => {
    if (!dataset || dataset.sheets.length === 0) {
      return { dataSheet: null, resumenSheet: null };
    }
    const sheets = dataset.sheets;
    const dataSheet =
      sheets.find(
        (s) =>
          hasCol(s, 'Entdte') ||
          hasCol(s, 'Short_Dsc_Shpsts') ||
          hasCol(s, 'Stgdte') ||
          (hasCol(s, 'Deptno') && hasCol(s, 'Schbat'))
      ) ?? sheets[0];

    const resumenSheet =
      sheets.find(
        (s) =>
          s !== dataSheet &&
          hasCol(s, 'Schbat') &&
          (hasCol(s, 'Request Qty') || hasCol(s, 'Ord Qty'))
      ) ??
      sheets.find((s) => s !== dataSheet) ??
      null;

    return { dataSheet, resumenSheet };
  }, [dataset]);

  const activeSheet = detectedSheets.dataSheet;

  useEffect(() => {
    if (!activeSheet) return;
    const cols = activeSheet.columns;
    const numCols = cols.filter((c) => c.kind === 'number').map((c) => c.key);
    const dateFallback = cols.find((c) => c.kind === 'date')?.key ?? '';

    const entdteCol =
      findBestColumn(cols, ['Entdte', 'Creation Date', 'Creation_date', 'Fecha']) || dateFallback;
    const deptnoCol = findBestColumn(cols, ['Deptno', 'Working Day', 'WD', 'Wave']);
    const schbatCol = findBestColumn(cols, ['Schbat', 'Batch', 'Schedule Batch', 'Ola']);
    const stgdteCol = findBestColumn(cols, [
      'Stgdte',
      'StageDate',
      'Stage Date',
      'Staged Date',
      'Fecha Stage',
    ]);
    const statusCol = findBestColumn(cols, ['Short_Dsc_Shpsts', 'Status', 'StatusWD', 'Estado']);
    const clienteCol = findBestColumn(cols, ['Cliente', 'Client', 'Customer', 'Canal', 'Channel']);
    const familyCol = findBestColumn(cols, ['Family', 'Familia', 'Categoria', 'Category', 'Division']);

    let savedCustomOrdtypCol = '';
    try {
      const stored = window.localStorage.getItem(CUSTOM_B2B_ORDTYP_STORAGE_KEY) || '';
      if (stored && cols.some((c) => c.key === stored)) {
        savedCustomOrdtypCol = stored;
      }
    } catch {
      // ignore storage access issues
    }

    const ordtypByHeader = findBestColumn(cols, [
      'Ordtyp',
      'OrdTyp',
      'Ord_Typ',
      'Ord Typ',
      'OutboundOrderType',
      'Outbound Order Type',
      'Outbound_Order_Type',
      'OrderType',
      'Order Type',
      'Order_Type',
      'OrderTyp',
      'Tipo Orden',
      'Tipo de Orden',
    ]);

    const excludedForOrdtyp = new Set(
      [entdteCol, deptnoCol, schbatCol, stgdteCol, statusCol, clienteCol, familyCol].filter(Boolean)
    );

    const detectedOrdtypCol =
      ordtypByHeader ||
      findB2bOrdtypColumnByValues(cols, activeSheet.rows, excludedForOrdtyp) ||
      savedCustomOrdtypCol;

    const detected: B2bColumnMap = {
      entdte: entdteCol,
      deptno: deptnoCol,
      schbat: schbatCol,
      stgdte: stgdteCol,
      status: statusCol,
      ordtyp: detectedOrdtypCol,
      ordQty: findBestColumn(cols, ['Ord Qty', 'OrdQty', 'Qty Orders', 'Total_Orders']),
      requestQty:
        findBestColumn(cols, ['Request Qty', 'RequestQty', 'Qty Requested', 'Requested']) ||
        numCols[0] ||
        '',
      inProcess: findBestColumn(cols, ['In Process', 'In_Process', 'InProcess', 'Qty Pending', 'Pending']),
      inPicking: findBestColumn(cols, ['In Picking', 'InPicking', 'Qty in Picking']),
      inPacking: findBestColumn(cols, ['In Packing', 'InPacking', 'Qty in Packing']),
      instgqty: findBestColumn(cols, ['Instgqty', 'InStgQty', 'v_QtyStage', 'Qty Stage', 'Staged']),
      inloadqty: findBestColumn(cols, ['Inloadqty', 'InLoadQty', 'Qty in Loading', 'ShippedQuantity', 'Loaded']),
      clienteCol,
      familyCol,
      cancelCol: findBestColumn(cols, ['Cancelled', 'Cancel Qty', 'Qty Cancel']),
    };
    setColMap(detected);
    setTrendMode(detected.stgdte ? 'stage' : 'shipped');
    setWdMode(detected.deptno ? 'deptno' : 'schbat');
    setPie1Mode(detected.ordtyp ? 'ordtyp' : 'cliente');

    if (detected.status) {
      const hasInProcess = activeSheet.rows.some(
        (r) => normalizeKey(String(r[detected.status] ?? '')) === 'inprocess'
      );
      const hasLoadComplete = activeSheet.rows.some(
        (r) => String(r[detected.status] ?? '').trim().toLowerCase() === 'load complete'
      );
      setStatusFilter(
        hasInProcess ? 'In-Process' : hasLoadComplete ? NOT_LOAD_COMPLETE_FILTER : ''
      );
    } else {
      setStatusFilter('');
    }
    setStagedFilter('');
    setWdFilter('');
    setSchbatFilter('');
    setOrdtypFilter('');
    setClienteFilter('');
    setFamilyFilter('');
    setDateFrom('');
    setDateTo('');
    setTableIncludeCompleted(false);
    setTableGroupMode('entdte');
  }, [activeSheet]);

  const getRowCliente = (row: Record<string, string | number | null>): string => {
    if (colMap.clienteCol) {
      const explicit = String(row[colMap.clienteCol] ?? '').trim();
      if (explicit) return explicit.toUpperCase();
    }
    if (colMap.schbat) {
      return parseSchbatInfo(String(row[colMap.schbat] ?? '')).cliente;
    }
    return '(Sin dato)';
  };

  const getRowFamilia = (row: Record<string, string | number | null>): string => {
    if (colMap.familyCol) {
      const explicit = String(row[colMap.familyCol] ?? '').trim();
      if (explicit) return explicit.toUpperCase();
    }
    if (colMap.schbat) {
      return parseSchbatInfo(String(row[colMap.schbat] ?? '')).familia;
    }
    return '(Sin dato)';
  };

  const getRowOrdtyp = (row: Record<string, string | number | null>): string => {
    if (!colMap.ordtyp) return '(Sin dato)';
    const val = String(row[colMap.ordtyp] ?? '').trim();
    return val || '(Sin dato)';
  };

  const getRowWd = (row: Record<string, string | number | null>): string => {
    if (colMap.deptno) {
      const d = String(row[colMap.deptno] ?? '').trim();
      if (d) return d;
    }
    if (colMap.schbat) {
      const s = String(row[colMap.schbat] ?? '').trim();
      if (s) return s.split('-')[0] || s;
    }
    return '(Sin WD)';
  };

  const uniqueValues = useMemo(() => {
    if (!activeSheet) {
      return {
        stgdte: [] as string[],
        status: [] as { value: string; label: string }[],
        ordtyps: [] as string[],
        clientes: [] as string[],
        familias: [] as string[],
        schbats: [] as string[],
      };
    }
    const stgdteSet = new Set<string>();
    const statusSet = new Set<string>();
    const ordtypSet = new Set<string>();
    const clienteSet = new Set<string>();
    const familiaSet = new Set<string>();
    const schbatSet = new Set<string>();
    let hasEmptyStatus = false;
    let hasLoadComplete = false;

    for (const r of activeSheet.rows) {
      if (colMap.stgdte && r[colMap.stgdte]) {
        const d = String(r[colMap.stgdte]).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) stgdteSet.add(d);
      }
      if (colMap.status) {
        const s = String(r[colMap.status] ?? '').trim();
        if (!s) hasEmptyStatus = true;
        else {
          statusSet.add(s);
          if (s.toLowerCase() === 'load complete') hasLoadComplete = true;
        }
      }
      if (colMap.ordtyp && r[colMap.ordtyp] !== null && r[colMap.ordtyp] !== undefined) {
        const ov = String(r[colMap.ordtyp]).trim();
        if (ov) ordtypSet.add(ov);
      }
      if (colMap.schbat && r[colMap.schbat]) {
        schbatSet.add(String(r[colMap.schbat]).trim());
      }
      const cl = getRowCliente(r);
      if (cl && cl !== '(Sin dato)') clienteSet.add(cl);
      const fm = getRowFamilia(r);
      if (fm && fm !== '(Sin dato)') familiaSet.add(fm);
    }

    const statusOptions: { value: string; label: string }[] = [];
    if (hasLoadComplete) {
      statusOptions.push({ value: NOT_LOAD_COMPLETE_FILTER, label: '≠ Load Complete (En curso)' });
    }
    statusOptions.push({ value: 'In-Process', label: 'In-Process' });
    for (const s of Array.from(statusSet).sort()) {
      if (normalizeKey(s) === 'inprocess') continue;
      statusOptions.push({ value: s, label: s });
    }
    if (hasEmptyStatus) {
      statusOptions.push({ value: EMPTY_STATUS_FILTER, label: '(En blanco / Pending)' });
    }

    return {
      stgdte: Array.from(stgdteSet).sort().reverse(),
      status: statusOptions,
      ordtyps: Array.from(ordtypSet).sort(),
      clientes: Array.from(clienteSet).sort(),
      familias: Array.from(familiaSet).sort(),
      schbats: Array.from(schbatSet).sort(),
    };
  }, [activeSheet, colMap]);

  // Scoped rows (all dimension filters except Status)
  const scopedAllRows = useMemo(() => {
    if (!activeSheet) return [];
    return activeSheet.rows.filter((row) => {
      if (stagedFilter && colMap.stgdte) {
        const sd = String(row[colMap.stgdte] ?? '').slice(0, 10);
        if (sd !== stagedFilter) return false;
      }
      if (wdFilter) {
        if (wdMode === 'deptno') {
          if (getRowWd(row) !== wdFilter) return false;
        } else if (colMap.schbat && String(row[colMap.schbat] ?? '').trim() !== wdFilter) {
          return false;
        }
      }
      if (schbatFilter && colMap.schbat && String(row[colMap.schbat] ?? '').trim() !== schbatFilter) {
        return false;
      }
      if (ordtypFilter && colMap.ordtyp && getRowOrdtyp(row) !== ordtypFilter) {
        return false;
      }
      if (clienteFilter && getRowCliente(row) !== clienteFilter) return false;
      if (familyFilter && getRowFamilia(row) !== familyFilter) return false;
      if (colMap.entdte && (dateFrom || dateTo)) {
        const d = String(row[colMap.entdte] ?? '').slice(0, 10);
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
    wdMode,
    schbatFilter,
    ordtypFilter,
    clienteFilter,
    familyFilter,
    dateFrom,
    dateTo,
  ]);

  const filteredRows = useMemo(() => {
    return scopedAllRows.filter((row) => {
      if (statusFilter && colMap.status) {
        const rawStatus = String(row[colMap.status] ?? '').trim();
        if (statusFilter === NOT_LOAD_COMPLETE_FILTER) {
          if (rawStatus.toLowerCase() === 'load complete') return false;
        } else if (statusFilter === EMPTY_STATUS_FILTER) {
          if (rawStatus !== '') return false;
        } else if (normalizeKey(statusFilter) === 'inprocess') {
          if (normalizeKey(rawStatus) !== 'inprocess') return false;
        } else if (rawStatus !== statusFilter) {
          return false;
        }
      }
      return true;
    });
  }, [scopedAllRows, statusFilter, colMap]);

  // Status breakdown strip in UNITS (Request Qty) matching B2C behavior
  const statusBreakdown = useMemo(() => {
    if (!activeSheet || !colMap.status) return [];
    const metricKey = colMap.requestQty || colMap.ordQty;
    const counts = new Map<string, { label: string; rows: number; units: number }>();
    let totalRows = 0;
    let totalUnits = 0;
    let notLoadRows = 0;
    let notLoadUnits = 0;
    let hasLoadComplete = false;

    for (const row of scopedAllRows) {
      const rawStatus = String(row[colMap.status] ?? '').trim();
      const val = metricKey ? Math.max(0, Number(row[metricKey]) || 0) : 1;
      totalRows += 1;
      totalUnits += val;

      if (rawStatus.toLowerCase() === 'load complete') {
        hasLoadComplete = true;
      } else {
        notLoadRows += 1;
        notLoadUnits += val;
      }

      const isInProc = normalizeKey(rawStatus) === 'inprocess';
      const key = rawStatus === '' ? EMPTY_STATUS_FILTER : isInProc ? 'In-Process' : rawStatus;
      const label = rawStatus === '' ? 'Sin estado' : isInProc ? 'In-Process' : rawStatus;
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
  }, [activeSheet, colMap, scopedAllRows]);

  // Daily Confirmations by Stgdte (defaults to today's date YYYY-MM-DD)
  const todayStageStats = useMemo(() => {
    const todayIso = getTodayIsoDate();
    if (!activeSheet || !colMap.stgdte) {
      return {
        targetDate: todayIso,
        todayIso,
        isToday: true,
        totalPassedToStage: 0,
        deltaPct: null as number | null,
      };
    }

    const dimRows = activeSheet.rows.filter((row) => {
      if (wdFilter) {
        if (wdMode === 'deptno') {
          if (getRowWd(row) !== wdFilter) return false;
        } else if (colMap.schbat && String(row[colMap.schbat] ?? '').trim() !== wdFilter) {
          return false;
        }
      }
      if (schbatFilter && colMap.schbat && String(row[colMap.schbat] ?? '').trim() !== schbatFilter) {
        return false;
      }
      if (ordtypFilter && colMap.ordtyp && getRowOrdtyp(row) !== ordtypFilter) {
        return false;
      }
      if (clienteFilter && getRowCliente(row) !== clienteFilter) return false;
      if (familyFilter && getRowFamilia(row) !== familyFilter) return false;
      return true;
    });

    const targetDate = stagedFilter || todayIso;

    const getRowStageConfirmUnits = (r: Record<string, string | number | null>): number => {
      const stgVal = colMap.instgqty ? Math.max(0, Number(r[colMap.instgqty]) || 0) : 0;
      if (stgVal > 0) return stgVal;
      const statusLower = colMap.status ? String(r[colMap.status] ?? '').trim().toLowerCase() : '';
      if (
        statusLower === 'staged' ||
        statusLower === 'load complete' ||
        statusLower === 'in loading' ||
        statusLower === 'loading'
      ) {
        const loadVal = colMap.inloadqty ? Math.max(0, Number(r[colMap.inloadqty]) || 0) : 0;
        const reqVal = colMap.requestQty ? Math.max(0, Number(r[colMap.requestQty]) || 0) : 0;
        return loadVal > 0 ? loadVal : reqVal;
      }
      return 0;
    };

    let totalPassedToStage = 0;
    let statusFilteredToday = 0;

    for (const r of dimRows) {
      const d = String(r[colMap.stgdte] ?? '').slice(0, 10);
      if (d !== targetDate) continue;
      const val = getRowStageConfirmUnits(r);
      totalPassedToStage += val;

      const rawStatus = colMap.status ? String(r[colMap.status] ?? '').trim() : '';
      if (!statusFilter || statusFilter === NOT_LOAD_COMPLETE_FILTER) {
        statusFilteredToday += val;
      } else if (statusFilter === EMPTY_STATUS_FILTER) {
        if (rawStatus === '') statusFilteredToday += val;
      } else if (normalizeKey(statusFilter) === 'inprocess') {
        if (normalizeKey(rawStatus) === 'inprocess') statusFilteredToday += val;
      } else if (rawStatus === statusFilter) {
        statusFilteredToday += val;
      }
    }

    let prevDate = '';
    for (const r of dimRows) {
      const d = String(r[colMap.stgdte] ?? '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d < targetDate && (!prevDate || d > prevDate)) {
        prevDate = d;
      }
    }
    let prevTotal = 0;
    if (prevDate) {
      for (const r of dimRows) {
        if (String(r[colMap.stgdte] ?? '').slice(0, 10) === prevDate) {
          prevTotal += getRowStageConfirmUnits(r);
        }
      }
    }

    const isDefaultStageScope =
      !statusFilter ||
      statusFilter === NOT_LOAD_COMPLETE_FILTER ||
      normalizeKey(statusFilter) === 'inprocess';

    const displayVal = isDefaultStageScope ? totalPassedToStage : statusFilteredToday;

    const deltaPct =
      prevTotal > 0 && isDefaultStageScope
        ? ((displayVal - prevTotal) / prevTotal) * 100
        : null;

    return {
      targetDate,
      todayIso,
      isToday: targetDate === todayIso,
      totalPassedToStage: displayVal,
      deltaPct,
    };
  }, [
    activeSheet,
    colMap,
    wdFilter,
    wdMode,
    schbatFilter,
    ordtypFilter,
    clienteFilter,
    familyFilter,
    stagedFilter,
    statusFilter,
  ]);

  // 7-day trend series (Stage by Stgdte vs Shipped by Entdte/Stgdte)
  const last7DaysSeries = useMemo(() => {
    if (!activeSheet) return [];
    const byDate = new Map<string, number>();

    if (trendMode === 'stage' && colMap.stgdte) {
      for (const r of scopedAllRows) {
        const d = String(r[colMap.stgdte] ?? '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
        let val = colMap.instgqty ? Math.max(0, Number(r[colMap.instgqty]) || 0) : 0;
        if (val === 0) {
          const sl = colMap.status ? String(r[colMap.status] ?? '').trim().toLowerCase() : '';
          if (sl === 'staged' || sl === 'load complete' || sl === 'in loading' || sl === 'loading') {
            val = colMap.inloadqty ? Math.max(0, Number(r[colMap.inloadqty]) || 0) : 0;
            if (val === 0 && colMap.requestQty) {
              val = Math.max(0, Number(r[colMap.requestQty]) || 0);
            }
          }
        }
        byDate.set(d, (byDate.get(d) ?? 0) + val);
      }
    } else {
      const dateCol = colMap.stgdte || colMap.entdte;
      if (!dateCol) return [];
      for (const r of scopedAllRows) {
        const d = String(r[dateCol] ?? '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
        const sl = colMap.status ? String(r[colMap.status] ?? '').trim().toLowerCase() : '';
        const val =
          sl === 'load complete' || !colMap.status
            ? colMap.inloadqty
              ? Math.max(0, Number(r[colMap.inloadqty]) || 0)
              : colMap.requestQty
                ? Math.max(0, Number(r[colMap.requestQty]) || 0)
                : 0
            : 0;
        byDate.set(d, (byDate.get(d) ?? 0) + val);
      }
    }

    const sorted = Array.from(byDate.entries())
      .map(([date, value]) => ({ date, value }))
      .sort((a, b) => a.date.localeCompare(b.date));

    return sorted.slice(-7);
  }, [activeSheet, scopedAllRows, colMap, trendMode]);

  const wdOpenStats = useMemo(() => {
    const allByWd = new Map<string, { req: number; loaded: number; hasOpen: boolean }>();
    for (const r of scopedAllRows) {
      const wdKey =
        wdMode === 'deptno'
          ? getRowWd(r)
          : (colMap.schbat ? String(r[colMap.schbat] ?? '').trim() : '') || getRowWd(r);
      if (!wdKey) continue;
      const req = colMap.requestQty ? Math.max(0, Number(r[colMap.requestQty]) || 0) : 0;
      const statusStr = colMap.status ? String(r[colMap.status] ?? '').trim().toLowerCase() : '';
      const loadVal = colMap.inloadqty ? Math.max(0, Number(r[colMap.inloadqty]) || 0) : 0;
      const isClosed = statusStr === 'load complete';
      const cur = allByWd.get(wdKey) ?? { req: 0, loaded: 0, hasOpen: false };
      cur.req += req;
      cur.loaded += isClosed ? Math.min(req, loadVal > 0 ? loadVal : req) : loadVal;
      if (!isClosed) cur.hasOpen = true;
      allByWd.set(wdKey, cur);
    }

    const wdList = Array.from(allByWd.entries()).map(([wd, v]) => {
      const pct = v.req > 0 ? (v.loaded / v.req) * 100 : 0;
      return {
        wd,
        req: v.req,
        loaded: v.loaded,
        pct,
        isComplete: !v.hasOpen && pct >= 99.95,
      };
    });

    const completedWds = wdList.filter((w) => w.isComplete).map((w) => w.wd);
    const activeWds = wdList.filter((w) => !w.isComplete);
    return {
      totalCount: wdList.length,
      openCount: activeWds.length,
      completedCount: completedWds.length,
      completedWds,
      byWdMap: new Map(wdList.map((w) => [w.wd, w])),
    };
  }, [scopedAllRows, colMap, wdMode]);

  const splitByWd = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of filteredRows) {
      const wdKey =
        wdMode === 'deptno'
          ? getRowWd(r)
          : (colMap.schbat ? String(r[colMap.schbat] ?? '').trim() : '') || getRowWd(r);
      const val = colMap.requestQty ? Math.max(0, Number(r[colMap.requestQty]) || 0) : 1;
      map.set(wdKey, (map.get(wdKey) ?? 0) + val);
    }
    return Array.from(map.entries())
      .map(([wd, value]) => ({ wd, value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredRows, colMap, wdMode]);

  const splitByWdTotal = useMemo(() => splitByWd.reduce((s, x) => s + x.value, 0), [splitByWd]);
  const splitByWdMax = useMemo(() => Math.max(1, ...splitByWd.map((x) => x.value)), [splitByWd]);

  // Pie 1: Ordtyp (if present) / Cliente / Canal / Schbat
  const pie1Entries = useMemo(() => {
    if (pie1Mode === 'ordtyp' && !colMap.ordtyp) return [];
    const map = new Map<string, number>();
    const metricKey = colMap.requestQty || colMap.ordQty;
    for (const r of filteredRows) {
      const label =
        pie1Mode === 'ordtyp'
          ? getRowOrdtyp(r)
          : pie1Mode === 'cliente'
            ? getRowCliente(r)
            : (colMap.schbat ? String(r[colMap.schbat] ?? '').trim() : '') || '(Sin dato)';
      const val = metricKey ? Math.max(0, Number(r[metricKey]) || 0) : 1;
      map.set(label, (map.get(label) ?? 0) + val);
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [filteredRows, colMap, pie1Mode]);

  // Pie 2: Familia / Deptno
  const pie2Entries = useMemo(() => {
    const map = new Map<string, number>();
    const metricKey = colMap.requestQty || colMap.ordQty;
    for (const r of filteredRows) {
      const label = pie2Mode === 'familia' ? getRowFamilia(r) : getRowWd(r);
      const val = metricKey ? Math.max(0, Number(r[metricKey]) || 0) : 1;
      map.set(label, (map.get(label) ?? 0) + val);
    }
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [filteredRows, colMap, pie2Mode]);

  const pie1Slices = useMemo(() => buildPieSlices(pie1Entries, 95, 62, 36), [pie1Entries]);
  const pie2Slices = useMemo(() => buildPieSlices(pie2Entries, 95, 62, 36), [pie2Entries]);

  // Table rows source (honors Solo en curso / Incluir Load Complete)
  const isShowingFullTable =
    tableIncludeCompleted && (statusFilter === NOT_LOAD_COMPLETE_FILTER || statusFilter === '');
  const tableSourceRows = isShowingFullTable ? scopedAllRows : filteredRows;

  // Daily Summary grouped by Entdte
  const dailySummaryRows = useMemo(() => {
    const groupKey = colMap.entdte;
    const map = new Map<
      string,
      {
        date: string;
        rowCount: number;
        ordQtySum: number;
        reqQty: number;
        cancel: number;
        pending: number;
        inPicking: number;
        inPacking: number;
        staged: number;
        inLoading: number;
        loaded: number;
      }
    >();

    for (const r of tableSourceRows) {
      const dateRaw = groupKey ? String(r[groupKey] ?? '').slice(0, 10) : '';
      const date = dateRaw || '(Sin fecha)';
      const cur = map.get(date) ?? {
        date,
        rowCount: 0,
        ordQtySum: 0,
        reqQty: 0,
        cancel: 0,
        pending: 0,
        inPicking: 0,
        inPacking: 0,
        staged: 0,
        inLoading: 0,
        loaded: 0,
      };
      cur.rowCount += 1;
      cur.ordQtySum += colMap.ordQty ? Math.max(0, Number(r[colMap.ordQty]) || 0) : 1;

      const req = colMap.requestQty ? Math.max(0, Number(r[colMap.requestQty]) || 0) : 0;
      const cancelRaw = colMap.cancelCol ? Math.max(0, Number(r[colMap.cancelCol]) || 0) : 0;
      const statusRaw = colMap.status ? String(r[colMap.status] ?? '') : '';

      const dec = decomposeB2bRow({
        req,
        cancelRaw,
        statusRaw,
        pendRaw: colMap.inProcess ? Math.max(0, Number(r[colMap.inProcess]) || 0) : 0,
        pickRaw: colMap.inPicking ? Math.max(0, Number(r[colMap.inPicking]) || 0) : 0,
        packRaw: colMap.inPacking ? Math.max(0, Number(r[colMap.inPacking]) || 0) : 0,
        stgRaw: colMap.instgqty ? Math.max(0, Number(r[colMap.instgqty]) || 0) : 0,
        loadRaw: colMap.inloadqty ? Math.max(0, Number(r[colMap.inloadqty]) || 0) : 0,
      });

      cur.reqQty += req;
      cur.cancel += dec.cancel;
      cur.pending += dec.pending;
      cur.inPicking += dec.inPicking;
      cur.inPacking += dec.inPacking;
      cur.staged += dec.staged;
      cur.inLoading += dec.inLoading;
      cur.loaded += dec.loaded;
      map.set(date, cur);
    }

    return Array.from(map.values())
      .map((item) => {
        const netReq = Math.max(0, item.reqQty - item.cancel);
        const progressUnits = item.staged + item.inLoading + item.loaded;
        const progressPct = netReq > 0 ? Math.min(100, (progressUnits / netReq) * 100) : 0;
        const shippedPct = netReq > 0 ? Math.min(100, (item.loaded / netReq) * 100) : 0;
        return {
          ...item,
          totalOrders: Math.round(item.ordQtySum),
          progressPct,
          shippedPct,
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [tableSourceRows, colMap]);

  // Wave / Schbat Summary (for "Ver detalle por Wave (Schbat)")
  const waveSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        schbat: string;
        deptno: string;
        cliente: string;
        ordQtySum: number;
        reqQty: number;
        cancel: number;
        pending: number;
        inPicking: number;
        inPacking: number;
        staged: number;
        inLoading: number;
        loaded: number;
      }
    >();

    for (const r of tableSourceRows) {
      const schbat = colMap.schbat
        ? String(r[colMap.schbat] ?? '').trim() || '(Sin Wave)'
        : getRowWd(r);
      const cur = map.get(schbat) ?? {
        schbat,
        deptno: getRowWd(r),
        cliente: getRowCliente(r),
        ordQtySum: 0,
        reqQty: 0,
        cancel: 0,
        pending: 0,
        inPicking: 0,
        inPacking: 0,
        staged: 0,
        inLoading: 0,
        loaded: 0,
      };

      cur.ordQtySum += colMap.ordQty ? Math.max(0, Number(r[colMap.ordQty]) || 0) : 1;
      const req = colMap.requestQty ? Math.max(0, Number(r[colMap.requestQty]) || 0) : 0;
      const cancelRaw = colMap.cancelCol ? Math.max(0, Number(r[colMap.cancelCol]) || 0) : 0;
      const statusRaw = colMap.status ? String(r[colMap.status] ?? '') : '';

      const dec = decomposeB2bRow({
        req,
        cancelRaw,
        statusRaw,
        pendRaw: colMap.inProcess ? Math.max(0, Number(r[colMap.inProcess]) || 0) : 0,
        pickRaw: colMap.inPicking ? Math.max(0, Number(r[colMap.inPicking]) || 0) : 0,
        packRaw: colMap.inPacking ? Math.max(0, Number(r[colMap.inPacking]) || 0) : 0,
        stgRaw: colMap.instgqty ? Math.max(0, Number(r[colMap.instgqty]) || 0) : 0,
        loadRaw: colMap.inloadqty ? Math.max(0, Number(r[colMap.inloadqty]) || 0) : 0,
      });

      cur.reqQty += req;
      cur.cancel += dec.cancel;
      cur.pending += dec.pending;
      cur.inPicking += dec.inPicking;
      cur.inPacking += dec.inPacking;
      cur.staged += dec.staged;
      cur.inLoading += dec.inLoading;
      cur.loaded += dec.loaded;
      map.set(schbat, cur);
    }

    return Array.from(map.values())
      .map((item) => {
        const netReq = Math.max(0, item.reqQty - item.cancel);
        const progressUnits = item.staged + item.inLoading + item.loaded;
        const progressPct = netReq > 0 ? Math.min(100, (progressUnits / netReq) * 100) : 0;
        return {
          ...item,
          totalOrders: Math.round(item.ordQtySum),
          progressPct,
        };
      })
      .sort((a, b) => a.schbat.localeCompare(b.schbat));
  }, [tableSourceRows, colMap]);

  const dailyTotals = useMemo(() => {
    const acc = dailySummaryRows.reduce(
      (s, r) => ({
        totalOrders: s.totalOrders + r.totalOrders,
        reqQty: s.reqQty + r.reqQty,
        cancel: s.cancel + r.cancel,
        pending: s.pending + r.pending,
        inPicking: s.inPicking + r.inPicking,
        inPacking: s.inPacking + r.inPacking,
        staged: s.staged + r.staged,
        inLoading: s.inLoading + r.inLoading,
        loaded: s.loaded + r.loaded,
      }),
      {
        totalOrders: 0,
        reqQty: 0,
        cancel: 0,
        pending: 0,
        inPicking: 0,
        inPacking: 0,
        staged: 0,
        inLoading: 0,
        loaded: 0,
      }
    );
    const net = Math.max(0, acc.reqQty - acc.cancel);
    const progressPct =
      net > 0 ? Math.min(100, ((acc.staged + acc.inLoading + acc.loaded) / net) * 100) : 0;
    return { ...acc, progressPct };
  }, [dailySummaryRows]);

  // Real-time operational analysis matching B2C (Confirmado + En Curso Actual + In-Process breakdown)
  const inCourseAnalysis = useMemo(() => {
    const decomposeRows = (rows: Record<string, string | number | null>[]) => {
      let totalOrders = 0;
      let confirmedOrders = 0;
      let activeOrders = 0;
      let inProcessStatusOrders = 0;
      let inProcessStatusUnits = 0;
      let totalReq = 0;
      let totalCancel = 0;
      let totalNet = 0;
      let confirmedUnits = 0;
      let activeTotal = 0;

      let pendingUnits = 0;
      let pickingUnits = 0;
      let packingUnits = 0;
      let stagedUnits = 0;
      let loadingUnits = 0;
      let oldestPendingDate = '';

      for (const r of rows) {
        const statusRaw = colMap.status ? String(r[colMap.status] ?? '') : '';
        const statusNorm = normalizeKey(statusRaw);
        const ordWeight = colMap.ordQty ? Math.max(0, Number(r[colMap.ordQty]) || 0) : 1;
        const req = colMap.requestQty ? Math.max(0, Number(r[colMap.requestQty]) || 0) : 0;
        const cancelRaw = colMap.cancelCol ? Math.max(0, Number(r[colMap.cancelCol]) || 0) : 0;

        const dec = decomposeB2bRow({
          req,
          cancelRaw,
          statusRaw,
          pendRaw: colMap.inProcess ? Math.max(0, Number(r[colMap.inProcess]) || 0) : 0,
          pickRaw: colMap.inPicking ? Math.max(0, Number(r[colMap.inPicking]) || 0) : 0,
          packRaw: colMap.inPacking ? Math.max(0, Number(r[colMap.inPacking]) || 0) : 0,
          stgRaw: colMap.instgqty ? Math.max(0, Number(r[colMap.instgqty]) || 0) : 0,
          loadRaw: colMap.inloadqty ? Math.max(0, Number(r[colMap.inloadqty]) || 0) : 0,
        });

        const net = Math.max(0, req - dec.cancel);
        totalOrders += ordWeight;
        totalReq += req;
        totalCancel += dec.cancel;
        totalNet += net;

        if (statusNorm === 'inprocess') {
          inProcessStatusOrders += ordWeight;
          inProcessStatusUnits += net;
        }

        const rowConfirmed = dec.loaded;
        const rowActive = Math.max(0, net - rowConfirmed);
        confirmedUnits += rowConfirmed;
        activeTotal += rowActive;

        if (rowConfirmed > 0 && rowActive === 0) confirmedOrders += ordWeight;
        if (rowActive > 0) {
          activeOrders += ordWeight;
          const d = colMap.entdte ? String(r[colMap.entdte] ?? '').slice(0, 10) : '';
          if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!oldestPendingDate || d < oldestPendingDate)) {
            oldestPendingDate = d;
          }
        }

        pendingUnits += dec.pending;
        pickingUnits += dec.inPicking;
        packingUnits += dec.inPacking;
        stagedUnits += dec.staged;
        loadingUnits += dec.inLoading;
      }

      return {
        totalOrders: Math.round(totalOrders),
        confirmedOrders: Math.round(confirmedOrders),
        activeOrders: Math.round(activeOrders),
        inProcessStatusOrders: Math.round(inProcessStatusOrders),
        inProcessStatusUnits,
        totalReq,
        totalCancel,
        totalNet,
        confirmedUnits,
        activeTotal,
        pendingUnits,
        pickingUnits,
        packingUnits,
        stagedUnits,
        loadingUnits,
        oldestPendingDate,
      };
    };

    const globalScope = decomposeRows(scopedAllRows);
    const activeScope = decomposeRows(filteredRows);

    const stages = [
      { label: 'Pending / Sin iniciar', units: activeScope.pendingUnits },
      { label: 'In Picking', units: activeScope.pickingUnits },
      { label: 'In Packing', units: activeScope.packingUnits },
      { label: 'Staged', units: activeScope.stagedUnits },
      { label: 'In Loading', units: activeScope.loadingUnits },
    ];
    const bottleneck = stages.reduce((top, s) => (s.units > top.units ? s : top), stages[0]);

    return {
      globalScope,
      activeScope,
      bottleneck,
    };
  }, [scopedAllRows, filteredRows, colMap]);

  const trendSvg = useMemo(() => {
    const w = 360;
    const h = 148;
    const padX = 28;
    const padTop = 22;
    const padBottom = 26;
    if (last7DaysSeries.length === 0) {
      return {
        w,
        h,
        linePath: '',
        areaPath: '',
        points: [] as { x: number; y: number; date: string; value: number }[],
      };
    }
    const maxVal = Math.max(1, ...last7DaysSeries.map((p) => p.value));
    const minVal = 0;
    const span = Math.max(1, maxVal - minVal);
    const usableW = w - padX * 2;
    const usableH = h - padTop - padBottom;

    const points = last7DaysSeries.map((pt, idx) => {
      const x =
        last7DaysSeries.length === 1
          ? w / 2
          : padX + (idx / (last7DaysSeries.length - 1)) * usableW;
      const y = padTop + usableH - ((pt.value - minVal) / span) * usableH;
      return { ...pt, x, y };
    });

    const linePath = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      points.length > 1
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(h - padBottom).toFixed(1)} L ${points[0].x.toFixed(1)} ${(h - padBottom).toFixed(1)} Z`
        : '';

    return { w, h, linePath, areaPath, points };
  }, [last7DaysSeries]);

  const exportB2bCsv = () => {
    if (tableGroupMode === 'schbat') {
      const headers = [
        'Schbat',
        'Deptno',
        'Cliente',
        'Ord Qty',
        'Request Qty',
        'Pending',
        'In Picking',
        'In Packing',
        'Staged',
        'In Loading',
        'Loaded',
        '% Avance',
      ].join(',');
      const lines = waveSummaryRows.map((r) =>
        [
          r.schbat,
          r.deptno,
          r.cliente,
          r.totalOrders,
          r.reqQty,
          r.pending,
          r.inPicking,
          r.inPacking,
          r.staged,
          r.inLoading,
          r.loaded,
          formatPct(r.progressPct),
        ].join(',')
      );
      const blob = new Blob([[headers, ...lines].join('\n')], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ADIDAS_B2B_Wave_Schbat_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const headers = [
      'Entdte',
      'Ord Qty',
      'Request Qty',
      'Pending',
      'In Picking',
      'In Packing',
      'Staged',
      'In Loading',
      'Loaded',
      '% Avance',
    ].join(',');
    const lines = dailySummaryRows.map((r) =>
      [
        formatShortDate(r.date),
        r.totalOrders,
        r.reqQty,
        r.pending,
        r.inPicking,
        r.inPacking,
        r.staged,
        r.inLoading,
        r.loaded,
        formatPct(r.progressPct),
      ].join(',')
    );
    const blob = new Blob([[headers, ...lines].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ADIDAS_Operational_Status_B2B_${new Date().toISOString().slice(0, 10)}.csv`;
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
      <div className="bg-white border border-slate-200 text-slate-900 rounded-2xl p-10 text-center max-w-2xl mx-auto mt-8 shadow-xs">
        <h2 className="text-xl font-semibold text-slate-900">
          Operational Status (B2B) · ADIDAS sin datos cargados
        </h2>
        <p className="text-sm text-slate-500 mt-2">
          Sube tu archivo Excel B2B (.xlsx / .csv) con las hojas Data y Resumen para guardarlo en línea.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
          <button
            type="button"
            onClick={() => quickFileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#021836] hover:bg-[#042A5E] rounded-xl cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Cargar Excel B2B
          </button>
        </div>
      </div>
    );
  }

  const hasAnyFilter = Boolean(
    wdFilter ||
      schbatFilter ||
      ordtypFilter ||
      clienteFilter ||
      familyFilter ||
      stagedFilter ||
      dateFrom ||
      dateTo
  );

  const clearAllFilters = () => {
    setWdFilter('');
    setSchbatFilter('');
    setOrdtypFilter('');
    setClienteFilter('');
    setFamilyFilter('');
    setStagedFilter('');
    setDateFrom('');
    setDateTo('');
    if (colMap.status && activeSheet) {
      const hasInProcess = activeSheet.rows.some(
        (r) => normalizeKey(String(r[colMap.status] ?? '')) === 'inprocess'
      );
      if (hasInProcess) {
        setStatusFilter('In-Process');
        setTableIncludeCompleted(false);
      }
    }
  };

  const trendTotal7d = last7DaysSeries.reduce((s, p) => s + p.value, 0);

  return (
    <div className="space-y-2.5 text-slate-900">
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

      {/* Deep Navy B2B Executive Header on Clean White Dashboard */}
      <motion.section
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="bg-[#021229] text-white rounded-xl px-3 sm:px-4 py-2.5 shadow-sm border border-[#0B2D5C]"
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
                Operational Status (B2B) · ADIDAS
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
                    ? 'Plantilla de referencia B2B'
                    : 'En línea · Base de datos B2B'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono truncate max-w-[160px] sm:max-w-xs">
                  {dataset.fileName}
                </span>
                <span aria-hidden="true" className="hidden sm:inline">
                  ·
                </span>
                <span className="hidden sm:inline">{SOURCE_LABELS[dataset.source]}</span>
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
                  ? 'bg-white text-[#021229] border-white shadow-xs'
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

        <AnimatePresence initial={false}>
          {showHeaderActions && (
            <motion.div
              key="b2b-header-actions-drawer"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="mt-2.5 pt-2.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => quickFileInputRef.current?.click()}
                  disabled={isQuickUploading || isRefreshing}
                  className="kn-tab-hover inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap bg-white text-[#021229] hover:bg-sky-50 border-white shadow-2xs disabled:opacity-60 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isQuickUploading ? 'Guardando B2B en línea...' : 'Cargar Excel B2B'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (subView !== 'b2b') {
                      setSubView('b2b');
                      setShowSheetsPanel(false);
                    } else {
                      setShowSheetsPanel((v) => !v);
                    }
                  }}
                  className={`kn-tab-hover inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    showSheetsPanel || subView !== 'b2b'
                      ? 'bg-white text-[#021229] border-white'
                      : 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                  }`}
                >
                  <TableProperties className="w-3.5 h-3.5" />
                  <span>{subView !== 'b2b' ? 'Volver al Dashboard B2B' : 'Ver hojas Excel'}</span>
                </button>

                {subView === 'b2b' && (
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
                  aria-label="Auto-actualización B2B"
                  value={autoRefreshSec}
                  onChange={(e) => onChangeAutoRefresh(Number(e.target.value))}
                  className="text-xs font-medium text-white bg-white/10 border border-white/20 rounded-lg px-2.5 py-1.5 focus:outline-none hover:bg-white/15 cursor-pointer"
                >
                  <option value={0} className="text-slate-900">
                    Auto: Manual
                  </option>
                  <option value={15} className="text-slate-900">
                    Auto: 15s
                  </option>
                  <option value={30} className="text-slate-900">
                    Auto: 30s
                  </option>
                  <option value={60} className="text-slate-900">
                    Auto: 1 min
                  </option>
                  <option value={300} className="text-slate-900">
                    Auto: 5 min
                  </option>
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
                  onClick={exportB2bCsv}
                  className="kn-tab-hover inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#021229] bg-white hover:bg-sky-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {(showSheetsPanel || subView !== 'b2b') && (
            <motion.div
              key="b2b-sheets-panel"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="mt-2.5 pt-2.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1 bg-black/20 p-1 rounded-lg overflow-x-auto max-w-full">
                <button
                  type="button"
                  onClick={() => setSubView('b2b')}
                  className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                    subView === 'b2b'
                      ? 'bg-white text-[#021229] font-semibold'
                      : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                  }`}
                >
                  Operational Status (B2B)
                </button>
                {detectedSheets.dataSheet && (
                  <button
                    type="button"
                    onClick={() => setSubView('sheet1')}
                    className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                      subView === 'sheet1'
                        ? 'bg-white text-[#021229] font-semibold'
                        : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    Hoja 1 · Data ({detectedSheets.dataSheet.name})
                  </button>
                )}
                {detectedSheets.resumenSheet && (
                  <button
                    type="button"
                    onClick={() => setSubView('sheet2')}
                    className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                      subView === 'sheet2'
                        ? 'bg-white text-[#021229] font-semibold'
                        : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    Hoja 2 · Resumen Schbat ({detectedSheets.resumenSheet.name})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSubView('raw')}
                  className={`kn-tab-hover px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                    subView === 'raw'
                      ? 'bg-white text-[#021229] font-semibold'
                      : 'text-sky-100/80 hover:text-white hover:bg-white/10'
                  }`}
                >
                  Explorador completo
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSubView('b2b');
                  setShowSheetsPanel(false);
                }}
                className="text-xs text-sky-200 hover:text-white cursor-pointer"
              >
                Ocultar pestañas
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>

      <AnimatePresence mode="wait" initial={false}>
        {subView === 'raw' && (
          <motion.div
            key="b2b-subview-raw"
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
              onOpenConnector={() => quickFileInputRef.current?.click()}
            />
          </motion.div>
        )}

        {subView === 'sheet1' && detectedSheets.dataSheet && (
          <motion.div
            key="b2b-subview-sheet1"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <B2bSimpleSheetTable
              title={`Hoja 1 · Data B2B (${detectedSheets.dataSheet.name} · ${formatDotInt(detectedSheets.dataSheet.rowCount)} filas)`}
              sheet={detectedSheets.dataSheet}
            />
          </motion.div>
        )}

        {subView === 'sheet2' && detectedSheets.resumenSheet && (
          <motion.div
            key="b2b-subview-sheet2"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <B2bResumenSchbatTable sheet={detectedSheets.resumenSheet} />
          </motion.div>
        )}

        {subView === 'b2b' && (
          <motion.div
            key={`b2b-main-${dataset.id}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-2.5"
          >
            <AnimatePresence initial={false}>
              {showMapper && (
                <motion.div
                  key="b2b-column-mapper"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Mapeo de columnas B2B ({activeSheet.name})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowMapper(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Cerrar
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 text-xs">
                    {(
                      [
                        ['entdte', 'Entdte (Fecha)'],
                        ['deptno', 'Deptno (WD)'],
                        ['schbat', 'Schbat (Wave)'],
                        ['stgdte', 'Stgdte (Stage)'],
                        ['status', 'Short_Dsc_Shpsts'],
                        ['ordtyp', 'Ordtyp (Order Type)'],
                        ['ordQty', 'Ord Qty'],
                        ['requestQty', 'Request Qty'],
                        ['inProcess', 'In Process / Pending'],
                        ['inPicking', 'In Picking'],
                        ['inPacking', 'In Packing'],
                        ['instgqty', 'Instgqty (Stage)'],
                        ['inloadqty', 'Inloadqty (Loading)'],
                        ['clienteCol', 'Columna Cliente'],
                      ] as [keyof B2bColumnMap, string][]
                    ).map(([field, label]) => (
                      <div key={field}>
                        <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                          {label}
                        </label>
                        <select
                          value={colMap[field]}
                          onChange={(e) => {
                            const val = e.target.value;
                            setColMap((prev) => ({ ...prev, [field]: val }));
                            if (field === 'ordtyp' && val) {
                              try {
                                window.localStorage.setItem(CUSTOM_B2B_ORDTYP_STORAGE_KEY, val);
                              } catch {
                                // ignore
                              }
                            }
                          }}
                          className="w-full text-xs bg-slate-50 border border-slate-200 rounded px-2 py-1 text-slate-800"
                        >
                          <option value="">(Auto / Ninguna)</option>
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

            {/* Row 1: 4-Box KPI Strip on White Canvas */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 items-stretch">
              {/* Stgdte Filter Card */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: 0.02, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-2 bg-white border border-slate-300 hover:border-[#021836] rounded-lg px-3 py-2 flex flex-col justify-between kn-card-hover group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-[#021836] transition-colors truncate">
                    {colMap.stgdte || 'Stgdte'}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {stagedFilter && (
                      <button
                        type="button"
                        onClick={() => setStagedFilter('')}
                        className="text-[10px] font-semibold text-[#021836] hover:underline cursor-pointer"
                      >
                        Hoy
                      </button>
                    )}
                    <Calendar className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#021836] transition-colors" />
                  </div>
                </div>
                <select
                  aria-label="Filtrar por Stgdte"
                  value={stagedFilter}
                  onChange={(e) => setStagedFilter(e.target.value)}
                  className="w-full mt-2 text-xs font-medium border border-slate-200 bg-slate-50 hover:bg-white rounded-md px-2 py-1.5 text-slate-800 focus:outline-none focus:border-[#021836] transition-colors cursor-pointer"
                >
                  <option value="">
                    {colMap.stgdte ? `Hoy (${formatShortDate(todayStageStats.todayIso)})` : '(Todo)'}
                  </option>
                  {uniqueValues.stgdte.map((v) => (
                    <option key={v} value={v}>
                      {formatShortDate(v)}
                    </option>
                  ))}
                </select>
              </motion.div>

              {/* Hero KPI: Unids Confirmations */}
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
                  manualVal !== null ? manualVal : todayStageStats.totalPassedToStage;

                const commitManualOverride = async () => {
                  if (!onSaveConfirmationsOverride) return;
                  const cleaned = manualConfirmInput.replace(/[.\s,]/g, '');
                  const parsed = Number(cleaned);
                  if (!cleaned || !Number.isFinite(parsed) || parsed < 0) {
                    setManualConfirmError('Ingresa un número entero válido');
                    return;
                  }
                  setIsSavingManualConfirm(true);
                  setManualConfirmError('');
                  try {
                    await onSaveConfirmationsOverride(overrideDateKey, Math.round(parsed));
                    setIsEditingManualConfirm(false);
                  } catch (err) {
                    setManualConfirmError(err instanceof Error ? err.message : 'Error al guardar');
                  } finally {
                    setIsSavingManualConfirm(false);
                  }
                };

                const clearManualOverride = async () => {
                  if (!onSaveConfirmationsOverride) return;
                  setIsSavingManualConfirm(true);
                  setManualConfirmError('');
                  try {
                    await onSaveConfirmationsOverride(overrideDateKey, null);
                    setIsEditingManualConfirm(false);
                  } catch (err) {
                    setManualConfirmError(err instanceof Error ? err.message : 'Error al limpiar');
                  } finally {
                    setIsSavingManualConfirm(false);
                  }
                };

                return (
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.24, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
                    className="lg:col-span-4 bg-[#021836] text-white rounded-lg border border-[#0B3266] hover:border-sky-400/60 overflow-hidden flex flex-col justify-between kn-card-hover kn-navy-sheen"
                  >
                    <div className="px-3 py-1 bg-[#011026] border-b border-white/10 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold tracking-wide text-white truncate">
                        Unids Confirmations
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-medium text-sky-200/90 truncate">
                          {hasManualOverride ? (
                            <span className="text-amber-300 font-semibold">
                              Manual · {formatShortDate(overrideDateKey)}
                            </span>
                          ) : todayStageStats.isToday ? (
                            `Hoy (${formatShortDate(todayStageStats.targetDate)})`
                          ) : (
                            `Stage ${formatShortDate(todayStageStats.targetDate)}`
                          )}
                        </span>
                        {onSaveConfirmationsOverride && !isEditingManualConfirm && (
                          <button
                            type="button"
                            title="Ingresar o ajustar Unids Confirmations B2B manualmente"
                            onClick={() => {
                              setManualConfirmInput(String(Math.round(displayedConfirmations)));
                              setManualConfirmError('');
                              setIsEditingManualConfirm(true);
                            }}
                            className="p-0.5 rounded hover:bg-white/15 text-sky-200 hover:text-white transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex-1 flex flex-col items-center justify-center py-2 px-3 min-h-[58px]">
                      {isEditingManualConfirm ? (
                        <div className="w-full max-w-[270px] space-y-1">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              step={1}
                              value={manualConfirmInput}
                              onChange={(e) => setManualConfirmInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitManualOverride();
                                if (e.key === 'Escape') setIsEditingManualConfirm(false);
                              }}
                              aria-label="Unidades Confirmations B2B manuales"
                              className="w-full px-2 py-1 text-sm font-mono font-bold text-slate-900 bg-white rounded border border-sky-300 focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={isSavingManualConfirm}
                              onClick={() => void commitManualOverride()}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-500 hover:bg-emerald-400 text-white rounded cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" />
                              Guardar
                            </button>
                            {hasManualOverride && (
                              <button
                                type="button"
                                disabled={isSavingManualConfirm}
                                onClick={() => void clearManualOverride()}
                                title="Volver al cálculo automático del Excel"
                                className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[11px] font-medium bg-white/15 hover:bg-white/25 text-sky-100 rounded cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Auto
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setIsEditingManualConfirm(false)}
                              aria-label="Cancelar"
                              className="p-1 text-sky-200 hover:text-white cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {manualConfirmError && (
                            <p className="text-[10px] text-rose-300 text-center">
                              {manualConfirmError}
                            </p>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="flex items-baseline gap-2.5">
                            <span className="font-display text-3xl font-bold font-mono tabular-nums tracking-tight text-white">
                              {formatDotInt(displayedConfirmations)}
                            </span>
                            {todayStageStats.deltaPct !== null && !hasManualOverride && (
                              <span
                                className={`inline-flex items-center gap-0.5 text-[11px] font-mono font-semibold ${
                                  todayStageStats.deltaPct >= 0
                                    ? 'text-emerald-300'
                                    : 'text-amber-300'
                                }`}
                              >
                                {todayStageStats.deltaPct >= 0 ? (
                                  <ArrowUpRight className="w-3 h-3" />
                                ) : (
                                  <ArrowDownRight className="w-3 h-3" />
                                )}
                                {Math.abs(todayStageStats.deltaPct).toFixed(1)}%
                              </span>
                            )}
                          </div>
                          {hasManualOverride && (
                            <span className="mt-0.5 text-[10px] font-mono text-sky-200/80">
                              Excel ({colMap.stgdte || 'Stgdte'}):{' '}
                              {formatDotInt(todayStageStats.totalPassedToStage)}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </motion.div>
                );
              })()}

              {/* WD Open */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-3 bg-[#021836] text-white rounded-lg border border-[#0B3266] hover:border-sky-400/60 overflow-hidden flex flex-col justify-between kn-card-hover kn-navy-sheen"
              >
                <div className="px-3 py-1 bg-[#011026] border-b border-white/10 text-center">
                  <span className="text-xs font-bold tracking-wide text-white">WD Open</span>
                </div>
                <div className="flex-1 flex flex-col items-center justify-center py-2 px-3 min-h-[58px]">
                  <span className="font-display text-3xl font-bold font-mono tabular-nums tracking-tight text-white">
                    {formatDotInt(wdOpenStats.totalCount)}
                  </span>
                  <div className="text-[11px] text-sky-100 flex items-center gap-2 mt-0.5 font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                      <CheckCircle2 className="w-3 h-3" /> Al 100%: {wdOpenStats.completedCount}
                    </span>
                    <span className="text-sky-300/60">·</span>
                    <span className="inline-flex items-center gap-1 text-sky-200">
                      <Layers className="w-3 h-3" /> En curso: {wdOpenStats.openCount}
                    </span>
                  </div>
                </div>
              </motion.div>

              {/* In-Process / Cancelled MTD */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
                onClick={() =>
                  setStatusFilter(statusFilter === 'In-Process' ? NOT_LOAD_COMPLETE_FILTER : 'In-Process')
                }
                title="Clic para filtrar órdenes en In-Process"
                className="lg:col-span-3 bg-[#021836] text-white rounded-lg border border-[#0B3266] hover:border-sky-400/60 overflow-hidden flex flex-col justify-between kn-card-hover kn-navy-sheen cursor-pointer"
              >
                <div className="px-3 py-1 bg-[#011026] border-b border-white/10 text-center">
                  <span className="text-xs font-bold tracking-wide text-white">
                    {dailyTotals.cancel > 0
                      ? 'Unids Cancelled (MTD)'
                      : 'En Curso · In-Process B2B'}
                  </span>
                </div>
                <div className="flex-1 flex flex-col items-center justify-center py-2 px-3 min-h-[58px]">
                  <span className="font-display text-3xl font-bold font-mono tabular-nums tracking-tight text-white">
                    {formatDotInt(
                      dailyTotals.cancel > 0
                        ? dailyTotals.cancel
                        : inCourseAnalysis.globalScope.inProcessStatusUnits
                    )}
                  </span>
                  <div className="text-[11px] text-sky-200 font-mono tabular-nums mt-0.5 flex items-center gap-1.5">
                    {dailyTotals.cancel > 0 ? (
                      <>
                        <XCircle className="w-3 h-3 text-rose-300" />
                        <span>
                          In-Process: {formatDotInt(inCourseAnalysis.globalScope.inProcessStatusUnits)} u.
                        </span>
                      </>
                    ) : (
                      <span>
                        {formatDotInt(inCourseAnalysis.globalScope.inProcessStatusOrders)} órd. In-Process ·{' '}
                        {formatDotInt(inCourseAnalysis.globalScope.activeTotal)} u. activas
                      </span>
                    )}
                  </div>
                </div>
              </motion.div>
            </div>

            {/* Row 2: 4 Analytical Charts on Crisp White Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-2 items-stretch">
              {/* Split by WD (Deptno / Schbat) */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.26, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-3 bg-white border border-slate-300 hover:border-[#021836]/70 rounded-lg flex flex-col overflow-hidden kn-card-hover"
              >
                <div className="px-3 py-1.5 bg-[#021836] text-white flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold tracking-wide">
                    {wdMode === 'deptno' ? 'Split by WD (Deptno)' : 'Split by Schbat'}
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center bg-black/25 p-0.5 rounded text-[10px]">
                      <button
                        type="button"
                        onClick={() => {
                          setWdMode('deptno');
                          setWdFilter('');
                        }}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          wdMode === 'deptno'
                            ? 'bg-white text-[#021836] font-semibold'
                            : 'text-sky-100/80 hover:text-white'
                        }`}
                      >
                        WD
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWdMode('schbat');
                          setWdFilter('');
                        }}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          wdMode === 'schbat'
                            ? 'bg-white text-[#021836] font-semibold'
                            : 'text-sky-100/80 hover:text-white'
                        }`}
                      >
                        Schbat
                      </button>
                    </div>
                    {wdFilter && (
                      <button
                        type="button"
                        onClick={() => setWdFilter('')}
                        className="text-[10px] text-sky-200 hover:text-white underline cursor-pointer"
                      >
                        Todo
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 flex flex-col justify-between text-xs">
                  <div className="px-2.5 py-1 border-b border-slate-200 text-[11px] font-semibold text-slate-600 bg-slate-50 flex items-center justify-between">
                    <span>{wdMode === 'deptno' ? 'Deptno' : 'Schbat'}</span>
                    <span>Request Qty</span>
                  </div>
                  <div className="divide-y divide-slate-100 flex-1 max-h-44 overflow-y-auto">
                    {splitByWd.length === 0 ? (
                      <div className="px-3 py-6 text-center text-slate-400">Sin datos</div>
                    ) : (
                      splitByWd.map((item) => {
                        const isActive = wdFilter === item.wd;
                        const isHovered = hoveredWd === item.wd;
                        const barWidthPct = Math.max(6, Math.round((item.value / splitByWdMax) * 100));
                        const wdMeta = wdOpenStats.byWdMap.get(item.wd);
                        return (
                          <button
                            key={item.wd}
                            type="button"
                            onMouseEnter={() => setHoveredWd(item.wd)}
                            onMouseLeave={() => setHoveredWd(null)}
                            onClick={() => setWdFilter(isActive ? '' : item.wd)}
                            className={`w-full relative flex items-center justify-between px-2.5 py-2 text-left transition-all duration-150 overflow-hidden cursor-pointer ${
                              isActive
                                ? 'bg-blue-50 text-[#021836] font-bold shadow-[inset_3px_0_0_#021836]'
                                : isHovered
                                  ? 'bg-sky-50/80 text-[#021836] shadow-[inset_3px_0_0_#3B82F6]'
                                  : 'text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                                isActive
                                  ? 'bg-sky-300/35'
                                  : isHovered
                                    ? 'bg-sky-200/45'
                                    : 'bg-slate-100/75'
                              }`}
                              style={{ width: `${barWidthPct}%` }}
                            />
                            <span className="relative z-10 font-medium flex items-center gap-1.5 truncate pr-2">
                              <span className="truncate">{item.wd}</span>
                              {wdMeta?.isComplete && (
                                <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                                  100%
                                </span>
                              )}
                            </span>
                            <span className="relative z-10 font-mono tabular-nums font-semibold shrink-0">
                              {formatDotInt(item.value)}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  {wdOpenStats.completedWds.length > 0 && (
                    <div className="px-2.5 py-1.5 bg-emerald-50/80 border-t border-emerald-200 text-[10px] text-emerald-900">
                      <div className="font-semibold mb-1">
                        WD Open al 100% ({wdOpenStats.completedWds.length}):
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {wdOpenStats.completedWds.map((wd) => (
                          <button
                            key={wd}
                            type="button"
                            onClick={() => setWdFilter(wdFilter === wd ? '' : wd)}
                            className={`px-1.5 py-0.5 rounded font-mono font-semibold border transition-colors cursor-pointer ${
                              wdFilter === wd
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-emerald-100 text-emerald-900 border-emerald-200 hover:bg-emerald-200'
                            }`}
                          >
                            {wd}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="px-2.5 py-1.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between font-bold text-slate-900">
                    <span>Total general</span>
                    <span className="font-mono tabular-nums">{formatDotInt(splitByWdTotal)}</span>
                  </div>
                </div>
              </motion.div>

              {/* Confirmations Last 7 Days (Stgdte vs Shipped) */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.26, delay: 0.19, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-3 bg-white border border-slate-300 hover:border-[#021836]/70 rounded-lg flex flex-col overflow-hidden kn-card-hover"
              >
                <div className="px-3 py-1.5 bg-[#021836] text-white flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <TrendingUp className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                    <h2 className="text-xs font-bold tracking-wide truncate">
                      {trendMode === 'stage' && colMap.stgdte
                        ? 'Confirmations (Stgdte)'
                        : 'Despachado 7 días'}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {colMap.stgdte && (
                      <div className="flex items-center bg-black/25 p-0.5 rounded text-[10px]">
                        <button
                          type="button"
                          onClick={() => setTrendMode('stage')}
                          className={`px-1.5 py-0.5 rounded cursor-pointer ${
                            trendMode === 'stage'
                              ? 'bg-white text-[#021836] font-semibold'
                              : 'text-sky-100/80 hover:text-white'
                          }`}
                        >
                          Stage/día
                        </button>
                        <button
                          type="button"
                          onClick={() => setTrendMode('shipped')}
                          className={`px-1.5 py-0.5 rounded cursor-pointer ${
                            trendMode === 'shipped'
                              ? 'bg-white text-[#021836] font-semibold'
                              : 'text-sky-100/80 hover:text-white'
                          }`}
                        >
                          Shipped
                        </button>
                      </div>
                    )}
                    <span className="text-[10px] font-mono tabular-nums text-sky-200 hidden sm:inline">
                      {formatDotInt(trendTotal7d)}
                    </span>
                  </div>
                </div>

                <div className="flex-1 p-2 flex flex-col justify-center relative bg-white">
                  {trendSvg.points.length === 0 ? (
                    <div className="h-36 flex items-center justify-center text-xs text-slate-400">
                      Sin serie temporal
                    </div>
                  ) : (
                    <svg
                      viewBox={`0 0 ${trendSvg.w} ${trendSvg.h}`}
                      className="w-full h-40 overflow-visible"
                    >
                      <defs>
                        <linearGradient id="b2bLightTrendFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.22" />
                          <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.01" />
                        </linearGradient>
                      </defs>

                      {[0.25, 0.5, 0.75].map((ratio) => {
                        const gy = 22 + (trendSvg.h - 48) * ratio;
                        return (
                          <line
                            key={ratio}
                            x1={20}
                            y1={gy}
                            x2={trendSvg.w - 20}
                            y2={gy}
                            stroke="#e2e8f0"
                            strokeDasharray="3 3"
                            strokeWidth="1"
                          />
                        );
                      })}

                      {trendSvg.areaPath && (
                        <path d={trendSvg.areaPath} fill="url(#b2bLightTrendFill)" />
                      )}
                      {trendSvg.linePath && (
                        <path
                          d={trendSvg.linePath}
                          fill="none"
                          stroke="#021836"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      {trendSvg.points.map((pt, idx) => {
                        const isHovered = hoveredPointIdx === idx;
                        const isSelectedDate =
                          trendMode === 'stage' && Boolean(colMap.stgdte) && stagedFilter === pt.date;
                        return (
                          <g
                            key={pt.date}
                            onMouseEnter={() => setHoveredPointIdx(idx)}
                            onMouseLeave={() => setHoveredPointIdx(null)}
                            onClick={() => {
                              if (trendMode === 'stage' && colMap.stgdte) {
                                setStagedFilter(stagedFilter === pt.date ? '' : pt.date);
                              }
                            }}
                            className="cursor-pointer"
                          >
                            <circle cx={pt.x} cy={pt.y} r="13" fill="transparent" />
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={isHovered || isSelectedDate ? 5.2 : 3.6}
                              fill={isHovered || isSelectedDate ? '#2563EB' : '#021836'}
                              stroke="#ffffff"
                              strokeWidth="1.6"
                            />
                            <text
                              x={pt.x}
                              y={pt.y - 8}
                              textAnchor="middle"
                              fontSize="10"
                              fontWeight="700"
                              fill={isHovered || isSelectedDate ? '#1D4ED8' : '#06213E'}
                              className="font-mono tabular-nums select-none"
                            >
                              {formatDotInt(pt.value)}
                            </text>
                            <text
                              x={pt.x}
                              y={trendSvg.h - 7}
                              textAnchor="middle"
                              fontSize="9.5"
                              fontWeight={isSelectedDate ? '700' : '500'}
                              fill={isSelectedDate ? '#021836' : '#64748B'}
                              className="select-none"
                            >
                              {formatChartDay(pt.date)}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  )}

                  {hoveredPointIdx !== null && trendSvg.points[hoveredPointIdx] && (
                    <div className="absolute top-1.5 right-2.5 bg-[#021836] text-white text-[11px] font-mono tabular-nums px-2.5 py-1 rounded-md shadow-lg border border-sky-400/40 pointer-events-none">
                      <span>{formatShortDate(trendSvg.points[hoveredPointIdx].date)}</span>
                      <span className="mx-1.5 text-sky-300">·</span>
                      <span className="font-bold">
                        {formatDotInt(trendSvg.points[hoveredPointIdx].value)}
                      </span>
                    </div>
                  )}
                </div>
              </motion.div>

              {/* Split by Ordtyp / Cliente / Canal / Schbat */}
              <B2bPieBreakdownCard
                title={
                  pie1Mode === 'ordtyp'
                    ? 'Split by Order Type (Ordtyp)'
                    : pie1Mode === 'cliente'
                      ? 'Split by Cliente / Canal'
                      : 'Split by Schbat'
                }
                slices={pie1Slices}
                activeLabel={
                  pie1Mode === 'ordtyp'
                    ? ordtypFilter
                    : pie1Mode === 'cliente'
                      ? clienteFilter
                      : schbatFilter
                }
                animDelay={0.22}
                modeOptions={[
                  { value: 'ordtyp', label: 'Ordtyp' },
                  { value: 'cliente', label: 'Cliente' },
                  { value: 'schbat', label: 'Schbat' },
                ]}
                activeMode={pie1Mode}
                onChangeMode={(m) => setPie1Mode(m as 'ordtyp' | 'cliente' | 'schbat')}
                emptyContent={
                  pie1Mode === 'ordtyp' && !colMap.ordtyp ? (
                    <div className="w-full py-3 px-2 flex flex-col items-center justify-center text-center gap-2">
                      <p className="text-[11px] font-medium text-slate-600 leading-snug">
                        Este Excel B2B aún no incluye la columna{' '}
                        <span className="font-bold text-[#021836]">Ordtyp</span>.
                      </p>
                      <select
                        aria-label="Seleccionar columna Ordtyp B2B"
                        value=""
                        onChange={(e) => {
                          const chosen = e.target.value;
                          if (!chosen) return;
                          setColMap((prev) => ({ ...prev, ordtyp: chosen }));
                          try {
                            window.localStorage.setItem(CUSTOM_B2B_ORDTYP_STORAGE_KEY, chosen);
                          } catch {
                            // ignore
                          }
                        }}
                        className="w-full max-w-[205px] text-[11px] bg-slate-50 border border-slate-300 rounded px-2 py-1 text-slate-800 focus:outline-none focus:border-[#021836]"
                      >
                        <option value="">Elegir columna para Ordtyp...</option>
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
                  if (pie1Mode === 'ordtyp') {
                    setOrdtypFilter(ordtypFilter === label ? '' : label);
                  } else if (pie1Mode === 'cliente') {
                    setClienteFilter(clienteFilter === label ? '' : label);
                  } else {
                    setSchbatFilter(schbatFilter === label ? '' : label);
                  }
                }}
              />

              {/* Split by Familia (from Schbat) */}
              <B2bPieBreakdownCard
                title={pie2Mode === 'familia' ? 'Split by Familia' : 'Split by WD (Deptno)'}
                slices={pie2Slices}
                activeLabel={pie2Mode === 'familia' ? familyFilter : wdFilter}
                animDelay={0.26}
                modeOptions={[
                  { value: 'familia', label: 'Familia' },
                  { value: 'deptno', label: 'WD' },
                ]}
                activeMode={pie2Mode}
                onChangeMode={(m) => setPie2Mode(m as 'familia' | 'deptno')}
                onToggleLabel={(label) => {
                  if (pie2Mode === 'familia') {
                    setFamilyFilter(familyFilter === label ? '' : label);
                  } else {
                    setWdFilter(wdFilter === label ? '' : label);
                  }
                }}
              />
            </div>

            {/* Row 3: Interactive Slicers on White Cards */}
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${
                colMap.ordtyp ? 'lg:grid-cols-6' : 'lg:grid-cols-5'
              }`}
            >
              <div className="bg-white border border-slate-300 hover:border-[#021836] rounded-lg px-2.5 py-1.5 transition-colors">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-800 mb-1">
                  <span>Entdte (Fecha ingreso)</span>
                  {(dateFrom || dateTo) ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom('');
                        setDateTo('');
                      }}
                      className="text-[10px] font-medium text-[#021836] hover:underline cursor-pointer"
                    >
                      Limpiar
                    </button>
                  ) : (
                    <Filter className="w-3 h-3 text-slate-400" />
                  )}
                </div>
                <div className="flex items-center gap-1 text-[11px] font-mono tabular-nums">
                  <input
                    type="date"
                    aria-label="Entdte desde"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="w-full bg-slate-50 hover:bg-white border border-slate-200 rounded px-1 py-0.5 text-[11px] text-slate-800 focus:outline-none focus:border-[#021836]"
                  />
                  <span className="text-slate-400">–</span>
                  <input
                    type="date"
                    aria-label="Entdte hasta"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="w-full bg-slate-50 hover:bg-white border border-slate-200 rounded px-1 py-0.5 text-[11px] text-slate-800 focus:outline-none focus:border-[#021836]"
                  />
                </div>
              </div>

              {[
                {
                  label: 'Short_Dsc_Shpsts',
                  value: statusFilter,
                  onChange: setStatusFilter,
                  options: uniqueValues.status,
                },
                ...(colMap.ordtyp
                  ? [
                      {
                        label: colMap.ordtyp,
                        value: ordtypFilter,
                        onChange: setOrdtypFilter,
                        options: uniqueValues.ordtyps.map((v) => ({ value: v, label: v })),
                      },
                    ]
                  : []),
                {
                  label: 'Cliente / Canal',
                  value: clienteFilter,
                  onChange: setClienteFilter,
                  options: uniqueValues.clientes.map((v) => ({ value: v, label: v })),
                },
                {
                  label: 'Familia',
                  value: familyFilter,
                  onChange: setFamilyFilter,
                  options: uniqueValues.familias.map((v) => ({ value: v, label: v })),
                },
                {
                  label: 'Schbat (Wave)',
                  value: schbatFilter,
                  onChange: setSchbatFilter,
                  options: uniqueValues.schbats.map((v) => ({ value: v, label: v })),
                },
              ].map((ctrl) => (
                <div
                  key={ctrl.label}
                  className={`bg-white border rounded-lg px-2.5 py-1.5 transition-colors ${
                    ctrl.value
                      ? 'border-[#021836] ring-1 ring-[#021836]/15'
                      : 'border-slate-300 hover:border-[#021836]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-[11px] font-bold text-slate-800 truncate">
                      {ctrl.label}
                    </label>
                    {ctrl.value && (
                      <button
                        type="button"
                        onClick={() => ctrl.onChange('')}
                        className="text-[10px] text-[#021836] hover:underline cursor-pointer"
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                  <select
                    aria-label={ctrl.label}
                    value={ctrl.value}
                    onChange={(e) => ctrl.onChange(e.target.value)}
                    className="w-full mt-1 text-xs border border-slate-200 bg-slate-50 hover:bg-white rounded px-2 py-0.5 text-slate-800 focus:outline-none focus:border-[#021836] cursor-pointer"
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
            </div>

            {/* Row 3.5: Status Strip in UNITS (Matching B2C, includes In-Process) */}
            {statusBreakdown.length > 0 && (
              <div className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {statusBreakdown.map((chip) => {
                    const active = statusFilter === chip.value;
                    return (
                      <button
                        key={chip.value || 'all'}
                        type="button"
                        onClick={() => setStatusFilter(chip.value)}
                        className={`kn-tab-hover inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#021836] text-white font-semibold shadow-2xs'
                            : 'bg-slate-100 text-slate-700 hover:bg-sky-50 hover:text-[#021836]'
                        }`}
                      >
                        <span>{chip.label}</span>
                        <span
                          className={`font-mono tabular-nums ${
                            active ? 'text-sky-200' : 'text-slate-500'
                          }`}
                        >
                          {formatDotInt(chip.units)}
                        </span>
                      </button>
                    );
                  })}
                  {hasAnyFilter && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="text-[11px] text-[#021836] hover:underline ml-1 cursor-pointer font-medium"
                    >
                      Restablecer filtros
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {formatDotInt(filteredRows.length)} registros visibles
                </span>
              </div>
            )}

            {/* Row 4: Daily B2B Table (Entdte) OR Wave Detail (Schbat) */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.26, ease: [0.16, 1, 0.3, 1] }}
              className="bg-white border border-slate-300 rounded-lg overflow-hidden shadow-2xs"
            >
              <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#021836]">
                    {tableGroupMode === 'schbat'
                      ? `Detalle por Wave / Schbat (${waveSummaryRows.length} waves)`
                      : `Detalle diario B2B por Entdte (${dailySummaryRows.length} días)`}
                  </span>
                  <span className="text-slate-500 hidden sm:inline">
                    ·{' '}
                    {isShowingFullTable
                      ? 'Incluye todas las órdenes (en curso + Load Complete)'
                      : 'Mostrando únicamente órdenes filtradas'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setTableGroupMode((prev) => (prev === 'entdte' ? 'schbat' : 'entdte'))
                    }
                    className={`kn-tab-hover inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                      tableGroupMode === 'schbat'
                        ? 'bg-[#021836] text-white border-[#021836] shadow-2xs'
                        : 'bg-white text-[#021836] border-[#021836]/40 hover:bg-sky-50'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>
                      {tableGroupMode === 'schbat'
                        ? 'Ver por Entdte (Días)'
                        : 'Ver detalle por Wave (Schbat)'}
                    </span>
                  </button>

                  <div className="inline-flex items-center bg-slate-200/70 p-0.5 rounded-md">
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter('In-Process');
                        setTableIncludeCompleted(false);
                      }}
                      className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                        normalizeKey(statusFilter) === 'inprocess'
                          ? 'bg-[#021836] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Solo In-Process
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter(NOT_LOAD_COMPLETE_FILTER);
                        setTableIncludeCompleted(false);
                      }}
                      className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                        !tableIncludeCompleted && statusFilter === NOT_LOAD_COMPLETE_FILTER
                          ? 'bg-[#021836] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      En curso (≠ Load)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (normalizeKey(statusFilter) === 'inprocess') {
                          setStatusFilter(NOT_LOAD_COMPLETE_FILTER);
                        }
                        setTableIncludeCompleted(true);
                      }}
                      className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                        tableIncludeCompleted && normalizeKey(statusFilter) !== 'inprocess'
                          ? 'bg-[#021836] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Incluir Load Complete
                    </button>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                {tableGroupMode === 'entdte' ? (
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#021836] text-white">
                        <th className="px-3 py-2 text-left font-bold whitespace-nowrap">Entdte</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Ord Qty</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Request Qty</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Pending</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">In Picking</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">In Packing</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Staged</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">In Loading</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Loaded</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap min-w-[130px]">
                          % Avance
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dailySummaryRows.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                            No hay órdenes B2B con los filtros seleccionados.
                          </td>
                        </tr>
                      ) : (
                        dailySummaryRows.map((row, idx) => {
                          const isHovered = hoveredRowKey === row.date;
                          const isDateSelected = dateFrom === row.date && dateTo === row.date;
                          return (
                            <tr
                              key={row.date}
                              onMouseEnter={() => setHoveredRowKey(row.date)}
                              onMouseLeave={() => setHoveredRowKey(null)}
                              onClick={() => {
                                if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return;
                                if (isDateSelected) {
                                  setDateFrom('');
                                  setDateTo('');
                                } else {
                                  setDateFrom(row.date);
                                  setDateTo(row.date);
                                }
                              }}
                              className={`cursor-pointer transition-all duration-150 ${
                                isDateSelected
                                  ? 'bg-sky-50 shadow-[inset_3px_0_0_#021836]'
                                  : isHovered
                                    ? 'bg-sky-50/75 shadow-[inset_3px_0_0_#2563EB]'
                                    : idx % 2 === 1
                                      ? 'bg-slate-50/80'
                                      : 'bg-white'
                              }`}
                            >
                              <td className="px-3 py-2 font-semibold text-slate-900 whitespace-nowrap font-mono tabular-nums">
                                {formatShortDate(row.date)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 font-medium">
                                {formatDotInt(row.totalOrders)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 font-semibold">
                                {formatDotInt(row.reqQty)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.pending > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.pending)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.inPicking > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.inPicking)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.inPacking > 0 ? 'text-slate-800 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.inPacking)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.staged > 0 ? 'text-[#021836] font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.staged)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.inLoading > 0 ? 'text-indigo-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.inLoading)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.loaded > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.loaded)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-2">
                                  <div className="w-12 h-1.5 bg-slate-200/80 rounded-full overflow-hidden hidden sm:block">
                                    <div
                                      className={`h-full rounded-full ${lightProgressBarColor(row.progressPct)}`}
                                      style={{ width: `${Math.min(100, row.progressPct)}%` }}
                                    />
                                  </div>
                                  <span className={`font-semibold ${lightProgressTextColor(row.progressPct)}`}>
                                    {formatPct(row.progressPct)}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100/90 border-t border-slate-300 font-bold text-slate-900">
                        <td className="px-3 py-2">Total general</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatDotInt(dailyTotals.totalOrders)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatDotInt(dailyTotals.reqQty)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                          {formatDotInt(dailyTotals.pending)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                          {formatDotInt(dailyTotals.inPicking)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                          {formatDotInt(dailyTotals.inPacking)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[#021836]">
                          {formatDotInt(dailyTotals.staged)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-indigo-700">
                          {formatDotInt(dailyTotals.inLoading)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                          {formatDotInt(dailyTotals.loaded)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          <span className={lightProgressTextColor(dailyTotals.progressPct)}>
                            {formatPct(dailyTotals.progressPct)}
                          </span>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                ) : (
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#021836] text-white">
                        <th className="px-3 py-2 text-left font-bold whitespace-nowrap">
                          Wave (Schbat)
                        </th>
                        <th className="px-3 py-2 text-left font-bold whitespace-nowrap">WD</th>
                        <th className="px-3 py-2 text-left font-bold whitespace-nowrap">Cliente</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Ord Qty</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Request Qty</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Pending</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">In Picking</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">In Packing</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Staged</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">In Loading</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap">Loaded</th>
                        <th className="px-3 py-2 text-right font-bold whitespace-nowrap min-w-[130px]">
                          % Avance
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {waveSummaryRows.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="px-4 py-8 text-center text-slate-500">
                            No hay Waves (Schbat) con los filtros seleccionados.
                          </td>
                        </tr>
                      ) : (
                        waveSummaryRows.map((row, idx) => {
                          const isHovered = hoveredRowKey === row.schbat;
                          const isWaveSelected = schbatFilter === row.schbat;
                          return (
                            <tr
                              key={row.schbat}
                              onMouseEnter={() => setHoveredRowKey(row.schbat)}
                              onMouseLeave={() => setHoveredRowKey(null)}
                              onClick={() =>
                                setSchbatFilter(isWaveSelected ? '' : row.schbat)
                              }
                              title="Clic para filtrar el dashboard por esta Wave (Schbat)"
                              className={`cursor-pointer transition-all duration-150 ${
                                isWaveSelected
                                  ? 'bg-sky-50 shadow-[inset_3px_0_0_#021836]'
                                  : isHovered
                                    ? 'bg-sky-50/75 shadow-[inset_3px_0_0_#2563EB]'
                                    : idx % 2 === 1
                                      ? 'bg-slate-50/80'
                                      : 'bg-white'
                              }`}
                            >
                              <td className="px-3 py-2 font-semibold text-[#021836] whitespace-nowrap font-mono">
                                {row.schbat}
                              </td>
                              <td className="px-3 py-2 text-slate-700 whitespace-nowrap font-mono">
                                {row.deptno}
                              </td>
                              <td className="px-3 py-2 text-slate-700 whitespace-nowrap font-medium">
                                {row.cliente}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 font-medium">
                                {formatDotInt(row.totalOrders)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 font-semibold">
                                {formatDotInt(row.reqQty)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.pending > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.pending)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.inPicking > 0 ? 'text-amber-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.inPicking)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.inPacking > 0 ? 'text-slate-800 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.inPacking)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.staged > 0 ? 'text-[#021836] font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.staged)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.inLoading > 0 ? 'text-indigo-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.inLoading)}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums ${
                                  row.loaded > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'
                                }`}
                              >
                                {formatDotInt(row.loaded)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-2">
                                  <div className="w-12 h-1.5 bg-slate-200/80 rounded-full overflow-hidden hidden sm:block">
                                    <div
                                      className={`h-full rounded-full ${lightProgressBarColor(row.progressPct)}`}
                                      style={{ width: `${Math.min(100, row.progressPct)}%` }}
                                    />
                                  </div>
                                  <span className={`font-semibold ${lightProgressTextColor(row.progressPct)}`}>
                                    {formatPct(row.progressPct)}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100/90 border-t border-slate-300 font-bold text-slate-900">
                        <td className="px-3 py-2" colSpan={3}>
                          Total general ({waveSummaryRows.length} waves)
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatDotInt(dailyTotals.totalOrders)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatDotInt(dailyTotals.reqQty)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                          {formatDotInt(dailyTotals.pending)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                          {formatDotInt(dailyTotals.inPicking)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                          {formatDotInt(dailyTotals.inPacking)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[#021836]">
                          {formatDotInt(dailyTotals.staged)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-indigo-700">
                          {formatDotInt(dailyTotals.inLoading)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                          {formatDotInt(dailyTotals.loaded)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          <span className={lightProgressTextColor(dailyTotals.progressPct)}>
                            {formatPct(dailyTotals.progressPct)}
                          </span>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                )}
              </div>
            </motion.div>

            {/* Row 5: Real-Time Operational Reconciliation & In-Process Analysis (Matching B2C) */}
            {scopedAllRows.length > 0 && (() => {
              const g = inCourseAnalysis.globalScope;
              const a = inCourseAnalysis.activeScope;
              const confirmedPct = g.totalNet > 0 ? (g.confirmedUnits / g.totalNet) * 100 : 0;
              const activePct = g.totalNet > 0 ? (g.activeTotal / g.totalNet) * 100 : 0;
              const stageDenom = Math.max(1, a.activeTotal);

              return (
                <div className="bg-white border border-slate-300 rounded-lg overflow-hidden shadow-2xs">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 font-bold text-[#021836]">
                      <span>Análisis Operativo Integral B2B · Confirmado & En Curso Actual</span>
                      <span className="text-slate-400 font-normal">·</span>
                      <span className="font-medium text-slate-600">
                        {statusFilter === NOT_LOAD_COMPLETE_FILTER
                          ? 'En curso (≠ Load Complete)'
                          : statusFilter === EMPTY_STATUS_FILTER
                            ? 'Sin estado'
                            : statusFilter || 'Todas las órdenes'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        <strong className="text-slate-800">Foco actual:</strong>{' '}
                        {inCourseAnalysis.bottleneck.label} (
                        {formatDotInt(inCourseAnalysis.bottleneck.units)} u.)
                      </span>
                      {g.oldestPendingDate && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span>
                            Desde Entdte{' '}
                            <strong className="font-mono">{formatShortDate(g.oldestPendingDate)}</strong>
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Reconciliation Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/40 text-xs">
                    <div className="px-3 py-2">
                      <div className="text-[11px] text-slate-500 font-medium">
                        Total Neto Alcance (Req - Cancel)
                      </div>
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
                        <span className="font-mono tabular-nums">{formatPct(confirmedPct)}</span>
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
                      <div className="flex items-center justify-between text-[11px] text-[#021836] font-semibold">
                        <span>En Curso Actual (Bodega)</span>
                        <span className="font-mono tabular-nums">{formatPct(activePct)}</span>
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-2">
                        <span className="text-base font-bold font-mono tabular-nums text-[#021836]">
                          {formatDotInt(g.activeTotal)} unids
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {formatDotInt(g.activeOrders)} órd. activas
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setStatusFilter(
                          statusFilter === 'In-Process' ? NOT_LOAD_COMPLETE_FILTER : 'In-Process'
                        )
                      }
                      className={`px-3 py-2 text-left transition-colors cursor-pointer ${
                        statusFilter === 'In-Process' ? 'bg-amber-50' : 'hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-amber-800 font-semibold">
                        <span>Status In-Process (Clic filtrar)</span>
                        <span className="font-mono tabular-nums">
                          {g.totalNet > 0
                            ? formatPct((g.inProcessStatusUnits / g.totalNet) * 100)
                            : '0,00%'}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-2">
                        <span className="text-base font-bold font-mono tabular-nums text-amber-700">
                          {formatDotInt(g.inProcessStatusUnits)} unids
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {formatDotInt(g.inProcessStatusOrders)} órd. In-Process
                        </span>
                      </div>
                    </button>
                  </div>

                  {/* 5 Pipeline Stages */}
                  <div className="p-2.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
                    {[
                      {
                        title: '1. Pending / Sin iniciar',
                        units: a.pendingUnits,
                        barClass: 'bg-amber-500',
                        textClass: 'text-amber-700',
                      },
                      {
                        title: '2. In Picking',
                        units: a.pickingUnits,
                        barClass: 'bg-sky-500',
                        textClass: 'text-sky-700',
                      },
                      {
                        title: '3. In Packing',
                        units: a.packingUnits,
                        barClass: 'bg-indigo-500',
                        textClass: 'text-indigo-700',
                      },
                      {
                        title: '4. Staged (Instgqty)',
                        units: a.stagedUnits,
                        barClass: 'bg-[#021836]',
                        textClass: 'text-[#021836]',
                      },
                      {
                        title: '5. In Loading (Inloadqty)',
                        units: a.loadingUnits,
                        barClass: 'bg-emerald-500',
                        textClass: 'text-emerald-700',
                      },
                    ].map((card) => {
                      const share = a.activeTotal > 0 ? (card.units / stageDenom) * 100 : 0;
                      return (
                        <div
                          key={card.title}
                          className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                            <span className="font-semibold text-slate-800">{card.title}</span>
                            <span className="font-mono tabular-nums">{share.toFixed(1)}%</span>
                          </div>
                          <div className={`text-base font-bold font-mono tabular-nums ${card.textClass}`}>
                            {formatDotInt(card.units)}
                          </div>
                          <div className="mt-1.5 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${card.barClass}`}
                              style={{ width: `${Math.min(100, share)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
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

function B2bPieBreakdownCard({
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
      className="lg:col-span-3 bg-white border border-slate-300 hover:border-[#021836]/70 rounded-lg flex flex-col overflow-hidden kn-card-hover"
    >
      <div className="px-3 py-1.5 flex items-center justify-between gap-2 bg-[#021836] text-white">
        <h2 className="text-xs font-bold tracking-wide truncate">{title}</h2>
        <div className="flex items-center gap-1.5 shrink-0">
          {modeOptions && onChangeMode && (
            <div className="flex items-center bg-black/25 p-0.5 rounded text-[10px]">
              {modeOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeMode(opt.value)}
                  className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                    activeMode === opt.value
                      ? 'bg-white text-[#021836] font-semibold'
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
              className="text-[10px] text-sky-200 hover:text-white underline cursor-pointer"
            >
              Todo
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 px-2 pt-1.5 pb-1 flex flex-col items-center justify-center relative bg-white">
        {slices.length === 0 ? (
          emptyContent ?? (
            <div className="w-full h-32 flex items-center justify-center text-xs text-slate-400">
              Sin datos
            </div>
          )
        ) : (
          <>
            {focusedSlice && (
              <div className="absolute top-1.5 right-2 bg-[#021836] text-white text-[10px] font-mono tabular-nums px-2 py-0.5 rounded shadow-md border border-sky-400/40 pointer-events-none z-10">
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
                      opacity={isDimmed ? 0.42 : 1}
                      style={{
                        transformOrigin: '95px 62px',
                        transform: isFocused ? 'scale(1.08)' : 'scale(1)',
                        transition:
                          'transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease',
                      }}
                    />
                    {(slice.pct >= 4 || isFocused) && (
                      <text
                        x={slice.labelX}
                        y={slice.labelY}
                        textAnchor={slice.textAnchor}
                        fontSize={isFocused ? '10.5' : '9.5'}
                        fontWeight={isFocused ? '700' : '600'}
                        fill={isFocused ? '#021836' : '#0f172a'}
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

      {slices.length > 0 && (
        <div className="px-2 py-1.5 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px]">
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
                    ? 'bg-[#021836] text-white font-semibold shadow-2xs'
                    : isHovered
                      ? 'bg-sky-100 text-[#021836] font-semibold'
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

function B2bResumenSchbatTable({ sheet }: { sheet: ParsedSheet }) {
  const schbatKey = findBestColumn(sheet.columns, ['Schbat', 'Batch', 'Working Day']);
  const ordKey = findBestColumn(sheet.columns, ['Ord Qty', 'OrdQty', 'Qty Orders']);
  const reqKey = findBestColumn(sheet.columns, ['Request Qty', 'RequestQty', 'Qty Requested']);
  const pickKey = findBestColumn(sheet.columns, ['In Picking', 'InPicking', 'Qty in Picking']);
  const packKey = findBestColumn(sheet.columns, ['In Packing', 'InPacking', 'Qty in Packing']);
  const stgKey = findBestColumn(sheet.columns, ['Instgqty', 'InStgQty', 'v_QtyStage', 'Staged']);
  const loadKey = findBestColumn(sheet.columns, ['Inloadqty', 'InLoadQty', 'Qty in Loading']);

  const totals = useMemo(() => {
    const acc = { ord: 0, req: 0, pick: 0, pack: 0, stg: 0, load: 0 };
    for (const r of sheet.rows) {
      acc.ord += ordKey ? Number(r[ordKey]) || 0 : 0;
      acc.req += reqKey ? Number(r[reqKey]) || 0 : 0;
      acc.pick += pickKey ? Number(r[pickKey]) || 0 : 0;
      acc.pack += packKey ? Number(r[packKey]) || 0 : 0;
      acc.stg += stgKey ? Number(r[stgKey]) || 0 : 0;
      acc.load += loadKey ? Number(r[loadKey]) || 0 : 0;
    }
    return acc;
  }, [sheet.rows, ordKey, reqKey, pickKey, packKey, stgKey, loadKey]);

  return (
    <div className="bg-white border border-slate-300 rounded-xl overflow-hidden shadow-2xs">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#021836]">
            Hoja 2 · Resumen por Schbat ({sheet.name})
          </h2>
          <p className="text-[11px] text-slate-500">
            Avance de Picking, Packing, Stage y Loading por ola Schbat B2B
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-600">
          {sheet.rows.length} olas
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#021836] text-white">
              <th className="px-3 py-2 text-left font-semibold">Schbat</th>
              <th className="px-3 py-2 text-right font-semibold">Ord Qty</th>
              <th className="px-3 py-2 text-right font-semibold">Request Qty</th>
              <th className="px-3 py-2 text-right font-semibold">In Picking</th>
              <th className="px-3 py-2 text-right font-semibold" colSpan={2}>
                In Packing
              </th>
              <th className="px-3 py-2 text-right font-semibold" colSpan={2}>
                Instgqty
              </th>
              <th className="px-3 py-2 text-right font-semibold" colSpan={2}>
                Inloadqty
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sheet.rows.map((r, idx) => {
              const ord = ordKey ? Number(r[ordKey]) || 0 : 0;
              const req = reqKey ? Number(r[reqKey]) || 0 : 0;
              const pick = pickKey ? Number(r[pickKey]) || 0 : 0;
              const pack = packKey ? Number(r[packKey]) || 0 : 0;
              const stg = stgKey ? Number(r[stgKey]) || 0 : 0;
              const load = loadKey ? Number(r[loadKey]) || 0 : 0;
              const pctPack = req > 0 ? (pack / req) * 100 : 0;
              const pctStg = req > 0 ? ((stg + load) / req) * 100 : 0;
              const pctLoad = req > 0 ? (load / req) * 100 : 0;

              return (
                <tr key={idx} className={idx % 2 === 1 ? 'bg-slate-50/80' : 'bg-white'}>
                  <td className="px-3 py-1.5 font-semibold text-slate-900 whitespace-nowrap font-mono">
                    {schbatKey ? String(r[schbatKey] ?? '') : ''}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-800">
                    {formatDotInt(ord)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 font-semibold">
                    {formatDotInt(req)}
                  </td>
                  <td
                    className={`px-3 py-1.5 text-right font-mono tabular-nums ${
                      pick > 0 ? 'text-amber-700 font-bold' : 'text-slate-400'
                    }`}
                  >
                    {formatDotInt(pick)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-800">
                    {formatDotInt(pack)}
                  </td>
                  <td className={`px-3 py-1.5 text-right font-mono tabular-nums ${lightPctCellClass(pctPack)}`}>
                    {formatPct(pctPack)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[#021836] font-medium">
                    {formatDotInt(stg)}
                  </td>
                  <td className={`px-3 py-1.5 text-right font-mono tabular-nums ${lightPctCellClass(pctStg)}`}>
                    {formatPct(pctStg)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-emerald-700 font-medium">
                    {formatDotInt(load)}
                  </td>
                  <td className={`px-3 py-1.5 text-right font-mono tabular-nums ${lightPctCellClass(pctLoad)}`}>
                    {formatPct(pctLoad)}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-slate-100/90 border-t border-slate-300 font-bold text-slate-900">
              <td className="px-3 py-2">Suma:</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.ord)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.req)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                {formatDotInt(totals.pick)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatDotInt(totals.pack)}
              </td>
              <td />
              <td className="px-3 py-2 text-right font-mono tabular-nums text-[#021836]">
                {formatDotInt(totals.stg)}
              </td>
              <td />
              <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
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

function B2bSimpleSheetTable({ title, sheet }: { title: string; sheet: ParsedSheet }) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sheet.rows;
    return sheet.rows.filter((r) =>
      sheet.columns.some((col) => String(r[col.key] ?? '').toLowerCase().includes(q))
    );
  }, [sheet, search]);

  return (
    <div className="bg-white border border-slate-300 rounded-xl overflow-hidden shadow-2xs">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-[#021836]">{title}</div>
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
            placeholder="Buscar Schbat, Deptno o estado..."
            className="text-xs bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 w-60 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#021836]"
          />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#021836] text-white">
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
                className={`hover:bg-sky-50/70 ${
                  idx % 2 === 1 ? 'bg-slate-50/80' : 'bg-white'
                }`}
              >
                {sheet.columns.map((col) => {
                  const v = r[col.key];
                  const isDate = col.kind === 'date' && typeof v === 'string';
                  return (
                    <td
                      key={col.key}
                      className={`px-3 py-1.5 whitespace-nowrap ${
                        col.kind === 'number'
                          ? 'text-right font-mono tabular-nums text-slate-800'
                          : 'text-slate-700'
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
