import { useState, useEffect, useCallback } from 'react';
import {
  DollarSign, ShoppingBag, Users, Store,
  RefreshCw, Sparkles, Send, CheckCircle2, ChevronRight,
  Calendar, Receipt, ChevronDown
} from 'lucide-react';
import { getApiBaseUrl } from '../utils';

interface ManagerKPIs {
  today: string;
  dateRange?: {
    desde: string;
    hasta: string;
    isToday: boolean;
  };
  company: {
    name: string;
    rif: string;
    phone: string;
  };
  tasa: {
    cobro: number;
    vuelto: number;
  };
  kpis: {
    totalVentasUSD: number;
    totalVentasVES: number;
    utilidadBrutaUSD: number;
    margenPorcentaje: number;
    totalTickets: number;
    ticketPromedioUSD: number;
    yesterdayTotalUSD: number;
    growthPercentage: number;
    cajasAbiertasCount: number;
    cajasCerradasPeriodoCount?: number;
    totalCxC_USD: number;
    clientsMorososCount: number;
    totalCxP_USD: number;
  };
  paymentMethods: {
    efectivo_usd: number;
    efectivo_ves: number;
    debito: number;
    pago_movil: number;
    biopago: number;
    transferencia?: number;
    zelle?: number;
    binance?: number;
    paypal?: number;
    cashea?: number;
    credito: number;
    otros: number;
  };
  paymentMethodsVES?: {
    efectivo_ves: number;
    debito: number;
    pago_movil: number;
    biopago: number;
    transferencia: number;
  };
  topProducts: Array<{
    name: string;
    qty: number;
    totalUSD: number;
    image?: string;
  }>;
  hourlyDistribution: Array<{
    hour: string;
    totalUSD: number;
    tickets: number;
  }>;
}

interface Props {
  onNavigateTab: (
    tab: 'dashboard' | 'vender' | 'ventas' | 'cajas' | 'inventario' | 'finanzas' | 'settings',
    dateRange?: { desde: string; hasta: string }
  ) => void;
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

export default function MobileDashboard({ onNavigateTab }: Props) {
  const [data, setData] = useState<ManagerKPIs | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sendingWhatsapp, setSendingWhatsapp] = useState(false);
  const [whatsappSentMsg, setWhatsappSentMsg] = useState('');

  // Date range filter (defaults to Today)
  const [fechaDesde, setFechaDesde] = useState<string>(() => getTodayYMD());
  const [fechaHasta, setFechaHasta] = useState<string>(() => getTodayYMD());
  const [activePreset, setActivePreset] = useState<DatePreset>('hoy');
  const [showCustomDates, setShowCustomDates] = useState<boolean>(false);

  const isTodaySelected = activePreset === 'hoy' && fechaDesde === getTodayYMD() && fechaHasta === getTodayYMD();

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

  const fetchKpis = useCallback(async (isManual = false, desde = fechaDesde, hasta = fechaHasta) => {
    if (isManual) setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (desde) params.set('desde', desde);
      if (hasta) params.set('hasta', hasta);
      const res = await fetch(`${getApiBaseUrl()}/manager/kpis?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch (err) {
      console.error('Error fetching manager KPIs:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fechaDesde, fechaHasta]);

  useEffect(() => {
    fetchKpis(true, fechaDesde, fechaHasta);
  }, [fechaDesde, fechaHasta, fetchKpis]);

  // Live poll only when viewing Today
  useEffect(() => {
    if (!isTodaySelected) return;
    const interval = setInterval(() => fetchKpis(false, fechaDesde, fechaHasta), 15000);
    return () => clearInterval(interval);
  }, [isTodaySelected, fechaDesde, fechaHasta, fetchKpis]);

  const handleSendWhatsAppReport = async () => {
    setSendingWhatsapp(true);
    setWhatsappSentMsg('');
    try {
      const res = await fetch(`${getApiBaseUrl()}/manager/whatsapp-report-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ desde: fechaDesde, hasta: fechaHasta })
      });
      const json = await res.json();
      if (json.success) {
        setWhatsappSentMsg('✅ Reporte enviado a WhatsApp');
        setTimeout(() => setWhatsappSentMsg(''), 4000);
      } else {
        setWhatsappSentMsg('⚠️ No se pudo enviar reporte');
      }
    } catch (err) {
      setWhatsappSentMsg('⚠️ Error de conexión');
    } finally {
      setSendingWhatsapp(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-slate-400 p-6">
        <RefreshCw className="w-10 h-10 animate-spin text-blue-500 mb-4" />
        <p className="font-semibold text-slate-200">Cargando métricas gerenciales en vivo...</p>
        <p className="text-xs text-slate-400 mt-1">Conectando con terminal principal WinterPOS</p>
      </div>
    );
  }

  const kpis = data?.kpis || {
    totalVentasUSD: 0,
    totalVentasVES: 0,
    utilidadBrutaUSD: 0,
    margenPorcentaje: 0,
    totalTickets: 0,
    ticketPromedioUSD: 0,
    growthPercentage: 0,
    cajasAbiertasCount: 0,
    cajasCerradasPeriodoCount: 0,
    totalCxC_USD: 0,
    clientsMorososCount: 0,
    totalCxP_USD: 0
  };

  const tasa = data?.tasa || { cobro: 36.5, vuelto: 36.5 };
  const pm = data?.paymentMethods || {
    efectivo_usd: 0, efectivo_ves: 0, debito: 0, pago_movil: 0,
    biopago: 0, transferencia: 0, zelle: 0, binance: 0, paypal: 0, cashea: 0, credito: 0, otros: 0
  };
  const pmVes = data?.paymentMethodsVES || {
    efectivo_ves: 0, debito: 0, pago_movil: 0, biopago: 0, transferencia: 0
  };

  const periodBadge = isTodaySelected
    ? 'Hoy'
    : activePreset === 'ayer'
      ? `Ayer (${formatShortDate(fechaDesde)})`
      : fechaDesde === fechaHasta
        ? formatShortDate(fechaDesde)
        : `${formatShortDate(fechaDesde)} - ${formatShortDate(fechaHasta)}`;

  const salesTitle = isTodaySelected
    ? 'Ventas Totales de Hoy'
    : fechaDesde === fechaHasta
      ? `Ventas del ${formatShortDate(fechaDesde)}`
      : `Ventas (${formatShortDate(fechaDesde)} al ${formatShortDate(fechaHasta)})`;

  return (
    <div className="space-y-3.5 pb-24 pt-2 px-3">
      {/* Top Banner Status */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 border border-slate-700/60 rounded-2xl p-3.5 shadow-lg flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative shrink-0">
            <span className={`w-3 h-3 rounded-full block ${isTodaySelected ? 'bg-emerald-500' : 'bg-blue-500'}`}></span>
            {isTodaySelected && (
              <span className="w-3 h-3 rounded-full bg-emerald-400 block animate-ping absolute inset-0 opacity-75"></span>
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white leading-none truncate">{data?.company.name || 'WinterPos'}</h2>
            <p className="text-[11px] text-slate-400 mt-0.5 font-medium">
              Tasa Cobro: <span className="text-amber-400 font-bold">{tasa.cobro.toFixed(2)} Bs</span> | Vuelto: {tasa.vuelto.toFixed(2)} Bs
            </p>
          </div>
        </div>
        <button
          onClick={() => fetchKpis(true)}
          disabled={refreshing}
          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 border border-slate-700 transition shrink-0"
          title="Actualizar datos"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-blue-400' : ''}`} />
        </button>
      </div>

      {/* Date / Date-Range Filter Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-2.5 space-y-2 shadow">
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
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap transition active:scale-95 ${
                activePreset === p.id
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-900/40'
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
            className={`ml-auto px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 whitespace-nowrap border transition active:scale-95 ${
              activePreset === 'custom' || showCustomDates
                ? 'bg-indigo-600/20 border-indigo-500/60 text-indigo-300'
                : 'bg-slate-800/80 border-slate-700/60 text-slate-300 hover:text-white'
            }`}
          >
            <Calendar className="w-3.5 h-3.5 text-blue-400" />
            <span>{activePreset === 'custom' ? periodBadge : 'Fechas'}</span>
            <ChevronDown className={`w-3 h-3 transition-transform ${showCustomDates ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {showCustomDates && (
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800 animate-in fade-in duration-150">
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

      {/* Main Big Metric Card: Ventas del Período (tappable -> opens Ventas detail) */}
      <div
        onClick={() => onNavigateTab('ventas', { desde: fechaDesde, hasta: fechaHasta })}
        className="relative overflow-hidden bg-gradient-to-br from-blue-600 via-indigo-700 to-slate-900 rounded-3xl p-5 text-white shadow-xl shadow-blue-950/40 border border-blue-400/20 cursor-pointer active:scale-[0.99] transition"
      >
        <div className="absolute top-0 right-0 -mt-4 -mr-4 w-32 h-32 bg-blue-400/10 rounded-full blur-2xl pointer-events-none"></div>
        <div className="flex items-center justify-between text-blue-100 text-xs font-semibold mb-1">
          <span className="flex items-center gap-1.5 uppercase tracking-wider">
            <DollarSign className="w-4 h-4 text-emerald-300" />
            {salesTitle}
          </span>
          <span className="bg-white/10 backdrop-blur-md px-2.5 py-0.5 rounded-full text-[11px] text-blue-200 border border-white/10">
            {kpis.totalTickets} {kpis.totalTickets === 1 ? 'ticket' : 'tickets'}
          </span>
        </div>

        <div className="mt-2 flex items-end justify-between">
          <div>
            <div className="text-3xl font-black tracking-tight text-white flex items-baseline gap-1">
              <span className="text-xl text-emerald-300 font-semibold">$</span>
              {kpis.totalVentasUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="text-sm font-semibold text-blue-200/90 mt-0.5">
              ≈ {kpis.totalVentasVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs
            </div>
          </div>

          <span className="flex items-center gap-1 text-[11px] font-bold bg-white/15 hover:bg-white/25 px-2.5 py-1.5 rounded-xl border border-white/15 text-white">
            <Receipt className="w-3.5 h-3.5 text-emerald-300" />
            <span>Ver Ventas</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </div>

        {/* Profit and average ticket pills */}
        <div className="mt-4 pt-3 border-t border-white/10 grid grid-cols-2 gap-2 text-xs">
          <div className="bg-black/20 rounded-xl p-2 backdrop-blur-sm">
            <span className="text-slate-300 block text-[10px] uppercase font-bold">Ganancia Bruta Est.</span>
            <span className="font-extrabold text-emerald-400 text-sm">
              +${kpis.utilidadBrutaUSD.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] text-emerald-300/80 ml-1">({kpis.margenPorcentaje}%)</span>
          </div>

          <div className="bg-black/20 rounded-xl p-2 backdrop-blur-sm">
            <span className="text-slate-300 block text-[10px] uppercase font-bold">Ticket Promedio</span>
            <span className="font-extrabold text-white text-sm">
              ${kpis.ticketPromedioUSD.toFixed(2)}
            </span>
            <span className="text-[10px] text-slate-300/80 ml-1">/cliente</span>
          </div>
        </div>
      </div>

      {/* Quick Status Bar */}
      <div className="grid grid-cols-2 gap-2.5">
        <div
          onClick={() => onNavigateTab('cajas', { desde: fechaDesde, hasta: fechaHasta })}
          className="bg-slate-800/90 border border-slate-700/70 active:scale-[0.98] transition cursor-pointer rounded-2xl p-3 flex items-center justify-between"
        >
          <div>
            <div className="text-[11px] text-slate-400 font-semibold flex items-center gap-1">
              <Store className="w-3.5 h-3.5 text-blue-400" />
              Cajas ({periodBadge})
            </div>
            <div className="text-base font-black text-white mt-0.5 leading-tight">
              {kpis.cajasAbiertasCount} {kpis.cajasAbiertasCount === 1 ? 'Abierta' : 'Abiertas'}
            </div>
            <div className="text-[10px] text-slate-400 font-semibold mt-0.5">
              {kpis.cajasCerradasPeriodoCount || 0} {(kpis.cajasCerradasPeriodoCount || 0) === 1 ? 'Cerrada' : 'Cerradas'}
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-slate-500" />
        </div>

        <div
          onClick={() => onNavigateTab('finanzas')}
          className="bg-slate-800/90 border border-slate-700/70 active:scale-[0.98] transition cursor-pointer rounded-2xl p-3 flex items-center justify-between"
        >
          <div>
            <div className="text-[11px] text-slate-400 font-semibold flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-amber-400" />
              CxC Clientes
            </div>
            <div className="text-lg font-black text-amber-300 mt-0.5 leading-tight">
              ${kpis.totalCxC_USD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="text-[10px] text-slate-400 font-semibold mt-0.5">
              {kpis.clientsMorososCount} deudor(es)
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-slate-500" />
        </div>
      </div>

      {/* Métodos de Pago Recaudados */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-md">
        <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-3 flex items-center justify-between">
          <span>Recaudación por Forma de Pago</span>
          <span className="text-[10px] text-blue-300 bg-blue-500/15 border border-blue-500/30 px-2 py-0.5 rounded-full font-bold">
            {periodBadge}
          </span>
        </h3>

        <div className="space-y-2 text-xs">
          {/* Efectivo USD */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
            <span className="flex items-center gap-2 text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
              Efectivo USD ($)
            </span>
            <span className="font-extrabold text-emerald-400 font-mono">
              ${pm.efectivo_usd.toFixed(2)}
            </span>
          </div>

          {/* Efectivo VES */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
            <span className="flex items-center gap-2 text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500"></span>
              Efectivo VES (Bs)
            </span>
            <div className="text-right font-mono">
              <span className="font-extrabold text-blue-300 block">
                ${pm.efectivo_ves.toFixed(2)}
              </span>
              {pmVes.efectivo_ves > 0 && (
                <span className="text-[10px] text-slate-400">
                  {pmVes.efectivo_ves.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                </span>
              )}
            </div>
          </div>

          {/* Punto Débito / Tarjetas */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
            <span className="flex items-center gap-2 text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-purple-500"></span>
              Punto Débito / Tarjetas
            </span>
            <div className="text-right font-mono">
              <span className="font-extrabold text-purple-300 block">
                ${pm.debito.toFixed(2)}
              </span>
              {pmVes.debito > 0 && (
                <span className="text-[10px] text-slate-400">
                  {pmVes.debito.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                </span>
              )}
            </div>
          </div>

          {/* Pago Móvil */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
            <span className="flex items-center gap-2 text-slate-300 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
              Pago Móvil
            </span>
            <div className="text-right font-mono">
              <span className="font-extrabold text-amber-300 block">
                ${pm.pago_movil.toFixed(2)}
              </span>
              {pmVes.pago_movil > 0 && (
                <span className="text-[10px] text-slate-400">
                  {pmVes.pago_movil.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                </span>
              )}
            </div>
          </div>

          {/* Optional extra methods shown whenever > 0 */}
          {pm.biopago > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-cyan-500"></span>
                Biopago
              </span>
              <div className="text-right font-mono">
                <span className="font-extrabold text-cyan-300 block">${pm.biopago.toFixed(2)}</span>
                {pmVes.biopago > 0 && (
                  <span className="text-[10px] text-slate-400">
                    {pmVes.biopago.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                  </span>
                )}
              </div>
            </div>
          )}

          {(pm.transferencia || 0) > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-indigo-400"></span>
                Transferencia
              </span>
              <div className="text-right font-mono">
                <span className="font-extrabold text-indigo-300 block">${(pm.transferencia || 0).toFixed(2)}</span>
                {pmVes.transferencia > 0 && (
                  <span className="text-[10px] text-slate-400">
                    {pmVes.transferencia.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs
                  </span>
                )}
              </div>
            </div>
          )}

          {(pm.binance || 0) > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-400"></span>
                Binance (USDT)
              </span>
              <span className="font-extrabold text-yellow-300 font-mono">
                ${(pm.binance || 0).toFixed(2)}
              </span>
            </div>
          )}

          {(pm.zelle || 0) > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-400"></span>
                Zelle
              </span>
              <span className="font-extrabold text-violet-300 font-mono">
                ${(pm.zelle || 0).toFixed(2)}
              </span>
            </div>
          )}

          {(pm.paypal || 0) > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-400"></span>
                PayPal
              </span>
              <span className="font-extrabold text-sky-300 font-mono">
                ${(pm.paypal || 0).toFixed(2)}
              </span>
            </div>
          )}

          {(pm.cashea || 0) > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-lime-400"></span>
                Cashea
              </span>
              <span className="font-extrabold text-lime-300 font-mono">
                ${(pm.cashea || 0).toFixed(2)}
              </span>
            </div>
          )}

          {pm.credito > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500"></span>
                Ventas a Crédito
              </span>
              <span className="font-extrabold text-rose-400 font-mono">
                ${pm.credito.toFixed(2)}
              </span>
            </div>
          )}

          {pm.otros > 0 && (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/40">
              <span className="flex items-center gap-2 text-slate-300 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-400"></span>
                Otros Métodos
              </span>
              <span className="font-extrabold text-slate-300 font-mono">
                ${pm.otros.toFixed(2)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Top 5 Productos Vendidos */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-md">
        <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-3 flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <ShoppingBag className="w-4 h-4 text-blue-400" />
            Top 5 Productos ({periodBadge})
          </span>
          <button
            onClick={() => onNavigateTab('inventario')}
            className="text-[11px] text-blue-400 font-semibold hover:underline"
          >
            Ver Stock
          </button>
        </h3>

        {data?.topProducts && data.topProducts.length > 0 ? (
          <div className="space-y-2">
            {data.topProducts.map((p, idx) => (
              <div key={idx} className="flex items-center justify-between p-2 rounded-xl bg-slate-800/40 border border-slate-800 text-xs">
                <div className="flex items-center gap-2.5 min-w-0 pr-2">
                  <span className="w-5 h-5 rounded-full bg-slate-800 text-slate-400 font-black text-[10px] flex items-center justify-center flex-shrink-0">
                    #{idx + 1}
                  </span>
                  <div className="truncate">
                    <p className="font-bold text-slate-200 truncate">{p.name}</p>
                    <p className="text-[10px] text-slate-400">{p.qty} {p.qty === 1 ? 'unidad' : 'unidades'} vendidas</p>
                  </div>
                </div>
                <div className="text-right flex-shrink-0">
                  <span className="font-extrabold text-emerald-400 font-mono">${p.totalUSD.toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-4 text-slate-400 text-xs">
            No se registraron ventas en el período seleccionado.
          </div>
        )}
      </div>

      {/* Action: Enviar Reporte a WhatsApp al Dueño */}
      <div className="bg-gradient-to-r from-emerald-950/60 to-slate-900 border border-emerald-800/40 rounded-2xl p-4 text-center">
        <div className="flex items-center justify-center gap-2 text-emerald-400 font-bold text-xs mb-1">
          <Sparkles className="w-4 h-4" />
          Disparo Automático de Reporte
        </div>
        <p className="text-[11px] text-slate-300 mb-3">
          Envía el resumen gerencial ({periodBadge}) con las ventas y caja al WhatsApp configurado.
        </p>

        {whatsappSentMsg ? (
          <div className="p-2 rounded-xl bg-emerald-900/60 border border-emerald-600 text-emerald-200 text-xs font-bold mb-2 flex items-center justify-center gap-1.5 animate-bounce">
            <CheckCircle2 className="w-4 h-4" />
            {whatsappSentMsg}
          </div>
        ) : null}

        <button
          onClick={handleSendWhatsAppReport}
          disabled={sendingWhatsapp}
          className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-98 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-900/40 transition"
        >
          {sendingWhatsapp ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              Generando y Enviando...
            </>
          ) : (
            <>
              <Send className="w-4 h-4" />
              Enviar Resumen ({periodBadge}) a WhatsApp
            </>
          )}
        </button>
      </div>
    </div>
  );
}

