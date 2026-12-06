import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import type {
  ColumnKind,
  ColumnProfile,
  DatasetSnapshot,
  IngestionSource,
  ParsedSheet,
} from '../src/types/dashboard.ts';

const MAX_ROWS_PER_SHEET = 100000;

const SPANISH_MONTH_MAP: Record<string, number> = {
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

function normalizeDateString(str: string): string | null {
  const cleaned = str
    .replace(/\u00a0/g, ' ')
    .replace(/([ap])\s*\.?\s*m\.?/gi, (_, ap: string) => ap.toUpperCase() + 'M')
    .trim();

  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, MM/DD/YYYY or DD/MM/YY (with optional time)
  const dmy = cleaned.match(
    /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?:[T\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:\s*(AM|PM))?)?$/i
  );
  if (dmy) {
    const p1 = Number(dmy[1]);
    const p2 = Number(dmy[2]);
    const rawYear = dmy[3];
    if (dmy[1].length !== 4) {
      const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
      let day = p1;
      let month = p2;
      if (p2 > 12 && p1 <= 12) {
        month = p1;
        day = p2;
      }
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const datePart = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (dmy[4] !== undefined && dmy[5] !== undefined) {
          let hh = Number(dmy[4]);
          const mm = Number(dmy[5]);
          const ampm = dmy[6]?.toUpperCase();
          if (ampm === 'PM' && hh < 12) hh += 12;
          if (ampm === 'AM' && hh === 12) hh = 0;
          if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && (hh !== 0 || mm !== 0)) {
            return `${datePart} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
          }
        }
        return datePart;
      }
    }
  }

  // DD-mmm-YYYY or DD/mmm/YYYY (Spanish & English month abbreviations)
  const dMonY = cleaned.match(
    /^(\d{1,2})[\/\-\s]+([a-záéíóú]{3,4})[\/\-\s]+(\d{2,4})(?:[T\s]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:\s*(AM|PM))?)?$/i
  );
  if (dMonY) {
    const day = Number(dMonY[1]);
    const monthKey = dMonY[2].toLowerCase().slice(0, 4);
    const month = SPANISH_MONTH_MAP[monthKey] ?? SPANISH_MONTH_MAP[monthKey.slice(0, 3)];
    const rawYear = dMonY[3];
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    if (month && day >= 1 && day <= 31) {
      const datePart = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (dMonY[4] !== undefined && dMonY[5] !== undefined) {
        let hh = Number(dMonY[4]);
        const mm = Number(dMonY[5]);
        const ampm = dMonY[6]?.toUpperCase();
        if (ampm === 'PM' && hh < 12) hh += 12;
        if (ampm === 'AM' && hh === 12) hh = 0;
        if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && (hh !== 0 || mm !== 0)) {
          return `${datePart} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        }
      }
      return datePart;
    }
  }

  const iso = cleaned.match(/^(\d{4})[\/\-.](\d{2})[\/\-.](\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
  if (iso) {
    const datePart = `${iso[1]}-${iso[2]}-${iso[3]}`;
    if (iso[4] !== undefined && iso[5] !== undefined) {
      const hh = Number(iso[4]);
      const mm = Number(iso[5]);
      if (hh !== 0 || mm !== 0) {
        return `${datePart} ${iso[4]}:${iso[5]}`;
      }
    }
    return datePart;
  }
  return null;
}

function normalizeCellValue(raw: unknown): string | number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return Number.isInteger(raw) ? raw : Math.round(raw * 10000) / 10000;
  }
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    const rounded = new Date(Math.round(raw.getTime() / 60_000) * 60_000);
    const yyyy = rounded.getFullYear();
    const mon = String(rounded.getMonth() + 1).padStart(2, '0');
    const dd = String(rounded.getDate()).padStart(2, '0');
    const datePart = `${yyyy}-${mon}-${dd}`;
    const hh = rounded.getHours();
    const mm = rounded.getMinutes();
    if (hh === 0 && mm === 0) return datePart;
    return `${datePart} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }
  if (typeof raw === 'boolean') {
    return raw ? 'Sí' : 'No';
  }
  const str = String(raw).trim();
  if (!str) return null;

  const maybeDate = normalizeDateString(str);
  if (maybeDate) return maybeDate;

  // Percentage like "99,99%" or "100.00%"
  const pctMatch = str.match(/^(-?\d+(?:[.,]\d+)?)\s*%$/);
  if (pctMatch) {
    const pctNum = Number(pctMatch[1].replace(',', '.'));
    if (Number.isFinite(pctNum)) {
      return Math.round(pctNum * 100) / 100;
    }
  }

  // European/Spanish decimal like "123,45" (single comma, 1-2 decimal digits)
  if (/^-?\d+,\d{1,2}$/.test(str)) {
    const num = Number(str.replace(',', '.'));
    if (Number.isFinite(num)) return num;
  }

  // Standard or thousand-separated integer/float
  const cleaned = str.replace(/[$€£\s]/g, '');
  if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    // e.g. "16.853" (Spanish thousands dot)
    const num = Number(cleaned.replaceAll('.', ''));
    if (Number.isFinite(num)) return num;
  }
  const commaCleaned = cleaned.replaceAll(',', '');
  if (/^-?\d+(\.\d+)?$/.test(commaCleaned) && commaCleaned.length <= 18) {
    const parsed = Number(commaCleaned);
    if (Number.isFinite(parsed)) return parsed;
  }

  return str;
}

function isIsoLikeDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}/.test(value);
}

function profileColumns(
  headers: string[],
  rows: Record<string, string | number | null>[]
): ColumnProfile[] {
  return headers.map((key) => {
    let nonEmptyCount = 0;
    let numericCount = 0;
    let dateCount = 0;
    let numericSum = 0;
    let numericMin = Number.POSITIVE_INFINITY;
    let numericMax = Number.NEGATIVE_INFINITY;
    const uniques = new Set<string>();

    for (const row of rows) {
      const val = row[key];
      if (val === null || val === undefined || val === '') continue;
      nonEmptyCount += 1;
      uniques.add(String(val));

      if (typeof val === 'number') {
        numericCount += 1;
        numericSum += val;
        if (val < numericMin) numericMin = val;
        if (val > numericMax) numericMax = val;
      } else if (typeof val === 'string' && isIsoLikeDate(val)) {
        dateCount += 1;
      }
    }

    let kind: ColumnKind = 'text';
    if (nonEmptyCount > 0) {
      if (numericCount / nonEmptyCount >= 0.8) {
        kind = 'number';
      } else if (dateCount / nonEmptyCount >= 0.75) {
        kind = 'date';
      } else if (uniques.size <= Math.min(40, Math.max(8, Math.floor(nonEmptyCount * 0.45)))) {
        kind = 'category';
      }
    }

    const profile: ColumnProfile = {
      key,
      label: key,
      kind,
      nonEmptyCount,
      uniqueCount: uniques.size,
    };

    if (kind === 'number' && numericCount > 0) {
      profile.numericSum = Math.round(numericSum * 100) / 100;
      profile.numericAvg = Math.round((numericSum / numericCount) * 100) / 100;
      profile.numericMin = numericMin;
      profile.numericMax = numericMax;
    }

    return profile;
  });
}

function cleanHeaderText(raw: unknown, fallbackIdx: number): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/^"+|"+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || `Col_${fallbackIdx + 1}`;
}

function detectHeaderRowIndex(matrix: unknown[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  const scanLimit = Math.min(matrix.length, 15);
  for (let i = 0; i < scanLimit; i++) {
    const candidate = matrix[i] ?? [];
    const nonEmpty = candidate.filter((c) => c !== null && String(c).trim() !== '');
    if (nonEmpty.length < 2) continue;
    const textCells = nonEmpty.filter(
      (c) => typeof c === 'string' && !/^-?\d+([.,]\d+)?$/.test(c.trim())
    );
    const score = nonEmpty.length * 2 + textCells.length;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
    if (nonEmpty.length >= 6 && textCells.length >= 5) {
      return i;
    }
  }
  return bestIdx;
}

export function parseWorkbookBuffer(
  buffer: Buffer,
  fileName: string,
  source: IngestionSource,
  sourceDetail?: string
): DatasetSnapshot {
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: true,
  });

  const sheets: ParsedSheet[] = [];

  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: null,
      blankrows: false,
      raw: true,
    });

    if (matrix.length < 2) continue;

    const headerIndex = detectHeaderRowIndex(matrix);

    const rawHeaders = matrix[headerIndex] ?? [];
    const seenHeaders = new Map<string, number>();
    const headers: string[] = [];

    for (let colIdx = 0; colIdx < rawHeaders.length; colIdx++) {
      const rawCell = rawHeaders[colIdx];
      const isBlankHeader = rawCell === null || rawCell === undefined || String(rawCell).trim() === '';
      let baseName = cleanHeaderText(rawCell, colIdx);
      if (isBlankHeader && colIdx > 0) {
        const prevHeader = headers[colIdx - 1]?.toLowerCase() ?? '';
        if (prevHeader.includes('picking') && !seenHeaders.has('% Picking')) {
          baseName = '% Picking';
        } else if (prevHeader.includes('packing') && !seenHeaders.has('% Packing')) {
          baseName = '% Packing';
        } else if (prevHeader.includes('loading') && !seenHeaders.has('% Loading')) {
          baseName = '% Loading';
        }
      }
      const count = seenHeaders.get(baseName) ?? 0;
      seenHeaders.set(baseName, count + 1);
      headers.push(count === 0 ? baseName : `${baseName}_${count + 1}`);
    }

    const dataRows = matrix.slice(headerIndex + 1);
    const truncated = dataRows.length > MAX_ROWS_PER_SHEET;
    const boundedRows = dataRows.slice(0, MAX_ROWS_PER_SHEET);

    const rows: Record<string, string | number | null>[] = [];
    for (const rawRow of boundedRows) {
      const rowObj: Record<string, string | number | null> = {};
      let hasAnyValue = false;
      for (let colIdx = 0; colIdx < headers.length; colIdx++) {
        const val = normalizeCellValue(rawRow[colIdx]);
        rowObj[headers[colIdx]] = val;
        if (val !== null) hasAnyValue = true;
      }
      // Skip Excel footer "Suma:" / "Total general" rows to avoid double counting
      const firstCell = String(rawRow[0] ?? '').trim().toLowerCase();
      const hasSumaKeyword = rawRow.some((c) => {
        const t = String(c ?? '').trim().toLowerCase();
        return t === 'suma:' || t === 'total general' || t === 'total:';
      });
      if (hasSumaKeyword && (firstCell === '' || firstCell === 'suma:' || firstCell === 'total general')) {
        continue;
      }
      if (hasAnyValue) rows.push(rowObj);
    }

    if (rows.length === 0) continue;

    sheets.push({
      name: sheetName,
      rowCount: rows.length,
      truncated,
      columns: profileColumns(headers, rows),
      rows,
    });
  }

  if (sheets.length === 0) {
    throw new Error('El archivo no contiene hojas con encabezados y filas válidas.');
  }

  return {
    id: `ds_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    fileName,
    source,
    sourceDetail,
    uploadedAt: new Date().toISOString(),
    activeSheet: sheets[0].name,
    sheets,
  };
}

export function buildDatasetFromRows(
  rowsInput: Record<string, unknown>[],
  fileName: string,
  sheetName: string,
  source: IngestionSource,
  sourceDetail?: string
): DatasetSnapshot {
  if (!Array.isArray(rowsInput) || rowsInput.length === 0) {
    throw new Error('El payload JSON debe incluir un arreglo no vacío en "rows".');
  }

  const headerSet = new Set<string>();
  for (const row of rowsInput.slice(0, 100)) {
    if (row && typeof row === 'object') {
      for (const k of Object.keys(row)) {
        if (k.trim()) headerSet.add(k.trim());
      }
    }
  }
  const headers = Array.from(headerSet);
  if (headers.length === 0) {
    throw new Error('No se detectaron columnas válidas en los registros recibidos.');
  }

  const truncated = rowsInput.length > MAX_ROWS_PER_SHEET;
  const rows = rowsInput.slice(0, MAX_ROWS_PER_SHEET).map((raw) => {
    const clean: Record<string, string | number | null> = {};
    for (const h of headers) {
      clean[h] = normalizeCellValue(raw[h]);
    }
    return clean;
  });

  return {
    id: `ds_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    fileName,
    source,
    sourceDetail,
    uploadedAt: new Date().toISOString(),
    activeSheet: sheetName,
    sheets: [
      {
        name: sheetName,
        rowCount: rowsInput.length,
        truncated,
        columns: profileColumns(headers, rows),
        rows,
      },
    ],
  };
}

export function buildLogisticsSampleDataset(): DatasetSnapshot {
  // Hoja 1: Resumen por Working Day (BusinessObjects Hoja 1)
  const sheet1Rows: Record<string, string | number | null>[] = [
    { 'Working Day': 'EKO1', 'Qty Orders': 2338, 'Qty Requested': 4284, Cancelled: null, 'Qty Pending': 4284, 'Qty in Picking': 0, '% Picking': 0, 'Qty in Packing': 0, '% Packing': 0, 'Qty in Loading': 0, '% Loading': 0 },
    { 'Working Day': 'ELC1', 'Qty Orders': 116, 'Qty Requested': 124, Cancelled: null, 'Qty Pending': 124, 'Qty in Picking': 0, '% Picking': 0, 'Qty in Packing': 0, '% Packing': 0, 'Qty in Loading': 0, '% Loading': 0 },
    { 'Working Day': 'ELC2', 'Qty Orders': 67, 'Qty Requested': 74, Cancelled: null, 'Qty Pending': 74, 'Qty in Picking': 0, '% Picking': 0, 'Qty in Packing': 0, '% Packing': 0, 'Qty in Loading': 0, '% Loading': 0 },
    { 'Working Day': 'WD2211', 'Qty Orders': 7514, 'Qty Requested': 11921, Cancelled: null, 'Qty Pending': 0, 'Qty in Picking': 11921, '% Picking': 100, 'Qty in Packing': 11921, '% Packing': 100, 'Qty in Loading': 11921, '% Loading': 100 },
    { 'Working Day': 'WD2311', 'Qty Orders': 7899, 'Qty Requested': 12308, Cancelled: 1, 'Qty Pending': 0, 'Qty in Picking': 12307, '% Picking': 100, 'Qty in Packing': 12307, '% Packing': 100, 'Qty in Loading': 12307, '% Loading': 100 },
    { 'Working Day': 'WD2411', 'Qty Orders': 7684, 'Qty Requested': 11946, Cancelled: null, 'Qty Pending': 0, 'Qty in Picking': 11946, '% Picking': 100, 'Qty in Packing': 11946, '% Packing': 100, 'Qty in Loading': 11946, '% Loading': 100 },
    { 'Working Day': 'WD2511', 'Qty Orders': 7712, 'Qty Requested': 11990, Cancelled: null, 'Qty Pending': 0, 'Qty in Picking': 11990, '% Picking': 100, 'Qty in Packing': 11990, '% Packing': 100, 'Qty in Loading': 11990, '% Loading': 100 },
    { 'Working Day': 'WD2611', 'Qty Orders': 10609, 'Qty Requested': 16853, Cancelled: 2, 'Qty Pending': 0, 'Qty in Picking': 16851, '% Picking': 99.99, 'Qty in Packing': 16851, '% Packing': 100, 'Qty in Loading': 16838, '% Loading': 99.92 },
    { 'Working Day': 'WD2711', 'Qty Orders': 19674, 'Qty Requested': 32424, Cancelled: null, 'Qty Pending': 0, 'Qty in Picking': 21, '% Picking': 99.94, 'Qty in Packing': 448, '% Packing': 98.62, 'Qty in Loading': 8, '% Loading': 72.41 },
    { 'Working Day': 'WD2811', 'Qty Orders': 14442, 'Qty Requested': 22683, Cancelled: null, 'Qty Pending': 0, 'Qty in Picking': 5645, '% Picking': 75.11, 'Qty in Packing': 7248, '% Packing': 33.76, 'Qty in Loading': 0, '% Loading': 1.8 },
    { 'Working Day': 'WD2911', 'Qty Orders': 4211, 'Qty Requested': 6725, Cancelled: null, 'Qty Pending': 6725, 'Qty in Picking': 6725, '% Picking': 100, 'Qty in Packing': 0, '% Packing': 0, 'Qty in Loading': 0, '% Loading': 0 },
  ];

  // Hoja 2: Cabecera B2C (alineada exactamente con Operational Status B2C 29/11/2026 13:59:32)
  const sheet2Rows: Record<string, string | number | null>[] = [
    // Históricos cerrados (23 nov - 25 nov) para serie Confirmations Last 7 Days
    { 'Creation Date': '2026-11-23', 'Outbound Order': '354794801', Rush: 'Single', Family: 'FTW', 'Working Day': 'WD2311', InsertedDate: '2026-11-23', 'Service Level': 'Standard', Carrier: 'Servientrega', Status: 'Closed', 'Qty Orders': 7899, 'Qty Requested': 12308, 'Qty Pending': 0, 'Qty in Picking': 0, 'Qty in Packing': 0, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 12307, Confirmations: 14435 },
    { 'Creation Date': '2026-11-24', 'Outbound Order': '354794802', Rush: 'PWL', Family: 'FTW', 'Working Day': 'WD2411', InsertedDate: '2026-11-24', 'Service Level': 'Express', Carrier: 'Coordinadora', Status: 'Closed', 'Qty Orders': 7684, 'Qty Requested': 11946, 'Qty Pending': 0, 'Qty in Picking': 0, 'Qty in Packing': 0, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 11946, Confirmations: 11223 },
    { 'Creation Date': '2026-11-25', 'Outbound Order': '354794803', Rush: 'Single', Family: 'TXT', 'Working Day': 'WD2511', InsertedDate: '2026-11-25', 'Service Level': 'Standard', Carrier: 'Envía', Status: 'Closed', 'Qty Orders': 7712, 'Qty Requested': 11990, 'Qty Pending': 0, 'Qty in Picking': 0, 'Qty in Packing': 0, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 11990, Confirmations: 11121 },

    // 26/11/2026 (Pending) -> Total_Orders=10.609, QtyReq=16.853, Cancel=2, Loaded=16.838 (99,92%)
    { 'Creation Date': '2026-11-26', 'Outbound Order': '354794804', Rush: 'Single', Family: 'FTW', 'Working Day': 'WD2611', InsertedDate: '2026-11-26', 'Service Level': 'Standard', Carrier: 'Servientrega', Status: 'Pending', 'Qty Orders': 7200, 'Qty Requested': 12439, 'Qty Pending': 0, 'Qty in Picking': 0, 'Qty in Packing': 0, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 12428, Confirmations: 8500 },
    { 'Creation Date': '2026-11-26', 'Outbound Order': '354794805', Rush: 'PWL', Family: 'ACC', 'Working Day': 'WD2611', InsertedDate: '2026-11-26', 'Service Level': 'Express', Carrier: 'Coordinadora', Status: 'Pending', 'Qty Orders': 3409, 'Qty Requested': 4414, 'Qty Pending': 0, 'Qty in Picking': 0, 'Qty in Packing': 0, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 4410, Confirmations: 3419 },

    // 27/11/2026 (Pending) -> Total_Orders=19.674, QtyReq=32.424, Picking=21, Packing=448, Loading=8, Loaded=23.469 (72,41%)
    { 'Creation Date': '2026-11-27', 'Outbound Order': '354794806', Rush: 'Single', Family: 'FTW', 'Working Day': 'WD2711', InsertedDate: '2026-11-27', 'Service Level': 'Standard', Carrier: 'Servientrega', Status: 'Pending', 'Qty Orders': 12100, 'Qty Requested': 19908, 'Qty Pending': 0, 'Qty in Picking': 21, 'Qty in Packing': 200, v_QtyStage: 0, 'Qty in Loading': 8, ShippedQuantity: 14400, Confirmations: 10862 },
    { 'Creation Date': '2026-11-27', 'Outbound Order': '354794807', Rush: 'PWL', Family: 'FTW', 'Working Day': 'WD2711', InsertedDate: '2026-11-27', 'Service Level': 'Express', Carrier: 'Coordinadora', Status: 'Pending', 'Qty Orders': 7574, 'Qty Requested': 12516, 'Qty Pending': 0, 'Qty in Picking': 0, 'Qty in Packing': 248, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 9069, Confirmations: 6000 },

    // 28/11/2026 (Pending) -> Total_Orders=14.442, QtyReq=22.683, Picking=5.645, Packing=7.248, Loaded=409 (1,80%)
    { 'Creation Date': '2026-11-28', 'Outbound Order': '354794809', Rush: 'PWL', Family: 'FTW', 'Working Day': 'WD2811', InsertedDate: '2026-11-28', 'Service Level': 'Express', Carrier: 'Coordinadora', Status: 'Pending', 'Qty Orders': 6800, 'Qty Requested': 10586, 'Qty Pending': 0, 'Qty in Picking': 2645, 'Qty in Packing': 3400, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 409, Confirmations: 15000 },
    { 'Creation Date': '2026-11-28', 'Outbound Order': '354794810', Rush: 'Wall', Family: 'TXT', 'Working Day': 'WD2811', InsertedDate: '2026-11-28', 'Service Level': 'Standard', Carrier: 'Servientrega', Status: 'Pending', 'Qty Orders': 6100, 'Qty Requested': 9532, 'Qty Pending': 0, 'Qty in Picking': 2300, 'Qty in Packing': 3000, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 0, Confirmations: 13391 },
    { 'Creation Date': '2026-11-28', 'Outbound Order': '354794811', Rush: 'Big', Family: 'TXT', 'Working Day': 'WD2811', InsertedDate: '2026-11-28', 'Service Level': 'Express', Carrier: 'Envía', Status: 'Pending', 'Qty Orders': 1542, 'Qty Requested': 2565, 'Qty Pending': 0, 'Qty in Picking': 700, 'Qty in Packing': 848, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 0, Confirmations: 3300 },

    // 29/11/2026 (Pending) -> Total_Orders=4.211, QtyReq=6.725, Picking=6.725, Confirmations=9.822 (WD2711=1.655 + WD2811=8.167)
    { 'Creation Date': '2026-11-29', 'Outbound Order': '354794812', Rush: 'Wall', Family: 'FTW', 'Working Day': 'WD2711', InsertedDate: '2026-11-29', 'Service Level': 'Standard', Carrier: 'Servientrega', Status: 'Pending', 'Qty Orders': 711, 'Qty Requested': 1102, 'Qty Pending': 0, 'Qty in Picking': 1102, 'Qty in Packing': 0, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 0, Confirmations: 1655 },
    { 'Creation Date': '2026-11-29', 'Outbound Order': '354794813', Rush: 'Wall', Family: 'TXT', 'Working Day': 'WD2811', InsertedDate: '2026-11-29', 'Service Level': 'Express', Carrier: 'Coordinadora', Status: 'Pending', 'Qty Orders': 3500, 'Qty Requested': 5623, 'Qty Pending': 0, 'Qty in Picking': 5623, 'Qty in Packing': 0, v_QtyStage: 0, 'Qty in Loading': 0, ShippedQuantity: 0, Confirmations: 8167 },
  ];

  // Hoja 3: Cancelaciones (3 unidades MTD: 1 del 23/11 + 2 del 26/11)
  const sheet3Rows: Record<string, string | number | null>[] = [
    { 'Creation Date': '2026-11-23', InsertedDate: '2026-11-24', 'Cancel Date': '2026-11-24', 'Outbound Order': '354794807', 'Working Day': 'WD2311', 'Cancel Qty': 1 },
    { 'Creation Date': '2026-11-26', InsertedDate: '2026-11-26', 'Cancel Date': '2026-11-26', 'Outbound Order': '354794804', 'Working Day': 'WD2611', 'Cancel Qty': 2 },
  ];

  const ds1 = buildDatasetFromRows(sheet1Rows, 'RESUMEN_B2C_ECOM.xlsx', 'Resumen_WD', 'sample');
  const ds2 = buildDatasetFromRows(sheet2Rows, 'RESUMEN_B2C_ECOM.xlsx', 'Cabecera', 'sample');
  const ds3 = buildDatasetFromRows(sheet3Rows, 'RESUMEN_B2C_ECOM.xlsx', 'Cancelaciones', 'sample');

  return {
    id: ds1.id,
    fileName: 'RESUMEN_B2C_ECOM.xlsx',
    source: 'sample',
    sourceDetail: 'Operational Status B2C · Corte 29/11/2026 13:59:32',
    uploadedAt: '2026-11-29T14:00:00',
    activeSheet: 'Resumen_WD',
    sheets: [ds1.sheets[0], ds2.sheets[0], ds3.sheets[0]],
  };
}

export function buildB2bSampleDataset(): DatasetSnapshot {
  // Hoja 1: data (detalle por orden B2B: Entdte, Deptno, Schbat, Stgdte, Short_Dsc_Shpsts, cantidades)
  const dataRows: Record<string, string | number | null>[] = [
    { Entdte: '2026-11-11', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: '2026-12-06', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 226, 'In Picking': 0, 'In Packing': 226, Instgqty: 226, Inloadqty: 0 },
    { Entdte: '2026-11-11', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-DZE-FTW', Stgdte: '2026-12-06', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 578, 'In Picking': 0, 'In Packing': 578, Instgqty: 578, Inloadqty: 0 },
    { Entdte: '2026-11-11', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: '2026-12-06', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 476, 'In Picking': 0, 'In Packing': 476, Instgqty: 476, Inloadqty: 0 },
    { Entdte: '2026-11-13', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-DZE-FTW', Stgdte: '2026-12-06', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 329, 'In Picking': 0, 'In Packing': 329, Instgqty: 329, Inloadqty: 0 },
    { Entdte: '2026-11-13', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: null, Short_Dsc_Shpsts: 'In-Process', 'Ord Qty': 1, 'Request Qty': 266, 'In Picking': 0, 'In Packing': 266, Instgqty: 263, Inloadqty: 0 },
    { Entdte: '2026-11-13', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: '2026-12-05', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 170, 'In Picking': 0, 'In Packing': 170, Instgqty: 170, Inloadqty: 0 },
    { Entdte: '2026-11-18', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: '2026-12-06', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 127, 'In Picking': 0, 'In Packing': 127, Instgqty: 127, Inloadqty: 0 },
    { Entdte: '2026-11-18', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: '2026-12-05', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 279, 'In Picking': 0, 'In Packing': 279, Instgqty: 279, Inloadqty: 0 },
    { Entdte: '2026-11-18', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-DZE-FTW', Stgdte: '2026-12-06', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 438, 'In Picking': 0, 'In Packing': 438, Instgqty: 438, Inloadqty: 0 },
    { Entdte: '2026-11-25', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-DZE-FTW', Stgdte: null, Short_Dsc_Shpsts: 'In-Process', 'Ord Qty': 1, 'Request Qty': 211, 'In Picking': 1, 'In Packing': 210, Instgqty: 210, Inloadqty: 0 },
    { Entdte: '2026-11-25', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: '2026-12-06', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 113, 'In Picking': 0, 'In Packing': 113, Instgqty: 113, Inloadqty: 0 },
    { Entdte: '2026-11-25', Deptno: 'WD-05-12', Schbat: 'WD051226-LOCNAC-TXTACC', Stgdte: '2026-12-05', Short_Dsc_Shpsts: 'Staged', 'Ord Qty': 1, 'Request Qty': 59, 'In Picking': 0, 'In Packing': 59, Instgqty: 59, Inloadqty: 0 },
    { Entdte: '2026-11-26', Deptno: 'WD-02-12', Schbat: 'WD021226-LOCNAC-TXTACC', Stgdte: '2026-12-02', Short_Dsc_Shpsts: 'Load Complete', 'Ord Qty': 1, 'Request Qty': 11, 'In Picking': 0, 'In Packing': 11, Instgqty: 0, Inloadqty: 11 },
    { Entdte: '2026-11-26', Deptno: 'WD-02-12', Schbat: 'WD021226-LOCNAC-TXTACC', Stgdte: '2026-12-02', Short_Dsc_Shpsts: 'Load Complete', 'Ord Qty': 1, 'Request Qty': 11, 'In Picking': 0, 'In Packing': 11, Instgqty: 0, Inloadqty: 11 },
    { Entdte: '2026-11-26', Deptno: 'WD-02-12', Schbat: 'WD021226-LOCNAC-TXTACC', Stgdte: '2026-12-02', Short_Dsc_Shpsts: 'Load Complete', 'Ord Qty': 1, 'Request Qty': 11, 'In Picking': 0, 'In Packing': 11, Instgqty: 0, Inloadqty: 11 },
    { Entdte: '2026-11-26', Deptno: 'WD-02-12', Schbat: 'WD021226-LOCNAC-TXTACC', Stgdte: '2026-12-02', Short_Dsc_Shpsts: 'Load Complete', 'Ord Qty': 1, 'Request Qty': 10, 'In Picking': 0, 'In Packing': 10, Instgqty: 0, Inloadqty: 10 },
    { Entdte: '2026-11-26', Deptno: 'WD-02-12', Schbat: 'WD021226-LOCNAC-TXTACC', Stgdte: '2026-12-02', Short_Dsc_Shpsts: 'Load Complete', 'Ord Qty': 1, 'Request Qty': 10, 'In Picking': 0, 'In Packing': 10, Instgqty: 0, Inloadqty: 10 },
    { Entdte: '2026-11-26', Deptno: 'WD-02-12', Schbat: 'WD021226-LOCNAC-TXTACC', Stgdte: '2026-12-02', Short_Dsc_Shpsts: 'Load Complete', 'Ord Qty': 1, 'Request Qty': 10, 'In Picking': 0, 'In Packing': 10, Instgqty: 0, Inloadqty: 10 },
  ];

  // Hoja 2: resumen por Schbat
  const resumenRows: Record<string, string | number | null>[] = [
    { Schbat: 'WD021226-LOCNAC-DZE-FTW', 'Ord Qty': 30, 'Request Qty': 5549, 'In Picking': 0, 'In Packing': 5549, Instgqty: 0, Inloadqty: 5549 },
    { Schbat: 'WD021226-LOCNAC-PRIORIDAD', 'Ord Qty': 3, 'Request Qty': 46, 'In Picking': 0, 'In Packing': 46, Instgqty: 0, Inloadqty: 46 },
    { Schbat: 'WD021226-LOCNAC-TXTACC', 'Ord Qty': 203, 'Request Qty': 13708, 'In Picking': 0, 'In Packing': 13708, Instgqty: 0, Inloadqty: 13708 },
    { Schbat: 'WD031226-FALABELLA-TXT', 'Ord Qty': 179, 'Request Qty': 3671, 'In Picking': 0, 'In Packing': 3671, Instgqty: 3671, Inloadqty: 0 },
    { Schbat: 'WD031226-LOC-DZE-FTW', 'Ord Qty': 120, 'Request Qty': 12050, 'In Picking': 7, 'In Packing': 12043, Instgqty: 782, Inloadqty: 11261 },
    { Schbat: 'WD031226-LOCNAC-PRIORIDAD', 'Ord Qty': 2, 'Request Qty': 123, 'In Picking': 0, 'In Packing': 123, Instgqty: 0, Inloadqty: 123 },
    { Schbat: 'WD031226-LOC-TXTACC', 'Ord Qty': 175, 'Request Qty': 16396, 'In Picking': 160, 'In Packing': 16236, Instgqty: 160, Inloadqty: 16076 },
    { Schbat: 'WD031226-NAC-DZE-FTW', 'Ord Qty': 41, 'Request Qty': 6554, 'In Picking': 0, 'In Packing': 6554, Instgqty: 0, Inloadqty: 6554 },
    { Schbat: 'WD031226-NAC-TXTACC', 'Ord Qty': 57, 'Request Qty': 5613, 'In Picking': 0, 'In Packing': 5613, Instgqty: 0, Inloadqty: 5613 },
    { Schbat: 'WD041226-NAC-DZE-FTW', 'Ord Qty': 150, 'Request Qty': 25004, 'In Picking': 0, 'In Packing': 25004, Instgqty: 20718, Inloadqty: 4286 },
    { Schbat: 'WD041226-NAC-TXTACC', 'Ord Qty': 169, 'Request Qty': 19825, 'In Picking': 0, 'In Packing': 19825, Instgqty: 18830, Inloadqty: 995 },
    { Schbat: 'WD051226-CENTURY-FTW', 'Ord Qty': 35, 'Request Qty': 926, 'In Picking': 0, 'In Packing': 926, Instgqty: 924, Inloadqty: 0 },
    { Schbat: 'WD051226-CENTURY-TXTACC', 'Ord Qty': 40, 'Request Qty': 2818, 'In Picking': 0, 'In Packing': 2818, Instgqty: 2813, Inloadqty: 0 },
    { Schbat: 'WD051226-LOCNAC-DZE-FTW', 'Ord Qty': 94, 'Request Qty': 16161, 'In Picking': 7, 'In Packing': 16154, Instgqty: 16091, Inloadqty: 0 },
    { Schbat: 'WD051226-LOCNAC-TXTACC', 'Ord Qty': 135, 'Request Qty': 15319, 'In Picking': 4, 'In Packing': 15315, Instgqty: 15294, Inloadqty: 0 },
    { Schbat: 'WD051226-NOVAVENTA-FTW', 'Ord Qty': 5, 'Request Qty': 41, 'In Picking': 0, 'In Packing': 41, Instgqty: 41, Inloadqty: 0 },
    { Schbat: 'WD071226-LOCNAC-DZE-FTW', 'Ord Qty': 135, 'Request Qty': 14620, 'In Picking': 902, 'In Packing': 13718, Instgqty: 27, Inloadqty: 0 },
    { Schbat: 'WD071226-LOCNAC-TXTACC', 'Ord Qty': 158, 'Request Qty': 13756, 'In Picking': 46, 'In Packing': 13710, Instgqty: 10, Inloadqty: 0 },
  ];

  const ds1 = buildDatasetFromRows(dataRows, 'RESUMEN_B2B_ADIDAS.xlsx', 'data', 'sample');
  const ds2 = buildDatasetFromRows(resumenRows, 'RESUMEN_B2B_ADIDAS.xlsx', 'resumen', 'sample');

  return {
    id: ds1.id,
    fileName: 'RESUMEN_B2B_ADIDAS.xlsx',
    source: 'sample',
    sourceDetail: 'Operational Status B2B · Plantilla de referencia',
    uploadedAt: '2026-12-06T12:00:00',
    activeSheet: 'data',
    sheets: [ds1.sheets[0], ds2.sheets[0]],
  };
}
