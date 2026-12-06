import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { MotionConfig, motion } from 'motion/react';
import { OperationalB2CDashboard } from './components/OperationalB2CDashboard';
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
  const [activeDataset, setActiveDataset] = useState<DatasetSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(30);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'local' | 'server' | 'cloud'>('server');
  const [confirmationsOverrides, setConfirmationsOverrides] = useState<Record<string, number>>({});
  const [errorBanner, setErrorBanner] = useState<string>('');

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

  useEffect(() => {
    void fetchLatest(false);
  }, [fetchLatest]);

  useEffect(() => {
    if (autoRefreshSec <= 0) return;
    const timer = window.setInterval(() => {
      void fetchLatest(true);
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSec, fetchLatest]);

  // Silently mirror to Firestore in background if an authorized Google session is already active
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

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
        <main className="flex-1 min-w-0 p-2 sm:p-3 lg:p-4">
          {errorBanner && (
            <div className="mb-3 bg-red-50 border border-red-200 text-red-900 rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-4">
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner('')}
                className="font-medium underline shrink-0"
              >
                Cerrar
              </button>
            </div>
          )}

          <motion.div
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
        </main>

        <footer className="px-4 sm:px-6 py-2.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>Operational Status (B2C) · ADIDAS</span>
          <span className="text-slate-400">Vista operativa en tiempo real · Base de datos en línea</span>
        </footer>
      </div>
    </MotionConfig>
  );
}
