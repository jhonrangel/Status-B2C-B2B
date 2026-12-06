import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import SftpClient from 'ssh2-sftp-client';
import { createServer as createViteServer } from 'vite';
import {
  buildB2bSampleDataset,
  buildDatasetFromRows,
  buildLogisticsSampleDataset,
  parseWorkbookBuffer,
} from './server/excelParser.ts';
import type {
  AutomationStatus,
  DatasetSnapshot,
  DatasetSummary,
  SftpFileEntry,
} from './src/types/dashboard.ts';

interface WorkspaceStore {
  activeDatasetId: string | null;
  snapshots: DatasetSnapshot[];
  confirmationsOverrides?: Record<string, number>;
  activeB2bDatasetId?: string | null;
  b2bSnapshots?: DatasetSnapshot[];
  b2bConfirmationsOverrides?: Record<string, number>;
  webhookTokenHash?: string;
  webhookTokenSalt?: string;
  adminPasswordHash?: string;
  adminPasswordSalt?: string;
}

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'workspace-store.json');
const MAX_SNAPSHOTS = 12;
const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const ALLOWED_ADMIN_EMAILS = new Set([
  'lozanojeisson757@gmail.com',
  'bjhonrangel@gmail.com',
  'jeissonlozano_11@hotmail.com',
]);
const FIREBASE_CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');
const FIREBASE_PROJECT_ID = (() => {
  try {
    const raw = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8')) as {
      projectId?: string;
    };
    return raw.projectId?.trim() || '';
  } catch {
    return '';
  }
})();
const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.xlsm', '.xlsb', '.xls', '.csv']);
const BLOCKED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
]);

// In-memory admin sessions (signed random tokens, cleared on restart)
const adminSessions = new Map<string, { expiresAt: number }>();

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('No se pudieron obtener los certificados públicos de Google.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 300_000;
  cachedCerts = { certs, expiresAt: Date.now() + Math.max(60_000, ttlMs) };
  return certs;
}

async function verifyFirebaseAdminIdToken(
  idToken: string
): Promise<{ email: string; uid: string }> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Proyecto Firebase no configurado en el servidor.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Token de Google inválido.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Algoritmo de firma de token no válido.');
  }

  const certs = await getGoogleSecureTokenCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Certificado de firma de Google no encontrado o expirado.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
  if (!isValidSig) {
    throw new Error('Firma del token de Google inválida.');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Audiencia del token de Google no coincide.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Emisor del token de Google no coincide.');
  }
  if (!payload.exp || payload.exp <= nowSec || !payload.sub) {
    throw new Error('La sesión de Google expiró.');
  }
  const email = (payload.email ?? '').trim().toLowerCase();
  if (!payload.email_verified || !ALLOWED_ADMIN_EMAILS.has(email)) {
    throw new Error(
      `La cuenta ${email || '(sin correo)'} no está autorizada como administrador.`
    );
  }
  return { email, uid: payload.sub };
}

function ensureStoreDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadStore(): WorkspaceStore {
  ensureStoreDir();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as WorkspaceStore;
      if (parsed && Array.isArray(parsed.snapshots)) {
        if (
          parsed.snapshots.length === 1 &&
          parsed.snapshots[0]?.source === 'sample' &&
          (parsed.snapshots[0]?.sourceDetail !== 'Operational Status B2C · Corte 29/11/2026 13:59:32' ||
            JSON.stringify(parsed.snapshots[0]).includes('"DHL"'))
        ) {
          const upgradedSample = buildLogisticsSampleDataset();
          const upgraded: WorkspaceStore = {
            ...parsed,
            activeDatasetId: upgradedSample.id,
            snapshots: [upgradedSample],
          };
          saveStore(upgraded);
          return upgraded;
        }
        return parsed;
      }
    } catch {
      // Fall through to clean initialization if corrupted
    }
  }
  const initialSample = buildLogisticsSampleDataset();
  const initial: WorkspaceStore = {
    activeDatasetId: initialSample.id,
    snapshots: [initialSample],
  };
  saveStore(initial);
  return initial;
}

function saveStore(store: WorkspaceStore): void {
  ensureStoreDir();
  if (!STORE_PATH.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Ruta de almacenamiento inválida');
  }
  const tempPath = path.resolve(DATA_DIR, `workspace-store.${process.pid}.tmp`);
  fs.writeFileSync(tempPath, JSON.stringify(store), 'utf8');
  fs.renameSync(tempPath, STORE_PATH);
}

function summarizeSnapshot(snap: DatasetSnapshot): DatasetSummary {
  const totalRows = snap.sheets.reduce((sum, s) => sum + s.rowCount, 0);
  return {
    id: snap.id,
    fileName: snap.fileName,
    source: snap.source,
    sourceDetail: snap.sourceDetail,
    uploadedAt: snap.uploadedAt,
    sheetCount: snap.sheets.length,
    totalRows,
  };
}

function getAutomationStatus(store: WorkspaceStore): AutomationStatus {
  const hasEnvKey = Boolean(process.env.INGEST_API_KEY && process.env.INGEST_API_KEY.trim());
  const hasGeneratedToken = Boolean(store.webhookTokenHash && store.webhookTokenSalt);
  return {
    hasEnvKey,
    hasGeneratedToken,
    requiresAuth: hasEnvKey || hasGeneratedToken,
  };
}

function verifySecretToken(provided: string, store: WorkspaceStore): boolean {
  const envKey = process.env.INGEST_API_KEY?.trim();
  if (envKey) {
    const a = Buffer.from(provided);
    const b = Buffer.from(envKey);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (store.webhookTokenHash && store.webhookTokenSalt) {
    const derived = crypto.scryptSync(provided, store.webhookTokenSalt, 64);
    const stored = Buffer.from(store.webhookTokenHash, 'hex');
    return derived.length === stored.length && crypto.timingSafeEqual(derived, stored);
  }
  return true;
}

function extractBearerOrApiKey(req: express.Request): string {
  const apiKeyHeader = req.header('x-api-key');
  if (apiKeyHeader) return apiKeyHeader.trim();
  const authHeader = req.header('authorization') ?? '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function isAdminTokenValid(req: express.Request): boolean {
  const authHeader = req.header('authorization') ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  const session = adminSessions.get(token);
  if (!session) return false;
  if (Date.now() > session.expiresAt) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!isAdminTokenValid(req)) {
    res.status(401).json({ error: 'Acceso restringido al administrador.' });
    return;
  }
  next();
}

function issueAdminSessionToken(): string {
  const token = `adm_${crypto.randomBytes(32).toString('hex')}`;
  adminSessions.set(token, { expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
  return token;
}

function verifyAdminPasscode(passcode: string, store: WorkspaceStore): boolean {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode) {
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPasscode);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (store.adminPasswordHash && store.adminPasswordSalt) {
    const derived = crypto.scryptSync(passcode, store.adminPasswordSalt, 64);
    const stored = Buffer.from(store.adminPasswordHash, 'hex');
    return derived.length === stored.length && crypto.timingSafeEqual(derived, stored);
  }
  return false;
}

function addSnapshotToStore(store: WorkspaceStore, snap: DatasetSnapshot): WorkspaceStore {
  const combined = [snap, ...store.snapshots.filter((s) => s.id !== snap.id)].slice(0, MAX_SNAPSHOTS);
  const MAX_TOTAL_CACHED_ROWS = 180000;
  const boundedSnapshots: DatasetSnapshot[] = [];
  let rowBudgetUsed = 0;

  for (let idx = 0; idx < combined.length; idx++) {
    const item = combined[idx];
    const itemRows = item.sheets.reduce((sum, sh) => sum + sh.rows.length, 0);
    if (idx < 2 || rowBudgetUsed + itemRows <= MAX_TOTAL_CACHED_ROWS) {
      boundedSnapshots.push(item);
      rowBudgetUsed += itemRows;
    }
  }

  const nextStore: WorkspaceStore = {
    ...store,
    activeDatasetId: snap.id,
    snapshots: boundedSnapshots,
  };
  saveStore(nextStore);
  return nextStore;
}

function addB2bSnapshotToStore(store: WorkspaceStore, snap: DatasetSnapshot): WorkspaceStore {
  const existing = Array.isArray(store.b2bSnapshots) ? store.b2bSnapshots : [];
  const combined = [snap, ...existing.filter((s) => s.id !== snap.id)].slice(0, MAX_SNAPSHOTS);
  const MAX_TOTAL_CACHED_ROWS = 180000;
  const boundedSnapshots: DatasetSnapshot[] = [];
  let rowBudgetUsed = 0;

  for (let idx = 0; idx < combined.length; idx++) {
    const item = combined[idx];
    const itemRows = item.sheets.reduce((sum, sh) => sum + sh.rows.length, 0);
    if (idx < 2 || rowBudgetUsed + itemRows <= MAX_TOTAL_CACHED_ROWS) {
      boundedSnapshots.push(item);
      rowBudgetUsed += itemRows;
    }
  }

  const nextStore: WorkspaceStore = {
    ...store,
    activeB2bDatasetId: snap.id,
    b2bSnapshots: boundedSnapshots,
  };
  saveStore(nextStore);
  return nextStore;
}

function getOrSeedB2bDataset(store: WorkspaceStore): {
  store: WorkspaceStore;
  activeDataset: DatasetSnapshot;
} {
  const existing = Array.isArray(store.b2bSnapshots) ? store.b2bSnapshots : [];
  const found =
    existing.find((s) => s.id === store.activeB2bDatasetId) ?? existing[0] ?? null;
  if (found) {
    return { store, activeDataset: found };
  }
  const initialB2b = buildB2bSampleDataset();
  const nextStore: WorkspaceStore = {
    ...store,
    activeB2bDatasetId: initialB2b.id,
    b2bSnapshots: [initialB2b],
  };
  saveStore(nextStore);
  return { store: nextStore, activeDataset: initialB2b };
}

function isAllowedExtension(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName || 'reporte.xlsx').replace(/[^\w.\-() ]+/g, '_');
  return base.slice(0, 120) || 'reporte.xlsx';
}

function validateSftpPayload(body: Record<string, unknown>): {
  host: string;
  port: number;
  username: string;
  password: string;
  remotePath: string;
  filePattern: string;
} {
  const host = String(body.host ?? '').trim();
  const port = Number(body.port ?? 22);
  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  const remotePath = String(body.remotePath ?? '/').trim() || '/';
  const filePattern = String(body.filePattern ?? '.xlsx').trim() || '.xlsx';

  if (!host || host.length > 255 || /\s/.test(host)) {
    throw new Error('Ingresa un servidor (Host) válido.');
  }
  const lowerHost = host.toLowerCase();
  if (BLOCKED_HOSTS.has(lowerHost) || lowerHost.startsWith('127.') || lowerHost.startsWith('169.254.')) {
    throw new Error('Host no permitido por política de seguridad de red.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('El puerto SFTP debe ser un número entre 1 y 65535.');
  }
  if (!username || username.length > 128) {
    throw new Error('Ingresa un usuario SFTP válido.');
  }
  if (!password) {
    throw new Error('Ingresa la contraseña SFTP para ejecutar la conexión.');
  }

  return { host, port, username, password, remotePath, filePattern };
}

function formatSftpDiagnostic(err: unknown, host: string, port: number): {
  message: string;
  diagnostic: string;
} {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('ENOTFOUND') || msg.includes('EAI_AGAIN')) {
    return {
      message: `No se pudo resolver el dominio "${host}" desde este servidor.`,
      diagnostic:
        'Si es un servidor interno corporativo (por ejemplo *.int.kn), solo es visible dentro de tu VPN o red local. Usa el puente Python/PowerShell o la sincronización por Gmail.',
    };
  }
  if (msg.includes('ETIMEDOUT') || msg.includes('Timed out') || msg.includes('ECONNREFUSED')) {
    return {
      message: `Tiempo de espera agotado o conexión rechazada en ${host}:${port}.`,
      diagnostic:
        'El firewall corporativo bloquea conexiones entrantes desde la nube o el puerto no corresponde a SFTP (22).',
    };
  }
  if (msg.toLowerCase().includes('authentication') || msg.toLowerCase().includes('all configured')) {
    return {
      message: `Autenticación rechazada por ${host}:${port}.`,
      diagnostic:
        'Verifica el usuario y contraseña, o confirma con TI si la cuenta requiere llave SSH.',
    };
  }
  return {
    message: `Error al conectar con ${host}:${port}: ${msg}`,
    diagnostic: 'Revisa los parámetros de conexión SFTP o utiliza el puente API local.',
  };
}

function matchesPattern(fileName: string, pattern: string): boolean {
  const lowerName = fileName.toLowerCase();
  if (!isAllowedExtension(lowerName)) return false;
  const cleanPattern = pattern.trim().toLowerCase();
  if (!cleanPattern || cleanPattern === '*' || cleanPattern === '*.*') return true;
  if (cleanPattern.startsWith('*.')) {
    return lowerName.endsWith(cleanPattern.slice(1));
  }
  return lowerName.includes(cleanPattern.replaceAll('*', ''));
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 40 * 1024 * 1024 },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, serverTime: new Date().toISOString() });
  });

  // Public read-only dashboard endpoint for all viewers (no admin metadata exposed)
  app.get('/api/dashboard/latest', (_req, res) => {
    const store = loadStore();
    const activeDataset =
      store.snapshots.find((s) => s.id === store.activeDatasetId) ?? store.snapshots[0] ?? null;
    res.json({
      activeDataset,
      history: [],
      automation: {
        hasEnvKey: false,
        hasGeneratedToken: false,
        requiresAuth: true,
      },
      confirmationsOverrides: store.confirmationsOverrides ?? {},
    });
  });

  // Persist manual Unids Confirmations override per date (online database)
  app.post('/api/confirmations-override', (req, res) => {
    const dateKey = String(req.body?.date ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey !== 'default') {
      res.status(400).json({ error: 'Fecha inválida para confirmación manual.' });
      return;
    }
    const rawValue = req.body?.value;
    const store = loadStore();
    const nextOverrides: Record<string, number> = { ...(store.confirmationsOverrides ?? {}) };
    if (rawValue === null || rawValue === undefined || rawValue === '') {
      delete nextOverrides[dateKey];
    } else {
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000_000) {
        res.status(400).json({ error: 'Ingresa una cantidad entera válida entre 0 y 10.000.000.' });
        return;
      }
      nextOverrides[dateKey] = Math.round(parsed);
    }
    const nextStore: WorkspaceStore = {
      ...store,
      confirmationsOverrides: nextOverrides,
    };
    saveStore(nextStore);
    res.json({ ok: true, confirmationsOverrides: nextOverrides });
  });

  // Public B2B dashboard endpoints (stored independently online in workspace-store.json)
  app.get('/api/b2b/latest', (_req, res) => {
    const rawStore = loadStore();
    const { store, activeDataset } = getOrSeedB2bDataset(rawStore);
    res.json({
      activeDataset,
      history: [],
      automation: {
        hasEnvKey: false,
        hasGeneratedToken: false,
        requiresAuth: true,
      },
      confirmationsOverrides: store.b2bConfirmationsOverrides ?? {},
    });
  });

  app.post('/api/b2b/upload', upload.single('file'), (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No se recibió ningún archivo Excel o CSV B2B.' });
        return;
      }
      const safeName = sanitizeFileName(file.originalname);
      if (!isAllowedExtension(safeName)) {
        res.status(400).json({ error: 'Formato no soportado. Usa .xlsx, .xls o .csv.' });
        return;
      }
      const sourceDetail =
        typeof req.body?.sourceDetail === 'string' && req.body.sourceDetail.trim()
          ? req.body.sourceDetail.trim().slice(0, 120)
          : `ADIDAS B2B Excel (${safeName})`;
      const snapshot = parseWorkbookBuffer(file.buffer, safeName, 'upload', sourceDetail);
      const store = loadStore();
      const updated = addB2bSnapshotToStore(store, snapshot);
      res.json({
        activeDataset: snapshot,
        history: [],
        automation: getAutomationStatus(updated),
        confirmationsOverrides: updated.b2bConfirmationsOverrides ?? {},
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'No se pudo procesar el archivo Excel B2B.',
      });
    }
  });

  app.post('/api/b2b/confirmations-override', (req, res) => {
    const dateKey = String(req.body?.date ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey !== 'default') {
      res.status(400).json({ error: 'Fecha inválida para confirmación manual B2B.' });
      return;
    }
    const rawValue = req.body?.value;
    const store = loadStore();
    const nextOverrides: Record<string, number> = {
      ...(store.b2bConfirmationsOverrides ?? {}),
    };
    if (rawValue === null || rawValue === undefined || rawValue === '') {
      delete nextOverrides[dateKey];
    } else {
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000_000) {
        res.status(400).json({ error: 'Ingresa una cantidad entera válida entre 0 y 10.000.000.' });
        return;
      }
      nextOverrides[dateKey] = Math.round(parsed);
    }
    const nextStore: WorkspaceStore = {
      ...store,
      b2bConfirmationsOverrides: nextOverrides,
    };
    saveStore(nextStore);
    res.json({ ok: true, confirmationsOverrides: nextOverrides });
  });

  // Admin auth status
  app.get('/api/admin/status', (req, res) => {
    const store = loadStore();
    const isEnvConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const hasClaimedHash = Boolean(store.adminPasswordHash && store.adminPasswordSalt);
    res.json({
      needsSetup: !isEnvConfigured && !hasClaimedHash,
      isEnvConfigured,
      authenticated: isAdminTokenValid(req),
    });
  });

  // One-time admin password claim (only when ADMIN_PASSCODE is unset and no password exists yet)
  app.post('/api/admin/setup', (req, res) => {
    const store = loadStore();
    if (process.env.ADMIN_PASSCODE?.trim()) {
      res.status(409).json({
        error: 'La clave de administrador ya está configurada en el servidor.',
      });
      return;
    }
    if (store.adminPasswordHash && store.adminPasswordSalt) {
      res.status(409).json({
        error: 'La clave de administrador ya fue registrada. Inicia sesión.',
      });
      return;
    }
    const passcode = String(req.body?.passcode ?? '').trim();
    if (passcode.length < 6) {
      res.status(400).json({
        error: 'La clave de administrador debe tener al menos 6 caracteres.',
      });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
    saveStore({
      ...store,
      adminPasswordSalt: salt,
      adminPasswordHash: hash,
    });
    const token = issueAdminSessionToken();
    res.json({ ok: true, token });
  });

  app.post('/api/admin/login', (req, res) => {
    const store = loadStore();
    const isEnvConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const hasClaimedHash = Boolean(store.adminPasswordHash && store.adminPasswordSalt);
    if (!isEnvConfigured && !hasClaimedHash) {
      res.status(400).json({ error: 'Primero configura una clave de administrador.' });
      return;
    }
    const passcode = String(req.body?.passcode ?? '');
    if (!passcode || !verifyAdminPasscode(passcode, store)) {
      res.status(401).json({ error: 'Clave de administrador incorrecta.' });
      return;
    }
    const token = issueAdminSessionToken();
    res.json({ ok: true, token });
  });

  app.post('/api/admin/google-login', async (req, res) => {
    try {
      const idToken = String(req.body?.idToken ?? '').trim();
      if (!idToken) {
        res.status(400).json({ error: 'Falta el token de Google.' });
        return;
      }
      const verified = await verifyFirebaseAdminIdToken(idToken);
      const token = issueAdminSessionToken();
      res.json({ ok: true, token, email: verified.email });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'No se pudo validar tu cuenta de Google.',
      });
    }
  });

  app.post('/api/admin/logout', (req, res) => {
    const authHeader = req.header('authorization') ?? '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      adminSessions.delete(authHeader.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // Full admin workspace data (history + automation status)
  app.get('/api/admin/workspace', requireAdmin, (_req, res) => {
    const store = loadStore();
    const activeDataset =
      store.snapshots.find((s) => s.id === store.activeDatasetId) ?? store.snapshots[0] ?? null;
    res.json({
      activeDataset,
      history: store.snapshots.map(summarizeSnapshot),
      automation: getAutomationStatus(store),
      confirmationsOverrides: store.confirmationsOverrides ?? {},
    });
  });

  app.get('/api/datasets/:id', requireAdmin, (req, res) => {
    const rawId = req.params.id;
    if (!/^[a-zA-Z0-9_-]+$/.test(rawId)) {
      res.status(400).json({ error: 'Identificador de dataset inválido.' });
      return;
    }
    const store = loadStore();
    const found = store.snapshots.find((s) => s.id === rawId);
    if (!found) {
      res.status(404).json({ error: 'No se encontró el reporte solicitado.' });
      return;
    }
    store.activeDatasetId = found.id;
    saveStore(store);
    res.json({
      activeDataset: found,
      history: store.snapshots.map(summarizeSnapshot),
      automation: getAutomationStatus(store),
    });
  });

  app.delete('/api/datasets/:id', requireAdmin, (req, res) => {
    const rawId = req.params.id;
    if (!/^[a-zA-Z0-9_-]+$/.test(rawId)) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }
    const store = loadStore();
    const remaining = store.snapshots.filter((s) => s.id !== rawId);
    const nextActive =
      store.activeDatasetId === rawId ? remaining[0]?.id ?? null : store.activeDatasetId;
    const nextStore: WorkspaceStore = {
      ...store,
      activeDatasetId: nextActive,
      snapshots: remaining,
    };
    saveStore(nextStore);
    const activeDataset = remaining.find((s) => s.id === nextActive) ?? null;
    res.json({
      activeDataset,
      history: remaining.map(summarizeSnapshot),
      automation: getAutomationStatus(nextStore),
    });
  });

  app.post('/api/sample', requireAdmin, (_req, res) => {
    const store = loadStore();
    const sample = buildLogisticsSampleDataset();
    const updated = addSnapshotToStore(store, sample);
    res.json({
      activeDataset: sample,
      history: updated.snapshots.map(summarizeSnapshot),
      automation: getAutomationStatus(updated),
    });
  });

  app.post('/api/upload', upload.single('file'), (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No se recibió ningún archivo Excel o CSV.' });
        return;
      }
      const safeName = sanitizeFileName(file.originalname);
      if (!isAllowedExtension(safeName)) {
        res.status(400).json({ error: 'Formato no soportado. Usa .xlsx, .xls o .csv.' });
        return;
      }
      const requestedSource = req.body?.source === 'gmail' ? 'gmail' : 'upload';
      const sourceDetail =
        typeof req.body?.sourceDetail === 'string' && req.body.sourceDetail.trim()
          ? req.body.sourceDetail.trim().slice(0, 120)
          : requestedSource === 'gmail'
            ? 'Sincronizado automáticamente'
            : 'Base de datos en línea';
      const snapshot = parseWorkbookBuffer(file.buffer, safeName, requestedSource, sourceDetail);
      const store = loadStore();
      const updated = addSnapshotToStore(store, snapshot);
      res.json({
        activeDataset: snapshot,
        history: updated.snapshots.map(summarizeSnapshot),
        automation: getAutomationStatus(updated),
        confirmationsOverrides: updated.confirmationsOverrides ?? {},
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'No se pudo procesar el archivo Excel.',
      });
    }
  });

  app.post('/api/automation/token', requireAdmin, (_req, res) => {
    const store = loadStore();
    if (process.env.INGEST_API_KEY?.trim()) {
      res.status(409).json({
        error: 'INGEST_API_KEY ya está configurado en las variables de entorno del servidor.',
      });
      return;
    }
    const plainToken = `fsb_${crypto.randomBytes(24).toString('hex')}`;
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(plainToken, salt, 64).toString('hex');
    const nextStore: WorkspaceStore = {
      ...store,
      webhookTokenSalt: salt,
      webhookTokenHash: hash,
    };
    saveStore(nextStore);
    res.json({
      token: plainToken,
      automation: getAutomationStatus(nextStore),
    });
  });

  app.delete('/api/automation/token', requireAdmin, (_req, res) => {
    const store = loadStore();
    const nextStore: WorkspaceStore = {
      ...store,
      webhookTokenSalt: undefined,
      webhookTokenHash: undefined,
    };
    saveStore(nextStore);
    res.json({ automation: getAutomationStatus(nextStore) });
  });

  // Automated Ingestion Endpoint: supports multipart file upload OR JSON rows payload
  app.post('/api/ingest', upload.single('file'), (req, res) => {
    try {
      const store = loadStore();
      const status = getAutomationStatus(store);
      if (status.requiresAuth) {
        const provided = extractBearerOrApiKey(req);
        if (!provided || !verifySecretToken(provided, store)) {
          res.status(401).json({
            error: 'No autorizado. Incluye un token válido en el header "Authorization: Bearer <token>" o "x-api-key".',
          });
          return;
        }
      }

      const ingestSource = req.body?.source === 'gmail' ? 'gmail' : 'api';
      const sourceDetail =
        typeof req.body?.sourceDetail === 'string' && req.body.sourceDetail.trim()
          ? req.body.sourceDetail.trim().slice(0, 120)
          : ingestSource === 'gmail'
            ? 'Gmail automático 24/7'
            : 'Ingesta automática vía API Webhook';

      let snapshot: DatasetSnapshot;
      if (req.file) {
        const safeName = sanitizeFileName(req.file.originalname);
        if (!isAllowedExtension(safeName)) {
          res.status(400).json({ error: 'Formato no soportado. Usa .xlsx, .xls o .csv.' });
          return;
        }
        snapshot = parseWorkbookBuffer(req.file.buffer, safeName, ingestSource, sourceDetail);
      } else if (req.body && Array.isArray(req.body.rows)) {
        const safeName = sanitizeFileName(String(req.body.fileName ?? 'API_Ingest_Report.xlsx'));
        const sheetName = String(req.body.sheetName ?? 'Datos').trim().slice(0, 60) || 'Datos';
        snapshot = buildDatasetFromRows(req.body.rows, safeName, sheetName, ingestSource, sourceDetail);
      } else {
        res.status(400).json({
          error:
            'Envía un archivo Excel en form-data ("file") o un JSON con { "fileName": "...", "rows": [...] }.',
        });
        return;
      }

      const updated = addSnapshotToStore(store, snapshot);
      res.status(201).json({
        ok: true,
        id: snapshot.id,
        fileName: snapshot.fileName,
        uploadedAt: snapshot.uploadedAt,
        sheets: snapshot.sheets.map((s) => ({ name: s.name, rowCount: s.rowCount })),
        historyCount: updated.snapshots.length,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Error al procesar la ingesta API.',
      });
    }
  });

  app.post('/api/sftp/test', requireAdmin, async (req, res) => {
    const sftp = new SftpClient();
    let hostForDiag = '';
    let portForDiag = 22;
    try {
      const cfg = validateSftpPayload((req.body ?? {}) as Record<string, unknown>);
      hostForDiag = cfg.host;
      portForDiag = cfg.port;

      await sftp.connect({
        host: cfg.host,
        port: cfg.port,
        username: cfg.username,
        password: cfg.password,
        readyTimeout: 8000,
        retries: 0,
      });

      const list = await sftp.list(cfg.remotePath);
      const matching: SftpFileEntry[] = list
        .filter((item) => item.type !== 'd' && matchesPattern(item.name, cfg.filePattern))
        .sort((a, b) => b.modifyTime - a.modifyTime)
        .slice(0, 20)
        .map((item) => ({
          name: item.name,
          size: item.size,
          modifyTime: new Date(item.modifyTime).toISOString(),
        }));

      res.json({
        ok: true,
        message: `Conexión SFTP exitosa a ${cfg.host}:${cfg.port}. Se encontraron ${matching.length} archivos Excel/CSV compatibles.`,
        files: matching,
      });
    } catch (err) {
      const diag = formatSftpDiagnostic(err, hostForDiag || 'SFTP', portForDiag);
      res.status(400).json({
        ok: false,
        message: diag.message,
        diagnostic: diag.diagnostic,
      });
    } finally {
      await sftp.end().catch(() => {});
    }
  });

  app.post('/api/sftp/sync', requireAdmin, async (req, res) => {
    const sftp = new SftpClient();
    let hostForDiag = '';
    let portForDiag = 22;
    try {
      const cfg = validateSftpPayload((req.body ?? {}) as Record<string, unknown>);
      hostForDiag = cfg.host;
      portForDiag = cfg.port;

      await sftp.connect({
        host: cfg.host,
        port: cfg.port,
        username: cfg.username,
        password: cfg.password,
        readyTimeout: 8000,
        retries: 0,
      });

      const list = await sftp.list(cfg.remotePath);
      const matching = list
        .filter((item) => item.type !== 'd' && matchesPattern(item.name, cfg.filePattern))
        .sort((a, b) => b.modifyTime - a.modifyTime);

      if (matching.length === 0) {
        res.status(404).json({
          ok: false,
          message: `Conectado a ${cfg.host}, pero no hay archivos .xlsx/.xls/.csv en "${cfg.remotePath}" con el filtro "${cfg.filePattern}".`,
        });
        return;
      }

      const newest = matching[0];
      const remoteFile = path.posix.join(cfg.remotePath, newest.name);
      const rawData = await sftp.get(remoteFile);
      const buffer = Buffer.isBuffer(rawData) ? rawData : Buffer.from(String(rawData));
      const safeName = sanitizeFileName(newest.name);
      const snapshot = parseWorkbookBuffer(
        buffer,
        safeName,
        'sftp',
        `SFTP ${cfg.host}:${cfg.port}${cfg.remotePath}`
      );
      const store = loadStore();
      addSnapshotToStore(store, snapshot);

      res.json({
        ok: true,
        message: `Archivo "${safeName}" sincronizado desde ${cfg.host} y cargado en el dashboard.`,
        dataset: snapshot,
      });
    } catch (err) {
      const diag = formatSftpDiagnostic(err, hostForDiag || 'SFTP', portForDiag);
      res.status(400).json({
        ok: false,
        message: diag.message,
        diagnostic: diag.diagnostic,
      });
    } finally {
      await sftp.end().catch(() => {});
    }
  });

  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message =
      err instanceof Error ? err.message : 'Error interno procesando la solicitud.';
    res.status(400).json({ error: message });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FlowSync BI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
