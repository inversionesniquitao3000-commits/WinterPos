import { useState, useEffect } from 'react';
import { TrendingUp, DollarSign, Banknote, X, CheckCircle2, RefreshCw, AlertCircle, Coins } from 'lucide-react';
import { getApiBaseUrl } from '../utils';

export type MobileMonedaTasa = 'usd' | 'eur' | 'binance';

interface MobileTasaModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentTasa: number;
  currentTasaVuelto?: number;
  initialMoneda?: MobileMonedaTasa;
  userName?: string;
  onRateUpdated: (newTasaCobro: number, newTasaVuelto: number, moneda: MobileMonedaTasa) => void;
}

export default function MobileTasaModal({
  isOpen,
  onClose,
  currentTasa,
  currentTasaVuelto,
  initialMoneda,
  userName = 'Administrador Móvil',
  onRateUpdated
}: MobileTasaModalProps) {
  // Currency selection: 'usd' ($), 'eur' (€), or 'binance' (USDT)
  const [moneda, setMoneda] = useState<MobileMonedaTasa>(() => {
    const saved = localStorage.getItem('pos_mobile_tasa_currency') as MobileMonedaTasa;
    return initialMoneda || (saved === 'usd' || saved === 'eur' || saved === 'binance' ? saved : 'usd');
  });

  const [tasaCobro, setTasaCobro] = useState<string>('');
  const [tasaVuelto, setTasaVuelto] = useState<string>('');
  const [sameVuelto, setSameVuelto] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isFetchingBcv, setIsFetchingBcv] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Cached live BCV & Binance rates
  const [bcvRates, setBcvRates] = useState<{
    usd: number;
    eur: number;
    binance: number;
    binanceBuy?: number;
    binanceSell?: number;
    binanceFuente?: string;
    fechaValor?: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      const savedRaw = localStorage.getItem('pos_mobile_tasa_currency') as MobileMonedaTasa;
      const savedMoneda: MobileMonedaTasa =
        initialMoneda || (savedRaw === 'usd' || savedRaw === 'eur' || savedRaw === 'binance' ? savedRaw : 'usd');
      setMoneda(savedMoneda);
      setTasaCobro(currentTasa ? currentTasa.toString() : '');
      const vuelto = currentTasaVuelto || currentTasa;
      setTasaVuelto(vuelto ? vuelto.toString() : '');
      setSameVuelto(currentTasa === (currentTasaVuelto || currentTasa));
      setFeedback(null);

      // Auto query live rates upon opening modal (keep current rate in input until user taps a pill or switches)
      fetchBcvRates(savedMoneda, false, false);
    }
  }, [isOpen, currentTasa, currentTasaVuelto, initialMoneda]);

  const parseSmartNum = (val: any) => {
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    if (!val) return 0;
    let s = String(val).trim();
    if (s.includes('.') && s.includes(',')) {
      s = s.lastIndexOf('.') < s.lastIndexOf(',')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
    } else if (s.includes(',')) {
      s = s.replace(/,/g, '.');
    }
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  };
  if (!isOpen) return null;

  const getRateForMoneda = (
    rates: { usd: number; eur: number; binance: number },
    target: MobileMonedaTasa
  ) => {
    if (target === 'eur') return rates.eur;
    if (target === 'binance') return rates.binance > 0 ? rates.binance : rates.usd;
    return rates.usd;
  };

  const fetchBcvRates = async (targetMoneda: MobileMonedaTasa = moneda, showUserFeedback = true, overwriteInput = true) => {
    setIsFetchingBcv(true);
    if (showUserFeedback) setFeedback(null);

    try {
      // 1. Try /api/bcv (standard endpoint with USD, EUR, and Binance P2P USDT)
      const res = await fetch(`${getApiBaseUrl()}/bcv`).catch(() => null);
      if (res && res.ok) {
        const data = await res.json();
        const usdVal = parseSmartNum(data.usd);
        const eurVal = parseSmartNum(data.eur);
        const binanceVal = parseSmartNum(data.binance);
        const binanceBuyVal = parseSmartNum(data.binanceBuy);
        const binanceSellVal = parseSmartNum(data.binanceSell);

        if (usdVal > 0 || binanceVal > 0) {
          const rates = {
            usd: usdVal,
            eur: eurVal > 0 ? eurVal : (usdVal > 0 ? usdVal * 1.08 : 0),
            binance: binanceVal,
            binanceBuy: binanceBuyVal > 0 ? binanceBuyVal : undefined,
            binanceSell: binanceSellVal > 0 ? binanceSellVal : undefined,
            binanceFuente: data.binanceFuente || '',
            fechaValor: data.fechaValor || 'Al día'
          };
          setBcvRates(rates);

          const selectedRate = getRateForMoneda(rates, targetMoneda);
          if (overwriteInput && selectedRate > 0) {
            setTasaCobro(selectedRate.toFixed(2));
            if (sameVuelto) setTasaVuelto(selectedRate.toFixed(2));
          }

          if (showUserFeedback) {
            const binMsg = rates.binance > 0 ? ` | Binance ${rates.binance.toFixed(2)} Bs` : '';
            setFeedback({
              type: 'success',
              message: `Tasas actualizadas: $ ${rates.usd.toFixed(2)} Bs | € ${rates.eur.toFixed(2)} Bs${binMsg}`
            });
          }
          return;
        }
      }

      // 2. Fallback: try /api/tasas/consultar-bcv
      const resOld = await fetch(`${getApiBaseUrl()}/tasas/consultar-bcv`).catch(() => null);
      if (resOld && resOld.ok) {
        const dataOld = await resOld.json();
        if (dataOld.tasa) {
          const usdVal = parseFloat(dataOld.tasa);
          if (usdVal > 0) {
            const rates = {
              usd: usdVal,
              eur: usdVal * 1.08,
              binance: 0,
              fechaValor: 'Al día'
            };
            setBcvRates(rates);

            const selectedRate = getRateForMoneda(rates, targetMoneda);
            if (overwriteInput && selectedRate > 0) {
              setTasaCobro(selectedRate.toFixed(2));
              if (sameVuelto) setTasaVuelto(selectedRate.toFixed(2));
            }

            if (showUserFeedback) {
              setFeedback({
                type: 'success',
                message: `Tasa BCV obtenida: ${selectedRate.toFixed(2)} Bs`
              });
            }
            return;
          }
        }
      }

      // 3. Fallback: check GET /api/tasas history
      const fallbackRes = await fetch(`${getApiBaseUrl()}/tasas`);
      if (fallbackRes.ok) {
        const hist = await fallbackRes.json();
        if (Array.isArray(hist) && hist.length > 0) {
          const latest = hist[hist.length - 1];
          const val = parseFloat(latest.tasa_cobro || latest.tasa || latest.monto);
          if (val > 0 && overwriteInput) {
            setTasaCobro(val.toFixed(2));
            if (sameVuelto) setTasaVuelto(val.toFixed(2));
            if (showUserFeedback) {
              setFeedback({ type: 'success', message: `Última tasa en sistema: ${val.toFixed(2)} Bs` });
            }
            return;
          }
        }
      }

      if (showUserFeedback) {
        setFeedback({ type: 'error', message: 'No se pudo consultar automáticamente. Por favor ingresa el valor manual.' });
      }
    } catch (err: any) {
      if (showUserFeedback) {
        setFeedback({ type: 'error', message: 'Error al consultar tasa en línea.' });
      }
    } finally {
      setIsFetchingBcv(false);
    }
  };

  const handleSelectMoneda = (newMoneda: MobileMonedaTasa) => {
    setMoneda(newMoneda);
    localStorage.setItem('pos_mobile_tasa_currency', newMoneda);

    if (bcvRates) {
      const targetVal = newMoneda === 'eur'
        ? bcvRates.eur
        : newMoneda === 'binance'
          ? bcvRates.binance
          : bcvRates.usd;

      if (targetVal > 0) {
        setTasaCobro(targetVal.toFixed(2));
        if (sameVuelto) setTasaVuelto(targetVal.toFixed(2));
        const label = newMoneda === 'eur'
          ? 'Euro (€)'
          : newMoneda === 'binance'
            ? 'Binance P2P (USDT)'
            : 'Dólar ($)';
        setFeedback({
          type: 'success',
          message: `Seleccionada tasa ${label}: ${targetVal.toFixed(2)} Bs`
        });
      } else if (newMoneda === 'binance') {
        setFeedback({
          type: 'error',
          message: 'Tasa Binance no disponible en caché. Pulsa "Consultar" o ingrésala manualmente.'
        });
      }
    }
  };

  const handleCobroChange = (val: string) => {
    setTasaCobro(val);
    if (sameVuelto) {
      setTasaVuelto(val);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const cobroNum = parseSmartNum(tasaCobro);
    const vueltoNum = sameVuelto ? cobroNum : parseSmartNum(tasaVuelto);

    if (isNaN(cobroNum) || cobroNum <= 0) {
      setFeedback({ type: 'error', message: 'Por favor ingresa un valor de tasa válido mayor a 0.' });
      return;
    }

    setIsSaving(true);
    const monedaTag = moneda === 'eur' ? 'Euro €' : moneda === 'binance' ? 'Binance USDT' : 'Dólar $';
    try {
      const payload = {
        tasa_cobro: cobroNum,
        tasa_vuelto: vueltoNum,
        tasa_oficial: cobroNum,
        moneda,
        diferencial_porcentaje: 0,
        usuario: `${userName} (${monedaTag})`
      };

      const res = await fetch(`${getApiBaseUrl()}/tasas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        console.warn(`Respuesta POST /api/tasas HTTP ${res.status}`);
      }

      // Persist chosen currency reference for mobile UI only (do NOT hijack global pos_auto_tasa_mode)
      localStorage.setItem('pos_mobile_tasa_currency', moneda);

      onRateUpdated(cobroNum, vueltoNum, moneda);
      onClose();
    } catch (err: any) {
      console.error('Error al guardar tasa:', err);
      // Local fallback
      localStorage.setItem('pos_mobile_tasa_currency', moneda);
      onRateUpdated(cobroNum, vueltoNum, moneda);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const currencyLabel = moneda === 'eur'
    ? 'Euro (EUR)'
    : moneda === 'binance'
      ? 'Binance P2P (USDT)'
      : 'Dólar (USD)';
  const currencyUnit = moneda === 'eur'
    ? 'Bs/€'
    : moneda === 'binance'
      ? 'Bs/USDT'
      : 'Bs/$';

  return (
    <div className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex flex-col justify-end max-w-md mx-auto animate-in fade-in duration-150">
      <div className="bg-slate-900 border-t border-slate-800 rounded-t-3xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in slide-in-from-bottom-5 duration-200">

        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-slate-800 flex items-center justify-between bg-slate-950/70">
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-2xl flex items-center justify-center font-black text-sm transition-colors ${
              moneda === 'eur'
                ? 'bg-blue-600/20 text-blue-400 border border-blue-500/30'
                : moneda === 'binance'
                  ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                  : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
            }`}>
              {moneda === 'eur' ? (
                <span className="text-base leading-none">€</span>
              ) : moneda === 'binance' ? (
                <span className="text-base leading-none">◆</span>
              ) : (
                <TrendingUp className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-black text-white leading-tight">Tasa de Cambio del Día</h3>
              <p className="text-[11px] text-slate-400">BCV Dólar · BCV Euro · Binance USDT</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 flex items-center justify-center transition active:scale-95"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSave} className="p-4 pb-8 space-y-4 overflow-y-auto">

          {/* SELECTOR DE MONEDA: DÓLAR ($) vs EURO (€) vs BINANCE (USDT) */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block flex items-center gap-1">
              <Coins className="w-3.5 h-3.5 text-blue-400" />
              <span>Seleccionar Moneda / Referencia de Cobro</span>
            </label>

            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-950 rounded-2xl border border-slate-800">
              {/* Opción Dólar */}
              <button
                type="button"
                onClick={() => handleSelectMoneda('usd')}
                className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 font-bold text-[11px] transition active:scale-95 ${
                  moneda === 'usd'
                    ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-950/60 font-black ring-1 ring-emerald-400/40'
                    : 'text-slate-400 hover:text-slate-200 bg-transparent'
                }`}
              >
                <div className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-black ${
                  moneda === 'usd' ? 'bg-white text-emerald-700' : 'bg-slate-800 text-slate-400'
                }`}>
                  $
                </div>
                <span>Dólar BCV</span>
              </button>

              {/* Opción Euro */}
              <button
                type="button"
                onClick={() => handleSelectMoneda('eur')}
                className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 font-bold text-[11px] transition active:scale-95 ${
                  moneda === 'eur'
                    ? 'bg-blue-600 text-white shadow-lg shadow-blue-950/60 font-black ring-1 ring-blue-400/40'
                    : 'text-slate-400 hover:text-slate-200 bg-transparent'
                }`}
              >
                <div className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-black ${
                  moneda === 'eur' ? 'bg-white text-blue-700' : 'bg-slate-800 text-slate-400'
                }`}>
                  €
                </div>
                <span>Euro BCV</span>
              </button>

              {/* Opción Binance USDT */}
              <button
                type="button"
                onClick={() => handleSelectMoneda('binance')}
                className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 font-bold text-[11px] transition active:scale-95 ${
                  moneda === 'binance'
                    ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-950/60 font-black ring-1 ring-amber-300/60'
                    : 'text-slate-400 hover:text-slate-200 bg-transparent'
                }`}
              >
                <div className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-black ${
                  moneda === 'binance' ? 'bg-slate-950 text-amber-400' : 'bg-slate-800 text-amber-400'
                }`}>
                  ◆
                </div>
                <span>Binance</span>
              </button>
            </div>
          </div>

          {/* Current Rate Display & Live Sync */}
          <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                Tasa Activa ({currencyLabel})
              </span>
              <p className={`text-2xl font-black font-mono mt-0.5 ${
                moneda === 'eur'
                  ? 'text-blue-400'
                  : moneda === 'binance'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}>
                {currentTasa.toFixed(2)} <span className="text-xs text-slate-400">{currencyUnit}</span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => fetchBcvRates(moneda, true, true)}
              disabled={isFetchingBcv}
              className="py-2.5 px-3 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-xs font-bold text-slate-200 flex items-center gap-1.5 transition active:scale-95 disabled:opacity-50 shadow-sm"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-blue-400 ${isFetchingBcv ? 'animate-spin' : ''}`} />
              <span>{isFetchingBcv ? 'Consultando...' : 'Consultar'}</span>
            </button>
          </div>

          {/* Quick Rate Pills (BCV USD, BCV EUR, Binance USDT) */}
          {bcvRates && (
            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleSelectMoneda('usd');
                    handleCobroChange(bcvRates.usd.toFixed(2));
                  }}
                  className={`p-2.5 rounded-xl border text-left flex items-center justify-between transition active:scale-95 ${
                    moneda === 'usd'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-1 font-bold text-[11px]">
                    <DollarSign className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>BCV Dólar</span>
                  </span>
                  <span className="font-mono font-black text-xs text-white">{bcvRates.usd.toFixed(2)} Bs</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleSelectMoneda('eur');
                    handleCobroChange(bcvRates.eur.toFixed(2));
                  }}
                  className={`p-2.5 rounded-xl border text-left flex items-center justify-between transition active:scale-95 ${
                    moneda === 'eur'
                      ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-1 font-bold text-[11px]">
                    <span className="text-sm leading-none text-blue-400 shrink-0">€</span>
                    <span>BCV Euro</span>
                  </span>
                  <span className="font-mono font-black text-xs text-white">{bcvRates.eur.toFixed(2)} Bs</span>
                </button>
              </div>

              {/* Binance USDT Pill */}
              <button
                type="button"
                disabled={bcvRates.binance <= 0}
                onClick={() => {
                  if (bcvRates.binance > 0) {
                    handleSelectMoneda('binance');
                    handleCobroChange(bcvRates.binance.toFixed(2));
                  }
                }}
                className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between transition active:scale-95 disabled:opacity-50 ${
                  moneda === 'binance'
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-amber-500/40'
                }`}
              >
                <div>
                  <span className="flex items-center gap-1.5 font-bold text-[11px] text-amber-400">
                    <span className="text-xs leading-none">◆</span>
                    <span>Binance P2P (USDT)</span>
                  </span>
                  {bcvRates.binanceBuy && bcvRates.binanceSell ? (
                    <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                      Compra: {bcvRates.binanceBuy.toFixed(2)} · Venta: {bcvRates.binanceSell.toFixed(2)}
                    </span>
                  ) : bcvRates.binanceFuente ? (
                    <span className="text-[10px] text-slate-500 block mt-0.5">{bcvRates.binanceFuente}</span>
                  ) : null}
                </div>
                <span className="font-mono font-black text-sm text-amber-300">
                  {bcvRates.binance > 0 ? `${bcvRates.binance.toFixed(2)} Bs` : 'No disp.'}
                </span>
              </button>
            </div>
          )}

          {/* New Rate Input */}
          <div className="space-y-3">
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1.5 flex items-center gap-1">
                <Banknote className={`w-3.5 h-3.5 ${
                  moneda === 'eur' ? 'text-blue-400' : moneda === 'binance' ? 'text-amber-400' : 'text-emerald-400'
                }`} />
                <span>Nueva Tasa de Cobro ({currencyUnit})</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  inputMode="decimal"
                  step="any"
                  value={tasaCobro}
                  onChange={(e) => handleCobroChange(e.target.value)}
                  placeholder="Ej: 36.50"
                  autoFocus
                  className={`w-full bg-slate-950 border rounded-xl px-4 py-3 text-2xl font-black text-white font-mono outline-none transition-colors ${
                    moneda === 'eur'
                      ? 'border-slate-700 focus:border-blue-500'
                      : moneda === 'binance'
                        ? 'border-slate-700 focus:border-amber-500'
                        : 'border-slate-700 focus:border-emerald-500'
                  }`}
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 font-mono">
                  {currencyUnit}
                </span>
              </div>
            </div>

            {/* Same rate toggle */}
            <div
              onClick={() => {
                const next = !sameVuelto;
                setSameVuelto(next);
                if (next) setTasaVuelto(tasaCobro);
              }}
              className="flex items-center gap-2 cursor-pointer py-1 px-1"
            >
              <input
                type="checkbox"
                checked={sameVuelto}
                onChange={() => {}}
                className="w-4 h-4 rounded text-emerald-600 bg-slate-800 border-slate-700 focus:ring-0 cursor-pointer"
              />
              <span className="text-xs text-slate-300 font-medium select-none">
                Usar la misma tasa para entrega de vueltos
              </span>
            </div>

            {/* Separate Tasa Vuelto if unchecked */}
            {!sameVuelto && (
              <div className="animate-in fade-in duration-150">
                <label className="text-xs font-bold text-slate-300 block mb-1.5 flex items-center gap-1">
                  <DollarSign className="w-3.5 h-3.5 text-amber-400" />
                  <span>Tasa para Entrega de Vueltos ({currencyUnit})</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="decimal"
                    step="any"
                    value={tasaVuelto}
                    onChange={(e) => setTasaVuelto(e.target.value)}
                    placeholder="Ej: 36.00"
                    className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-4 py-2.5 text-xl font-black text-white font-mono outline-none"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 font-mono">
                    {currencyUnit}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Feedback */}
          {feedback && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={isSaving}
            className={`w-full py-3.5 px-4 font-black text-sm rounded-2xl shadow-xl flex items-center justify-center gap-2 transition active:scale-[0.98] disabled:opacity-60 ${
              moneda === 'eur'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 shadow-blue-900/40 text-white'
                : moneda === 'binance'
                  ? 'bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 shadow-amber-900/40 text-slate-950'
                  : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 shadow-emerald-900/40 text-white'
            }`}
          >
            {isSaving ? (
              <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin"></div>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  APLICAR TASA {moneda === 'eur' ? 'EURO (€)' : moneda === 'binance' ? 'BINANCE (USDT)' : 'DÓLAR ($)'}
                </span>
              </>
            )}
          </button>
        </form>

      </div>
    </div>
  );
}

