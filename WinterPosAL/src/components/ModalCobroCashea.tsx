import React, { useState, useEffect } from 'react';
import {
  X,
  CheckCircle2,
  CreditCard,
  Sparkles,
  Calendar,
  ShieldCheck,
  ArrowRight,
  AlertCircle,
  QrCode,
  RefreshCw,
  ExternalLink,
  Banknote,
  Smartphone,
  Fingerprint,
  Search,
  Trash2,
  Copy,
  Loader2,
  Check
} from 'lucide-react';
import { getApiBaseUrl } from '../utils';
import type { CasheaMerchantConfig } from './IntegracionCasheaTab';

export interface CasheaSaleData {
  nivel: string;
  nivelNombre: string;
  inicialPct: number;
  inicialUSD: number;
  inicialVES: number;
  financiadoUSD: number;
  financiadoVES: number;
  metodoInicial: string;
  refInicial?: string;
  codigoCashea: string;
  cedulaCliente?: string;
  telefonoCliente?: string;
  tasaMoneda?: 'USD' | 'EUR';
  tasaUsada?: number;
}

type InitialPaymentMethodId = 'Efectivo$' | 'EfectivoBs' | 'TarjetaBs' | 'Biopago' | 'PagoMovil' | 'AppCashea';

interface ModalCobroCasheaProps {
  isOpen: boolean;
  onClose: () => void;
  totalUSD: number;
  tasaBCV: number;
  tasaEuroBCV?: number;
  clienteActual?: { id?: any; nombre?: string; cedula_rif?: string; telefono?: string };
  cartItems?: any[];
  onConfirmCasheaSale: (data: CasheaSaleData) => void;
}

const NIVELES_CASHEA = [
  { id: 'nivel3', label: 'Nivel 3, 4 y 5', badge: '40% Inicial', pct: 40, desc: '3 cuotas sin interés' },
  { id: 'nivel2', label: 'Nivel 2', badge: '50% Inicial', pct: 50, desc: '3 cuotas sin interés' },
  { id: 'nivel1', label: 'Nivel 1', badge: '60% Inicial', pct: 60, desc: '3 cuotas sin interés' },
  { id: 'promo_20', label: 'Promo 20%', badge: '20% Inicial', pct: 20, desc: 'Plan promocional' },
  { id: 'sin_inicial', label: 'Sin Inicial', badge: '0% Inicial', pct: 0, desc: '100% financiado' },
  { id: 'personalizado', label: 'Manual %', badge: 'A medida', pct: 40, desc: 'Porcentaje libre' }
];

const METODOS_INICIAL: Array<{
  id: InitialPaymentMethodId;
  label: string;
  sublabel: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}> = [
  { id: 'TarjetaBs', label: 'Punto de Venta', sublabel: 'Débito / Crédito Bs', icon: CreditCard, accent: 'indigo' },
  { id: 'Biopago', label: 'Biopago BDV', sublabel: 'Huella / Cédula Bs', icon: Fingerprint, accent: 'sky' },
  { id: 'PagoMovil', label: 'Pago Móvil', sublabel: 'Referencia Bs', icon: Smartphone, accent: 'emerald' },
  { id: 'Efectivo$', label: 'Efectivo $', sublabel: 'Divisas USD', icon: Banknote, accent: 'green' },
  { id: 'EfectivoBs', label: 'Efectivo Bs', sublabel: 'Bolívares físico', icon: Banknote, accent: 'amber' },
  { id: 'AppCashea', label: 'App Cashea', sublabel: 'Inicial ya pagada', icon: Sparkles, accent: 'violet' }
];

const DEFAULT_MERCHANT_CFG: CasheaMerchantConfig = {
  enabled: true,
  integrationMode: 'assisted',
  environment: 'production',
  apiBaseUrl: 'https://external.cashea.app',
  sandboxApiBaseUrl: 'https://external.cashea.app',
  merchantPortalUrl: 'https://merchants.cashea.app',
  merchantName: '',
  storeId: '',
  storeName: '',
  externalClientId: '',
  publicApiKey: '',
  hasPrivateApiKey: false,
  privateApiKeyMasked: '',
  defaultLevel: 'nivel3',
  defaultRateCurrency: 'USD',
  defaultInitialMethod: 'TarjetaBs',
  enabledLevels: ['nivel3', 'nivel2', 'nivel1', 'promo_20', 'sin_inicial', 'personalizado'],
  autoCopyAmount: true,
  autoLookupOrderOnCode: true
};

function normalizeInitialMethod(val?: string): InitialPaymentMethodId {
  const valid: InitialPaymentMethodId[] = ['Efectivo$', 'EfectivoBs', 'TarjetaBs', 'Biopago', 'PagoMovil', 'AppCashea'];
  if (val && valid.includes(val as InitialPaymentMethodId)) return val as InitialPaymentMethodId;
  if (val === 'BiopagoBs') return 'Biopago';
  if (val === 'PagoMovilBs') return 'PagoMovil';
  if (val === 'EfectivoUSD') return 'Efectivo$';
  return 'TarjetaBs';
}

export const ModalCobroCashea: React.FC<ModalCobroCasheaProps> = ({
  isOpen,
  onClose,
  totalUSD,
  tasaBCV,
  tasaEuroBCV,
  clienteActual,
  cartItems,
  onConfirmCasheaSale
}) => {
  const [merchantCfg, setMerchantCfg] = useState<CasheaMerchantConfig>(DEFAULT_MERCHANT_CFG);
  const [selectedNivel, setSelectedNivel] = useState('nivel3');
  const [customPct, setCustomPct] = useState('40');
  const [metodoInicial, setMetodoInicial] = useState<InitialPaymentMethodId>('TarjetaBs');
  const [refInicial, setRefInicial] = useState('');
  const [codigoCashea, setCodigoCashea] = useState('');
  const [cedulaCliente, setCedulaCliente] = useState('');
  const [telefonoCliente, setTelefonoCliente] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [casheaLaunchedMsg, setCasheaLaunchedMsg] = useState(false);
  const [copiedInitial, setCopiedInitial] = useState(false);

  // API Mode states
  const [isLookingUpOrder, setIsLookingUpOrder] = useState(false);
  const [isConfirmingApi, setIsConfirmingApi] = useState(false);
  const [isCancelingOrder, setIsCancelingOrder] = useState(false);
  const [apiOrderVerified, setApiOrderVerified] = useState<{
    idNumber: string;
    status: string;
    downPayment: number;
    initialPct: number | null;
    level: string | null;
  } | null>(null);

  // Tasa Oficial BCV: USD vs EUR
  const [rateMode, setRateMode] = useState<'USD' | 'EUR'>('USD');
  const [usdRate, setUsdRate] = useState<number>(0);
  const [eurRate, setEurRate] = useState<number>(0);
  const [isLoadingRates, setIsLoadingRates] = useState<boolean>(false);

  // ESC to close
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Load merchant Cashea config + live BCV rates when opening modal
  useEffect(() => {
    if (!isOpen) return;

    setErrorMsg('');
    setInfoMsg('');
    setCodigoCashea('');
    setRefInicial('');
    setApiOrderVerified(null);

    if (clienteActual) {
      setCedulaCliente(clienteActual.cedula_rif || '');
      setTelefonoCliente(clienteActual.telefono || '');
    } else {
      setCedulaCliente('');
      setTelefonoCliente('');
    }

    const baseUrl = getApiBaseUrl();

    const loadMerchantConfig = async () => {
      try {
        const res = await fetch(`${baseUrl}/cashea/config`);
        if (res.ok) {
          const data = await res.json();
          if (data?.success && data?.config) {
            const cfg: CasheaMerchantConfig = { ...DEFAULT_MERCHANT_CFG, ...data.config };
            setMerchantCfg(cfg);
            setSelectedNivel(
              cfg.enabledLevels.includes(cfg.defaultLevel)
                ? cfg.defaultLevel
                : (cfg.enabledLevels[0] || 'nivel3')
            );
            setRateMode(cfg.defaultRateCurrency === 'EUR' ? 'EUR' : 'USD');
            setMetodoInicial(normalizeInitialMethod(cfg.defaultInitialMethod));
          }
        }
      } catch (err) {
        console.warn('⚠️ No se pudo cargar configuración Cashea del comercio:', err);
      }
    };

    const fetchBcvOfficial = async () => {
      setIsLoadingRates(true);
      try {
        const res = await fetch(`${baseUrl}/bcv`);
        if (res.ok) {
          const data = await res.json();
          if (data?.usd) {
            const u = parseFloat(data.usd);
            if (!isNaN(u) && u > 0) setUsdRate(u);
          }
          if (data?.eur) {
            const e = parseFloat(data.eur);
            if (!isNaN(e) && e > 0) setEurRate(e);
          }
        }
      } catch (e) {
        console.warn('⚠️ No se pudo obtener la tasa BCV en tiempo real:', e);
      } finally {
        setIsLoadingRates(false);
      }
    };

    loadMerchantConfig();
    fetchBcvOfficial();
  }, [isOpen, clienteActual]);

  if (!isOpen) return null;

  const visibleLevels = NIVELES_CASHEA.filter((n) => merchantCfg.enabledLevels.includes(n.id));
  const activeLevels = visibleLevels.length > 0 ? visibleLevels : NIVELES_CASHEA;
  const currentNivelObj = activeLevels.find((n) => n.id === selectedNivel) || activeLevels[0];

  const activePct =
    selectedNivel === 'personalizado'
      ? Math.min(100, Math.max(0, parseFloat(customPct) || 0))
      : currentNivelObj.pct;

  const safeTotalUSD = Math.max(0, totalUSD);
  const officialUsd: number = usdRate > 0 ? usdRate : tasaBCV > 0 && tasaBCV < 920 ? tasaBCV : 853.4993;
  const officialEur: number = eurRate > 0 ? eurRate : (tasaEuroBCV ?? 0) > 0 ? (tasaEuroBCV ?? 976.5483) : 976.5483;
  const safeRate: number = rateMode === 'EUR' ? officialEur : officialUsd;

  const inicialUSD = Math.round(safeTotalUSD * (activePct / 100) * 100) / 100;
  const financiadoUSD = Math.max(0, Math.round((safeTotalUSD - inicialUSD) * 100) / 100);
  const inicialVES = Math.round(inicialUSD * safeRate * 100) / 100;
  const financiadoVES = Math.round(financiadoUSD * safeRate * 100) / 100;

  const cuotaUSD = financiadoUSD > 0 ? Math.round((financiadoUSD / 3) * 100) / 100 : 0;
  const cuota3USD = financiadoUSD > 0 ? Math.round((financiadoUSD - cuotaUSD * 2) * 100) / 100 : 0;

  const isApiMode = merchantCfg.integrationMode === 'api';
  const canUseDirectApi = isApiMode && merchantCfg.hasPrivateApiKey;

  const formatFecha = (dias: number) => {
    const d = new Date(Date.now() + dias * 24 * 60 * 60 * 1000);
    return d.toLocaleDateString('es-VE', { day: '2-digit', month: 'short' });
  };

  const handleOpenCasheaMerchant = () => {
    const merchantUrl = (merchantCfg.merchantPortalUrl || localStorage.getItem('pos_cashea_merchant_url') || 'https://merchants.cashea.app').trim();
    if (merchantCfg.autoCopyAmount !== false) {
      try {
        if (navigator.clipboard && safeTotalUSD > 0) {
          navigator.clipboard.writeText(safeTotalUSD.toFixed(2)).catch(() => {});
        }
      } catch (_) {}
    }

    const width = Math.min(1180, window.screen.availWidth - 80);
    const height = Math.min(800, window.screen.availHeight - 80);
    const left = Math.max(40, Math.round((window.screen.availWidth - width) / 2));
    const top = Math.max(30, Math.round((window.screen.availHeight - height) / 2));
    const win = window.open(
      merchantUrl,
      'WinterPosCasheaMerchant',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );
    if (win) win.focus();
    setCasheaLaunchedMsg(true);
    setTimeout(() => setCasheaLaunchedMsg(false), 3200);
  };

  const handleCopyInitialAmount = () => {
    const valToCopy = metodoInicial === 'Efectivo$' ? inicialUSD.toFixed(2) : inicialVES.toFixed(2);
    try {
      navigator.clipboard?.writeText(valToCopy).catch(() => {});
      setCopiedInitial(true);
      setTimeout(() => setCopiedInitial(false), 2000);
    } catch (_) {}
  };

  // API Mode: GET /api/cashea/orders/:idNumber (auto-fills level & down-payment when Cashea enables it)
  const handleLookupOrder = async () => {
    const cleanCode = codigoCashea.trim();
    if (!cleanCode) {
      setErrorMsg('Ingrese primero el Código / Número de Orden Cashea para consultarlo.');
      return;
    }
    setErrorMsg('');
    setInfoMsg('');
    setIsLookingUpOrder(true);
    try {
      const baseUrl = getApiBaseUrl();
      const res = await fetch(`${baseUrl}/cashea/orders/${encodeURIComponent(cleanCode)}`);
      const data = await res.json();
      if (res.ok && data.success && data.order) {
        const ord = data.order;
        setApiOrderVerified({
          idNumber: ord.idNumber || cleanCode,
          status: ord.status || 'PENDING',
          downPayment: Number(ord.downPayment || 0),
          initialPct: ord.initialPct ?? null,
          level: ord.level || null
        });

        // Auto-select level or exact custom percentage
        if (ord.initialPct !== null && ord.initialPct !== undefined) {
          const exactLevel = activeLevels.find((l) => l.id !== 'personalizado' && l.pct === Math.round(ord.initialPct));
          if (exactLevel) {
            setSelectedNivel(exactLevel.id);
          } else {
            setSelectedNivel('personalizado');
            setCustomPct(String(ord.initialPct));
          }
        } else if (ord.downPayment > 0 && safeTotalUSD > 0) {
          const calcPct = Math.min(100, Math.max(0, Math.round((ord.downPayment / safeTotalUSD) * 10000) / 100));
          setSelectedNivel('personalizado');
          setCustomPct(String(calcPct));
        }
        if (ord.customerIdNumber && !cedulaCliente) {
          setCedulaCliente(String(ord.customerIdNumber));
        }
        setInfoMsg(`✅ Orden #${cleanCode} cargada automáticamente desde Cashea.`);
      } else {
        setErrorMsg(data.message || data.error || 'No se pudo consultar la orden en Cashea. Puede seleccionar el nivel manualmente.');
      }
    } catch (err: any) {
      setErrorMsg(`Error consultando orden en Cashea: ${err.message}`);
    } finally {
      setIsLookingUpOrder(false);
    }
  };

  // API Mode: DELETE /api/cashea/orders/:idNumber
  const handleCancelOrderInCashea = async () => {
    const cleanCode = codigoCashea.trim();
    if (!cleanCode) {
      setErrorMsg('Ingrese el número de orden Cashea que desea cancelar.');
      return;
    }
    setErrorMsg('');
    setInfoMsg('');
    setIsCancelingOrder(true);
    try {
      const baseUrl = getApiBaseUrl();
      const res = await fetch(`${baseUrl}/cashea/orders/${encodeURIComponent(cleanCode)}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setApiOrderVerified(null);
        setCodigoCashea('');
        setInfoMsg(`🗑️ ${data.message || `Orden #${cleanCode} cancelada en Cashea.`}`);
      } else {
        setErrorMsg(data.message || data.error || 'Cashea no permitió cancelar esta orden.');
      }
    } catch (err: any) {
      setErrorMsg(`Error cancelando orden en Cashea: ${err.message}`);
    } finally {
      setIsCancelingOrder(false);
    }
  };

  const handleConfirm = async () => {
    const cleanCode = codigoCashea.trim().toUpperCase();
    if (!cleanCode) {
      setErrorMsg('Debe ingresar el Código de Orden o Aprobación de Cashea.');
      return;
    }
    if (inicialUSD > 0 && metodoInicial === 'PagoMovil' && !refInicial.trim()) {
      setErrorMsg('Ingrese los últimos dígitos / referencia del Pago Móvil de la inicial.');
      return;
    }

    setErrorMsg('');

    // Si el comercio opera en Modo API Integrada con PRIVATE_API_KEY, confirmar primero la inicial en Cashea
    if (canUseDirectApi) {
      setIsConfirmingApi(true);
      try {
        const baseUrl = getApiBaseUrl();
        const res = await fetch(`${baseUrl}/cashea/orders/${encodeURIComponent(cleanCode)}/down-payment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: inicialUSD,
            cartItemsCount: Array.isArray(cartItems) ? cartItems.length : 0
          })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setErrorMsg(
            data.message ||
              data.error ||
              `Cashea rechazó la confirmación de la inicial para la orden #${cleanCode}. Verifique el código o cambie a Modo Asistido en F10 Config.`
          );
          setIsConfirmingApi(false);
          return;
        }
      } catch (err: any) {
        setErrorMsg(`Sin conexión con la API de Cashea para confirmar la orden: ${err.message}`);
        setIsConfirmingApi(false);
        return;
      } finally {
        setIsConfirmingApi(false);
      }
    }

    onConfirmCasheaSale({
      nivel: selectedNivel,
      nivelNombre: currentNivelObj.label,
      inicialPct: activePct,
      inicialUSD,
      inicialVES,
      financiadoUSD,
      financiadoVES,
      metodoInicial,
      refInicial: refInicial.trim(),
      codigoCashea: cleanCode,
      cedulaCliente: cedulaCliente.trim(),
      telefonoCliente: telefonoCliente.trim(),
      tasaMoneda: rateMode,
      tasaUsada: safeRate
    });

    onClose();
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3 font-sans animate-fade-in">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-3xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* HEADER CASHEA BRANDED */}
        <div className="bg-slate-900 px-6 py-4 text-white flex flex-wrap items-center justify-between gap-3 border-b-4 border-amber-400">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center shadow-lg">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-black tracking-tight text-white">Cobro con Cashea</h2>
                <span
                  className={`font-black text-[10px] px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                    canUseDirectApi
                      ? 'bg-indigo-500 text-white'
                      : 'bg-amber-400 text-slate-950'
                  }`}
                >
                  {canUseDirectApi ? '🔗 API Integrada' : '⚡ Modo Asistido'}
                </span>
                {merchantCfg.merchantName && (
                  <span className="text-[11px] font-semibold text-slate-400 hidden sm:inline">
                    · {merchantCfg.merchantName}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 font-medium">
                Flujo guiado en 3 pasos · 0% interés en 3 cuotas quincenales
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleOpenCasheaMerchant}
              className="bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs px-3.5 py-2 rounded-xl flex items-center gap-1.5 shadow-md transition-all active:scale-95 cursor-pointer"
              title="Abrir portal Cashea Merchant (copia automáticamente el monto total)"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{casheaLaunchedMsg ? `Monto $${safeTotalUSD.toFixed(2)} copiado` : 'Abrir Portal Cashea'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-white/80 hover:text-white bg-white/10 hover:bg-white/20 p-2 rounded-xl transition-all cursor-pointer"
              title="Cerrar modal (ESC)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* BODY */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 bg-slate-50/70">
          {/* RESUMEN TOTAL + SELECTOR TASA BCV */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div>
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">
                Total Factura a Financiar con Cashea
              </span>
              <div className="flex items-baseline gap-2.5">
                <span className="text-3xl font-black text-slate-900">${safeTotalUSD.toFixed(2)}</span>
                <span className="text-xs font-bold text-slate-500">
                  Ref ({rateMode}): Bs. {(safeTotalUSD * safeRate).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <div className="sm:text-right">
              <div className="flex items-center sm:justify-end gap-1 mb-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  Tasa Oficial BCV ({rateMode === 'EUR' ? '€ Euro' : '$ Dólar'})
                </span>
                {isLoadingRates && <RefreshCw className="w-3 h-3 text-indigo-500 animate-spin" />}
              </div>
              <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200 gap-1">
                <button
                  type="button"
                  onClick={() => setRateMode('USD')}
                  className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                    rateMode === 'USD'
                      ? 'bg-slate-900 text-amber-400 shadow-sm font-black'
                      : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>💵 USD</span>
                  <span>{officialUsd.toFixed(2)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRateMode('EUR')}
                  className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                    rateMode === 'EUR'
                      ? 'bg-slate-900 text-amber-400 shadow-sm font-black'
                      : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>💶 EUR</span>
                  <span>{officialEur.toFixed(2)}</span>
                </button>
              </div>
            </div>
          </div>

          {/* PASO 1: PLAN / NIVEL CASHEA (Y CONSULTA AUTOMÁTICA EN MODO API) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-slate-900 text-amber-400 font-black text-xs flex items-center justify-center">
                  1
                </span>
                <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                  Plan y Nivel del Cliente en Cashea
                </span>
              </div>
              {apiOrderVerified && (
                <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Orden #{apiOrderVerified.idNumber} ({apiOrderVerified.status})
                </span>
              )}
            </div>

            {/* En Modo API con auto-consulta: campo directo para leer la orden al instante */}
            {isApiMode && merchantCfg.autoLookupOrderOnCode && (
              <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="flex-1">
                  <label className="text-[10px] font-black text-indigo-900 uppercase block mb-1">
                    Código de Orden Cashea (idNumber) · Lectura Automática API
                  </label>
                  <input
                    type="text"
                    placeholder="Escanear o escribir número de orden Cashea..."
                    value={codigoCashea}
                    onChange={(e) => setCodigoCashea(e.target.value)}
                    className="w-full text-sm font-mono font-black uppercase bg-white border border-indigo-300 rounded-xl py-2 px-3 text-indigo-950 outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={isLookingUpOrder}
                  onClick={handleLookupOrder}
                  className="sm:mt-4 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  {isLookingUpOrder ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>{isLookingUpOrder ? 'Consultando...' : 'Consultar Orden'}</span>
                </button>
              </div>
            )}

            {/* Tarjetas de Niveles configurados por el comercio */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {activeLevels.map((n) => {
                const isSelected = selectedNivel === n.id;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => setSelectedNivel(n.id)}
                    className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-amber-50 border-amber-500 text-slate-950 shadow-sm'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <span className="text-xs font-black truncate">{n.label}</span>
                      <span
                        className={`text-[10px] font-black px-1.5 py-0.5 rounded-md flex-shrink-0 ${
                          isSelected ? 'bg-slate-900 text-amber-400' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {n.badge}
                      </span>
                    </div>
                    <span className="text-[10.5px] text-slate-500 block leading-tight">{n.desc}</span>
                  </button>
                );
              })}
            </div>

            {selectedNivel === 'personalizado' && (
              <div className="flex items-center gap-3 bg-amber-50/70 p-2.5 rounded-xl border border-amber-200">
                <span className="text-xs font-bold text-slate-800">Porcentaje exacto de Inicial:</span>
                <div className="flex items-center gap-1 w-28">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={customPct}
                    onChange={(e) => setCustomPct(e.target.value)}
                    className="w-full text-center font-black text-sm bg-white border border-amber-400 rounded-lg py-1 px-2 focus:ring-2 focus:ring-amber-500 outline-none"
                  />
                  <span className="font-black text-slate-700">%</span>
                </div>
              </div>
            )}
          </div>

          {/* PASO 2: DESGLOSE VISUAL + BOTONES DE 1 CLIC PARA COBRAR LA INICIAL */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center">
                  2
                </span>
                <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                  Cobro de Inicial en Tienda y Plan de Cuotas
                </span>
              </div>
              {inicialUSD > 0 && (
                <button
                  type="button"
                  onClick={handleCopyInitialAmount}
                  className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-all"
                  title="Copiar monto de la inicial al portapapeles"
                >
                  {copiedInitial ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedInitial ? 'Inicial copiada' : 'Copiar Inicial'}</span>
                </button>
              )}
            </div>

            {/* DOS TARJETAS GRANDES: LO QUE COBRAS HOY VS LO QUE FINANCIA CASHEA */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-3.5 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-black text-emerald-900 uppercase">
                    Cobras Hoy en Caja ({activePct}%)
                  </span>
                  <span className="text-[10px] font-black bg-emerald-600 text-white px-2 py-0.5 rounded-full">
                    INICIAL
                  </span>
                </div>
                <div className="text-2xl font-black text-emerald-950">${inicialUSD.toFixed(2)}</div>
                <div className="text-sm font-black text-emerald-700">
                  Bs. {inicialVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                </div>
              </div>

              <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-3.5">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-black text-indigo-900 uppercase">
                    Financia Cashea ({Math.max(0, 100 - activePct)}%)
                  </span>
                  <span className="text-[10px] font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full">
                    3 Cuotas · 0%
                  </span>
                </div>
                <div className="flex items-baseline justify-between mb-2">
                  <span className="text-2xl font-black text-indigo-950">${financiadoUSD.toFixed(2)}</span>
                  <span className="text-[11px] font-bold text-indigo-700">
                    Bs. {financiadoVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                {financiadoUSD > 0 && (
                  <div className="grid grid-cols-3 gap-1.5 pt-1.5 border-t border-indigo-200/70 text-center">
                    <div className="bg-white/80 rounded-lg py-1 px-1">
                      <div className="text-[9px] text-slate-500 font-bold flex items-center justify-center gap-0.5">
                        <Calendar className="w-2.5 h-2.5 text-indigo-500" /> {formatFecha(14)}
                      </div>
                      <div className="text-[11px] font-black text-indigo-950">${cuotaUSD.toFixed(2)}</div>
                    </div>
                    <div className="bg-white/80 rounded-lg py-1 px-1">
                      <div className="text-[9px] text-slate-500 font-bold flex items-center justify-center gap-0.5">
                        <Calendar className="w-2.5 h-2.5 text-indigo-500" /> {formatFecha(28)}
                      </div>
                      <div className="text-[11px] font-black text-indigo-950">${cuotaUSD.toFixed(2)}</div>
                    </div>
                    <div className="bg-white/80 rounded-lg py-1 px-1">
                      <div className="text-[9px] text-slate-500 font-bold flex items-center justify-center gap-0.5">
                        <Calendar className="w-2.5 h-2.5 text-indigo-500" /> {formatFecha(42)}
                      </div>
                      <div className="text-[11px] font-black text-indigo-950">${cuota3USD.toFixed(2)}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 6 BOTONES GRANDES DE 1 CLIC PARA FORMA DE PAGO DE LA INICIAL */}
            {inicialUSD > 0 && (
              <div className="space-y-2">
                <label className="text-[11px] font-black text-slate-600 uppercase block">
                  ¿Cómo paga el cliente la inicial de ${inicialUSD.toFixed(2)}? (1 clic)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {METODOS_INICIAL.map((m) => {
                    const Icon = m.icon;
                    const active = metodoInicial === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMetodoInicial(m.id)}
                        className={`p-2.5 rounded-xl border-2 text-left transition-all flex items-center gap-2.5 cursor-pointer ${
                          active
                            ? 'bg-emerald-600 border-emerald-700 text-white shadow-md scale-[1.01]'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white hover:border-emerald-300'
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                            active ? 'bg-white/20 text-white' : 'bg-white border border-slate-200 text-slate-600'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-black leading-tight truncate">{m.label}</div>
                          <div className={`text-[10px] truncate ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                            {m.sublabel}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {(metodoInicial === 'PagoMovil' || metodoInicial === 'TarjetaBs' || metodoInicial === 'Biopago') && (
                  <input
                    type="text"
                    placeholder={
                      metodoInicial === 'PagoMovil'
                        ? 'Referencia obligatoria del Pago Móvil (últimos dígitos)...'
                        : 'Número de lote / referencia del comprobante (opcional)...'
                    }
                    value={refInicial}
                    onChange={(e) => setRefInicial(e.target.value)}
                    className="w-full text-xs font-bold bg-emerald-50/50 border border-emerald-300 rounded-xl px-3 py-2 text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                )}
              </div>
            )}
          </div>

          {/* PASO 3: CONFIRMACIÓN DE ORDEN Y DATOS DEL CLIENTE */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-indigo-600 text-white font-black text-xs flex items-center justify-center">
                  3
                </span>
                <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                  Validación de Orden Cashea y Facturación
                </span>
              </div>
              {canUseDirectApi && codigoCashea.trim() && (
                <button
                  type="button"
                  disabled={isCancelingOrder || isConfirmingApi}
                  onClick={handleCancelOrderInCashea}
                  className="text-[11px] font-bold text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-all"
                  title="Cancelar esta orden directamente en Cashea (DELETE /orders/{id})"
                >
                  {isCancelingOrder ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                  <span>Cancelar Orden en Cashea</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Código / Nro. Orden Cashea *
                </label>
                <div className="relative">
                  <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Ej. 12345678 / CSH-948"
                    value={codigoCashea}
                    onChange={(e) => setCodigoCashea(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleConfirm();
                      }
                    }}
                    className="w-full text-sm font-mono font-black uppercase bg-slate-50 border border-slate-300 rounded-xl py-2 pl-9 pr-3 text-slate-900 outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                    autoFocus={!isApiMode}
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Cédula del Cliente
                </label>
                <input
                  type="text"
                  placeholder="V-12345678"
                  value={cedulaCliente}
                  onChange={(e) => setCedulaCliente(e.target.value)}
                  className="w-full text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl py-2.5 px-3 text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  Teléfono del Cliente
                </label>
                <input
                  type="text"
                  placeholder="0414-1234567"
                  value={telefonoCliente}
                  onChange={(e) => setTelefonoCliente(e.target.value)}
                  className="w-full text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl py-2.5 px-3 text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            {canUseDirectApi && (
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2 flex items-center gap-2 text-[11px] text-indigo-900 font-medium">
                <ShieldCheck className="w-4 h-4 text-indigo-600 flex-shrink-0" />
                <span>
                  <strong>API Directa Activa:</strong> Al confirmar, WinterPos notificará automáticamente el pago inicial de{' '}
                  <strong>${inicialUSD.toFixed(2)}</strong> a Cashea antes de emitir el ticket.
                </span>
              </div>
            )}
          </div>

          {infoMsg && (
            <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              <span>{infoMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="bg-rose-50 border border-rose-300 text-rose-800 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* FOOTER ACTIONS */}
        <div className="bg-white border-t border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all cursor-pointer"
          >
            Cancelar (ESC)
          </button>

          <button
            type="button"
            disabled={isConfirmingApi || isCancelingOrder}
            onClick={handleConfirm}
            className="px-6 py-3 text-xs font-black uppercase tracking-wider text-slate-950 bg-amber-400 hover:bg-amber-500 disabled:opacity-50 rounded-xl shadow-lg transition-all active:scale-[0.98] flex items-center gap-2 cursor-pointer"
          >
            {isConfirmingApi ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Confirmando en Cashea API...</span>
              </>
            ) : (
              <>
                <span>
                  {canUseDirectApi
                    ? `Confirmar en Cashea y Facturar ($${safeTotalUSD.toFixed(2)})`
                    : `Confirmar y Facturar ($${safeTotalUSD.toFixed(2)})`}
                </span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
