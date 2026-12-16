import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Activity,
  Database,
  Server,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  Play,
  Square,
  RotateCcw,
  Zap,
  Wifi,
  HardDrive,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Copy,
  Download,
  Terminal,
  FlaskConical,
  Power,
  Loader2,
  Crown,
  Trash2
} from 'lucide-react';
import { getApiBaseUrl } from '../utils';
import {
  getPendingSalesCount,
  getPendingSalesQueue,
  removePendingSale,
  markPendingSaleAttempt,
  type PendingSaleEntry
} from '../offlineQueue';
import { useDialog } from '../hooks/useDialog';

interface DiagnosticoSistemaTabProps {
  authToken?: string;
  onLock?: () => void;
  onSystemRecovered?: () => void;
}

export default function DiagnosticoSistemaTab({ authToken, onLock, onSystemRecovered }: DiagnosticoSistemaTabProps) {
  const { showAlert, showConfirm } = useDialog();

  // Master Pass / Admin Token session (pre-unlocked by floating MasterPassModal)
  const [masterPass, setMasterPass] = useState(authToken || '');
  const [passInput, setPassInput] = useState('');
  const [isUnlocked, setIsUnlocked] = useState(Boolean(authToken));
  const [isVerifyingPass, setIsVerifyingPass] = useState(false);
  const [passError, setPassError] = useState('');

  useEffect(() => {
    if (authToken) {
      setMasterPass(authToken);
      setIsUnlocked(true);
    }
  }, [authToken]);

  // Telemetry state
  const [diag, setDiag] = useState<any>(null);
  const [isLoadingDiag, setIsLoadingDiag] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'warning' | 'error' | 'info';
    title: string;
    message: string;
    adminCommand?: string | null;
    steps?: Array<{ step: string; ok: boolean; message: string }>;
  } | null>(null);

  const [healthTestReport, setHealthTestReport] = useState<{
    ok: boolean;
    testedAt: string;
    checks: Array<{ name: string; ok: boolean; detail: string }>;
  } | null>(null);

  const [activeLogTab, setActiveLogTab] = useState<'pg_events' | 'wal' | 'server_logs'>('pg_events');
  const [isWaitingNodeRestart, setIsWaitingNodeRestart] = useState(false);
  const [localQueueCount, setLocalQueueCount] = useState<number>(() => getPendingSalesCount());
  const [localQueueEntries, setLocalQueueEntries] = useState<PendingSaleEntry[]>(() => getPendingSalesQueue());
  const masterPassRef = useRef(masterPass);
  masterPassRef.current = masterPass;

  const apiBase = getApiBaseUrl();

  const fetchDiagnostics = useCallback(async (silent = false) => {
    const pass = masterPassRef.current;
    if (!pass) return;
    if (!silent) setIsLoadingDiag(true);
    const localQ = getPendingSalesQueue();
    setLocalQueueEntries(localQ);
    setLocalQueueCount(localQ.length);
    try {
      const res = await fetch(`${apiBase}/admin/system/diagnostics`, {
        headers: { 'x-master-pass': pass, 'x-admin-token': pass }
      });
      if (res.status === 401) {
        setIsUnlocked(false);
        setPassError('Sesión técnica expirada o Clave Maestra modificada.');
        if (onLock) onLock();
        return;
      }
      if (res.status === 404) {
        setActionFeedback({
          type: 'warning',
          title: 'Backend Desactualizado en Ejecución',
          message: 'El servidor backend en el puerto 5000 está ejecutando una versión anterior sin las rutas /api/admin/system/*. Reinicia el servidor backend para activar el diagnóstico en vivo.'
        });
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setDiag(data);
        if (isWaitingNodeRestart) {
          setIsWaitingNodeRestart(false);
          setActionFeedback({
            type: 'success',
            title: 'Servidor Node.js Reiniciado',
            message: `El servidor volvió en línea correctamente (PID ${data.node?.pid}).`
          });
        }
      }
    } catch (_) {
      // Backend may be restarting
    } finally {
      if (!silent) setIsLoadingDiag(false);
    }
  }, [apiBase, isWaitingNodeRestart]);

  useEffect(() => {
    if (!isUnlocked) return;
    fetchDiagnostics(false);
  }, [isUnlocked, fetchDiagnostics]);

  useEffect(() => {
    if (!isUnlocked || !autoRefresh) return;
    const intervalMs = isWaitingNodeRestart ? 2000 : 5000;
    const timer = setInterval(() => {
      fetchDiagnostics(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isUnlocked, autoRefresh, isWaitingNodeRestart, fetchDiagnostics]);

  const refreshLocalQueueState = () => {
    const q = getPendingSalesQueue();
    setLocalQueueEntries(q);
    setLocalQueueCount(q.length);
  };

  const handleRetryLocalEntry = async (entry: PendingSaleEntry) => {
    setBusyAction(`retry_local_${entry.client_uuid}`);
    try {
      const res = await fetch(`${apiBase}/sales`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry.sale)
      });
      const data = await res.json().catch(() => ({} as any));
      if (res.ok) {
        removePendingSale(entry.client_uuid);
        refreshLocalQueueState();
        setActionFeedback({
          type: 'success',
          title: 'Venta Sincronizada desde Cola Navegador',
          message: `Ticket ${data?.factura_nro || entry.sale?.factura_nro || entry.client_uuid} enviado correctamente a PostgreSQL.`
        });
        if (onSystemRecovered) onSystemRecovered();
        await fetchDiagnostics(true);
      } else {
        const errMsg = data?.error || `HTTP ${res.status}`;
        markPendingSaleAttempt(entry.client_uuid, errMsg);
        refreshLocalQueueState();
        setActionFeedback({
          type: 'error',
          title: `Error al reintentar (${res.status})`,
          message: errMsg
        });
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Error de red';
      markPendingSaleAttempt(entry.client_uuid, errMsg);
      refreshLocalQueueState();
      setActionFeedback({
        type: 'error',
        title: 'Error de conexión al reintentar',
        message: errMsg
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiscardLocalEntry = async (entry: PendingSaleEntry) => {
    const ok = await showConfirm(
      `¿Desea descartar de la cola local del navegador el ticket "${entry.sale?.factura_nro || entry.client_uuid}" ($${Number(entry.sale?.totalUSD || 0).toFixed(2)})?\n\nÚltimo error: ${entry.lastError || 'Sin detalle'}\n\nUse esto únicamente si ya verificó que la venta tiene un error de datos irrecuperable o ya fue facturada nuevamente.`,
      'Descartar Ticket de Cola Navegador'
    );
    if (!ok) return;
    removePendingSale(entry.client_uuid);
    refreshLocalQueueState();
    setActionFeedback({
      type: 'warning',
      title: 'Ticket Descartado de Cola Navegador',
      message: `Se retiró "${entry.sale?.factura_nro || entry.client_uuid}" del respaldo local de este navegador.`
    });
    if (onSystemRecovered) onSystemRecovered();
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passInput.trim()) {
      setPassError('Ingrese la Clave Maestra de administrador.');
      return;
    }
    setIsVerifyingPass(true);
    setPassError('');
    try {
      const res = await fetch(`${apiBase}/config/verify-master-pass`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterPass: passInput.trim() })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setMasterPass(passInput.trim());
        setIsUnlocked(true);
        setPassInput('');
      } else {
        setPassError(data.message || 'Clave Maestra incorrecta.');
      }
    } catch (err: any) {
      setPassError(`No se pudo conectar con el backend: ${err?.message || 'Sin respuesta'}`);
    } finally {
      setIsVerifyingPass(false);
    }
  };

  const runAdminPost = async (
    actionKey: string,
    endpoint: string,
    body: Record<string, any> = {},
    successTitle = 'Operación Completada'
  ) => {
    setBusyAction(actionKey);
    setActionFeedback(null);
    try {
      const res = await fetch(`${apiBase}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-master-pass': masterPassRef.current,
          'x-admin-token': masterPassRef.current
        },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setActionFeedback({
          type: 'success',
          title: successTitle,
          message: data.message || 'Acción ejecutada correctamente.',
          steps: data.results || undefined
        });
        if (onSystemRecovered && (endpoint.includes('wal') || endpoint.includes('postgres') || endpoint.includes('simulate'))) {
          onSystemRecovered();
        }
      } else {
        setActionFeedback({
          type: data.accessDenied || data.anyAccessDenied ? 'warning' : 'error',
          title: data.accessDenied || data.anyAccessDenied ? 'Permisos de Administrador Requeridos' : 'Advertencia / Error',
          message: data.message || data.error || `Error HTTP ${res.status}`,
          adminCommand: data.adminCommand || null,
          steps: data.results || undefined
        });
      }
      await fetchDiagnostics(true);
      return data;
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        title: 'Error de Comunicación',
        message: err?.message || 'No se pudo completar la operación.'
      });
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handlePostgresControl = async (action: 'start' | 'stop' | 'restart') => {
    if (action === 'stop') {
      const ok = await showConfirm(
        '¿Detener el servicio de PostgreSQL para pruebas?\n\nLas ventas que realices mientras esté detenido se resguardarán en el WAL local (pending_tx.jsonl) y subirán automáticamente al volver a encenderlo.',
        'Detener PostgreSQL (Prueba Técnica)',
        { confirmLabel: 'Sí, detener BD', cancelLabel: 'Cancelar', isDanger: true }
      );
      if (!ok) return;
    }
    const labelMap = { start: 'PostgreSQL Iniciado', stop: 'PostgreSQL Detenido', restart: 'PostgreSQL Reiniciado' };
    await runAdminPost(`pg_${action}`, '/admin/system/postgres', { action }, labelMap[action]);
  };

  const handleRestartNode = async () => {
    const ok = await showConfirm(
      '¿Reiniciar el servidor Node.js de WinterPos?\n\nLa reconexión tomará entre 3 y 5 segundos automáticamente sin cerrar esta pantalla.',
      'Reiniciar Servidor Node.js',
      { confirmLabel: 'Reiniciar ahora', cancelLabel: 'Cancelar', isDanger: true }
    );
    if (!ok) return;
    setIsWaitingNodeRestart(true);
    await runAdminPost('node_restart', '/admin/system/node/restart', {}, 'Reinicio de Node.js en curso');
  };

  const handleToggleSimulatedOutage = async (enable: boolean) => {
    await runAdminPost(
      'simulate_outage',
      '/admin/system/simulate-db-outage',
      { enabled: enable, durationSeconds: 300 },
      enable ? '🧪 Simulación de Caída de BD Activada (5 min)' : '✅ Conexión con BD Restaurada'
    );
  };

  const handleRunHealthTest = async () => {
    setBusyAction('health_test');
    try {
      const res = await fetch(`${apiBase}/admin/system/health-test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-master-pass': masterPassRef.current,
          'x-admin-token': masterPassRef.current
        }
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setHealthTestReport({ ok: data.ok, testedAt: data.testedAt, checks: data.checks || [] });
      }
      await fetchDiagnostics(true);
    } catch (err: any) {
      showAlert(`Error ejecutando test de salud: ${err?.message}`, 'Error', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadReport = () => {
    if (!diag) return;
    const lines = [
      '====================================================================',
      '  REPORTE TÉCNICO DE DIAGNÓSTICO - WINTERPOS AL',
      `  Generado: ${new Date().toLocaleString('es-VE')}`,
      '====================================================================',
      '',
      '[NODE.JS / BACKEND]',
      `PID: ${diag.node?.pid} | Uptime: ${diag.node?.uptimeSeconds}s | RAM: ${diag.node?.memoryRssMB} MB`,
      `Node: ${diag.node?.nodeVersion} | SO: ${diag.node?.platform} | Equipo: ${diag.node?.hostname}`,
      `Ruta App: ${diag.node?.appDir}`,
      `Elevado (Admin/SYSTEM): ${diag.node?.isElevated ? 'SÍ' : 'NO'} | Modo Servicio: ${diag.node?.runningAsService ? 'SÍ' : 'NO'}`,
      '',
      '[RED LAN]',
      `IP Local: ${diag.network?.localIp} | URL Cajas: ${diag.network?.lanUrl}`,
      `DB Host: ${diag.network?.dbHost}:${diag.network?.dbPort} | Terminal Secundaria: ${diag.network?.isSecondaryTerminal ? 'SÍ' : 'NO'}`,
      `Firewall Puerto 5000: ${diag.network?.firewall?.port5000 ? 'OK' : 'FALTA'} | Puerto 5432: ${diag.network?.firewall?.port5432 ? 'OK' : 'FALTA'}`,
      '',
      '[POSTGRESQL]',
      `Servicio: ${diag.postgres?.service?.name || 'No detectado'} (${diag.postgres?.service?.status || 'N/A'})`,
      `Conectado: ${diag.postgres?.connected ? 'SÍ' : 'NO'} | Latencia: ${diag.postgres?.latencyMs ?? 'N/A'} ms`,
      `Versión: ${diag.postgres?.version || 'N/A'}`,
      `Data Dir: ${diag.postgres?.dataDirectory || 'No detectado'}`,
      `Auto-recuperación sc failure: ${diag.postgres?.service?.recoveryConfigured ? 'SÍ' : 'NO'}`,
      `Pool: total=${diag.postgres?.pool?.totalCount} idle=${diag.postgres?.pool?.idleCount} waiting=${diag.postgres?.pool?.waitingCount} max=${diag.postgres?.pool?.max}`,
      `Último error: ${diag.postgres?.health?.lastError || 'Ninguno'}`,
      '',
      '[COLA WAL / RESILIENCIA]',
      `Pendientes servidor (pending_tx.jsonl): ${diag.wal?.pendingCount || 0}`,
      `Pendientes navegador (localStorage): ${localQueueCount}`,
      `Deadletter: ${diag.wal?.deadLetterCount || 0}`,
      '',
      '[CHECKLIST WINDOWS]',
      `Energía 24/7: ${diag.windowsChecklist?.power?.ok ? 'OK' : 'PENDIENTE'}`,
      `Defender PG: ${diag.windowsChecklist?.defender?.pgExcluded ? 'OK' : 'PENDIENTE'} | App: ${diag.windowsChecklist?.defender?.appExcluded ? 'OK' : 'PENDIENTE'}`,
      `Servicio WinterPos: ${diag.winterPosService?.status} (SYSTEM: ${diag.winterPosService?.runsAsSystem ? 'SÍ' : 'NO'}, Conflicto Startup: ${diag.winterPosService?.startupShortcutConflict ? 'SÍ' : 'NO'})`,
      `Disco ${diag.windowsChecklist?.disk?.drive}: ${diag.windowsChecklist?.disk?.freeGB} GB libres / ${diag.windowsChecklist?.disk?.totalGB} GB (${diag.windowsChecklist?.disk?.freePercent}%)`,
      `Icono RunAsAdmin: ${diag.windowsChecklist?.shortcutAdmin?.runAsAdmin ? 'SÍ' : 'NO'}`,
      '',
      '[ÚLTIMOS EVENTOS POSTGRESQL EN WINDOWS]',
      ...(diag.postgres?.recentEvents || []).map((ev: any) => `- [${ev.time}] (${ev.LevelDisplayName}) ID ${ev.Id}: ${ev.message}`),
      '',
      '[LOGS RECIENTES DEL SERVIDOR]',
      ...(diag.recentLogs || []).map((l: any) => `- [${l.timestamp}] [${l.level}] ${l.message}`)
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `WinterPos_Diagnostico_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyText = (text: string, label = 'Copiado al portapapeles') => {
    navigator.clipboard?.writeText(text).then(() => {
      showAlert(`📋 ${label}`, 'Copiado', 'info');
    }).catch(() => {});
  };

  const formatUptime = (secs: number = 0) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return h > 0 ? `${h}h ${m}m ${s}s` : m > 0 ? `${m}m ${s}s` : `${s}s`;
  };

  // LOCK SCREEN (single Master Pass unlock per session)
  if (!isUnlocked) {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden font-sans">
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 px-6 py-5 text-white flex items-center gap-3">
          <div className="p-2.5 bg-indigo-500/20 rounded-xl border border-indigo-400/30">
            <Lock className="w-6 h-6 text-indigo-300" />
          </div>
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider font-mono">Centro Técnico y Diagnóstico</h2>
            <p className="text-xs text-slate-300 mt-0.5">Acceso restringido a Administrador / Soporte Técnico</p>
          </div>
        </div>

        <form onSubmit={handleUnlock} className="p-6 space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Ingresa tu <strong>Clave Maestra</strong> una sola vez para desbloquear el monitoreo en vivo de PostgreSQL/Node,
            el laboratorio de pruebas de contingencia y la adecuación automática de Windows.
          </p>

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1.5">Clave Maestra</label>
            <input
              type="password"
              autoFocus
              value={passInput}
              onChange={(e) => setPassInput(e.target.value)}
              placeholder="Ingrese la Clave Maestra..."
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm font-mono focus:bg-white focus:border-indigo-500 focus:outline-none"
            />
            {passError && (
              <p className="mt-1.5 text-xs font-bold text-rose-600 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> {passError}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isVerifyingPass}
            className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            {isVerifyingPass ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
            <span>{isVerifyingPass ? 'Verificando...' : 'Desbloquear Consola Técnica'}</span>
          </button>
        </form>
      </div>
    );
  }

  const pgConnected = Boolean(diag?.postgres?.connected);
  const simActive = Boolean(diag?.postgres?.health?.simulatedOutageActive);
  const simRemSec = Number(diag?.postgres?.health?.simulatedOutageRemainingSec || 0);
  const totalWalPending = Number(diag?.wal?.pendingCount || 0) + localQueueCount;

  return (
    <div className="space-y-5 font-sans text-slate-800">
      {/* TOP TOOLBAR */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-md">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-500/20 border border-indigo-400/30 rounded-xl">
            <Activity className="w-5 h-5 text-indigo-300" />
          </div>
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider font-mono flex items-center gap-2">
              <span>Centro Técnico, Monitoreo y Pruebas QA</span>
              {diag?.node?.isElevated ? (
                <span className="text-[10px] font-sans font-bold bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 px-2 py-0.5 rounded-full">
                  ✅ Privilegios: {diag.node.runningAsService ? 'Servicio SYSTEM' : 'Administrador'}
                </span>
              ) : (
                <span className="text-[10px] font-sans font-bold bg-amber-500/25 text-amber-200 border border-amber-400/40 px-2 py-0.5 rounded-full">
                  ⚠️ Modo Usuario Estándar
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-300">
              Control de servicios, simulador de fallas, adecuación de Windows y diagnóstico en tiempo real.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] bg-white/10 px-2.5 py-1.5 rounded-lg cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-slate-400 text-indigo-500 focus:ring-0"
            />
            <span>Auto-refresco (5s)</span>
          </label>
          <button
            type="button"
            onClick={() => fetchDiagnostics(false)}
            disabled={isLoadingDiag}
            className="px-3 py-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDiag ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadReport}
            disabled={!diag}
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar Reporte .TXT</span>
          </button>
          <button
            type="button"
            onClick={() => { setIsUnlocked(false); setMasterPass(''); if (onLock) onLock(); }}
            className="px-2.5 py-1.5 bg-rose-600/80 hover:bg-rose-600 text-white text-xs font-bold rounded-lg flex items-center gap-1 cursor-pointer transition-all"
            title="Bloquear consola técnica"
          >
            <Lock className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* SIMULATED OUTAGE BANNER */}
      {simActive && (
        <div className="bg-rose-600 text-white rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-md animate-pulse">
          <div className="flex items-center gap-2 text-xs font-bold">
            <FlaskConical className="w-5 h-5" />
            <span>
              🧪 MODO PRUEBA TÉCNICA ACTIVO: Desconexión de PostgreSQL simulada (se desactivará sola en {simRemSec}s).
              Las ventas que hagas ahora irán al respaldo WAL para validar contingencia.
            </span>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleToggleSimulatedOutage(false)}
            className="px-3 py-1.5 bg-white text-rose-700 hover:bg-rose-50 font-black text-xs rounded-lg shadow-xs cursor-pointer"
          >
            ✅ Terminar Simulación y Sincronizar
          </button>
        </div>
      )}

      {/* WAITING NODE RESTART BANNER */}
      {isWaitingNodeRestart && (
        <div className="bg-indigo-50 border border-indigo-300 text-indigo-900 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs font-bold">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          <span>Reiniciando servidor Node.js... Detectando automáticamente cuando vuelva en línea.</span>
        </div>
      )}

      {/* ACTION FEEDBACK BOX */}
      {actionFeedback && (
        <div
          className={`rounded-xl border p-4 text-xs space-y-2 ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : actionFeedback.type === 'warning'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <strong className="font-black block text-sm">{actionFeedback.title}</strong>
              <p className="mt-0.5">{actionFeedback.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setActionFeedback(null)}
              className="text-current opacity-60 hover:opacity-100 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
          {actionFeedback.steps && actionFeedback.steps.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-current/15">
              {actionFeedback.steps.map((st, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  {st.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  )}
                  <span>
                    <strong>{st.step}:</strong> {st.message}
                  </span>
                </div>
              ))}
            </div>
          )}
          {actionFeedback.adminCommand && (
            <div className="pt-2 border-t border-current/15 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[11px] uppercase">Comando listo para PowerShell (como Administrador):</span>
                <button
                  type="button"
                  onClick={() => copyText(actionFeedback.adminCommand!, 'Comando PowerShell copiado')}
                  className="px-2.5 py-1 bg-slate-900 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:bg-slate-800"
                >
                  <Copy className="w-3 h-3" /> Copiar Comando
                </button>
              </div>
              <pre className="bg-slate-900 text-emerald-300 p-2.5 rounded-lg text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all">
                {actionFeedback.adminCommand}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* LIVE HEALTH CARDS (4 COLUMNS) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* 1. POSTGRESQL */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1.5">
              <Database className="w-4 h-4 text-indigo-600" /> PostgreSQL
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                pgConnected
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800 animate-pulse'
              }`}
            >
              {pgConnected ? '● CONECTADA' : '● DESCONECTADA'}
            </span>
          </div>
          <div className="text-xs space-y-1 font-mono text-slate-700">
            <div>Servicio: <strong>{diag?.postgres?.service?.name || 'No detectado'}</strong> ({diag?.postgres?.service?.status || '—'})</div>
            <div>Latencia: <strong>{diag?.postgres?.latencyMs !== null && diag?.postgres?.latencyMs !== undefined ? `${diag.postgres.latencyMs} ms` : '—'}</strong></div>
            <div>
              Pool (max {diag?.postgres?.pool?.max || 50}):{' '}
              <strong>{diag?.postgres?.pool?.totalCount ?? 0}</strong> tot /{' '}
              <strong>{diag?.postgres?.pool?.idleCount ?? 0}</strong> idle /{' '}
              <strong>{diag?.postgres?.pool?.waitingCount ?? 0}</strong> wait
            </div>
            <div className="truncate text-[10px] text-slate-500" title={diag?.postgres?.dataDirectory || ''}>
              Data: {diag?.postgres?.dataDirectory || 'No detectado'}
            </div>
          </div>
        </div>

        {/* 2. NODE.JS / BACKEND */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1.5">
              <Server className="w-4 h-4 text-sky-600" /> Node.js Backend
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
              ● PID {diag?.node?.pid || '—'}
            </span>
          </div>
          <div className="text-xs space-y-1 font-mono text-slate-700">
            <div>Encendido: <strong>{formatUptime(diag?.node?.uptimeSeconds || 0)}</strong></div>
            <div>Memoria RAM: <strong>{diag?.node?.memoryRssMB ?? 0} MB</strong> (Heap {diag?.node?.memoryHeapMB ?? 0} MB)</div>
            <div>Node: <strong>{diag?.node?.nodeVersion || '—'}</strong> · Puerto <strong>{diag?.node?.port || 5000}</strong></div>
            <div className="text-[10px] text-slate-500">
              Servicio Win: <strong>{diag?.winterPosService?.status || '—'}</strong>
              {diag?.winterPosService?.startupShortcutConflict && (
                <span className="text-amber-700 font-bold ml-1">(⚠️ Conflicto Startup)</span>
              )}
            </div>
          </div>
        </div>

        {/* 3. RESILIENCIA WAL */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> Cola WAL Offline
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                totalWalPending === 0 && (diag?.wal?.deadLetterCount || 0) === 0
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-900'
              }`}
            >
              {totalWalPending === 0 ? 'AL DÍA' : `${totalWalPending} PEND.`}
            </span>
          </div>
          <div className="text-xs space-y-1 font-mono text-slate-700">
            <div>WAL Servidor: <strong>{diag?.wal?.pendingCount ?? 0}</strong> tx</div>
            <div>Cola Navegador: <strong>{localQueueCount}</strong> venta(s)</div>
            <div>
              Deadletter:{' '}
              <strong className={(diag?.wal?.deadLetterCount || 0) > 0 ? 'text-rose-600' : ''}>
                {diag?.wal?.deadLetterCount ?? 0}
              </strong>
            </div>
            <div className="text-[10px] text-slate-500 truncate">
              Últ. Recup.: {diag?.postgres?.health?.lastRecoveredAt ? new Date(diag.postgres.health.lastRecoveredAt).toLocaleTimeString('es-VE') : 'Sin caídas'}
            </div>
          </div>
        </div>

        {/* 4. RED LAN Y DISCO */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1.5">
              <Wifi className="w-4 h-4 text-teal-600" /> Red LAN & Disco
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                diag?.windowsChecklist?.disk?.lowDiskWarning
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              <HardDrive className="w-3 h-3 inline mr-0.5" />
              {diag?.windowsChecklist?.disk?.freeGB ?? 0} GB libre
            </span>
          </div>
          <div className="text-xs space-y-1 font-mono text-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate">URL: <strong>{diag?.network?.lanUrl || '—'}</strong></span>
              {diag?.network?.lanUrl && (
                <button
                  type="button"
                  onClick={() => copyText(diag.network.lanUrl, 'URL LAN para cajas secundarias copiada')}
                  className="text-indigo-600 hover:text-indigo-800 p-0.5 cursor-pointer"
                  title="Copiar URL para cajas secundarias"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div>
              Firewall: 5000{' '}
              <strong>{diag?.network?.firewall?.port5000 ? '✅' : '⚠️'}</strong> · 5432{' '}
              <strong>{diag?.network?.firewall?.port5432 ? '✅' : '⚠️'}</strong>
            </div>
            <div>
              Disco {diag?.windowsChecklist?.disk?.drive || 'C:'}:{' '}
              <strong>{diag?.windowsChecklist?.disk?.freePercent ?? 100}%</strong> libre ({diag?.windowsChecklist?.disk?.totalGB ?? 0} GB)
            </div>
            <div className="text-[10px] text-slate-500">
              Rol: <strong>{diag?.network?.isSecondaryTerminal ? 'Caja Secundaria' : 'Servidor Central'}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: SERVICE CONTROLS & QA LAB */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* CONTROL DE SERVICIOS */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
          <div className="border-b border-slate-100 pb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Power className="w-4 h-4 text-indigo-600" />
              Control de Base de Datos y Servidor Node.js
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase block mb-1.5">
                Servicio PostgreSQL ({diag?.postgres?.service?.name || 'Windows'})
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handlePostgresControl('start')}
                  className="py-2 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  {busyAction === 'pg_start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  <span>Encender BD</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handlePostgresControl('stop')}
                  className="py-2 px-3 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  {busyAction === 'pg_stop' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                  <span>Apagar BD</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handlePostgresControl('restart')}
                  className="py-2 px-3 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  {busyAction === 'pg_restart' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  <span>Reiniciar BD</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleRestartNode}
                className="py-2.5 px-3 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              >
                {busyAction === 'node_restart' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 text-sky-400" />}
                <span>Reiniciar Servidor Node.js</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => runAdminPost('wal_flush', '/admin/system/wal/flush', {}, 'Reconexión y Drenado WAL Ejecutado')}
                className="py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              >
                {busyAction === 'wal_flush' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5 text-amber-300" />}
                <span>Forzar Reconexión y Vaciar WAL</span>
              </button>
            </div>
          </div>
        </div>

        {/* LABORATORIO DE PRUEBAS QA */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
          <div className="border-b border-slate-100 pb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-purple-600" />
              Laboratorio de Pruebas de Contingencia y Salud
            </h3>
          </div>

          <div className="space-y-3">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="max-w-xs">
                <span className="text-xs font-extrabold text-slate-800 block">
                  Simulador de Caída de BD (sin apagar el servicio)
                </span>
                <span className="text-[11px] text-slate-500">
                  Corta el acceso a PG por hasta 5 min para probar ventas offline `CONT-*` y sincronización automática.
                </span>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleToggleSimulatedOutage(!simActive)}
                className={`px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-all flex items-center gap-1.5 ${
                  simActive
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-purple-600 hover:bg-purple-700 text-white'
                }`}
              >
                {busyAction === 'simulate_outage' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FlaskConical className="w-3.5 h-3.5" />
                )}
                <span>{simActive ? 'Restaurar BD Ahora' : 'Simular Corte de BD'}</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleRunHealthTest}
                className="flex-1 py-2.5 px-3 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              >
                {busyAction === 'health_test' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                <span>Ejecutar Test Integral de Salud</span>
              </button>

              {(diag?.wal?.deadLetterCount || 0) > 0 && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAdminPost('retry_dead', '/admin/system/wal/retry-deadletter', {}, 'Reintento de Deadletter Completado')}
                  className="py-2.5 px-3 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-bold text-xs rounded-xl cursor-pointer"
                >
                  Reintentar Deadletter ({diag.wal.deadLetterCount})
                </button>
              )}
            </div>

            {healthTestReport && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 border-b border-slate-200 pb-1">
                  <span>Resultado del Test Integral</span>
                  <span className="font-mono">{new Date(healthTestReport.testedAt).toLocaleTimeString('es-VE')}</span>
                </div>
                {healthTestReport.checks.map((c, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5 font-medium text-slate-700">
                      {c.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <XCircle className="w-3.5 h-3.5 text-rose-600" />}
                      {c.name}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 text-right">{c.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 3: WINDOWS SERVER OPTIMIZATION CHECKLIST */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-emerald-600" />
              Adecuación Técnica de Windows para Producción 24/7
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Asegura máxima estabilidad de PostgreSQL y privilegios SYSTEM en la PC del cliente con un clic.
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => runAdminPost('setup_all', '/admin/system/setup/all', {}, '⚡ Adecuación Total Ejecutada')}
            className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 text-white font-black text-xs rounded-xl shadow-sm flex items-center gap-1.5 cursor-pointer transition-all"
          >
            {busyAction === 'setup_all' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4 text-amber-300" />}
            <span>⚡ Adecuación Automática Completa (Todo en 1)</span>
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {/* Item 1: Power 24/7 */}
          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {diag?.windowsChecklist?.power?.ok ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-bold text-slate-800">
                  Energía 24/7 — Desactivar suspensión de equipo y apagado de disco duro
                </div>
                <div className="text-[11px] text-slate-500">
                  Evita que Windows pause PostgreSQL o corte conexiones LAN por inactividad (`powercfg` AC = 0).
                  {diag?.windowsChecklist?.power?.standbyAcSeconds >= 0 && (
                    <span className="ml-1 font-mono text-slate-600">
                      (Actual: suspensión {diag.windowsChecklist.power.standbyAcSeconds === 0 ? 'Nunca' : `${Math.round(diag.windowsChecklist.power.standbyAcSeconds / 60)} min`} · disco {diag.windowsChecklist.power.diskAcSeconds === 0 ? 'Nunca' : `${Math.round(diag.windowsChecklist.power.diskAcSeconds / 60)} min`})
                    </span>
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runAdminPost('setup_power', '/admin/system/setup/power', {}, 'Energía 24/7 Aplicada')}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg cursor-pointer transition-all"
            >
              {busyAction === 'setup_power' ? 'Aplicando...' : (diag?.windowsChecklist?.power?.ok ? 'Re-aplicar' : 'Aplicar Energía 24/7')}
            </button>
          </div>

          {/* Item 2: Windows Defender Exclusions */}
          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {diag?.windowsChecklist?.defender?.pgExcluded && diag?.windowsChecklist?.defender?.appExcluded ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-bold text-slate-800">
                  Exclusión en Windows Defender (PostgreSQL `data` + WinterPos)
                </div>
                <div className="text-[11px] text-slate-500">
                  {diag?.windowsChecklist?.defender?.readable === false ? (
                    <span>🔒 Windows exige privilegios Administrador/SYSTEM para consultar o modificar exclusiones de Defender.</span>
                  ) : (
                    <>
                      PG data: <strong>{diag?.windowsChecklist?.defender?.pgExcluded ? '✅ Excluida' : '⚠️ Pendiente'}</strong> ·{' '}
                      WinterPos: <strong>{diag?.windowsChecklist?.defender?.appExcluded ? '✅ Excluida' : '⚠️ Pendiente'}</strong>
                    </>
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runAdminPost('setup_defender', '/admin/system/setup/defender', {}, 'Exclusiones de Defender Aplicadas')}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg cursor-pointer transition-all"
            >
              {busyAction === 'setup_defender' ? 'Aplicando...' : 'Excluir en Defender'}
            </button>
          </div>

          {/* Item 3: Windows Service SYSTEM + sc failure */}
          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {diag?.windowsChecklist?.wpServiceOk && diag?.windowsChecklist?.pgRecoveryOk ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-bold text-slate-800">
                  Servicio Windows `WinterPosBackendService` (SYSTEM) + Auto-recuperación `sc failure`
                </div>
                <div className="text-[11px] text-slate-500">
                  WinterPos Service: <strong>{diag?.winterPosService?.status || '—'}</strong> ({diag?.winterPosService?.runsAsSystem ? 'SYSTEM ✅' : 'No SYSTEM'}) ·
                  PG `sc failure`: <strong>{diag?.windowsChecklist?.pgRecoveryOk ? '✅ Activo' : '⚠️ Pendiente'}</strong>
                  {diag?.winterPosService?.startupShortcutConflict && ' · ⚠️ Quitar Startup duplicado'}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runAdminPost('setup_services', '/admin/system/setup/services', {}, 'Servicios de Windows Configurados')}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg cursor-pointer transition-all"
            >
              {busyAction === 'setup_services' ? 'Configurando...' : 'Instalar / Reparar Servicios'}
            </button>
          </div>

          {/* Item 4: Firewall Rules */}
          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {diag?.network?.firewall?.port5000 && diag?.network?.firewall?.port5432 ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-bold text-slate-800">
                  Reglas de Firewall LAN (Puertos TCP 5000 y 5432)
                </div>
                <div className="text-[11px] text-slate-500">
                  Permite la conexión estable de cajas secundarias y acceso móvil en la red local.
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runAdminPost('setup_fw', '/admin/system/setup/firewall', {}, 'Firewall LAN Configurado')}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg cursor-pointer transition-all"
            >
              {busyAction === 'setup_fw' ? 'Aplicando...' : 'Reparar Firewall'}
            </button>
          </div>

          {/* Item 5: Desktop Shortcut RunAsAdmin */}
          <div className="py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Crown className={`w-5 h-5 flex-shrink-0 mt-0.5 ${diag?.windowsChecklist?.shortcutAdmin?.runAsAdmin ? 'text-amber-500' : 'text-slate-400'}`} />
              <div>
                <div className="text-xs font-bold text-slate-800">
                  Iniciar siempre el acceso directo de escritorio (`WinterPosAL.lnk`) como Administrador
                </div>
                <div className="text-[11px] text-slate-500">
                  Marca el flag oficial `RunAsAdmin` en el ícono de escritorio para que el usuario no deba hacerlo manual.
                  (Si ya corres el Servicio `SYSTEM`, el backend ya tiene privilegios totales sin mostrar UAC al cajero).
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                runAdminPost(
                  'setup_shortcut_admin',
                  '/admin/system/setup/shortcut-admin',
                  { enabled: !diag?.windowsChecklist?.shortcutAdmin?.runAsAdmin },
                  !diag?.windowsChecklist?.shortcutAdmin?.runAsAdmin
                    ? 'Acceso Directo Configurado como Administrador'
                    : 'Flag Administrador Desactivado'
                )
              }
              className={`px-3.5 py-1.5 font-bold text-xs rounded-lg cursor-pointer transition-all ${
                diag?.windowsChecklist?.shortcutAdmin?.runAsAdmin
                  ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
              }`}
            >
              {diag?.windowsChecklist?.shortcutAdmin?.runAsAdmin ? '✅ Activado (Desactivar)' : 'Activar Siempre Admin'}
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 4: LOGS, PG WINDOWS EVENT LOG & WAL INSPECTOR */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-slate-600" />
            <button
              type="button"
              onClick={() => setActiveLogTab('pg_events')}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                activeLogTab === 'pg_events' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200'
              }`}
            >
              Eventos PostgreSQL ({(diag?.postgres?.recentEvents || []).length})
            </button>
            <button
              type="button"
              onClick={() => setActiveLogTab('wal')}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                activeLogTab === 'wal' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200'
              }`}
            >
              Cola WAL ({(diag?.wal?.pendingCount || 0) + localQueueEntries.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveLogTab('server_logs')}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                activeLogTab === 'server_logs' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200'
              }`}
            >
              Logs Técnicos ({(diag?.recentLogs || []).length})
            </button>
          </div>
          <span className="text-[10px] font-mono text-slate-400">Solo lectura · Última lectura: {diag?.timestamp ? new Date(diag.timestamp).toLocaleTimeString('es-VE') : '—'}</span>
        </div>

        <div className="p-4 bg-slate-950 text-slate-200 font-mono text-[11px] max-h-64 overflow-y-auto space-y-1.5">
          {activeLogTab === 'pg_events' && (
            (diag?.postgres?.recentEvents || []).length === 0 ? (
              <div className="text-slate-400 py-4 text-center">No se encontraron eventos recientes de PostgreSQL en el Visor de Eventos de Windows.</div>
            ) : (
              (diag?.postgres?.recentEvents || []).map((ev: any, idx: number) => (
                <div key={idx} className="border-b border-slate-800 pb-1">
                  <span className="text-sky-400">[{ev.time}]</span>{' '}
                  <span className={/error|crít/i.test(ev.LevelDisplayName || '') ? 'text-rose-400 font-bold' : 'text-amber-300'}>
                    [{ev.LevelDisplayName || 'INFO'} #{ev.Id}]
                  </span>{' '}
                  <span className="text-slate-200">{ev.message}</span>
                </div>
              ))
            )
          )}

          {activeLogTab === 'wal' && (
            (diag?.wal?.pendingEntries || []).length === 0 &&
            (diag?.wal?.deadLetterEntries || []).length === 0 &&
            localQueueEntries.length === 0 ? (
              <div className="text-emerald-400 py-4 text-center">✅ Cola WAL del Servidor y Cola Navegador 100% limpias (0 pendientes, 0 en deadletter).</div>
            ) : (
              <div className="space-y-2.5">
                {localQueueEntries.length > 0 && (
                  <div className="bg-amber-950/50 border border-amber-700/60 rounded-lg p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-amber-300 font-bold text-[11px]">
                      <span>🌐 COLA LOCAL DEL NAVEGADOR (localStorage · {localQueueEntries.length})</span>
                      <span className="text-[10px] text-amber-200/80">Pendientes por subir desde esta PC</span>
                    </div>
                    {localQueueEntries.map((entry) => (
                      <div
                        key={entry.client_uuid}
                        className="bg-slate-900/90 border border-slate-700 rounded-lg p-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-amber-300 font-bold">
                              {entry.sale?.factura_nro || entry.client_uuid.slice(0, 12)}
                            </span>
                            <span className="text-emerald-300 font-bold">
                              ${Number(entry.sale?.totalUSD || 0).toFixed(2)}
                            </span>
                            <span className="text-slate-400">
                              · Operador: {(entry.sale as any)?.operatorName || (entry.sale as any)?.usuario_nombre || 'Caja'}
                            </span>
                            <span className="text-slate-400">
                              · Intentos: {entry.attempts || 0}
                            </span>
                            <span className="text-slate-500">
                              ({new Date(entry.enqueuedAt).toLocaleString('es-VE')})
                            </span>
                          </div>
                          {entry.lastError && (
                            <div className="text-rose-300 text-[10px] break-all">
                              Último error: {entry.lastError}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleRetryLocalEntry(entry)}
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className={`w-3 h-3 ${busyAction === `retry_local_${entry.client_uuid}` ? 'animate-spin' : ''}`} />
                            Reintentar
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleDiscardLocalEntry(entry)}
                            className="px-2.5 py-1 bg-rose-700 hover:bg-rose-600 disabled:opacity-50 text-white rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Descartar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {(diag?.wal?.pendingEntries || []).map((tx: any, idx: number) => (
                  <div key={`p-${idx}`} className="border-b border-slate-800 pb-1">
                    <span className="text-amber-300 font-bold">[WAL SERVIDOR {tx.type?.toUpperCase()}]</span>{' '}
                    <span className="text-sky-300">{tx.factura_nro || tx.client_uuid}</span>{' '}
                    {tx.total_usd !== null && <span>· ${Number(tx.total_usd).toFixed(2)}</span>}{' '}
                    <span className="text-slate-400">({tx.enqueuedAt})</span>
                  </div>
                ))}
                {(diag?.wal?.deadLetterEntries || []).map((tx: any, idx: number) => (
                  <div key={`d-${idx}`} className="border-b border-rose-900 pb-1 text-rose-300">
                    <span className="font-bold">[DEADLETTER {tx.type?.toUpperCase()}]</span> {tx.reason} ({tx.failedAt})
                  </div>
                ))}
              </div>
            )
          )}

          {activeLogTab === 'server_logs' && (
            (diag?.recentLogs || []).length === 0 ? (
              <div className="text-slate-400 py-4 text-center">Sin eventos técnicos registrados todavía en esta sesión.</div>
            ) : (
              (diag?.recentLogs || []).map((l: any, idx: number) => (
                <div key={idx} className="border-b border-slate-800 pb-1">
                  <span className="text-slate-400">[{new Date(l.timestamp).toLocaleTimeString('es-VE')}]</span>{' '}
                  <span className={l.level === 'warn' ? 'text-amber-300' : 'text-emerald-300'}>[{l.level.toUpperCase()}]</span>{' '}
                  <span>{l.message}</span>
                </div>
              ))
            )
          )}
        </div>
      </div>
    </div>
  );
}
