import { useState, useEffect, useCallback } from 'react';
import {
  Store, RefreshCw, Clock, User, Wallet, ArrowDownUp, Lock, CreditCard,
  RotateCcw, Calendar, ChevronDown, ChevronRight, X, CheckCircle2
} from 'lucide-react';
import { getApiBaseUrl } from '../utils';
import MobileMovimientoCajaModal from './MobileMovimientoCajaModal';
import MobileCierreCajaModal from './MobileCierreCajaModal';
import MobileAbonoModal from './MobileAbonoModal';
import MobileDevolucionModal from './MobileDevolucionModal';

interface CajaLive {
  id: number;
  terminal: string;
  cajero: string;
  fechaApertura: string;
  aperturaUsd: number;
  aperturaVes: number;
  salesUsd: number;
  salesVes: number;
  cashSalesUsd?: number;
  cashSalesVes?: number;
  cashExpectedUsd: number;
  cashExpectedVes: number;
  electronicUsd: number;
  entradasUsd?: number;
  salidasUsd?: number;
  totalTickets: number;
  status: string;
}

interface CajaClosed extends CajaLive {
  fechaCierre: string;
  realUsd: number;
  realVes: number;
  diffUsd: number;
  diffVes: number;
  utilidadUsd?: number;
  vueltosEntregadosUsd?: number;
  vueltosEntregadosVes?: number;
  abonoClientesUsd?: number;
  abonoClientesVes?: number;
  pagosEfectivoUsd?: number;
  pagosEfectivoBsVes?: number;
  pagosPuntoVes?: number;
  pagosPagoMovilVes?: number;
  pagosBiopagoVes?: number;
  pagosTransferenciaVes?: number;
  pagosTarjetaUsd?: number;
  pagosZelleUsd?: number;
  pagosBinanceUsd?: number;
  pagosPayPalUsd?: number;
  pagosCreditoUsd?: number;
  pagosCasheaUsd?: number;
}

interface MobileCajasProps {
  initialDateRange?: { desde: string; hasta: string } | null;
}

const getTodayYMD = () => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const formatShortDate = (ymd: string) => {
  if (!ymd || ymd.length < 10) return ymd;
  const [, m, d] = ymd.split('-');
  return `${d}/${m}`;
};

type DatePreset = 'hoy' | 'ayer' | '7dias' | 'mes' | 'custom';
type StatusFilter = 'todas' | 'abiertas' | 'cerradas';

export default function MobileCajas({ initialDateRange }: MobileCajasProps) {
  const [openCajas, setOpenCajas] = useState<CajaLive[]>([]);
  const [closedCajas, setClosedCajas] = useState<CajaClosed[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('todas');
  const [fechaDesde, setFechaDesde] = useState<string>(() => initialDateRange?.desde || getTodayYMD());
  const [fechaHasta, setFechaHasta] = useState<string>(() => initialDateRange?.hasta || getTodayYMD());
  const [activePreset, setActivePreset] = useState<DatePreset>(() => {
    const t = getTodayYMD();
    if (initialDateRange && (initialDateRange.desde !== t || initialDateRange.hasta !== t)) return 'custom';
    return 'hoy';
  });
  const [showCustomDates, setShowCustomDates] = useState<boolean>(false);

  // Modal States
  const [isMovModalOpen, setIsMovModalOpen] = useState(false);
  const [selectedCajaMov, setSelectedCajaMov] = useState<CajaLive | null>(null);
  const [isCierreModalOpen, setIsCierreModalOpen] = useState(false);
  const [selectedCajaCierre, setSelectedCajaCierre] = useState<CajaLive | null>(null);
  const [isAbonoModalOpen, setIsAbonoModalOpen] = useState(false);
  const [selectedCajaAbono, setSelectedCajaAbono] = useState<CajaLive | null>(null);
  const [isDevModalOpen, setIsDevModalOpen] = useState(false);
  const [selectedCajaDev, setSelectedCajaDev] = useState<CajaLive | null>(null);
  const [selectedClosedDetail, setSelectedClosedDetail] = useState<CajaClosed | null>(null);

  useEffect(() => {
    if (initialDateRange?.desde && initialDateRange?.hasta) {
      setFechaDesde(initialDateRange.desde);
      setFechaHasta(initialDateRange.hasta);
      const t = getTodayYMD();
      setActivePreset(initialDateRange.desde === t && initialDateRange.hasta === t ? 'hoy' : 'custom');
    }
  }, [initialDateRange]);

  const applyPreset = (preset: DatePreset) => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    setActivePreset(preset);
    if (preset === 'hoy') {
      const t = toYMD(now);
      setFechaDesde(t);
      setFechaHasta(t);
      setShowCustomDates(false);
    } else if (preset === 'ayer') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const yStr = toYMD(y);
      setFechaDesde(yStr);
      setFechaHasta(yStr);
      setShowCustomDates(false);
    } else if (preset === '7dias') {
      const past = new Date(now);
      past.setDate(past.getDate() - 6);
      setFechaDesde(toYMD(past));
      setFechaHasta(toYMD(now));
      setShowCustomDates(false);
    } else if (preset === 'mes') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      setFechaDesde(toYMD(first));
      setFechaHasta(toYMD(now));
      setShowCustomDates(false);
    } else if (preset === 'custom') {
      setShowCustomDates(prev => !prev);
    }
  };

  const fetchCajas = useCallback(async (isManual = false, desde = fechaDesde, hasta = fechaHasta) => {
    if (isManual) setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (desde) params.set('desde', desde);
      if (hasta) params.set('hasta', hasta);
      const res = await fetch(`${getApiBaseUrl()}/manager/cajas-resumen?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setOpenCajas(Array.isArray(json.openCajas) ? json.openCajas : []);
        setClosedCajas(Array.isArray(json.closedCajas) ? json.closedCajas : []);
      }
    } catch (err) {
      console.error('Error fetching cajas resumen:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fechaDesde, fechaHasta]);

  useEffect(() => {
    fetchCajas(true, fechaDesde, fechaHasta);
  }, [fechaDesde, fechaHasta, fetchCajas]);

  const isTodaySelected = activePreset === 'hoy' && fechaDesde === getTodayYMD() && fechaHasta === getTodayYMD();

  useEffect(() => {
    if (!isTodaySelected) return;
    const interval = setInterval(() => fetchCajas(false, fechaDesde, fechaHasta), 12000);
    return () => clearInterval(interval);
  }, [isTodaySelected, fechaDesde, fechaHasta, fetchCajas]);

  const showOpen = statusFilter === 'todas' || statusFilter === 'abiertas';
  const showClosed = statusFilter === 'todas' || statusFilter === 'cerradas';

  const visibleOpen = showOpen ? openCajas : [];
  const visibleClosed = showClosed ? closedCajas : [];

  const totalOpenCashUSD = openCajas.reduce((acc, c) => acc + (c.cashExpectedUsd || 0), 0);
  const totalOpenCashVES = openCajas.reduce((acc, c) => acc + (c.cashExpectedVes || 0), 0);
  const totalClosedCashUSD = closedCajas.reduce((acc, c) => acc + (c.realUsd || 0), 0);
  const totalClosedCashVES = closedCajas.reduce((acc, c) => acc + (c.realVes || 0), 0);

  const displayedCashUSD = statusFilter === 'cerradas'
    ? totalClosedCashUSD
    : statusFilter === 'abiertas'
      ? totalOpenCashUSD
      : (openCajas.length > 0 ? totalOpenCashUSD : totalClosedCashUSD);

  const displayedCashVES = statusFilter === 'cerradas'
    ? totalClosedCashVES
    : statusFilter === 'abiertas'
      ? totalOpenCashVES
      : (openCajas.length > 0 ? totalOpenCashVES : totalClosedCashVES);

  const totalSalesUSD =
    visibleOpen.reduce((acc, c) => acc + (c.salesUsd || 0), 0) +
    visibleClosed.reduce((acc, c) => acc + (c.salesUsd || 0), 0);

  const periodBadge = isTodaySelected
    ? 'Hoy'
    : activePreset === 'ayer'
      ? `Ayer (${formatShortDate(fechaDesde)})`
      : fechaDesde === fechaHasta
        ? formatShortDate(fechaDesde)
        : `${formatShortDate(fechaDesde)} - ${formatShortDate(fechaHasta)}`;

  return (
    <div className="space-y-3.5 pb-24 pt-2 px-3">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between shadow-lg">
        <div>
          <h2 className="text-base font-black text-white flex items-center gap-2">
            <Store className="w-5 h-5 text-blue-400" />
            Monitor de Cajas & Cierres
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Cajas en vivo y arqueos cerrados ({periodBadge})
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchCajas(true)}
          disabled={refreshing}
          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 border border-slate-700 transition"
          title="Refrescar estado de cajas"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-blue-400' : ''}`} />
        </button>
      </div>

      {/* Status Filter + Date Range Filter */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-2.5 space-y-2.5 shadow">
        {/* Status Filter Pills */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setStatusFilter('todas')}
            className={`py-1.5 rounded-lg transition ${
              statusFilter === 'todas'
                ? 'bg-blue-600 text-white shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Todas ({openCajas.length + closedCajas.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('abiertas')}
            className={`py-1.5 rounded-lg transition ${
              statusFilter === 'abiertas'
                ? 'bg-emerald-600 text-white shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Abiertas ({openCajas.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('cerradas')}
            className={`py-1.5 rounded-lg transition ${
              statusFilter === 'cerradas'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Cerradas ({closedCajas.length})
          </button>
        </div>

        {/* Date Presets */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {[
            { id: 'hoy', label: 'Hoy' },
            { id: 'ayer', label: 'Ayer' },
            { id: '7dias', label: '7 días' },
            { id: 'mes', label: 'Mes' }
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id as DatePreset)}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-bold whitespace-nowrap transition active:scale-95 ${
                activePreset === p.id
                  ? 'bg-blue-600/25 text-blue-300 border border-blue-500/50'
                  : 'bg-slate-800/80 text-slate-400 hover:text-white border border-slate-700/60'
              }`}
            >
              {p.label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => {
              setActivePreset('custom');
              setShowCustomDates(prev => !prev);
            }}
            className={`ml-auto px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 whitespace-nowrap border transition active:scale-95 ${
              activePreset === 'custom' || showCustomDates
                ? 'bg-indigo-600/20 border-indigo-500/60 text-indigo-300'
                : 'bg-slate-800/80 border-slate-700/60 text-slate-300 hover:text-white'
            }`}
          >
            <Calendar className="w-3 h-3 text-blue-400" />
            <span>{activePreset === 'custom' ? periodBadge : 'Fechas'}</span>
            <ChevronDown className={`w-3 h-3 transition-transform ${showCustomDates ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {showCustomDates && (
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800">
            <div>
              <label className="text-[10px] font-bold text-slate-400 block mb-1">Desde</label>
              <input
                type="date"
                value={fechaDesde}
                max={getTodayYMD()}
                onChange={(e) => {
                  const val = e.target.value;
                  setFechaDesde(val);
                  if (val && fechaHasta && val > fechaHasta) setFechaHasta(val);
                  setActivePreset('custom');
                }}
                className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-400 block mb-1">Hasta</label>
              <input
                type="date"
                value={fechaHasta}
                max={getTodayYMD()}
                onChange={(e) => {
                  const val = e.target.value;
                  setFechaHasta(val);
                  if (val && fechaDesde && val < fechaDesde) setFechaDesde(val);
                  setActivePreset('custom');
                }}
                className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}
      </div>

      {/* Global Cash & Sales Summary Card */}
      <div className="bg-gradient-to-br from-emerald-950/80 via-slate-900 to-slate-900 border border-emerald-800/40 rounded-2xl p-4 shadow-md space-y-2">
        <span className="text-[11px] uppercase tracking-wider font-bold text-emerald-400 flex items-center gap-1.5">
          <Wallet className="w-3.5 h-3.5 text-emerald-400" />
          <span>
            {statusFilter === 'cerradas' || (statusFilter === 'todas' && openCajas.length === 0 && closedCajas.length > 0)
              ? `Efectivo Contado en Cierres (${periodBadge})`
              : 'Efectivo Total en Gavetas (Cajas Abiertas)'}
          </span>
        </span>

        <div className="flex items-baseline justify-between">
          <div>
            <span className="text-2xl font-black text-white font-mono">
              ${displayedCashUSD.toFixed(2)}
            </span>
            <span className="text-xs text-emerald-300 font-mono block mt-0.5 font-bold">
              {displayedCashVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
            </span>
          </div>

          <div className="text-right">
            <span className="text-[10px] text-slate-400 block font-medium">Ventas ({periodBadge})</span>
            <span className="text-base font-black text-white font-mono">
              ${totalSalesUSD.toFixed(2)} USD
            </span>
            <span className="text-[10px] text-slate-400 block">
              {openCajas.length} abierta(s) · {closedCajas.length} cerrada(s)
            </span>
          </div>
        </div>
      </div>

      {/* Cajas List */}
      {loading ? (
        <div className="text-center py-12 text-slate-400">
          <RefreshCw className="w-8 h-8 animate-spin text-blue-500 mx-auto mb-3" />
          <p className="text-xs font-semibold">Consultando terminales y cierres...</p>
        </div>
      ) : visibleOpen.length === 0 && visibleClosed.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-slate-400">
          <Store className="w-12 h-12 text-slate-600 mx-auto mb-3" />
          <p className="font-bold text-slate-200 text-sm">
            {statusFilter === 'abiertas'
              ? 'No hay cajas abiertas en este momento'
              : statusFilter === 'cerradas'
                ? `No hay cajas cerradas (${periodBadge})`
                : `No hay cajas abiertas ni cerradas (${periodBadge})`}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {statusFilter === 'abiertas' && closedCajas.length > 0
              ? `Hay ${closedCajas.length} cierre(s) registrado(s) en ${periodBadge}. Cambia el filtro a "Todas" o "Cerradas" para verlos.`
              : 'Prueba cambiando el filtro de fechas para consultar días anteriores.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* OPEN REGISTERS */}
          {visibleOpen.map((caja) => {
            const openTime = caja.fechaApertura
              ? caja.fechaApertura.length >= 16
                ? caja.fechaApertura.substring(11, 16)
                : caja.fechaApertura
              : '--:--';

            return (
              <div key={`open-${caja.id}`} className="bg-slate-900 border border-emerald-800/50 rounded-2xl p-4 shadow-md relative overflow-hidden space-y-3">
                {/* Header Row: Terminal Name & Status */}
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    <h3 className="font-black text-sm text-white">{caja.terminal}</h3>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950/80 text-emerald-300 border border-emerald-700/50 font-bold">
                      Abierta
                    </span>
                  </div>
                  <div className="flex items-center gap-1 text-slate-400 text-[11px] font-mono">
                    <Clock className="w-3 h-3 text-slate-500" />
                    <span>Apertura: {openTime}</span>
                  </div>
                </div>

                {/* Cashier and Initial Base Info */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center gap-2 bg-slate-800/50 p-2 rounded-xl border border-slate-800">
                    <User className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />
                    <div className="min-w-0">
                      <span className="text-[10px] text-slate-400 block font-medium">Cajero Activo</span>
                      <span className="font-bold text-white truncate block">{caja.cajero}</span>
                    </div>
                  </div>

                  <div className="bg-slate-800/50 p-2 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 block font-medium">Base Apertura</span>
                    <span className="font-black font-mono text-slate-200 text-xs block">
                      ${caja.aperturaUsd.toFixed(2)} · {caja.aperturaVes.toLocaleString('es-VE', { minimumFractionDigits: 0 })} Bs
                    </span>
                  </div>
                </div>

                {/* Live Cash Balances */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-800/80 rounded-xl p-3 border border-emerald-500/30">
                    <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">
                      Efectivo en Gaveta ($)
                    </span>
                    <span className="text-xl font-black text-emerald-400 font-mono block mt-0.5">
                      ${caja.cashExpectedUsd.toFixed(2)}
                    </span>
                  </div>

                  <div className="bg-slate-800/80 rounded-xl p-3 border border-blue-500/30">
                    <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">
                      Efectivo en Gaveta (Bs)
                    </span>
                    <span className="text-base font-black text-blue-300 font-mono block mt-0.5 truncate">
                      {caja.cashExpectedVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                </div>

                {/* Breakdown and Turn Totals */}
                <div className="pt-2 border-t border-slate-800/80 grid grid-cols-3 gap-1 text-[11px] text-center text-slate-300">
                  <div className="bg-slate-950/60 p-1.5 rounded-lg border border-slate-800">
                    <span className="text-[9px] text-slate-500 uppercase block font-bold">Ventas Turno</span>
                    <strong className="text-white font-mono">${caja.salesUsd.toFixed(2)}</strong>
                  </div>

                  <div className="bg-slate-950/60 p-1.5 rounded-lg border border-slate-800">
                    <span className="text-[9px] text-slate-500 uppercase block font-bold">Digital / Tarj</span>
                    <strong className="text-purple-300 font-mono">${caja.electronicUsd.toFixed(2)}</strong>
                  </div>

                  <div className="bg-slate-950/60 p-1.5 rounded-lg border border-slate-800">
                    <span className="text-[9px] text-slate-500 uppercase block font-bold">Comprobantes</span>
                    <strong className="text-blue-400 font-mono">{caja.totalTickets}</strong>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="pt-2 border-t border-slate-800 space-y-1.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCajaMov(caja);
                        setIsMovModalOpen(true);
                      }}
                      className="py-2 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95"
                    >
                      <ArrowDownUp className="w-3.5 h-3.5 text-blue-400" />
                      <span>Movimiento (+ / -)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCajaAbono(caja);
                        setIsAbonoModalOpen(true);
                      }}
                      className="py-2 px-2 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Abono Cliente</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCajaDev(caja);
                        setIsDevModalOpen(true);
                      }}
                      className="py-2 px-2 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-purple-300 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-purple-400" />
                      <span>Devolución</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCajaCierre(caja);
                        setIsCierreModalOpen(true);
                      }}
                      className="py-2 px-2 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95"
                    >
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      <span>Cerrar Turno</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {/* CLOSED REGISTERS */}
          {visibleClosed.map((cierre) => {
            const isCuadrada = Math.abs(cierre.diffUsd || 0) < 0.01;
            const isSobrante = (cierre.diffUsd || 0) > 0.01;
            const cierreTime = cierre.fechaCierre ? cierre.fechaCierre.substring(0, 16) : 'N/D';
            const openTime = cierre.fechaApertura ? cierre.fechaApertura.substring(11, 16) : '--:--';

            return (
              <div
                key={`closed-${cierre.id}`}
                onClick={() => setSelectedClosedDetail(cierre)}
                className="bg-slate-900 border border-slate-800 hover:border-indigo-500/50 rounded-2xl p-4 shadow-md space-y-3 cursor-pointer transition active:scale-[0.99]"
              >
                {/* Header */}
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-500 shrink-0"></span>
                    <h3 className="font-black text-sm text-white truncate">{cierre.terminal}</h3>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 font-bold shrink-0">
                      Cerrada
                    </span>
                  </div>

                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border shrink-0 ${
                    isCuadrada
                      ? 'bg-emerald-950/80 text-emerald-300 border-emerald-800'
                      : isSobrante
                        ? 'bg-blue-950/80 text-blue-300 border-blue-800'
                        : 'bg-rose-950/80 text-rose-300 border-rose-800'
                  }`}>
                    {isCuadrada
                      ? 'Cuadrada'
                      : isSobrante
                        ? `+$${cierre.diffUsd.toFixed(2)}`
                        : `-$${Math.abs(cierre.diffUsd).toFixed(2)}`}
                  </span>
                </div>

                {/* Cashier & Time */}
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-indigo-400" />
                    <strong className="text-slate-200">{cierre.cajero}</strong>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px]">
                    <Clock className="w-3 h-3 text-slate-500" />
                    <span>{openTime} → {cierreTime.substring(11, 16) || cierreTime}</span>
                  </span>
                </div>

                {/* Key Metrics */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-950/70 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Ventas del Turno</span>
                    <span className="text-base font-black text-white font-mono">${cierre.salesUsd.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 block">{cierre.totalTickets} tickets</span>
                  </div>

                  <div className="bg-slate-950/70 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Efectivo Contado</span>
                    <span className="text-base font-black text-emerald-400 font-mono">${cierre.realUsd.toFixed(2)}</span>
                    <span className="text-[10px] text-blue-300/80 font-mono block truncate">
                      {cierre.realVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                </div>

                {/* Footer */}
                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px]">
                  <span className="text-slate-400 font-mono">Cierre: {cierreTime}</span>
                  <span className="text-indigo-400 font-bold flex items-center gap-1">
                    <span>Ver Arqueo Completo</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Closed Shift Full Arqueo Detail Modal */}
      {selectedClosedDetail && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl w-full max-w-md max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-950/80">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white leading-tight">Arqueo de Caja Cerrada</h3>
                  <p className="text-[10px] text-slate-400">
                    {selectedClosedDetail.terminal} · {selectedClosedDetail.cajero}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClosedDetail(null)}
                className="w-8 h-8 rounded-xl bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
              {/* Timestamps */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-400">Apertura:</span>
                  <span className="font-mono font-bold text-slate-200">{selectedClosedDetail.fechaApertura?.substring(0, 16) || 'N/D'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Cierre:</span>
                  <span className="font-mono font-bold text-slate-200">{selectedClosedDetail.fechaCierre?.substring(0, 16) || 'N/D'}</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-800">
                  <span className="text-slate-400">Ventas Totales:</span>
                  <span className="font-mono font-black text-emerald-400">${selectedClosedDetail.salesUsd.toFixed(2)} USD</span>
                </div>
                {(selectedClosedDetail.utilidadUsd || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-400">Utilidad Estimada:</span>
                    <span className="font-mono font-bold text-blue-300">+${(selectedClosedDetail.utilidadUsd || 0).toFixed(2)} USD</span>
                  </div>
                )}
              </div>

              {/* Drawer Cash Reconciliation */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
                <h4 className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">Arqueo de Efectivo en Gaveta</h4>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-900 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 block font-bold">Apertura</span>
                    <span className="text-sm font-black text-slate-200 font-mono">${selectedClosedDetail.aperturaUsd.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 font-mono block">
                      {selectedClosedDetail.aperturaVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                  <div className="bg-slate-900 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 block font-bold">Esperado Sistema</span>
                    <span className="text-sm font-black text-slate-200 font-mono">${selectedClosedDetail.cashExpectedUsd.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 font-mono block">
                      {selectedClosedDetail.cashExpectedVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                  <div className="bg-slate-900 p-2.5 rounded-xl border border-blue-800/40">
                    <span className="text-[10px] text-blue-400 block font-bold">Físico Contado</span>
                    <span className="text-sm font-black text-blue-300 font-mono">${selectedClosedDetail.realUsd.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-400 font-mono block">
                      {selectedClosedDetail.realVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                  <div className="bg-slate-900 p-2.5 rounded-xl border border-slate-800">
                    <span className="text-[10px] text-slate-400 block font-bold">Diferencia</span>
                    <span className={`text-sm font-black font-mono ${
                      selectedClosedDetail.diffUsd >= -0.01 ? 'text-emerald-400' : 'text-rose-400'
                    }`}>
                      {selectedClosedDetail.diffUsd >= 0 ? '+' : ''}${selectedClosedDetail.diffUsd.toFixed(2)}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono block">
                      {selectedClosedDetail.diffVes >= 0 ? '+' : ''}{selectedClosedDetail.diffVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                </div>
              </div>

              {/* Payment Methods Breakdown of the Closed Shift */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3.5 space-y-2">
                <h4 className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">Desglose por Forma de Pago</h4>
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-300">
                    <span>Efectivo USD ($):</span>
                    <span className="font-mono font-bold text-emerald-400">${(selectedClosedDetail.pagosEfectivoUsd || 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Efectivo VES (Bs):</span>
                    <span className="font-mono font-bold text-blue-300">
                      {(selectedClosedDetail.pagosEfectivoBsVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Punto / Tarjetas (Bs):</span>
                    <span className="font-mono font-bold text-purple-300">
                      {(selectedClosedDetail.pagosPuntoVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Pago Móvil (Bs):</span>
                    <span className="font-mono font-bold text-amber-300">
                      {(selectedClosedDetail.pagosPagoMovilVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                    </span>
                  </div>
                  {(selectedClosedDetail.pagosBiopagoVes || 0) > 0 && (
                    <div className="flex justify-between text-slate-300">
                      <span>Biopago (Bs):</span>
                      <span className="font-mono font-bold text-cyan-300">
                        {(selectedClosedDetail.pagosBiopagoVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                      </span>
                    </div>
                  )}
                  {(selectedClosedDetail.pagosTransferenciaVes || 0) > 0 && (
                    <div className="flex justify-between text-slate-300">
                      <span>Transferencia (Bs):</span>
                      <span className="font-mono font-bold text-indigo-300">
                        {(selectedClosedDetail.pagosTransferenciaVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                      </span>
                    </div>
                  )}
                  {(selectedClosedDetail.pagosBinanceUsd || 0) > 0 && (
                    <div className="flex justify-between text-slate-300">
                      <span>Binance (USDT):</span>
                      <span className="font-mono font-bold text-yellow-300">${(selectedClosedDetail.pagosBinanceUsd || 0).toFixed(2)}</span>
                    </div>
                  )}
                  {(selectedClosedDetail.pagosZelleUsd || 0) > 0 && (
                    <div className="flex justify-between text-slate-300">
                      <span>Zelle:</span>
                      <span className="font-mono font-bold text-violet-300">${(selectedClosedDetail.pagosZelleUsd || 0).toFixed(2)}</span>
                    </div>
                  )}
                  {(selectedClosedDetail.pagosCreditoUsd || 0) > 0 && (
                    <div className="flex justify-between text-slate-300">
                      <span>Ventas a Crédito:</span>
                      <span className="font-mono font-bold text-rose-400">${(selectedClosedDetail.pagosCreditoUsd || 0).toFixed(2)}</span>
                    </div>
                  )}
                  {(selectedClosedDetail.abonoClientesUsd || 0) > 0 && (
                    <div className="flex justify-between text-slate-300 pt-1 border-t border-slate-800">
                      <span>Abonos de Clientes:</span>
                      <span className="font-mono font-bold text-emerald-300">${(selectedClosedDetail.abonoClientesUsd || 0).toFixed(2)}</span>
                    </div>
                  )}
                  {((selectedClosedDetail.vueltosEntregadosUsd || 0) > 0 || (selectedClosedDetail.vueltosEntregadosVes || 0) > 0) && (
                    <div className="flex justify-between text-slate-400">
                      <span>Vueltos Entregados:</span>
                      <span className="font-mono">
                        ${(selectedClosedDetail.vueltosEntregadosUsd || 0).toFixed(2)} · {(selectedClosedDetail.vueltosEntregadosVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/80">
              <button
                type="button"
                onClick={() => setSelectedClosedDetail(null)}
                className="w-full py-3 bg-slate-800 hover:bg-slate-700 rounded-xl text-xs font-bold text-white transition active:scale-95"
              >
                Cerrar Arqueo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cash In/Out Movement Modal */}
      <MobileMovimientoCajaModal
        isOpen={isMovModalOpen}
        onClose={() => setIsMovModalOpen(false)}
        terminal={selectedCajaMov?.terminal}
        cajero={selectedCajaMov?.cajero}
        onSuccess={() => fetchCajas(true)}
      />

      {/* Client Abono Modal */}
      <MobileAbonoModal
        isOpen={isAbonoModalOpen}
        onClose={() => setIsAbonoModalOpen(false)}
        terminal={selectedCajaAbono?.terminal}
        cajero={selectedCajaAbono?.cajero}
        onSuccess={() => fetchCajas(true)}
      />

      {/* Return / Devolución Modal */}
      <MobileDevolucionModal
        isOpen={isDevModalOpen}
        onClose={() => setIsDevModalOpen(false)}
        terminal={selectedCajaDev?.terminal}
        cajero={selectedCajaDev?.cajero}
        onSuccess={() => fetchCajas(true)}
      />

      {/* Shift Closure Modal */}
      <MobileCierreCajaModal
        isOpen={isCierreModalOpen}
        onClose={() => setIsCierreModalOpen(false)}
        caja={selectedCajaCierre}
        onSuccess={() => fetchCajas(true)}
      />
    </div>
  );
}

