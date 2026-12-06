import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { MotionConfig, motion } from 'motion/react';
import { Building2, ShoppingBag } from 'lucide-react';
import { OperationalB2CDashboard } from './components/OperationalB2CDashboard';
import { OperationalB2BDashboard } from './components/OperationalB2BDashboard';
import {
  auth,
  isAuthorizedAdminUser,
  publishBoardToFirestore,
  subscribeToPublicBoard,
} from './firebase';
import { parseExcelFileInBrowser } from './utils/clientExcelParser';
import type {
  DashboardLatestResponse,
  DatasetSnapshot,
} from './types/dashboard';

export default function App() {
  const [activeChannel, setActiveChannel] = useState<'b2c' | 'b2b'>('b2c');

  // B2C state (untouched behavior)
  const [activeDataset, setActiveDataset] = useState<DatasetSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(30);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'local' | 'server' | 'cloud'>('server');
  const [confirmationsOverrides, setConfirmationsOverrides] = useState<Record<string, number>>({});
  const [errorBanner, setErrorBanner] = useState<string>('');

  // B2B state (independent online persistence)
  const [b2bDataset, setB2bDataset] = useState<DatasetSnapshot | null>(null);
  const [isB2bLoading, setIsB2bLoading] = useState<boolean>(true);
  const [isB2bRefreshing, setIsB2bRefreshing] = useState<boolean>(false);
  const [b2bCloudSyncStatus, setB2bCloudSyncStatus] = useState<'local' | 'server' | 'cloud'>('server');
  const [b2bConfirmationsOverrides, setB2bConfirmationsOverrides] = useState<Record<string, number>>({});
  const [b2bErrorBanner, setB2bErrorBanner] = useState<string>('');

  const applyPayload = useCallback(
    (payload: DashboardLatestResponse, onlyIfNewer = false) => {
      if (payload.confirmationsOverrides) {
        setConfirmationsOverrides(payload.confirmationsOverrides);
      }
      if (payload.activeDataset) {
        const nextDataset = payload.activeDataset;
        setActiveDataset((prev) => {
          if (!prev || !onlyIfNewer) return nextDataset;
          if (prev.source !== 'sample' && nextDataset.source === 'sample') {
            return prev;
          }
          const prevMs = Date.parse(prev.uploadedAt) || 0;
          const nextMs = Date.parse(nextDataset.uploadedAt) || 0;
          return nextMs >= prevMs ? nextDataset : prev;
        });
      }
    },
    []
  );

  const applyB2bPayload = useCallback(
    (payload: DashboardLatestResponse, onlyIfNewer = false) => {
      if (payload.confirmationsOverrides) {
        setB2bConfirmationsOverrides(payload.confirmationsOverrides);
      }
      if (payload.activeDataset) {
        const nextDataset = payload.activeDataset;
        setB2bDataset((prev) => {
          if (!prev || !onlyIfNewer) return nextDataset;
          if (prev.source !== 'sample' && nextDataset.source === 'sample') {
            return prev;
          }
          const prevMs = Date.parse(prev.uploadedAt) || 0;
          const nextMs = Date.parse(nextDataset.uploadedAt) || 0;
          return nextMs >= prevMs ? nextDataset : prev;
        });
      }
    },
    []
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
    });
    return () => unsub();
  }, []);

  // Real-time online Firestore listener for the public operational B2C board
  useEffect(() => {
    const unsub = subscribeToPublicBoard((cloudDataset) => {
      if (
        cloudDataset.source === 'sample' &&
        JSON.stringify(cloudDataset).includes('"DHL"')
      ) {
        return;
      }
      setActiveDataset((prev) => {
        if (!prev) return cloudDataset;
        if (prev.source === 'sample' && cloudDataset.source !== 'sample') {
          return cloudDataset;
        }
        if (prev.id === cloudDataset.id) {
          const prevRows = prev.sheets.reduce((acc, s) => acc + s.rows.length, 0);
          const cloudRows = cloudDataset.sheets.reduce((acc, s) => acc + s.rows.length, 0);
          if (prevRows >= cloudRows) return prev;
        }
        const prevMs = Date.parse(prev.uploadedAt) || 0;
        const cloudMs = Date.parse(cloudDataset.uploadedAt) || 0;
        if (cloudMs >= prevMs) {
          setCloudSyncStatus('cloud');
          return cloudDataset;
        }
        return prev;
      });
      setCloudSyncStatus((prevStatus) =>
        prevStatus === 'local' ? 'cloud' : prevStatus
      );
      setIsLoading(false);
    });
    return () => unsub();
  }, []);

  const fetchLatest = useCallback(
    async (silent = false) => {
      if (!silent) setIsRefreshing(true);
      try {
        const res = await fetch('/api/dashboard/latest');
        if (!res.ok) throw new Error('No se pudo obtener el estado del dashboard.');
        const data = (await res.json()) as DashboardLatestResponse;
        applyPayload(data, true);
        setCloudSyncStatus((prev) => (prev === 'cloud' ? 'cloud' : 'server'));
        setErrorBanner('');
      } catch (err) {
        if (!silent) {
          setErrorBanner(
            err instanceof Error ? err.message : 'Error de conexión con el servidor.'
          );
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [applyPayload]
  );

  const fetchB2bLatest = useCallback(
    async (silent = false) => {
      if (!silent) setIsB2bRefreshing(true);
      try {
        const res = await fetch('/api/b2b/latest');
        if (!res.ok) throw new Error('No se pudo obtener el estado del dashboard B2B.');
        const data = (await res.json()) as DashboardLatestResponse;
        applyB2bPayload(data, true);
        setB2bCloudSyncStatus('server');
        setB2bErrorBanner('');
      } catch (err) {
        if (!silent) {
          setB2bErrorBanner(
            err instanceof Error ? err.message : 'Error de conexión con el servidor B2B.'
          );
        }
      } finally {
        setIsB2bLoading(false);
        setIsB2bRefreshing(false);
      }
    },
    [applyB2bPayload]
  );

  useEffect(() => {
    void fetchLatest(false);
    void fetchB2bLatest(false);
  }, [fetchLatest, fetchB2bLatest]);

  useEffect(() => {
    if (autoRefreshSec <= 0) return;
    const timer = window.setInterval(() => {
      void fetchLatest(true);
      void fetchB2bLatest(true);
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSec, fetchLatest, fetchB2bLatest]);

  // Silently mirror B2C to Firestore in background if an authorized Google session is already active
  useEffect(() => {
    if (
      !isAuthorizedAdminUser(firebaseUser) ||
      !activeDataset ||
      activeDataset.source === 'sample' ||
      cloudSyncStatus !== 'server'
    ) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const cloudRes = await publishBoardToFirestore(activeDataset);
        if (!cancelled && cloudRes.synced) {
          setCloudSyncStatus('cloud');
        }
      } catch {
        // Non-fatal: already persisted in server database
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [firebaseUser, activeDataset, cloudSyncStatus]);

  const handleQuickUploadFile = async (file: File) => {
    setIsRefreshing(true);
    setErrorBanner('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('source', 'upload');
      formData.append('sourceDetail', `ADIDAS Excel (${file.name})`);

      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json()) as DashboardLatestResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo procesar el archivo Excel.');
      }

      applyPayload(data);
      let nextStatus: 'server' | 'cloud' = 'server';
      if (data.activeDataset && isAuthorizedAdminUser(auth.currentUser)) {
        try {
          const cloudRes = await publishBoardToFirestore(data.activeDataset);
          if (cloudRes.synced) {
            nextStatus = 'cloud';
          }
        } catch {
          // Server database persistence already succeeded
        }
      }
      setCloudSyncStatus(nextStatus);
    } catch (err) {
      try {
        const localSnapshot = await parseExcelFileInBrowser(file);
        setActiveDataset(localSnapshot);
        setCloudSyncStatus('local');
      } catch {
        // Keep server error message if browser fallback also fails
      }
      setErrorBanner(err instanceof Error ? err.message : 'Error subiendo el archivo Excel.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSaveConfirmationsOverride = async (dateKey: string, value: number | null) => {
    const res = await fetch('/api/confirmations-override', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: dateKey, value }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      confirmationsOverrides?: Record<string, number>;
    };
    if (!res.ok) {
      throw new Error(data.error || 'No se pudo guardar el valor manual de Confirmations.');
    }
    if (data.confirmationsOverrides) {
      setConfirmationsOverrides(data.confirmationsOverrides);
    }
  };

  const handleQuickUploadB2bFile = async (file: File) => {
    setIsB2bRefreshing(true);
    setB2bErrorBanner('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('sourceDetail', `ADIDAS B2B Excel (${file.name})`);

      const res = await fetch('/api/b2b/upload', {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json()) as DashboardLatestResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo procesar el archivo Excel B2B.');
      }
      applyB2bPayload(data);
      setB2bCloudSyncStatus('server');
    } catch (err) {
      try {
        const localSnapshot = await parseExcelFileInBrowser(file);
        setB2bDataset(localSnapshot);
        setB2bCloudSyncStatus('local');
      } catch {
        // Keep server error message
      }
      setB2bErrorBanner(err instanceof Error ? err.message : 'Error subiendo el archivo Excel B2B.');
    } finally {
      setIsB2bRefreshing(false);
    }
  };

  const handleSaveB2bConfirmationsOverride = async (dateKey: string, value: number | null) => {
    const res = await fetch('/api/b2b/confirmations-override', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: dateKey, value }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      confirmationsOverrides?: Record<string, number>;
    };
    if (!res.ok) {
      throw new Error(data.error || 'No se pudo guardar el valor manual de Confirmations B2B.');
    }
    if (data.confirmationsOverrides) {
      setB2bConfirmationsOverrides(data.confirmationsOverrides);
    }
  };

  const isB2b = activeChannel === 'b2b';
  const activeBanner = isB2b ? b2bErrorBanner : errorBanner;

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`min-h-screen flex flex-col transition-colors duration-300 ${
          isB2b ? 'bg-white text-slate-900' : 'bg-slate-50 text-slate-900'
        }`}
      >
        {/* Top Channel Selector Bar: B2C (default) vs B2B (deep midnight blue) */}
        <header
          className={`px-3 sm:px-4 py-2 border-b transition-colors duration-300 ${
            isB2b
              ? 'bg-[#020D1E] border-[#14396B] text-white'
              : 'bg-[#042145] border-[#0E3A70] text-white'
          }`}
        >
          <div className="w-full flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-semibold tracking-wide text-sky-100 whitespace-nowrap shrink-0">
              <span>Status B2C/B2B</span>
              <span aria-hidden="true" className="text-sky-300/60">·</span>
              <span className="text-sky-200 font-normal">
                {isB2b ? 'Canal B2B · Mayorista & Retail' : 'Canal B2C · E-Commerce'}
              </span>
            </div>

            <div
              role="tablist"
              aria-label="Seleccionar operación B2C o B2B"
              className={`inline-flex items-center p-1 rounded-xl border transition-colors duration-300 ${
                isB2b
                  ? 'bg-[#071D3C] border-[#1B4278]'
                  : 'bg-[#062E5D] border-white/20'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={!isB2b}
                onClick={() => setActiveChannel('b2c')}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold rounded-lg transition-all duration-200 whitespace-nowrap cursor-pointer ${
                  !isB2b
                    ? 'bg-white text-[#062E5D] shadow-sm'
                    : 'text-sky-200/80 hover:text-white hover:bg-white/10'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>B2C</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isB2b}
                onClick={() => setActiveChannel('b2b')}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold rounded-lg transition-all duration-200 whitespace-nowrap cursor-pointer ${
                  isB2b
                    ? 'bg-[#021024] text-sky-300 border border-sky-400/50 shadow-md'
                    : 'text-sky-100/85 hover:text-white hover:bg-[#021229]/60'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>B2B</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-2 sm:p-3 lg:p-4">
          {activeBanner && (
            <div
              className="mb-3 rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-4 border bg-red-50 border-red-200 text-red-900"
            >
              <span>{activeBanner}</span>
              <button
                type="button"
                onClick={() => (isB2b ? setB2bErrorBanner('') : setErrorBanner(''))}
                className="font-medium underline shrink-0 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          )}

          {activeChannel === 'b2c' ? (
            <motion.div
              key="channel-b2c"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="w-full"
            >
              <OperationalB2CDashboard
                dataset={activeDataset}
                cloudSyncStatus={cloudSyncStatus}
                confirmationsOverrides={confirmationsOverrides}
                onSaveConfirmationsOverride={handleSaveConfirmationsOverride}
                isLoading={isLoading}
                isRefreshing={isRefreshing}
                autoRefreshSec={autoRefreshSec}
                onChangeAutoRefresh={setAutoRefreshSec}
                onRefreshNow={() => void fetchLatest(false)}
                onQuickUploadFile={handleQuickUploadFile}
              />
            </motion.div>
          ) : (
            <motion.div
              key="channel-b2b"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="w-full"
            >
              <OperationalB2BDashboard
                dataset={b2bDataset}
                cloudSyncStatus={b2bCloudSyncStatus}
                confirmationsOverrides={b2bConfirmationsOverrides}
                onSaveConfirmationsOverride={handleSaveB2bConfirmationsOverride}
                isLoading={isB2bLoading}
                isRefreshing={isB2bRefreshing}
                autoRefreshSec={autoRefreshSec}
                onChangeAutoRefresh={setAutoRefreshSec}
                onRefreshNow={() => void fetchB2bLatest(false)}
                onQuickUploadFile={handleQuickUploadB2bFile}
              />
            </motion.div>
          )}
        </main>

        <footer
          className="px-4 sm:px-6 py-2.5 border-t border-slate-200 bg-white text-slate-500 flex flex-wrap items-center justify-between gap-2 text-xs transition-colors duration-300"
        >
          <span>
            {isB2b
              ? 'Operational Status (B2B) · ADIDAS'
              : 'Operational Status (B2C) · ADIDAS'}
          </span>
          <span>Vista operativa en tiempo real · Base de datos en línea</span>
        </footer>
      </div>
    </MotionConfig>
  );
}
