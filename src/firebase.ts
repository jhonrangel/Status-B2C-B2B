import { initializeApp } from 'firebase/app';
import { getAuth, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  ColumnProfile,
  DatasetSnapshot,
  DatasetSummary,
  IngestionSource,
  ParsedSheet,
} from './types/dashboard';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const PUBLIC_BOARD_DOC_ID = 'b2c_latest';
const ADMIN_EMAILS = new Set([
  'lozanojeisson757@gmail.com',
  'bjhonrangel@gmail.com',
  'jeissonlozano_11@hotmail.com',
]);
const MAX_FIRESTORE_PAYLOAD_BYTES = 720_000;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function isAuthorizedAdminUser(user: User | null | undefined): boolean {
  if (!user || !user.emailVerified || !user.email) return false;
  return ADMIN_EMAILS.has(user.email.trim().toLowerCase());
}

function sanitizeId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `snap_${Date.now()}`;
}

function sanitizeCellValue(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const str = String(value);
  return str.length > 500 ? str.slice(0, 500) : str;
}

function sanitizeColumn(col: ColumnProfile): ColumnProfile {
  const clean: ColumnProfile = {
    key: String(col.key || 'col').slice(0, 80),
    label: String(col.label || col.key || 'col').slice(0, 80),
    kind: col.kind,
    nonEmptyCount: Number(col.nonEmptyCount) || 0,
    uniqueCount: Number(col.uniqueCount) || 0,
  };
  if (typeof col.numericSum === 'number' && Number.isFinite(col.numericSum)) {
    clean.numericSum = col.numericSum;
  }
  if (typeof col.numericAvg === 'number' && Number.isFinite(col.numericAvg)) {
    clean.numericAvg = col.numericAvg;
  }
  if (typeof col.numericMin === 'number' && Number.isFinite(col.numericMin)) {
    clean.numericMin = col.numericMin;
  }
  if (typeof col.numericMax === 'number' && Number.isFinite(col.numericMax)) {
    clean.numericMax = col.numericMax;
  }
  return clean;
}

function sanitizeRows(
  rows: Record<string, string | number | null>[],
  maxRows: number
): { rows: Record<string, string | number | null>[]; trimmed: boolean } {
  const slice = rows.slice(0, maxRows);
  const cleanRows = slice.map((row) => {
    const cleanRow: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(row)) {
      if (!k) continue;
      const sanitized = sanitizeCellValue(v);
      if (sanitized !== null) {
        cleanRow[k.slice(0, 80)] = sanitized;
      }
    }
    return cleanRow;
  });
  return { rows: cleanRows, trimmed: rows.length > maxRows };
}

export function fitSnapshotForFirestore(snapshot: DatasetSnapshot): {
  id: string;
  fileName: string;
  source: IngestionSource;
  sourceDetail?: string;
  uploadedAt: string;
  activeSheet: string;
  sheets: ParsedSheet[];
} {
  const safeId = sanitizeId(snapshot.id);
  const safeFileName = (snapshot.fileName || 'report.xlsx').slice(0, 160);
  const safeSourceDetail = snapshot.sourceDetail
    ? snapshot.sourceDetail.trim().slice(0, 200)
    : undefined;
  const safeUploadedAt = (snapshot.uploadedAt || new Date().toISOString()).slice(0, 64);
  const safeActiveSheet = (
    snapshot.activeSheet ||
    snapshot.sheets[0]?.name ||
    'Hoja 1'
  ).slice(0, 80);

  const boundedSheets = snapshot.sheets.slice(0, 10);
  let rowCapForLargeSheets = 2500;

  let formattedSheets: ParsedSheet[] = [];
  for (let attempt = 0; attempt < 7; attempt++) {
    formattedSheets = boundedSheets.map((sheet, idx) => {
      const isSummaryOrSmall = idx === 0 || sheet.rows.length <= 250;
      const maxRows = isSummaryOrSmall
        ? Math.min(sheet.rows.length, 2500)
        : rowCapForLargeSheets;
      const { rows, trimmed } = sanitizeRows(sheet.rows, maxRows);
      return {
        name: (sheet.name || `Hoja ${idx + 1}`).slice(0, 80),
        rowCount: sheet.rowCount,
        truncated: Boolean(sheet.truncated || trimmed),
        columns: sheet.columns.slice(0, 60).map(sanitizeColumn),
        rows,
      };
    });

    const candidate = {
      id: safeId,
      fileName: safeFileName,
      source: snapshot.source,
      ...(safeSourceDetail ? { sourceDetail: safeSourceDetail } : {}),
      uploadedAt: safeUploadedAt,
      activeSheet: safeActiveSheet,
      sheets: formattedSheets,
    };

    const approxBytes = new TextEncoder().encode(JSON.stringify(candidate)).length;
    if (approxBytes <= MAX_FIRESTORE_PAYLOAD_BYTES) {
      return candidate;
    }
    rowCapForLargeSheets = Math.max(50, Math.floor(rowCapForLargeSheets / 2));
  }

  return {
    id: safeId,
    fileName: safeFileName,
    source: snapshot.source,
    ...(safeSourceDetail ? { sourceDetail: safeSourceDetail } : {}),
    uploadedAt: safeUploadedAt,
    activeSheet: safeActiveSheet,
    sheets: formattedSheets,
  };
}

export interface CloudSyncResult {
  synced: boolean;
  reason?: 'not_signed_in' | 'not_admin' | 'error';
  message?: string;
}

export async function publishBoardToFirestore(
  snapshot: DatasetSnapshot
): Promise<CloudSyncResult> {
  const user = auth.currentUser;
  if (!user) {
    return {
      synced: false,
      reason: 'not_signed_in',
      message: 'Inicia sesión con Google para sincronizar este corte en Firestore.',
    };
  }
  if (!isAuthorizedAdminUser(user)) {
    return {
      synced: false,
      reason: 'not_admin',
      message: 'Esta cuenta de Google no está autorizada para escribir en Firestore.',
    };
  }

  const fitted = fitSnapshotForFirestore(snapshot);

  // 1. Update public single-doc live board (/dashboards/b2c_latest)
  const boardPath = `dashboards/${PUBLIC_BOARD_DOC_ID}`;
  const boardRef = doc(db, 'dashboards', PUBLIC_BOARD_DOC_ID);
  let boardExists = false;
  try {
    const existingBoard = await getDoc(boardRef);
    boardExists = existingBoard.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, boardPath);
  }

  try {
    if (boardExists) {
      await updateDoc(boardRef, {
        ...fitted,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(boardRef, {
        ...fitted,
        updatedByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      boardExists ? OperationType.UPDATE : OperationType.CREATE,
      boardPath
    );
  }

  // 2. Persist historical snapshot under /dataset_snapshots/{id}
  const snapPath = `dataset_snapshots/${fitted.id}`;
  const snapRef = doc(db, 'dataset_snapshots', fitted.id);
  let snapExists = false;
  try {
    const existingSnap = await getDoc(snapRef);
    snapExists = existingSnap.exists();
  } catch (error) {
    // If document doesn't exist or belongs to another uid, handle cleanly
    snapExists = false;
  }

  try {
    if (snapExists) {
      await updateDoc(snapRef, {
        ...fitted,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(snapRef, {
        ...fitted,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      snapExists ? OperationType.UPDATE : OperationType.CREATE,
      snapPath
    );
  }

  return { synced: true };
}

export function subscribeToPublicBoard(
  onData: (snapshot: DatasetSnapshot) => void
): Unsubscribe {
  const boardPath = `dashboards/${PUBLIC_BOARD_DOC_ID}`;
  const boardRef = doc(db, 'dashboards', PUBLIC_BOARD_DOC_ID);

  return onSnapshot(
    boardRef,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (!data || !Array.isArray(data.sheets) || data.sheets.length === 0) return;
      const dataset: DatasetSnapshot = {
        id: String(data.id ?? snap.id),
        fileName: String(data.fileName ?? 'report.xlsx'),
        source: (data.source as IngestionSource) ?? 'upload',
        sourceDetail: typeof data.sourceDetail === 'string' ? data.sourceDetail : undefined,
        uploadedAt: String(data.uploadedAt ?? new Date().toISOString()),
        activeSheet: String(data.activeSheet ?? data.sheets[0]?.name ?? 'Hoja 1'),
        sheets: data.sheets as ParsedSheet[],
      };
      onData(dataset);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, boardPath);
    }
  );
}

export async function listAdminSnapshotsFromFirestore(
  uid: string
): Promise<DatasetSummary[]> {
  const collPath = 'dataset_snapshots';
  try {
    const q = query(
      collection(db, collPath),
      where('ownerUid', '==', uid),
      limit(25)
    );
    const snap = await getDocs(q);
    const summaries: DatasetSummary[] = snap.docs.map((d) => {
      const data = d.data();
      const sheets = Array.isArray(data.sheets) ? (data.sheets as ParsedSheet[]) : [];
      const totalRows = sheets.reduce((acc, s) => acc + (Number(s.rowCount) || 0), 0);
      return {
        id: String(data.id ?? d.id),
        fileName: String(data.fileName ?? 'report.xlsx'),
        source: (data.source as IngestionSource) ?? 'upload',
        sourceDetail: typeof data.sourceDetail === 'string' ? data.sourceDetail : undefined,
        uploadedAt: String(data.uploadedAt ?? new Date().toISOString()),
        sheetCount: sheets.length,
        totalRows,
      };
    });
    summaries.sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt));
    return summaries;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collPath);
  }
}

export async function getAdminSnapshotFromFirestore(
  id: string
): Promise<DatasetSnapshot | null> {
  const safeId = sanitizeId(id);
  const path = `dataset_snapshots/${safeId}`;
  try {
    const snap = await getDoc(doc(db, 'dataset_snapshots', safeId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      id: String(data.id ?? snap.id),
      fileName: String(data.fileName ?? 'report.xlsx'),
      source: (data.source as IngestionSource) ?? 'upload',
      sourceDetail: typeof data.sourceDetail === 'string' ? data.sourceDetail : undefined,
      uploadedAt: String(data.uploadedAt ?? new Date().toISOString()),
      activeSheet: String(data.activeSheet ?? 'Hoja 1'),
      sheets: Array.isArray(data.sheets) ? (data.sheets as ParsedSheet[]) : [],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function deleteAdminSnapshotFromFirestore(id: string): Promise<void> {
  const safeId = sanitizeId(id);
  const path = `dataset_snapshots/${safeId}`;
  try {
    await deleteDoc(doc(db, 'dataset_snapshots', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
