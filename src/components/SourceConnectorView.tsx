import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  FolderSync,
  LogOut,
  Mail,
  RefreshCw,
  Server,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  ALLOWED_GMAIL_ACCOUNTS,
  buildStrictGmailQuery,
  DEFAULT_ALLOWED_GMAIL,
  downloadGmailAttachmentAsFile,
  getCachedGmailToken,
  initGmailAuth,
  listRecentExcelEmails,
  signInWithGmail,
  signOutGmail,
  type GmailExcelAttachment,
  type GmailFilterConfig,
} from '../services/gmailSync';
import { publishBoardToFirestore } from '../firebase';
import type { DashboardLatestResponse, SftpSyncResult } from '../types/dashboard';

interface SourceConnectorViewProps {
  adminToken: string;
  onDatasetUpdated: (payload: DashboardLatestResponse) => void;
  onGoToAutomation: () => void;
  onLoadSample: () => Promise<void>;
  gmailAutoSyncMin: number;
  onChangeGmailAutoSyncMin: (minutes: number) => void;
  gmailFilter: GmailFilterConfig;
  onChangeGmailFilter: (filter: GmailFilterConfig) => void;
  allowedGmailAccount: string;
  onChangeAllowedGmailAccount: (email: string) => void;
}

export function SourceConnectorView({
  adminToken,
  onDatasetUpdated,
  onGoToAutomation,
  onLoadSample,
  gmailAutoSyncMin,
  onChangeGmailAutoSyncMin,
  gmailFilter,
  onChangeGmailFilter,
  allowedGmailAccount,
  onChangeAllowedGmailAccount,
}: SourceConnectorViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Gmail integration state
  const [gmailUser, setGmailUser] = useState<User | null>(null);
  const [gmailToken, setGmailToken] = useState<string | null>(() => getCachedGmailToken());
  const [isSigningInGmail, setIsSigningInGmail] = useState(false);
  const [isLoadingEmails, setIsLoadingEmails] = useState(false);
  const [isSyncingGmailFile, setIsSyncingGmailFile] = useState(false);
  const [gmailAttachments, setGmailAttachments] = useState<GmailExcelAttachment[]>([]);
  const [gmailMessage, setGmailMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // SFTP form state
  const [showXmlImport, setShowXmlImport] = useState(false);
  const [xmlText, setXmlText] = useState('');
  const [host, setHost] = useState('ftpint.int.kn');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('ediknlfd');
  const [password, setPassword] = useState('');
  const [remotePath, setRemotePath] = useState('/');
  const [filePattern, setFilePattern] = useState('*.xlsx');
  const [isTestingSftp, setIsTestingSftp] = useState(false);
  const [isSyncingSftp, setIsSyncingSftp] = useState(false);
  const [sftpResult, setSftpResult] = useState<SftpSyncResult | null>(null);

  useEffect(() => {
    const unsub = initGmailAuth(
      (user, token) => {
        setGmailUser(user);
        setGmailToken(token);
      },
      () => {
        setGmailUser(null);
        setGmailToken(null);
      }
    );
    return () => unsub();
  }, []);

  const fetchGmailMessages = async (token: string, filter: GmailFilterConfig) => {
    setIsLoadingEmails(true);
    setGmailMessage(null);
    try {
      const items = await listRecentExcelEmails(token, filter);
      setGmailAttachments(items);
      if (items.length === 0) {
        setGmailMessage({
          type: 'error',
          text: 'No se encontraron correos con esa combinación de remitente/asunto y archivo Excel adjunto.',
        });
      }
    } catch (err) {
      setGmailMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo consultar Gmail.',
      });
    } finally {
      setIsLoadingEmails(false);
    }
  };

  const handleGmailLogin = async () => {
    setIsSigningInGmail(true);
    setGmailMessage(null);
    try {
      const { user, accessToken } = await signInWithGmail(allowedGmailAccount);
      const signedEmail = (user.email ?? '').trim().toLowerCase();
      const expected = allowedGmailAccount.trim().toLowerCase();
      const isAllowed =
        !expected || signedEmail === expected || ALLOWED_GMAIL_ACCOUNTS.has(signedEmail);
      if (!isAllowed) {
        await signOutGmail();
        setGmailUser(null);
        setGmailToken(null);
        setGmailAttachments([]);
        setGmailMessage({
          type: 'error',
          text: `Iniciaste sesión con "${user.email}", pero configuraste leer únicamente "${allowedGmailAccount}". Vuelve a iniciar sesión seleccionando ${allowedGmailAccount}.`,
        });
        return;
      }
      setGmailUser(user);
      setGmailToken(accessToken);
      await fetchGmailMessages(accessToken, gmailFilter);
    } catch (err) {
      setGmailMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.',
      });
    } finally {
      setIsSigningInGmail(false);
    }
  };

  const handleGmailSignOut = async () => {
    await signOutGmail();
    setGmailUser(null);
    setGmailToken(null);
    setGmailAttachments([]);
    setGmailMessage(null);
  };

  const handleImportGmailAttachment = async (item: GmailExcelAttachment) => {
    const token = gmailToken ?? getCachedGmailToken();
    if (!token) {
      setGmailMessage({
        type: 'error',
        text: 'Tu sesión de Gmail expiró. Vuelve a iniciar sesión con Google.',
      });
      return;
    }

    setIsSyncingGmailFile(true);
    setGmailMessage(null);
    try {
      const file = await downloadGmailAttachmentAsFile(token, item);
      const formData = new FormData();
      formData.append('file', file);
      formData.append('source', 'gmail');
      formData.append('sourceDetail', `Gmail (${gmailUser?.email || DEFAULT_ALLOWED_GMAIL}): ${item.subject}`);

      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: formData,
      });
      const data = (await res.json()) as DashboardLatestResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo procesar el archivo de Gmail.');
      }
      onDatasetUpdated(data);
      let cloudSuffix = '';
      if (data.activeDataset) {
        const cloudRes = await publishBoardToFirestore(data.activeDataset);
        if (cloudRes.synced) {
          cloudSuffix = ' y guardado en línea en Firestore.';
        }
      }
      setGmailMessage({
        type: 'success',
        text: `Archivo "${item.filename}" importado desde ${gmailUser?.email || DEFAULT_ALLOWED_GMAIL}${cloudSuffix}`,
      });
    } catch (err) {
      setGmailMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error importando adjunto desde Gmail.',
      });
    } finally {
      setIsSyncingGmailFile(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setIsUploading(true);
    setUploadFeedback(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: formData,
      });
      const data = (await res.json()) as DashboardLatestResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Error al procesar el archivo Excel.');
      }
      let cloudNote = '';
      if (data.activeDataset) {
        const cloudRes = await publishBoardToFirestore(data.activeDataset);
        cloudNote = cloudRes.synced
          ? ' Sincronizado en línea con Firestore.'
          : ' (Inicia sesión con Google arriba si deseas respaldarlo también en la nube).';
      }
      setUploadFeedback({
        type: 'success',
        text: `Archivo "${file.name}" cargado correctamente.${cloudNote} Abriendo Dashboard...`,
      });
      onDatasetUpdated(data);
    } catch (err) {
      setUploadFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error inesperado al subir archivo.',
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleParseFilezillaXml = () => {
    const getTag = (tag: string) => {
      const match = xmlText.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
      return match ? match[1].trim() : '';
    };

    const parsedHost = getTag('Host');
    const parsedPort = getTag('Port');
    const parsedUser = getTag('User');
    const parsedProtocol = getTag('Protocol');

    if (parsedHost) setHost(parsedHost);
    if (parsedPort) setPort(parsedPort);
    if (parsedUser) setUsername(parsedUser);

    if (parsedHost || parsedUser) {
      setShowXmlImport(false);
      setSftpResult({
        ok: true,
        message: `Configuración XML leída (${parsedHost || host}:${parsedPort || port}, Protocolo ${parsedProtocol === '1' ? 'SFTP' : parsedProtocol || 'SFTP'}). Ingresa tu contraseña para ejecutar la prueba.`,
      });
    } else {
      setSftpResult({
        ok: false,
        message: 'No se encontraron etiquetas <Host> o <User> en el XML pegado.',
      });
    }
  };

  const runSftpAction = async (mode: 'test' | 'sync') => {
    if (mode === 'test') setIsTestingSftp(true);
    else setIsSyncingSftp(true);
    setSftpResult(null);

    try {
      const res = await fetch(mode === 'test' ? '/api/sftp/test' : '/api/sftp/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          host,
          port: Number(port) || 22,
          username,
          password,
          remotePath,
          filePattern,
        }),
      });
      const data = (await res.json()) as SftpSyncResult;
      setSftpResult(data);
      if (data.ok && mode === 'sync') {
        const latestRes = await fetch('/api/admin/workspace', {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        if (latestRes.ok) {
          const latestPayload = (await latestRes.json()) as DashboardLatestResponse;
          if (latestPayload.activeDataset) {
            await publishBoardToFirestore(latestPayload.activeDataset).catch(() => {});
          }
          onDatasetUpdated(latestPayload);
        }
      }
    } catch (err) {
      setSftpResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Error de red al contactar el backend.',
      });
    } finally {
      setIsTestingSftp(false);
      setIsSyncingSftp(false);
    }
  };

  const strictQueryPreview = buildStrictGmailQuery(gmailFilter);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Conectar fuente de Excel (Gmail exclusivo o carga directa)
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Configurado para leer únicamente el reporte <span className="font-mono text-slate-700">RESUMEN B2C ECOM</span> enviado por BusinessObjects a <span className="font-mono text-slate-700">{allowedGmailAccount}</span>.
        </p>
      </div>

      {/* Panel 0: Gmail Automatic Sync */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.03, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2">
              <Mail className="w-5 h-5 text-[#003366]" />
              <h2 className="text-base font-semibold text-slate-900">
                Sincronización exclusiva desde Gmail ({allowedGmailAccount})
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              En tu configuración de destinos de BusinessObjects (<span className="font-mono">Para:</span> o <span className="font-mono">CC:</span>), incluye <strong className="text-slate-700">{allowedGmailAccount}</strong>. La app filtrará estrictamente por remitente y asunto para ignorar el resto de tu bandeja.
            </p>
          </div>

          {!gmailToken ? (
            <button
              type="button"
              disabled={isSigningInGmail}
              onClick={() => void handleGmailLogin()}
              className="inline-flex items-center gap-3 px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-md shadow-2xs text-sm font-medium text-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-4 h-4 shrink-0"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>
                {isSigningInGmail
                  ? 'Conectando...'
                  : `Sign in with Google (${allowedGmailAccount})`}
              </span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                Conectado: <strong>{gmailUser?.email}</strong>
              </span>
              <button
                type="button"
                onClick={() => void handleGmailSignOut()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
              >
                <LogOut className="w-3.5 h-3.5" />
                Desconectar
              </button>
            </div>
          )}
        </div>

        {/* Strict Gmail Filter Config (visible both before & after login) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Cuenta Gmail autorizada
            </label>
            <input
              type="email"
              value={allowedGmailAccount}
              onChange={(e) => onChangeAllowedGmailAccount(e.target.value)}
              className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Solo de remitente (De:)
            </label>
            <input
              type="text"
              value={gmailFilter.senderEmail}
              onChange={(e) =>
                onChangeGmailFilter({ ...gmailFilter, senderEmail: e.target.value })
              }
              placeholder="sapbi_donotreply@kuehne-nagel.com"
              className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Solo asunto exacto (Asunto:)
            </label>
            <input
              type="text"
              value={gmailFilter.subjectExact}
              onChange={(e) =>
                onChangeGmailFilter({ ...gmailFilter, subjectExact: e.target.value })
              }
              placeholder="RESUMEN B2C ECOM"
              className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Auto-sincronizar Gmail
            </label>
            <select
              value={gmailAutoSyncMin}
              onChange={(e) => onChangeGmailAutoSyncMin(Number(e.target.value))}
              className="w-full text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
            >
              <option value={0}>Manual</option>
              <option value={1}>Cada 1 min</option>
              <option value={5}>Cada 5 min</option>
              <option value={15}>Cada 15 min</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-xs">
          <div className="min-w-0 truncate text-slate-600">
            Consulta aplicada en Gmail:{' '}
            <code className="font-mono text-slate-900">{strictQueryPreview}</code>
          </div>
          {gmailToken && (
            <button
              type="button"
              disabled={isLoadingEmails}
              onClick={() => void fetchGmailMessages(gmailToken, gmailFilter)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#003366] hover:bg-[#00244d] rounded-md whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingEmails ? 'animate-spin' : ''}`}
              />
              Buscar reporte ahora
            </button>
          )}
        </div>

        {gmailToken && gmailAttachments.length > 0 && (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2.5">Archivo adjunto</th>
                  <th className="px-4 py-2.5">Asunto / Remitente</th>
                  <th className="px-4 py-2.5 text-right">Tamaño</th>
                  <th className="px-4 py-2.5 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gmailAttachments.map((att) => (
                  <tr
                    key={`${att.messageId}-${att.attachmentId}`}
                    className="hover:bg-slate-50"
                  >
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-900">
                      {att.filename}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">
                      <div className="font-medium truncate max-w-md">{att.subject}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-md">
                        {att.from} · {att.date}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {Math.max(1, Math.round(att.size / 1024))} KB
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={isSyncingGmailFile}
                        onClick={() => void handleImportGmailAttachment(att)}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#003366] hover:bg-[#00244d] rounded-md disabled:opacity-50"
                      >
                        {isSyncingGmailFile ? 'Cargando...' : 'Cargar al Dashboard'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {gmailMessage && (
          <div
            className={`flex items-start gap-2.5 p-3.5 rounded-lg border text-xs ${
              gmailMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {gmailMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            )}
            <span>{gmailMessage.text}</span>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            La auto-sincronización de arriba actualiza cada {gmailAutoSyncMin || 5} min mientras esta pestaña esté abierta. ¿Quieres que se actualice 24/7 incluso con tu PC apagado?
          </span>
          <button
            type="button"
            onClick={onGoToAutomation}
            className="font-semibold text-[#003366] hover:underline whitespace-nowrap"
          >
            Configurar Gmail 24/7 (Apps Script) →
          </button>
        </div>
      </motion.section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Panel 1: Direct Excel Upload */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Carga directa de Excel (.xlsx, .xlsm, .xls, .csv)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Sube el Excel de 3 hojas de ADIDAS exportado por BusinessObjects para analizarlo al instante.
              </p>
            </div>
            <FileSpreadsheet className="w-5 h-5 text-[#003366] shrink-0" />
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFileUpload(file);
            }}
            className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
              isDragging
                ? 'border-[#003366] bg-blue-50/50'
                : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
            }`}
          >
            <Upload className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-800 mt-3">
              Arrastra tu archivo Excel aquí
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Reconoce automáticamente Hoja 1 (Working Day), Hoja 2 (Cabecera) y Hoja 3 (Cancelaciones)
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xlsm,.xlsb,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileUpload(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#003366] hover:bg-[#00244d] rounded-lg transition-colors disabled:opacity-50"
            >
              {isUploading ? 'Procesando archivo...' : 'Seleccionar archivo Excel'}
            </button>
          </div>

          {uploadFeedback && (
            <div
              className={`flex items-start gap-2.5 p-3.5 rounded-lg border text-xs ${
                uploadFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {uploadFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <span>{uploadFeedback.text}</span>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              ¿Quieres restaurar los datos de muestra?
            </span>
            <button
              type="button"
              onClick={() => void onLoadSample()}
              className="text-xs font-medium text-[#003366] hover:underline whitespace-nowrap"
            >
              Restaurar plantilla RESUMEN B2C ECOM
            </button>
          </div>
        </motion.section>

        {/* Panel 2: Direct SFTP Connector */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0.13, ease: [0.16, 1, 0.3, 1] }}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Conector SFTP directo (Red corporativa / VPN)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Conecta por SFTP (puerto 22) cuando ejecutes esta app dentro de tu red local.
              </p>
            </div>
            <Server className="w-5 h-5 text-slate-700 shrink-0" />
          </div>

          <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
            <span className="text-xs text-slate-600">
              ¿Tienes el XML de FileZilla?
            </span>
            <button
              type="button"
              onClick={() => setShowXmlImport((v) => !v)}
              className="text-xs font-medium text-[#003366] hover:underline"
            >
              {showXmlImport ? 'Cerrar importador' : 'Pegar XML de FileZilla'}
            </button>
          </div>

          {showXmlImport && (
            <div className="space-y-2 p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <textarea
                rows={4}
                value={xmlText}
                onChange={(e) => setXmlText(e.target.value)}
                placeholder="<Server><Host>ftpint.int.kn</Host><Port>22</Port><Protocol>1</Protocol><User>ediknlfd</User>...</Server>"
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <button
                type="button"
                onClick={handleParseFilezillaXml}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
              >
                Extraer datos del XML (sin guardar clave)
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Servidor (Host)
              </label>
              <input
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Puerto SFTP
              </label>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Usuario
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Contraseña (solo en memoria)
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Carpeta remota en SFTP
              </label>
              <input
                type="text"
                value={remotePath}
                onChange={(e) => setRemotePath(e.target.value)}
                placeholder="/outbound"
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Filtro de archivo
              </label>
              <input
                type="text"
                value={filePattern}
                onChange={(e) => setFilePattern(e.target.value)}
                placeholder="*.xlsx"
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={isTestingSftp || isSyncingSftp}
              onClick={() => void runSftpAction('test')}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50"
            >
              {isTestingSftp ? 'Probando...' : 'Probar conexión SFTP'}
            </button>
            <button
              type="button"
              disabled={isTestingSftp || isSyncingSftp}
              onClick={() => void runSftpAction('sync')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50"
            >
              <FolderSync className="w-3.5 h-3.5" />
              {isSyncingSftp ? 'Sincronizando...' : 'Traer último Excel'}
            </button>
          </div>

          {sftpResult && (
            <div
              className={`p-3.5 rounded-lg border text-xs space-y-2 ${
                sftpResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              <div className="font-medium">{sftpResult.message}</div>
              {sftpResult.diagnostic && (
                <p className="text-amber-900 leading-relaxed">
                  {sftpResult.diagnostic}
                </p>
              )}
              {!sftpResult.ok && (
                <button
                  type="button"
                  onClick={onGoToAutomation}
                  className="text-xs font-semibold text-[#003366] hover:underline"
                >
                  Ir al puente automático Python / PowerShell →
                </button>
              )}
            </div>
          )}
        </motion.section>
      </div>
    </div>
  );
}
