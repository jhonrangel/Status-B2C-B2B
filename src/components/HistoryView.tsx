import { Eye, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import type { DatasetSummary, IngestionSource } from '../types/dashboard';

interface HistoryViewProps {
  history: DatasetSummary[];
  activeId: string | null;
  onSelectDataset: (id: string) => void;
  onDeleteDataset: (id: string) => void;
}

const SOURCE_NAMES: Record<IngestionSource, string> = {
  upload: 'Carga manual',
  api: 'API Webhook',
  sftp: 'SFTP automático',
  gmail: 'Gmail automático',
  sample: 'Plantilla B2C',
};

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-CO', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function HistoryView({
  history,
  activeId,
  onSelectDataset,
  onDeleteDataset,
}: HistoryViewProps) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Historial de cargas y versiones
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Últimos reportes Excel recibidos manualmente, por SFTP o mediante el webhook automático.
        </p>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="px-5 py-3">Archivo</th>
                <th className="px-5 py-3">Origen</th>
                <th className="px-5 py-3">Fecha de ingesta</th>
                <th className="px-5 py-3 text-right">Hojas</th>
                <th className="px-5 py-3 text-right">Filas</th>
                <th className="px-5 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No hay historial registrado aún.
                  </td>
                </tr>
              ) : (
                history.map((item) => {
                  const isActive = item.id === activeId;
                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isActive ? 'bg-blue-50/40' : ''
                      }`}
                    >
                      <td className="px-5 py-3 font-medium text-slate-900">
                        <div>{item.fileName}</div>
                        {item.sourceDetail && (
                          <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                            {item.sourceDetail}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-slate-700 whitespace-nowrap">
                        {SOURCE_NAMES[item.source]}
                        {isActive && (
                          <span className="text-blue-700 font-medium">
                            {' '}
                            · Activo
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDate(item.uploadedAt)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-700">
                        {item.sheetCount}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-900 font-medium">
                        {item.totalRows.toLocaleString('es-CO')}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectDataset(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Abrir
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteDataset(item.id)}
                            aria-label={`Eliminar ${item.fileName}`}
                            className="inline-flex items-center p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </motion.div>
    </div>
  );
}
