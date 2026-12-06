import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  ALLOWED_GMAIL_ACCOUNTS,
  DEFAULT_ALLOWED_GMAIL,
  downloadGmailAttachmentAsFile,
  getCachedGmailToken,
  initGmailAuth,
  listRecentExcelEmails,
  signInGoogleAdmin,
  signInWithGmail,
  signOutGmail,
  type GmailExcelAttachment,
  type GmailFilterConfig,
} from '../services/gmailSync';
import { publishBoardToFirestore } from '../firebase';
import type { DashboardLatestResponse } from '../types/dashboard';

interface AdminAccessModalProps {
  open: boolean;
  adminToken: string | null;
  pendingLocalFileName?: string | null;
  onClose: () => void;
  onAuthenticated: (token: string) => void;
  onDatasetUpdated: (payload: DashboardLatestResponse) => void;
  onQuickUploadFile?: (file: File) => Promise<void>;
  onOpenFullPanel: () => void;
  allowedGmailAccount: string;
  gmailFilter: GmailFilterConfig;
  gmailAutoSyncMin: number;
  onChangeGmailAutoSyncMin: (minutes: number) => void;
  onSyncSuccessKey: (key: string) => void;
}

export function AdminAccessModal({
  open,
  adminToken,
  pendingLocalFileName = null,
  onClose,
  onAuthenticated,
  onDatasetUpdated,
  onQuickUploadFile,
  onOpenFullPanel,
  allowedGmailAccount,
  gmailFilter,
  gmailAutoSyncMin,
  onChangeGmailAutoSyncMin,
  onSyncSuccessKey,
}: AdminAccessModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const [needsSetup, setNeedsSetup] = useState<boolean>(false);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(true);
  const [passcode, setPasscode] = useState<string>('');
  const [confirmPasscode, setConfirmPasscode] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [googleUnlocking, setGoogleUnlocking] = useState<boolean>(false);
  const [isUploadingManual, setIsUploadingManual] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  // Quick Gmail sync states inside the modal
  const [gmailUser, setGmailUser] = useState<User | null>(null);
  const [gmailToken, setGmailToken] = useState<string | null>(() => getCachedGmailToken());
  const [isSyncingGmail, setIsSyncingGmail] = useState<boolean>(false);
  const [attachments, setAttachments] = useState<GmailExcelAttachment[]>([]);
  const [gmailStatus, setGmailStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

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

  useEffect(() => {
    if (!open || adminToken) return;
    setLoadingStatus(true);
    setError('');
    setPasscode('');
    setConfirmPasscode('');
    fetch('/api/admin/status')
      .then((res) => res.json())
      .then((data) => {
        setNeedsSetup(Boolean(data.needsSetup));
      })
      .catch(() => {
        setError('No se pudo verificar el estado de administración.');
      })
      .finally(() => setLoadingStatus(false));
  }, [open, adminToken]);

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (needsSetup && passcode !== confirmPasscode) {
      setError('Las claves ingresadas no coinciden.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/admin/setup' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo validar la clave.');
      }
      onAuthenticated(data.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de autenticación.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleAdminUnlock = async () => {
    setError('');
    setGmailStatus(null);
    setGoogleUnlocking(true);
    try {
      const { user, idToken, accessToken } = await signInGoogleAdmin(allowedGmailAccount);
      const signedEmail = (user.email ?? '').trim().toLowerCase();
      const expected = allowedGmailAccount.trim().toLowerCase();
      const isAllowed =
        !expected || signedEmail === expected || ALLOWED_GMAIL_ACCOUNTS.has(signedEmail);
      if (!isAllowed) {
        await signOutGmail();
        setGmailUser(null);
        setGmailToken(null);
        setAttachments([]);
        throw new Error(
          `Iniciaste sesión con "${user.email}", pero este panel está vinculado a "${allowedGmailAccount}".`
        );
      }

      const res = await fetch('/api/admin/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'No se pudo desbloquear con Google.');
      }

      setGmailUser(user);
      if (accessToken) setGmailToken(accessToken);
      onAuthenticated(data.token);

      if (accessToken && !pendingLocalFileName) {
        setIsSyncingGmail(true);
        try {
          const items = await listRecentExcelEmails(accessToken, gmailFilter);
          setAttachments(items);
          if (items.length === 0) {
            setGmailStatus({
              type: 'error',
              text: `Conectado a ${user.email || allowedGmailAccount}, pero no se encontró ningún correo con asunto "${gmailFilter.subjectExact}" y adjunto Excel.`,
            });
          } else {
            await uploadAttachment(
              accessToken,
              data.token,
              items[0],
              user.email || allowedGmailAccount
            );
          }
        } catch (syncErr) {
          setGmailStatus({
            type: 'error',
            text:
              syncErr instanceof Error
                ? syncErr.message
                : 'Conectado con Google, pero falló la descarga automática desde Gmail.',
          });
        } finally {
          setIsSyncingGmail(false);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión con Google.');
    } finally {
      setGoogleUnlocking(false);
    }
  };

  const handleManualFileUpload = async (file: File) => {
    if (!adminToken) return;
    setIsUploadingManual(true);
    setGmailStatus(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('source', 'upload');
      formData.append('sourceDetail', `Carga manual (${file.name})`);

      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: formData,
      });
      const data = (await res.json()) as DashboardLatestResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo procesar el archivo Excel.');
      }
      onDatasetUpdated(data);

      let cloudNote = '';
      if (data.activeDataset) {
        const cloudRes = await publishBoardToFirestore(data.activeDataset);
        cloudNote = cloudRes.synced ? ' y sincronizado en línea en la base de datos.' : '.';
      }
      setGmailStatus({
        type: 'success',
        text: `Excel "${file.name}" cargado en el Dashboard${cloudNote}`,
      });
      window.setTimeout(() => {
        onClose();
      }, 650);
    } catch (err) {
      setGmailStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error cargando el archivo Excel.',
      });
    } finally {
      setIsUploadingManual(false);
    }
  };

  const uploadAttachment = async (
    token: string,
    activeAdminToken: string,
    item: GmailExcelAttachment,
    userEmail: string
  ) => {
    const file = await downloadGmailAttachmentAsFile(token, item);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('source', 'gmail');
    formData.append('sourceDetail', `Gmail (${userEmail}): ${item.subject}`);

    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${activeAdminToken}` },
      body: formData,
    });
    const data = (await res.json()) as DashboardLatestResponse & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'No se pudo procesar el Excel desde Gmail.');
    }
    onSyncSuccessKey(`${item.messageId}:${item.attachmentId}`);
    onDatasetUpdated(data);

    let cloudNote = '';
    if (data.activeDataset) {
      const cloudRes = await publishBoardToFirestore(data.activeDataset);
      cloudNote = cloudRes.synced
        ? ' y quedó guardado en línea en la base de datos.'
        : '.';
    }

    setGmailStatus({
      type: 'success',
      text: `¡Listo! Se cargó "${item.filename}" desde ${userEmail}${cloudNote}`,
    });
  };

  const handleConnectAndSyncLatest = async () => {
    if (!adminToken) return;
    setIsSyncingGmail(true);
    setGmailStatus(null);
    try {
      let activeToken = gmailToken ?? getCachedGmailToken();
      let activeEmail = gmailUser?.email || allowedGmailAccount;

      if (!activeToken) {
        const result = await signInWithGmail(allowedGmailAccount);
        const signedEmail = (result.user.email ?? '').trim().toLowerCase();
        const expected = allowedGmailAccount.trim().toLowerCase();
        const isAllowed =
          !expected || signedEmail === expected || ALLOWED_GMAIL_ACCOUNTS.has(signedEmail);
        if (!isAllowed) {
          await signOutGmail();
          setGmailUser(null);
          setGmailToken(null);
          setAttachments([]);
          throw new Error(
            `Iniciaste sesión con "${result.user.email}", pero este panel está restringido a "${allowedGmailAccount}".`
          );
        }
        activeToken = result.accessToken;
        activeEmail = result.user.email || allowedGmailAccount;
        setGmailUser(result.user);
        setGmailToken(activeToken);
      }

      const items = await listRecentExcelEmails(activeToken, gmailFilter);
      setAttachments(items);
      if (items.length === 0) {
        setGmailStatus({
          type: 'error',
          text: `Conectado a ${activeEmail}, pero no se encontraron correos de "${gmailFilter.senderEmail}" con asunto "${gmailFilter.subjectExact}" y adjunto Excel.`,
        });
        return;
      }

      await uploadAttachment(activeToken, adminToken, items[0], activeEmail);
    } catch (err) {
      setGmailStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo conectar con Gmail.',
      });
    } finally {
      setIsSyncingGmail(false);
    }
  };

  const handleLoadSpecificAttachment = async (item: GmailExcelAttachment) => {
    const token = gmailToken ?? getCachedGmailToken();
    if (!token || !adminToken) return;
    setIsSyncingGmail(true);
    setGmailStatus(null);
    try {
      await uploadAttachment(
        token,
        adminToken,
        item,
        gmailUser?.email || DEFAULT_ALLOWED_GMAIL
      );
    } catch (err) {
      setGmailStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error cargando el adjunto.',
      });
    } finally {
      setIsSyncingGmail(false);
    }
  };

  const handleGmailDisconnect = async () => {
    await signOutGmail();
    setGmailUser(null);
    setGmailToken(null);
    setAttachments([]);
    setGmailStatus(null);
  };

  const modalBody = open ? (
    <motion.div
      key="admin-modal-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="bg-[#06213E] text-white px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              {adminToken ? (
                <Mail className="w-4 h-4 text-sky-200" />
              ) : (
                <Lock className="w-4 h-4 text-sky-200" />
              )}
            </div>
            <div>
              <h2 className="font-display text-base font-semibold tracking-tight">
                {adminToken
                  ? 'Publicar Excel y administrar Dashboard'
                  : needsSetup
                    ? 'Crear clave de administrador'
                    : 'Publicar en línea y actualizar'}
              </h2>
              <p className="text-xs text-sky-200/80 mt-0.5">
                {adminToken
                  ? 'Sube tu archivo Excel ADIDAS para actualizar en línea.'
                  : needsSetup
                    ? 'Carga tu Excel al instante o crea una clave local sin Google.'
                    : 'Sube tu Excel al instante o desbloquea con tu clave.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-white/70 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6">
          {!adminToken ? (
            loadingStatus ? (
              <div className="py-6 text-center text-xs text-slate-500">
                Verificando acceso...
              </div>
            ) : (
              <div className="space-y-4">
                {pendingLocalFileName && (
                  <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 text-xs text-amber-950 space-y-1">
                    <div className="font-bold text-[#062E5D]">
                      Publicar Excel en línea: <span className="font-mono">{pendingLocalFileName}</span>
                    </div>
                    <p className="text-[11px] text-amber-900">
                      Desbloquea abajo con tu <strong>clave de administrador (sin Google)</strong> para guardarlo en este servidor, o con <strong>Google</strong> para sincronizarlo también en la nube (Firestore).
                    </p>
                  </div>
                )}

                {onQuickUploadFile && (
                  <div className="bg-sky-50/80 border border-dashed border-[#003366]/40 rounded-xl p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        Cargar Excel sin iniciar sesión
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Analiza tu archivo ADIDAS (.xlsx / .csv) directo en el navegador, sin cuenta de Google.
                      </div>
                    </div>
                    <input
                      ref={localFileInputRef}
                      type="file"
                      accept=".xlsx,.xlsm,.xlsb,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setIsUploadingManual(true);
                          void onQuickUploadFile(file)
                            .then(() => onClose())
                            .catch((err) =>
                              setError(
                                err instanceof Error
                                  ? err.message
                                  : 'No se pudo procesar el Excel.'
                              )
                            )
                            .finally(() => setIsUploadingManual(false));
                        }
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={isUploadingManual}
                      onClick={() => localFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#003366] hover:bg-[#00244d] rounded-lg shrink-0 transition-colors disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {isUploadingManual ? 'Cargando...' : 'Elegir Excel'}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={googleUnlocking || submitting}
                  onClick={() => void handleGoogleAdminUnlock()}
                  className="w-full inline-flex items-center justify-center gap-3 px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl shadow-2xs text-sm font-medium text-slate-800 transition-colors disabled:opacity-50"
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
                    {googleUnlocking
                      ? 'Validando acceso en la nube...'
                      : 'Publicar en la nube con Google (Opcional)'}
                  </span>
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-slate-200" />
                  <span className="shrink mx-3 text-[11px] text-slate-400">
                    o desbloquea sin Google con tu clave
                  </span>
                  <div className="flex-grow border-t border-slate-200" />
                </div>

                <form onSubmit={(e) => void handleAdminSubmit(e)} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      {needsSetup ? 'Nueva clave (mínimo 6 caracteres)' : 'Clave de administrador'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={needsSetup ? 6 : 1}
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="••••••••"
                      className="w-full text-sm border border-slate-300 rounded-xl px-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-[#003366]"
                    />
                  </div>

                  {needsSetup && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Confirmar clave
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={confirmPasscode}
                        onChange={(e) => setConfirmPasscode(e.target.value)}
                        placeholder="••••••••"
                        className="w-full text-sm border border-slate-300 rounded-xl px-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-[#003366]"
                      />
                    </div>
                  )}

                  {error && (
                    <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                      {error}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={submitting || googleUnlocking}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#003366] hover:bg-[#00244d] rounded-xl disabled:opacity-50"
                    >
                      {submitting
                        ? 'Verificando...'
                        : needsSetup
                          ? 'Guardar y continuar'
                          : 'Desbloquear'}
                    </button>
                  </div>
                </form>
              </div>
            )
          ) : (
            <div className="space-y-4">
              {/* Filter summary */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Filtro automático activo</span>
                  {gmailToken && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {gmailUser?.email}
                    </span>
                  )}
                </div>
                <p className="text-slate-600">
                  De: <span className="font-mono text-slate-900">{gmailFilter.senderEmail}</span> · Asunto:{' '}
                  <span className="font-mono text-slate-900">{gmailFilter.subjectExact}</span>
                </p>
              </div>

              {/* Primary 1-click Google Sign-In & Sync action */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={isSyncingGmail}
                  onClick={() => void handleConnectAndSyncLatest()}
                  className="flex-1 inline-flex items-center justify-center gap-3 px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl shadow-2xs text-sm font-medium text-slate-800 transition-colors disabled:opacity-50"
                >
                  {!gmailToken ? (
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
                  ) : (
                    <RefreshCw
                      className={`w-4 h-4 text-[#003366] shrink-0 ${
                        isSyncingGmail ? 'animate-spin' : ''
                      }`}
                    />
                  )}
                  <span>
                    {isSyncingGmail
                      ? 'Conectando y trayendo Excel...'
                      : gmailToken
                        ? 'Traer último Excel de Gmail ahora'
                        : `Sign in with Google (${allowedGmailAccount})`}
                  </span>
                </button>

                {gmailToken && (
                  <button
                    type="button"
                    onClick={() => void handleGmailDisconnect()}
                    title="Desconectar Gmail"
                    className="p-2.5 text-slate-600 hover:text-slate-900 border border-slate-200 hover:bg-slate-50 rounded-xl"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Direct 1-click manual Excel upload */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file && !isUploadingManual && !isSyncingGmail) {
                    void handleManualFileUpload(file);
                  }
                }}
                className="bg-sky-50/70 border border-dashed border-[#003366]/40 rounded-xl p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900">
                    Cargar Excel ADIDAS manualmente (.xlsx / .csv)
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Arrastra o selecciona tu archivo de BusinessObjects para actualizar el Dashboard al instante.
                  </div>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xlsm,.xlsb,.xls,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleManualFileUpload(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isUploadingManual || isSyncingGmail}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#003366] hover:bg-[#00244d] rounded-lg shrink-0 transition-colors disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {isUploadingManual ? 'Analizando Excel...' : 'Subir Excel'}
                </button>
              </div>

              {/* Auto-sync interval selector */}
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-600">
                  Actualización automática (con sesión abierta):
                </span>
                <select
                  value={gmailAutoSyncMin}
                  onChange={(e) => onChangeGmailAutoSyncMin(Number(e.target.value))}
                  className="text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                >
                  <option value={0}>Solo manual</option>
                  <option value={1}>Cada 1 minuto</option>
                  <option value={5}>Cada 5 minutos</option>
                  <option value={15}>Cada 15 minutos</option>
                </select>
              </div>

              {gmailStatus && (
                <div
                  className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs ${
                    gmailStatus.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {gmailStatus.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <span>{gmailStatus.text}</span>
                </div>
              )}

              {/* Other recent attachments found in inbox */}
              {attachments.length > 1 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                    Otros adjuntos recientes encontrados ({attachments.length})
                  </div>
                  <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                    {attachments.map((att) => (
                      <div
                        key={`${att.messageId}-${att.attachmentId}`}
                        className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-mono font-medium text-slate-900 truncate">
                              {att.filename}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {att.date}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isSyncingGmail}
                          onClick={() => void handleLoadSpecificAttachment(att)}
                          className="px-2.5 py-1 text-[11px] font-medium text-[#003366] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg shrink-0 disabled:opacity-50"
                        >
                          Cargar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer links */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFullPanel();
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#003366] hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Abrir panel avanzado (Subir Excel / 24-7 / Historial)
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Ver Dashboard
                </button>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  ) : null;

  return <AnimatePresence>{modalBody}</AnimatePresence>;
}
