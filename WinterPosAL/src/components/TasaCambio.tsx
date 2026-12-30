import { useState, useEffect } from 'react';
import { TasaHistoryItem, User } from '../types';
import { TrendingUp, Clock, Shuffle, FileDown, Search, Calendar, RefreshCw, Layers, Trash2 } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';

function BinanceLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <path
        d="M16 4L10.35 9.65L12.48 11.78L16 8.26L19.52 11.78L21.65 9.65L16 4ZM6.12 13.88L4 16L6.12 18.12L8.25 16L6.12 13.88ZM16 11.75L11.75 16L16 20.25L20.25 16L16 11.75ZM25.88 13.88L23.75 16L25.88 18.12L28 16L25.88 13.88ZM19.52 20.22L16 23.74L12.48 20.22L10.35 22.35L16 28L21.65 22.35L19.52 20.22Z"
        fill="#F3BA2F"
      />
    </svg>
  );
}

interface TasaCambioProps {
  tasaDia: number;
  tasaVuelto: number;
  tasaHistory: TasaHistoryItem[];
  currentUser: User;
  isServer?: boolean;
  autoTasaMode?: 'off' | 'usd' | 'eur' | 'binance';
  autoTasaInterval?: string;
  autoTasaFixedTime?: string;
  onSaveAutoTasaConfig?: (partial: { mode?: 'off' | 'usd' | 'eur' | 'binance'; interval?: string; fixedTime?: string }) => Promise<void> | void;
  getApiUrl?: (path: string) => string;
  onUpdateTasa: (newDia: number, newVuelto: number, userOverrideLabel?: string) => Promise<any> | void;
  onClearHistory?: () => Promise<void>;
}

export default function TasaCambio({
  tasaDia,
  tasaVuelto,
  tasaHistory,
  currentUser,
  isServer = true,
  autoTasaMode,
  autoTasaInterval,
  autoTasaFixedTime,
  onSaveAutoTasaConfig,
  getApiUrl,
  onUpdateTasa,
  onClearHistory
}: TasaCambioProps) {
  const { showAlert, showConfirm } = useDialog();
  const [inputDia, setInputDia] = useState(tasaDia > 0 ? tasaDia.toString() : '');
  const [inputVuelto, setInputVuelto] = useState(tasaVuelto > 0 ? tasaVuelto.toString() : '');
  useEffect(() => {
    if (tasaDia > 0) setInputDia(tasaDia.toFixed(2));
    if (tasaVuelto > 0) setInputVuelto(tasaVuelto.toFixed(2));
  }, [tasaDia, tasaVuelto]);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Auto Tasa Mode State ('off' | 'usd' | 'eur' | 'binance') sincronizado con el servidor central
  const [autoMode, setAutoMode] = useState<'off' | 'usd' | 'eur' | 'binance'>(() => {
    if (autoTasaMode === 'off' || autoTasaMode === 'usd' || autoTasaMode === 'eur' || autoTasaMode === 'binance') return autoTasaMode;
    return (localStorage.getItem('pos_auto_tasa_mode') as 'off' | 'usd' | 'eur' | 'binance') || 'off';
  });

  // Auto BCV Interval / Fixed Time Settings
  const [autoInterval, setAutoInterval] = useState<string>(() => {
    return autoTasaInterval || localStorage.getItem('pos_auto_tasa_interval') || '10';
  });
  const [autoFixedTime, setAutoFixedTime] = useState<string>(() => {
    return autoTasaFixedTime || localStorage.getItem('pos_auto_tasa_fixed_time') || '17:00';
  });

  useEffect(() => {
    if (autoTasaMode === 'off' || autoTasaMode === 'usd' || autoTasaMode === 'eur' || autoTasaMode === 'binance') {
      setAutoMode(autoTasaMode);
    }
  }, [autoTasaMode]);

  useEffect(() => {
    if (autoTasaInterval) setAutoInterval(autoTasaInterval);
  }, [autoTasaInterval]);

  useEffect(() => {
    if (autoTasaFixedTime) setAutoFixedTime(autoTasaFixedTime);
  }, [autoTasaFixedTime]);

  const isAdmin = Boolean(
    currentUser && (
      currentUser.rol?.toUpperCase().includes('ADMIN') || 
      currentUser.rol?.toUpperCase() === 'ADMINISTRADOR' || 
      currentUser.rol?.toUpperCase() === 'SUPERADMIN' ||
      currentUser.permisos?.['tasas']?.admin || 
      currentUser.permisos?.['tasas']?.editar
    )
  );

  const persistAutoConfig = async (partial: { mode?: 'off' | 'usd' | 'eur' | 'binance'; interval?: string; fixedTime?: string }) => {
    if (onSaveAutoTasaConfig) {
      await onSaveAutoTasaConfig(partial);
    } else {
      if (partial.mode) localStorage.setItem('pos_auto_tasa_mode', partial.mode);
      if (partial.interval) localStorage.setItem('pos_auto_tasa_interval', partial.interval);
      if (partial.fixedTime) localStorage.setItem('pos_auto_tasa_fixed_time', partial.fixedTime);
      window.dispatchEvent(new Event('pos_auto_tasa_config_changed'));
    }
  };

  const handleUpdateInterval = async (val: string) => {
    if (!isServer) return;
    setAutoInterval(val);
    await persistAutoConfig({ interval: val });
    setSuccessMsg(`Frecuencia de sincronización automática cambiada a: ${val === 'fixed' ? 'Hora fija' : `Cada ${val} minutos`}`);
  };

  const handleUpdateFixedTime = async (val: string) => {
    if (!isServer) return;
    setAutoFixedTime(val);
    await persistAutoConfig({ fixedTime: val });
    setSuccessMsg(`Hora de sincronización diaria fijada a las: ${val}`);
  };

  const handleSelectAutoMode = async (mode: 'off' | 'usd' | 'eur' | 'binance') => {
    if (!isServer) {
      showAlert('El modo de sincronización de tasa solo puede cambiarse desde la caja principal (Servidor Central).', 'Control Centralizado de Tasa', 'info');
      return;
    }

    setAutoMode(mode);
    await persistAutoConfig({ mode });

    if (mode === 'off') {
      showAlert('Modo Manual Activado. Las tasas de cobro y vuelto que fije permanecerán sin cambios automáticos en todas las cajas.', 'Modo Manual', 'info');
      return;
    }

    const targetVal = mode === 'eur' ? eurRateNum : (mode === 'binance' ? binanceRateNum : usdRateNum);
    const modeName = mode === 'eur' ? '€ Euro BCV' : (mode === 'binance' ? 'Binance P2P (USDT)' : '$ Dólar BCV');

    if (targetVal > 0) {
      const targetStr = targetVal.toFixed(2);
      setInputDia(targetStr);
      setInputVuelto(targetStr);

      // Duplicate Prevention Check
      const todayStr = new Date().toISOString().substring(0, 10);
      const latestHistory = tasaHistory.length > 0 ? tasaHistory[tasaHistory.length - 1] : null;
      const latestDateStr = latestHistory?.fecha_actualizacion ? latestHistory.fecha_actualizacion.substring(0, 10) : '';

      const isDuplicate = latestHistory &&
        latestDateStr === todayStr &&
        Math.abs(latestHistory.tasa_cobro - targetVal) < 0.001 &&
        Math.abs(latestHistory.tasa_vuelto - targetVal) < 0.001;

      if (!isDuplicate) {
        onUpdateTasa(targetVal, targetVal);
        showAlert(`Tasa automática (${modeName}) activada y registrada a ${targetStr} Bs (Cobro y Vuelto).`, 'Tasa Aplicada', 'success');
      } else {
        showAlert(`Tasa automática (${modeName}) activada. La tasa ya se encuentra al día (${targetStr} Bs).`, 'Tasa Al Día', 'success');
      }
    } else {
      showAlert(`Modo Auto (${modeName}) activado. Al estar sin conexión a Internet o sin refrescar la referencia, el sistema continuará operando normalmente con la última tasa registrada (${tasaDia > 0 ? tasaDia.toFixed(2) : '—'} Bs) sin interrupciones.`, 'Modo Automático (Resguardo Offline)', 'info');
    }
  };

  // BCV + Binance State (Solo consulta informativa de Referencia; nunca sobrescribe tasas en modo Manual)
  const [bcvRates, setBcvRates] = useState<{
    usd: string;
    eur: string;
    fechaValor: string;
    binance: string;
    binanceBuy: string;
    binanceSell: string;
    binanceFuente: string;
  }>({ usd: '', eur: '', fechaValor: '', binance: '', binanceBuy: '', binanceSell: '', binanceFuente: '' });
  const [bcvLoading, setBcvLoading] = useState(false);
  const [bcvError, setBcvError] = useState('');

  const loadBcvRates = async () => {
    setBcvLoading(true);
    setBcvError('');
    try {
      const url = getApiUrl ? getApiUrl('/bcv') : '/api/bcv';
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data) {
          setBcvRates({
            usd: data.usd || '',
            eur: data.eur || '',
            fechaValor: data.fechaValor || '',
            binance: data.binance || '',
            binanceBuy: data.binanceBuy || '',
            binanceSell: data.binanceSell || '',
            binanceFuente: data.binanceFuente || ''
          });
        } else {
          setBcvError('No se recibió respuesta válida.');
        }
      } else {
        setBcvError('No se pudo conectar con el servidor.');
      }
    } catch (err) {
      console.warn('Fallo de red al consultar BCV/Binance (sin conexión a internet):', err);
      setBcvError('Sin conexión a Internet (Referencias no disponibles)');
    } finally {
      setBcvLoading(false);
    }
  };

  useEffect(() => {
    loadBcvRates();
    const interval = setInterval(loadBcvRates, 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  // Helper to parse BCV rates cleanly
  const parseBcvVal = (valStr: string) => {
    if (!valStr) return 0;
    let s = valStr.toString().trim();
    if (s.includes('.') && s.includes(',')) {
      s = s.lastIndexOf('.') < s.lastIndexOf(',')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
    } else if (s.includes(',')) {
      s = s.replace(/,/g, '.');
    }
    const cleaned = s;
    const num = parseFloat(cleaned);
    return isNaN(num) || num <= 0 ? 0 : num;
  };

  const eurRateNum = parseBcvVal(bcvRates.eur);
  const usdRateNum = parseBcvVal(bcvRates.usd);
  const binanceRateNum = parseBcvVal(bcvRates.binance);
  const binanceBuyNum = parseBcvVal(bcvRates.binanceBuy);
  const binanceSellNum = parseBcvVal(bcvRates.binanceSell);

  const isEurAvailable = !bcvLoading && !bcvError && eurRateNum > 0;
  const isUsdAvailable = !bcvLoading && !bcvError && usdRateNum > 0;
  const isBinanceAvailable = !bcvLoading && !bcvError && binanceRateNum > 0;

  const handleApplyRate = (type: 'eur' | 'usd' | 'binance', target: 'dia' | 'vuelto') => {
    const val = type === 'eur' ? eurRateNum : (type === 'binance' ? binanceRateNum : usdRateNum);
    if (val <= 0) return;
    const valStr = val.toFixed(2);
    if (target === 'dia') {
      setInputDia(valStr);
    } else {
      setInputVuelto(valStr);
    }
  };

  const handleConfirmClearHistory = async () => {
    const ok = await showConfirm(
      '¿Está seguro de eliminar de forma permanente todo el historial de cambios de tasa en la base de datos central? Esta acción no se puede deshacer.',
      'Vaciar Historial de Tasas',
      { confirmLabel: 'Sí, Vaciar Historial', isDanger: true }
    );

    if (ok && onClearHistory) {
      await onClearHistory();
      showAlert('Se ha eliminado todo el historial de tasas de cambio exitosamente.', 'Historial Vaciado', 'success');
    }
  };



  // Filtering states
  const [searchOperator, setSearchOperator] = useState('');
  const [searchDateFrom, setSearchDateFrom] = useState('');
  const [searchDateTo, setSearchDateTo] = useState('');

  // Filtering logic
  const filteredHistory = tasaHistory.filter(item => {
    // Operator search (case insensitive)
    if (searchOperator) {
      const opName = (item.usuario || '').toLowerCase();
      if (!opName.includes(searchOperator.toLowerCase())) {
        return false;
      }
    }
    
    // Date filters (substring prefix match of date yyyy-mm-dd)
    if (item.fecha_actualizacion) {
      const itemDateOnly = item.fecha_actualizacion.substring(0, 10); // "YYYY-MM-DD"
      if (searchDateFrom && itemDateOnly < searchDateFrom) {
        return false;
      }
      if (searchDateTo && itemDateOnly > searchDateTo) {
        return false;
      }
    }
    
    return true;
  });

  // Reversing to show most recent first
  const sortedFiltered = [...filteredHistory].reverse();
  const displayedHistory = sortedFiltered.slice(0, 20);

  const handleDownloadReport = () => {
    const title = `Reporte de Historial de Tipo de Cambio`;
    const dateStr = new Date().toLocaleString();
    const reportRows = sortedFiltered;

    let tableRowsHtml = "";
    reportRows.forEach(item => {
      const diff = item.tasa_cobro - item.tasa_vuelto;
      tableRowsHtml += `
        <tr>
          <td style="font-family: monospace; font-size: 10px;">${item.fecha_actualizacion}</td>
          <td style="text-align: right; font-weight: bold; font-family: monospace; color: #047857;">${item.tasa_cobro.toFixed(2)} Bs</td>
          <td style="text-align: right; font-weight: bold; font-family: monospace; color: #6d28d9;">${item.tasa_vuelto.toFixed(2)} Bs</td>
          <td style="text-align: center; font-weight: bold; font-family: monospace; color: ${diff > 0 ? '#c2410c' : '#047857'};">
            ${diff.toFixed(2)} Bs
          </td>
          <td>${item.usuario}</td>
        </tr>
      `;
    });

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      showAlert('No se pudo abrir la ventana del reporte. Habilite las ventanas emergentes (popups) en su navegador.', 'Popups Bloqueados', 'warning');
      return;
    }

    printWindow.document.write(`
      <html>
        <head>
          <title>${title}</title>
          <style>
            body {
              font-family: Arial, sans-serif;
              color: #333;
              margin: 30px;
              font-size: 11px;
            }
            .header {
              border-bottom: 2px solid #333;
              padding-bottom: 8px;
              margin-bottom: 15px;
              display: flex;
              justify-content: space-between;
              align-items: flex-end;
            }
            .header-left h1 {
              margin: 0 0 3px 0;
              font-size: 18px;
              color: #0f172a;
              letter-spacing: 0.5px;
            }
            .header-left p {
              margin: 0;
              color: #64748b;
              font-size: 10px;
            }
            .header-right {
              text-align: right;
              font-size: 9px;
              color: #64748b;
              line-height: 1.4;
            }
            h2 {
              font-size: 12px;
              text-transform: uppercase;
              color: #1e293b;
              margin-top: 0;
              margin-bottom: 12px;
              border-bottom: 1px solid #cbd5e1;
              padding-bottom: 4px;
              letter-spacing: 0.5px;
            }
            .report-table {
              width: 100%;
              border-collapse: collapse;
              margin-top: 10px;
            }
            .report-table th {
              background-color: #f1f5f9;
              border: 1px solid #cbd5e1;
              padding: 6px 8px;
              font-weight: bold;
              text-align: left;
              text-transform: uppercase;
              font-size: 9px;
              color: #475569;
            }
            .report-table td {
              border: 1px solid #e2e8f0;
              padding: 6px 8px;
            }
            .report-table tr:nth-child(even) {
              background-color: #f8fafc;
            }
            .report-summary {
              margin-top: 20px;
              border-top: 1px solid #cbd5e1;
              padding-top: 8px;
              text-align: right;
              font-size: 10px;
            }
            @media print {
              .no-print {
                display: none;
              }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="header-left">
              <h1>INVERSIONES NIQUITAO 3000 C.A.</h1>
              <p>RIF: J-41132631 | Tel: 0424-2042877</p>
            </div>
            <div class="header-right">
              <p><strong>Fecha Reporte:</strong> ${dateStr}</p>
              <p><strong>Filtros:</strong> ${searchOperator ? `Operador: ${searchOperator}` : 'Todos los operadores'} ${searchDateFrom ? `Desde: ${searchDateFrom}` : ''} ${searchDateTo ? `Hasta: ${searchDateTo}` : ''}</p>
            </div>
          </div>

          <h2>Historial de Modificaciones del Tipo de Cambio</h2>
          
          <table class="report-table">
            <thead>
              <tr>
                <th>Fecha/Hora</th>
                <th style="text-align: right;">Tasa Cobro</th>
                <th style="text-align: right;">Tasa Vuelto</th>
                <th style="text-align: center;">Diferencia</th>
                <th>Operador</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml || '<tr><td colspan="5" style="text-align: center;">No hay registros para mostrar con los filtros aplicados.</td></tr>'}
            </tbody>
          </table>

          <div class="report-summary">
            <p><strong>Total de Registros en Reporte:</strong> ${reportRows.length}</p>
          </div>

          <div class="no-print" style="margin-top: 20px; text-align: center;">
            <button onclick="window.print()" style="background: #0f172a; color: white; border: none; padding: 8px 16px; border-radius: 4px; font-weight: bold; cursor: pointer; font-family: sans-serif; font-size: 11px;">
              Imprimir / Guardar como PDF
            </button>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const valDia = parseBcvVal(inputDia);
    const valVuelto = inputVuelto ? parseBcvVal(inputVuelto) : valDia;

    if (isNaN(valDia) || valDia <= 0) {
      setErrorMsg('La Tasa del Día es obligatoria y debe ser mayor que 0.');
      return;
    }
    
    if (isNaN(valVuelto) || valVuelto <= 0) {
      setErrorMsg('La Tasa de Vuelto debe ser mayor que 0.');
      return;
    }

    try {
      const wasAuto = autoMode !== 'off';
      if (wasAuto || autoTasaMode !== 'off') {
        setAutoMode('off');
        await persistAutoConfig({ mode: 'off' });
      }
      const res = await onUpdateTasa(valDia, valVuelto);
      if (res !== false) {
        setSuccessMsg(
          wasAuto
            ? 'Tasas de cambio fijadas manualmente (Modo Manual activado para evitar sobrescritura automática).'
            : 'Tasas de cambio actualizadas exitosamente en modo Manual.'
        );
      } else {
        setErrorMsg('No se pudo guardar la tasa de cambio en la base de datos central. Verifique la conexión.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al actualizar la tasa de cambio.');
    }
  };

  const handleClear = () => {
    setInputDia('');
    setInputVuelto('');
    setErrorMsg('');
    setSuccessMsg('');
  };

  return (
    <div className="space-y-6 text-slate-800 font-mono text-xs">
      
      {/* HEADER WITH AUTO BCV MODE TOGGLE */}
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-extrabold text-winter-clientesStart tracking-wider flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-winter-clientesStart" />
              TASAS DE CAMBIO (AUDITORÍA DIARIA)
            </h1>
            <p className="text-xs text-slate-500 mt-1 font-sans">
              Establezca las tasas cambiarias de cobro y de vuelto del día en bolívares para las conversiones automáticas del POS.
            </p>
          </div>

          {/* AUTO BCV SELECTOR BUTTONS */}
          <div className="bg-slate-100 p-1.5 rounded-xl border border-slate-250 flex items-center gap-1 shrink-0 self-start sm:self-auto shadow-2xs font-sans">
            <span className="text-[10.5px] font-extrabold text-slate-500 uppercase px-2 hidden md:inline tracking-wider">
              Auto BCV:
            </span>

            {/* MANUAL BUTTON */}
            <button
              type="button"
              onClick={() => handleSelectAutoMode('off')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                autoMode === 'off'
                  ? 'bg-white text-slate-800 shadow-sm border border-slate-300'
                  : 'text-slate-500 hover:text-slate-800 hover:bg-slate-200/50'
              }`}
            >
              <span className="text-sm">⚙️</span>
              <span>Manual</span>
            </button>

            {/* AUTO USD BUTTON */}
            <button
              type="button"
              onClick={() => handleSelectAutoMode('usd')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                autoMode === 'usd'
                  ? 'bg-emerald-600 text-white shadow-sm font-extrabold ring-2 ring-emerald-300'
                  : 'text-emerald-700 hover:bg-emerald-50'
              }`}
            >
              <span className="text-sm">💵</span>
              <span>Auto $ BCV</span>
            </button>

            {/* AUTO EUR BUTTON */}
            <button
              type="button"
              onClick={() => handleSelectAutoMode('eur')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                autoMode === 'eur'
                  ? 'bg-indigo-600 text-white shadow-sm font-extrabold ring-2 ring-indigo-300'
                  : 'text-indigo-700 hover:bg-indigo-50'
              }`}
            >
              <span className="text-sm">💶</span>
              <span>Auto € BCV</span>
            </button>

            {/* AUTO BINANCE BUTTON */}
            <button
              type="button"
              onClick={() => handleSelectAutoMode('binance')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                autoMode === 'binance'
                  ? 'bg-slate-900 text-white shadow-sm font-extrabold ring-2 ring-amber-400'
                  : 'text-slate-700 hover:bg-slate-200/60'
              }`}
              title="Sincronizar tasa automáticamente con Binance P2P (USDT / VES)"
            >
              <BinanceLogo className="w-4 h-4 flex-shrink-0" />
              <span>Auto Binance</span>
            </button>
          </div>
        </div>

        {/* PARAMETRIZACIÓN DE FRECUENCIA AUTO BCV (ADMINISTRADOR) */}
        {autoMode !== 'off' && (
          <div className="bg-gradient-to-r from-slate-50 to-indigo-50/40 p-3 rounded-xl border border-indigo-100 flex flex-wrap items-center justify-between gap-3 text-xs font-sans animate-fadeIn">
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
              </span>
              <span className="font-extrabold text-slate-800">
                Sincronización Automática Activa ({autoMode === 'eur' ? '€ Euro BCV' : (autoMode === 'binance' ? '◆ Binance P2P USDT' : '$ Dólar BCV')}):
              </span>
              <span className="text-slate-500 text-[11px]">
                {autoInterval === 'fixed'
                  ? `Se actualiza diariamente a las ${autoFixedTime}`
                  : `Se valida cada ${autoInterval} minutos en segundo plano`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider whitespace-nowrap">
                ⏱️ Frecuencia:
              </label>
              {isAdmin ? (
                <div className="flex items-center gap-1.5">
                  <select
                    value={autoInterval}
                    onChange={(e) => handleUpdateInterval(e.target.value)}
                    className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs cursor-pointer"
                  >
                    <option value="10">⚡ Cada 10 minutos (Recomendado)</option>
                    <option value="15">⚡ Cada 15 minutos</option>
                    <option value="20">⚡ Cada 20 minutos</option>
                    <option value="30">⚡ Cada 30 minutos</option>
                    <option value="60">⚡ Cada 1 hora</option>
                    <option value="120">⚡ Cada 2 horas</option>
                    <option value="fixed">⏰ A una hora fija diaria</option>
                  </select>

                  {autoInterval === 'fixed' && (
                    <input
                      type="time"
                      value={autoFixedTime}
                      onChange={(e) => handleUpdateFixedTime(e.target.value)}
                      className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs cursor-pointer"
                      title="Hora de actualización automática diaria"
                    />
                  )}
                </div>
              ) : (
                <span className="text-[11px] bg-slate-200/80 px-2 py-1 rounded text-slate-600 font-bold">
                  {autoInterval === 'fixed' ? `Hora Fija: ${autoFixedTime}` : `Cada ${autoInterval} min`} (Configurado por Administrador)
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-xs font-sans">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-250 text-emerald-700 px-4 py-3 rounded-lg text-xs font-sans">
          {successMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* EDIT RATES COLUMN */}
        <div className="lg:col-span-5 space-y-6">
          
          {/* Active Rates Card - Light Styled */}
          <div className="bg-white border border-slate-200 p-5 rounded-xl space-y-4 shadow-sm">
            <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest border-b border-slate-100 pb-2 font-sans">
              Tasas Activas Hoy (Bs/$)
            </h2>
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-slate-50 p-4 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block font-sans">Tasa de Cobro (Día)</span>
                <span className="text-2xl font-black text-emerald-700 font-mono">
                  {tasaDia > 0 ? `${tasaDia.toFixed(2)} Bs` : '—'}
                </span>
                <span className="text-[9px] text-slate-400 block mt-1 font-sans">Aplicada al recibir pagos</span>
              </div>
              <div className="bg-slate-55 p-4 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block font-sans">Tasa de Vuelto</span>
                <span className="text-2xl font-black text-purple-750 font-mono">
                  {tasaVuelto > 0 ? `${tasaVuelto.toFixed(2)} Bs` : '—'}
                </span>
                <span className="text-[9px] text-slate-400 block mt-1 font-sans">Aplicada al entregar vuelto</span>
              </div>
            </div>
          </div>

          {/* Rate Update Form - Server Only */}
          <div className="bg-white border border-slate-200 p-5 rounded-xl space-y-4 shadow-sm">
            <h2 className="text-xs font-bold text-slate-550 uppercase tracking-widest border-b border-slate-100 pb-2 font-sans">
              Registrar Actualización Cambiaria
            </h2>

            {!isServer ? (
              <div className="bg-amber-50/80 border border-amber-200 p-4 rounded-lg text-amber-900 space-y-2">
                <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-amber-800 font-sans">
                  🔒 Control Centralizado de Tasa
                </div>
                <p className="text-[11px] font-sans text-amber-700 leading-relaxed">
                  La modificación del tipo de cambio sólo está permitida desde la <strong>Caja Principal / Servidor (CAJA_01)</strong>. 
                  Esta terminal cliente trabaja automáticamente con la tasa establecida por el servidor.
                </p>
              </div>
            ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="text-[10px] text-slate-500 block mb-1 font-sans">Tasa de Cobro (Bs / $ USD)</label>
                <div className="flex gap-1.5 items-center">
                  <div className="flex bg-slate-50 rounded border border-slate-300 items-center focus-within:bg-white focus-within:border-winter-clientesStart transition-all flex-1 min-w-0">
                    <span className="bg-slate-200 px-2.5 py-1.5 text-xs text-slate-700 border-r border-slate-300 font-bold">Bs</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      step="0.01"
                      min="0.01"
                      required
                      placeholder="Ej: 40.00"
                      value={inputDia}
                      onChange={(e) => setInputDia(e.target.value)}
                      className="bg-transparent border-none text-slate-800 text-xs px-2.5 py-1.5 w-full font-bold focus:outline-none min-w-0"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!isEurAvailable}
                    onClick={() => handleApplyRate('eur', 'dia')}
                    className="bg-amber-50 hover:bg-amber-100 disabled:bg-slate-100 text-amber-800 disabled:text-slate-400 border border-amber-300 disabled:border-slate-200 px-2.5 py-1.5 rounded text-[11px] font-bold font-sans transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed shadow-xs active:scale-95"
                    title={isEurAvailable ? `Aplicar Tasa Euro (${eurRateNum.toFixed(2)})` : 'Tasa Euro BCV no disponible'}
                  >
                    Aplicar Euro
                  </button>
                  <button
                    type="button"
                    disabled={!isUsdAvailable}
                    onClick={() => handleApplyRate('usd', 'dia')}
                    className="bg-sky-50 hover:bg-sky-100 disabled:bg-slate-100 text-sky-800 disabled:text-slate-400 border border-sky-300 disabled:border-slate-200 px-2 py-1.5 rounded text-[11px] font-bold font-sans transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed shadow-xs active:scale-95"
                    title={isUsdAvailable ? `Aplicar Tasa Dólar (${usdRateNum.toFixed(2)})` : 'Tasa Dólar BCV no disponible'}
                  >
                    Aplicar $
                  </button>
                  <button
                    type="button"
                    disabled={!isBinanceAvailable}
                    onClick={() => handleApplyRate('binance', 'dia')}
                    className="bg-yellow-50 hover:bg-yellow-100 disabled:bg-slate-100 text-yellow-900 disabled:text-slate-400 border border-yellow-400 disabled:border-slate-200 px-2 py-1.5 rounded text-[11px] font-extrabold font-sans transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed shadow-xs active:scale-95"
                    title={isBinanceAvailable ? `Aplicar Tasa Binance P2P (${binanceRateNum.toFixed(2)})` : 'Tasa Binance no disponible'}
                  >
                    Binance
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-500 block mb-1 font-sans">
                  Tasa de Vuelto (Bs / $ USD) <span className="text-slate-400 font-sans font-normal">(Opcional, copia Cobro si está vacía)</span>
                </label>
                <div className="flex gap-1.5 items-center">
                  <div className="flex bg-slate-55 rounded border border-slate-300 items-center focus-within:bg-white focus-within:border-winter-clientesStart transition-all flex-1 min-w-0">
                    <span className="bg-slate-200 px-2.5 py-1.5 text-xs text-slate-700 border-r border-slate-300 font-bold">Bs</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      step="0.01"
                      min="0.01"
                      placeholder="Ej: 39.50"
                      value={inputVuelto}
                      onChange={(e) => setInputVuelto(e.target.value)}
                      className="bg-transparent border-none text-slate-800 text-xs px-2.5 py-1.5 w-full font-bold focus:outline-none min-w-0"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!isEurAvailable}
                    onClick={() => handleApplyRate('eur', 'vuelto')}
                    className="bg-amber-50 hover:bg-amber-100 disabled:bg-slate-100 text-amber-800 disabled:text-slate-400 border border-amber-300 disabled:border-slate-200 px-2 py-1.5 rounded text-[11px] font-bold font-sans transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed shadow-xs active:scale-95"
                    title={isEurAvailable ? `Aplicar Tasa Euro (${eurRateNum.toFixed(2)})` : 'Tasa Euro BCV no disponible'}
                  >
                    Aplicar Euro
                  </button>
                  <button
                    type="button"
                    disabled={!isUsdAvailable}
                    onClick={() => handleApplyRate('usd', 'vuelto')}
                    className="bg-sky-50 hover:bg-sky-100 disabled:bg-slate-100 text-sky-800 disabled:text-slate-400 border border-sky-300 disabled:border-slate-200 px-2 py-1.5 rounded text-[11px] font-bold font-sans transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed shadow-xs active:scale-95"
                    title={isUsdAvailable ? `Aplicar Tasa Dólar (${usdRateNum.toFixed(2)})` : 'Tasa Dólar BCV no disponible'}
                  >
                    Aplicar $
                  </button>
                  <button
                    type="button"
                    disabled={!isBinanceAvailable}
                    onClick={() => handleApplyRate('binance', 'vuelto')}
                    className="bg-yellow-50 hover:bg-yellow-100 disabled:bg-slate-100 text-yellow-900 disabled:text-slate-400 border border-yellow-400 disabled:border-slate-200 px-2 py-1.5 rounded text-[11px] font-extrabold font-sans transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed shadow-xs active:scale-95"
                    title={isBinanceAvailable ? `Aplicar Tasa Binance P2P (${binanceRateNum.toFixed(2)})` : 'Tasa Binance no disponible'}
                  >
                    Binance
                  </button>
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleClear}
                  className="w-1/3 bg-slate-100 border border-slate-250 text-slate-600 py-2.5 rounded font-sans text-xs hover:bg-slate-200 transition-all"
                >
                  Limpiar
                </button>
                <button
                  type="submit"
                  className="w-2/3 bg-winter-clientesStart hover:bg-winter-clientesEnd text-white py-2.5 rounded font-bold font-sans text-xs tracking-wider transition-all"
                >
                  CONFIRMAR ACTUALIZACIÓN
                </button>
              </div>
            </form>
            )}
          </div>
        </div>

        {/* Right Column: BCV Reference Card */}
        <div className="lg:col-span-7">
            {/* BCV Reference Rates Card */}
            <div className="bg-white border border-slate-200 p-5 rounded-xl space-y-4 shadow-sm h-full flex flex-col justify-between">
              <div className="flex justify-between items-center border-b border-slate-100 pb-2">
                <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2 font-sans">
                  <Layers className="w-4 h-4 text-blue-600" />
                  Referencia Oficial BCV &amp; Binance
                </h2>
                <button
                  type="button"
                  onClick={loadBcvRates}
                  disabled={bcvLoading}
                  className="text-[10px] text-blue-600 hover:text-blue-700 font-sans font-bold flex items-center gap-1 active:scale-95 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${bcvLoading ? 'animate-spin' : ''}`} />
                  <span>{bcvLoading ? 'Cargando...' : 'Actualizar'}</span>
                </button>
              </div>

              <div 
                className="text-white rounded-xl p-6 flex flex-col items-center justify-center flex-grow relative overflow-hidden border border-blue-900/50 shadow-2xl my-2"
                style={{ background: 'linear-gradient(135deg, #0a192f, #0d2b45)' }}
              >
                {/* BCV Header */}
                <div className="flex flex-col items-center border-b border-white/10 pb-4 w-full mb-4 text-center">
                  <div className="bg-white rounded-full p-2 w-14 h-14 flex items-center justify-center mb-2 shadow-md">
                    <span className="font-serif font-black text-[#0d2b45] text-sm">BCV</span>
                  </div>
                  <span className="text-[11px] uppercase tracking-widest text-sky-300 font-black font-mono">Banco Central de Venezuela</span>
                  <span className="text-[9px] uppercase tracking-wider text-slate-300 font-bold font-sans">Tipo de Cambio de Referencia</span>
                </div>

                {bcvError ? (
                  <div className="text-xs text-sky-200/80 font-sans text-center py-4 flex flex-col items-center gap-2">
                    <span>{bcvError}</span>
                    <span className="text-[10px] text-slate-400 italic">Se mantendrán las tasas locales sin interrupciones.</span>
                  </div>
                ) : (
                  <div className="w-full max-w-md space-y-3.5 font-sans">
                    {/* EUR Rate */}
                    <div className="flex justify-between items-center bg-white/5 rounded-lg px-5 py-2.5 border border-white/5 hover:bg-white/10 transition-all">
                      <span className="text-xs font-extrabold flex items-center gap-2">
                        <span className="text-amber-400 text-base">€</span> EUR (Euro)
                      </span>
                      <span className="text-[15px] font-black font-mono tracking-wider text-sky-50">
                        {eurRateNum > 0 ? eurRateNum.toFixed(4) : '—'}
                      </span>
                    </div>
                    
                    {/* USD Rate */}
                    <div className="flex justify-between items-center bg-white/5 rounded-lg px-5 py-2.5 border border-white/5 hover:bg-white/10 transition-all">
                      <span className="text-xs font-extrabold flex items-center gap-2">
                        <span className="text-emerald-400 text-base">$</span> USD (Dólar)
                      </span>
                      <span className="text-[15px] font-black font-mono tracking-wider text-sky-50">
                        {usdRateNum > 0 ? usdRateNum.toFixed(4) : '—'}
                      </span>
                    </div>

                    {/* BINANCE P2P USDT/VES Rate (Uniforme con EUR y USD) */}
                    <div className="flex justify-between items-center bg-white/5 rounded-lg px-5 py-2.5 border border-white/5 hover:bg-white/10 transition-all">
                      <div className="flex flex-col">
                        <span className="text-xs font-extrabold flex items-center gap-2 text-white">
                          <BinanceLogo className="w-4 h-4 flex-shrink-0" /> Binance (USDT / P2P)
                        </span>
                        {binanceBuyNum > 0 && binanceSellNum > 0 && (
                          <span className="text-[9.5px] text-slate-400 font-mono pl-6">
                            Compra: {binanceBuyNum.toFixed(2)} · Venta: {binanceSellNum.toFixed(2)}
                          </span>
                        )}
                      </div>
                      <span className="text-[15px] font-black font-mono tracking-wider text-sky-50">
                        {binanceRateNum > 0 ? binanceRateNum.toFixed(4) : '—'}
                      </span>
                    </div>

                    {/* Value Date */}
                    <div className="text-center pt-2 text-[10px] text-slate-450 font-semibold border-t border-white/5">
                      Fecha Valor BCV: <span className="text-slate-300 font-mono font-bold">{bcvRates.fechaValor || 'No disponible'}</span>
                      {bcvRates.binanceFuente && (
                        <span className="block text-[9.5px] text-slate-400 mt-0.5">
                          Fuente USDT: {bcvRates.binanceFuente}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

        </div> {/* Close first grid */}

        {/* LOG HISTORY FULL WIDTH SECTION */}
        <div className="mt-8">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col h-[500px]">
            <div className="bg-slate-50 px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-xs font-bold text-slate-600 uppercase tracking-widest flex items-center gap-2 font-sans">
                <Clock className="w-4 h-4 text-winter-clientesStart" />
                Historial de Modificaciones del Tipo de Cambio
              </h2>
              <div className="flex items-center gap-3">
                <span className="text-[10px] bg-slate-200 border border-slate-300 px-2.5 py-0.5 rounded text-slate-600 font-sans">
                  {displayedHistory.length === filteredHistory.length 
                    ? `${filteredHistory.length} registros` 
                    : `Mostrando ${displayedHistory.length} de ${filteredHistory.length} registros`
                  }
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={handleConfirmClearHistory}
                    className="flex items-center gap-1.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 px-3 py-1 rounded text-[11px] font-bold font-sans transition-all shadow-sm"
                    title="Vaciar todo el historial de tipo de cambio en la base de datos (Exclusivo Administrador)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Vaciar Historial</span>
                  </button>
                )}
              </div>
            </div>


            {/* FILTERS SECTION */}
            <div className="bg-slate-50 border-b border-slate-200 px-5 py-3 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div className="space-y-1">
                <label className="text-[9px] text-slate-500 font-sans block uppercase font-bold flex items-center gap-1">
                  <Search className="w-3 h-3" /> Operador
                </label>
                <input
                  type="text"
                  placeholder="Buscar operador..."
                  value={searchOperator}
                  onChange={(e) => setSearchOperator(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1 text-[11px] font-sans outline-none focus:border-winter-clientesStart focus:ring-1 focus:ring-winter-clientesStart"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[9px] text-slate-500 font-sans block uppercase font-bold flex items-center gap-1">
                  <Calendar className="w-3 h-3" /> Desde
                </label>
                <input
                  type="date"
                  value={searchDateFrom}
                  onChange={(e) => setSearchDateFrom(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded px-2 py-0.5 text-[11px] font-sans outline-none focus:border-winter-clientesStart focus:ring-1 focus:ring-winter-clientesStart"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[9px] text-slate-500 font-sans block uppercase font-bold flex items-center gap-1">
                  <Calendar className="w-3 h-3" /> Hasta
                </label>
                <input
                  type="date"
                  value={searchDateTo}
                  onChange={(e) => setSearchDateTo(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded px-2 py-0.5 text-[11px] font-sans outline-none focus:border-winter-clientesStart focus:ring-1 focus:ring-winter-clientesStart"
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={handleDownloadReport}
                  className="w-full bg-slate-800 hover:bg-slate-900 text-white py-1.5 px-3 rounded font-bold font-sans text-[10px] tracking-wider transition-all flex items-center justify-center gap-1 shadow-sm"
                  title="Generar y abrir reporte de auditoría PDF de tipo de cambio"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Reporte
                </button>
              </div>
            </div>

            <div className="flex-grow overflow-y-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-555">
                  <tr>
                    <th className="px-4 py-3 font-sans uppercase">Fecha/Hora</th>
                    <th className="px-4 py-3 text-right font-sans uppercase">Tasa Cobro</th>
                    <th className="px-4 py-3 text-right font-sans uppercase">Tasa Vuelto</th>
                    <th className="px-4 py-3 text-center font-sans uppercase">Diferencia</th>
                    <th className="px-4 py-3 font-sans uppercase">Operador</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 select-text">
                  {displayedHistory.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="text-center py-12 text-slate-400 font-sans">
                        No se encontraron modificaciones con los filtros ingresados.
                      </td>
                    </tr>
                  ) : (
                    displayedHistory.map(item => {
                      const diff = item.tasa_cobro - item.tasa_vuelto;
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/50">
                          <td className="px-4 py-3 font-mono text-slate-450">{item.fecha_actualizacion}</td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">{item.tasa_cobro.toFixed(2)} Bs</td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-purple-750">{item.tasa_vuelto.toFixed(2)} Bs</td>
                          <td className="px-4 py-3 text-center font-mono font-bold">
                            <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] border ${
                              diff > 0 
                                ? 'bg-orange-50 border-orange-200 text-orange-700' 
                                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            }`}>
                              <Shuffle className="w-2.5 h-2.5" />
                              {diff.toFixed(2)} Bs
                            </span>
                          </td>
                          <td className="px-4 py-3 font-sans">{item.usuario}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

      </div>
    );
  }