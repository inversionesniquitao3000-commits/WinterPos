import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import {
  mockUsers,
  mockConfig
} from './mockData';
import {
  User, Product, Client, TasaHistoryItem, CompanyConfig,
  InventoryMovement, PriceAdjustmentHistory, SaleItem, Payment,
  Sale, CierreCaja, Abono, CierreDetails,
  Proveedor, Compra, PagoProveedor, CotizacionProveedor
} from './types';
import { APP_VERSION } from './version';

// Helper to get local date and time string in YYYY-MM-DD HH:MM format
export function getLocalISODateString(d = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Helper to safely write to localStorage without throwing QuotaExceededError or crashing the React tree
export function safeSetLocalStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch (err: any) {
    console.warn(`[Storage] Error al guardar "${key}" en localStorage:`, err?.message || err);
    if (err?.name === 'QuotaExceededError' || String(err).includes('quota') || String(err).includes('QuotaExceeded')) {
      try {
        localStorage.removeItem('pos_sales_log');
        localStorage.removeItem('pos_movements');
        localStorage.removeItem('pos_price_history');
        localStorage.removeItem('pos_cierres_log');
        if (!['pos_sales_log', 'pos_movements', 'pos_price_history', 'pos_cierres_log'].includes(key)) {
          localStorage.setItem(key, value);
        }
      } catch (_) {
        // Fallback silencioso
      }
    }
  }
}

import LoginTerminal from './components/LoginTerminal';
import CajaPOS from './components/CajaPOS';
import ErrorBoundary from './components/ErrorBoundary';
import { MasterPassModal } from './components/MasterPassModal';
import { ThemeSelectorModal, ThemeMode, ThemePalette } from './components/ThemeSelectorModal';
import { useDialog } from './hooks/useDialog';

// High-Performance Lazy Loaded Secondary Modules (Sub-second initial boot)
const Inventario = lazy(() => import('./components/Inventario'));
const Clientes = lazy(() => import('./components/Clientes'));
const Proveedores = lazy(() => import('./components/Proveedores'));
const TasaCambio = lazy(() => import('./components/TasaCambio'));
const ConfiguracionEmpresa = lazy(() => import('./components/ConfiguracionEmpresa'));
const VentasHistorico = lazy(() => import('./components/VentasHistorico'));
const InversionesModulo = lazy(() => import('./components/InversionesModulo').then(m => ({ default: m.InversionesModulo })));
const RepositorioDocumental = lazy(() => import('./components/RepositorioDocumental').then(m => ({ default: m.RepositorioDocumental })));
const LicenciaModal = lazy(() => import('./components/LicenciaModal'));
const ManualAccesoMovilModal = lazy(() => import('./components/ManualAccesoMovilModal'));
const MobileApp = lazy(() => import('./mobile/MobileApp'));
import {
  ShoppingBag, Package, Users, Truck,
  TrendingUp, Settings, LogOut, Globe, Cpu, History, Printer, CheckCircle2, ShieldCheck, Briefcase,
  Smartphone, QrCode, PauseCircle, Play, Palette, Sun, Moon,
  Maximize2, Minimize2, Send, RefreshCw, CloudOff, Database
} from 'lucide-react';
import { printTicketReceipt, formatBs, formatUSD, getApiBaseUrl, sendTicketWhatsAppWithImage } from './utils';
import {
  generateClientUuid,
  getPendingSalesQueue,
  enqueuePendingSale,
  removePendingSale,
  markPendingSaleAttempt,
  getPendingSalesCount
} from './offlineQueue';

export default function App() {
  const { showAlert } = useDialog();
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  // Detección de entorno: Acceso directo Desktop vs Navegador Web estándar
  const isDesktopMode = new URLSearchParams(window.location.search).get('mode') === 'desktop' ||
    window.navigator.userAgent.includes('Electron') ||
    window.matchMedia('(display-mode: standalone)').matches;

  const [isFullscreen, setIsFullscreen] = useState(() => !!document.fullscreenElement);
  const [pendingInventoryEditProduct, setPendingInventoryEditProduct] = useState<Product | null>(null);
  const [returnToCajaAfterInventoryEdit, setReturnToCajaAfterInventoryEdit] = useState<boolean>(false);

  // Estado Offline-First y Resiliencia de Base de Datos (Auto-Sincronización)
  const [pendingLocalSalesCount, setPendingLocalSalesCount] = useState<number>(() => getPendingSalesCount());
  const [backendPendingTxCount, setBackendPendingTxCount] = useState<number>(0);
  const [backendDbConnected, setBackendDbConnected] = useState<boolean>(true);
  const [isSyncingOfflineQueue, setIsSyncingOfflineQueue] = useState<boolean>(false);
  const isSyncingOfflineRef = useRef<boolean>(false);
  const prevDbConnectedRef = useRef<boolean>(true);
  const prevBackendPendingRef = useRef<number>(0);
  const refreshLiveDataAfterRecoveryRef = useRef<() => void>(() => { });

  useEffect(() => {
    const handleFsChange = () => {
      const isFs = !!document.fullscreenElement;
      setIsFullscreen(isFs);
      if (isFs) {
        if ('keyboard' in navigator && (navigator as any).keyboard?.lock) {
          (navigator as any).keyboard.lock(['Escape']).catch(() => { });
        }
      } else {
        if ('keyboard' in navigator && (navigator as any).keyboard?.unlock) {
          (navigator as any).keyboard.unlock();
        }
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    if (document.fullscreenElement && 'keyboard' in navigator && (navigator as any).keyboard?.lock) {
      (navigator as any).keyboard.lock(['Escape']).catch(() => { });
    }
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    if (document.fullscreenElement) {
      if ('keyboard' in navigator && (navigator as any).keyboard?.unlock) {
        (navigator as any).keyboard.unlock();
      }
      document.exitFullscreen().catch(() => { });
      try {
        window.resizeTo(980, 600);
        const screenW = window.screen.availWidth || 1366;
        const screenH = window.screen.availHeight || 768;
        const left = Math.max(0, Math.round((screenW - 980) / 2));
        const top = Math.max(0, Math.round((screenH - 600) / 2));
        window.moveTo(left, top);
      } catch (_) { }
    } else {
      try {
        await document.documentElement.requestFullscreen();
        if ('keyboard' in navigator && (navigator as any).keyboard?.lock) {
          await (navigator as any).keyboard.lock(['Escape']);
        }
      } catch (_) { }
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const [terminalName, setTerminalName] = useState<string>(() => {
    const saved = localStorage.getItem('pos_terminal_name');
    if (saved && saved.trim() && !saved.startsWith('CAJA_192_') && !saved.startsWith('CAJA_127_') && !saved.startsWith('CAJA_localhost')) {
      return saved.trim();
    }
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocal) {
      localStorage.setItem('pos_terminal_name', 'CAJA_01');
      return 'CAJA_01';
    }
    // Remote terminal: assign a persistent unique ID if not already cleanly set
    let devId = localStorage.getItem('pos_device_unique_id');
    if (!devId) {
      devId = Math.random().toString(36).substring(2, 6).toUpperCase();
      localStorage.setItem('pos_device_unique_id', devId);
    }
    const defaultRemote = `CAJA_${devId}`;
    localStorage.setItem('pos_terminal_name', defaultRemote);
    return defaultRemote;
  });

  useEffect(() => {
    const handleTermChange = () => {
      const current = localStorage.getItem('pos_terminal_name');
      if (current && current !== terminalName) {
        setTerminalName(current);
      }
      const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      const savedMode = localStorage.getItem('pos_db_mode') || (isLocal ? 'local' : 'remote');
      const savedIp = (localStorage.getItem('pos_lan_ip') || '').trim();
      setDbMode(savedMode);
      if (savedMode === 'remote') {
        setLanIP(savedIp || (!isLocal ? window.location.hostname : ''));
      }
    };
    window.addEventListener('pos_terminal_changed', handleTermChange);
    return () => window.removeEventListener('pos_terminal_changed', handleTermChange);
  }, [terminalName]);

  // App States populated from local storage / backend API
  const [products, setProducts] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem('pos_products');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [clients, setClients] = useState<Client[]>(() => {
    try {
      const saved = localStorage.getItem('pos_clients');
      const parsed = saved ? JSON.parse(saved) : null;
      if (Array.isArray(parsed)) return parsed;
    } catch (_) { }
    return [
      { id: 1, cedula_rif: 'V-00000000', nombre: 'CONSUMIDOR FINAL', telefono: '', direccion: 'LOCAL', limite_credito: 0, credito_disponible: 0, porcentaje_descuento: 0, estado: 'Activo', saldo_pendiente: 0 }
    ];
  });

  const [companyConfig, setCompanyConfig] = useState<CompanyConfig>(() => {
    try {
      const saved = localStorage.getItem('pos_biz_info');
      return saved ? JSON.parse(saved) : mockConfig;
    } catch (_) {
      return mockConfig;
    }
  });

  const [tasaHistory, setTasaHistory] = useState<TasaHistoryItem[]>(() => {
    try {
      const saved = localStorage.getItem('pos_tasa_history');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [movements, setMovements] = useState<InventoryMovement[]>(() => {
    try {
      const saved = localStorage.getItem('pos_movements');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [priceHistory, setPriceHistory] = useState<PriceAdjustmentHistory[]>(() => {
    try {
      const saved = localStorage.getItem('pos_price_history');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [sales, setSales] = useState<Sale[]>(() => {
    try {
      const saved = localStorage.getItem('pos_sales_log');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  // Invoice reference state: fetched from server after each sale so the operator
  // sees the real last FAC- number and the estimated next correlative.
  // Actual assignment is always done server-side via seq_factura (atomic, collision-free).
  const [lastInvoiceInfo, setLastInvoiceInfo] = useState<{ last: string | null; next: string }>({ last: null, next: '---' });

  const [abonos, setAbonos] = useState<Abono[]>(() => {
    try {
      const saved = localStorage.getItem('pos_abonos');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [proveedores, setProveedores] = useState<Proveedor[]>(() => {
    try {
      const saved = localStorage.getItem('pos_proveedores');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  // Theme Engine (Modo Claro/Oscuro y Paletas de Colores)
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    return (localStorage.getItem('pos_theme_mode') as ThemeMode) || 'light';
  });
  const [themePalette, setThemePalette] = useState<ThemePalette>(() => {
    return (localStorage.getItem('pos_theme_palette') as ThemePalette) || 'winter';
  });
  const [showThemeModal, setShowThemeModal] = useState<boolean>(false);

  // Sincronización en tiempo real del tema visual en el DOM y LocalStorage
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme-mode', themeMode);
    root.setAttribute('data-theme-palette', themePalette);
    if (themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('pos_theme_mode', themeMode);
    localStorage.setItem('pos_theme_palette', themePalette);
  }, [themeMode, themePalette]);

  // Station Font Scale (Personalización de tamaño de texto por Estación / Máquina)
  const [stationFontScale, setStationFontScale] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('pos_station_font_scale');
      const parsed = saved ? parseInt(saved, 10) : 100;
      return !isNaN(parsed) && parsed >= 75 && parsed <= 140 ? parsed : 100;
    } catch {
      return 100;
    }
  });

  useEffect(() => {
    const ratio = stationFontScale / 100;
    document.documentElement.setAttribute('data-font-scale', stationFontScale.toString());
    document.documentElement.style.setProperty('--station-font-scale-ratio', ratio.toString());
    document.documentElement.style.fontSize = '';
    localStorage.setItem('pos_station_font_scale', stationFontScale.toString());
  }, [stationFontScale]);

  const handleDecreaseFontSize = () => {
    setStationFontScale(prev => Math.max(75, prev - 5));
  };

  const handleIncreaseFontSize = () => {
    setStationFontScale(prev => Math.min(135, prev + 5));
  };

  const handleResetFontSize = () => {
    setStationFontScale(100);
  };

  const handleResetThemeDefault = () => {
    setThemeMode('light');
    setThemePalette('winter');
  };

  const [compras, setCompras] = useState<Compra[]>(() => {
    try {
      const saved = localStorage.getItem('pos_compras');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [pagosProveedores, setPagosProveedores] = useState<PagoProveedor[]>(() => {
    try {
      const saved = localStorage.getItem('pos_pagos_proveedores');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [cotizacionesProveedores, setCotizacionesProveedores] = useState<CotizacionProveedor[]>(() => {
    try {
      const saved = localStorage.getItem('pos_cotizaciones_proveedores');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [cierres, setCierres] = useState<CierreCaja[]>(() => {
    try {
      const saved = localStorage.getItem('pos_cierres_log');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });

  const [cajaAbierta, setCajaAbierta] = useState<boolean>(() => {
    const savedUser = localStorage.getItem('pos_current_user');
    if (savedUser) {
      try {
        const u = JSON.parse(savedUser);
        if (u && u.id) {
          return localStorage.getItem(`pos_caja_abierta_u_${u.id}`) === 'true';
        }
      } catch (_) { }
    }
    return false;
  });
  const [montoAperturaUsd, setMontoAperturaUsd] = useState<number>(() => {
    const savedUser = localStorage.getItem('pos_current_user');
    if (savedUser) {
      try {
        const u = JSON.parse(savedUser);
        if (u && u.id) {
          return parseFloat(localStorage.getItem(`pos_apertura_usd_u_${u.id}`) || '0');
        }
      } catch (_) { }
    }
    return 0;
  });


  const [montoAperturaVes, setMontoAperturaVes] = useState<number>(() => {
    const savedUser = localStorage.getItem('pos_current_user');
    if (savedUser) {
      try {
        const u = JSON.parse(savedUser);
        if (u && u.id) {
          return parseFloat(localStorage.getItem(`pos_apertura_ves_u_${u.id}`) || '0');
        }
      } catch (_) { }
    }
    return 0;
  });

  // Current session totals for Cash (USD/VES)
  const [cajaVentasUsd, setCajaVentasUsd] = useState<number>(0);
  const [cajaVentasVes, setCajaVentasVes] = useState<number>(0);
  const [cajaMovimientosUsd, setCajaMovimientosUsd] = useState<number>(0);
  const [cajaMovimientosVes, setCajaMovimientosVes] = useState<number>(0);

  // Shift logs states for detailed closing reports
  const [shiftSales, setShiftSales] = useState<Sale[]>([]);
  const [shiftAbonosUsd, setShiftAbonosUsd] = useState<number>(0);
  const [shiftEntradasUsd, setShiftEntradasUsd] = useState<number>(0);
  const [shiftEntradasVes, setShiftEntradasVes] = useState<number>(0);
  const [shiftSalidasUsd, setShiftSalidasUsd] = useState<number>(0);
  const [shiftSalidasVes, setShiftSalidasVes] = useState<number>(0);
  const [shiftDevolucionesUsd, setShiftDevolucionesUsd] = useState<number>(0);
  const [shiftDevolucionesVes, setShiftDevolucionesVes] = useState<number>(0);

  const [bcvRateUSD, setBcvRateUSD] = useState<number>(0);
  const [lanIP, setLanIP] = useState<string>(() => {
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isLocal) return window.location.hostname;
    const savedIp = (localStorage.getItem('pos_lan_ip') || '').trim();
    const savedMode = localStorage.getItem('pos_db_mode') || 'local';
    if (savedMode === 'remote' && savedIp) return savedIp;
    return '127.0.0.1';
  });
  const [dbMode, setDbMode] = useState<string>(() => {
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    return localStorage.getItem('pos_db_mode') || (isLocal ? 'local' : 'remote');
  });
  const [lanConfigHydrated, setLanConfigHydrated] = useState<boolean>(() => {
    return !(window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  });
  const [isBackendSecondaryTerminal, setIsBackendSecondaryTerminal] = useState<boolean>(false);
  const [reprintSale, setReprintSale] = useState<Sale | null>(null);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string>('');

  // Active Pestaña Tab F1-F10 + Inversiones + Proveedores + Documentos Legales
  const [activeTab, setActiveTab] = useState<'caja' | 'inventario' | 'ventas' | 'clientes' | 'proveedores' | 'tasa' | 'config' | 'inversiones' | 'documentos'>('caja');
  const [users, setUsers] = useState<User[]>(mockUsers);
  // Inversiones module: Master Pass modal guard + persistent sub-tab
  const [showMasterPassModal, setShowMasterPassModal] = useState(false);
  const [inversionesUnlocked, setInversionesUnlocked] = useState(false);
  const [inversionesSubTab, setInversionesSubTab] = useState<'matriz' | 'historial' | 'utilidades' | 'accionistas'>('matriz');

  // Persistent Paused Product Draft across all tabs (F1-F10)
  const [pausedProductDraft, setPausedProductDraft] = useState<any>(() => {
    try {
      const saved = localStorage.getItem('pos_paused_product_draft');
      return saved ? JSON.parse(saved) : null;
    } catch (_) {
      return null;
    }
  });

  useEffect(() => {
    const handleDraftUpdate = () => {
      try {
        const saved = localStorage.getItem('pos_paused_product_draft');
        setPausedProductDraft(saved ? JSON.parse(saved) : null);
      } catch (_) {
        setPausedProductDraft(null);
      }
    };
    window.addEventListener('pos_paused_draft_changed', handleDraftUpdate);
    window.addEventListener('storage', handleDraftUpdate);
    return () => {
      window.removeEventListener('pos_paused_draft_changed', handleDraftUpdate);
      window.removeEventListener('storage', handleDraftUpdate);
    };
  }, []);

  const handleGlobalResumePausedDraft = () => {
    setActiveTab('inventario');
    setTimeout(() => {
      window.dispatchEvent(new Event('pos_resume_product_draft'));
    }, 120);
  };

  // Mobile mode detection (screen size < 768px or query parameter ?mode=mobile)
  const [isMobileMode, setIsMobileMode] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'mobile') return true;
    if (params.get('mode') === 'desktop') return false;
    return window.innerWidth < 768;
  });
  const [showManualAccesoModal, setShowManualAccesoModal] = useState(false);

  // Debounced Sync to localStorage (avoids blocking the UI thread on large catalogs)
  useEffect(() => {
    const timer = setTimeout(() => {
      safeSetLocalStorage('pos_products', JSON.stringify(products));
    }, 600);
    return () => clearTimeout(timer);
  }, [products]);

  useEffect(() => {
    const timer = setTimeout(() => {
      safeSetLocalStorage('pos_clients', JSON.stringify(clients));
    }, 600);
    return () => clearTimeout(timer);
  }, [clients]);

  useEffect(() => {
    safeSetLocalStorage('pos_proveedores', JSON.stringify(proveedores));
  }, [proveedores]);

  useEffect(() => {
    safeSetLocalStorage('pos_compras', JSON.stringify(compras));
  }, [compras]);

  useEffect(() => {
    safeSetLocalStorage('pos_pagos_proveedores', JSON.stringify(pagosProveedores));
  }, [pagosProveedores]);

  useEffect(() => {
    safeSetLocalStorage('pos_cotizaciones_proveedores', JSON.stringify(cotizacionesProveedores));
  }, [cotizacionesProveedores]);

  useEffect(() => {
    safeSetLocalStorage('pos_biz_info', JSON.stringify(companyConfig));
  }, [companyConfig]);

  useEffect(() => {
    safeSetLocalStorage('pos_tasa_history', JSON.stringify(tasaHistory));
    const current = tasaHistory[tasaHistory.length - 1];
    if (current && current.tasa_cobro > 0) {
      safeSetLocalStorage('pos_tasa_activa', current.tasa_cobro.toString());
    }
  }, [tasaHistory]);

  useEffect(() => {
    const recentMovements = Array.isArray(movements) ? movements.slice(-50) : [];
    safeSetLocalStorage('pos_movements', JSON.stringify(recentMovements));
  }, [movements]);

  useEffect(() => {
    const recentHistory = Array.isArray(priceHistory) ? priceHistory.slice(-50) : [];
    safeSetLocalStorage('pos_price_history', JSON.stringify(recentHistory));
  }, [priceHistory]);

  useEffect(() => {
    // Only cache recent sales locally to prevent exceeding the browser's 5MB storage quota
    const recentSales = Array.isArray(sales) ? sales.slice(-50) : [];
    safeSetLocalStorage('pos_sales_log', JSON.stringify(recentSales));
  }, [sales]);

  useEffect(() => {
    safeSetLocalStorage('pos_abonos', JSON.stringify(abonos));
  }, [abonos]);

  useEffect(() => {
    const recentCierres = Array.isArray(cierres) ? cierres.slice(-30) : [];
    safeSetLocalStorage('pos_cierres_log', JSON.stringify(recentCierres));
  }, [cierres]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_sales', JSON.stringify(shiftSales));
  }, [shiftSales]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_abonos', shiftAbonosUsd.toString());
  }, [shiftAbonosUsd]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_entradas', shiftEntradasUsd.toString());
  }, [shiftEntradasUsd]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_entradas_ves', shiftEntradasVes.toString());
  }, [shiftEntradasVes]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_salidas', shiftSalidasUsd.toString());
  }, [shiftSalidasUsd]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_salidas_ves', shiftSalidasVes.toString());
  }, [shiftSalidasVes]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_devoluciones', shiftDevolucionesUsd.toString());
  }, [shiftDevolucionesUsd]);

  useEffect(() => {
    safeSetLocalStorage('pos_shift_devoluciones_ves', shiftDevolucionesVes.toString());
  }, [shiftDevolucionesVes]);

  const syncAutoTasaFromCompanyConfig = (cfg: CompanyConfig | null | undefined) => {
    if (!cfg || !cfg.auto_tasa_mode) return;
    const nextMode = (cfg.auto_tasa_mode === 'usd' || cfg.auto_tasa_mode === 'eur' || cfg.auto_tasa_mode === 'binance') ? cfg.auto_tasa_mode : 'off';
    const nextInterval = cfg.auto_tasa_interval || '10';
    const nextFixed = cfg.auto_tasa_fixed_time || '17:00';
    const prevMode = localStorage.getItem('pos_auto_tasa_mode') || 'off';
    const prevInterval = localStorage.getItem('pos_auto_tasa_interval') || '10';
    const prevFixed = localStorage.getItem('pos_auto_tasa_fixed_time') || '17:00';
    localStorage.setItem('pos_auto_tasa_mode', nextMode);
    localStorage.setItem('pos_auto_tasa_interval', nextInterval);
    localStorage.setItem('pos_auto_tasa_fixed_time', nextFixed);
    if (prevMode !== nextMode || prevInterval !== nextInterval || prevFixed !== nextFixed) {
      window.dispatchEvent(new Event('pos_auto_tasa_config_changed'));
    }
  };

  // Restauración automática de configuración LAN desde archivo en disco local (inmune a apagones / limpieza de navegador)
  useEffect(() => {
    const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isLocalHost) {
      setLanConfigHydrated(true);
      return;
    }

    let cancelled = false;
    const localCfgUrl = window.location.port === '5173'
      ? '/api/local-terminal-config'
      : `http://${window.location.hostname}:${window.location.port || '5000'}/api/local-terminal-config`;

    const isValidRemoteIp = (ipVal: string | null | undefined) => {
      const cleaned = (ipVal || '').trim();
      const lower = cleaned.toLowerCase();
      return Boolean(cleaned && lower !== '127.0.0.1' && lower !== 'localhost' && lower !== '0.0.0.0');
    };

    const hydrateLocalLanConfig = async () => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 3000);
        const res = await fetch(localCfgUrl, { signal: ctrl.signal });
        clearTimeout(t);
        if (res.ok) {
          const diskCfg = await res.json();
          if (cancelled) return;

          if (diskCfg?.isSecondaryTerminal) {
            setIsBackendSecondaryTerminal(true);
          }

          if (diskCfg?.configured) {
            if (diskCfg.dbMode === 'remote' && isValidRemoteIp(diskCfg.serverIp)) {
              const targetIp = String(diskCfg.serverIp).trim();
              const targetPort = String(diskCfg.serverPort || '5000').trim() || '5000';
              const targetTerm = String(diskCfg.terminalName || '').trim().toUpperCase();

              const currentMode = localStorage.getItem('pos_db_mode');
              const currentIp = (localStorage.getItem('pos_lan_ip') || '').trim();
              const currentPort = (localStorage.getItem('pos_lan_port') || '5000').trim();
              const currentTerm = (localStorage.getItem('pos_terminal_name') || '').trim();

              if (
                currentMode !== 'remote' ||
                !isValidRemoteIp(currentIp) ||
                currentIp !== targetIp ||
                currentPort !== targetPort ||
                (targetTerm && currentTerm !== targetTerm)
              ) {
                localStorage.setItem('pos_db_mode', 'remote');
                localStorage.setItem('pos_lan_ip', targetIp);
                localStorage.setItem('pos_lan_port', targetPort);
                if (targetTerm) {
                  localStorage.setItem('pos_terminal_name', targetTerm);
                  setTerminalName(targetTerm);
                }
                setDbMode('remote');
                setLanIP(targetIp);
                window.dispatchEvent(new Event('pos_terminal_changed'));
                console.log(`[Red LAN] ✅ Configuración remota restaurada desde disco local (${targetTerm || currentTerm} -> ${targetIp}:${targetPort}).`);
              }
            } else if (diskCfg.dbMode === 'local') {
              const targetPort = String(diskCfg.serverPort || '5000').trim() || '5000';
              const targetTerm = String(diskCfg.terminalName || '').trim().toUpperCase();
              if (!localStorage.getItem('pos_db_mode')) {
                localStorage.setItem('pos_db_mode', 'local');
                setDbMode('local');
              }
              if (!localStorage.getItem('pos_lan_port')) {
                localStorage.setItem('pos_lan_port', targetPort);
              }
              if (targetTerm && !localStorage.getItem('pos_terminal_name')) {
                localStorage.setItem('pos_terminal_name', targetTerm);
                setTerminalName(targetTerm);
              }
            }
          } else {
            // Migración automática: si esta PC ya tenía una IP remota válida en localStorage pero aún no en disco, respaldarla
            const lsMode = localStorage.getItem('pos_db_mode');
            const lsIp = (localStorage.getItem('pos_lan_ip') || '').trim();
            const lsPort = (localStorage.getItem('pos_lan_port') || '5000').trim() || '5000';
            const lsTerm = (localStorage.getItem('pos_terminal_name') || 'CAJA_02').trim().toUpperCase();
            if (lsMode === 'remote' && isValidRemoteIp(lsIp)) {
              fetch(localCfgUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  dbMode: 'remote',
                  serverIp: lsIp,
                  serverPort: lsPort,
                  terminalName: lsTerm
                })
              }).catch(() => {});
            }
          }
        }
      } catch (_) {
        // Si el backend local aún no responde, continuar con localStorage
      } finally {
        if (!cancelled) {
          setLanConfigHydrated(true);
        }
      }
    };

    hydrateLocalLanConfig();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!lanConfigHydrated) return;

    const updateNetworkSettings = async () => {
      const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      let mode = localStorage.getItem('pos_db_mode');
      if (!mode) {
        mode = isLocalHost ? 'local' : 'remote';
        localStorage.setItem('pos_db_mode', mode);
      }

      if (mode === 'remote') {
        const savedRemoteIp = (localStorage.getItem('pos_lan_ip') || '').trim();
        setLanIP(savedRemoteIp || (!isLocalHost ? window.location.hostname : ''));
        setDbMode('remote');
        return;
      }

      // Modo Local: consultar IP de red de esta PC SOLO para mostrar en pantalla, sin sobrescribir pos_lan_ip en localStorage
      let displayIp = '127.0.0.1';
      try {
        const res = await fetch(`${getApiBaseUrl()}/status`);
        if (res.ok) {
          const data = await res.json();
          if (data.localIp) {
            displayIp = data.localIp;
          }
        }
      } catch (_) { }

      setLanIP(displayIp);
      setDbMode('local');
    };

    updateNetworkSettings();
    const timer = setInterval(updateNetworkSettings, 10000);
    return () => clearInterval(timer);
  }, [lanConfigHydrated, dbMode]);

  const getApiUrl = useCallback((path: string) => {
    const cleanPath = path.startsWith('/api/') ? path.substring(4) : path;
    return `${getApiBaseUrl()}${cleanPath}`;
  }, []);

  const postApiData = async (path: string, body: any) => {
    try {
      const res = await fetch(getApiUrl(path), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (err) {
      console.error(`Error al enviar datos al servidor API central (${path}):`, err);
    }
    return null;
  };

  const [licenseStatus, setLicenseStatus] = useState<{
    status: string;
    isValid: boolean;
    hwid: string;
    payload?: any;
    daysRemaining?: number | null;
    message?: string;
  } | null>(null);

  const fetchLicenseStatus = async () => {
    if (!lanConfigHydrated) return;
    const query = `/license/status?terminal=${encodeURIComponent(terminalName)}`;
    const primaryUrl = getApiUrl(query);
    const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    const currentDbMode = localStorage.getItem('pos_db_mode') || (isLocalHost ? 'local' : 'remote');

    // En modo remoto (caja secundaria), consultar EXCLUSIVAMENTE al servidor central configurado.
    // NUNCA degradar automáticamente pos_db_mode a 'local' si la caja principal está apagada o reiniciando.
    const candidateUrls = [primaryUrl];
    if (isLocalHost && currentDbMode !== 'remote') {
      const sameOriginUrl = `/api${query}`;
      const localUrl = `http://127.0.0.1:5000/api${query}`;
      if (!candidateUrls.includes(sameOriginUrl)) candidateUrls.push(sameOriginUrl);
      if (!candidateUrls.includes(localUrl)) candidateUrls.push(localUrl);
    }

    for (let i = 0; i < candidateUrls.length; i++) {
      const url = candidateUrls[i];
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 3500);
        const res = await fetch(url, {
          headers: { 'X-Terminal-ID': terminalName },
          signal: ctrl.signal
        });
        clearTimeout(t);
        if (res.ok) {
          const data = await res.json();
          setLicenseStatus(data);
          return;
        }
      } catch (_) {
        // Probar siguiente candidato si aplica
      }
    }
    console.warn('⚠️ No se pudo consultar el estado de la licencia al servidor.');
  };

  useEffect(() => {
    if (!lanConfigHydrated) return;
    fetchLicenseStatus();
    const interval = setInterval(fetchLicenseStatus, 60000);
    return () => clearInterval(interval);
  }, [lanConfigHydrated, terminalName, lanIP, dbMode]);

  // High-performance bootstrap: Load business config, users, roles, license and BCV in 1 single fast roundtrip
  useEffect(() => {
    if (!lanConfigHydrated) return;
    let cancelled = false;
    let retryTimer: any = null;

    const loadBootstrapData = async () => {
      try {
        const bootRes = await fetch(getApiUrl(`/bootstrap?terminal=${encodeURIComponent(terminalName)}`), {
          headers: { 'X-Terminal-ID': terminalName }
        });
        if (bootRes.ok) {
          const bootData = await bootRes.json();
          if (cancelled) return;
          if (bootData && bootData.success) {
            if (bootData.companyConfig) {
              setCompanyConfig(bootData.companyConfig);
              localStorage.setItem('pos_biz_info', JSON.stringify(bootData.companyConfig));
              syncAutoTasaFromCompanyConfig(bootData.companyConfig);
            }
            if (Array.isArray(bootData.users) && bootData.users.length > 0) {
              setUsers(bootData.users);
            }
            if (bootData.bcv && bootData.bcv.usd) {
              const parsed = parseFloat(bootData.bcv.usd.toString().replace(',', '.'));
              if (!isNaN(parsed) && parsed > 0) {
                setBcvRateUSD(parsed);
                localStorage.setItem('pos_bcv_usd', parsed.toString());
              }
            }
            if (bootData.license) {
              setLicenseStatus(bootData.license);
            }
            if (bootData.isSecondaryTerminal) {
              setIsBackendSecondaryTerminal(true);
            }
            // Solo actualizar display IP en modo local; NUNCA sobrescribir pos_lan_ip del servidor remoto en localStorage
            if (bootData.localIp && localStorage.getItem('pos_db_mode') !== 'remote') {
              setLanIP(bootData.localIp);
            }
            return;
          }
        }
      } catch (_) { }

      // Fallback a endpoints individuales en caso de servidores antiguos
      let fallbackOk = false;
      try {
        const [configRes, usersRes, bcvRes] = await Promise.all([
          fetch(getApiUrl('/config')).catch(() => null),
          fetch(getApiUrl('/users')).catch(() => null),
          fetch(getApiUrl('/bcv')).catch(() => null)
        ]);
        if (cancelled) return;

        if (configRes && configRes.ok) {
          const configData = await configRes.json();
          setCompanyConfig(configData);
          localStorage.setItem('pos_biz_info', JSON.stringify(configData));
          syncAutoTasaFromCompanyConfig(configData);
          fallbackOk = true;
        }
        if (usersRes && usersRes.ok) {
          const usersData = await usersRes.json();
          setUsers(usersData);
          fallbackOk = true;
        }
        if (bcvRes && bcvRes.ok) {
          const bcvData = await bcvRes.json();
          if (bcvData && bcvData.usd) {
            const parsed = parseFloat(bcvData.usd.toString().replace(',', '.'));
            if (!isNaN(parsed) && parsed > 0) {
              setBcvRateUSD(parsed);
              localStorage.setItem('pos_bcv_usd', parsed.toString());
            }
          }
        }
      } catch (err) {
        console.warn('⚠️ No se pudo completar la carga inicial de datos.');
      }

      // Si el servidor central aún estaba arrancando (ej: caja secundaria encendida primero), reintentar automáticamente
      if (!fallbackOk && !cancelled && !currentUserRef.current) {
        retryTimer = setTimeout(() => {
          if (!cancelled && !currentUserRef.current) {
            loadBootstrapData();
          }
        }, 8000);
      }
    };
    loadBootstrapData();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [lanConfigHydrated, lanIP, dbMode, terminalName]);

  // Update browser favicon dynamically when company logo_url changes
  useEffect(() => {
    if (companyConfig?.logo_url) {
      let faviconLink = document.querySelector("link[rel*='icon']") as HTMLLinkElement;
      if (!faviconLink) {
        faviconLink = document.createElement('link');
        faviconLink.rel = 'shortcut icon';
        document.head.appendChild(faviconLink);
      }
      faviconLink.href = companyConfig.logo_url;
    }
  }, [companyConfig?.logo_url]);

  // Fetch last invoice number from server for operator reference display
  const fetchLastInvoice = async () => {
    try {
      const res = await fetch(getApiUrl('/sales/last-invoice'));
      if (res.ok) {
        const data = await res.json();
        setLastInvoiceInfo({ last: data.last, next: data.next });
      }
    } catch (_) {
      // Silent fail — not critical
    }
  };

  // Load on login
  useEffect(() => {
    if (currentUser) fetchLastInvoice();
  }, [currentUser, lanIP, dbMode]);

  // Refresh clients automatically when entering the clients tab
  useEffect(() => {
    if (activeTab === 'clientes') {
      const fetchClients = async () => {
        try {
          const res = await fetch(getApiUrl('/clientes'));
          if (res.ok) {
            const data = await res.json();
            setClients(data);
          }
        } catch (err) {
          console.error('Error al actualizar clientes al entrar al módulo:', err);
        }
      };
      fetchClients();
    }
  }, [activeTab, lanIP, dbMode]);

  const cleanProductObject = (p: any): Product => ({
    ...p,
    stock_actual: parseFloat(p.stock_actual) || 0,
    stock_minimo: parseFloat(p.stock_minimo) || 0,
    precio_costo_usd: parseFloat(p.precio_costo_usd) || 0,
    precio_detalle_usd: parseFloat(p.precio_detalle_usd) || 0,
    precio_mayor_usd: parseFloat(p.precio_mayor_usd) || 0,
    precio_bulto_usd: parseFloat(p.precio_bulto_usd) || 0,
    cantidad_mayorista: p.cantidad_mayorista !== undefined && p.cantidad_mayorista !== null ? Math.max(0, parseInt(p.cantidad_mayorista) || 0) : 0,
    cant_bulto: parseInt(p.cant_bulto) || 0,
    etiqueta_mayor: typeof p.etiqueta_mayor === 'string' ? p.etiqueta_mayor : '',
    imagen_mayor_url: typeof p.imagen_mayor_url === 'string' ? p.imagen_mayor_url : '',
    etiqueta_bulto: typeof p.etiqueta_bulto === 'string' ? p.etiqueta_bulto : '',
    imagen_bulto_url: typeof p.imagen_bulto_url === 'string' ? p.imagen_bulto_url : '',
    preguntar_presentacion: !!p.preguntar_presentacion,
    ganancia_detalle: parseFloat(p.ganancia_detalle) || 0,
    ganancia_mayor: parseFloat(p.ganancia_mayor) || 0,
    ganancia_bulto: parseFloat(p.ganancia_bulto) || 0,
    fijar_margen: !!p.fijar_margen,
    es_combo: !!p.es_combo,
    receta_items: Array.isArray(p.receta_items) ? p.receta_items : (p.receta_items || []),
    receta_resumen: typeof p.receta_resumen === 'string' ? p.receta_resumen : ''
  });

  // Escucha global para refrescar productos (p. ej. tras guardar combo o ajustar stock)
  useEffect(() => {
    const handleRefreshProducts = () => {
      fetch(getApiUrl('/productos'))
        .then(r => r.ok ? r.json() : null)
        .then(freshProds => {
          if (Array.isArray(freshProds)) {
            setProducts(freshProds.map(cleanProductObject));
          }
        })
        .catch(err => console.error('Error refreshing products:', err));
    };

    window.addEventListener('pos_refresh_products', handleRefreshProducts);
    return () => window.removeEventListener('pos_refresh_products', handleRefreshProducts);
  }, []);

  // Refresh products, movements, and price history automatically when entering the inventario or caja tab
  useEffect(() => {
    if (activeTab === 'inventario' || activeTab === 'caja') {
      const fetchInventarioData = async () => {
        try {
          const productsRes = await fetch(getApiUrl('/productos'));
          if (productsRes.ok) {
            const productsData = await productsRes.json();
            setProducts(productsData.map(cleanProductObject));
          }
        } catch (err) {
          console.error('Error al actualizar productos al entrar a la pestaña:', err);
        }

        try {
          const movementsRes = await fetch(getApiUrl('/movements'));
          if (movementsRes.ok) {
            const movementsData = await movementsRes.json();
            setMovements(movementsData);
          }
        } catch (err) {
          console.error('Error al actualizar movimientos al entrar al inventario:', err);
        }

        try {
          const priceRes = await fetch(getApiUrl('/price-history'));
          if (priceRes.ok) {
            const priceData = await priceRes.json();
            const normalized = priceData.map((h: any) => ({
              id: h.id,
              date: h.date,
              productCode: h.productCode,
              productDescription: h.productDescription || '',
              type: h.type || h.priceType || 'Costo',
              precio_anterior: parseFloat(h.precio_anterior ?? h.oldPrice ?? 0),
              precio_nuevo: parseFloat(h.precio_nuevo ?? h.newPrice ?? 0),
              motivo: h.motivo || '',
              usuario: h.usuario || 'SISTEMA'
            }));
            setPriceHistory(normalized);
          }
        } catch (err) {
          console.error('Error al actualizar historial de precios al entrar al inventario:', err);
        }
      };
      fetchInventarioData();
    }
  }, [activeTab, lanIP, dbMode]);

  // Refresh sales (facturas/transacciones) and cierres de caja automatically when entering the ventas tab
  useEffect(() => {
    if (activeTab === 'ventas') {
      const fetchVentasData = async () => {
        try {
          const salesRes = await fetch(getApiUrl('/sales'));
          if (salesRes.ok) {
            const salesData = await salesRes.json();
            setSales(salesData);
            const recent = Array.isArray(salesData) ? salesData.slice(-50) : [];
            safeSetLocalStorage('pos_sales_log', JSON.stringify(recent));
          }
        } catch (err) {
          console.error('Error al actualizar ventas al entrar al módulo:', err);
        }

        try {
          const cierresRes = await fetch(getApiUrl('/cajas/cierres'));
          if (cierresRes.ok) {
            const cierresData = await cierresRes.json();
            setCierres(cierresData);
            const recent = Array.isArray(cierresData) ? cierresData.slice(-30) : [];
            safeSetLocalStorage('pos_cierres_log', JSON.stringify(recent));
          }
        } catch (err) {
          console.error('Error al actualizar cierres de caja al entrar al módulo:', err);
        }
      };
      fetchVentasData();
    }
  }, [activeTab, lanIP, dbMode]);

  // Refresh rate history (tasas) automatically from database when entering tasa tab or on login
  useEffect(() => {
    if (activeTab === 'tasa' || currentUser) {
      const fetchTasasData = async () => {
        try {
          const res = await fetch(getApiUrl('/tasas'));
          if (res.ok) {
            const data = await res.json();
            setTasaHistory(data);
            localStorage.setItem('pos_tasa_history', JSON.stringify(data));
          }
        } catch (err) {
          console.error('Error al actualizar historial de tasas desde BD:', err);
        }
      };
      fetchTasasData();
    }
  }, [activeTab, currentUser, lanIP, dbMode]);

  // Load initial company config and users on mount (so Login screen updates immediately)
  useEffect(() => {
    const fetchInitialConfigAndUsers = async () => {
      try {
        const configRes = await fetch(getApiUrl('/config'));
        if (configRes.ok) {
          const configData = await configRes.json();
          setCompanyConfig(configData);
          localStorage.setItem('pos_biz_info', JSON.stringify(configData));
        }
        const usersRes = await fetch(getApiUrl('/users'));
        if (usersRes.ok) {
          const usersData = await usersRes.json();
          setUsers(usersData);
        }
      } catch (_) { }
    };
    fetchInitialConfigAndUsers();
  }, [lanIP, dbMode]);

  // Multi-terminal unified sync polling (every 1 second)
  // Syncs: new sales (by ID), tasa changes, cierres updates, company config updates, and session closure detection
  const sessionStartRef = useRef<number>(Date.now());
  const salesRef = useRef(sales);
  salesRef.current = sales;
  const cierresRef = useRef(cierres);
  cierresRef.current = cierres;
  const clientsRef = useRef(clients);
  clientsRef.current = clients;
  const productsRef = useRef(products);
  productsRef.current = products;
  const tasaHistoryRef = useRef(tasaHistory);
  tasaHistoryRef.current = tasaHistory;
  const companyConfigRef = useRef(companyConfig);
  companyConfigRef.current = companyConfig;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  useEffect(() => {
    if (currentUser) {
      sessionStartRef.current = Date.now();
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser) return;
    const myTerminal = localStorage.getItem('pos_terminal_name') || 'CAJA_01';

    const pollSync = async () => {
      try {
        const user = currentUserRef.current;
        if (!user) return;

        const safeSales = Array.isArray(salesRef.current) ? salesRef.current : [];
        const safeCierres = Array.isArray(cierresRef.current) ? cierresRef.current : [];
        const safeClients = Array.isArray(clientsRef.current) ? clientsRef.current : [];
        const safeProducts = Array.isArray(productsRef.current) ? productsRef.current : [];
        const safeTasas = Array.isArray(tasaHistoryRef.current) ? tasaHistoryRef.current : [];

        // Calculate max known IDs from current state
        const maxSaleId = safeSales.reduce((max, s) => Math.max(max, s?.id || 0), 0);

        // Calculate latest active rate details
        const currentTasaObj = safeTasas[safeTasas.length - 1];
        const lastTasaCobro = currentTasaObj ? (currentTasaObj.tasa_cobro || 0) : 0;
        const lastTasaVuelto = currentTasaObj ? (currentTasaObj.tasa_vuelto || 0) : 0;
        const tasasCount = safeTasas.length;

        // Calculate cierres parameters
        const cierresCount = safeCierres.length;
        const maxCierreId = safeCierres.reduce((max, c) => Math.max(max, c?.id || 0), 0);
        const cierresSig = safeCierres.reduce((acc, c) => acc + (c?.realUsd || 0) + (c?.realVes || 0), 0);

        // Calculate clients parameters
        const clientsCount = safeClients.length;
        const clientsSig = safeClients.reduce((acc, c) => acc + (c?.id || 0) + (c?.limite_credito || 0) + (c?.saldo_pendiente || 0), 0);

        // Calculate products parameters
        const productsCount = safeProducts.length;
        const productsSig = safeProducts.reduce((acc, p) => acc + (p?.id || 0) + (p?.stock_actual || 0) + (p?.precio_detalle_usd || 0), 0);

        // Calculate abonos parameters
        const safeAbonos = Array.isArray(abonos) ? abonos : [];
        const abonosCount = safeAbonos.length;
        const abonosSig = safeAbonos.reduce((acc, a) => acc + (a?.id || 0) + (a?.monto || 0) + (a?.monto_ves || 0), 0);

        const params = new URLSearchParams({
          since_id: String(maxSaleId),
          last_tasa_cobro: String(lastTasaCobro),
          last_tasa_vuelto: String(lastTasaVuelto),
          tasas_count: String(tasasCount),
          cierres_count: String(cierresCount),
          last_cierre_id: String(maxCierreId),
          cierres_signature: String(cierresSig),
          clients_count: String(clientsCount),
          clients_sig: String(clientsSig),
          products_count: String(productsCount),
          products_sig: String(productsSig),
          abonos_count: String(abonosCount),
          abonos_sig: String(abonosSig),
          config_name: companyConfigRef.current?.nombre_comercio || '',
          config_rif: companyConfigRef.current?.rif || '',
          config_sig: `${companyConfigRef.current?.nombre_comercio || ''}_${companyConfigRef.current?.rif || ''}_${companyConfigRef.current?.tamano_foto_buscador_pos || 'mediana'}_${companyConfigRef.current?.mostrar_fotos_en_buscador_pos !== false}_${companyConfigRef.current?.limite_productos_buscador_pos || 5}_${companyConfigRef.current?.auto_tasa_mode || 'off'}_${companyConfigRef.current?.auto_tasa_interval || '10'}_${companyConfigRef.current?.auto_tasa_fixed_time || '17:00'}`,
          terminal: myTerminal,
          usuario: user ? (user.nombre || user.usuario) : '',
          usuario_id: user ? String(user.id) : '',
          session_since: String(sessionStartRef.current)
        });

        const res = await fetch(getApiUrl(`/sync/poll?${params.toString()}`));
        if (!res.ok) return;
        const data = await res.json();

        // 0. Actualizar estado de salud de PostgreSQL y cola WAL del servidor
        if (data.dbHealth) {
          const nextDbConn = Boolean(data.dbHealth.dbConnected);
          const nextPending = Number(data.dbHealth.pendingTxCount || 0);
          const recoveredFromDrop = nextDbConn && !prevDbConnectedRef.current;
          const drainedPending = nextDbConn && prevBackendPendingRef.current > 0 && nextPending < prevBackendPendingRef.current;
          prevDbConnectedRef.current = nextDbConn;
          prevBackendPendingRef.current = nextPending;
          setBackendDbConnected(nextDbConn);
          setBackendPendingTxCount(nextPending);

          // Refresco automático en vivo (sin F5) cuando el watchdog del servidor recupera la BD o vacía el WAL
          if (recoveredFromDrop || drainedPending) {
            console.log('[Sync] Recuperación de PostgreSQL / drenado WAL detectado: refrescando ventas, inventario y correlativo en vivo.');
            refreshLiveDataAfterRecoveryRef.current();
          }
        }

        // 1. Company config updated from central server
        if (data.config) {
          console.log('[Sync] Configuración de empresa actualizada desde el servidor central.');
          setCompanyConfig(data.config);
          safeSetLocalStorage('pos_biz_info', JSON.stringify(data.config));
          syncAutoTasaFromCompanyConfig(data.config);
        }

        // 2. New sales from other terminals
        if (data.sales && data.sales.length > 0) {
          console.log(`[Sync] ${data.sales.length} venta(s) nueva(s) de otras terminales.`);
          setSales(prev => {
            const existingIds = new Set(prev.map(s => s.id));
            const existingFacs = new Set(prev.map(s => s.factura_nro));
            const trulyNew = data.sales.filter((s: any) => !existingIds.has(s.id) && !existingFacs.has(s.factura_nro));
            return trulyNew.length > 0 ? [...prev, ...trulyNew] : prev;
          });
          fetchLastInvoice();
        }

        // Always sync active caja state for the current logged in user across all terminals (con protección contra micro-cortes)
        if (currentUserRef.current) {
          const u = currentUserRef.current;
          fetch(getApiUrl(`/cajas/estado?terminal=${encodeURIComponent(myTerminal)}&usuarioId=${u.id}&usuarioNombre=${encodeURIComponent(u.nombre)}`))
            .then(r => r.ok ? r.json() : null)
            .then(cajaData => {
              // 🛡️ PROTECCIÓN CRÍTICA: Si el servidor responde con error o está ocupado, NUNCA cerrar la caja activa
              if (!cajaData || cajaData.error) {
                return;
              }
              const uKey = `u_${u.id}`;
              if (cajaData.abierta) {
                setCajaAbierta(true);
                const openUsd = cajaData.aperturaUsd || 0;
                const openVes = cajaData.aperturaVes || 0;
                setMontoAperturaUsd(openUsd);
                setMontoAperturaVes(openVes);
                setCajaVentasUsd(cajaData.ventasUsd || 0);
                setCajaVentasVes(cajaData.ventasVes || 0);
                setCajaMovimientosUsd(cajaData.movimientosUsd || 0);
                setCajaMovimientosVes(cajaData.movimientosVes || 0);
                setShiftSales(() => {
                  const serverShift: Sale[] = cajaData.shiftSales || [];
                  const localPending = getPendingSalesQueue()
                    .map(entry => entry.sale)
                    .filter(ps => !serverShift.some(ss =>
                      (ps.client_uuid && ss.client_uuid === ps.client_uuid) ||
                      (ps.factura_nro && ss.factura_nro === ps.factura_nro)
                    ));
                  return localPending.length > 0 ? [...serverShift, ...localPending] : serverShift;
                });
                setShiftAbonosUsd(cajaData.shiftAbonosUsd || 0);
                setShiftEntradasUsd(cajaData.shiftEntradasUsd || 0);
                setShiftSalidasUsd(cajaData.shiftSalidasUsd || 0);

                const fechaAp = cajaData.fechaApertura ? String(cajaData.fechaApertura) : (localStorage.getItem('pos_apertura_fecha') || getLocalISODateString());
                safeSetLocalStorage(`pos_caja_abierta_${uKey}`, 'true');
                safeSetLocalStorage(`pos_caja_abierta_${u.id}`, 'true');
                safeSetLocalStorage('pos_caja_abierta', 'true');
                safeSetLocalStorage(`pos_apertura_usd_${uKey}`, openUsd.toString());
                safeSetLocalStorage(`pos_apertura_usd_${u.id}`, openUsd.toString());
                safeSetLocalStorage('pos_apertura_usd', openUsd.toString());
                safeSetLocalStorage(`pos_apertura_ves_${uKey}`, openVes.toString());
                safeSetLocalStorage(`pos_apertura_ves_${u.id}`, openVes.toString());
                safeSetLocalStorage('pos_apertura_ves', openVes.toString());
                safeSetLocalStorage(`pos_apertura_fecha_${uKey}`, fechaAp);
                safeSetLocalStorage(`pos_apertura_fecha_${u.id}`, fechaAp);
                safeSetLocalStorage('pos_apertura_fecha', fechaAp);
              } else if (cajaData.abierta === false && !cajaData.error) {
                // Solo si el servidor confirmó explícitamente sin errores que la caja está cerrada
                setCajaAbierta(false);
                setMontoAperturaUsd(0);
                setMontoAperturaVes(0);
                localStorage.removeItem(`pos_caja_abierta_${uKey}`);
                localStorage.removeItem(`pos_caja_abierta_${u.id}`);
                localStorage.removeItem('pos_caja_abierta');
                localStorage.removeItem(`pos_apertura_usd_${uKey}`);
                localStorage.removeItem(`pos_apertura_usd_${u.id}`);
                localStorage.removeItem('pos_apertura_usd');
                localStorage.removeItem(`pos_apertura_ves_${uKey}`);
                localStorage.removeItem(`pos_apertura_ves_${u.id}`);
                localStorage.removeItem('pos_apertura_ves');
                localStorage.removeItem(`pos_apertura_fecha_${uKey}`);
                localStorage.removeItem(`pos_apertura_fecha_${u.id}`);
                localStorage.removeItem('pos_apertura_fecha');
              }
            })
            .catch(() => { });
        }

        // 3. Tasa updated from another terminal
        if (data.tasas) {
          console.log('[Sync] Tasa de cambio actualizada desde otra terminal.');
          setTasaHistory(data.tasas);
        }

        // 4. Cierres list updated from another terminal
        if (data.cierres) {
          console.log('[Sync] Historial de cierres de caja actualizado desde el servidor central.');
          setCierres(data.cierres);
        }

        // 5. Clients list updated from another terminal
        if (data.clients) {
          console.log('[Sync] Catálogo de clientes actualizado desde otra terminal.');
          setClients(data.clients);
        }

        // 6. Products catalog updated from another terminal (con sanitización segura cleanProductObject)
        if (data.products && Array.isArray(data.products)) {
          console.log('[Sync] Catálogo de productos actualizado desde otra terminal.');
          setProducts(data.products.map(cleanProductObject));
        }

        // 7. Abonos history updated from another terminal
        if (data.abonos) {
          console.log('[Sync] Historial de abonos de clientes actualizado desde otra terminal.');
          setAbonos(data.abonos);
        }

        // 8. Kardex movements updated (almacenamiento seguro acotado para evitar QuotaExceededError)
        if (data.movements && Array.isArray(data.movements)) {
          setMovements(data.movements);
          const recentMovements = data.movements.slice(-50);
          safeSetLocalStorage('pos_movements', JSON.stringify(recentMovements));
        }

        // 7. Session closure detection: Envía al usuario DIRECTO AL LOGIN indicando la estación donde se cerró
        if (data.sessionClosed && user) {
          const fromTerm = data.closingTerminal ? `desde la estación "${data.closingTerminal}"` : 'desde otra estación';
          console.warn(`[Sync] Cierre de caja detectado para el usuario actual ${fromTerm}. Finalizando sesión en la red local.`);

          const uKey = `u_${user.id}`;
          localStorage.removeItem(`pos_caja_abierta_${uKey}`);
          localStorage.removeItem(`pos_apertura_usd_${uKey}`);
          localStorage.removeItem(`pos_apertura_ves_${uKey}`);
          localStorage.removeItem(`pos_ventas_usd_${uKey}`);
          localStorage.removeItem(`pos_ventas_ves_${uKey}`);
          localStorage.removeItem(`pos_movimientos_usd_${uKey}`);
          localStorage.removeItem(`pos_movimientos_ves_${uKey}`);
          localStorage.removeItem(`pos_apertura_fecha_${uKey}`);
          localStorage.removeItem('pos_caja_abierta');
          localStorage.removeItem('pos_apertura_usd');
          localStorage.removeItem('pos_apertura_ves');
          localStorage.removeItem('pos_ventas_usd');
          localStorage.removeItem('pos_ventas_ves');
          localStorage.removeItem('pos_movimientos_usd');
          localStorage.removeItem('pos_movimientos_ves');
          localStorage.removeItem('pos_apertura_fecha');
          localStorage.removeItem('pos_inventory_filters');
          sessionStorage.removeItem('pos_inventory_search_term');

          setCajaAbierta(false);
          setMontoAperturaUsd(0);
          setMontoAperturaVes(0);
          setCajaVentasUsd(0);
          setCajaVentasVes(0);
          setCajaMovimientosUsd(0);
          setCajaMovimientosVes(0);
          setShiftSales([]);

          setSessionNotice(`⚠️ Su turno de caja ha sido cerrado ${fromTerm}. Su sesión fue finalizada. Inicie sesión nuevamente.`);
          setCurrentUser(null);
        }
      } catch (pollErr) {
        console.error('[Sync Poll Error]', pollErr);
      }
    };

    pollSync();
    const interval = setInterval(pollSync, 4000);
    return () => clearInterval(interval);
  }, [currentUser?.id, lanIP, dbMode]);

  // Load all initial data from centralized backend database
  useEffect(() => {
    if (!currentUser) return;

    // Synchronously set user shift state from local storage immediately so UI doesn't delay or flicker
    const uKey = `u_${currentUser.id}`;
    const localOpen = localStorage.getItem(`pos_caja_abierta_${uKey}`) === 'true';
    setCajaAbierta(localOpen);
    if (localOpen) {
      setMontoAperturaUsd(parseFloat(localStorage.getItem(`pos_apertura_usd_${uKey}`) || '0'));
      setMontoAperturaVes(parseFloat(localStorage.getItem(`pos_apertura_ves_${uKey}`) || '0'));
      setCajaVentasUsd(parseFloat(localStorage.getItem(`pos_ventas_usd_${uKey}`) || '0'));
      setCajaVentasVes(parseFloat(localStorage.getItem(`pos_ventas_ves_${uKey}`) || '0'));
      setCajaMovimientosUsd(parseFloat(localStorage.getItem(`pos_movimientos_usd_${uKey}`) || '0'));
      setCajaMovimientosVes(parseFloat(localStorage.getItem(`pos_movimientos_ves_${uKey}`) || '0'));
      const savedSales = localStorage.getItem(`pos_shift_sales_${uKey}`);
      setShiftSales(savedSales ? JSON.parse(savedSales) : []);
    } else {
      setMontoAperturaUsd(0);
      setMontoAperturaVes(0);
      setCajaVentasUsd(0);
      setCajaVentasVes(0);
      setCajaMovimientosUsd(0);
      setCajaMovimientosVes(0);
      setShiftSales([]);
    }

    const loadAllData = async () => {
      console.log('Intentando conectar al servidor central:', getApiUrl('/status'));
      try {
        const statusRes = await fetch(getApiUrl('/status'));
        if (!statusRes.ok) throw new Error('Servidor no disponible');

        // Fetch all endpoints in parallel for maximum network performance (1 single round trip over LAN)
        const [
          configRes,
          productsRes,
          clientsRes,
          tasasRes,
          movementsRes,
          priceRes,
          salesRes,
          abonosRes,
          cajaRes,
          cierresRes,
          proveedoresRes,
          comprasRes,
          pagosRes,
          cotizacionesRes
        ] = await Promise.all([
          fetch(getApiUrl('/config')),
          fetch(getApiUrl('/productos')),
          fetch(getApiUrl('/clientes')),
          fetch(getApiUrl('/tasas')),
          fetch(getApiUrl('/movements')),
          fetch(getApiUrl('/price-history')),
          fetch(getApiUrl('/sales')),
          fetch(getApiUrl('/abonos')),
          fetch(getApiUrl(`/cajas/estado?terminal=${encodeURIComponent(terminalName)}&usuarioId=${currentUser.id}&usuarioNombre=${encodeURIComponent(currentUser.nombre)}`)),
          fetch(getApiUrl('/cajas/cierres')),
          fetch(getApiUrl('/proveedores')),
          fetch(getApiUrl('/compras')),
          fetch(getApiUrl('/cxp/pagos')),
          fetch(getApiUrl('/cotizaciones-proveedores'))
        ]);

        if (configRes.ok) {
          const configData = await configRes.json();
          setCompanyConfig(configData);
        }

        if (productsRes.ok) {
          const productsData = await productsRes.json();
          setProducts(productsData.map(cleanProductObject));
        }

        if (clientsRes.ok) {
          const clientsData = await clientsRes.json();
          setClients(clientsData);
        }

        if (proveedoresRes && proveedoresRes.ok) {
          const provData = await proveedoresRes.json();
          setProveedores(provData);
        }

        if (comprasRes && comprasRes.ok) {
          const comprasData = await comprasRes.json();
          setCompras(comprasData);
        }

        if (pagosRes && pagosRes.ok) {
          const pagosData = await pagosRes.json();
          setPagosProveedores(pagosData);
        }

        if (cotizacionesRes && cotizacionesRes.ok) {
          const cotData = await cotizacionesRes.json();
          setCotizacionesProveedores(cotData);
        }

        if (tasasRes.ok) {
          const tasasData = await tasasRes.json();
          setTasaHistory(tasasData);
        }

        if (movementsRes.ok) {
          const movementsData = await movementsRes.json();
          setMovements(movementsData);
        }

        if (priceRes.ok) {
          const priceData = await priceRes.json();
          const normalized = priceData.map((h: any) => ({
            id: h.id,
            date: h.date,
            productCode: h.productCode,
            productDescription: h.productDescription || '',
            type: h.type || h.priceType || 'Costo',
            precio_anterior: parseFloat(h.precio_anterior ?? h.oldPrice ?? 0),
            precio_nuevo: parseFloat(h.precio_nuevo ?? h.newPrice ?? 0),
            motivo: h.motivo || '',
            usuario: h.usuario || 'SISTEMA'
          }));
          setPriceHistory(normalized);
        }

        if (salesRes.ok) {
          const salesData = await salesRes.json();
          setSales(salesData);
        }

        if (abonosRes.ok) {
          const abonosData = await abonosRes.json();
          setAbonos(abonosData);
        }

        if (cajaRes.ok) {
          const cajaData = await cajaRes.json();
          const uKey = `u_${currentUser.id}`;
          if (cajaData.abierta) {
            setCajaAbierta(true);
            const openUsd = cajaData.aperturaUsd || 0;
            const openVes = cajaData.aperturaVes || 0;
            setMontoAperturaUsd(openUsd);
            setMontoAperturaVes(openVes);
            setCajaVentasUsd(cajaData.ventasUsd || 0);
            setCajaVentasVes(cajaData.ventasVes || 0);
            setCajaMovimientosUsd(cajaData.movimientosUsd || 0);
            setCajaMovimientosVes(cajaData.movimientosVes || 0);
            setShiftSales(cajaData.shiftSales || []);
            setShiftAbonosUsd(cajaData.shiftAbonosUsd || 0);
            setShiftEntradasUsd(cajaData.shiftEntradasUsd || 0);
            setShiftSalidasUsd(cajaData.shiftSalidasUsd || 0);

            // Sync with local storage so remote machines don't retain stale local storage values
            localStorage.setItem(`pos_caja_abierta_${uKey}`, 'true');
            localStorage.setItem(`pos_apertura_usd_${uKey}`, openUsd.toString());
            localStorage.setItem(`pos_apertura_ves_${uKey}`, openVes.toString());
            localStorage.setItem(`pos_ventas_usd_${uKey}`, (cajaData.ventasUsd || 0).toString());
            localStorage.setItem(`pos_ventas_ves_${uKey}`, (cajaData.ventasVes || 0).toString());
            localStorage.setItem(`pos_movimientos_usd_${uKey}`, (cajaData.movimientosUsd || 0).toString());
            localStorage.setItem(`pos_movimientos_ves_${uKey}`, (cajaData.movimientosVes || 0).toString());
          } else {
            // Explicitly reset caja state for fresh session so user is prompted for Apertura
            setCajaAbierta(false);
            setMontoAperturaUsd(0);
            setMontoAperturaVes(0);
            setCajaVentasUsd(0);
            setCajaVentasVes(0);
            setCajaMovimientosUsd(0);
            setCajaMovimientosVes(0);
            setShiftSales([]);
            setShiftAbonosUsd(0);
            setShiftEntradasUsd(0);
            setShiftSalidasUsd(0);
            localStorage.removeItem(`pos_caja_abierta_${uKey}`);
            localStorage.removeItem(`pos_apertura_usd_${uKey}`);
            localStorage.removeItem(`pos_apertura_ves_${uKey}`);
            localStorage.removeItem('pos_caja_abierta');
            localStorage.removeItem('pos_apertura_usd');
            localStorage.removeItem('pos_apertura_ves');
          }
        }

        if (cierresRes.ok) {
          const cierresData = await cierresRes.json();
          setCierres(cierresData);
        }
      } catch (err) {
        console.warn('⚠️ No se pudo establecer conexión con el servidor API central. Utilizando datos locales (localStorage).');
      }
    };

    loadAllData();
  }, [currentUser, lanIP, dbMode]);

  // Keyboard Navigation Listener
  useEffect(() => {
    const handleGlobalKeys = (e: KeyboardEvent) => {
      if (!currentUser) return;

      if (e.key === 'F1' && hasModulePermission('caja', 'ver')) {
        e.preventDefault();
        setActiveTab('caja');
      } else if (e.key === 'F2' && hasModulePermission('inventario', 'ver')) {
        e.preventDefault();
        setActiveTab('inventario');
      } else if (e.key === 'F3' && hasModulePermission('ventas', 'ver')) {
        e.preventDefault();
        setActiveTab('ventas');
      } else if (e.key === 'F4' && hasModulePermission('clientes', 'ver')) {
        e.preventDefault();
        setActiveTab('clientes');
      } else if (e.key === 'F5' && hasModulePermission('proveedores', 'ver')) {
        e.preventDefault();
        setActiveTab('proveedores');
      } else if (e.key === 'F6' && hasModulePermission('inversiones', 'ver')) {
        e.preventDefault();
        if (inversionesUnlocked) {
          setActiveTab('inversiones');
        } else {
          setShowMasterPassModal(true);
        }
      } else if (e.key === 'F7' && hasModulePermission('documentos', 'ver')) {
        e.preventDefault();
        setActiveTab('documentos');
      } else if (e.key === 'F9' && hasModulePermission('tasa', 'ver')) {
        e.preventDefault();
        setActiveTab('tasa');
      } else if (e.key === 'F10' && hasModulePermission('config', 'ver')) {
        e.preventDefault();
        setActiveTab('config');
      }
    };
    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, [currentUser, inversionesUnlocked]);

  // Escape key listener to close modals
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setReprintSale(null);
        setShowThemeModal(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, []);

  // Current active rates
  const currentTasa = tasaHistory[tasaHistory.length - 1];
  const tasaDia = currentTasa ? currentTasa.tasa_cobro : 40.00;
  const tasaVuelto = currentTasa ? currentTasa.tasa_vuelto : 40.00;

  const handleUpdateTasa = async (newDia: number, newVuelto: number, userOverrideLabel?: string): Promise<boolean> => {
    const newItem = {
      tasa_cobro: newDia,
      tasa_vuelto: newVuelto,
      tasa_oficial: newDia,
      diferencial_porcentaje: 0,
      usuarioId: currentUser?.id,
      usuario: userOverrideLabel || currentUser?.nombre || 'SISTEMA'
    };
    const saved = await postApiData('/tasas', newItem);
    if (saved) {
      setTasaHistory(prev => [...prev, saved]);
      return true;
    }
    return false;
  };

  const isLocalHostOrigin = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const isCentralServer = isLocalHostOrigin && dbMode !== 'remote' && !isBackendSecondaryTerminal;

  const handleSaveAutoTasaConfig = async (partial: { mode?: 'off' | 'usd' | 'eur' | 'binance'; interval?: string; fixedTime?: string }) => {
    const currentMode = companyConfigRef.current?.auto_tasa_mode
      ?? ((localStorage.getItem('pos_auto_tasa_mode') as 'off' | 'usd' | 'eur' | 'binance') || 'off');
    const currentInterval = companyConfigRef.current?.auto_tasa_interval
      ?? (localStorage.getItem('pos_auto_tasa_interval') || '10');
    const currentFixed = companyConfigRef.current?.auto_tasa_fixed_time
      ?? (localStorage.getItem('pos_auto_tasa_fixed_time') || '17:00');

    const nextMode: 'off' | 'usd' | 'eur' | 'binance' = partial.mode ?? currentMode;
    const nextInterval = partial.interval ?? currentInterval;
    const nextFixed = partial.fixedTime ?? currentFixed;

    localStorage.setItem('pos_auto_tasa_mode', nextMode);
    localStorage.setItem('pos_auto_tasa_interval', nextInterval);
    localStorage.setItem('pos_auto_tasa_fixed_time', nextFixed);

    const updatedConfig: CompanyConfig = {
      ...companyConfigRef.current,
      auto_tasa_mode: nextMode,
      auto_tasa_interval: nextInterval,
      auto_tasa_fixed_time: nextFixed
    };
    companyConfigRef.current = updatedConfig;
    setCompanyConfig(updatedConfig);
    safeSetLocalStorage('pos_biz_info', JSON.stringify(updatedConfig));
    window.dispatchEvent(new Event('pos_auto_tasa_config_changed'));

    try {
      await postApiData('/tasas/auto-config', {
        mode: nextMode,
        interval: nextInterval,
        fixedTime: nextFixed
      });
    } catch (err) {
      console.warn('No se pudo persistir configuración Auto BCV en servidor central:', err);
    }
  };

  // Engine de sincronización y validación automática de tasa BCV parametrizable (EXCLUSIVO del servidor central)
  useEffect(() => {
    if (!currentUser || !isCentralServer) {
      // Las cajas secundarias (dbMode === 'remote' o acceso LAN/móvil) NUNCA ejecutan Auto BCV: reciben la tasa pasivamente
      return;
    }

    let timer: any = null;
    let isCancelled = false;

    const getEffectiveAutoConfig = () => {
      const cfg = companyConfigRef.current;
      const rawMode = cfg?.auto_tasa_mode ?? localStorage.getItem('pos_auto_tasa_mode') ?? 'off';
      const mode: 'off' | 'usd' | 'eur' | 'binance' = (rawMode === 'usd' || rawMode === 'eur' || rawMode === 'binance') ? rawMode : 'off';
      const interval = cfg?.auto_tasa_interval ?? localStorage.getItem('pos_auto_tasa_interval') ?? '10';
      const fixedTime = cfg?.auto_tasa_fixed_time ?? localStorage.getItem('pos_auto_tasa_fixed_time') ?? '17:00';
      return { mode, interval, fixedTime };
    };

    const syncAutoBcvRate = async () => {
      const { mode: autoMode, interval: intervalType, fixedTime } = getEffectiveAutoConfig();
      if (autoMode === 'off') return;

      // Si es hora fija, verificar si coincide con la hora actual
      if (intervalType === 'fixed') {
        const now = new Date();
        const currentHM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const todayKey = `pos_fixed_tasa_done_${now.toISOString().substring(0, 10)}`;
        if (currentHM !== fixedTime) {
          return;
        }
        if (sessionStorage.getItem(todayKey)) {
          return; // Ya ejecutado en este minuto del día
        }
      }

      try {
        const res = await fetch(getApiUrl('/bcv'));
        if (!res.ok) throw new Error('Respuesta HTTP no exitosa al consultar BCV');
        const bcvData = await res.json();
        if (!bcvData) throw new Error('Respuesta vacía del servicio BCV');

        // Doble verificación anti-carrera: si el usuario cambió a Manual mientras se consultaba el BCV, abortar
        if (isCancelled) return;
        const liveAfterFetch = getEffectiveAutoConfig();
        if (liveAfterFetch.mode === 'off' || liveAfterFetch.mode !== autoMode) {
          return;
        }

        const rawValStr = autoMode === 'eur' ? bcvData.eur : (autoMode === 'binance' ? bcvData.binance : bcvData.usd);
        if (!rawValStr) throw new Error('Tasa no encontrada en respuesta BCV/Binance');

        const cleanBcvStr = (val: any) => {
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
        const cleanedVal = cleanBcvStr(rawValStr);
        if (isNaN(cleanedVal) || cleanedVal <= 0) throw new Error('Valor numérico de tasa inválido');

        const targetRate = Math.round(cleanedVal * 100) / 100;

        // Comprobación contra la tasa activa usando ref siempre actualizado (sin re-disparar el efecto en cada cambio)
        const latestList = tasaHistoryRef.current || [];
        const latestHistory = latestList.length > 0 ? latestList[latestList.length - 1] : null;
        const currentCobro = latestHistory ? latestHistory.tasa_cobro : 0;

        if (Math.abs(currentCobro - targetRate) >= 0.01) {
          const modeLabel = autoMode === 'eur' ? '€ Euro BCV' : (autoMode === 'binance' ? 'Binance USDT' : '$ Dólar BCV');
          console.log(`[Auto Tasa] 🔄 Actualización automática detectada: ${currentCobro} Bs ➡️ ${targetRate} Bs (${modeLabel}). Aplicando en sistema...`);
          const userLabel = autoMode === 'eur'
            ? 'SISTEMA (Auto BCV €)'
            : (autoMode === 'binance' ? 'SISTEMA (Auto Binance)' : 'SISTEMA (Auto BCV $)');
          await handleUpdateTasa(targetRate, targetRate, userLabel);
        } else {
          console.log(`[Auto Tasa] ✅ Validación periódica: Tasa al día (${targetRate} Bs).`);
        }

        if (intervalType === 'fixed') {
          sessionStorage.setItem(`pos_fixed_tasa_done_${new Date().toISOString().substring(0, 10)}`, 'done');
        }
      } catch (err: any) {
        // En caso de fallo de red o caída de la API del BCV, el sistema mantiene intacta la última tasa establecida (Resguardo Offline)
        const fallbackList = tasaHistoryRef.current || [];
        const fallbackRate = fallbackList.length > 0 ? fallbackList[fallbackList.length - 1].tasa_cobro : 0;
        console.warn(`[Auto BCV Resguardo Offline] Sin conexión a Internet o API BCV no disponible. Operación continúa normalmente con la última tasa activa (${fallbackRate} Bs).`);
      }
    };

    const setupTimer = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }

      const { mode: autoMode, interval: intervalVal } = getEffectiveAutoConfig();
      if (autoMode === 'off') return;

      const intervalMs = intervalVal === 'fixed'
        ? 60 * 1000 // Si es hora fija, revisar cada 1 minuto si ya es la hora
        : (parseInt(intervalVal, 10) || 10) * 60 * 1000;

      timer = setInterval(() => syncAutoBcvRate(), intervalMs);
    };

    // Configurar el temporizador según el modo actual (en modo Manual no se inicia ningún temporizador ni se modifica la tasa)
    setupTimer();

    const onConfigChanged = () => {
      setupTimer();
    };
    window.addEventListener('pos_auto_tasa_config_changed', onConfigChanged);

    return () => {
      isCancelled = true;
      if (timer) clearInterval(timer);
      window.removeEventListener('pos_auto_tasa_config_changed', onConfigChanged);
    };
  }, [currentUser?.id, isCentralServer]);

  const handleClearTasaHistory = async () => {
    try {
      const res = await fetch(getApiUrl('/tasas/clear'), { method: 'DELETE' });
      if (res.ok) {
        setTasaHistory([]);
      }
    } catch (err) {
      console.error('Error al vaciar historial de tasas:', err);
    }
  };


  const handleAddProduct = async (prod: Product): Promise<Product | null> => {
    const saved = await postApiData('/productos', prod);
    const cleanedSaved = saved ? cleanProductObject(saved) : null;
    const cleanedProd = cleanProductObject(prod);
    const finalProduct = cleanedSaved || cleanedProd;
    if (cleanedSaved) {
      setProducts(prev => {
        const exists = prev.some(p => p.id === cleanedSaved.id || p.barcode === cleanedSaved.barcode);
        if (exists) {
          return prev.map(p => (p.id === cleanedSaved.id || p.barcode === cleanedSaved.barcode) ? cleanedSaved : p);
        }
        return [...prev, cleanedSaved];
      });
    } else {
      setProducts(prev => [...prev, cleanedProd]);
    }
    return finalProduct;
  };

  const handleAddProductsBulk = async (productsArray: any[]) => {
    try {
      const res = await fetch(getApiUrl('/productos/bulk'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(productsArray)
      });
      if (res.ok) {
        const data = await res.json();
        localStorage.removeItem('pos_products');
        return data.count;
      } else {
        const errData = await res.json();
        showAlert(`Error al importar productos: ${errData.error || 'No se pudo guardar'}`, 'Error de Importación', 'error');
        return null;
      }
    } catch (err: any) {
      showAlert(`Error de conexión con el servidor: ${err.message}`, 'Error de Conexión', 'error');
      return null;
    }
  };

  const handleUpdateProduct = async (prod: Product) => {
    const prevProd = products.find(p => p.id === prod.id);
    try {
      const res = await fetch(getApiUrl(`/productos/${prod.id}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(prod)
      });
      if (res.ok) {
        const saved = await res.json();
        const cleanedSaved = cleanProductObject(saved);
        setProducts(prev => prev.map(p => p.id === prod.id ? cleanedSaved : p));

        // Registrar auditoría en Historial de Precios si hubo cambios en Costo, Detalle, Mayor o Bulto
        if (prevProd) {
          const adjDate = getLocalISODateString();
          const user = currentUser?.nombre || 'SISTEMA';
          const reason = cleanedSaved.usar_margen_sugerido
            ? `Ajuste Ficha (Margen Sugerido · ${cleanedSaved.category || 'Categoría'})`
            : cleanedSaved.fijar_margen
              ? `Ajuste Ficha (Fijar por Margen %)`
              : 'Modificación en Ficha de Producto';

          const oldCost = Number(prevProd.precio_costo_usd || 0);
          const newCost = Number(cleanedSaved.precio_costo_usd || 0);
          const oldDetail = Number(prevProd.precio_detalle_usd || 0);
          const newDetail = Number(cleanedSaved.precio_detalle_usd || 0);
          const oldMayor = Number(prevProd.precio_mayor_usd || 0);
          const newMayor = Number(cleanedSaved.precio_mayor_usd || 0);
          const oldBulto = Number(prevProd.precio_bulto_usd || 0);
          const newBulto = Number(cleanedSaved.precio_bulto_usd || 0);

          const logs: PriceAdjustmentHistory[] = [];
          const pushLog = (type: 'Costo' | 'Detalle' | 'Mayor' | 'Bulto', oldVal: number, newVal: number) => {
            if (Math.abs(oldVal - newVal) >= 0.005) {
              logs.push({
                id: Date.now() + Math.random(),
                date: adjDate,
                productCode: cleanedSaved.barcode || prevProd.barcode || '',
                productDescription: cleanedSaved.description || prevProd.description || '',
                type,
                precio_anterior: oldVal,
                precio_nuevo: newVal,
                motivo: reason,
                usuario: user
              });
            }
          };

          pushLog('Costo', oldCost, newCost);
          pushLog('Detalle', oldDetail, newDetail);
          pushLog('Mayor', oldMayor, newMayor);
          pushLog('Bulto', oldBulto, newBulto);

          if (logs.length > 0) {
            setPriceHistory(prevLogs => [...logs, ...prevLogs]);
            for (const log of logs) {
              postApiData('/price-history', { ...log, productId: cleanedSaved.id }).catch(() => {});
            }
          }
        }

        return true;
      } else {
        const errData = await res.json();
        showAlert(`Error al actualizar producto: ${errData.error || 'No se pudo guardar'}`, 'Error al Actualizar', 'error');
        return false;
      }
    } catch (err: any) {
      showAlert(`Error de conexión con el servidor: ${err.message}`, 'Error de Conexión', 'error');
      return false;
    }
  };

  const handleDeleteProduct = async (prodId: number) => {
    try {
      const response = await fetch(getApiUrl(`/productos/${prodId}`), {
        method: 'DELETE'
      });
      if (response.ok) {
        const data = await response.json();
        if (data.action === 'inactivated') {
          setProducts(prev => prev.map(p => p.id === prodId ? { ...p, estado: 'Inactivo' } : p));
          showAlert(
            data.message || 'El producto posee historial contable (ventas o compras registradas) y ha sido archivado e inactivado del catálogo para preservar los reportes y facturas anteriores.',
            'Producto Archivado',
            'info'
          );
        } else {
          setProducts(prev => prev.filter(p => p.id !== prodId));
          showAlert(
            data.message || 'Producto eliminado permanentemente del sistema.',
            'Producto Eliminado',
            'success'
          );
        }
        return true;
      } else {
        const err = await response.json();
        showAlert(`Error al eliminar producto: ${err.error || 'No se pudo completar la operación'}`, 'Error al Eliminar', 'error');
        return false;
      }
    } catch (err: any) {
      showAlert(`Error al conectar con el servidor: ${err.message}`, 'Error de Conexión', 'error');
      return false;
    }
  };

  const handleUpdateProductStock = async (
    prodId: number,
    type: 'Entrada' | 'Salida' | 'Merma' | 'Devolucion' | 'Entrada Rápida' | 'Devolución',
    qty: number,
    reason: string
  ) => {
    const product = products.find(p => p.id === prodId);
    if (!product) return;

    const normalizedType = type === 'Devolución' ? 'Devolucion' : type;
    const isAdd = normalizedType === 'Entrada' || normalizedType === 'Devolucion' || normalizedType === 'Entrada Rápida';
    const multiplier = isAdd ? 1 : -1;

    const cleanQty = product.a_granel ? qty : Math.round(qty);
    let nextStock = product.stock_actual + cleanQty * multiplier;
    if (!product.a_granel) {
      nextStock = Math.round(nextStock);
    }
    nextStock = Math.max(0, nextStock);

    setProducts(prev =>
      prev.map(p => {
        if (p.id === prodId) {
          return {
            ...p,
            stock_actual: nextStock
          };
        }
        return p;
      })
    );

    const newMov: InventoryMovement = {
      id: Date.now(),
      date: getLocalISODateString(),
      productCode: product.barcode,
      productDescription: product.description,
      type: normalizedType,
      qty: cleanQty * multiplier,
      stock_anterior: product.stock_actual,
      stock_posterior: nextStock,
      motivo: reason,
      usuario: currentUser?.nombre || 'SISTEMA'
    };
    setMovements(prevMovs => [...prevMovs, newMov]);

    await postApiData('/productos/stock', { id: prodId, stock_actual: nextStock });
    await postApiData('/movements', newMov);

    fetch(getApiUrl('/productos'))
      .then(r => r.ok ? r.json() : null)
      .then(freshProds => {
        if (Array.isArray(freshProds)) {
          setProducts(freshProds.map(cleanProductObject));
        }
      })
      .catch(() => { });
  };

  const handleUpdateProductStockBulk = async (
    updates: {
      prodId: number;
      qty: number;
      precio_costo_usd: number;
      precio_detalle_usd: number;
      precio_mayor_usd: number;
    }[],
    reason: string
  ) => {
    try {
      const updatedProducts = [...products];
      const newMovements: InventoryMovement[] = [];
      const newPriceLogs: PriceAdjustmentHistory[] = [];

      for (const update of updates) {
        const productIndex = updatedProducts.findIndex(p => p.id === update.prodId);
        if (productIndex === -1) continue;
        const product = updatedProducts[productIndex];

        const cleanQty = product.a_granel ? update.qty : Math.round(update.qty);
        let nextStock = product.stock_actual + cleanQty;
        if (!product.a_granel) {
          nextStock = Math.round(nextStock);
        }
        nextStock = Math.max(0, nextStock);

        const oldCost = product.precio_costo_usd;
        const oldDetail = product.precio_detalle_usd;
        const oldMayor = product.precio_mayor_usd;

        let costChanged = update.precio_costo_usd !== oldCost;
        let detailChanged = update.precio_detalle_usd !== oldDetail;
        let mayorChanged = update.precio_mayor_usd !== oldMayor;

        updatedProducts[productIndex] = {
          ...product,
          stock_actual: nextStock,
          precio_costo_usd: update.precio_costo_usd,
          precio_detalle_usd: update.precio_detalle_usd,
          precio_mayor_usd: update.precio_mayor_usd
        };

        const newMov: InventoryMovement = {
          id: Date.now() + Math.random(),
          date: getLocalISODateString(),
          productCode: product.barcode,
          productDescription: product.description,
          type: 'Entrada',
          qty: cleanQty,
          stock_anterior: product.stock_actual,
          stock_posterior: nextStock,
          motivo: reason,
          usuario: currentUser?.nombre || 'SISTEMA'
        };
        newMovements.push(newMov);

        const adjDate = getLocalISODateString();
        const user = currentUser?.nombre || 'SISTEMA';

        if (costChanged) {
          newPriceLogs.push({
            id: Date.now() + Math.random(),
            date: adjDate,
            productCode: product.barcode,
            productDescription: product.description,
            type: 'Costo',
            precio_anterior: oldCost,
            precio_nuevo: update.precio_costo_usd,
            motivo: `Carga por Factura: ${reason}`,
            usuario: user
          });
        }
        if (detailChanged) {
          newPriceLogs.push({
            id: Date.now() + Math.random() + 0.1,
            date: adjDate,
            productCode: product.barcode,
            productDescription: product.description,
            type: 'Detalle',
            precio_anterior: oldDetail,
            precio_nuevo: update.precio_detalle_usd,
            motivo: `Carga por Factura: ${reason}`,
            usuario: user
          });
        }
        if (mayorChanged) {
          newPriceLogs.push({
            id: Date.now() + Math.random() + 0.2,
            date: adjDate,
            productCode: product.barcode,
            productDescription: product.description,
            type: 'Mayor',
            precio_anterior: oldMayor,
            precio_nuevo: update.precio_mayor_usd,
            motivo: `Carga por Factura: ${reason}`,
            usuario: user
          });
        }
      }

      setProducts(updatedProducts);
      setMovements(prev => [...prev, ...newMovements]);
      if (newPriceLogs.length > 0) {
        setPriceHistory(prev => [...prev, ...newPriceLogs]);
      }

      // Save stocks in bulk
      const stockUpdates = updates.map(update => {
        const prod = updatedProducts.find(p => p.id === update.prodId);
        return { prodId: update.prodId, stock_actual: prod ? prod.stock_actual : update.qty };
      });
      await postApiData('/productos/stock/bulk', stockUpdates);

      // Save prices in bulk using existing endpoint
      const priceUpdates = updates.map(update => ({
        id: update.prodId,
        cost: update.precio_costo_usd,
        detail: update.precio_detalle_usd,
        mayor: update.precio_mayor_usd
      }));
      await postApiData('/productos/precios/bulk', {
        updates: priceUpdates,
        historyLogs: newPriceLogs
      });

      // Save movements in bulk
      await postApiData('/movements/bulk', newMovements);

      return true;
    } catch (err) {
      console.error('Error al actualizar inventario en lote:', err);
      return false;
    }
  };

  const handleUpdateProductPrices = async (
    prodId: number,
    prices: { cost: number; detail: number; mayor: number },
    reason: string
  ) => {
    let oldCost = 0, oldDetail = 0, oldMayor = 0;
    let barcode = '';
    let description = '';

    setProducts(prev =>
      prev.map(p => {
        if (p.id === prodId) {
          oldCost = p.precio_costo_usd;
          oldDetail = p.precio_detalle_usd;
          oldMayor = p.precio_mayor_usd;
          barcode = p.barcode;
          description = p.description;
          return {
            ...p,
            precio_costo_usd: prices.cost,
            precio_detalle_usd: prices.detail,
            precio_mayor_usd: prices.mayor
          };
        }
        return p;
      })
    );

    const adjDate = getLocalISODateString();
    const user = currentUser?.nombre || 'SISTEMA';
    const logs: PriceAdjustmentHistory[] = [];

    if (oldCost !== prices.cost) {
      logs.push({
        id: Math.random(),
        date: adjDate,
        productCode: barcode,
        productDescription: description,
        type: 'Costo',
        precio_anterior: oldCost,
        precio_nuevo: prices.cost,
        motivo: reason,
        usuario: user
      });
    }

    if (oldDetail !== prices.detail) {
      logs.push({
        id: Math.random(),
        date: adjDate,
        productCode: barcode,
        productDescription: description,
        type: 'Detalle',
        precio_anterior: oldDetail,
        precio_nuevo: prices.detail,
        motivo: reason,
        usuario: user
      });
    }

    if (oldMayor !== prices.mayor) {
      logs.push({
        id: Math.random(),
        date: adjDate,
        productCode: barcode,
        productDescription: description,
        type: 'Mayor',
        precio_anterior: oldMayor,
        precio_nuevo: prices.mayor,
        motivo: reason,
        usuario: user
      });
    }

    if (logs.length > 0) {
      setPriceHistory(prevLogs => [...prevLogs, ...logs]);
      for (const log of logs) {
        await postApiData('/price-history', log);
      }
    }

    await postApiData('/productos/precios', { id: prodId, cost: prices.cost, detail: prices.detail, mayor: prices.mayor });
  };

  const handleUpdateProductPricesBulk = async (
    updates: { id: number; cost: number; detail: number; mayor: number }[],
    historyLogs: any[]
  ) => {
    try {
      const res = await fetch(getApiUrl('/productos/precios/bulk'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates, historyLogs })
      });
      if (res.ok) {
        const data = await res.json();
        if (!data.success) {
          return false;
        }
        setProducts(prev =>
          prev.map(p => {
            const upd = updates.find(u => u.id === p.id);
            if (upd) {
              return {
                ...p,
                precio_costo_usd: upd.cost,
                precio_detalle_usd: upd.detail,
                precio_mayor_usd: upd.mayor
              };
            }
            return p;
          })
        );
        const adjDate = getLocalISODateString();
        const user = currentUser?.nombre || 'SISTEMA';
        const formattedLogs = historyLogs.map(l => {
          const matchedProd = products.find(p => p.barcode === l.productCode);
          return {
            id: Math.random(),
            date: adjDate,
            productCode: l.productCode,
            productDescription: matchedProd ? matchedProd.description : '',
            type: l.priceType || l.type || 'Costo',
            precio_anterior: parseFloat(l.precio_anterior ?? l.oldPrice ?? 0),
            precio_nuevo: parseFloat(l.precio_nuevo ?? l.newPrice ?? 0),
            motivo: l.motivo || '',
            usuario: user
          };
        });
        setPriceHistory(prev => [...prev, ...formattedLogs]);
        return true;
      }
      return false;
    } catch (err) {
      console.error('Error al actualizar precios masivamente:', err);
      return false;
    }
  };

  const handleAddClient = async (cli: Client) => {
    const res = await fetch(getApiUrl('/clientes'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cli)
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Error ${res.status}: No se pudo registrar el cliente en el servidor.`);
    }
    const saved = await res.json();
    setClients(prev => {
      const filtered = prev.filter(c => c.id !== saved.id && c.cedula_rif !== saved.cedula_rif);
      return [...filtered, saved];
    });
    return saved;
  };

  const handleAddClientsBulk = async (clientsArray: any[], mode: 'update' | 'skip' = 'update') => {
    try {
      const res = await fetch(getApiUrl('/clientes/bulk'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clients: clientsArray, mode })
      });
      if (res.ok) {
        const data = await res.json();
        // Refresh catalog from central backend
        const listRes = await fetch(getApiUrl('/clientes'));
        if (listRes.ok) {
          const freshClients = await listRes.json();
          setClients(freshClients);
        }
        return data.count;
      }
      return null;
    } catch (err: any) {
      console.error('Error al realizar carga masiva de clientes:', err);
      return null;
    }
  };

  const handleRegisterAbono = async (
    clientId: number,
    amountUSD: number,   // total abono in USD (for client credit update)
    payments: import('./types').AbonoPayment[],  // one entry per payment method used
    observacion: string = ''
  ) => {
    // 1. Update local client state (credit/balance)
    setClients(prev =>
      prev.map(c => {
        if (c.id === clientId) {
          const nextPending = Math.max(0, c.saldo_pendiente - amountUSD);
          const nextCreditAvailable = Math.min(c.limite_credito, c.credito_disponible + amountUSD);
          return { ...c, saldo_pendiente: nextPending, credito_disponible: nextCreditAvailable };
        }
        return c;
      })
    );

    // 2. Register one caja movement and one Abono record per payment method
    for (const pago of payments) {
      const { metodo_pago, monto_usd, monto_ves, referencia } = pago;
      const effectiveUsd = (monto_usd && monto_usd > 0)
        ? monto_usd
        : (amountUSD > 0 ? amountUSD : (monto_ves && monto_ves > 0 && tasaDia > 0 ? parseFloat((monto_ves / tasaDia).toFixed(2)) : 0));

      // Update local caja movement tracker
      handleRegisterCajaMovement(
        'Entrada',
        `Abono de Crédito Cliente (${metodo_pago})`,
        monto_usd,
        monto_ves
      );

      // Append to local abonos state
      const clientData = clients.find(c => c.id === clientId);
      const newAbonoLog: Abono = {
        id: Date.now() + Math.random(),
        cliente_id: clientId,
        nombre: clientData?.nombre || '',
        cedula_rif: clientData?.cedula_rif || '',
        monto: effectiveUsd,
        metodo_pago: metodo_pago as import('./types').MetodoPagoAbono,
        monto_ves: monto_ves,
        referencia: referencia || undefined,
        observacion: observacion || undefined,
        usuario: currentUser?.nombre || 'SISTEMA',
        fecha: getLocalISODateString()
      };
      setAbonos(prev => [...prev, newAbonoLog]);

      // 3. Persist each payment line separately in the DB (idempotente vía client_uuid + WAL si BD caída)
      const abonoRes = await postApiData('/clientes/abono', {
        id: clientId,
        monto_usd: effectiveUsd,
        monto_ves,
        metodo_pago,
        referencia: referencia || '',
        observacion: observacion || '',
        usuario_id: currentUser?.id || null,
        client_uuid: generateClientUuid(),
        terminal: localStorage.getItem('pos_terminal_name') || 'CAJA_01'
      });
      if (abonoRes && (abonoRes as any).queued) {
        setBackendDbConnected(false);
        setBackendPendingTxCount(prev => prev + 1);
      }
    }
  };

  const handleUpdateClient = async (updatedCli: Client) => {
    try {
      const res = await fetch(getApiUrl(`/clientes/${updatedCli.id}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(updatedCli)
      });
      if (res.ok) {
        const saved = await res.json();
        setClients(prev => prev.map(c => c.id === updatedCli.id ? saved : c));
        return true;
      } else {
        const errData = await res.json();
        alert(`Error al actualizar cliente: ${errData.error || 'Error desconocido'}`);
        return false;
      }
    } catch (err: any) {
      console.error('Error al actualizar cliente:', err);
      setClients(prev => prev.map(c => c.id === updatedCli.id ? updatedCli : c));
      return true;
    }
  };

  const handleDeleteClient = async (clientId: number) => {
    try {
      const res = await fetch(getApiUrl(`/clientes/${clientId}`), {
        method: 'DELETE'
      });
      if (res.ok) {
        setClients(prev => prev.filter(c => c.id !== clientId));
        return true;
      } else {
        const errData = await res.json();
        alert(`Error al eliminar cliente: ${errData.error || 'Error desconocido'}`);
        return false;
      }
    } catch (err: any) {
      console.error('Error al eliminar cliente:', err);
      setClients(prev => prev.filter(c => c.id !== clientId));
      return true;
    }
  };


  const handleAbrirCaja = async (usd: number, ves: number) => {
    try {
      const uKey = currentUser ? `u_${currentUser.id}` : 'guest';

      // 1. Send opening request to centralized server
      await postApiData('/cajas/abrir', {
        usd,
        ves,
        usuarioId: currentUser?.id,
        usuarioNombre: currentUser?.nombre,
        terminal: terminalName
      });

      // 2. Set active state and local cache
      setCajaAbierta(true);
      setMontoAperturaUsd(usd);
      setMontoAperturaVes(ves);
      setCajaVentasUsd(0);
      setCajaVentasVes(0);
      setCajaMovimientosUsd(0);
      setCajaMovimientosVes(0);

      // Reset shift metrics - ALL variables must be zeroed for a clean new session
      setShiftSales([]);
      setShiftAbonosUsd(0);
      setShiftEntradasUsd(0);
      setShiftEntradasVes(0);
      setShiftSalidasUsd(0);
      setShiftSalidasVes(0);
      setShiftDevolucionesUsd(0);
      setShiftDevolucionesVes(0);
      // Clear abonos list so previous session abonos don't show in new session
      setAbonos([]);
      localStorage.removeItem(`pos_shift_sales_${uKey}`);
      localStorage.removeItem(`pos_shift_abonos_${uKey}`);
      localStorage.removeItem(`pos_shift_entradas_${uKey}`);
      localStorage.removeItem(`pos_shift_entradas_ves_${uKey}`);
      localStorage.removeItem(`pos_shift_salidas_${uKey}`);
      localStorage.removeItem(`pos_shift_salidas_ves_${uKey}`);
      localStorage.removeItem(`pos_shift_devoluciones_${uKey}`);
      localStorage.removeItem(`pos_shift_devoluciones_ves_${uKey}`);
      localStorage.removeItem('pos_abonos');
      localStorage.removeItem('pos_shift_entradas_ves');
      localStorage.removeItem('pos_shift_salidas_ves');
      localStorage.removeItem('pos_movimientos_usd');
      localStorage.removeItem('pos_movimientos_ves');

      const openIso = getLocalISODateString();
      localStorage.setItem(`pos_caja_abierta_${uKey}`, 'true');
      if (currentUser?.id) {
        localStorage.setItem(`pos_caja_abierta_${currentUser.id}`, 'true');
        localStorage.setItem(`pos_caja_abierta_u_${currentUser.id}`, 'true');
        localStorage.setItem(`pos_apertura_usd_${currentUser.id}`, usd.toString());
        localStorage.setItem(`pos_apertura_ves_${currentUser.id}`, ves.toString());
        localStorage.setItem(`pos_apertura_fecha_${currentUser.id}`, openIso);
        localStorage.setItem(`pos_apertura_fecha_u_${currentUser.id}`, openIso);
      }
      localStorage.setItem('pos_caja_abierta', 'true');
      localStorage.setItem(`pos_apertura_usd_${uKey}`, usd.toString());
      localStorage.setItem('pos_apertura_usd', usd.toString());
      localStorage.setItem(`pos_apertura_ves_${uKey}`, ves.toString());
      localStorage.setItem('pos_apertura_ves', ves.toString());
      localStorage.setItem(`pos_ventas_usd_${uKey}`, '0');
      localStorage.setItem(`pos_ventas_ves_${uKey}`, '0');
      localStorage.setItem(`pos_movimientos_usd_${uKey}`, '0');
      localStorage.setItem(`pos_movimientos_ves_${uKey}`, '0');
      localStorage.setItem(`pos_apertura_fecha_${uKey}`, openIso);
      localStorage.setItem('pos_apertura_fecha', openIso);
    } catch (err) {
      console.error('Error al aperturar caja:', err);
    }
  };

  const handleCerrarCaja = async (
    realUsd: number,
    realVes: number,
    details?: CierreDetails
  ): Promise<CierreCaja> => {
    const uKey = currentUser ? `u_${currentUser.id}` : 'guest';
    const expectedUsd = montoAperturaUsd + cajaVentasUsd + cajaMovimientosUsd;
    const expectedVes = montoAperturaVes + cajaVentasVes + cajaMovimientosVes;

    // Calculate total cost of items sold during this shift
    const costoTotalUsd = shiftSales.reduce((acc, sale) => {
      return acc + (sale.items || []).reduce((itemAcc, item) => {
        return itemAcc + ((item.product.precio_costo_usd || 0) * item.qty);
      }, 0);
    }, 0);
    const ventaTotalUsd = details?.ventaTotalUsd ?? shiftSales.reduce((acc, s) => acc + s.totalUSD, 0);
    const utilidadUsd = Math.max(0, ventaTotalUsd - costoTotalUsd);

    const resolvedApertura = details?.fechaApertura ||
      (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_u_${currentUser.id}`) : null) ||
      (currentUser?.id ? localStorage.getItem(`pos_apertura_fecha_${currentUser.id}`) : null) ||
      localStorage.getItem(`pos_apertura_fecha_${uKey}`) ||
      localStorage.getItem('pos_apertura_fecha') ||
      getLocalISODateString();
    const resolvedCierre = details?.fechaCierre || getLocalISODateString();

    const newCierre: CierreCaja = {
      ...details,
      id: Date.now(),
      fecha: resolvedCierre,
      fechaCierre: resolvedCierre,
      fechaApertura: resolvedApertura,
      usuario: currentUser?.nombre || 'SISTEMA',
      usuarioId: currentUser?.id,
      terminal: terminalName,
      aperturaUsd: details?.aperturaUsd ?? montoAperturaUsd,
      aperturaVes: details?.aperturaVes ?? montoAperturaVes,
      realUsd,
      realVes,
      expectedVes: details?.expectedVes ?? expectedVes,
      costoTotalUsd: details?.costoTotalUsd ?? costoTotalUsd,
      utilidadUsd: details?.utilidadUsd ?? utilidadUsd,

      // Detailed cash registry metrics
      ventasEfectivoUsd: details?.ventasEfectivoUsd ?? cajaVentasUsd,
      ventasEfectivoVes: details?.ventasEfectivoVes ?? cajaVentasVes,
      abonoClientesUsd: details?.abonoClientesUsd ?? shiftAbonosUsd,
      abonoClientesVes: details?.abonoClientesVes ?? 0,
      entradaEfectivoUsd: details?.entradaEfectivoUsd ?? shiftEntradasUsd,
      entradaEfectivoVes: details?.entradaEfectivoVes ?? shiftEntradasVes,
      salidaEfectivoUsd: details?.salidaEfectivoUsd ?? shiftSalidasUsd,
      salidaEfectivoVes: details?.salidaEfectivoVes ?? shiftSalidasVes,
      devolucionEfectivoUsd: details?.devolucionEfectivoUsd ?? shiftDevolucionesUsd,
      devolucionEfectivoVes: details?.devolucionEfectivoVes ?? shiftDevolucionesVes,
      vueltosEntregadosUsd: details?.vueltosEntregadosUsd ?? 0,
      vueltosEntregadosVes: details?.vueltosEntregadosVes ?? 0,
      dineroEnCajaExpected: details?.dineroEnCajaExpected ?? expectedUsd,

      // Detailed sales metrics
      ventasTotalesUsd: details?.ventasTotalesUsd ?? shiftSales.reduce((acc, s) => acc + s.totalUSD, 0),
      descuentosUsd: details?.descuentosUsd ?? shiftSales.reduce((acc, s) => acc + s.descuento, 0),
      ventaBrutaUsd: details?.ventaBrutaUsd ?? (shiftSales.reduce((acc, s) => acc + s.totalUSD, 0) + shiftSales.reduce((acc, s) => acc + s.descuento, 0)),
      pagosEfectivoUsd: details?.pagosEfectivoUsd ?? 0,
      pagosEfectivoBsUsd: details?.pagosEfectivoBsUsd ?? 0,
      pagosEfectivoBsVes: details?.pagosEfectivoBsVes ?? 0,
      pagosBiopagoUsd: details?.pagosBiopagoUsd ?? 0,
      pagosBiopagoVes: details?.pagosBiopagoVes ?? 0,
      pagosPuntoUsd: details?.pagosPuntoUsd ?? 0,
      pagosPuntoVes: details?.pagosPuntoVes ?? 0,
      pagosPagoMovilUsd: details?.pagosPagoMovilUsd ?? 0,
      pagosPagoMovilVes: details?.pagosPagoMovilVes ?? 0,
      pagosTarjetaUsd: details?.pagosTarjetaUsd ?? 0,
      pagosCreditoUsd: details?.pagosCreditoUsd ?? 0,
      pagosPuntosUsd: details?.pagosPuntosUsd ?? 0,
      devolucionVentasUsd: details?.devolucionVentasUsd ?? 0,
      devolucionVentasVes: details?.devolucionVentasVes ?? 0,
      ventaTotalUsd,
    };

    setCierres(prev => [...prev, newCierre]);

    setCajaAbierta(false);
    setMontoAperturaUsd(0);
    setMontoAperturaVes(0);
    setCajaVentasUsd(0);
    setCajaVentasVes(0);
    setCajaMovimientosUsd(0);
    setCajaMovimientosVes(0);

    // Clear active shift logs for this user
    setShiftSales([]);
    setShiftAbonosUsd(0);
    setShiftEntradasUsd(0);
    setShiftEntradasVes(0);
    setShiftSalidasUsd(0);
    setShiftSalidasVes(0);
    setShiftDevolucionesUsd(0);
    setShiftDevolucionesVes(0);
    // Clear abonos list so it doesn't carry over to next session
    setAbonos([]);
    localStorage.removeItem(`pos_shift_sales_${uKey}`);
    localStorage.removeItem(`pos_shift_abonos_${uKey}`);
    localStorage.removeItem(`pos_shift_entradas_${uKey}`);
    localStorage.removeItem(`pos_shift_entradas_ves_${uKey}`);
    localStorage.removeItem(`pos_shift_salidas_${uKey}`);
    localStorage.removeItem(`pos_shift_salidas_ves_${uKey}`);
    localStorage.removeItem(`pos_shift_devoluciones_${uKey}`);
    localStorage.removeItem(`pos_shift_devoluciones_ves_${uKey}`);
    localStorage.removeItem('pos_abonos');

    localStorage.removeItem(`pos_caja_abierta_${uKey}`);
    localStorage.removeItem(`pos_apertura_usd_${uKey}`);
    localStorage.removeItem(`pos_apertura_ves_${uKey}`);
    localStorage.removeItem(`pos_ventas_usd_${uKey}`);
    localStorage.removeItem(`pos_ventas_ves_${uKey}`);
    localStorage.removeItem(`pos_movimientos_usd_${uKey}`);
    localStorage.removeItem(`pos_movimientos_ves_${uKey}`);
    localStorage.removeItem(`pos_apertura_fecha_${uKey}`);

    if (currentUser?.id) {
      localStorage.removeItem(`pos_caja_abierta_${currentUser.id}`);
      localStorage.removeItem(`pos_caja_abierta_u_${currentUser.id}`);
      localStorage.removeItem(`pos_apertura_usd_${currentUser.id}`);
      localStorage.removeItem(`pos_apertura_ves_${currentUser.id}`);
      localStorage.removeItem(`pos_apertura_fecha_${currentUser.id}`);
      localStorage.removeItem(`pos_apertura_fecha_u_${currentUser.id}`);
    }

    // Clear legacy global keys
    localStorage.removeItem('pos_caja_abierta');
    localStorage.removeItem('pos_apertura_usd');
    localStorage.removeItem('pos_apertura_ves');
    localStorage.removeItem('pos_ventas_usd');
    localStorage.removeItem('pos_ventas_ves');
    localStorage.removeItem('pos_movimientos_usd');
    localStorage.removeItem('pos_movimientos_ves');
    localStorage.removeItem('pos_apertura_fecha');
    localStorage.removeItem('pos_inventory_filters');
    sessionStorage.removeItem('pos_inventory_search_term');

    await postApiData('/cajas/cerrar', newCierre);
    setCurrentUser(null);
    return newCierre;
  };


  const handleRegisterCajaMovement = async (
    type: 'Entrada' | 'Salida' | 'Devolucion',
    description: string,
    usd: number,
    ves: number,
    metodoPago: string = 'EFECTIVO',
    comisionVes: number = 0,
    comisionUsd: number = 0
  ) => {
    const isDigitalAdvance = description.includes('[VENTA EFECTIVO] Cobro Digital') || (metodoPago !== 'EFECTIVO' && metodoPago !== 'EFECTIVO$' && metodoPago !== 'EFECTIVOBS');
    const mult = type === 'Entrada' ? 1 : -1;
    const nextUsd = cajaMovimientosUsd + usd * mult;
    const nextVes = cajaMovimientosVes + ves * mult;
    setCajaMovimientosUsd(nextUsd);
    setCajaMovimientosVes(nextVes);
    localStorage.setItem('pos_movimientos_usd', nextUsd.toString());
    localStorage.setItem('pos_movimientos_ves', nextVes.toString());

    // Track shift statistics
    if (type === 'Entrada') {
      if (description.startsWith('Abono')) {
        if (usd > 0) setShiftAbonosUsd(prev => prev + usd);
      } else if (!isDigitalAdvance) {
        setShiftEntradasUsd(prev => prev + usd);
        setShiftEntradasVes(prev => prev + ves);
      }
    } else if (type === 'Salida') {
      setShiftSalidasUsd(prev => prev + usd);
      setShiftSalidasVes(prev => prev + ves);
    } else if (type === 'Devolucion') {
      if (usd > 0) {
        setShiftDevolucionesUsd(prev => {
          const next = prev + usd;
          localStorage.setItem('pos_shift_devoluciones', next.toString());
          return next;
        });
      }
      if (ves > 0) {
        setShiftDevolucionesVes(prev => {
          const next = prev + ves;
          localStorage.setItem('pos_shift_devoluciones_ves', next.toString());
          return next;
        });
      }
    }

    await postApiData('/cajas/movimiento', {
      tipo: type,
      descripcion: description,
      usd,
      ves,
      terminal: terminalName,
      usuarioId: currentUser?.id,
      usuarioNombre: currentUser?.nombre,
      metodo_pago: metodoPago,
      comision_ves: comisionVes,
      comision_usd: comisionUsd
    });
  };

  // Refresco silencioso completo en vivo tras recuperación de PostgreSQL (reemplaza CONT- por FAC- sin F5)
  const refreshLiveDataAfterRecovery = () => {
    fetchLastInvoice();
    fetch(getApiUrl('/sales'))
      .then(r => r.ok ? r.json() : null)
      .then(freshSales => {
        if (Array.isArray(freshSales)) {
          setSales(freshSales);
          // Reconciliar también shiftSales reemplazando facturas provisionales CONT- por su FAC- definitiva
          const byUuid = new Map<string, any>();
          for (const fs of freshSales) {
            if (fs?.client_uuid) byUuid.set(fs.client_uuid, fs);
          }
          if (byUuid.size > 0) {
            setShiftSales(prev => prev.map(s => {
              const match = s.client_uuid ? byUuid.get(s.client_uuid) : null;
              return match ? { ...s, id: match.id ?? s.id, factura_nro: match.factura_nro, offlineQueued: false } : s;
            }));
          }
        }
      })
      .catch(() => { });
    fetch(getApiUrl('/productos'))
      .then(r => r.ok ? r.json() : null)
      .then(freshProds => { if (Array.isArray(freshProds)) setProducts(freshProds.map(cleanProductObject)); })
      .catch(() => { });
    fetch(getApiUrl('/abonos'))
      .then(r => r.ok ? r.json() : null)
      .then(freshAbonos => { if (Array.isArray(freshAbonos)) setAbonos(freshAbonos); })
      .catch(() => { });
    fetch(getApiUrl('/clientes'))
      .then(r => r.ok ? r.json() : null)
      .then(freshClients => { if (Array.isArray(freshClients)) setClients(freshClients); })
      .catch(() => { });
  };
  refreshLiveDataAfterRecoveryRef.current = refreshLiveDataAfterRecovery;

  // Worker de Sincronización Offline-First (Store-and-Forward)
  const syncPendingSalesNow = async (triggerDbRecovery = false, isManualClick = false): Promise<{
    synced: boolean;
    remainingLocal: number;
    remainingServer: number;
    dbConnected: boolean;
  }> => {
    if (isSyncingOfflineRef.current) {
      return {
        synced: getPendingSalesCount() === 0 && backendPendingTxCount === 0 && backendDbConnected,
        remainingLocal: getPendingSalesCount(),
        remainingServer: backendPendingTxCount,
        dbConnected: backendDbConnected
      };
    }

    isSyncingOfflineRef.current = true;
    setIsSyncingOfflineQueue(true);
    const wasDisconnected = !backendDbConnected || backendPendingTxCount > 0;
    let currentDbConnected = backendDbConnected;
    let currentServerPending = backendPendingTxCount;
    let serverProcessedCount = 0;
    let serviceAccessDenied = false;
    let detectedPgService: string | null = null;

    try {
      // 1. Si se solicitó recuperación o la BD del servidor figura degradada/con cola WAL, disparar auto-recuperación
      if (triggerDbRecovery || !currentDbConnected || currentServerPending > 0) {
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 20000);
          const recRes = await fetch(getApiUrl('/system/db-recover'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal
          });
          clearTimeout(t);
          if (recRes.ok) {
            const recData = await recRes.json();
            currentDbConnected = Boolean(recData.dbConnected);
            currentServerPending = Number(recData.pendingTxCount ?? recData.remaining ?? 0);
            serverProcessedCount = Number(recData.processed || 0);
            serviceAccessDenied = Boolean(recData.serviceAccessDenied);
            detectedPgService = recData.detectedPgService || null;
            prevDbConnectedRef.current = currentDbConnected;
            prevBackendPendingRef.current = currentServerPending;
            setBackendDbConnected(currentDbConnected);
            setBackendPendingTxCount(currentServerPending);
          }
        } catch (_) {
          // Servidor temporalmente inaccesible; seguiremos reintentando en el próximo ciclo
        }
      }

      // 2. Drenar cola local del navegador en estricto orden cronológico (idempotente vía client_uuid)
      const queue = getPendingSalesQueue();
      let anySynced = false;
      for (const entry of queue) {
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 12000);
          const res = await fetch(getApiUrl('/sales'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(entry.sale),
            signal: ctrl.signal
          });
          clearTimeout(t);

          if (res.ok) {
            const saved = await res.json();
            removePendingSale(entry.client_uuid);
            anySynced = true;
            if (saved?.queued) {
              currentServerPending += 1;
              setBackendPendingTxCount(currentServerPending);
              setBackendDbConnected(false);
              currentDbConnected = false;
            } else if (saved?.factura_nro) {
              // Actualizar la factura provisional CONT- por el correlativo definitivo de PostgreSQL
              setSales(prev => prev.map(s =>
                s.client_uuid === entry.client_uuid
                  ? { ...s, id: saved.id ?? s.id, factura_nro: saved.factura_nro, offlineQueued: false }
                  : s
              ));
              setShiftSales(prev => prev.map(s =>
                s.client_uuid === entry.client_uuid
                  ? { ...s, id: saved.id ?? s.id, factura_nro: saved.factura_nro, offlineQueued: false }
                  : s
              ));
            }
          } else {
            const errData = await res.json().catch(() => ({} as any));
            const errMsg = errData?.error || `HTTP ${res.status}`;
            if (res.status === 400 || errData?.validationError) {
              // Error permanente de validación o desbordamiento numérico: retirar de la cola para no bloquear cierres
              console.warn(`⚠️ [OfflineQueue] Venta ${entry.client_uuid} descartada por validación permanente (${errMsg})`);
              removePendingSale(entry.client_uuid);
            } else {
              markPendingSaleAttempt(entry.client_uuid, errMsg);
              break;
            }
          }
        } catch (netErr: any) {
          markPendingSaleAttempt(entry.client_uuid, netErr?.message || 'Error de red');
          break;
        }
      }

      const remainingLocal = getPendingSalesCount();
      setPendingLocalSalesCount(remainingLocal);
      const justRecovered = currentDbConnected && (wasDisconnected || anySynced || serverProcessedCount > 0);
      if (justRecovered) {
        refreshLiveDataAfterRecovery();
      }

      if (isManualClick) {
        const totalRem = remainingLocal + currentServerPending;
        if (currentDbConnected && totalRem === 0) {
          showAlert(
            `✅ ¡Conexión con PostgreSQL restablecida!\n\nLas ventas en respaldo local fueron sincronizadas exitosamente sin duplicados.`,
            'Base de Datos Recuperada',
            'success'
          );
        } else if (!currentDbConnected && serviceAccessDenied) {
          showAlert(
            `⚠️ El servicio de base de datos (${detectedPgService || 'PostgreSQL'}) está detenido y Windows requiere permisos de Administrador para iniciarlo automáticamente.\n\n` +
            `• Tus ${totalRem} venta(s) están 100% seguras en disco (pending_tx.jsonl).\n` +
            `• En producción (instalado como servicio de Windows), el sistema lo inicia solo. Aquí en modo desarrollo, inicia "${detectedPgService || 'PostgreSQL'}" desde services.msc y todo subirá automáticamente en segundos.`,
            'Permisos de Windows Requeridos',
            'warning'
          );
        } else if (!currentDbConnected) {
          showAlert(
            `⏳ PostgreSQL aún no responde. Tus ${totalRem} venta(s) siguen 100% seguras en respaldo local y el sistema seguirá reintentando automáticamente cada 10 segundos.`,
            'Reconectando con PostgreSQL...',
            'info'
          );
        }
      }

      return {
        synced: remainingLocal === 0 && currentServerPending === 0 && currentDbConnected,
        remainingLocal,
        remainingServer: currentServerPending,
        dbConnected: currentDbConnected
      };
    } finally {
      isSyncingOfflineRef.current = false;
      setIsSyncingOfflineQueue(false);
    }
  };

  useEffect(() => {
    // Reintento automático cada 8 segundos si hay ventas en respaldo local o si la BD está recuperándose
    const workerTimer = setInterval(() => {
      if (getPendingSalesCount() > 0 || backendPendingTxCount > 0 || !backendDbConnected) {
        syncPendingSalesNow(!backendDbConnected || backendPendingTxCount > 0);
      }
    }, 8000);

    const handleOnline = () => {
      syncPendingSalesNow(true);
    };
    window.addEventListener('online', handleOnline);

    // Intento inmediato al montar si quedaron ventas pendientes de una sesión previa
    if (getPendingSalesCount() > 0) {
      setTimeout(() => syncPendingSalesNow(true), 2500);
    }

    return () => {
      clearInterval(workerTimer);
      window.removeEventListener('online', handleOnline);
    };
  }, [backendPendingTxCount, backendDbConnected]);

  const handleRegisterSale = async (sale: {
    factura_nro: string;
    client: Client;
    items: SaleItem[];
    subtotal: number;
    descuento: number;
    totalUSD: number;
    totalVES: number;
    pagos: Payment[];
    vueltoUSD: number;
    vueltoVES: number;
  }) => {
    const isDev = sale.factura_nro.startsWith('DEV-');
    const clientUuid = generateClientUuid();
    const provisionalFactura = isDev
      ? sale.factura_nro
      : (sale.factura_nro && sale.factura_nro.startsWith('CONT-')
        ? sale.factura_nro
        : `CONT-${String(Date.now()).slice(-6)}`);

    const tempSaleObj: Sale & { client_uuid: string } = {
      ...sale,
      factura_nro: sale.factura_nro || provisionalFactura,
      fecha: getLocalISODateString(),
      usuario: currentUser?.nombre || 'SISTEMA',
      terminal: terminalName,
      client_uuid: clientUuid
    };

    // 1. PERSISTENCIA LOCAL PRIMERO (Offline-First): resguardar en localStorage antes de intentar enviar al backend
    enqueuePendingSale({ ...tempSaleObj, factura_nro: provisionalFactura, offlineQueued: true });
    setPendingLocalSalesCount(getPendingSalesCount());

    // 2. Intentar envío inmediato al backend (con timeout de 12s para nunca congelar la caja)
    let saved: any = null;
    let stayedInLocalContingency = false;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(getApiUrl('/sales'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tempSaleObj),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        saved = await res.json();
        // Confirmada por PostgreSQL (200) o resguardada en WAL disco del servidor (202): eliminar de cola del navegador
        removePendingSale(clientUuid);
        setPendingLocalSalesCount(getPendingSalesCount());
        if (saved?.queued) {
          setBackendDbConnected(false);
          setBackendPendingTxCount(prev => prev + 1);
        } else {
          setBackendDbConnected(true);
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        const errMsg = errData.error || `Error HTTP ${res.status} al guardar la venta en el servidor.`;
        // Si es error de validación de negocio (HTTP 400, ej: Crédito insuficiente), cancelar y avisar al cajero
        if (res.status === 400 || errData.validationError) {
          removePendingSale(clientUuid);
          setPendingLocalSalesCount(getPendingSalesCount());
          console.error('❌ Validación rechazada por servidor:', errMsg);
          throw new Error(errMsg);
        }
        // Error 5xx / timeout de servidor o BD: dejar en cola local de contingencia sin bloquear al cajero
        markPendingSaleAttempt(clientUuid, errMsg);
        stayedInLocalContingency = true;
        setBackendDbConnected(false);
        console.warn('⚠️ [Contingencia] Servidor respondió con error temporal. Venta resguardada en localStorage:', errMsg);
      }
    } catch (err: any) {
      // Si fue un error de validación lanzado arriba, propagarlo al cajero
      if (err?.message && (err.message.includes('Crédito insuficiente') || err.message.includes('No se puede otorgar crédito'))) {
        throw err;
      }
      // Caída de red / servidor Node apagado / timeout: dejar a salvo en localStorage y permitir imprimir ticket
      markPendingSaleAttempt(clientUuid, err?.message || 'Sin conexión');
      stayedInLocalContingency = true;
      setBackendDbConnected(false);
      console.warn('⚠️ [Contingencia] Sin conexión al servidor. Venta resguardada en cola local para subida automática:', err?.message || err);
    }

    const confirmedSale: Sale = {
      ...tempSaleObj,
      factura_nro: (saved && saved.factura_nro) ? saved.factura_nro : provisionalFactura,
      id: saved?.id ?? Date.now(),
      client_uuid: clientUuid,
      offlineQueued: stayedInLocalContingency || Boolean(saved?.queued)
    };

    // 2. ONLY ONCE SERVER CONFIRMED: Update local inventory and Kardex
    setProducts(prevProds => {
      let updated = [...prevProds];
      for (const item of sale.items) {
        const prod = item.product;
        const rawQty = Math.abs(item.qty);
        const cleanQty = prod?.a_granel ? rawQty : Math.round(rawQty);
        const isCombo = !!prod?.es_combo;

        if (isCombo && prod?.receta_items && prod.receta_items.length > 0) {
          // Descontar cada componente en el inventario local y registrar en Kardex
          for (const comp of prod.receta_items) {
            const compQtyPerCombo = comp.cantidad || 1;
            const totalCompQty = compQtyPerCombo * cleanQty;
            const compDelta = isDev ? totalCompQty : -totalCompQty;

            const cIdx = updated.findIndex(p => p.id === comp.producto_hijo_id || p.barcode === comp.barcode);
            if (cIdx >= 0) {
              const cp = updated[cIdx];
              const nextCompStock = Math.max(0, cp.stock_actual + compDelta);
              updated[cIdx] = { ...cp, stock_actual: nextCompStock };

              const compMov: InventoryMovement = {
                id: Math.random(),
                date: getLocalISODateString(),
                productCode: cp.barcode,
                productDescription: cp.description,
                type: isDev ? 'Devolución' : 'Venta',
                qty: compDelta,
                stock_anterior: cp.stock_actual,
                stock_posterior: nextCompStock,
                motivo: isDev
                  ? `Devolución Combo: ${prod.description} (${totalCompQty}x ${cp.description}) [${confirmedSale.factura_nro}]`
                  : `Venta Combo: ${prod.description} (${totalCompQty}x ${cp.description}) [${confirmedSale.factura_nro}]`,
                usuario: currentUser?.nombre || 'SISTEMA'
              };
              setMovements(prev => [...prev, compMov]);
            }
          }

          // Registrar movimiento del combo padre en Kardex
          const pIdx = updated.findIndex(p => p.id === prod?.id || p.barcode === prod?.barcode);
          if (pIdx >= 0) {
            const p = updated[pIdx];
            const parentMov: InventoryMovement = {
              id: Math.random(),
              date: getLocalISODateString(),
              productCode: p.barcode,
              productDescription: p.description,
              type: isDev ? 'Devolución' : 'Venta',
              qty: isDev ? cleanQty : -cleanQty,
              stock_anterior: p.stock_actual,
              stock_posterior: Math.max(0, p.stock_actual + (isDev ? cleanQty : -cleanQty)),
              motivo: isDev ? `Devolución Facturada: ${confirmedSale.factura_nro} (Combo ${cleanQty} uds)` : `Venta Facturada: ${confirmedSale.factura_nro} (Combo ${cleanQty} uds)`,
              usuario: currentUser?.nombre || 'SISTEMA'
            };
            setMovements(prev => [...prev, parentMov]);
          }
        } else {
          // Producto estándar no combo
          const pIdx = updated.findIndex(p => (p.id === prod?.id || p.barcode === prod?.barcode));
          if (pIdx >= 0) {
            const p = updated[pIdx];
            const stockDelta = isDev ? cleanQty : -cleanQty;
            let nextStock = p.stock_actual + stockDelta;
            if (!p.a_granel) nextStock = Math.round(nextStock);
            nextStock = Math.max(0, nextStock);
            updated[pIdx] = { ...p, stock_actual: nextStock };

            const newMov: InventoryMovement = {
              id: Math.random(),
              date: getLocalISODateString(),
              productCode: p.barcode,
              productDescription: p.description,
              type: isDev ? 'Devolución' : 'Venta',
              qty: stockDelta,
              stock_anterior: p.stock_actual,
              stock_posterior: nextStock,
              motivo: isDev ? `Devolución Facturada: ${confirmedSale.factura_nro}` : `Venta Facturada: ${confirmedSale.factura_nro}`,
              usuario: currentUser?.nombre || 'SISTEMA'
            };
            setMovements(prev => [...prev, newMov]);
          }
        }
      }
      return updated;
    });

    // Si la venta incluyó algún producto Combo, sincronizar catálogo y kardex desde el servidor
    const hasComboSold = sale.items.some(i => i.product?.es_combo);
    if (hasComboSold) {
      fetch(getApiUrl('/productos'))
        .then(r => r.ok ? r.json() : null)
        .then(freshProds => {
          if (Array.isArray(freshProds)) {
            setProducts(freshProds.map(cleanProductObject));
          }
        })
        .catch(() => { });

      fetch(getApiUrl('/movements'))
        .then(r => r.ok ? r.json() : null)
        .then(freshMovs => {
          if (Array.isArray(freshMovs)) {
            setMovements(freshMovs);
          }
        })
        .catch(() => { });
    }

    // 3. Increment/Decrement client pending balance if Credit was used
    const creditPayment = sale.pagos?.find(p => p.metodo === 'CreditoCliente');
    if (creditPayment && creditPayment.montoUSD !== 0) {
      setClients(prevClients =>
        prevClients.map(c => {
          if (c.id === sale.client?.id || c.cedula_rif === sale.client?.cedula_rif) {
            const nextSaldo = Math.max(0, (c.saldo_pendiente || 0) + creditPayment.montoUSD);
            const nextCredito = Math.min(c.limite_credito || 0, Math.max(0, c.credito_disponible - creditPayment.montoUSD));
            return {
              ...c,
              saldo_pendiente: nextSaldo,
              credito_disponible: nextCredito
            };
          }
          return c;
        })
      );
    }

    // 4. Update sales list and shift sales with the CONFIRMED sale (purging any pending/phantom items)
    setSales(prev => [...prev.filter(s => s.factura_nro !== 'FAC-PENDIENTE'), confirmedSale]);
    setShiftSales(prev => [...prev.filter(s => s.factura_nro !== 'FAC-PENDIENTE'), confirmedSale]);

    // 5. Increment cash drawer counters
    let cashUSDReceived = 0;
    let cashVESReceived = 0;
    sale.pagos.forEach(p => {
      const m = (p.metodo || '').toLowerCase().trim();
      if (m === 'efectivo$' || m.includes('efectivo$') || m.includes('efectivousd') || (m.includes('efectivo') && !m.includes('bs'))) {
        cashUSDReceived += (p.montoUSD || p.monto || 0);
      }
      if (m === 'efectivobs' || m.includes('efectivobs') || (m.includes('efectivo') && m.includes('bs'))) {
        cashVESReceived += (p.montoVES || p.monto || 0);
      }
    });

    const nextVentasUsd = cajaVentasUsd + cashUSDReceived - sale.vueltoUSD;
    const nextVentasVes = cajaVentasVes + cashVESReceived - sale.vueltoVES;
    setCajaVentasUsd(nextVentasUsd);
    setCajaVentasVes(nextVentasVes);
    localStorage.setItem('pos_ventas_usd', nextVentasUsd.toString());
    localStorage.setItem('pos_ventas_ves', nextVentasVes.toString());

    fetchLastInvoice();
    return confirmedSale;
  };

  const confirmLogoutUser = () => {
    sessionStorage.removeItem('pos_inventory_search_term');
    sessionStorage.removeItem('pos_caja_search_term');
    try {
      localStorage.removeItem('pos_inventory_filters');
      localStorage.removeItem('pos_paused_product_draft');
      window.dispatchEvent(new Event('pos_paused_draft_changed'));
    } catch (_) { }
    setCurrentUser(null);
    setActiveTab('caja');
  };

  const handleLogout = () => {
    if (cajaAbierta) {
      setShowLogoutConfirm(true);
      return;
    }
    confirmLogoutUser();
  };

  // Periodic active session heartbeat (every 20 seconds) while user is logged in
  useEffect(() => {
    if (!currentUser) return;

    const sendHeartbeat = async () => {
      try {
        const res = await fetch(getApiUrl('/users/heartbeat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUser.id,
            username: currentUser.usuario,
            terminal: terminalName
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.sessionClosed && currentUser) {
            console.warn('[Heartbeat] Cierre de sesión remoto detectado. Expulsando usuario.');
            const uKey = `u_${currentUser.id}`;
            localStorage.removeItem(`pos_caja_abierta_${uKey}`);
            localStorage.removeItem(`pos_apertura_usd_${uKey}`);
            localStorage.removeItem(`pos_apertura_ves_${uKey}`);
            localStorage.removeItem(`pos_ventas_usd_${uKey}`);
            localStorage.removeItem(`pos_ventas_ves_${uKey}`);
            localStorage.removeItem(`pos_movimientos_usd_${uKey}`);
            localStorage.removeItem(`pos_movimientos_ves_${uKey}`);
            localStorage.removeItem(`pos_apertura_fecha_${uKey}`);
            localStorage.removeItem('pos_inventory_filters');
            sessionStorage.removeItem('pos_inventory_search_term');
            setCajaAbierta(false);
            setSessionNotice(data.message || '⚠️ Su sesión ha sido finalizada remotamente. Inicie sesión nuevamente.');
            setCurrentUser(null);
          }
        }
      } catch (_) { }
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 5000);
    return () => clearInterval(interval);
  }, [currentUser, terminalName, lanIP, dbMode]);

  // User activity tracker for auto-resetting temporary module filters (e.g. Inventario) after 1 hour of inactivity
  useEffect(() => {
    let lastUpdate = Date.now();
    const handleGlobalActivity = () => {
      const now = Date.now();
      if (now - lastUpdate > 30000) {
        lastUpdate = now;
        try {
          const raw = localStorage.getItem('pos_inventory_filters');
          if (raw) {
            const parsed = JSON.parse(raw);
            parsed.lastActivity = now;
            localStorage.setItem('pos_inventory_filters', JSON.stringify(parsed));
          }
        } catch (_) { }
      }
    };

    window.addEventListener('mousemove', handleGlobalActivity);
    window.addEventListener('keydown', handleGlobalActivity);
    window.addEventListener('click', handleGlobalActivity);

    // Check every minute if 1 hour has elapsed with no activity
    const checkInactivity = setInterval(() => {
      try {
        const raw = localStorage.getItem('pos_inventory_filters');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.lastActivity && (Date.now() - parsed.lastActivity) > 60 * 60 * 1000) {
            localStorage.removeItem('pos_inventory_filters');
            sessionStorage.removeItem('pos_inventory_search_term');
          }
        }
      } catch (_) { }
    }, 60000);

    return () => {
      window.removeEventListener('mousemove', handleGlobalActivity);
      window.removeEventListener('keydown', handleGlobalActivity);
      window.removeEventListener('click', handleGlobalActivity);
      clearInterval(checkInactivity);
    };
  }, []);

  // --- PROVEEDORES & COMPRAS & CXP HANDLERS ---
  const handleAddProveedor = async (newProv: Proveedor) => {
    try {
      const res = await fetch(getApiUrl('/proveedores'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProv)
      });
      if (res.ok) {
        const saved = await res.json();
        setProveedores(prev => [saved, ...prev.filter(p => p.id !== saved.id)]);
        return saved;
      }
    } catch (e) {
      console.error('Error al agregar proveedor:', e);
    }
    return null;
  };

  const handleUpdateProveedor = async (updatedProv: Proveedor) => {
    try {
      const res = await fetch(getApiUrl(`/proveedores/${updatedProv.id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedProv)
      });
      if (res.ok) {
        const saved = await res.json();
        setProveedores(prev => prev.map(p => p.id === saved.id ? saved : p));
        return true;
      }
    } catch (e) {
      console.error('Error al actualizar proveedor:', e);
    }
    return false;
  };

  const handleDeleteProveedor = async (id: number) => {
    try {
      const res = await fetch(getApiUrl(`/proveedores/${id}`), {
        method: 'DELETE'
      });
      if (res.ok) {
        setProveedores(prev => prev.filter(p => p.id !== id));
        return true;
      }
    } catch (e) {
      console.error('Error al eliminar proveedor:', e);
    }
    return false;
  };

  const handleAddCompra = async (newCompra: any) => {
    try {
      const res = await fetch(getApiUrl('/compras'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newCompra)
      });
      if (res.ok) {
        const saved = await res.json();
        setCompras(prev => [saved, ...prev]);

        // Refresh products to get updated stock and costs
        try {
          const pRes = await fetch(getApiUrl('/productos'));
          if (pRes.ok) {
            const pData = await pRes.json();
            setProducts(pData.map(cleanProductObject));
          }
        } catch (_) { }

        // Refresh movements
        try {
          const mRes = await fetch(getApiUrl('/movements'));
          if (mRes.ok) setMovements(await mRes.json());
        } catch (_) { }

        // Refresh proveedores to update debt
        try {
          const provRes = await fetch(getApiUrl('/proveedores'));
          if (provRes.ok) setProveedores(await provRes.json());
        } catch (_) { }

        return saved;
      } else {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Error ${res.status} al guardar compra en el servidor.`);
      }
    } catch (e: any) {
      console.error('Error al registrar compra:', e);
      throw e;
    }
  };

  const handleAddPagoProveedor = async (newPago: any) => {
    try {
      const res = await fetch(getApiUrl('/cxp/abonos'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPago)
      });
      if (res.ok) {
        const saved = await res.json();
        setPagosProveedores(prev => [saved, ...prev]);

        // Refresh proveedores and compras
        try {
          const [provRes, compRes] = await Promise.all([
            fetch(getApiUrl('/proveedores')),
            fetch(getApiUrl('/compras'))
          ]);
          if (provRes.ok) setProveedores(await provRes.json());
          if (compRes.ok) setCompras(await compRes.json());
        } catch (_) { }

        return true;
      }
    } catch (e) {
      console.error('Error al registrar pago a proveedor:', e);
    }
    return false;
  };

  const handleAddCotizacion = async (newCot: any) => {
    try {
      const res = await fetch(getApiUrl('/cotizaciones-proveedores'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newCot)
      });
      if (res.ok) {
        const saved = await res.json();
        // Refresh full list from server to guarantee proper joins
        try {
          const cRes = await fetch(getApiUrl('/cotizaciones-proveedores'));
          if (cRes.ok) {
            setCotizacionesProveedores(await cRes.json());
            return true;
          }
        } catch (_) { }
        setCotizacionesProveedores(prev => [saved, ...prev]);
        return true;
      }
    } catch (e) {
      console.error('Error al registrar cotización:', e);
    }
    return false;
  };

  const handleDeleteCotizacion = async (id: number) => {
    try {
      const res = await fetch(getApiUrl(`/cotizaciones-proveedores/${id}`), {
        method: 'DELETE'
      });
      if (res.ok) {
        setCotizacionesProveedores(prev => prev.filter(c => c.id !== id));
        return true;
      }
    } catch (e) {
      console.error('Error al eliminar cotización:', e);
    }
    return false;
  };

  const handleRefreshProveedoresData = async () => {
    try {
      const [provRes, compRes, pagosRes, cotRes] = await Promise.all([
        fetch(getApiUrl('/proveedores')),
        fetch(getApiUrl('/compras')),
        fetch(getApiUrl('/cxp/pagos')),
        fetch(getApiUrl('/cotizaciones-proveedores'))
      ]);
      if (provRes.ok) setProveedores(await provRes.json());
      if (compRes.ok) setCompras(await compRes.json());
      if (pagosRes.ok) setPagosProveedores(await pagosRes.json());
      if (cotRes.ok) setCotizacionesProveedores(await cotRes.json());
    } catch (_) { }
  };

  const hasModulePermission = (modulo: string, accion: 'ver' | 'crear' | 'editar' | 'eliminar' = 'ver') => {
    if (!currentUser) return false;
    const isUserAdmin = currentUser.rol?.toLowerCase() === 'administrador' || currentUser.rol?.toLowerCase() === 'admin';
    if (isUserAdmin) return true;
    if (!currentUser.permisos) return false;
    return !!currentUser.permisos[modulo]?.[accion];
  };

  const [reprintCurrency, setReprintCurrency] = useState<'USD' | 'VES'>('USD');
  const [whatsappReprintPhone, setWhatsappReprintPhone] = useState('');
  const [isSendingReprintWhatsApp, setIsSendingReprintWhatsApp] = useState(false);

  const handleReprint = (sale: Sale) => {
    setReprintCurrency(companyConfig?.moneda_ticket_default || 'USD');
    setWhatsappReprintPhone(sale.client?.telefono || (sale as any)?.cliente_telefono || '');
    setReprintSale(sale);
  };

  const [showLicenseModalManually, setShowLicenseModalManually] = useState(false);

  useEffect(() => {
    const handleGlobalEscapeAndShortcuts = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showLogoutConfirm) {
          e.preventDefault();
          e.stopPropagation();
          setShowLogoutConfirm(false);
        } else if (showMasterPassModal) {
          e.preventDefault();
          e.stopPropagation();
          setShowMasterPassModal(false);
        } else if (showManualAccesoModal) {
          e.preventDefault();
          e.stopPropagation();
          setShowManualAccesoModal(false);
        } else if (showThemeModal) {
          e.preventDefault();
          e.stopPropagation();
          setShowThemeModal(false);
        } else if (reprintSale) {
          e.preventDefault();
          e.stopPropagation();
          setReprintSale(null);
        } else if (showLicenseModalManually) {
          e.preventDefault();
          e.stopPropagation();
          setShowLicenseModalManually(false);
        }
      } else if (e.key === 'F9') {
        e.preventDefault();
        setShowLicenseModalManually(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalEscapeAndShortcuts, true);
    return () => window.removeEventListener('keydown', handleGlobalEscapeAndShortcuts, true);
  }, [showLogoutConfirm, showMasterPassModal, showManualAccesoModal, showThemeModal, reprintSale, showLicenseModalManually]);

  // Render Mobile Executive App directly if on mobile device or ?mode=mobile (solo si tiene permiso movil)
  if (isMobileMode && hasModulePermission('movil', 'ver')) {
    return (
      <Suspense fallback={<div className="flex items-center justify-center min-h-screen bg-slate-950 text-white"><div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin"></div></div>}>
        <MobileApp
          onSwitchToDesktop={() => setIsMobileMode(false)}
          products={products}
          clients={clients}
          companyConfig={companyConfig}
          tasaDia={tasaDia}
          tasaVuelto={tasaVuelto}
          currentUser={currentUser}
          cajaAbierta={cajaAbierta}
          montoAperturaUsd={montoAperturaUsd}
          montoAperturaVes={montoAperturaVes}
          onAbrirCaja={handleAbrirCaja}
          onRegisterSale={handleRegisterSale}
          onAddClient={handleAddClient}
        />
      </Suspense>
    );
  }

  const isLicenseBlocking = licenseStatus && !licenseStatus.isValid;

  if (isLicenseBlocking || showLicenseModalManually) {
    return (
      <Suspense fallback={<div className="flex items-center justify-center min-h-screen bg-slate-950 text-white"><div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin"></div></div>}>
        <LicenciaModal
          licenseStatus={licenseStatus}
          onLicenseActivated={fetchLicenseStatus}
          getApiUrl={getApiUrl}
          onClose={isLicenseBlocking ? undefined : () => setShowLicenseModalManually(false)}
        />
      </Suspense>
    );
  }

  if (!currentUser) {
    return (
      <LoginTerminal
        onLoginSuccess={(user) => {
          setSessionNotice('');
          sessionStartRef.current = Date.now();
          localStorage.removeItem('pos_inventory_filters');
          sessionStorage.removeItem('pos_inventory_search_term');
          // Sanitize local cart so any mismatched products from previous database don't crash POS
          try {
            const rawCart = localStorage.getItem('pos_current_cart');
            if (rawCart) {
              const pCart = JSON.parse(rawCart);
              if (!Array.isArray(pCart) || pCart.some((it: any) => !it || !it.product || typeof it.product !== 'object')) {
                localStorage.removeItem('pos_current_cart');
              }
            }
          } catch (_) {
            localStorage.removeItem('pos_current_cart');
          }
          setCurrentUser(user);
          // Activate Full Screen on Login Success
          if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen()
              .then(() => {
                if ('keyboard' in navigator && (navigator as any).keyboard?.lock) {
                  (navigator as any).keyboard.lock(['Escape']).catch(() => { });
                }
              })
              .catch(() => { });
          }
        }}
        systemUsers={users}
        companyConfig={companyConfig}
        sessionNotice={sessionNotice}
        onOpenLicenseModal={() => setShowLicenseModalManually(true)}
      />
    );
  }

  return (
    <div className="h-screen bg-theme-main text-slate-800 dark:text-slate-100 flex flex-col overflow-hidden font-mono selection:bg-winter-blueBtn selection:text-white transition-colors duration-300">

      {/* HEADER SECTION - Dynamic Theme Header */}
      <header className="bg-theme-header border-b border-slate-700/20 px-6 py-4 flex flex-row items-center justify-between gap-4 select-none relative z-20 shadow-md text-white flex-shrink-0 transition-colors duration-300">

        {/* Left operator info */}
        <div className="flex items-center gap-3 flex-shrink-0">
          <div className="w-10 h-10 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center text-emerald-450 font-black shadow-inner">
            <Cpu className="w-5 h-5 text-emerald-455" />
          </div>
          <div>
            <span className="text-slate-100 font-bold block flex items-center gap-1.5">
              {(currentUser?.nombre || currentUser?.usuario || 'OPERADOR').toUpperCase()}
              {licenseStatus?.isValid && (
                <button
                  onClick={() => setShowLicenseModalManually(true)}
                  className="text-[9px] bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 px-2 py-0.5 rounded-full font-mono font-bold inline-flex items-center gap-1 hover:bg-emerald-900 transition-all cursor-pointer"
                  title="Haga clic para ver detalles de licencia o actualizar (F9)"
                >
                  <ShieldCheck className="w-3 h-3 text-emerald-400" />
                  <span>{licenseStatus.payload?.fechaExpiracion === 'VITALICIA' ? 'Vitalicia' : `${licenseStatus.daysRemaining ?? '---'}d (F9)`}</span>
                </button>
              )}
            </span>
            <span className="text-[10px] text-slate-400 block uppercase font-sans tracking-wide">
              Rol: {currentUser?.rol || 'Usuario'} | Estación: {terminalName}
            </span>
          </div>
        </div>

        {/* Center business brand */}
        <div className="text-center flex-grow mx-4 flex items-center justify-center gap-2.5 min-w-0">
          {companyConfig?.logo_url && (
            <img
              src={companyConfig.logo_url}
              alt="Logo Comercio"
              className="w-8 h-8 object-contain rounded bg-white/10 p-0.5 border border-white/20 shadow-xs flex-shrink-0"
            />
          )}
          <div className="flex flex-col items-center min-w-0">
            <h2 className="text-sm font-extrabold tracking-widest text-winter-yellow uppercase truncate w-full" title={companyConfig?.nombre_comercio || 'COMERCIO'}>
              {companyConfig?.nombre_comercio || 'COMERCIO'}
            </h2>
            <span className="text-[10px] text-slate-350 block mt-0.5 font-sans truncate w-full">
              RIF: {companyConfig?.rif || '---'} | Telf: {companyConfig?.telefono || '---'}
            </span>
          </div>
        </div>

        {/* Right rates and network details */}
        <div className="flex items-center gap-4 text-[10px] font-sans flex-shrink-0">
          {cajaAbierta ? (
            <div className="bg-emerald-950/60 border border-emerald-500/40 text-emerald-400 font-extrabold px-3 py-1.5 rounded flex flex-col justify-center items-start font-mono leading-none">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>CAJA ABIERTA</span>
              </div>
              <span className="text-[9px] text-slate-300 font-normal mt-1 block">
                Inicio: {formatUSD(montoAperturaUsd)} / {formatBs(montoAperturaVes)}
              </span>
            </div>
          ) : (
            <div className="bg-amber-950/60 border border-amber-500/40 text-amber-300 font-extrabold px-3 py-1.5 rounded flex items-center gap-2 font-mono">
              <span>⚠️ MODO CONSULTA</span>
              <button
                onClick={() => setActiveTab('caja')}
                className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-black px-2 py-0.5 rounded text-[9px] uppercase transition-all shadow"
              >
                Aperturar Caja
              </button>
            </div>
          )}

          <div
            onClick={() => setActiveTab('tasa')}
            className="bg-gradient-to-r from-emerald-950 via-slate-900 to-teal-950 border border-emerald-500/60 px-3.5 py-1 rounded-lg flex items-center gap-2 shadow-md hover:border-emerald-400 transition-all cursor-pointer group"
            title="Haga clic para consultar o actualizar la Tasa de Cambio BCV"
          >
            <div className="bg-emerald-500/20 p-1 rounded-md border border-emerald-500/30 group-hover:bg-emerald-500/30 transition-all">
              <TrendingUp className="w-4 h-4 text-emerald-400 animate-pulse" />
            </div>
            <div className="flex items-center gap-1.5 font-sans">
              <span className="text-emerald-300 font-extrabold text-[11px] uppercase tracking-wider">TASA BCV:</span>
              <span className="bg-slate-950 text-white font-mono font-black text-xs px-2.5 py-0.5 rounded border border-emerald-400/60 shadow-inner flex items-center gap-1">
                <span className="text-emerald-300 text-sm font-extrabold">{formatBs(tasaDia, false)}</span>
                <span className="text-[10px] text-emerald-200/90 font-bold">Bs</span>
              </span>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-750 px-3 py-1.5 rounded flex items-center gap-1.5 text-slate-300">
            <Globe className="w-3.5 h-3.5 text-slate-400" />
            <span>LAN Mode: <strong className="text-yellow-300 uppercase font-mono">{dbMode}</strong> ({lanIP})</span>
          </div>

          {/* Botón Restaurar / Pantalla Completa (Solo para Modo Desktop) */}
          {isDesktopMode && (
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="p-2 bg-slate-900/80 hover:bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-white rounded transition-all cursor-pointer"
              title={isFullscreen ? "Restaurar Ventana (F11)" : "Pantalla Completa POS (F11)"}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4 text-amber-400" /> : <Maximize2 className="w-4 h-4 text-emerald-400" />}
            </button>
          )}

          <button
            onClick={handleLogout}
            className="p-2 bg-red-950/40 border border-red-900/30 text-red-400 hover:bg-red-900/40 hover:text-red-300 rounded transition-all cursor-pointer"
            title="Cerrar Sesión"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

      </header>

      {/* TABS BAR - Dynamic Theme TabBar with High-Visibility Typography */}
      <nav className="bg-theme-tabbar border-b border-slate-900/60 px-4 sm:px-6 py-2 select-none flex flex-wrap items-center gap-2 z-10 text-slate-300 flex-shrink-0 shadow-md transition-colors duration-300">
        {hasModulePermission('caja', 'ver') && (
          <button
            onClick={() => setActiveTab('caja')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'caja'
              ? 'tab-grad-caja text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
          >
            <ShoppingBag className="w-5 h-5 flex-shrink-0" />
            <span>F1 CAJA</span>
          </button>
        )}

        {hasModulePermission('inventario', 'ver') && (
          <button
            onClick={() => setActiveTab('inventario')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'inventario'
              ? 'tab-grad-inventario text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
          >
            <Package className="w-5 h-5 flex-shrink-0" />
            <span>F2 Inventario</span>
          </button>
        )}

        {hasModulePermission('ventas', 'ver') && (
          <button
            onClick={() => setActiveTab('ventas')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'ventas'
              ? 'tab-grad-ventas text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
          >
            <History className="w-5 h-5 flex-shrink-0" />
            <span>F3 Ventas</span>
          </button>
        )}

        {hasModulePermission('clientes', 'ver') && (
          <button
            onClick={() => setActiveTab('clientes')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'clientes'
              ? 'tab-grad-clientes text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
          >
            <Users className="w-5 h-5 flex-shrink-0" />
            <span>F4 Clientes</span>
          </button>
        )}

        {hasModulePermission('proveedores', 'ver') && (
          <button
            onClick={() => setActiveTab('proveedores')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'proveedores'
              ? 'tab-grad-proveedores text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
          >
            <Truck className="w-5 h-5 flex-shrink-0" />
            <span>F5 Proveedores</span>
          </button>
        )}

        {/* F6 Inversiones & Accionistas */}
        {hasModulePermission('inversiones', 'ver') && (
          <button
            onClick={() => {
              if (inversionesUnlocked) {
                setActiveTab('inversiones');
              } else {
                setShowMasterPassModal(true);
              }
            }}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'inversiones'
              ? 'tab-grad-inversiones text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
            title="Módulo de Control de Inversiones y Accionistas [F6] (Requiere Master Pass)"
          >
            <Briefcase className="w-5 h-5 flex-shrink-0" />
            <span>F6 Inversiones</span>
          </button>
        )}

        {/* F7 Documentos Legales y Fiscales */}
        {hasModulePermission('documentos', 'ver') && (
          <button
            onClick={() => setActiveTab('documentos')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'documentos'
              ? 'tab-grad-documentos text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
            title="Bóveda de Documentos Legales y Fiscales de la Empresa [F7]"
          >
            <ShieldCheck className="w-5 h-5 flex-shrink-0 text-blue-400" />
            <span>F7 Docs. Legales</span>
          </button>
        )}

        {hasModulePermission('tasa', 'ver') && (
          <button
            onClick={() => setActiveTab('tasa')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'tasa'
              ? 'tab-grad-tasa text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
          >
            <TrendingUp className="w-5 h-5 flex-shrink-0" />
            <span>F9 Tasa</span>
          </button>
        )}

        {hasModulePermission('config', 'ver') && (
          <button
            onClick={() => setActiveTab('config')}
            className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 text-sm sm:text-[15px] font-black font-sans rounded-lg transition-all active:scale-[0.98] cursor-pointer ${activeTab === 'config'
              ? 'tab-grad-config text-white shadow-md ring-1 ring-white/20'
              : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
          >
            <Settings className="w-5 h-5 flex-shrink-0" />
            <span>F10 Config.</span>
          </button>
        )}

        {/* Action Buttons: Offline Sync Pill + Theme Selector + Mobile View & QR Connector */}
        <div className="flex items-center gap-1.5 ml-auto">
          {(pendingLocalSalesCount > 0 || backendPendingTxCount > 0 || !backendDbConnected) && (
            <button
              type="button"
              onClick={() => syncPendingSalesNow(true, true)}
              disabled={isSyncingOfflineQueue}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/50 shadow-xs transition-all active:scale-95 cursor-pointer flex items-center gap-1.5 text-xs font-bold font-sans animate-pulse"
              title="Respaldo de contingencia activo. El sistema reconectará y sincronizará automáticamente con PostgreSQL. Clic para reintentar ahora."
            >
              {isSyncingOfflineQueue ? (
                <RefreshCw className="w-3.5 h-3.5 text-amber-300 animate-spin" />
              ) : !backendDbConnected ? (
                <CloudOff className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <Database className="w-3.5 h-3.5 text-amber-300" />
              )}
              <span>
                {pendingLocalSalesCount + backendPendingTxCount > 0
                  ? `Respaldo local (${pendingLocalSalesCount + backendPendingTxCount})`
                  : 'Reconectando BD...'}
              </span>
            </button>
          )}
          {/* Botón Selector de Paleta / Modo Claro-Oscuro */}
          <button
            type="button"
            onClick={() => setShowThemeModal(true)}
            className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-800 text-amber-300 border border-slate-700/80 shadow-xs transition-all active:scale-95 cursor-pointer flex items-center gap-1 text-xs font-bold font-sans"
            title="Personalización Visual: Paleta de Colores y Modo Claro / Oscuro"
          >
            <Palette className="w-4 h-4 text-amber-400" />
            {themeMode === 'dark' ? (
              <Moon className="w-3.5 h-3.5 text-indigo-300" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-yellow-400" />
            )}
          </button>

          {hasModulePermission('movil', 'ver') && (
            <>
              <button
                onClick={() => setIsMobileMode(true)}
                className="p-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-sm transition-all active:scale-95 cursor-pointer"
                title="Vista Móvil (Optimizado para Smartphones y Tablets)"
              >
                <Smartphone className="w-4 h-4" />
              </button>

              <button
                onClick={() => setShowManualAccesoModal(true)}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 shadow-sm transition-all active:scale-95 cursor-pointer"
                title="Conectar Celular (Código QR e instrucciones de acceso)"
              >
                <QrCode className="w-4 h-4" />
              </button>
            </>
          )}

          {/* Selector de Tamaño de Fuentes de la Estación */}
          <div className="flex items-center bg-slate-900/90 border border-slate-700/80 rounded-lg p-0.5 shadow-xs gap-0.5 ml-1">
            <button
              type="button"
              onClick={handleDecreaseFontSize}
              disabled={stationFontScale <= 75}
              className="px-2 py-1 rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 disabled:hover:bg-transparent transition-all active:scale-95 cursor-pointer flex items-center gap-0.5 font-sans"
              title="Disminuir tamaño de letras en esta estación (A-)"
            >
              <span className="text-[12px] font-black leading-none">A</span>
              <span className="text-[11px] font-black text-rose-400 leading-none">−</span>
            </button>

            <button
              type="button"
              onClick={handleResetFontSize}
              className="px-1.5 py-0.5 text-[9px] font-mono font-bold text-slate-400 hover:text-yellow-400 hover:bg-slate-800 rounded transition-all cursor-pointer select-none"
              title="Clic para restablecer tamaño al 100%"
            >
              {stationFontScale}%
            </button>

            <button
              type="button"
              onClick={handleIncreaseFontSize}
              disabled={stationFontScale >= 135}
              className="px-2 py-1 rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 disabled:hover:bg-transparent transition-all active:scale-95 cursor-pointer flex items-center gap-0.5 font-sans"
              title="Aumentar tamaño de letras en esta estación (A+)"
            >
              <span className="text-[12px] font-black leading-none">A</span>
              <span className="text-[11px] font-black text-emerald-400 leading-none">+</span>
            </button>
          </div>
        </div>
      </nav>

      {/* MAIN CONTENT AREA */}
      <main className="flex-grow p-6 overflow-y-auto min-h-0">
        <div className="w-full">
          {activeTab === 'caja' && (
            <ErrorBoundary moduleName="Caja POS">
              <CajaPOS
                products={products}
                clients={clients}
                onAddClient={handleAddClient}
                companyConfig={companyConfig}
                tasaDia={tasaDia}
                tasaVuelto={tasaVuelto}
                currentUser={currentUser}
                onRegisterSale={handleRegisterSale}
                onRegisterCajaMovement={handleRegisterCajaMovement}
                onProcessDivisaOperation={async (opData) => {
                  await postApiData('/cajas/divisas-operaciones', opData);
                  return true;
                }}
                cajaAbierta={cajaAbierta}
                montoAperturaUsd={montoAperturaUsd}
                montoAperturaVes={montoAperturaVes}
                onAbrirCaja={handleAbrirCaja}
                onCerrarCaja={handleCerrarCaja}
                shiftSales={shiftSales}
                shiftAbonosUsd={shiftAbonosUsd}
                shiftEntradasUsd={shiftEntradasUsd}
                shiftEntradasVes={shiftEntradasVes}
                shiftSalidasUsd={shiftSalidasUsd}
                shiftSalidasVes={shiftSalidasVes}
                shiftDevolucionesUsd={shiftDevolucionesUsd}
                shiftDevolucionesVes={shiftDevolucionesVes}
                onUpdateProductStock={handleUpdateProductStock}
                onUpdateProduct={handleUpdateProduct}
                onDeleteProduct={handleDeleteProduct}
                hasPermission={hasModulePermission}
                onRegisterAbono={handleRegisterAbono}
                abonos={abonos}
                getApiUrl={getApiUrl}
                nextInvoiceNumber={lastInvoiceInfo.next}
                lastInvoiceNumber={lastInvoiceInfo.last}
                onLogout={handleLogout}
                onEnsureOfflineSynced={() => syncPendingSalesNow(true)}
                onOpenFullProductEditor={(prod) => {
                  setPendingInventoryEditProduct(prod);
                  setReturnToCajaAfterInventoryEdit(true);
                  setActiveTab('inventario');
                }}
              />
            </ErrorBoundary>
          )}

          <Suspense fallback={
            <div className="flex flex-col items-center justify-center min-h-[420px] gap-3 select-none">
              <div className="w-9 h-9 border-4 border-sky-500 border-t-transparent rounded-full animate-spin"></div>
              <span className="text-xs font-mono font-bold text-slate-400">Cargando módulo...</span>
            </div>
          }>
            {activeTab === 'inventario' && (
              <ErrorBoundary moduleName="Inventario">
                <Inventario
                  products={products}
                  movements={movements}
                  priceHistory={priceHistory}
                  currentUser={currentUser}
                  tasaDia={tasaDia}
                  bcvRateUSD={bcvRateUSD}
                  companyConfig={companyConfig}
                  onAddProduct={handleAddProduct}
                  onAddProductsBulk={handleAddProductsBulk}
                  onUpdateProductStock={handleUpdateProductStock}
                  onUpdateProductPrices={handleUpdateProductPrices}
                  onUpdateProductPricesBulk={handleUpdateProductPricesBulk}
                  onDeleteProduct={handleDeleteProduct}
                  onUpdateProduct={handleUpdateProduct}
                  onUpdateProductStockBulk={handleUpdateProductStockBulk}
                  externalEditProduct={pendingInventoryEditProduct}
                  onConsumeExternalEdit={() => setPendingInventoryEditProduct(null)}
                  onExternalEditClosed={() => {
                    if (returnToCajaAfterInventoryEdit) {
                      setReturnToCajaAfterInventoryEdit(false);
                      setActiveTab('caja');
                    }
                  }}
                />
              </ErrorBoundary>
            )}

            {activeTab === 'ventas' && (
              <VentasHistorico
                sales={sales}
                cierres={cierres}
                onReprintTicket={handleReprint}
                currentUser={currentUser}
                onUpdateCierre={async (cierreId: number, updatedData: any) => {
                  try {
                    const res = await fetch(getApiUrl(`/cajas/cierres/${cierreId}`), {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(updatedData)
                    });
                    if (res.ok) {
                      const saved = await res.json();
                      setCierres(prev => prev.map(c => c.id === cierreId ? saved : c));
                      return true;
                    }
                  } catch (e) {
                    console.error('Error actualizando cierre:', e);
                  }
                  return false;
                }}
                onDeleteCierre={async (cierreId: number): Promise<boolean> => {
                  try {
                    const res = await fetch(getApiUrl(`/cajas/cierres/${cierreId}`), {
                      method: 'DELETE'
                    });
                    if (res.ok) {
                      setCierres(prev => prev.filter(c => c.id !== cierreId));
                      return true;
                    }
                  } catch (e) {
                    console.error('Error eliminando cierre:', e);
                  }
                  return false;
                }}
                getApiUrl={getApiUrl}
                tasaDia={tasaDia}
              />
            )}

            {activeTab === 'clientes' && (
              <ErrorBoundary moduleName="Clientes">
                <Clientes
                  clients={clients}
                  currentUser={currentUser}
                  cajaAbierta={cajaAbierta}
                  companyConfig={companyConfig}
                  getApiUrl={getApiUrl}
                  onAddClient={handleAddClient}
                  onAddClientsBulk={handleAddClientsBulk}
                  onRegisterAbono={handleRegisterAbono}
                  onUpdateClient={handleUpdateClient}
                  onDeleteClient={handleDeleteClient}
                  sales={sales}
                  abonos={abonos}
                  tasaDia={tasaDia}
                />
              </ErrorBoundary>
            )}

            {activeTab === 'proveedores' && (
              <Proveedores
                proveedores={proveedores}
                compras={compras}
                pagosProveedores={pagosProveedores}
                cotizacionesProveedores={cotizacionesProveedores}
                products={products}
                currentUser={currentUser}
                cajaAbierta={cajaAbierta}
                tasaDia={tasaDia}
                companyConfig={companyConfig}
                getApiUrl={getApiUrl}
                onAddProveedor={handleAddProveedor}
                onUpdateProveedor={handleUpdateProveedor}
                onDeleteProveedor={handleDeleteProveedor}
                onAddCompra={handleAddCompra}
                onAddPagoProveedor={handleAddPagoProveedor}
                onAddCotizacion={handleAddCotizacion}
                onDeleteCotizacion={handleDeleteCotizacion}
                onRefreshData={handleRefreshProveedoresData}
              />
            )}

            {activeTab === 'tasa' && (
              <TasaCambio
                tasaDia={tasaDia}
                tasaVuelto={tasaVuelto}
                tasaHistory={tasaHistory}
                currentUser={currentUser}
                isServer={isCentralServer}
                autoTasaMode={companyConfig?.auto_tasa_mode}
                autoTasaInterval={companyConfig?.auto_tasa_interval}
                autoTasaFixedTime={companyConfig?.auto_tasa_fixed_time}
                onSaveAutoTasaConfig={handleSaveAutoTasaConfig}
                getApiUrl={getApiUrl}
                onUpdateTasa={handleUpdateTasa}
                onClearHistory={handleClearTasaHistory}
              />
            )}

            {activeTab === 'config' && (
              <ConfiguracionEmpresa
                config={companyConfig}
                onSaveConfig={setCompanyConfig}
                currentUser={currentUser}
                getApiUrl={getApiUrl}
                onReloadUsers={async () => {
                  try {
                    const res = await fetch(getApiUrl('/users'));
                    if (res.ok) {
                      const data = await res.json();
                      setUsers(data);
                    }
                  } catch (e) {
                    console.error('Error reloading users:', e);
                  }
                }}
                onWipeData={(mode) => {
                  if (mode === 'sales' || mode === 'all') {
                    setSales([]);
                    setCierres([]);
                    setMovements([]);
                    setPriceHistory([]);
                    setAbonos([]);
                    setShiftSales([]);
                    setShiftAbonosUsd(0);
                    setShiftEntradasUsd(0);
                    setShiftEntradasVes(0);
                    setShiftSalidasUsd(0);
                    setShiftSalidasVes(0);
                    setShiftDevolucionesUsd(0);
                    setShiftDevolucionesVes(0);
                    setCajaAbierta(false);
                  }
                  if (mode === 'inventory' || mode === 'all') {
                    setProducts([]);
                    setMovements([]);
                    setPriceHistory([]);
                  }
                  if (mode === 'stock') {
                    setProducts(prev => prev.map(p => ({ ...p, stock_actual: 0 })));
                    setMovements([]);
                  }
                  if (mode === 'clients' || mode === 'all') {
                    setClients(prev => prev.filter(c => c.cedula_rif === 'V-00000000'));
                  }
                  if (mode === 'client_balances') {
                    setAbonos([]);
                    setClients(prev => prev.map(c => ({
                      ...c,
                      saldo_pendiente: 0,
                      credito_disponible: c.limite_credito
                    })));
                  }
                  if (mode === 'all') {
                    setTasaHistory([]);
                    setUsers(prev => prev.filter(u => u.usuario.toLowerCase() === 'admin'));
                    setCompanyConfig({
                      rif: '',
                      nombre_comercio: '',
                      direccion: '',
                      telefono: '',
                      correo: '',
                      moneda_base: 'USD',
                      mensaje_pie_ticket: '',
                      metodos_pago_activos: []
                    });
                    localStorage.removeItem('pos_tasa_history');
                    localStorage.removeItem('pos_biz_info');
                    localStorage.removeItem('pos_users');
                    localStorage.removeItem('pos_roles');
                    localStorage.removeItem('pos_products');
                    localStorage.removeItem('pos_sales_log');
                    localStorage.removeItem('pos_clients');
                  }
                }}
              />
            )}

            {/* TAB: INVERSIONES & ACCIONISTAS - Solo Administrador */}
            {activeTab === 'inversiones' && (
              <ErrorBoundary moduleName="Control de Inversiones y Accionistas">
                <InversionesModulo
                  isOpen={true}
                  onClose={() => setActiveTab('caja')}
                  currentUser={currentUser}
                  inline={true}
                  subTab={inversionesSubTab}
                  onSubTabChange={setInversionesSubTab}
                  tasaDia={tasaDia}
                  companyConfig={companyConfig}
                />
              </ErrorBoundary>
            )}

            {/* TAB: REPOSITORIO DE DOCUMENTOS LEGALES Y FISCALES */}
            {activeTab === 'documentos' && currentUser && (
              <ErrorBoundary moduleName="Bóveda Documental Legal y Fiscal">
                <RepositorioDocumental
                  currentUser={currentUser}
                  getApiUrl={getApiUrl}
                  hasPermission={hasModulePermission}
                  companyConfig={companyConfig}
                  tasaDia={bcvRateUSD || tasaDia}
                />
              </ErrorBoundary>
            )}
          </Suspense>
        </div>
      </main>

      {/* FOOTER BAR */}
      <footer className="bg-slate-900 border-t border-slate-800 py-3 px-6 select-none flex justify-between items-center text-[9px] text-slate-450 text-white flex-shrink-0">
        <span>Licencia activa para {companyConfig?.nombre_comercio || 'su empresa'}</span>
        <span>Operador: {currentUser?.nombre || currentUser?.usuario || 'Operador'} (Turno Activo)</span>
        <span>SISTEMA WINTERPOS-AL v{APP_VERSION}</span>
      </footer>

      {/* MODAL DE REIMPRESIÓN DE TICKET */}
      {reprintSale && (
        <div
          onClick={() => setReprintSale(null)}
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in font-mono text-slate-800"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-750 rounded-2xl overflow-hidden w-full max-w-md shadow-2xl p-5 space-y-4"
          >

            {/* Currency Selector Toggle */}
            <div className="bg-slate-950 p-2 rounded-xl border border-slate-800 flex items-center justify-between">
              <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-400">
                Moneda Ticket:
              </span>
              <div className="flex bg-slate-900 p-0.5 rounded-lg border border-slate-700">
                <button
                  type="button"
                  onClick={() => setReprintCurrency('USD')}
                  className={`px-3 py-1 text-[11px] font-extrabold font-sans rounded-md transition-all ${reprintCurrency === 'USD'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  💵 $ (USD)
                </button>
                <button
                  type="button"
                  onClick={() => setReprintCurrency('VES')}
                  className={`px-3 py-1 text-[11px] font-extrabold font-sans rounded-md transition-all ${reprintCurrency === 'VES'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  🇻🇪 Bs (VES)
                </button>
              </div>
            </div>

            {/* Receipt Preview Body - 100% WYSIWYG replica of printed thermal ticket receipt */}
            {(() => {
              const isVES = reprintCurrency === 'VES';
              const tasaVenta = (reprintSale.totalUSD > 0 && reprintSale.totalVES > 0)
                ? (reprintSale.totalVES / reprintSale.totalUSD)
                : (companyConfig?.tasa_oficial_bcv || 1);

              let grossTaxable = 0;
              let grossExempt = 0;
              (reprintSale.items || []).forEach((item: any) => {
                const isExempt = item.product?.exento_impuesto === true || item.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0);
                const rawQty = parseFloat(item.qty || '0');
                const priceNumUSD = item.priceUSD ? item.priceUSD : (item.precioUSD ? item.precioUSD : 0);
                const totalNumUSD = item.totalUSD ? item.totalUSD : (priceNumUSD * rawQty);
                if (isExempt) {
                  grossExempt += totalNumUSD;
                } else {
                  grossTaxable += totalNumUSD;
                }
              });

              const rawSubtotalUSD = reprintSale.subtotal ?? reprintSale.totalUSD ?? (grossTaxable + grossExempt);
              const discountValUSD = Number(reprintSale.descuento || 0);
              const discountFactor = rawSubtotalUSD > 0 ? (1 - (discountValUSD / rawSubtotalUSD)) : 1;

              const netTaxableUSD = grossTaxable * discountFactor;
              const netExemptUSD = grossExempt * discountFactor;

              const baseImponibleUSD = netTaxableUSD > 0 ? netTaxableUSD / 1.16 : 0;
              const ivaCalculadoUSD = netTaxableUSD > 0 ? netTaxableUSD - baseImponibleUSD : 0;

              const totalUSD = reprintSale.totalUSD ?? (rawSubtotalUSD - discountValUSD);
              const totalVES = reprintSale.totalVES ?? (totalUSD * tasaVenta);

              const clientName = reprintSale.client?.nombre || (reprintSale as any)?.cliente_nombre || 'PUBLICO GENERAL';
              const clientRif = reprintSale.client?.cedula_rif || (reprintSale as any)?.cliente_cedula || 'V-00000000';
              const cashierName = reprintSale.usuario || (currentUser?.nombre || currentUser?.usuario || 'CAJERO');
              const sellerName = (reprintSale as any)?.vendedor || cashierName;
              const fechaStr = reprintSale.fecha || `${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()}`;
              const nroFiscal = (reprintSale as any)?.nro_fiscal || reprintSale.factura_nro || 'FE-00000001';
              const nroControl = (reprintSale as any)?.nro_control || ('00-' + ((reprintSale as any)?.nro_fiscal || reprintSale.factura_nro || '00000001').replace(/\D/g, '').padStart(8, '0'));
              const serialFiscal = (reprintSale as any)?.serial_fiscal || 'PAFE-SENIAT-ONLINE';
              const qrData = encodeURIComponent(`SENIAT|${companyConfig?.rif || 'J-41133263-1'}|${nroFiscal}|${nroControl}|${(totalVES || 0).toFixed(2)}`);
              const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=110x110&data=${qrData}`;

              return (
                <div id="reprint-ticket-receipt-card" className="max-h-[65vh] overflow-y-auto bg-white p-5 rounded-xl font-mono text-[10px] space-y-2.5 shadow-inner text-black border border-slate-200">

                  {/* Commerce info */}
                  <div className="text-center font-bold">
                    <h4 className="font-extrabold text-[12px] uppercase tracking-wide leading-tight">{companyConfig?.nombre_comercio || 'COMERCIO'}</h4>
                    <p className="text-[9.5px]">RIF: {companyConfig?.rif || '---'}</p>
                    <p className="text-[9px] font-normal leading-tight">{companyConfig?.direccion || '---'}</p>
                    <p className="text-[9px] font-normal">Telf: {companyConfig?.telefono || '---'}</p>
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Document / Fiscal Header */}
                  {(reprintSale as any)?.tipo_documento === 'NOTA_ENTREGA' ? (
                    <div className="text-center my-1">
                      <div className="font-bold text-[11px] bg-slate-100 text-slate-800 py-0.5 rounded tracking-wider">
                        NOTA DE ENTREGA / CONTROL INTERNO
                      </div>
                      <div className="text-[8px] text-slate-500 mt-0.5 font-sans">(DOCUMENTO NO FISCAL - USO ADMINISTRATIVO)</div>
                    </div>
                  ) : (
                    <div className="my-1">
                      <div className="text-center font-bold text-[11px] bg-emerald-50 text-emerald-950 border border-emerald-200 py-0.5 rounded tracking-wider mb-1">
                        {(reprintSale as any)?.factura_afectada ? 'NOTA DE CRÉDITO FISCAL' : 'FACTURA FISCAL'} (COPIA)
                      </div>
                      <div className="font-bold">FACTURA N°: {nroFiscal}</div>
                      <div className="font-bold">N° DE CONTROL: {nroControl}</div>
                      {serialFiscal && (
                        <div>SERIAL FISCAL: {serialFiscal}</div>
                      )}
                      {(reprintSale as any)?.factura_afectada && (
                        <div className="bg-amber-50 p-1 border border-dashed border-amber-400 my-1 text-[8.5px] text-amber-900">
                          <b>DOC. AFECTADO:</b> {(reprintSale as any)?.factura_afectada}
                        </div>
                      )}
                      <div className="text-[7.5px] text-center text-slate-500 my-0.5 font-sans tracking-wide">
                        PROVIDENCIA SENIAT SNAT/2026/00093
                      </div>
                    </div>
                  )}

                  {/* POS Metadata */}
                  <div className="space-y-0.5 text-[9.5px]">
                    <div>CORRELATIVO POS: {reprintSale.factura_nro || 'FAC-000000'}</div>
                    <div>FECHA: {fechaStr}</div>
                    <div>CAJERO: {cashierName.toUpperCase()}</div>
                    <div>VENDEDOR: {sellerName.toUpperCase()}</div>
                    <div>CLIENTE: {clientName.toUpperCase()}</div>
                    <div>ID/RIF: {clientRif}</div>
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Header Items */}
                  <div className="flex font-bold justify-between text-slate-700 text-[9px] uppercase">
                    <span>DESCRIPCIÓN / CANT x PRECIO</span>
                    <span>TOTAL</span>
                  </div>
                  <div className="border-t border-dashed border-slate-300 my-0.5"></div>

                  {/* Items List - Two-line High Clarity Format */}
                  <div className="space-y-1.5 py-0.5">
                    {reprintSale.items.map((item: any, idx: number) => {
                      const isBulk = item.product?.a_granel || item.a_granel;
                      const rawQty = parseFloat(item.qty || '0');
                      const qtyDisplay = (isBulk || (rawQty % 1 !== 0))
                        ? (rawQty % 1 === 0 ? rawQty.toString() : rawQty.toFixed(3))
                        : Math.round(rawQty).toString();
                      const isExempt = item.product?.exento_impuesto === true || item.exento_impuesto === true || (item.product?.porcentaje_impuesto !== undefined && item.product?.porcentaje_impuesto === 0);
                      const taxLabel = isExempt ? ' (E)' : ' (G)';

                      const priceNumUSD = item.priceUSD ? item.priceUSD : (item.precioUSD ? item.precioUSD : 0);
                      const totalNumUSD = item.totalUSD ? item.totalUSD : (priceNumUSD * rawQty);

                      const priceDisplay = isVES
                        ? formatBs(priceNumUSD * tasaVenta)
                        : `$${priceNumUSD.toFixed(2)}`;
                      const totalDisplay = isVES
                        ? formatBs(totalNumUSD * tasaVenta)
                        : `$${totalNumUSD.toFixed(2)}`;

                      const isCombo = !!(item.product?.es_combo || (item as any).es_combo);
                      const comboItems = (item.product?.receta_items && item.product.receta_items.length > 0)
                        ? item.product.receta_items
                        : [];

                      return (
                        <div key={idx} className="border-b border-dashed border-slate-200 pb-1 last:border-none last:pb-0">
                          <div className="font-bold text-slate-900 break-words text-[10px] leading-tight uppercase flex items-center flex-wrap gap-1">
                            <span>{item.product?.description || item.description}</span>
                            <span className={isExempt ? "text-amber-800 font-extrabold text-[9px]" : "text-slate-800 font-bold text-[9px]"}>
                              {taxLabel}
                            </span>
                            {isCombo && (
                              <span className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[8px] px-1 py-0.2 rounded font-sans shadow-2xs">
                                🎁 COMBO
                              </span>
                            )}
                          </div>
                          <div className="flex justify-between items-center text-[9.5px] mt-0.5 pl-1 text-slate-800">
                            <span>
                              <span className="font-bold">{qtyDisplay}</span> x {priceDisplay}
                            </span>
                            <span className="font-bold font-mono">
                              {totalDisplay}
                            </span>
                          </div>
                          {isCombo && comboItems.length > 0 && (
                            <div className="mt-0.5 pl-2 text-[8.5px] text-purple-900 font-sans bg-purple-50/70 rounded p-1 border border-purple-200/70 space-y-0.5">
                              <span className="font-extrabold text-purple-700 block text-[8px] uppercase">↳ Incluye en este combo:</span>
                              {comboItems.map((ing: any, iIdx: number) => {
                                const totalIng = (ing.cantidad || 1) * Math.abs(rawQty);
                                return (
                                  <div key={iIdx} className="text-slate-700 font-medium">
                                    • <strong className="text-purple-950 font-bold">{totalIng}x</strong> {ing.descripcion}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Totals Summary - SENIAT Breakdown */}
                  {isVES ? (
                    <div className="text-right space-y-0.5 text-[9.5px]">
                      <div className="flex justify-between">
                        <span>SUBTOTAL VES:</span>
                        <span>{formatBs(rawSubtotalUSD * tasaVenta)}</span>
                      </div>
                      {discountValUSD > 0 && (
                        <div className="flex justify-between text-red-600">
                          <span>DESCUENTO:</span>
                          <span>-{formatBs(discountValUSD * tasaVenta)}</span>
                        </div>
                      )}
                      {grossTaxable > 0 && (
                        <>
                          <div className="flex justify-between">
                            <span>BASE IMPONIBLE (G 16%):</span>
                            <span>{formatBs(baseImponibleUSD * tasaVenta)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>IVA (16%):</span>
                            <span>{formatBs(ivaCalculadoUSD * tasaVenta)}</span>
                          </div>
                        </>
                      )}
                      {netExemptUSD > 0 && (
                        <div className="flex justify-between">
                          <span>MONTO EXENTO (E):</span>
                          <span>{formatBs(netExemptUSD * tasaVenta)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-extrabold text-[12px] border-t-2 border-black pt-1 mt-1 text-black">
                        <span>TOTAL VES:</span>
                        <span>{formatBs(totalVES || (rawSubtotalUSD * tasaVenta))}</span>
                      </div>
                      <div className="flex justify-between text-slate-600 font-normal border-t border-dashed border-slate-300 pt-0.5 mt-0.5 text-[9px]">
                        <span>REF TOTAL USD:</span>
                        <span>${totalUSD.toFixed(2)} (Tasa: {formatBs(tasaVenta)})</span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-right space-y-0.5 text-[9.5px]">
                      <div className="flex justify-between">
                        <span>SUBTOTAL USD:</span>
                        <span>${rawSubtotalUSD.toFixed(2)}</span>
                      </div>
                      {discountValUSD > 0 && (
                        <div className="flex justify-between text-red-600">
                          <span>DESCUENTO:</span>
                          <span>-${discountValUSD.toFixed(2)}</span>
                        </div>
                      )}
                      {grossTaxable > 0 && (
                        <>
                          <div className="flex justify-between">
                            <span>BASE IMPONIBLE (G 16%):</span>
                            <span>${baseImponibleUSD.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>IVA (16%):</span>
                            <span>${ivaCalculadoUSD.toFixed(2)}</span>
                          </div>
                        </>
                      )}
                      {netExemptUSD > 0 && (
                        <div className="flex justify-between">
                          <span>MONTO EXENTO (E):</span>
                          <span>${netExemptUSD.toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-extrabold text-[12px] border-t-2 border-black pt-1 mt-1 text-black">
                        <span>TOTAL USD:</span>
                        <span>${totalUSD.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-slate-800 border-t border-dashed border-slate-300 pt-0.5 mt-0.5 text-[10px]">
                        <span>TOTAL VES:</span>
                        <span>{formatBs(totalVES || 0)}</span>
                      </div>
                    </div>
                  )}

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Payments & Change */}
                  <div className="space-y-0.5 text-[9.5px]">
                    <span className="font-bold block">MEDIOS DE PAGO LIQUIDADOS:</span>
                    {(reprintSale.pagos || []).map((p: any, idx: number) => {
                      const bankStr = p.bancoEmisor || p.banco ? ` (${p.bancoEmisor || p.banco})` : '';
                      const refStr = p.reference || p.referencia ? ` Ref:${p.reference || p.referencia}` : '';
                      const amountStr = (p.metodo.endsWith('$') || p.metodo.includes('Credito'))
                        ? `$${p.monto.toFixed(2)}`
                        : formatBs(p.montoVES || p.monto);
                      return (
                        <div key={idx} className="flex justify-between">
                          <span>{p.metodo}{bankStr}{refStr}:</span>
                          <span>{amountStr}</span>
                        </div>
                      );
                    })}

                    {reprintSale.vueltoVES > 0 && (
                      <div className="flex justify-between font-bold border-t border-dashed border-black pt-1 mt-1 text-[10px]">
                        <span>CAMBIO VES:</span>
                        <span>{formatBs(reprintSale.vueltoVES)}</span>
                      </div>
                    )}
                  </div>

                  <div className="border-t border-dashed border-black my-1"></div>

                  {/* Footer & QR Code */}
                  <div className="text-center text-[8.5px] italic leading-tight text-slate-600 mt-1">
                    {companyConfig?.mensaje_pie_ticket || '¡Gracias por su compra!'}
                  </div>

                  <div className="text-center my-1.5">
                    <img
                      src={qrUrl}
                      alt="QR Fiscal"
                      className="w-20 h-20 mx-auto block border border-slate-200 p-0.5 bg-white rounded shadow-xs"
                      onError={(e: any) => { e.currentTarget.style.display = 'none'; }}
                    />
                    <div className="text-[7px] text-slate-500 font-bold mt-1 tracking-wider">
                      VERIFICACIÓN FISCAL DIGITAL
                    </div>
                  </div>

                  <div className="text-center text-[7px] text-slate-500 tracking-tight font-sans">
                    WINTERPOS - SISTEMA FACTURACIÓN HOMOLOGADO (PROVIDENCIA SNAT/2026/00093)
                  </div>
                </div>
              );
            })()}

            {/* WhatsApp Ticket Share Bar */}
            <div className="bg-slate-950/90 border border-emerald-700/50 rounded-xl p-2.5 space-y-2 shadow-lg">
              <div className="flex items-center justify-between text-[11px] font-sans font-semibold text-emerald-400">
                <span className="flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  Enviar Foto de Copia por WhatsApp:
                </span>
                <span className="text-[10px] text-slate-400 font-normal">
                  (Comprobante Homologado)
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="tel"
                  placeholder="Teléfono / WhatsApp (ej: 04121234567)"
                  value={whatsappReprintPhone}
                  onChange={(e) => setWhatsappReprintPhone(e.target.value)}
                  className="flex-1 bg-slate-900 border border-slate-700 focus:border-emerald-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 font-mono outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!whatsappReprintPhone.trim()) {
                      showAlert('Por favor ingrese el número telefónico o WhatsApp del cliente.', 'Número Requerido', 'warning');
                      return;
                    }
                    setIsSendingReprintWhatsApp(true);
                    try {
                      const res = await sendTicketWhatsAppWithImage({
                        ticketData: reprintSale,
                        targetPhone: whatsappReprintPhone,
                        companyConfig,
                        ticketCurrency: reprintCurrency,
                        elementId: 'reprint-ticket-receipt-card'
                      });
                      showAlert(res.message, res.openedWeb ? 'WhatsApp Abierto' : 'Ticket Enviado', res.openedWeb ? 'info' : 'success');
                    } catch (err: any) {
                      showAlert(err.message || 'Error al enviar por WhatsApp.', 'Error WhatsApp', 'error');
                    } finally {
                      setIsSendingReprintWhatsApp(false);
                    }
                  }}
                  disabled={isSendingReprintWhatsApp}
                  className="bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white px-3.5 py-2 rounded-lg font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-1.5 shadow disabled:opacity-50 shrink-0"
                  title="Captura la foto del ticket fiscal y la envía con el resumen vía WhatsApp"
                >
                  {isSendingReprintWhatsApp ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Enviando...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Enviar WhatsApp</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                onClick={() => printTicketReceipt(reprintSale, companyConfig, currentUser, (reprintSale as any)?.vendedor || reprintSale.usuario, reprintCurrency)}
                className="w-full bg-sky-600 hover:bg-sky-500 text-white py-3 rounded-lg font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-1.5 shadow active:scale-95"
                title="Imprimir copia de ticket en la impresora"
              >
                <Printer className="w-4 h-4" />
                IMPRIMIR TICKET ({reprintCurrency === 'VES' ? 'Bs' : '$'})
              </button>
              <button
                onClick={() => setReprintSale(null)}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-3 rounded-lg font-bold font-sans text-xs tracking-wider transition-all flex items-center justify-center gap-1.5 shadow active:scale-95"
              >
                <CheckCircle2 className="w-4 h-4" />
                ACEPTAR Y REGRESAR
              </button>
            </div>

          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMACIÓN DE CIERRE DE SESIÓN */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in font-mono text-slate-800">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="text-sm font-extrabold text-red-650 flex items-center gap-2">
                <LogOut className="w-4 h-4 text-red-600" />
                ADVERTENCIA DE SEGURIDAD
              </h3>
              <button onClick={() => setShowLogoutConfirm(false)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>

            <div className="text-xs space-y-3 font-sans text-slate-600">
              <p className="font-bold text-slate-800 text-sm">
                ⚠️ La caja registradora de este terminal se encuentra abierta.
              </p>
              <p>
                Si cierra la sesión, el turno y saldo de caja continuarán activos. Al volver a iniciar sesión, podrá continuar con las operaciones pendientes.
              </p>
              <p className="font-semibold text-red-500">
                ¿Está seguro de que desea cerrar la sesión actual del operador?
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="w-1/2 bg-slate-100 border border-slate-250 text-slate-600 py-2.5 rounded font-sans text-xs hover:bg-slate-200 transition-all font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLogoutConfirm(false);
                  confirmLogoutUser();
                }}
                className="w-1/2 bg-red-600 hover:bg-red-750 text-white py-2.5 rounded font-bold font-sans text-xs tracking-wider transition-all"
              >
                SÍ, CERRAR SESIÓN
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MASTER PASS MODAL - Guards Inversiones Tab access */}
      <MasterPassModal
        isOpen={showMasterPassModal}
        onClose={() => setShowMasterPassModal(false)}
        onSuccess={() => {
          setShowMasterPassModal(false);
          setInversionesUnlocked(true);
          setActiveTab('inversiones');
        }}
      />

      {/* MODAL GUÍA DE ACCESO MÓVIL Y CÓDIGO QR */}
      {showManualAccesoModal && (
        <Suspense fallback={null}>
          <ManualAccesoMovilModal
            isOpen={showManualAccesoModal}
            onClose={() => setShowManualAccesoModal(false)}
            lanIp={lanIP}
          />
        </Suspense>
      )}

      {/* DOCK FLOTANTE GLOBAL PARA REANUDAR PRODUCTO PAUSADO DESDE CUALQUIER MÓDULO (F1 - F10) */}
      {pausedProductDraft && currentUser && (
        <div
          onClick={handleGlobalResumePausedDraft}
          className="fixed bottom-5 right-5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white pl-4 pr-5 py-3 rounded-2xl shadow-2xl z-[999] flex items-center gap-3.5 cursor-pointer border border-amber-500/50 hover:border-amber-400 select-none group transition-all animate-bounce"
          title="Haga clic para reanudar el registro/edición del producto pausado"
        >
          <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-400 flex items-center justify-center text-amber-400 font-black">
            <PauseCircle className="w-4 h-4 text-amber-400 animate-pulse" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-400">
                {pausedProductDraft.type === 'new' ? 'REGISTRO EN PAUSA' : 'EDICIÓN EN PAUSA'}
              </span>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            </div>
            <div className="text-xs font-mono font-bold text-slate-100 max-w-[220px] truncate">
              {pausedProductDraft.data?.desc?.toUpperCase() || pausedProductDraft.data?.clave?.toUpperCase() || 'Producto...'}
            </div>
          </div>
          <div className="bg-amber-500 group-hover:bg-amber-400 text-slate-950 text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg flex items-center gap-1 shadow-xs ml-1 transition-all">
            <Play className="w-3 h-3 fill-current" />
            <span>Reanudar</span>
          </div>
        </div>
      )}

      {/* MODAL SELECTOR DE TEMAS Y PALETAS DE COLOR */}
      <ThemeSelectorModal
        isOpen={showThemeModal}
        onClose={() => setShowThemeModal(false)}
        currentMode={themeMode}
        currentPalette={themePalette}
        onSelectMode={(mode) => setThemeMode(mode)}
        onSelectPalette={(palette) => setThemePalette(palette)}
        onResetDefault={handleResetThemeDefault}
      />

    </div>
  );
}
