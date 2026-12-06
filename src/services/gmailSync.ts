import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth } from '../firebase';

export const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];

export const DEFAULT_ALLOWED_GMAIL = 'lozanojeisson757@gmail.com';
export const DEFAULT_BO_SENDER = 'sapbi_donotreply@kuehne-nagel.com';
export const DEFAULT_BO_SUBJECT = 'RESUMEN B2C ECOM';

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  login_hint: DEFAULT_ALLOWED_GMAIL,
  prompt: 'select_account',
});

let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface GmailExcelAttachment {
  messageId: string;
  attachmentId: string;
  filename: string;
  size: number;
  subject: string;
  from: string;
  date: string;
  internalDateMs: number;
}

export interface GmailFilterConfig {
  senderEmail: string;
  subjectExact: string;
  extraQuery: string;
}

export function initGmailAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function signInWithGmail(loginHint?: string): Promise<{
  user: User;
  idToken: string;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    provider.setCustomParameters({
      login_hint: loginHint?.trim() || DEFAULT_ALLOWED_GMAIL,
      prompt: 'select_account',
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('No se obtuvo el token de acceso de Gmail.');
    }
    const idToken = await result.user.getIdToken();
    cachedAccessToken = credential.accessToken;
    return { user: result.user, idToken, accessToken: cachedAccessToken };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'El navegador bloqueó la ventana de Google. Abre la app en una pestaña nueva o permite ventanas emergentes.'
      );
    }
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Cerraste la ventana de Google antes de completar el inicio de sesión.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        'Este dominio no está autorizado para el popup de Google. Puedes usar la pestaña "Automatización -> Gmail 24/7 (Apps Script)".'
      );
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export async function signInGoogleAdmin(loginHint?: string): Promise<{
  user: User;
  idToken: string;
  accessToken: string | null;
}> {
  const res = await signInWithGmail(loginHint);
  return {
    user: res.user,
    idToken: res.idToken,
    accessToken: res.accessToken,
  };
}

export function getCachedGmailToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGmail(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export const ALLOWED_GMAIL_ACCOUNTS = new Set([
  'lozanojeisson757@gmail.com',
  'bjhonrangel@gmail.com',
  'jeissonlozano_11@hotmail.com',
]);

export function isExcelOrCsvFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xlsm') ||
    lower.endsWith('.xlsb') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv')
  );
}

interface GmailPart {
  filename?: string;
  body?: {
    attachmentId?: string;
    size?: number;
  };
  parts?: GmailPart[];
}

function collectAttachmentsFromParts(parts: GmailPart[] | undefined, acc: GmailPart[]) {
  if (!parts) return;
  for (const part of parts) {
    if (part.filename && part.body?.attachmentId && isExcelOrCsvFile(part.filename)) {
      acc.push(part);
    }
    if (part.parts) {
      collectAttachmentsFromParts(part.parts, acc);
    }
  }
}

export function buildStrictGmailQuery(filter: GmailFilterConfig): string {
  const parts: string[] = ['has:attachment'];
  if (filter.senderEmail.trim()) {
    parts.push(`from:${filter.senderEmail.trim()}`);
  }
  if (filter.subjectExact.trim()) {
    const cleanSubject = filter.subjectExact.trim().replaceAll('"', '');
    parts.push(`subject:"${cleanSubject}"`);
  }
  if (filter.extraQuery.trim()) {
    parts.push(filter.extraQuery.trim());
  }
  return parts.join(' ');
}

async function queryGmailMessageRefs(accessToken: string, query: string): Promise<{ id: string }[]> {
  const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
  listUrl.searchParams.set('q', query);
  listUrl.searchParams.set('maxResults', '12');

  const listRes = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (listRes.status === 401) {
    cachedAccessToken = null;
    throw new Error('La sesión de Gmail expiró. Vuelve a iniciar sesión con Google.');
  }
  if (!listRes.ok) {
    const errJson = (await listRes.json().catch(() => null)) as {
      error?: { message?: string; status?: string };
    } | null;
    const googleMsg = errJson?.error?.message?.trim();
    throw new Error(
      googleMsg
        ? `Error de Gmail: ${googleMsg}`
        : `No se pudo consultar la bandeja de Gmail (HTTP ${listRes.status}).`
    );
  }

  const listData = (await listRes.json()) as { messages?: { id: string }[] };
  return listData.messages ?? [];
}

export async function listRecentExcelEmails(
  accessToken: string,
  filter: GmailFilterConfig
): Promise<GmailExcelAttachment[]> {
  const fullQuery = buildStrictGmailQuery(filter);
  let messageRefs = await queryGmailMessageRefs(accessToken, fullQuery);

  // Fallback 1: same subject if forwarded from another address
  if (messageRefs.length === 0 && filter.senderEmail.trim() && filter.subjectExact.trim()) {
    const fallbackBySubject = buildStrictGmailQuery({ ...filter, senderEmail: '' });
    messageRefs = await queryGmailMessageRefs(accessToken, fallbackBySubject);
  }

  // Fallback 2: same SAP sender if subject line changed
  if (messageRefs.length === 0 && filter.senderEmail.trim() && filter.subjectExact.trim()) {
    const fallbackBySender = buildStrictGmailQuery({ ...filter, subjectExact: '' });
    messageRefs = await queryGmailMessageRefs(accessToken, fallbackBySender);
  }

  if (messageRefs.length === 0) return [];

  const details = await Promise.all(
    messageRefs.map(async (ref) => {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!msgRes.ok) return null;
      return msgRes.json();
    })
  );

  const results: GmailExcelAttachment[] = [];
  for (const msg of details) {
    if (!msg) continue;
    const headers: { name: string; value: string }[] = msg.payload?.headers ?? [];
    const getHeader = (name: string) =>
      headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

    const foundParts: GmailPart[] = [];
    if (msg.payload) {
      collectAttachmentsFromParts([msg.payload], foundParts);
    }

    for (const part of foundParts) {
      if (!part.filename || !part.body?.attachmentId) continue;
      results.push({
        messageId: msg.id,
        attachmentId: part.body.attachmentId,
        filename: part.filename,
        size: part.body.size ?? 0,
        subject: getHeader('Subject') || '(Sin asunto)',
        from: getHeader('From') || 'Remitente desconocido',
        date: getHeader('Date') || '',
        internalDateMs: Number(msg.internalDate ?? 0),
      });
    }
  }

  results.sort((a, b) => b.internalDateMs - a.internalDateMs);
  return results;
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function downloadGmailAttachmentAsFile(
  accessToken: string,
  item: GmailExcelAttachment
): Promise<File> {
  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
      item.messageId
    )}/attachments/${encodeURIComponent(item.attachmentId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('La sesión de Gmail expiró. Vuelve a iniciar sesión con Google.');
  }
  if (!res.ok) {
    throw new Error(`No se pudo descargar el adjunto "${item.filename}".`);
  }
  const data = (await res.json()) as { data?: string };
  if (!data.data) {
    throw new Error('El adjunto recibido desde Gmail está vacío.');
  }
  const bytes = base64UrlToUint8Array(data.data);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new File([buffer], item.filename, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
