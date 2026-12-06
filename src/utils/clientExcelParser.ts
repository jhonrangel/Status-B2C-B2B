import * as XLSX from 'xlsx';
import type {
  ColumnKind,
  ColumnProfile,
  DatasetSnapshot,
  ParsedSheet,
} from '../types/dashboard';

const MAX_ROWS_PER_SHEET = 100000;
const MAX_CLIENT_FILE_BYTES = 45 * 1024 * 1024;
const ALLOWED_EXT_RE = /\.(xlsx|xlsm|xlsb|xls|csv)$/i;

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

  const pctMatch = str.match(/^(-?\d+(?:[.,]\d+)?)\s*%$/);
  if (pctMatch) {
    const pctNum = Number(pctMatch[1].replace(',', '.'));
    if (Number.isFinite(pctNum)) {
      return Math.round(pctNum * 100) / 100;
    }
  }

  if (/^-?\d+,\d{1,2}$/.test(str)) {
    const num = Number(str.replace(',', '.'));
    if (Number.isFinite(num)) return num;
  }

  const cleaned = str.replace(/[$€£\s]/g, '');
  if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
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

export async function parseExcelFileInBrowser(file: File): Promise<DatasetSnapshot> {
  if (!ALLOWED_EXT_RE.test(file.name)) {
    throw new Error('Formato no soportado. Usa .xlsx, .xlsm, .xlsb, .xls o .csv.');
  }
  if (file.size > MAX_CLIENT_FILE_BYTES) {
    throw new Error('El archivo supera el límite de 45 MB.');
  }

  const buffer = await file.arrayBuffer();
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
  const workbook = XLSX.read(buffer, {
    type: 'array',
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

  const randHex = Math.random().toString(16).slice(2, 10);
  return {
    id: `ds_local_${Date.now()}_${randHex}`,
    fileName: file.name,
    source: 'upload',
    sourceDetail: `Carga local en navegador (${file.name})`,
    uploadedAt: new Date().toISOString(),
    activeSheet: sheets[0].name,
    sheets,
  };
}
