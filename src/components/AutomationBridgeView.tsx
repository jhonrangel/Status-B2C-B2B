import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AutomationStatus } from '../types/dashboard';

interface AutomationBridgeViewProps {
  adminToken: string;
  automation: AutomationStatus;
  onAutomationChanged: (status: AutomationStatus) => void;
}

type ScriptTab = 'apps_script' | 'python' | 'powershell' | 'curl';

export function AutomationBridgeView({
  adminToken,
  automation,
  onAutomationChanged,
}: AutomationBridgeViewProps) {
  const [activeTab, setActiveTab] = useState<ScriptTab>('apps_script');
  const [generatedToken, setGeneratedToken] = useState<string>('');
  const [isUpdatingToken, setIsUpdatingToken] = useState(false);
  const [tokenError, setTokenError] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  const ingestUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://tu-app/api/ingest';
    return `${window.location.origin}/api/ingest`;
  }, []);

  const tokenPlaceholder = generatedToken || '<TU_WEBHOOK_TOKEN>';

  const appsScriptCode = useMemo(() => {
    return `// Pegar en https://script.google.com usando tu cuenta lozanojeisson757@gmail.com
// Activa un Activador (Trigger) por tiempo cada 5 minutos ejecutando syncBusinessObjectsGmail()

const DASHBOARD_INGEST_URL = "${ingestUrl}";
const WEBHOOK_TOKEN = "${tokenPlaceholder}";
const GMAIL_QUERY = 'from:sapbi_donotreply@kuehne-nagel.com subject:"RESUMEN B2C ECOM" has:attachment';

function syncBusinessObjectsGmail() {
  const props = PropertiesService.getScriptProperties();
  const lastProcessedId = props.getProperty("LAST_PROCESSED_MSG_ID") || "";

  const threads = GmailApp.search(GMAIL_QUERY, 0, 5);
  if (!threads.length) {
    Logger.log("Sin correos nuevos de RESUMEN B2C ECOM.");
    return;
  }

  // Revisa el mensaje mas reciente en la bandeja
  const messages = threads[0].getMessages();
  const latestMsg = messages[messages.length - 1];
  const msgId = latestMsg.getId();

  if (msgId === lastProcessedId) {
    Logger.log("El reporte mas reciente ya fue enviado al dashboard.");
    return;
  }

  const attachments = latestMsg.getAttachments().filter((att) => {
    const name = att.getName().toLowerCase();
    return name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".csv");
  });

  if (!attachments.length) {
    Logger.log("El correo no contiene adjuntos Excel.");
    return;
  }

  // Envia el ultimo adjunto Excel al dashboard
  const newestExcel = attachments[attachments.length - 1];
  const response = UrlFetchApp.fetch(DASHBOARD_INGEST_URL, {
    method: "post",
    headers: {
      Authorization: "Bearer " + WEBHOOK_TOKEN,
    },
    payload: {
      file: newestExcel.copyBlob(),
      source: "gmail",
      sourceDetail: "Gmail 24/7 (lozanojeisson757@gmail.com): " + latestMsg.getSubject(),
    },
    muteHttpExceptions: true,
  });

  const code = response.getResponseCode();
  if (code >= 200 && code < 300) {
    props.setProperty("LAST_PROCESSED_MSG_ID", msgId);
    Logger.log("Dashboard actualizado: " + response.getContentText());
  } else {
    throw new Error("Error HTTP " + code + ": " + response.getContentText());
  }
}
`;
  }, [ingestUrl, tokenPlaceholder]);

  const pythonScript = useMemo(() => {
    return `import os
import shutil
import requests
import paramiko

# 1. Configuracion SFTP (mismos datos de tu FileZilla XML)
SFTP_HOST = "ftpint.int.kn"
SFTP_PORT = 22
SFTP_USER = "ediknlfd"
SFTP_PASS = os.environ.get("KN_SFTP_PASS", "")  # Define KN_SFTP_PASS en tu sistema
REMOTE_DIR = "/"  # Ajusta a la carpeta donde BusinessObjects deja el Excel

# 2. Carpeta compartida de Tableau Server (opcional: deja vacio si no la copias aqui)
TABLEAU_SHARED_DIR = r"\\\\SERVIDOR-TABLEAU\\CarpetaCompartida"

# 3. Endpoint automatico de este Dashboard
DASHBOARD_INGEST_URL = "${ingestUrl}"
WEBHOOK_TOKEN = "${tokenPlaceholder}"

def main():
    if not SFTP_PASS:
        raise RuntimeError("Define la variable de entorno KN_SFTP_PASS antes de ejecutar.")

    transport = paramiko.Transport((SFTP_HOST, SFTP_PORT))
    transport.connect(username=SFTP_USER, password=SFTP_PASS)
    sftp = paramiko.SFTPClient.from_transport(transport)

    try:
        archivos = [
            f for f in sftp.listdir_attr(REMOTE_DIR)
            if f.filename.lower().endswith((".xlsx", ".xls", ".csv"))
        ]
        if not archivos:
            print("No se encontraron archivos Excel en el SFTP.")
            return

        # Toma el archivo Excel mas reciente publicado por BusinessObjects
        mas_reciente = max(archivos, key=lambda x: x.st_mtime)
        remoto = f"{REMOTE_DIR.rstrip('/')}/{mas_reciente.filename}"
        local_tmp = os.path.join(".", mas_reciente.filename)

        print(f"Descargando {remoto}...")
        sftp.get(remoto, local_tmp)

        # Copia opcional hacia la carpeta compartida de Tableau
        if TABLEAU_SHARED_DIR and os.path.isdir(TABLEAU_SHARED_DIR):
            shutil.copy2(local_tmp, os.path.join(TABLEAU_SHARED_DIR, mas_reciente.filename))
            print("Copiado tambien a carpeta compartida de Tableau.")

        # Envia el Excel automaticamente al Dashboard via API
        headers = {"Authorization": f"Bearer {WEBHOOK_TOKEN}"}
        with open(local_tmp, "rb") as fp:
            resp = requests.post(
                DASHBOARD_INGEST_URL,
                headers=headers,
                files={"file": (mas_reciente.filename, fp)},
                data={"sourceDetail": f"BO SFTP ({SFTP_HOST})"},
                timeout=60,
            )
        resp.raise_for_status()
        print("Dashboard actualizado:", resp.json())
    finally:
        sftp.close()
        transport.close()

if __name__ == "__main__":
    main()
`;
  }, [ingestUrl, tokenPlaceholder]);

  const powershellScript = useMemo(() => {
    return `# Monitorea la carpeta compartida de Tableau Server (donde ya llega el Excel de BO)
# y lo envia automaticamente a este Dashboard cada vez que cambia o se programa en Windows.

$CarpetaCompartida = "\\\\SERVIDOR-TABLEAU\\CarpetaCompartida"
$Endpoint = "${ingestUrl}"
$Token = "${tokenPlaceholder}"

$ArchivoMasReciente = Get-ChildItem -Path $CarpetaCompartida -Include *.xlsx,*.xls,*.csv -File |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $ArchivoMasReciente) {
    Write-Host "No se encontraron archivos Excel en $CarpetaCompartida"
    exit 0
}

$Headers = @{
    "Authorization" = "Bearer $Token"
}

$Form = @{
    file = Get-Item -Path $ArchivoMasReciente.FullName
    sourceDetail = "Carpeta compartida Tableau ($($ArchivoMasReciente.Name))"
}

$Respuesta = Invoke-RestMethod -Uri $Endpoint -Method Post -Headers $Headers -Form $Form
Write-Host "Dashboard actualizado correctamente:" ($Respuesta | ConvertTo-Json -Compress)
`;
  }, [ingestUrl, tokenPlaceholder]);

  const curlSnippet = useMemo(() => {
    return `# Opción A: Enviar el archivo Excel directamente (desde tu API o flujo Power Automate)
curl -X POST "${ingestUrl}" \\
  -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -F "file=@/ruta/Reporte_BusinessObjects.xlsx" \\
  -F "sourceDetail=API Corporativa BusinessObjects"

# Opción B: Enviar filas en formato JSON si tu API ya lee el Excel
curl -X POST "${ingestUrl}" \\
  -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "fileName": "BO_Ventas_Diarias.xlsx",
    "sheetName": "Datos",
    "sourceDetail": "API Interna -> Dashboard",
    "rows": [
      { "Fecha": "2026-11-29", "Cliente": "Cliente A", "Monto_USD": 12500 }
    ]
  }'
`;
  }, [ingestUrl, tokenPlaceholder]);

  const activeScriptContent =
    activeTab === 'apps_script'
      ? appsScriptCode
      : activeTab === 'python'
        ? pythonScript
        : activeTab === 'powershell'
          ? powershellScript
          : curlSnippet;

  const copyText = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const downloadScript = () => {
    const ext =
      activeTab === 'apps_script'
        ? 'js'
        : activeTab === 'python'
          ? 'py'
          : activeTab === 'powershell'
            ? 'ps1'
            : 'sh';
    const name =
      activeTab === 'apps_script'
        ? 'gmail_24_7_apps_script.gs'
        : activeTab === 'python'
          ? 'bo_sftp_sync.py'
          : activeTab === 'powershell'
            ? 'sync_tableau_folder.ps1'
            : 'ingest_webhook.sh';
    const blob = new Blob([activeScriptContent], { type: `text/${ext};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerateToken = async () => {
    setIsUpdatingToken(true);
    setTokenError('');
    try {
      const res = await fetch('/api/automation/token', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo generar el token.');
      setGeneratedToken(data.token);
      onAutomationChanged(data.automation);
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : 'Error generando token.');
    } finally {
      setIsUpdatingToken(false);
    }
  };

  const handleRevokeToken = async () => {
    setIsUpdatingToken(true);
    setTokenError('');
    try {
      const res = await fetch('/api/automation/token', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await res.json();
      setGeneratedToken('');
      onAutomationChanged(data.automation);
    } finally {
      setIsUpdatingToken(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Automatización 24/7: Gmail (lozanojeisson757@gmail.com) o SFTP → Dashboard
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Si quieres que el tablero se actualice solo incluso cuando cierres tu navegador, usa el script de <strong>Gmail 24/7 (Apps Script)</strong> en tu cuenta <span className="font-mono text-slate-700">lozanojeisson757@gmail.com</span> o un puente en tu red local.
        </p>
      </div>

      {/* 4-Step Pipeline Architecture */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            step: '01. BusinessObjects',
            title: 'Publicación programada',
            desc: 'BO exporta el reporte .xlsx automáticamente hacia el SFTP corporativo.',
          },
          {
            step: '02. SFTP / Carpeta Tableau',
            title: 'ftpint.int.kn:22',
            desc: 'El archivo queda disponible en el SFTP o en la carpeta compartida de Tableau Server.',
          },
          {
            step: '03. Agente Puente',
            title: 'Python / PowerShell / API',
            desc: 'Un script programado cada 5–15 min detecta el Excel nuevo y lo envía por HTTPS.',
          },
          {
            step: '04. FlowSync BI',
            title: 'Refresco automático',
            desc: 'El dashboard procesa las hojas y actualiza KPIs y gráficos al instante.',
          },
        ].map((item, idx) => (
          <motion.div
            key={item.step}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, delay: idx * 0.045, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white border border-slate-200 rounded-xl p-4"
          >
            <div className="text-xs font-mono font-medium text-blue-700">
              {item.step}
            </div>
            <div className="text-sm font-semibold text-slate-900 mt-1">
              {item.title}
            </div>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {item.desc}
            </p>
          </motion.div>
        ))}
      </div>

      {/* Webhook Endpoint & Auth Token */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Endpoint de ingesta automática (Webhook)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {automation.requiresAuth
                ? 'Protegido con Token Bearer / x-api-key en el servidor.'
                : 'Actualmente abierto para pruebas rápidas. Genera un token antes de automatizar en producción.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!automation.hasEnvKey && (
              <>
                <button
                  type="button"
                  disabled={isUpdatingToken}
                  onClick={() => void handleGenerateToken()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-50"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {automation.hasGeneratedToken ? 'Rotar Token' : 'Generar Token'}
                </button>
                {automation.hasGeneratedToken && (
                  <button
                    type="button"
                    disabled={isUpdatingToken}
                    onClick={() => void handleRevokeToken()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Revocar
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5">
          <div className="min-w-0 flex items-center gap-3">
            <span className="text-xs font-mono font-semibold text-emerald-700 shrink-0">
              POST
            </span>
            <code className="text-xs font-mono text-slate-800 truncate">
              {ingestUrl}
            </code>
          </div>
          <button
            type="button"
            onClick={() => void copyText('url', ingestUrl)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 shrink-0"
          >
            {copiedKey === 'url' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copiar URL
              </>
            )}
          </button>
        </div>

        {generatedToken && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Token generado (guárdalo ahora, ya se inyectó en los scripts de abajo):
              </div>
              <code className="text-xs font-mono text-emerald-950 break-all mt-1 block">
                {generatedToken}
              </code>
            </div>
            <button
              type="button"
              onClick={() => void copyText('token', generatedToken)}
              className="px-3 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 rounded-md hover:bg-emerald-100 shrink-0"
            >
              {copiedKey === 'token' ? 'Copiado' : 'Copiar Token'}
            </button>
          </div>
        )}

        {tokenError && (
          <p className="text-xs text-red-700">{tokenError}</p>
        )}
      </section>

      {/* Ready-to-use Integration Scripts */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('apps_script')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'apps_script'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Gmail 24/7 (Apps Script)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('python')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'python'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Python (SFTP → Tableau + Dashboard)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('powershell')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'powershell'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PowerShell (Carpeta Tableau → Dashboard)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('curl')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'curl'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              cURL / API existente
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText('script', activeScriptContent)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              {copiedKey === 'script' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copiar código
                </>
              )}
            </button>
            <button
              type="button"
              onClick={downloadScript}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar script
            </button>
          </div>
        </div>

        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
          {activeTab === 'apps_script' && (
            <span>
              <strong>100% automático en la nube desde lozanojeisson757@gmail.com:</strong> Haz clic arriba en <strong>Generar Token</strong>, abre{' '}
              <code className="font-mono bg-white px-1.5 py-0.5 border border-slate-200 rounded">
                script.google.com
              </code>{' '}
              con tu cuenta <span className="font-mono">lozanojeisson757@gmail.com</span>, pega este código y crea un Activador (Trigger) cada 5 minutos. Actualizará el tablero 24/7 aunque cierres el navegador.
            </span>
          )}
          {activeTab === 'python' && (
            <span>
              <strong>Cómo usarlo:</strong> Instala dependencias con{' '}
              <code className="font-mono bg-white px-1.5 py-0.5 border border-slate-200 rounded">
                pip install paramiko requests
              </code>{' '}
              en un equipo dentro de tu VPN, define{' '}
              <code className="font-mono bg-white px-1.5 py-0.5 border border-slate-200 rounded">
                KN_SFTP_PASS
              </code>{' '}
              y prográmalo en el Programador de tareas de Windows cada 10–15 minutos.
            </span>
          )}
          {activeTab === 'powershell' && (
            <span>
              <strong>Sin tocar el SFTP:</strong> Si tu API actual ya deja el Excel en la carpeta compartida del servidor de Tableau, ejecuta este script PowerShell cada 5–10 min en Windows Task Scheduler y este dashboard se actualizará solo.
            </span>
          )}
          {activeTab === 'curl' && (
            <span>
              <strong>Para integrarlo en tu API actual:</strong> Haz que la misma API que hoy copia el archivo hacia Tableau dispare también este POST multipart o JSON hacia FlowSync BI.
            </span>
          )}
        </div>

        <pre className="p-6 text-xs font-mono text-slate-800 bg-white overflow-x-auto leading-relaxed">
          <code>{activeScriptContent}</code>
        </pre>
      </section>
    </div>
  );
}
