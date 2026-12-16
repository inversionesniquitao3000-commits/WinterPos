import { useState, useEffect, useCallback } from 'react';
import {
  Sparkles,
  Save,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  KeyRound,
  Store,
  Globe,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
  Sliders,
  Trash2,
  Zap,
  Loader2
} from 'lucide-react';
import { getApiBaseUrl } from '../utils';
import { useDialog } from '../hooks/useDialog';

export interface CasheaMerchantConfig {
  enabled: boolean;
  integrationMode: 'assisted' | 'api';
  environment: 'production' | 'sandbox';
  apiBaseUrl: string;
  sandboxApiBaseUrl: string;
  merchantPortalUrl: string;
  merchantName: string;
  storeId: string;
  storeName: string;
  externalClientId: string;
  publicApiKey: string;
  hasPrivateApiKey: boolean;
  privateApiKeyMasked: string;
  defaultLevel: string;
  defaultRateCurrency: 'USD' | 'EUR';
  defaultInitialMethod: string;
  enabledLevels: string[];
  autoCopyAmount: boolean;
  autoLookupOrderOnCode: boolean;
}

const DEFAULT_CLIENT_CFG: CasheaMerchantConfig = {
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

const ALL_LEVEL_OPTIONS = [
  { id: 'nivel3', label: 'Nivel 3, 4 y 5 (40% Inicial)', pct: 40 },
  { id: 'nivel2', label: 'Nivel 2 (50% Inicial)', pct: 50 },
  { id: 'nivel1', label: 'Nivel 1 (60% Inicial)', pct: 60 },
  { id: 'promo_20', label: 'Promoción Especial (20% Inicial)', pct: 20 },
  { id: 'sin_inicial', label: 'Sin Inicial (0% · 100% Cashea)', pct: 0 },
  { id: 'personalizado', label: 'Porcentaje Personalizado', pct: null }
];

const INITIAL_METHOD_OPTIONS = [
  { id: 'TarjetaBs', label: 'Punto de Venta (Débito/Crédito Bs)' },
  { id: 'Biopago', label: 'Biopago BDV (Bs)' },
  { id: 'PagoMovil', label: 'Pago Móvil (Bs)' },
  { id: 'Efectivo$', label: 'Efectivo Divisas ($)' },
  { id: 'EfectivoBs', label: 'Efectivo Bolívares (Bs)' },
  { id: 'AppCashea', label: 'Inicial Pagada en App Cashea' }
];

export default function IntegracionCasheaTab() {
  const { showAlert, showConfirm } = useDialog();
  const [config, setConfig] = useState<CasheaMerchantConfig>(DEFAULT_CLIENT_CFG);
  const [privateKeyInput, setPrivateKeyInput] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    checks?: Array<{ name: string; ok: boolean; detail: string }>;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/cashea/config`);
      const data = await res.json();
      if (res.ok && data.success && data.config) {
        setConfig({ ...DEFAULT_CLIENT_CFG, ...data.config });
      }
    } catch (err: any) {
      console.error('Error cargando configuración Cashea:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const toggleLevel = (levelId: string) => {
    setConfig((prev) => {
      const exists = prev.enabledLevels.includes(levelId);
      const next = exists
        ? prev.enabledLevels.filter((id) => id !== levelId)
        : [...prev.enabledLevels, levelId];
      if (next.length === 0) return prev; // Al menos 1 nivel activo
      const nextDefault = next.includes(prev.defaultLevel) ? prev.defaultLevel : next[0];
      return { ...prev, enabledLevels: next, defaultLevel: nextDefault };
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const payload: Record<string, any> = {
        ...config
      };
      if (privateKeyInput.trim().length > 0) {
        payload.privateApiKey = privateKeyInput.trim();
      }

      const res = await fetch(`${getApiBaseUrl()}/cashea/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConfig({ ...DEFAULT_CLIENT_CFG, ...data.config });
        setPrivateKeyInput('');
        showAlert(
          '✅ Configuración de Cashea guardada correctamente para este comercio.\n\nLos cambios ya están activos en todas las cajas.',
          'Cashea Configurado',
          'success'
        );
      } else {
        showAlert(data.error || 'No se pudo guardar la configuración de Cashea.', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red al guardar: ${err.message}`, 'Error de Conexión', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearPrivateKey = async () => {
    const ok = await showConfirm(
      '¿Desea eliminar la PRIVATE_API_KEY guardada en el servidor para este comercio?\n\nPodrá ingresar una nueva clave cuando lo necesite.',
      'Eliminar Clave Privada Cashea'
    );
    if (!ok) return;
    setIsSaving(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/cashea/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearPrivateApiKey: true })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConfig({ ...DEFAULT_CLIENT_CFG, ...data.config });
        setPrivateKeyInput('');
        setTestResult(null);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(`${getApiBaseUrl()}/cashea/test-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...config,
          ...(privateKeyInput.trim() ? { privateApiKey: privateKeyInput.trim() } : {})
        })
      });
      const data = await res.json();
      setTestResult({
        ok: Boolean(data.ok),
        message: data.message || 'Prueba completada.',
        checks: Array.isArray(data.checks) ? data.checks : []
      });
    } catch (err: any) {
      setTestResult({
        ok: false,
        message: `No se pudo ejecutar la prueba: ${err.message}`,
        checks: []
      });
    } finally {
      setIsTesting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
        <span className="text-sm font-bold">Cargando configuración de Cashea del comercio...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5 font-sans">
      {/* HEADER BANNER */}
      <div className="bg-slate-900 text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-md border-b-4 border-amber-400">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center shadow-lg">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-black tracking-tight uppercase">
                Integración Cashea (Multi-Comercio)
              </h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                  config.enabled
                    ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                {config.enabled ? 'Activo en Caja' : 'Desactivado'}
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Adapta Cashea a las políticas y credenciales propias de este comercio. Funciona de inmediato en <strong>Modo Asistido</strong> o con <strong>API Directa</strong>.
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2.5 bg-slate-800 px-3.5 py-2 rounded-xl border border-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => setConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
            className="w-4 h-4 accent-amber-400 cursor-pointer"
          />
          <span className="text-xs font-bold text-amber-300">Habilitar Cashea en POS</span>
        </label>
      </div>

      {/* MODE SELECTOR */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setConfig((prev) => ({ ...prev, integrationMode: 'assisted' }))}
          className={`text-left p-4 rounded-2xl border-2 transition-all cursor-pointer ${
            config.integrationMode === 'assisted'
              ? 'bg-amber-50/70 border-amber-500 shadow-sm'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-600" />
              Modo Asistido POS (Sin API Keys)
            </span>
            {config.integrationMode === 'assisted' && (
              <span className="px-2 py-0.5 bg-amber-500 text-slate-950 text-[10px] font-black rounded-full">
                SELECCIONADO
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Listo para usar hoy mismo en cualquier comercio aliado. Flujo guiado en 3 pasos, botones táctiles de 1 clic para cobrar la inicial y acceso directo al portal Merchant con copiado automático del monto.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setConfig((prev) => ({ ...prev, integrationMode: 'api' }))}
          className={`text-left p-4 rounded-2xl border-2 transition-all cursor-pointer ${
            config.integrationMode === 'api'
              ? 'bg-indigo-50/70 border-indigo-600 shadow-sm'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-600" />
              Modo API Integrada (Automática)
            </span>
            {config.integrationMode === 'api' && (
              <span className="px-2 py-0.5 bg-indigo-600 text-white text-[10px] font-black rounded-full">
                SELECCIONADO
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Usa las <strong>API Keys propias de este comercio</strong> para consultar órdenes (<code className="text-[11px] bg-slate-100 px-1 rounded">GET /orders/&#123;id&#125;</code>), confirmar la inicial (<code className="text-[11px] bg-slate-100 px-1 rounded">POST /down-payment</code>) y cancelar órdenes directo desde WinterPos.
          </p>
        </button>
      </div>

      {/* MAIN GRID: POS PREFERENCES + MERCHANT API CREDENTIALS */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* LEFT: POS WORKFLOW SETTINGS */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
          <div className="border-b border-slate-100 pb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-amber-600" />
              Reglas de Operación en Caja
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Nivel Cashea por Defecto
              </label>
              <select
                value={config.defaultLevel}
                onChange={(e) => setConfig((prev) => ({ ...prev, defaultLevel: e.target.value }))}
                className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
              >
                {ALL_LEVEL_OPTIONS.filter((opt) => config.enabledLevels.includes(opt.id)).map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Moneda BCV por Defecto
              </label>
              <select
                value={config.defaultRateCurrency}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    defaultRateCurrency: e.target.value === 'EUR' ? 'EUR' : 'USD'
                  }))
                }
                className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
              >
                <option value="USD">Dólar BCV (USD)</option>
                <option value="EUR">Euro BCV (EUR)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              Método de Cobro de Inicial por Defecto
            </label>
            <select
              value={config.defaultInitialMethod}
              onChange={(e) => setConfig((prev) => ({ ...prev, defaultInitialMethod: e.target.value }))}
              className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
            >
              {INITIAL_METHOD_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1.5">
              Niveles Cashea Visibles para los Cajeros
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ALL_LEVEL_OPTIONS.map((opt) => {
                const checked = config.enabledLevels.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-all ${
                      checked
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleLevel(opt.id)}
                      className="accent-amber-500 cursor-pointer"
                    />
                    <span className="truncate">{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              URL del Portal Cashea Merchant (Acceso Rápido)
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={config.merchantPortalUrl}
                onChange={(e) => setConfig((prev) => ({ ...prev, merchantPortalUrl: e.target.value }))}
                placeholder="https://merchants.cashea.app"
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:border-amber-500 outline-none"
              />
              <a
                href={config.merchantPortalUrl || 'https://merchants.cashea.app'}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1"
                title="Abrir portal configurado"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Abrir
              </a>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoCopyAmount}
                onChange={(e) => setConfig((prev) => ({ ...prev, autoCopyAmount: e.target.checked }))}
                className="w-4 h-4 accent-amber-500 cursor-pointer"
              />
              Copiar automáticamente el monto total ($) al portapapeles al abrir el Portal Cashea
            </label>
            <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoLookupOrderOnCode}
                onChange={(e) => setConfig((prev) => ({ ...prev, autoLookupOrderOnCode: e.target.checked }))}
                className="w-4 h-4 accent-indigo-600 cursor-pointer"
              />
              Permitir consulta automática de nivel e inicial vía <code className="bg-slate-100 px-1 rounded">GET /orders/&#123;id&#125;</code> (Modo API)
            </label>
          </div>
        </div>

        {/* RIGHT: MERCHANT API CREDENTIALS */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
          <div className="border-b border-slate-100 pb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Store className="w-4 h-4 text-indigo-600" />
              Credenciales API del Comercio (Cashea External API)
            </h3>
            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> Solo en Servidor Local
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Entorno Cashea
              </label>
              <select
                value={config.environment}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    environment: e.target.value === 'sandbox' ? 'sandbox' : 'production'
                  }))
                }
                className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
              >
                <option value="production">Producción (En Vivo)</option>
                <option value="sandbox">Pruebas / Sandbox</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                URL Base de API Cashea
              </label>
              <div className="relative">
                <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="url"
                  value={config.environment === 'sandbox' ? config.sandboxApiBaseUrl : config.apiBaseUrl}
                  onChange={(e) =>
                    setConfig((prev) =>
                      prev.environment === 'sandbox'
                        ? { ...prev, sandboxApiBaseUrl: e.target.value }
                        : { ...prev, apiBaseUrl: e.target.value }
                    )
                  }
                  placeholder="https://external.cashea.app"
                  className="w-full pl-8 pr-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Nombre del Aliado (<code className="text-[10px]">merchantName</code>)
              </label>
              <input
                type="text"
                value={config.merchantName}
                onChange={(e) => setConfig((prev) => ({ ...prev, merchantName: e.target.value }))}
                placeholder="Ej. Mi Comercio C.A."
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Nombre de Sucursal (<code className="text-[10px]">store.name</code>)
              </label>
              <input
                type="text"
                value={config.storeName}
                onChange={(e) => setConfig((prev) => ({ ...prev, storeName: e.target.value }))}
                placeholder="Ej. Sucursal Principal"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Store ID de Cashea (<code className="text-[10px]">store.id</code>)
              </label>
              <input
                type="text"
                value={config.storeId}
                onChange={(e) => setConfig((prev) => ({ ...prev, storeId: e.target.value }))}
                placeholder="ID numérico provisto por Cashea"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                External Client ID (<code className="text-[10px]">externalClientId</code>)
              </label>
              <input
                type="text"
                value={config.externalClientId}
                onChange={(e) => setConfig((prev) => ({ ...prev, externalClientId: e.target.value }))}
                placeholder="Provisto al habilitar tiendas (opcional)"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              PUBLIC_API_KEY (Web Checkout SDK)
            </label>
            <input
              type="text"
              value={config.publicApiKey}
              onChange={(e) => setConfig((prev) => ({ ...prev, publicApiKey: e.target.value }))}
              placeholder="Pegar PUBLIC_API_KEY suministrada por Cashea"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-600">
                PRIVATE_API_KEY (Confirmación y Cancelación desde Backend)
              </label>
              {config.hasPrivateApiKey && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    🔒 Guardada ({config.privateApiKeyMasked})
                  </span>
                  <button
                    type="button"
                    onClick={handleClearPrivateKey}
                    className="text-[10px] text-rose-600 hover:text-rose-800 font-bold flex items-center gap-0.5 cursor-pointer"
                    title="Borrar clave privada almacenada"
                  >
                    <Trash2 className="w-3 h-3" /> Borrar
                  </button>
                </div>
              )}
            </div>
            <input
              type="password"
              value={privateKeyInput}
              onChange={(e) => setPrivateKeyInput(e.target.value)}
              placeholder={
                config.hasPrivateApiKey
                  ? 'Dejar vacío para mantener la clave actual, o escribir una nueva para reemplazarla'
                  : 'Pegar PRIVATE_API_KEY suministrada por Cashea'
              }
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
            />
            <p className="text-[10px] text-slate-500 mt-1">
              Por seguridad, la clave privada nunca se envía al navegador: solo el servidor Node.js de WinterPos la utiliza para firmar peticiones <code className="bg-slate-100 px-1 rounded">Authorization: ApiKey ...</code>.
            </p>
          </div>
        </div>
      </div>

      {/* TEST RESULT FEEDBACK */}
      {testResult && (
        <div
          className={`rounded-2xl p-4 border-2 space-y-2.5 ${
            testResult.ok
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2 font-black text-xs uppercase">
            {testResult.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            )}
            <span>{testResult.message}</span>
          </div>
          {testResult.checks && testResult.checks.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {testResult.checks.map((c, idx) => (
                <div
                  key={idx}
                  className="bg-white/80 rounded-xl px-3 py-2 border border-slate-200/80 flex items-start gap-2 text-xs"
                >
                  {c.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-500 flex-shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-bold text-slate-800">{c.name}</div>
                    <div className="text-[11px] text-slate-600">{c.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ACTION BAR */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
        <div className="text-xs text-slate-500">
          Cada instalación de WinterPos almacena su propia configuración Cashea en su base de datos local PostgreSQL.
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={isTesting || isSaving}
            onClick={handleTestConnection}
            className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 font-bold text-xs rounded-xl flex items-center gap-2 cursor-pointer transition-all"
          >
            <RefreshCw className={`w-4 h-4 text-indigo-600 ${isTesting ? 'animate-spin' : ''}`} />
            <span>{isTesting ? 'Probando...' : 'Probar Configuración / Conexión'}</span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={handleSave}
            className="px-5 py-2.5 bg-amber-400 hover:bg-amber-500 disabled:opacity-50 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl flex items-center gap-2 shadow-md cursor-pointer transition-all"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{isSaving ? 'Guardando...' : 'Guardar Configuración Cashea'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
