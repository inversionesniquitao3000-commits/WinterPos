import { useState, useEffect, useRef } from 'react';
import { CompanyConfig, User, Role, PrinterConfig, ScaleConfig, BiometricConfig, UserFingerprint } from '../types';
import { 
  Save, CheckCircle2, Users, HardDrive, Cpu, 
  Trash2, Edit, Plus, Download, Upload, ShieldAlert,
  Settings, CheckSquare, Square, Globe, ShieldCheck, Printer, FileText,
  LogOut, Unplug, KeyRound, Lock, Eye, EyeOff, DollarSign,
  RefreshCw, Unlock, RotateCcw, AlertTriangle, Cloud, Tag, Layers, Percent, Calendar,
  Smartphone, Copy, Play, Terminal, QrCode, Check, Send, Sparkles, HelpCircle, ExternalLink,
  Landmark, Star, Fingerprint
} from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { getLocalDateStr, formatBs } from '../utils';
import { MasterPassModal } from './MasterPassModal';
import DiagnosticoSistemaTab from './DiagnosticoSistemaTab';
import IntegracionCasheaTab from './IntegracionCasheaTab';
import { checkBiometricReaderStatus, captureBiometricFingerprint, matchFingerprintTemplates, getUserFingerprints } from '../biometricHelper';

export const STANDARD_BIOMETRIC_FINGERS = [
  { id: 'Pulgar Derecho', label: 'Pulgar Derecho', mano: 'Mano Derecha', icon: '👍', short: 'Pulgar D.' },
  { id: 'Índice Derecho', label: 'Índice Derecho', mano: 'Mano Derecha', icon: '☝️', short: 'Índice D.' },
  { id: 'Pulgar Izquierdo', label: 'Pulgar Izquierdo', mano: 'Mano Izquierda', icon: '👍', short: 'Pulgar I.' },
  { id: 'Índice Izquierdo', label: 'Índice Izquierdo', mano: 'Mano Izquierda', icon: '☝️', short: 'Índice I.' }
];

interface ConfiguracionEmpresaProps {
  config: CompanyConfig;
  onSaveConfig: (newConfig: CompanyConfig) => void;
  currentUser: User;
  getApiUrl: (path: string) => string;
  onReloadUsers?: () => void;
  onWipeData?: (mode: 'inventory' | 'sales' | 'clients' | 'all' | 'stock' | 'client_balances' | 'accionistas') => void;
}

const MODULOS_PERMISOS = [
  { id: 'caja', label: 'F1 Caja / POS' },
  { id: 'inventario', label: 'F2 Inventario' },
  { id: 'ventas', label: 'F3 Historial Ventas' },
  { id: 'clientes', label: 'F4 Clientes' },
  { id: 'proveedores', label: 'F5 Proveedores & Compras' },
  { id: 'inversiones', label: '💼 F6 Inversiones & Socios' },
  { id: 'documentos', label: '🛡️ F7 Documentos Legales' },
  { id: 'tasa', label: 'F9 Tasa de Cambio' },
  { id: 'config', label: 'F10 Configuración' },
  { id: 'movil', label: '📱 Acceso y Control Móvil' }
];

const ACCIONES_PERMISOS = [
  { id: 'ver', label: 'Ver' },
  { id: 'crear', label: 'Crear' },
  { id: 'editar', label: 'Editar' },
  { id: 'eliminar', label: 'Eliminar' }
];

const MODULE_GUIDES_MAP: Record<string, { title: string; ver: string; crear: string; editar: string; eliminar: string }> = {
  caja: {
    title: 'F1 CAJA / POS',
    ver: 'Consulta de precios y búsqueda de productos',
    crear: 'Procesar ventas, aperturar turno y cobros (Efectivo, PM, Zelle, Tarjeta)',
    editar: 'Descuentos especiales, Entradas/Salidas de dinero y Pausar compras',
    eliminar: 'Devolución de productos, anulación de ítems y Cierre de Caja'
  },
  inventario: {
    title: 'F2 INVENTARIO',
    ver: 'Ver catálogo de productos y existencias',
    crear: 'Agregar producto, Carga por Factura y Carga Masiva (PDF/CSV)',
    editar: 'Editar Precios, Modificar Producto, Ajuste General, Ajuste Masivo Stock',
    eliminar: 'Eliminar productos del catálogo (requiere existencia 0)'
  },
  ventas: {
    title: 'F3 HISTORIAL VENTAS',
    ver: 'Ver histórico de facturas, ventas pasadas y cierres',
    crear: 'Exportar reportes de ventas a PDF / Excel',
    editar: 'Reimprimir comprobantes y ver detalle de costos/utilidades',
    eliminar: 'Anular facturas o ventas procesadas'
  },
  clientes: {
    title: 'F4 CLIENTES',
    ver: 'Ver catálogo y directorio de clientes',
    crear: 'Registrar nuevo cliente',
    editar: 'Modificar datos del cliente, límite de crédito y registrar Abonos',
    eliminar: 'Eliminar cliente de la base de datos (requiere saldo 0)'
  },
  proveedores: {
    title: 'F5 PROVEEDORES & COMPRAS',
    ver: 'Ver catálogo de proveedores, compras, Cuentas por Pagar y cotizaciones',
    crear: 'Registrar proveedor, recibir compras y solicitar cotizaciones',
    editar: 'Modificar datos, abonar/pagar a cuentas por pagar y convertir cotizaciones a compra',
    eliminar: 'Eliminar proveedores (sin saldo deudor), cancelar cotizaciones'
  },
  inversiones: {
    title: '💼 F6 INVERSIONES & SOCIOS',
    ver: 'Ver módulo de capital, socios, aportes, dividendos y liquidez',
    crear: 'Registrar nuevo socio, aportar capital o inyectar fondos',
    editar: 'Modificar datos de accionistas y ajustar retiros/dividendos',
    eliminar: 'Retirar o liquidar participaciones de socios'
  },
  documentos: {
    title: '🛡️ F7 DOCUMENTOS LEGALES',
    ver: 'Acceso a consultar la bóveda de documentos legales y fiscales',
    crear: 'Cargar nuevos documentos legales (RIF, Registro, Licencia, Solvencias)',
    editar: 'Modificar títulos, fechas de emisión, vencimiento y categorías de documentos',
    eliminar: 'Eliminar documentos del repositorio de la empresa'
  },
  tasa: {
    title: 'F9 TASA DE CAMBIO',
    ver: 'Ver tasa activa y tabla de historial',
    crear: 'Registrar actualización de tasa',
    editar: 'Cambiar tasa activa o alternar modo (Manual / Auto BCV)',
    eliminar: 'Eliminar registros del historial de tasas'
  },
  config: {
    title: 'F10 CONFIGURACIÓN',
    ver: 'Consultar información de la empresa',
    crear: 'Crear nuevos Usuarios y Perfiles de Rol',
    editar: 'Modificar RIF, Nombre, Impresoras, Básculas e Integración WhatsApp',
    eliminar: 'Desconectar sesiones activas en red y borrar perfiles/usuarios'
  },
  movil: {
    title: '📱 ACCESO Y CONTROL MÓVIL',
    ver: 'Ver botones Vista Móvil y Conectar Celular en el encabezado',
    crear: 'Generar códigos QR de sincronización para smartphones',
    editar: 'Permitir comandos gerenciales desde el teléfono',
    eliminar: 'Desconectar sesiones móviles sincronizadas'
  }
};


const DEFAULT_WA_TEMPLATE = `📊 *REPORTE DE ARQUEO Y CIERRE DE CAJA*

🗓️ *Apertura:* {fechaApertura}
🔒 *Cierre:* {fechaCierre}
👤 *Cajero:* {usuario}
🖥️ *Terminal:* {terminal}
🧾 *Tickets Emitidos:* {totalTickets}

💵 *EFECTIVO ESPERADO EN GAVETA:*
• Dólares (USD): $ {dineroEnCajaExpected}
• Bolívares (VES): Bs {expectedVes}

📥 *EFECTIVO FÍSICO RECIBIDO:*
• Dólares (USD): $ {realUsd}
• Bolívares (VES): Bs {realVes}

⚖️ *DIFERENCIA (BALANCE):*
• Dólares (USD): {diffUsd}
• Bolívares (VES): {diffVes}

💳 *INGRESOS POR MEDIOS DE PAGO:*
{desglosePagos}

🛍️ *VENTAS TOTALES DEL TURNO:* $ {ventaTotalUsd} USD
📉 *DESCUENTOS APLICADOS:* $ {descuentosUsd} USD
💰 *UTILIDAD NETA DEL TURNO:* $ {utilidadNetaUsd} USD

*WinterPosAL Cloud System*`;


const DEFAULT_UTILIDADES_WA_TEMPLATE = `💼 *REPORTE DE UTILIDADES Y GASTOS OPERATIVOS*
🏬 *{empresa}*
📅 *Fecha:* {fecha}
💱 *Tasa BCV:* {tasaBcv} Bs/USD

📊 *RESUMEN FINANCIERO:*
📈 *Utilidad Bruta:* ${'{utilidadBrutaUsd}'} USD | Bs {utilidadBrutaVes} VES
🔻 *(-) Gastos Deducibles:* -${'{totalGastosUsd}'} USD | -Bs {totalGastosVes} VES
💰 *(=) Utilidad Neta Distribuable:* *${'{utilidadNetaUsd}'} USD* | *Bs {utilidadNetaVes} VES*

📝 *DESGLOSE DE GASTOS OPERATIVOS ({cantGastos}):*
{desgloseGastos}

👥 *MONTO A COBRAR POR ACCIONISTA:*
{desgloseAccionistas}`;

const DEFAULT_COBRO_CLIENTES_WA_TEMPLATE = `👤 *RECORDATORIO DE PAGO DE CUENTA*

🏬 *{empresa}*
📅 *Fecha:* {fecha}
👤 *Cliente:* {cliente}
🆔 *Cédula/RIF:* {cedulaRif}

🚨 *Estimado(a) cliente, le enviamos un cordial saludo para recordarle su estado de cuenta:*

💰 *Monto Adeudado:* *${'{saldoPendienteUsd}'} USD*
🇻🇪 *Monto en Bolívares (Tasa BCV {tasaBcv}):* *Bs {saldoPendienteVes}*

💳 *Límite de Crédito:* ${'{limiteCreditoUsd}'} USD
✅ *Crédito Disponible:* ${'{creditoDisponibleUsd}'} USD

🙏 *Agradecemos realizar su abono a la brevedad posible para mantener activo su margen de crédito. ¡Gracias por su preferencia!*`;

export default function ConfiguracionEmpresa({ 
  config, 
  onSaveConfig, 
  currentUser, 
  getApiUrl, 
  onReloadUsers,
  onWipeData
}: ConfiguracionEmpresaProps) {
  const { showAlert, showConfirm } = useDialog();
  // Navigation tabs
  const [activeTab, setActiveTab] = useState<'empresa' | 'usuarios' | 'perifericos' | 'db' | 'whatsapp' | 'pagomovil' | 'cashea' | 'diagnostico'>('empresa');
  const [subTabUsers, setSubTabUsers] = useState<'users' | 'roles' | 'sesiones' | 'politicas' | 'masterpass'>('users');
  const [showMasterPassModal, setShowMasterPassModal] = useState(false);
  const [masterPassTarget, setMasterPassTarget] = useState<'db' | 'diagnostico'>('db');
  const [dbUnlocked, setDbUnlocked] = useState(false);
  const [diagAuthToken, setDiagAuthToken] = useState('');
  // Master Pass state
  const [mpCurrentPass, setMpCurrentPass] = useState('');
  const [mpNewPass, setMpNewPass] = useState('');
  const [mpConfirmPass, setMpConfirmPass] = useState('');
  const [mpShowCurrent, setMpShowCurrent] = useState(false);
  const [mpShowNew, setMpShowNew] = useState(false);
  const [mpMessage, setMpMessage] = useState<{type: 'success' | 'error'; text: string} | null>(null);
  const [mpLoading, setMpLoading] = useState(false);
  const [activeSessionsList, setActiveSessionsList] = useState<any[]>([]);
  const [openCajasList, setOpenCajasList] = useState<any[]>([]);
  const [activeGuideModule, setActiveGuideModule] = useState<string>('inventario');
  const [onlyClientBalances, setOnlyClientBalances] = useState(false);

  const fetchActiveSessions = async () => {
    try {
      const res = await fetch(getApiUrl('/users/active-sessions'));
      if (res.ok) {
        const data = await res.json();
        setActiveSessionsList(data);
      }
    } catch (_) {}
  };

  const fetchOpenCajas = async () => {
    try {
      const res = await fetch(getApiUrl('/cajas/abiertas'));
      if (res.ok) {
        const data = await res.json();
        setOpenCajasList(data);
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (subTabUsers === 'sesiones') {
      fetchActiveSessions();
      fetchOpenCajas();
      const interval = setInterval(() => {
        fetchActiveSessions();
        fetchOpenCajas();
      }, 5000);
      return () => clearInterval(interval);
    }
  }, [subTabUsers]);

  const handleForceCloseCaja = async (caja: any) => {
    const ok = await showConfirm(
      `¿Desea forzar el CIERRE del turno/caja de "${caja.usuarioNombre || caja.usuario}" en la estación "${caja.terminal}"?\n\nEsta acción registrará el cierre en el historial y liberará la estación de inmediato para que el usuario pueda ingresar normalmente.`,
      'Forzar Cierre de Turno Remoto',
      { confirmLabel: '🔒 Forzar Cierre de Caja', isDanger: true }
    );
    if (ok) {
      try {
        const res = await fetch(getApiUrl('/cajas/forzar-cierre'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cajaId: caja.id,
            adminName: currentUser.nombre || currentUser.usuario || 'ADMINISTRADOR'
          })
        });
        const data = await res.json();
        if (data.success) {
          showAlert(`La caja de "${caja.usuarioNombre || caja.usuario}" (${caja.terminal}) fue cerrada y liberada exitosamente.`, 'Turno de Caja Liberado', 'success');
          fetchOpenCajas();
          fetchActiveSessions();
        } else {
          showAlert(data.message || 'Error al forzar cierre de la caja.', 'Error', 'error');
        }
      } catch (err: any) {
        showAlert('Error de comunicación con el servidor: ' + err.message, 'Error', 'error');
      }
    }
  };

  const handleForceDisconnectSession = async (userId: number | string, username: string) => {
    const ok = await showConfirm(
      `¿Desea desconectar la reserva de sesión en red de "${username}"? (Se liberará el registro de la terminal para permitir reconexión sin cerrar la aplicación del usuario).`,
      'Desconectar Terminal de Red',
      { confirmLabel: 'Desconectar Terminal', isDanger: false }
    );
    if (ok) {
      try {
        await fetch(getApiUrl(`/users/active-sessions/${userId}`), { method: 'DELETE' });
        setSuccessMsg(`Registro de red de ${username} liberado correctamente.`);
        setTimeout(() => setSuccessMsg(''), 4000);
        fetchActiveSessions();
      } catch (_) {
        setErrorMsg('Error al intentar liberar la sesión.');
        setTimeout(() => setErrorMsg(''), 4000);
      }
    }
  };

  const handleForceLogoutSession = async (userId: number | string, username: string) => {
    const ok = await showConfirm(
      `¿Desea expulsar a "${username}" del sistema? Su sesión será cerrada de inmediato y será enviado a la pantalla de login.`,
      'Expulsar y Cerrar Sesión',
      { confirmLabel: 'Expulsar Usuario (Logout)', isDanger: true }
    );
    if (ok) {
      try {
        await fetch(getApiUrl(`/users/force-logout/${userId}`), { method: 'POST' });
        setSuccessMsg(`Usuario ${username} expulsado del sistema correctamente.`);
        setTimeout(() => setSuccessMsg(''), 4000);
        fetchActiveSessions();
      } catch (_) {
        setErrorMsg('Error al intentar expulsar al usuario.');
        setTimeout(() => setErrorMsg(''), 4000);
      }
    }
  };
  
  // WhatsApp bot states
  const [waConfig, setWaConfig] = useState({
    enabled: false,
    groupId: '',
    groupName: 'Grupo de Cierres POS',
    messageTemplate: '',
    utilidadesMessageTemplate: '',
    cobroClientesMessageTemplate: ''
  });
  const [waTemplateTab, setWaTemplateTab] = useState<'cierre' | 'utilidades' | 'cobro_clientes'>('cierre');
  const [waStatus, setWaStatus] = useState<any>({
    status: 'DISCONNECTED',
    qr: '',
    isMock: false,
    isAutoRetrying: false,
    autoRetryAttempt: 0,
    detectedChromePath: '',
    lastError: null
  });
  const [isWaLoading, setIsWaLoading] = useState(false);
  const [isInstallingChrome, setIsInstallingChrome] = useState(false);
  const [isUnlockingSession, setIsUnlockingSession] = useState(false);
  const [isResettingSession, setIsResettingSession] = useState(false);
  const [isRestartingWa, setIsRestartingWa] = useState(false);
  const [isLoggingOutWa, setIsLoggingOutWa] = useState(false);
  
  // Success states
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Pago Móvil Tunnel Integration States
  const [pmTunnelStatus, setPmTunnelStatus] = useState<any>({
    status: 'stopped',
    publicUrl: '',
    webhookUrl: '',
    autoStart: false,
    token: '',
    customDomain: '',
    logs: [],
    hasActiveProcess: false
  });
  const [pmStarting, setPmStarting] = useState(false);
  const [pmStopping, setPmStopping] = useState(false);
  const [pmSaving, setPmSaving] = useState(false);
  const [pmCopiedUrl, setPmCopiedUrl] = useState(false);
  const [pmAutoStart, setPmAutoStart] = useState(false);
  const pmConfigLoadedRef = useRef(false);
  const [pmToken, setPmToken] = useState(() => localStorage.getItem('pos_pago_movil_token') || '');
  const [pmCustomDomain, setPmCustomDomain] = useState(() => localStorage.getItem('pos_pago_movil_domain') || '');
  const [tunnelProvider, setTunnelProvider] = useState<'localtunnel' | 'cloudflare' | 'ngrok'>(() => {
    return (localStorage.getItem('pos_tunnel_provider') as 'localtunnel' | 'cloudflare' | 'ngrok') || 'localtunnel';
  });
  const [ltSubdomain, setLtSubdomain] = useState(() => localStorage.getItem('pos_lt_subdomain') || 'winterpos-niquitao-caja');
  const [ngrokAuthtoken, setNgrokAuthtoken] = useState(() => localStorage.getItem('pos_ngrok_authtoken') || '');
  const [ngrokDomain, setNgrokDomain] = useState(() => localStorage.getItem('pos_ngrok_domain') || '');
  const [showNgrokTokenText, setShowNgrokTokenText] = useState(false);
  const [showNgrokGuide, setShowNgrokGuide] = useState(false);
  const [pmTestPhone, setPmTestPhone] = useState('04121234567');
  const [pmTestRef, setPmTestRef] = useState('987654321');
  const [pmTestMonto, setPmTestMonto] = useState('150.00');
  const [pmTestingSms, setPmTestingSms] = useState(false);
  const [pmTestResult, setPmTestResult] = useState<any>(null);
  const [showPmTokenGuide, setShowPmTokenGuide] = useState(false);
  const [showTokenText, setShowTokenText] = useState(false);

  // Estados para API Oficial BDV Conciliación
  const [pmSubSection, setPmSubSection] = useState<'bdv_api' | 'sms_tunnel'>('bdv_api');
  const [bdvApiKey, setBdvApiKey] = useState('070597925FCE6DBE6243E4915DD81EB6');
  const [showBdvKeyText, setShowBdvKeyText] = useState(false);
  const [bdvAmbiente, setBdvAmbiente] = useState<'produccion' | 'calidad'>('produccion');
  const [bdvTelefonos, setBdvTelefonos] = useState<Array<{ telefono: string; alias: string; esDefault: boolean }>>([]);
  const [nuevoBdvTel, setNuevoBdvTel] = useState('');
  const [nuevoBdvAlias, setNuevoBdvAlias] = useState('');
  const [isTestingBdv, setIsTestingBdv] = useState(false);
  const [bdvTestStatus, setBdvTestStatus] = useState<any>(null);
  const [isSavingBdv, setIsSavingBdv] = useState(false);

  const fetchBdvConfig = async () => {
    try {
      const res = await fetch(getApiUrl('/conciliacion/bdv/config'));
      if (res.ok) {
        const d = await res.json();
        if (d.success) {
          if (d.bdvApiKey) setBdvApiKey(d.bdvApiKey);
          if (d.bdvAmbiente) setBdvAmbiente(d.bdvAmbiente);
          if (Array.isArray(d.bdvTelefonosDestino)) {
            const list = d.bdvTelefonosDestino.map((item: any, idx: number) => {
              if (typeof item === 'string') {
                return { telefono: item, alias: `Línea ${idx + 1}`, esDefault: item === d.bdvTelefonoDefault || idx === 0 };
              }
              return {
                telefono: item.telefono || '',
                alias: item.alias || `Línea ${idx + 1}`,
                esDefault: !!item.esDefault || item.telefono === d.bdvTelefonoDefault
              };
            }).filter((x: any) => x.telefono);
            setBdvTelefonos(list);
          }
        }
      }
    } catch (_) {}
  };

  const handleSaveBdvConfig = async () => {
    setIsSavingBdv(true);
    try {
      const def = bdvTelefonos.find(t => t.esDefault)?.telefono || bdvTelefonos[0]?.telefono || '';
      const res = await fetch(getApiUrl('/conciliacion/bdv/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bdvApiKey: bdvApiKey.trim(),
          bdvAmbiente,
          bdvTelefonosDestino: bdvTelefonos,
          bdvTelefonoDefault: def
        })
      });
      const data = await res.json();
      if (data.success) {
        setSuccessMsg('✅ Configuración del API BDV guardada exitosamente.');
        setTimeout(() => setSuccessMsg(''), 4000);
      } else {
        showAlert(data.message || 'Error al guardar configuración BDV', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert('Error de conexión con el servidor: ' + err.message, 'Error', 'error');
    } finally {
      setIsSavingBdv(false);
    }
  };

  const handleTestBdvConn = async () => {
    setIsTestingBdv(true);
    setBdvTestStatus(null);
    try {
      const res = await fetch(getApiUrl('/conciliacion/bdv/probar-conexion'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: bdvApiKey.trim(),
          ambiente: bdvAmbiente
        })
      });
      const data = await res.json();
      setBdvTestStatus(data);
    } catch (err: any) {
      setBdvTestStatus({ success: false, message: 'Error de conexión: ' + err.message });
    } finally {
      setIsTestingBdv(false);
    }
  };

  const handleAddBdvPhone = () => {
    const clean = nuevoBdvTel.replace(/\D/g, '');
    if (clean.length < 10 || clean.length > 12) {
      showAlert('Por favor ingrese un número de teléfono válido (ej: 04121234567).', 'Número Inválido', 'warning');
      return;
    }
    const finalTel = clean.startsWith('58') ? '0' + clean.substring(2) : clean.startsWith('0') ? clean : '0' + clean;
    if (bdvTelefonos.some(t => t.telefono === finalTel)) {
      showAlert('Este número ya está en la lista de teléfonos autorizados.', 'Número Duplicado', 'warning');
      return;
    }
    const isFirst = bdvTelefonos.length === 0;
    setBdvTelefonos(prev => [
      ...prev,
      {
        telefono: finalTel,
        alias: nuevoBdvAlias.trim() || `Línea ${prev.length + 1}`,
        esDefault: isFirst
      }
    ]);
    setNuevoBdvTel('');
    setNuevoBdvAlias('');
  };

  const handleRemoveBdvPhone = (index: number) => {
    setBdvTelefonos(prev => {
      const updated = prev.filter((_, i) => i !== index);
      if (updated.length > 0 && !updated.some(t => t.esDefault)) {
        updated[0].esDefault = true;
      }
      return updated;
    });
  };

  const handleSetDefaultBdvPhone = (index: number) => {
    setBdvTelefonos(prev => prev.map((t, i) => ({
      ...t,
      esDefault: i === index
    })));
  };


  const fetchPmTunnelStatus = async (forceLoadInputs = false) => {
    try {
      const res = await fetch(getApiUrl('/conciliacion/tunnel/status'));
      if (res.ok) {
        const data = await res.json();
        setPmTunnelStatus(data);
        if (typeof data.autoStart === 'boolean') {
          setPmAutoStart(data.autoStart);
        }
        // Únicamente actualizar los campos de texto al entrar por primera vez o si se fuerza, NUNCA durante el sondeo
        if (forceLoadInputs || !pmConfigLoadedRef.current) {
          pmConfigLoadedRef.current = true;
          if (data.tunnelProvider) {
            setTunnelProvider(data.tunnelProvider);
            localStorage.setItem('pos_tunnel_provider', data.tunnelProvider);
          }
          const serverLtSub = (data.localtunnelSubdomain || 'winterpos-niquitao-caja').trim();
          setLtSubdomain(serverLtSub);
          if (serverLtSub) {
            localStorage.setItem('pos_lt_subdomain', serverLtSub);
          }
          const serverToken = (data.token || data.tunnelToken || data.cloudflareTunnelToken || '').trim();
          setPmToken(serverToken);
          if (serverToken) {
            localStorage.setItem('pos_pago_movil_token', serverToken);
          } else {
            localStorage.removeItem('pos_pago_movil_token');
          }
          const serverDomain = (data.customDomain || '').trim();
          setPmCustomDomain(serverDomain);
          if (serverDomain) {
            localStorage.setItem('pos_pago_movil_domain', serverDomain);
          } else {
            localStorage.removeItem('pos_pago_movil_domain');
          }
          const serverNgrokToken = (data.ngrokAuthtoken || '').trim();
          setNgrokAuthtoken(serverNgrokToken);
          if (serverNgrokToken) {
            localStorage.setItem('pos_ngrok_authtoken', serverNgrokToken);
          } else {
            localStorage.removeItem('pos_ngrok_authtoken');
          }
          const serverNgrokDom = (data.ngrokDomain || '').trim();
          setNgrokDomain(serverNgrokDom);
          if (serverNgrokDom) {
            localStorage.setItem('pos_ngrok_domain', serverNgrokDom);
          } else {
            localStorage.removeItem('pos_ngrok_domain');
          }
        }
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (activeTab === 'pagomovil') {
      fetchBdvConfig();
      fetchPmTunnelStatus(false);
      const interval = setInterval(() => {
        fetchPmTunnelStatus(false);
      }, 3500);
      return () => clearInterval(interval);
    }
  }, [activeTab]);

  const handleStartPmTunnel = async () => {
    setPmStarting(true);
    try {
      const res = await fetch(getApiUrl('/conciliacion/tunnel/start'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: pmToken.trim() })
      });
      const data = await res.json();
      if (data.success) {
        setSuccessMsg('Iniciando servicio de túnel seguro en segundo plano...');
        setTimeout(() => setSuccessMsg(''), 4000);
        setTimeout(() => fetchPmTunnelStatus(false), 1500);
        setTimeout(() => fetchPmTunnelStatus(false), 3500);
        setTimeout(() => fetchPmTunnelStatus(false), 6000);
      } else {
        showAlert(data.message || 'Error al iniciar túnel', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert('Error de conexión: ' + err.message, 'Error', 'error');
    } finally {
      setPmStarting(false);
    }
  };

  const handleStopPmTunnel = async () => {
    setPmStopping(true);
    try {
      const res = await fetch(getApiUrl('/conciliacion/tunnel/stop'), { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        setSuccessMsg('Túnel detenido en segundo plano.');
        setTimeout(() => setSuccessMsg(''), 4000);
        fetchPmTunnelStatus(false);
      }
    } catch (err: any) {
      showAlert('Error al detener túnel: ' + err.message, 'Error', 'error');
    } finally {
      setPmStopping(false);
    }
  };

  const handleSavePmConfig = async (newAutoStart?: boolean) => {
    setPmSaving(true);
    const autoVal = typeof newAutoStart === 'boolean' ? newAutoStart : pmAutoStart;
    const cleanToken = pmToken.trim();
    const cleanDomain = pmCustomDomain.trim();
    const cleanNgrokToken = ngrokAuthtoken.trim();
    const cleanNgrokDomain = ngrokDomain.trim();

    const cleanLtSub = ltSubdomain.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    localStorage.setItem('pos_lt_subdomain', cleanLtSub);

    localStorage.setItem('pos_tunnel_provider', tunnelProvider);

    if (cleanToken) {
      localStorage.setItem('pos_pago_movil_token', cleanToken);
    } else {
      localStorage.removeItem('pos_pago_movil_token');
    }

    if (cleanDomain) {
      localStorage.setItem('pos_pago_movil_domain', cleanDomain);
    } else {
      localStorage.removeItem('pos_pago_movil_domain');
    }

    if (cleanNgrokToken) {
      localStorage.setItem('pos_ngrok_authtoken', cleanNgrokToken);
    } else {
      localStorage.removeItem('pos_ngrok_authtoken');
    }

    if (cleanNgrokDomain) {
      localStorage.setItem('pos_ngrok_domain', cleanNgrokDomain);
    } else {
      localStorage.removeItem('pos_ngrok_domain');
    }

    try {
      const res = await fetch(getApiUrl('/conciliacion/tunnel/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tunnelProvider,
          autoStartTunnel: autoVal,
          localtunnelSubdomain: cleanLtSub,
          tunnelToken: cleanToken,
          cloudflareTunnelToken: cleanToken,
          token: cleanToken,
          customDomain: cleanDomain,
          ngrokAuthtoken: cleanNgrokToken,
          ngrokDomain: cleanNgrokDomain,
          restartTunnel: pmTunnelStatus.hasActiveProcess
        })
      });
      const data = await res.json();
      if (data.success) {
        setSuccessMsg('Configuración de Pago Móvil guardada exitosamente.');
        setTimeout(() => setSuccessMsg(''), 4000);
        fetchPmTunnelStatus(false);
      } else {
        showAlert(data.message || 'Error al guardar configuración', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert('Error al conectar con el servidor: ' + err.message, 'Error', 'error');
    } finally {
      setPmSaving(false);
    }
  };

  const handleTestSmsWebhook = async () => {
    setPmTestingSms(true);
    setPmTestResult(null);
    try {
      const testMsg = `PagoMovil BDV: Recibiste Bs ${pmTestMonto} de ${pmTestPhone} Ref: ${pmTestRef} el ${new Date().toLocaleDateString('es-VE')} ${new Date().toLocaleTimeString('es-VE')}`;
      const targetUrl = pmTunnelStatus.webhookUrl || getApiUrl('/conciliacion/sms-webhook');
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ smsText: testMsg })
      });
      const data = await res.json();
      setPmTestResult(data);
      if (data.success && data.saved) {
        setSuccessMsg(`¡SMS de prueba validado con éxito! Ref: ${pmTestRef}`);
        setTimeout(() => setSuccessMsg(''), 5000);
      } else {
        showAlert('El webhook respondió pero no guardó el movimiento: ' + JSON.stringify(data), 'Atención', 'warning');
      }
    } catch (err: any) {
      setPmTestResult({ error: err.message });
      showAlert('Error al enviar webhook de prueba: ' + err.message, 'Error de Envío', 'error');
    } finally {
      setPmTestingSms(false);
    }
  };

  const handleCopyPmWebhook = () => {
    const url = pmTunnelStatus.webhookUrl || `${window.location.protocol}//${window.location.hostname}:5000/api/conciliacion/sms-webhook`;
    navigator.clipboard.writeText(url);
    setPmCopiedUrl(true);
    setTimeout(() => setPmCopiedUrl(false), 2500);
  };

  // 1. Tab Empresa - States
  const [formData, setFormData] = useState<CompanyConfig>(() => ({
    ...config,
    permitir_multisesion: config.permitir_multisesion !== false,
    compartir_apertura_caja: config.compartir_apertura_caja !== false,
    mostrar_fotos_en_buscador_pos: config.mostrar_fotos_en_buscador_pos !== false,
    tamano_foto_buscador_pos: config.tamano_foto_buscador_pos || 'mediana',
    limite_productos_buscador_pos: config.limite_productos_buscador_pos || 5,
    moneda_ticket_default: config.moneda_ticket_default || 'USD'
  }));

  useEffect(() => {
    setFormData({
      ...config,
      permitir_multisesion: config.permitir_multisesion !== false,
      compartir_apertura_caja: config.compartir_apertura_caja !== false,
      mostrar_fotos_en_buscador_pos: config.mostrar_fotos_en_buscador_pos !== false,
      tamano_foto_buscador_pos: config.tamano_foto_buscador_pos || 'mediana',
      limite_productos_buscador_pos: config.limite_productos_buscador_pos || 5,
      moneda_ticket_default: config.moneda_ticket_default || 'USD'
    });
  }, [config]);

  // 2. Tab Usuarios & Roles - States
  const [userList, setUserList] = useState<User[]>([]);
  const [roleList, setRoleList] = useState<Role[]>([]);
  
  // User Modal / Form States
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [userForm, setUserForm] = useState({
    usuario: '',
    nombre: '',
    rol: 'vendedor',
    clave: 'admin*',
    estado: 'Activo' as 'Activo' | 'Inactivo',
    huella_template: undefined as string | undefined,
    huella_dedo: 'Índice Derecho' as string,
    huella_fecha: undefined as string | undefined,
    huellas: [] as UserFingerprint[],
    permisos: {} as any
  });
  const [activeScanningFinger, setActiveScanningFinger] = useState<string | null>(null);

  // Role Modal / Form States
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleForm, setRoleForm] = useState({
    nombre: '',
    permisos: {} as any
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showUserModal || editingUser) {
          e.preventDefault(); e.stopPropagation();
          setShowUserModal(false);
          setEditingUser(null);
          return;
        }
        if (showRoleModal || editingRole) {
          e.preventDefault(); e.stopPropagation();
          setShowRoleModal(false);
          setEditingRole(null);
          return;
        }
        if (showMasterPassModal) {
          e.preventDefault(); e.stopPropagation();
          setShowMasterPassModal(false);
          return;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [showUserModal, editingUser, showRoleModal, editingRole, showMasterPassModal]);

  // 3. Tab Perifericos - States
  const [printerConfig, setPrinterConfig] = useState<PrinterConfig>(() => {
    const saved = localStorage.getItem('pos_printer_config');
    return saved ? JSON.parse(saved) : {
      puerto: 'SISTEMA',
      ipAddress: '',
      anchoPapel: '80mm',
      cortarAutomatico: true,
      copiaTicket: false
    };
  });
  const [scaleConfig, setScaleConfig] = useState<ScaleConfig>(() => {
    const saved = localStorage.getItem('pos_scale_config');
    return saved ? JSON.parse(saved) : {
      puerto: 'MANUAL',
      baudRate: 9600,
      protocolo: 'CAS',
      taraPrevia: 0
    };
  });
  const [fiscalPrinterConfig, setFiscalPrinterConfig] = useState<{
    modelo: string;
    puerto: string;
    baudRate: number;
    serialMaquina: string;
    ipSpooler: string;
    reporteZAutomatico: boolean;
    imprimirIgtf: boolean;
    exigirRifCliente: boolean;
    imprimirCopiaFiscal: boolean;
    estadoFiscal: string;
    tipoDocumentoDefault?: 'FACTURA_FISCAL' | 'NOTA_ENTREGA';
    imprentaRif?: string;
    imprentaRazonSocial?: string;
    providenciaSeniat?: string;
    rangoControlDesde?: string;
    rangoControlHasta?: string;
  }>(() => {
    const saved = localStorage.getItem('pos_fiscal_printer_config');
    const defaultDoc = (localStorage.getItem('pos_default_tipo_documento') as any) || 'FACTURA_FISCAL';
    return saved ? { tipoDocumentoDefault: defaultDoc, ...JSON.parse(saved) } : {
      modelo: 'HKA_FACTORY',
      puerto: 'COM1',
      baudRate: 9600,
      serialMaquina: '',
      ipSpooler: '127.0.0.1:8080',
      reporteZAutomatico: true,
      imprimirIgtf: true,
      exigirRifCliente: true,
      imprimirCopiaFiscal: false,
      estadoFiscal: 'ACTIVA',
      tipoDocumentoDefault: defaultDoc,
      imprentaRif: '',
      imprentaRazonSocial: '',
      providenciaSeniat: '',
      rangoControlDesde: '00-00000001',
      rangoControlHasta: '00-00005000'
    };
  });

  // 3.1 Biometric Fingerprint Reader (Futronic FS88 & Multi-Reader)
  const [biometricConfig, setBiometricConfig] = useState<BiometricConfig>(() => {
    const fromCompany = config?.biometrico;
    const fromLocal = localStorage.getItem('pos_biometric_config');
    const parsedLocal = fromLocal ? JSON.parse(fromLocal) : null;
    return parsedLocal || fromCompany || {
      habilitado: false,
      proveedor: 'FUTRONIC',
      modoAutenticacion: '1_A_N',
      puertoServicio: 8088,
      urlServicio: 'http://127.0.0.1:8088',
      umbralSeguridad: 'NORMAL',
      permitirFallbackClave: true,
      autorizarMasterPass: true,
      autoEscanearEnLogin: true
    };
  });
  const [bioTesting, setBioTesting] = useState(false);
  const [bioTestResult, setBioTestResult] = useState<{ online: boolean; message: string; device?: string } | null>(null);
  const [bioScanning, setBioScanning] = useState(false);
  const [bioScanFeedback, setBioScanFeedback] = useState<string>('');
  const [userBioScanning, setUserBioScanning] = useState(false);
  const [userBioFeedback, setUserBioFeedback] = useState<string>('');

  // 4. Tab Base de Datos - States & Google Drive Cloud Backup
  const [dbConfirmWord, setDbConfirmWord] = useState('');
  const [dbBackupSchedule, setDbBackupSchedule] = useState(() => {
    return localStorage.getItem('pos_backup_schedule') || 'Diario';
  });
  const [backupHour, setBackupHour] = useState(() => {
    return localStorage.getItem('pos_backup_hour') || '02:00';
  });
  const [backupHour2, setBackupHour2] = useState(() => {
    return localStorage.getItem('pos_backup_hour2') || '14:00';
  });
  const [backupSpecificDate, setBackupSpecificDate] = useState(() => {
    return localStorage.getItem('pos_backup_specific_date') || '';
  });
  const [backupDir, setBackupDir] = useState(() => {
    return localStorage.getItem('pos_backup_dir') || '';
  });

  const [gdriveConfig, setGdriveConfig] = useState({
    enabled: false,
    method: 'WEBHOOK',
    webhookUrl: '',
    folderId: '',
    folderName: 'WinterPOS_Backups',
    accessToken: '',
    lastSync: null as string | null,
    lastStatus: 'PENDING'
  });
  const [gdriveTesting, setGdriveTesting] = useState(false);
  const [gdriveSyncing, setGdriveSyncing] = useState(false);
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);

  const fetchGDriveConfig = async () => {
    try {
      const res = await fetch(getApiUrl('/backup/gdrive-config'));
      if (res.ok) {
        const data = await res.json();
        setGdriveConfig(data);
      }
    } catch (_) {}
  };

  useEffect(() => {
    if (activeTab === 'db') {
      fetchGDriveConfig();
      fetch(getApiUrl('/db/backup/schedule'))
        .then(res => res.json())
        .then(data => {
          if (data) {
            if (data.schedule) setDbBackupSchedule(data.schedule);
            if (data.hour) setBackupHour(data.hour);
            if (data.hour2) setBackupHour2(data.hour2);
            if (data.specificDate) setBackupSpecificDate(data.specificDate);
            if (data.backupDir) {
              setBackupDir(data.backupDir);
              localStorage.setItem('pos_backup_dir', data.backupDir);
            } else if (data.defaultBackupDir) {
              setBackupDir(data.defaultBackupDir);
            }
          }
        })
        .catch(_ => {});
    }
  }, [activeTab]);

  // Fetch users & roles list
  const fetchUsersAndRoles = async () => {
    try {
      const resUsers = await fetch(getApiUrl('/users'));
      if (resUsers.ok) {
        const uData = await resUsers.json();
        setUserList(uData);
      }
      const resRoles = await fetch(getApiUrl('/roles'));
      if (resRoles.ok) {
        const rData = await resRoles.json();
        setRoleList(rData);
      }
    } catch (err) {
      console.error('Error fetching users and roles:', err);
    }
  };

  useEffect(() => {
    if (activeTab === 'usuarios') {
      fetchUsersAndRoles();
    }
  }, [activeTab]);

  const fetchWaStatus = async () => {
    try {
      const res = await fetch(getApiUrl('/whatsapp/status'));
      if (res.ok) {
        const data = await res.json();
        setWaStatus(data);
        if (data.config) {
          let currentTmpl = data.config.messageTemplate;
          const isOldDefault = !currentTmpl || (
            currentTmpl.includes('EFECTIVO ESPERADO EN GAVETA') &&
            !currentTmpl.includes('{totalTickets}') &&
            !currentTmpl.includes('{desglosePagos}')
          );
          if (currentTmpl && !currentTmpl.includes('{fechaApertura}') && currentTmpl.includes('{fecha}')) {
            currentTmpl = currentTmpl.replace(/(?:🗓️|📅)?\s*\*Fecha:\*\s*\{fecha\}/g, '🗓️ *Apertura:* {fechaApertura}\n🔒 *Cierre:* {fechaCierre}');
          }
          setWaConfig({
            ...data.config,
            messageTemplate: isOldDefault ? DEFAULT_WA_TEMPLATE : currentTmpl,
            utilidadesMessageTemplate: data.config.utilidadesMessageTemplate || DEFAULT_UTILIDADES_WA_TEMPLATE,
            cobroClientesMessageTemplate: data.config.cobroClientesMessageTemplate || DEFAULT_COBRO_CLIENTES_WA_TEMPLATE
          });
        }
      }
    } catch (err) {
      console.error('Error fetching WhatsApp status:', err);
    }
  };

  const fetchWaStatusOnly = async () => {
    try {
      const res = await fetch(getApiUrl('/whatsapp/status'));
      if (res.ok) {
        const data = await res.json();
        setWaStatus(data);
      }
    } catch (err) {
      console.error('Error fetching WhatsApp status:', err);
    }
  };

  useEffect(() => {
    if (activeTab === 'whatsapp') {
      fetchWaStatus();
      const interval = setInterval(fetchWaStatusOnly, 3000);
      return () => clearInterval(interval);
    }
  }, [activeTab]);

  const handleSaveWaConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsWaLoading(true);
    try {
      const res = await fetch(getApiUrl('/whatsapp/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(waConfig)
      });
      if (res.ok) {
        showToast('Configuración de WhatsApp guardada con éxito.');
        fetchWaStatus();
      } else {
        showAlert('Error al guardar configuración de WhatsApp en el servidor.', 'Error', 'error');
      }
    } catch (err) {
      console.error(err);
      showAlert('Error de conexión con el servidor.', 'Error de Conexión', 'error');
    } finally {
      setIsWaLoading(false);
    }
  };

  const handleSendTestMessage = async () => {
    try {
      const testMsg = `🧪 *WinterPosAL - Mensaje de Prueba*\n\nConexión de WhatsApp activa.\n\n*Fecha:* ${new Date().toLocaleDateString()}\n*Hora:* ${new Date().toLocaleTimeString()}\n*Usuario:* ${currentUser.nombre}`;
      const res = await fetch(getApiUrl('/whatsapp/send-cierre'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', // 1px transparent png
          textSummary: testMsg
        })
      });
      if (res.ok) {
        showAlert('Mensaje de prueba enviado con éxito al grupo.', 'Mensaje Enviado', 'success');
      } else {
        const data = await res.json();
        showAlert(`Error al enviar mensaje de prueba: ${data.error || 'Falla desconocida'}`, 'Error al Enviar', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error de Conexión', 'error');
    }
  };

  const handleUnlockSession = async () => {
    try {
      setIsUnlockingSession(true);
      showToast('Desbloqueando procesos y liberando bloqueos de WhatsApp...');
      const res = await fetch(getApiUrl('/whatsapp/unlock-session'), { method: 'POST' });
      if (res.ok) {
        showAlert('Se cerraron los procesos huérfanos de Chrome en segundo plano y se liberaron los archivos de bloqueo. El servicio de WhatsApp se reinició limpiamente.', 'Sesión Desbloqueada', 'success');
        fetchWaStatus();
      } else {
        let errMsg = 'Desconocido';
        try {
          const text = await res.text();
          try {
            const json = JSON.parse(text);
            errMsg = json.error || json.message || text;
          } catch {
            errMsg = text || `Error HTTP ${res.status}`;
          }
        } catch {
          errMsg = `Error HTTP ${res.status}`;
        }
        showAlert(`Error al desbloquear: ${errMsg}`, 'Error de Desbloqueo', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error de Conexión', 'error');
    } finally {
      setIsUnlockingSession(false);
    }
  };

  const handleResetSession = async () => {
    const ok = await showConfirm(
      '¿Está seguro de restablecer por completo la sesión de WhatsApp?\n\nEsta acción cerrará todos los procesos de fondo, eliminará archivos de sesión temporales y generará un nuevo código QR limpio en pantalla para vincular con su teléfono.',
      'Restablecer Sesión y Nuevo QR',
      { confirmLabel: 'Sí, Restablecer y Generar QR', isDanger: true }
    );
    if (!ok) return;

    try {
      setIsResettingSession(true);
      showToast('Limpiando sesión anterior y generando código QR fresco...');
      const res = await fetch(getApiUrl('/whatsapp/reset-session'), { method: 'POST' });
      if (res.ok) {
        showAlert('Sesión eliminada completamente. El sistema está generando un nuevo código QR limpio para vincular con su teléfono.', 'Sesión Restablecida', 'success');
        fetchWaStatus();
      } else {
        let errMsg = 'Desconocido';
        try {
          const text = await res.text();
          try {
            const json = JSON.parse(text);
            errMsg = json.error || json.message || text;
          } catch {
            errMsg = text || `Error HTTP ${res.status}`;
          }
        } catch {
          errMsg = `Error HTTP ${res.status}`;
        }
        showAlert(`Error al restablecer: ${errMsg}`, 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error de Conexión', 'error');
    } finally {
      setIsResettingSession(false);
    }
  };

  const handleLogoutWa = async () => {
    const ok = await showConfirm(
      '¿Desea cerrar la sesión de WhatsApp vinculada en este sistema?\n\nEl bot se desconectará y dejará de enviar reportes hasta que vuelva a escanear el código QR.',
      'Cerrar Sesión de WhatsApp',
      { confirmLabel: 'Cerrar Sesión (Logout)', isDanger: true }
    );
    if (!ok) return;

    try {
      setIsLoggingOutWa(true);
      showToast('Cerrando sesión de WhatsApp...');
      const res = await fetch(getApiUrl('/whatsapp/logout'), { method: 'POST' });
      if (res.ok) {
        showAlert('Sesión de WhatsApp cerrada exitosamente. Ahora puede volver a vincular un teléfono escaneando el código QR.', 'Desvinculado', 'success');
        fetchWaStatus();
      } else {
        let errMsg = 'Desconocido';
        try {
          const text = await res.text();
          try {
            const json = JSON.parse(text);
            errMsg = json.error || json.message || text;
          } catch {
            errMsg = text || `Error HTTP ${res.status}`;
          }
        } catch {
          errMsg = `Error HTTP ${res.status}`;
        }
        showAlert(`Error al cerrar sesión: ${errMsg}`, 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error de Conexión', 'error');
    } finally {
      setIsLoggingOutWa(false);
    }
  };

  const handleRestartWa = async () => {
    try {
      setIsRestartingWa(true);
      showToast('Reiniciando servicio de WhatsApp...');
      const res = await fetch(getApiUrl('/whatsapp/restart'), { method: 'POST' });
      if (res.ok) {
        showToast('Motor de WhatsApp reiniciado con éxito.');
        fetchWaStatus();
      } else {
        let errMsg = 'Desconocido';
        try {
          const text = await res.text();
          try {
            const json = JSON.parse(text);
            errMsg = json.error || json.message || text;
          } catch {
            errMsg = text || `Error HTTP ${res.status}`;
          }
        } catch {
          errMsg = `Error HTTP ${res.status}`;
        }
        showAlert(`Error al reiniciar: ${errMsg}`, 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error de red: ${err.message}`, 'Error de Conexión', 'error');
    } finally {
      setIsRestartingWa(false);
    }
  };

  // Listener for Escape key to close modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowUserModal(false);
        setShowRoleModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Initial clean permissions matrix
  const getEmptyPerms = () => {
    const p: any = {};
    MODULOS_PERMISOS.forEach(m => {
      p[m.id] = { ver: false, crear: false, editar: false, eliminar: false };
    });
    return p;
  };

  // Empresa Handlers
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handlePaymentToggle = (method: string) => {
    setFormData(prev => {
      const active = prev.metodos_pago_activos.includes(method)
        ? prev.metodos_pago_activos.filter(m => m !== method)
        : [...prev.metodos_pago_activos, method];
      return { ...prev, metodos_pago_activos: active };
    });
  };

  const handleSaveEmpresa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(getApiUrl('/config'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });
      if (res.ok) {
        const saved = await res.json();
        onSaveConfig(saved);
      } else {
        onSaveConfig(formData);
      }
    } catch {
      // Sin conexión al backend: guardar localmente igual
      onSaveConfig(formData);
    }
    showToast('Configuración comercial actualizada correctamente.');
  };

  const handleSavePoliticasDirect = async (updatedConfig: CompanyConfig) => {
    try {
      const res = await fetch(getApiUrl('/config'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedConfig)
      });
      if (res.ok) {
        const saved = await res.json();
        onSaveConfig(saved);
      } else {
        onSaveConfig(updatedConfig);
      }
    } catch {
      onSaveConfig(updatedConfig);
    }
    showToast('Políticas de multisesión actualizadas correctamente.');
  };

  const getFullAdminPermissions = () => {
    const perms: any = {};
    MODULOS_PERMISOS.forEach(mod => {
      perms[mod.id] = { ver: true, crear: true, editar: true, eliminar: true, admin: true };
    });
    perms.inventario = { ...perms.inventario, ver_costos: true, categorias: true, ajustes_avanzados: true };
    perms.caja = { ...perms.caja, emitir_no_fiscal: true, aplicar_descuentos: true, ver_todas_facturas: true };
    return perms;
  };

  // User Handlers
  const handleOpenNewUser = () => {
    setEditingUser(null);
    const nonAdminRoles = roleList.filter(r => r.nombre?.trim().toUpperCase() !== 'ADMINISTRADOR');
    const firstRole = nonAdminRoles.length > 0 ? nonAdminRoles[0] : null;
    const initialRol = firstRole ? firstRole.nombre.toUpperCase() : '';
    const initialPerms = firstRole?.permisos ? { ...firstRole.permisos } : getEmptyPerms();

    setUserBioFeedback('');
    setActiveScanningFinger(null);
    setUserForm({
      usuario: '',
      nombre: '',
      rol: initialRol,
      clave: '',
      estado: 'Activo',
      huella_template: undefined,
      huella_dedo: 'Índice Derecho',
      huella_fecha: undefined,
      huellas: [],
      permisos: initialPerms
    });
    setShowUserModal(true);
  };

  const handleOpenEditUser = (u: User) => {
    const isTargetUserAdmin = u.usuario?.toLowerCase() === 'admin' || u.rol?.toUpperCase() === 'ADMINISTRADOR';
    if (!isAdmin && isTargetUserAdmin) {
      showAlert('No posee permisos de Administrador para modificar las credenciales del usuario Administrador.', 'Operación Protegida', 'warning');
      return;
    }
    const isUserAdmin = u.usuario?.toLowerCase() === 'admin' || u.rol?.toUpperCase() === 'ADMINISTRADOR';
    setEditingUser(u);
    setUserBioFeedback('');
    setActiveScanningFinger(null);
    const existingHuellas = getUserFingerprints(u);
    setUserForm({
      usuario: u.usuario,
      nombre: u.nombre,
      rol: u.rol?.toUpperCase() || 'ADMINISTRADOR',
      clave: u.clave || '',
      estado: u.estado,
      huella_template: u.huella_template || (existingHuellas[0]?.template || undefined),
      huella_dedo: u.huella_dedo || (existingHuellas[0]?.dedo || 'Índice Derecho'),
      huella_fecha: u.huella_fecha || (existingHuellas[0]?.fecha || undefined),
      huellas: existingHuellas,
      permisos: isUserAdmin ? getFullAdminPermissions() : (u.permisos || getEmptyPerms())
    });
    setShowUserModal(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userForm.usuario.trim() || !userForm.nombre.trim()) {
      setErrorMsg('Usuario y nombre completo son requeridos.');
      return;
    }

    if (!isAdmin && (userForm.rol?.toUpperCase() === 'ADMINISTRADOR' || userForm.usuario.toLowerCase().trim() === 'admin')) {
      setErrorMsg('No posee permisos de Administrador para asignar o crear usuarios con rol ADMINISTRADOR.');
      return;
    }

    try {
      const isUserAdmin = userForm.usuario.toLowerCase().trim() === 'admin' || userForm.rol?.toUpperCase() === 'ADMINISTRADOR';
      const userHuellas = Array.isArray(userForm.huellas) ? userForm.huellas : [];
      const primaryHuella = userHuellas[0] || null;

      const body = {
        usuario: userForm.usuario.toLowerCase().trim(),
        nombre: userForm.nombre.trim(),
        rol: userForm.rol?.toUpperCase(),
        clave: userForm.clave,
        estado: userForm.estado,
        huella_template: primaryHuella ? primaryHuella.template : (userForm.huella_template || null),
        huella_dedo: primaryHuella ? primaryHuella.dedo : (userForm.huella_dedo || null),
        huella_fecha: primaryHuella ? primaryHuella.fecha : (userForm.huella_fecha || null),
        huellas: userHuellas,
        permisos: isUserAdmin ? getFullAdminPermissions() : userForm.permisos
      };

      // Validación de duplicidad biométrica previa al envío
      if (userHuellas.length > 0) {
        for (const print of userHuellas) {
          const duplicateUser = userList.find(u => {
            if (editingUser && String(u.id) === String(editingUser.id)) return false;
            const otherPrints = getUserFingerprints(u);
            return otherPrints.some(op => matchFingerprintTemplates(print.template, op.template) >= 60);
          });
          if (duplicateUser) {
            setErrorMsg(`Conflicto biométrico: La huella (${print.dedo}) ya está asignada a "${duplicateUser.nombre}" (@${duplicateUser.usuario}).`);
            showAlert(
              `⛔ No se puede guardar el usuario:\n\nLa huella dactilar seleccionada (${print.dedo}) coincide con la del usuario:\n👤 ${duplicateUser.nombre} (@${duplicateUser.usuario})\n\nCada operador debe poseer huellas únicas para fines de auditoría y cuadre de caja.`,
              'Conflicto Biométrico',
              'error'
            );
            return;
          }
        }
      }

      const url = editingUser ? getApiUrl(`/users/${editingUser.id}`) : getApiUrl('/users');
      const method = editingUser ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (res.ok) {
        showToast(editingUser ? 'Usuario actualizado con éxito.' : 'Usuario registrado con éxito.');
        setShowUserModal(false);
        fetchUsersAndRoles();
        if (onReloadUsers) onReloadUsers();
      } else {
        const data = await res.json();
        setErrorMsg(data.error || 'Error al guardar el usuario.');
      }
    } catch (err) {
      console.error(err);
      setErrorMsg('Error de conexión al servidor.');
    }
  };

  const handleDeleteUser = async (id: number) => {
    const targetUser = userList.find(u => u.id === id);
    if (targetUser && (targetUser.usuario?.toLowerCase() === 'admin' || targetUser.rol?.toLowerCase() === 'administrador')) {
      if (!isAdmin) {
        showAlert('No posee permisos de Administrador para eliminar usuarios Administradores.', 'Operación Protegida', 'warning');
        return;
      }
      showAlert('El usuario principal "admin" es el administrador del sistema y está protegido contra eliminación.', 'Operación Protegida', 'warning');
      return;
    }
    if (id === currentUser?.id) {
      showAlert('No puedes eliminar tu propio usuario activo en sesión.', 'Operación No Permitida', 'warning');
      return;
    }
    const ok = await showConfirm(
      '¿Está seguro de eliminar de forma definitiva este usuario del sistema?',
      'Eliminar Usuario',
      { confirmLabel: 'Eliminar', isDanger: true }
    );
    if (!ok) return;

    try {
      const res = await fetch(getApiUrl(`/users/${id}`), { method: 'DELETE' });
      if (res.ok) {
        showToast('Usuario eliminado del sistema.');
        fetchUsersAndRoles();
        if (onReloadUsers) onReloadUsers();
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Role Handlers
  const handleOpenNewRole = () => {
    setEditingRole(null);
    setRoleForm({
      nombre: '',
      permisos: getEmptyPerms()
    });
    setShowRoleModal(true);
  };

  const handleOpenEditRole = (r: Role) => {
    const isRoleAdmin = r.nombre?.trim().toUpperCase() === 'ADMINISTRADOR';
    if (isRoleAdmin && currentUser?.usuario?.toLowerCase() !== 'admin' && currentUser?.rol?.toUpperCase() !== 'ADMINISTRADOR') {
      showAlert('Sólo el usuario Administrador principal del sistema puede modificar la plantilla del perfil Administrador.', 'Operación Protegida', 'warning');
      return;
    }
    setEditingRole({
      ...r,
      nombre: r.nombre?.toUpperCase()
    });
    setRoleForm({
      nombre: r.nombre?.toUpperCase(),
      permisos: isRoleAdmin ? getFullAdminPermissions() : (r.permisos || getEmptyPerms())
    });
    setShowRoleModal(true);
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleForm.nombre.trim()) {
      setErrorMsg('El nombre del perfil es requerido.');
      return;
    }

    if (!editingRole && roleForm.nombre.trim().toUpperCase() === 'ADMINISTRADOR') {
      setErrorMsg('El perfil "ADMINISTRADOR" es único del sistema. No se puede registrar un perfil duplicado con este nombre.');
      return;
    }

    const isRoleAdmin = roleForm.nombre.trim().toUpperCase() === 'ADMINISTRADOR';
    if (isRoleAdmin && !isAdmin) {
      setErrorMsg('Sólo el usuario Administrador principal del sistema puede modificar el perfil Administrador.');
      return;
    }

    try {
      const body = {
        nombre: roleForm.nombre.trim().toUpperCase(),
        permisos: isRoleAdmin ? getFullAdminPermissions() : roleForm.permisos
      };

      const isVirtualAdmin = editingRole && editingRole.id === -1;
      const url = (editingRole && !isVirtualAdmin) ? getApiUrl(`/roles/${editingRole.id}`) : getApiUrl('/roles');
      const method = (editingRole && !isVirtualAdmin) ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (res.ok) {
        showToast(editingRole ? 'Perfil de rol actualizado con éxito.' : 'Perfil de rol registrado con éxito.');
        setShowRoleModal(false);
        fetchUsersAndRoles();
      } else {
        const data = await res.json();
        setErrorMsg(data.error || 'Error al guardar el perfil.');
      }
    } catch (err) {
      console.error(err);
      setErrorMsg('Error de conexión al servidor.');
    }
  };

  const handleDeleteRole = async (id: number, roleName?: string) => {
    if (roleName?.trim().toUpperCase() === 'ADMINISTRADOR' || id === -1) {
      showAlert('El perfil Administrador es el rol base del sistema y no se puede eliminar.', 'Operación No Permitida', 'warning');
      return;
    }
    const ok = await showConfirm(
      '¿Está seguro de eliminar este perfil de rol? Los usuarios asignados a este rol perderán sus permisos.',
      'Eliminar Perfil de Rol',
      { confirmLabel: 'Eliminar', isDanger: true }
    );
    if (!ok) return;
    try {
      const res = await fetch(getApiUrl(`/roles/${id}`), { method: 'DELETE' });
      if (res.ok) {
        showToast('Perfil de rol eliminado.');
        fetchUsersAndRoles();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleApplyRolePermissions = (roleName: string) => {
    if (roleName.trim().toUpperCase() === 'ADMINISTRADOR') {
      setUserForm(prev => ({
        ...prev,
        rol: 'ADMINISTRADOR',
        permisos: getFullAdminPermissions()
      }));
      return;
    }

    const role = roleList.find(r => r.nombre.trim().toUpperCase() === roleName.trim().toUpperCase());
    if (role) {
      setUserForm(prev => ({
        ...prev,
        rol: role.nombre.toUpperCase(),
        permisos: { ...role.permisos }
      }));
    }
  };

  const handleSelectAllRoleMatrix = () => {
    setRoleForm(prev => {
      const nextPerms: any = { ...prev.permisos };
      MODULOS_PERMISOS.forEach(mod => {
        const currentModPerms = nextPerms[mod.id] || {};
        nextPerms[mod.id] = {
          ...currentModPerms,
          ver: true,
          crear: true,
          editar: true,
          eliminar: true,
          admin: true
        };
      });
      if (!nextPerms.inventario) nextPerms.inventario = {};
      nextPerms.inventario.ver_costos = true;
      if (!nextPerms.caja) nextPerms.caja = {};
      nextPerms.caja.emitir_no_fiscal = true;
      return { ...prev, permisos: nextPerms };
    });
  };

  const handleDeselectAllRoleMatrix = () => {
    if (roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR') {
      showAlert('El perfil ADMINISTRADOR cuenta con Control Total permanente sobre todas las funciones del sistema. Sus privilegios no pueden ser reducidos.', 'Perfil Protegido', 'warning');
      return;
    }
    setRoleForm(prev => {
      const nextPerms: any = { ...prev.permisos };
      MODULOS_PERMISOS.forEach(mod => {
        const currentModPerms = nextPerms[mod.id] || {};
        nextPerms[mod.id] = {
          ...currentModPerms,
          ver: false,
          crear: false,
          editar: false,
          eliminar: false,
          admin: false,
          ver_costos: false,
          emitir_no_fiscal: false
        };
      });
      return { ...prev, permisos: nextPerms };
    });
  };

  const handleToggleColumnRoleMatrix = (actionId: 'ver' | 'crear' | 'editar' | 'eliminar') => {
    if (roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR') {
      showAlert('El perfil ADMINISTRADOR cuenta con Control Total permanente sobre todas las funciones del sistema. Sus privilegios no pueden ser reducidos.', 'Perfil Protegido', 'warning');
      return;
    }
    setRoleForm(prev => {
      const nextPerms: any = { ...prev.permisos };
      const allChecked = MODULOS_PERMISOS.every(mod => !!nextPerms[mod.id]?.[actionId]);
      MODULOS_PERMISOS.forEach(mod => {
        const currentModPerms = nextPerms[mod.id] || { ver: false, crear: false, editar: false, eliminar: false };
        nextPerms[mod.id] = {
          ...currentModPerms,
          [actionId]: !allChecked
        };
      });
      return { ...prev, permisos: nextPerms };
    });
  };

  const handleSelectAllUserMatrix = () => {
    setUserForm(prev => {
      const nextPerms: any = { ...prev.permisos };
      MODULOS_PERMISOS.forEach(mod => {
        const currentModPerms = nextPerms[mod.id] || {};
        nextPerms[mod.id] = {
          ...currentModPerms,
          ver: true,
          crear: true,
          editar: true,
          eliminar: true,
          admin: true
        };
      });
      if (!nextPerms.inventario) nextPerms.inventario = {};
      nextPerms.inventario.ver_costos = true;
      if (!nextPerms.caja) nextPerms.caja = {};
      nextPerms.caja.emitir_no_fiscal = true;
      return { ...prev, permisos: nextPerms };
    });
  };

  const handleDeselectAllUserMatrix = () => {
    if (userForm.rol?.toUpperCase() === 'ADMINISTRADOR' || userForm.usuario?.toLowerCase() === 'admin') {
      showAlert('Este usuario cuenta con Rol ADMINISTRADOR y posee Control Total permanente. Sus privilegios no pueden ser reducidos.', 'Usuario Protegido', 'warning');
      return;
    }
    setUserForm(prev => {
      const nextPerms: any = { ...prev.permisos };
      MODULOS_PERMISOS.forEach(mod => {
        const currentModPerms = nextPerms[mod.id] || {};
        nextPerms[mod.id] = {
          ...currentModPerms,
          ver: false,
          crear: false,
          editar: false,
          eliminar: false,
          admin: false,
          ver_costos: false,
          emitir_no_fiscal: false
        };
      });
      return { ...prev, permisos: nextPerms };
    });
  };

  const handleToggleColumnUserMatrix = (actionId: 'ver' | 'crear' | 'editar' | 'eliminar') => {
    if (userForm.rol?.toUpperCase() === 'ADMINISTRADOR' || userForm.usuario?.toLowerCase() === 'admin') {
      showAlert('Este usuario cuenta con Rol ADMINISTRADOR y posee Control Total permanente. Sus privilegios no pueden ser reducidos.', 'Usuario Protegido', 'warning');
      return;
    }
    setUserForm(prev => {
      const nextPerms: any = { ...prev.permisos };
      const allChecked = MODULOS_PERMISOS.every(mod => !!nextPerms[mod.id]?.[actionId]);
      MODULOS_PERMISOS.forEach(mod => {
        const currentModPerms = nextPerms[mod.id] || { ver: false, crear: false, editar: false, eliminar: false };
        nextPerms[mod.id] = {
          ...currentModPerms,
          [actionId]: !allChecked
        };
      });
      return { ...prev, permisos: nextPerms };
    });
  };

  // Peripheral Handlers
  const handleSavePerifericos = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem('pos_printer_config', JSON.stringify(printerConfig));
    localStorage.setItem('pos_scale_config', JSON.stringify(scaleConfig));
    showToast('Configuraciones de periféricos (básculas/impresoras) guardadas con éxito.');
  };

  const handleSaveBiometricConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    localStorage.setItem('pos_biometric_config', JSON.stringify(biometricConfig));
    const updatedCompanyConfig = {
      ...config,
      biometrico: biometricConfig
    };
    onSaveConfig(updatedCompanyConfig);
    try {
      await fetch(getApiUrl('/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedCompanyConfig)
      });
    } catch (_) {}
    showToast('✅ Configuración del Lector Biométrico guardada exitosamente.');
  };

  const handleTestBiometricConnection = async () => {
    setBioTesting(true);
    setBioTestResult(null);
    try {
      const res = await checkBiometricReaderStatus(biometricConfig, true);
      setBioTestResult(res);
      if (res.online) {
        if (!biometricConfig.habilitado) {
          setBiometricConfig(prev => ({ ...prev, habilitado: true }));
        }
        showToast('🟢 Lector biométrico detectado y en línea.');
        showAlert(
          `🟢 ¡Lector Detectado Exitosamente!\n\nDispositivo: ${res.device || 'Futronic FS88 USB'}\nEstado: Operativo en Windows (USB PnP Plug & Play)\n\nEl sensor óptico está listo para capturar huellas en vivo. Recuerde pulsar el botón "GUARDAR CONFIGURACIÓN BIOMÉTRICA".`,
          'Lector Biométrico Operativo',
          'success'
        );
      } else {
        showAlert(res.message, 'Diagnóstico Lector Biométrico', 'warning');
      }
    } catch (err: any) {
      setBioTestResult({ online: false, message: err.message || 'Error al conectar' });
      showAlert('Error comprobando servicio biométrico: ' + err.message, 'Fallo de Conexión', 'error');
    } finally {
      setBioTesting(false);
    }
  };

  const handleTestBiometricScan = async () => {
    setBioScanning(true);
    setBioScanFeedback('🟢 LED encendido: Coloque su huella dactilar sobre el cristal del lector...');
    try {
      const result = await captureBiometricFingerprint(biometricConfig, 6000);
      if (result.success && result.template) {
        setBioScanFeedback(`✅ ¡Huella capturada con éxito! Calidad: ${result.quality || 95}%`);
        showAlert(`✅ Huella dactilar leída exitosamente por el sensor.\n\nCalidad de imagen: ${result.quality || 95}%\nTamaño template: ${Math.round(result.template.length)} caracteres ANSI-378.`, 'Sensor Operativo', 'success');
      } else {
        setBioScanFeedback(`⚠️ ${result.error || 'No se detectó huella en el sensor'}`);
        showAlert(result.error || 'No se pudo leer la huella. Asegúrese de colocar el dedo plano sobre el cristal.', 'Lectura no completada', 'warning');
      }
    } catch (err: any) {
      setBioScanFeedback(`❌ Error: ${err.message}`);
      showAlert(err.message, 'Error de Captura', 'error');
    } finally {
      setBioScanning(false);
    }
  };

  const handleCaptureFingerprintSlot = async (dedoNombre: string) => {
    setActiveScanningFinger(dedoNombre);
    setUserBioScanning(true);
    setUserBioFeedback(`🟢 LED encendido: Coloque su ${dedoNombre} sobre el lector...`);
    try {
      const result = await captureBiometricFingerprint(biometricConfig, 7000);
      if (result.success && result.template) {
        // 1. Validación de huella duplicada contra otros usuarios registrados
        const duplicateUser = userList.find(u => {
          if (editingUser && String(u.id) === String(editingUser.id)) return false;
          const otherPrints = getUserFingerprints(u);
          return otherPrints.some(op => matchFingerprintTemplates(result.template!, op.template) >= 60);
        });

        if (duplicateUser) {
          setUserBioFeedback(`⛔ Huella duplicada: Ya asignada a "${duplicateUser.nombre}" (@${duplicateUser.usuario})`);
          showAlert(
            `⛔ CONFLICTO BIOMÉTRICO DETECTADO\n\nEsta huella dactilar ya se encuentra registrada en el sistema y asignada al usuario:\n\n👤 ${duplicateUser.nombre} (@${duplicateUser.usuario})\nRol: ${duplicateUser.rol || 'Operador'}\n\nPor políticas de seguridad, trazabilidad de caja y auditoría fiscal, NO se permite que dos operadores compartan la misma huella dactilar. Por favor verifique el usuario o utilice otro dedo.`,
            'Huella Ya Asignada a Otro Usuario',
            'error'
          );
          return;
        }

        // 2. Alerta si la huella capturada es idéntica a otra ya registrada en este mismo usuario
        const existingSlot = (userForm.huellas || []).find(h => h.dedo !== dedoNombre && matchFingerprintTemplates(result.template!, h.template) >= 60);
        if (existingSlot) {
          showAlert(
            `⚠️ Atención: La huella capturada es idéntica a la que ya tiene registrada en "${existingSlot.dedo}". Asegúrese de colocar el dedo correspondiente (${dedoNombre}).`,
            'Huella Repetida en el Mismo Usuario',
            'warning'
          );
        }

        const nowStr = new Date().toLocaleDateString('es-VE');
        const newPrint: UserFingerprint = {
          dedo: dedoNombre,
          template: result.template,
          fecha: nowStr
        };

        setUserForm(prev => {
          const filtered = (prev.huellas || []).filter(h => h.dedo !== dedoNombre);
          const updatedHuellas = [...filtered, newPrint];
          return {
            ...prev,
            huellas: updatedHuellas,
            huella_template: updatedHuellas[0]?.template,
            huella_dedo: updatedHuellas[0]?.dedo,
            huella_fecha: updatedHuellas[0]?.fecha
          };
        });

        setUserBioFeedback(`✅ ¡${dedoNombre} capturado exitosamente! Calidad: ${result.quality || 95}%`);
        showToast(`✅ ${dedoNombre} registrado correctamente.`);
      } else {
        setUserBioFeedback(`⚠️ ${result.error || 'No se detectó huella en el lector.'}`);
        showAlert(result.error || 'No se pudo leer la huella. Asegúrese de que el lector esté conectado y el dedo limpio.', 'Captura No Completada', 'warning');
      }
    } catch (err: any) {
      setUserBioFeedback(`❌ ${err.message}`);
      showAlert(err.message, 'Error de Captura Biométrica', 'error');
    } finally {
      setUserBioScanning(false);
      setActiveScanningFinger(null);
    }
  };

  const handleRemoveFingerprintSlot = (dedoNombre: string) => {
    setUserForm(prev => {
      const updatedHuellas = (prev.huellas || []).filter(h => h.dedo !== dedoNombre);
      return {
        ...prev,
        huellas: updatedHuellas,
        huella_template: updatedHuellas[0]?.template || undefined,
        huella_dedo: updatedHuellas[0]?.dedo || 'Índice Derecho',
        huella_fecha: updatedHuellas[0]?.fecha || undefined
      };
    });
    setUserBioFeedback('');
    showToast(`Huella de ${dedoNombre} eliminada.`);
  };

  const handleSimulateFingerprintSlot = (dedoNombre: string) => {
    const mockTpl = `ANSI378_SIM_${userForm.usuario || 'USER'}_${dedoNombre.replace(/\s+/g, '_').toUpperCase()}_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const newPrint: UserFingerprint = {
      dedo: dedoNombre,
      template: mockTpl,
      fecha: new Date().toLocaleDateString('es-VE') + ' (Sim.)'
    };
    setUserForm(prev => {
      const filtered = (prev.huellas || []).filter(h => h.dedo !== dedoNombre);
      const updatedHuellas = [...filtered, newPrint];
      return {
        ...prev,
        huellas: updatedHuellas,
        huella_template: updatedHuellas[0]?.template,
        huella_dedo: updatedHuellas[0]?.dedo,
        huella_fecha: updatedHuellas[0]?.fecha
      };
    });
    setUserBioFeedback(`ℹ️ Huella simulada para ${dedoNombre}.`);
    showToast(`Huella de prueba asignada a ${dedoNombre}.`);
  };

  const handleSaveFiscalPrinter = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem('pos_fiscal_printer_config', JSON.stringify(fiscalPrinterConfig));
    if (fiscalPrinterConfig.tipoDocumentoDefault) {
      localStorage.setItem('pos_default_tipo_documento', fiscalPrinterConfig.tipoDocumentoDefault);
      localStorage.setItem('pos_tipo_documento_activo', fiscalPrinterConfig.tipoDocumentoDefault);
    }
    showToast('✅ Configuración de Máquina Fiscal y Comprobante Predeterminado guardada con éxito.');
  };

  const handleTestFiscalStatus = async () => {
    try {
      showToast('🧾 Consultando estado de la Máquina Fiscal SENIAT...');
      const res = await fetch(getApiUrl('/fiscal/status'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fiscalConfig: fiscalPrinterConfig })
      });
      const data = await res.json();
      if (data.ready || data.status === 'ONLINE' || data.status === 'MODO_PRUEBA') {
        showAlert(`✅ Estado de Impresora Fiscal: ${data.message}`, 'Conexión Fiscal OK', 'success');
      } else {
        showAlert(`⚠️ Estado: ${data.message || data.error}`, 'Aviso de Conexión Fiscal', 'warning');
      }
    } catch (err: any) {
      showAlert(`❌ Error de comunicación: ${err.message}`, 'Error Fiscal', 'error');
    }
  };

  const handleEmitReporteX = async () => {
    try {
      showToast('🧾 Enviando comando Lectura X a la máquina fiscal...');
      const res = await fetch(getApiUrl('/fiscal/reporte-x'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fiscalConfig: fiscalPrinterConfig })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        showAlert(`✅ ${data.message}`, 'Reporte X Exitoso', 'success');
      } else {
        showAlert(`❌ Error emitiendo Reporte X: ${data.error || 'Fallo de impresora'}`, 'Error de Impresión', 'error');
      }
    } catch (err: any) {
      showAlert(`❌ Error: ${err.message}`, 'Error Fiscal', 'error');
    }
  };

  const handleEmitReporteZ = async () => {
    const ok = await showConfirm(
      '⚠️ ¿Está seguro de emitir el REPORTE Z (Cierre Fiscal Diario)?\nEsta acción cerrará la jornada fiscal en la memoria de la máquina fiscal y reiniciará los contadores diarios a cero.',
      'Confirmar Cierre Fiscal (Reporte Z)',
      { confirmLabel: 'Sí, Emitir Reporte Z', isDanger: true }
    );
    if (!ok) return;

    try {
      showToast('🧾 Procesando Reporte Z en la máquina fiscal...');
      const res = await fetch(getApiUrl('/fiscal/reporte-z'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fiscalConfig: fiscalPrinterConfig })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        showAlert(`✅ ${data.message}`, 'Reporte Z Completado', 'success');
      } else {
        showAlert(`❌ Error emitiendo Reporte Z: ${data.error || 'Fallo de impresora'}`, 'Error de Cierre Fiscal', 'error');
      }
    } catch (err: any) {
      showAlert(`❌ Error: ${err.message}`, 'Error Fiscal', 'error');
    }
  };

  // Google Drive Handlers
  const handleSaveGDriveConfig = async () => {
    try {
      const res = await fetch(getApiUrl('/backup/gdrive-config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(gdriveConfig)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok !== false) {
        showToast('✅ Configuración de Google Drive guardada con éxito.');
        fetchGDriveConfig();
      } else {
        showAlert(data.error || 'Error al guardar configuración de Google Drive', 'Error', 'error');
      }
    } catch (err: any) {
      showAlert(`Error: ${err.message}`, 'Error de Conexión', 'error');
    }
  };

  const handleTestGDrive = async () => {
    setGdriveTesting(true);
    try {
      await fetch(getApiUrl('/backup/gdrive-config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(gdriveConfig)
      });
      const res = await fetch(getApiUrl('/backup/gdrive-test'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(gdriveConfig)
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        showAlert(`✅ ${data.message || 'Conexión exitosa con Google Drive.'}`, 'Test de Google Drive Exitoso', 'success');
        fetchGDriveConfig();
      } else {
        showAlert(`❌ Fallo en la prueba de Google Drive: ${data.error || data.message || 'Verifique la URL del Webhook o Token.'}`, 'Fallo de Conexión', 'error');
      }
    } catch (err: any) {
      showAlert(`❌ Error de conexión: ${err.message}`, 'Error de Red', 'error');
    } finally {
      setGdriveTesting(false);
    }
  };

  const handleSyncGDriveNow = async () => {
    setGdriveSyncing(true);
    try {
      const res = await fetch(getApiUrl('/backup/gdrive-sync'), { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.ok) {
        showAlert(`✅ ${data.message}`, 'Copia en la Nube Exitosa', 'success');
        fetchGDriveConfig();
      } else {
        showAlert(`❌ Error al sincronizar con Google Drive: ${data.error || data.message}`, 'Error de Respaldo', 'error');
      }
    } catch (err: any) {
      showAlert(`❌ Error: ${err.message}`, 'Error', 'error');
    } finally {
      setGdriveSyncing(false);
    }
  };

  // DB Admin Handlers
  const handleWipeDb = async (mode: 'inventory' | 'sales' | 'clients' | 'all' | 'stock' | 'client_balances' | 'accionistas') => {
    if (!dbConfirmWord.trim().toUpperCase().includes('CONFIRMAR')) {
      showAlert('Debe escribir la palabra de seguridad "CONFIRMAR" para poder procesar la limpieza.', 'Palabra de Seguridad Incorrecta', 'error');
      return;
    }
    
    let confirmMsg = '';
    if (mode === 'inventory') confirmMsg = '¿ESTÁ TOTALMENTE SEGURO de vaciar TODO el inventario y catálogo de productos? Esta acción no se puede deshacer.';
    else if (mode === 'stock') confirmMsg = '¿ESTÁ TOTALMENTE SEGURO de poner a cero las existencias (stock) de todos los productos? El catálogo de productos y precios se conservará.';
    else if (mode === 'sales') confirmMsg = '¿ESTÁ TOTALMENTE SEGURO de vaciar el historial de ventas, correlativos de facturas y cierres de caja?';
    else if (mode === 'clients') confirmMsg = '¿ESTÁ TOTALMENTE SEGURO de vaciar la lista de clientes registrados?';
    else if (mode === 'client_balances') confirmMsg = '¿ESTÁ TOTALMENTE SEGURO de reiniciar a cero los saldos pendientes de los clientes y vaciar el historial de abonos? Se conservará la lista de clientes.';
    else if (mode === 'accionistas') confirmMsg = '¿ESTÁ TOTALMENTE SEGURO de vaciar el módulo de accionistas e inversiones? Todos los accionistas y montos ingresados quedarán en cero (0).';
    else if (mode === 'all') confirmMsg = '⚠️ ADVERTENCIA CRÍTICA: Se formateará e inicializará el sistema por completo. Todo quedará en blanco. ¿Continuar?';

    const ok = await showConfirm(confirmMsg, 'Confirmar Limpieza del Sistema', { confirmLabel: 'Sí, Limpiar', isDanger: true });
    if (!ok) return;

    const performLocalWipe = () => {
      onWipeData?.(mode);
      if (mode === 'inventory' || mode === 'all' || mode === 'stock') {
        localStorage.removeItem('pos_products');
        localStorage.removeItem('pos_price_history');
        localStorage.removeItem('pos_movements');
      }
      if (mode === 'sales' || mode === 'all') {
        localStorage.removeItem('pos_sales_log');
        localStorage.removeItem('pos_abonos');
        localStorage.removeItem('pos_shift_sales');
        localStorage.removeItem('pos_shift_abonos');
        localStorage.removeItem('pos_shift_entradas');
        localStorage.removeItem('pos_shift_entradas_ves');
        localStorage.removeItem('pos_shift_salidas');
        localStorage.removeItem('pos_shift_salidas_ves');
        localStorage.removeItem('pos_shift_devoluciones');
        localStorage.removeItem('pos_caja_abierta');
        localStorage.removeItem('pos_apertura_usd');
        localStorage.removeItem('pos_apertura_ves');
        localStorage.removeItem('pos_ventas_usd');
        localStorage.removeItem('pos_ventas_ves');
        localStorage.removeItem('pos_movimientos_usd');
        localStorage.removeItem('pos_movimientos_ves');
        localStorage.removeItem('pos_apertura_fecha');
        localStorage.removeItem('pos_movements');
        localStorage.removeItem('pos_price_history');
        localStorage.removeItem('pos_cierres_log');
      }
      if (mode === 'clients' || mode === 'all' || mode === 'client_balances') {
        localStorage.removeItem('pos_clients');
        localStorage.removeItem('pos_abonos');
        localStorage.removeItem('pos_shift_abonos');
      }
      if (mode === 'all') {
        localStorage.removeItem('pos_company_config');
        localStorage.removeItem('pos_users');
        localStorage.removeItem('pos_roles');
        localStorage.removeItem('pos_tasa_history');
        localStorage.removeItem('pos_accionistas');
        localStorage.removeItem('pos_inversiones');
      }

      showToast('Limpieza de base de datos ejecutada exitosamente.');
      setDbConfirmWord('');
      setTimeout(() => window.location.reload(), 500);
    };

    try {
      const res = await fetch(getApiUrl('/db/wipe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: mode,
          wipeInventory: mode === 'inventory' || mode === 'all',
          wipeSales: mode === 'sales' || mode === 'all',
          wipeClients: mode === 'clients' || mode === 'all',
          wipeClientBalancesOnly: mode === 'client_balances',
          wipeStock: mode === 'stock',
          wipeAccionistas: mode === 'accionistas' || mode === 'all',
          wipeRatesHistory: mode === 'all',
          wipeConfig: mode === 'all'
        })
      });

      if (res.ok) {
        performLocalWipe();
      } else {
        performLocalWipe();
      }
    } catch (err) {
      console.warn('Network error while connecting to server, executing local wipe fallback:', err);
      performLocalWipe();
    }
  };

  const handleDownloadBackup = async () => {
    setIsDownloadingBackup(true);
    try {
      const res = await fetch(getApiUrl('/db/backup'));
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${res.status}: ${res.statusText}`);
      }
      const data = await res.json();
      const jsonStr = JSON.stringify(data, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = window.URL.createObjectURL(blob);
      const dNow = new Date();
      const hms = `${String(dNow.getHours()).padStart(2, '0')}-${String(dNow.getMinutes()).padStart(2, '0')}-${String(dNow.getSeconds()).padStart(2, '0')}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = `winterpos_backup_${getLocalDateStr()}_${hms}.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      a.remove();
      showToast('✅ Respaldo de base de datos descargado con éxito.');
    } catch (err: any) {
      console.error('Error al descargar respaldo:', err);
      showAlert(`Error al generar copia de seguridad: ${err.message || 'No se pudo conectar con el servidor backend (Puerto 5000).'}`, 'Error de Backup', 'error');
    } finally {
      setIsDownloadingBackup(false);
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const ok = await showConfirm(
      '¿Está seguro de restaurar este respaldo? Se sobrescribirán todos los datos del sistema actual con los del archivo.',
      'Restaurar Backup',
      { confirmLabel: 'Sí, Restaurar', isDanger: true }
    );
    if (!ok) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      let parsed: any;
      try {
        parsed = JSON.parse(evt.target?.result as string);
      } catch (err) {
        showAlert('El archivo seleccionado no tiene un formato de respaldo JSON válido.', 'Archivo Inválido', 'error');
        return;
      }

      try {
        const res = await fetch(getApiUrl('/db/restore'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed)
        });

        if (res.ok) {
          // Limpiar caché local y borradores obsoletos para evitar desajustes con la base restaurada
          localStorage.removeItem('pos_current_cart');
          localStorage.removeItem('pos_current_discount');
          localStorage.removeItem('pos_current_client_doc');
          localStorage.removeItem('pos_tickets_on_hold');
          localStorage.removeItem('pos_paused_product_draft');
          localStorage.removeItem('pos_products');
          localStorage.removeItem('pos_clients');
          localStorage.removeItem('pos_biz_info');
          localStorage.removeItem('pos_tasa_history');
          localStorage.removeItem('pos_inventory_filters');
          localStorage.removeItem('pos_sales_log');
          localStorage.removeItem('pos_movements');
          localStorage.removeItem('pos_price_history');
          localStorage.removeItem('pos_cierres_log');
          sessionStorage.clear();
          showToast('Base de datos restaurada correctamente. Recargando sistema...');
          setTimeout(() => window.location.reload(), 1200);
        } else {
          const errData = await res.json().catch(() => ({}));
          showAlert(`Error del servidor al restaurar: ${errData.error || 'No se pudo procesar la restauración.'}`, 'Error de Importación', 'error');
        }
      } catch (err) {
        showAlert('No se pudo conectar con el servidor backend (Puerto 5000). Verifique que el servidor backend esté corriendo.', 'Error de Conexión', 'error');
      }
    };
    reader.readAsText(file);
  };

  const handleSaveBackupSchedule = async () => {
    if (dbBackupSchedule === 'Especifico' && !backupSpecificDate) {
      showAlert('Debe seleccionar una fecha específica para el respaldo.', 'Fecha Requerida', 'warning');
      return;
    }
    localStorage.setItem('pos_backup_schedule', dbBackupSchedule);
    localStorage.setItem('pos_backup_hour', backupHour);
    localStorage.setItem('pos_backup_hour2', backupHour2);
    localStorage.setItem('pos_backup_specific_date', backupSpecificDate);
    if (backupDir) localStorage.setItem('pos_backup_dir', backupDir);

    try {
      const res = await fetch(getApiUrl('/db/backup/schedule'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          schedule: dbBackupSchedule, 
          hour: backupHour, 
          hour2: backupHour2,
          specificDate: backupSpecificDate,
          backupDir: backupDir 
        })
      });
      if (res.ok) {
        const scheduleLabel = dbBackupSchedule === 'Especifico'
          ? `fecha ${backupSpecificDate} a las ${backupHour}`
          : dbBackupSchedule === '2VecesAlDia'
          ? `2 veces al día (${backupHour} y ${backupHour2})`
          : `${dbBackupSchedule} a las ${backupHour}`;
        showToast(`✅ Respaldo automático programado: ${scheduleLabel}`);
      } else {
        showAlert('Error al programar frecuencia en el servidor.', 'Error de Programación', 'error');
      }
    } catch (e) {
      console.error(e);
      showAlert('Error de conexión con el servidor.', 'Error de Conexión', 'error');
    }
  };

  // Helper Toast
  const showToast = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4000);
  };

  // Payment method dictionary helper
  const paymentMethods = [
    { id: 'efectivo_usd', label: 'Efectivo $' },
    { id: 'efectivo_ves', label: 'Efectivo Bs' },
    { id: 'tarjeta_ves', label: 'Tarjeta de Débito Bs' },
    { id: 'tarjeta_usd', label: 'Tarjeta $ (USD)' },
    { id: 'pago_movil', label: 'Pago Móvil Bs' },
    { id: 'biopago', label: 'Biopago Bs' },
    { id: 'cashea', label: 'Cashea (BNPL Cuotas)' },
    { id: 'binance', label: 'Binance $' },
    { id: 'paypal', label: 'PayPal $' },
    { id: 'credito', label: 'Crédito Cliente $' }
  ];

  const getTemplatePreview = (template: string) => {
    if (!template) return '';
    const sampleDesglosePagos = [
      '• *Efectivo ($):* $ 120.00 USD',
      '• *Efectivo (Bs):* Bs 2.610,00 ($30.00 USD)',
      '• *Punto de Venta:* Bs 8.700,00 ($100.00 USD)',
      '• *Pago Móvil:* Bs 4.350,00 ($50.00 USD)',
      '• *Biopago:* Bs 2.610,00 ($30.00 USD)',
      '• *Binance ($):* $ 20.50 USD'
    ].join('\n');

    return template
      .replace(/{empresa}/g, config?.nombre_comercio || 'INVERSIONES NIQUITAO 3000 C.A.')
      .replace(/{fechaApertura}/g, `${new Date().toLocaleDateString('es-VE')} 08:30 AM`)
      .replace(/{fechaCierre}/g, `${new Date().toLocaleDateString('es-VE')} 07:15 PM`)
      .replace(/{fecha}/g, `${new Date().toLocaleDateString('es-VE')} 07:15 PM`)
      .replace(/{tasaBcv}/g, '87.00')
      .replace(/{totalTickets}/g, '24')
      .replace(/{cantTickets}/g, '24')
      .replace(/{desglosePagos}/g, sampleDesglosePagos)
      .replace(/{ingresosPorMetodo}/g, sampleDesglosePagos)
      .replace(/{utilidadNetaUsd}/g, '112.40')
      .replace(/{utilidadNetaVes}/g, '9.778,80')
      .replace(/{utilidadNeta}/g, '112.40')
      .replace(/{pagoEfectivoUsd}/g, '$ 120.00 USD')
      .replace(/{pagoEfectivoBs}/g, 'Bs 2.610,00')
      .replace(/{pagoPuntoVes}/g, 'Bs 8.700,00')
      .replace(/{pagoBiopagoVes}/g, 'Bs 2.610,00')
      .replace(/{pagoPagoMovilVes}/g, 'Bs 4.350,00')
      .replace(/{pagoTransferenciaVes}/g, 'Bs 0,00')
      .replace(/{pagoBinanceUsd}/g, '$ 20.50 USD')
      .replace(/{pagoPayPalUsd}/g, '$ 0.00 USD')
      .replace(/{pagoTarjetaUsd}/g, '$ 0.00 USD')
      .replace(/{pagoCreditoUsd}/g, '$ 0.00 USD')
      .replace(/{pagoCasheaUsd}/g, '$ 0.00 USD')
      .replace(/{utilidadBrutaUsd}/g, '293.84')
      .replace(/{utilidadBrutaVes}/g, '25.564,08')
      .replace(/{totalGastosUsd}/g, '82.00')
      .replace(/{totalGastosVes}/g, '7.134,00')
      .replace(/{cantGastos}/g, '2')
      .replace(/{desgloseGastos}/g, '• *⚡ Luz / Electricidad:* $50.00 USD (Bs 4.350,00)\n• *💧 Agua:* $32.00 USD (Bs 2.784,00)')
      .replace(/{desgloseAccionistas}/g, '1. *JUAN PÉREZ* (50.00% Inv)\n   - Capital Invertido: $10,000.00 USD\n   - 💵 *Monto a Cobrar:* *$105.92 USD* | *Bs 9.215,04 VES*\n\n2. *MARÍA GÓMEZ* (50.00% Inv)\n   - Capital Invertido: $10,000.00 USD\n   - 💵 *Monto a Cobrar:* *$105.92 USD* | *Bs 9.215,04 VES*')
      .replace(/{usuario}/g, (currentUser?.nombre || 'ANDERSON LAGUNA').toUpperCase())
      .replace(/{terminal}/g, localStorage.getItem('pos_terminal_name') || 'CAJA_PRINCIPAL')
      .replace(/{dineroEnCajaExpected}/g, '150.00')
      .replace(/{expectedVes}/g, '129000.00')
      .replace(/{realUsd}/g, '150.00')
      .replace(/{realVes}/g, '129000.00')
      .replace(/{diffUsd}/g, '+$0.00 (Sobrante)')
      .replace(/{diffVes}/g, '+Bs 0.00 (Sobrante)')
      .replace(/{ventaTotalUsd}/g, '350.50')
      .replace(/{descuentosUsd}/g, '10.00')
      .replace(/{cliente}/g, 'CARLOS RODRÍGUEZ')
      .replace(/{cedulaRif}/g, 'V-18492048')
      .replace(/{saldoPendienteUsd}/g, '45.00')
      .replace(/{saldoPendienteVes}/g, '3.915,00')
      .replace(/{limiteCreditoUsd}/g, '200.00')
      .replace(/{creditoDisponibleUsd}/g, '155.00');
  };

  const formatWhatsAppMessage = (text: string) => {
    if (!text) return '';
    let html = text.replace(/\*(.*?)\*/g, '<strong>$1</strong>');
    html = html.replace(/_(.*?)_/g, '<em>$1</em>');
    html = html.replace(/~(.*?)~/g, '<del>$1</del>');
    html = html.replace(/\n/g, '<br/>');
    return html;
  };

  const isAdmin = (currentUser?.rol || '').toLowerCase() === 'administrador';

  return (
    <div className="space-y-6 text-slate-800 font-mono text-xs">
      
      {/* HEADER */}
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-extrabold text-winter-configStart tracking-wider uppercase flex items-center gap-2">
          <Settings className="w-5 h-5 text-winter-configStart" />
          CONFIGURACIÓN GLOBAL Y ADMINISTRACIÓN
        </h1>
        <p className="text-xs text-slate-500 mt-1 font-sans">
          Administre la empresa, controle la seguridad, perfiles, básculas e impresoras y realice mantenimiento a la base de datos.
        </p>
      </div>

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-250 text-emerald-700 px-4 py-3 rounded-lg text-xs flex items-center gap-2 font-sans transition-all">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* TOP TABS NAVIGATION */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-1">
        <button
          onClick={() => setActiveTab('empresa')}
          className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all ${
            activeTab === 'empresa'
              ? 'bg-white border-slate-200 text-winter-configStart font-sans'
              : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
          }`}
        >
          Datos de la Empresa
        </button>
        <button
          onClick={() => setActiveTab('usuarios')}
          className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all ${
            activeTab === 'usuarios'
              ? 'bg-white border-slate-200 text-winter-configStart font-sans'
              : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
          }`}
        >
          Usuarios y Roles
        </button>
        <button
          onClick={() => setActiveTab('perifericos')}
          className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all ${
            activeTab === 'perifericos'
              ? 'bg-white border-slate-200 text-winter-configStart font-sans'
              : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
          }`}
        >
          Básculas e Impresoras
        </button>
        <button
          onClick={() => setActiveTab('whatsapp')}
          className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all ${
            activeTab === 'whatsapp'
              ? 'bg-white border-slate-200 text-winter-configStart font-sans'
              : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
          }`}
        >
          Integración WhatsApp
        </button>
        {isAdmin && (
          <button
            onClick={() => {
              if (dbUnlocked) {
                setActiveTab('db');
              } else {
                setMasterPassTarget('db');
                setShowMasterPassModal(true);
              }
            }}
            className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all ${
              activeTab === 'db'
                ? 'bg-white border-slate-200 text-winter-configStart font-sans'
                : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
            }`}
          >
            Base de Datos
          </button>
        )}
        {isAdmin && (
          <button
            onClick={() => setActiveTab('pagomovil')}
            className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all flex items-center gap-1.5 ${
              activeTab === 'pagomovil'
                ? 'bg-white border-slate-200 text-emerald-700 font-sans shadow-xs'
                : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
            Integración Pago Móvil
          </button>
        )}
        {isAdmin && (
          <button
            onClick={() => setActiveTab('cashea')}
            className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all flex items-center gap-1.5 ${
              activeTab === 'cashea'
                ? 'bg-white border-slate-200 text-amber-700 font-sans shadow-xs'
                : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            Integración Cashea
          </button>
        )}
        {isAdmin && (
          <button
            onClick={() => {
              if (diagAuthToken) {
                setActiveTab('diagnostico');
              } else {
                setMasterPassTarget('diagnostico');
                setShowMasterPassModal(true);
              }
            }}
            className={`px-4 py-2 rounded-t-lg font-bold text-xs uppercase font-sans border-t border-x transition-all flex items-center gap-1.5 ${
              activeTab === 'diagnostico'
                ? 'bg-white border-slate-200 text-indigo-700 font-sans shadow-xs'
                : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-700 font-sans'
            }`}
          >
            <Terminal className="w-3.5 h-3.5 text-indigo-600" />
            Diagnóstico y Sistema
          </button>
        )}
      </div>

      {/* TABS CONTAINER */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-6">
        
        {/* TAB 1: EMPRESA */}
        {activeTab === 'empresa' && (
          <div className="grid grid-cols-1 xl:grid-cols-5 gap-8">
            <form onSubmit={handleSaveEmpresa} className="xl:col-span-3 bg-white border border-slate-200 p-6 rounded-xl space-y-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-700 border-b border-slate-100 pb-2 mb-2 flex items-center gap-2 font-sans">
                <Save className="w-4 h-4 text-winter-configStart" />
                Datos Básicos & Fiscales
              </h2>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">Nombre del Comercio</label>
                  <input
                    type="text"
                    name="nombre_comercio"
                    value={formData.nombre_comercio}
                    onChange={handleInputChange}
                    required
                    className="w-full bg-slate-50 border border-slate-300 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none font-sans"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">RIF Comercial</label>
                  <input
                    type="text"
                    name="rif"
                    value={formData.rif}
                    onChange={handleInputChange}
                    required
                    className="w-full bg-slate-50 border border-slate-350 rounded p-2.5 text-xs text-emerald-700 focus:bg-white focus:border-winter-configStart focus:outline-none font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">Teléfono</label>
                  <input
                    type="text"
                    name="telefono"
                    value={formData.telefono}
                    onChange={handleInputChange}
                    className="w-full bg-slate-50 border border-slate-300 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none font-sans"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500 block mb-1 font-sans">Correo de Contacto</label>
                  <input
                    type="email"
                    name="correo"
                    value={formData.correo}
                    onChange={handleInputChange}
                    className="w-full bg-slate-50 border border-slate-300 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none font-sans"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-500 block mb-1 font-sans">Dirección Comercial</label>
                <input
                  type="text"
                  name="direccion"
                  value={formData.direccion}
                  onChange={handleInputChange}
                  className="w-full bg-slate-50 border border-slate-300 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none font-sans"
                />
              </div>

              {/* LOGO DE LA EMPRESA */}
              <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 font-sans flex items-center gap-1.5">
                    🖼️ Logo Oficial de la Empresa
                  </label>
                  <span className="text-[10px] text-slate-400 font-sans">Afecta Login, Encabezados, Favicon y Tickets</span>
                </div>

                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-xl border-2 border-dashed border-slate-300 bg-white flex items-center justify-center overflow-hidden flex-shrink-0 shadow-sm relative group">
                    {formData.logo_url ? (
                      <img src={formData.logo_url} alt="Logo Empresa" className="w-full h-full object-contain p-1" />
                    ) : (
                      <span className="text-2xl">🏢</span>
                    )}
                  </div>

                  <div className="flex-1 space-y-2">
                    <input
                      type="text"
                      name="logo_url"
                      value={formData.logo_url || ''}
                      onChange={handleInputChange}
                      placeholder="Pegue URL de la imagen o use el botón para subir archivo..."
                      className="w-full bg-white border border-slate-300 rounded p-2 text-xs text-slate-800 focus:border-winter-configStart focus:outline-none font-sans"
                    />

                    <div className="flex items-center gap-2">
                      <label className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-all shadow-xs">
                        <span>📁 Cargar Imagen Local</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              if (file.size > 2 * 1024 * 1024) {
                                alert('La imagen es demasiado grande. Por favor seleccione una de máximo 2 MB.');
                                return;
                              }
                              const reader = new FileReader();
                              reader.onload = (uploadEvent) => {
                                const base64 = uploadEvent.target?.result as string;
                                setFormData(prev => ({ ...prev, logo_url: base64 }));
                              };
                              reader.readAsDataURL(file);
                            }
                          }}
                        />
                      </label>

                      {formData.logo_url && (
                        <button
                          type="button"
                          onClick={() => setFormData(prev => ({ ...prev, logo_url: '' }))}
                          className="text-[11px] text-red-600 hover:text-red-800 font-bold px-2 py-1 rounded bg-red-50 hover:bg-red-100 transition-all"
                        >
                          Quitar Logo
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 space-y-3">
                <label className="text-xs font-bold text-slate-655 block font-sans">Métodos de Cobro Habilitados</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-sans">
                  {paymentMethods.map(method => {
                    const isActive = formData.metodos_pago_activos.includes(method.id);
                    return (
                      <button
                        type="button"
                        key={method.id}
                        onClick={() => handlePaymentToggle(method.id)}
                        className={`p-2.5 rounded border text-xs font-bold text-center transition-all ${
                          isActive
                            ? 'bg-emerald-50 border-emerald-250 text-emerald-700 shadow-sm'
                            : 'bg-slate-50 border-slate-200 text-slate-500 hover:border-slate-350'
                        }`}
                      >
                        {method.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* MONEDA PREDETERMINADA DEL TICKET */}
              <div className="border-t border-slate-100 pt-4">
                <label className="text-xs text-slate-700 font-bold block mb-1.5 font-sans flex items-center gap-1.5">
                  <span>🧾 Moneda Predeterminada del Ticket</span>
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, moneda_ticket_default: 'USD' }))}
                    className={`py-2.5 px-3 rounded-lg border text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                      (formData.moneda_ticket_default || 'USD') === 'USD'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-xs ring-2 ring-emerald-400 font-black'
                        : 'bg-slate-50 border-slate-300 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-sm">💵</span>
                    <span>Dólares ($ USD) [Default]</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, moneda_ticket_default: 'VES' }))}
                    className={`py-2.5 px-3 rounded-lg border text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                      formData.moneda_ticket_default === 'VES'
                        ? 'bg-blue-50 border-blue-500 text-blue-800 shadow-xs ring-2 ring-blue-400 font-black'
                        : 'bg-slate-50 border-slate-300 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-sm">🇻🇪</span>
                    <span>Bolívares (Bs VES)</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-400 font-sans mt-1.5 leading-relaxed">
                  Establece la moneda en que se calcularán y detallarán los precios por defecto al imprimir o cobrar tickets. Podrás alternar entre $ y Bs en cualquier momento desde la ventana de impresión.
                </p>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <label className="text-xs text-slate-500 block mb-1 font-sans">Mensaje de Pie de Factura / Ticket</label>
                <textarea
                  name="mensaje_pie_ticket"
                  value={formData.mensaje_pie_ticket}
                  onChange={handleInputChange}
                  rows={3}
                  className="w-full bg-slate-50 border border-slate-300 rounded p-2.5 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none font-sans resize-none"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-winter-configStart hover:bg-winter-configEnd text-white py-3 rounded-lg font-bold font-sans text-xs tracking-wider transition-all shadow-sm"
              >
                GUARDAR PARAMETRIZACIÓN GLOBAL
              </button>
            </form>

            <div className="xl:col-span-2 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest block font-sans">
                  Vista Previa de Ticket Fiscal Digital
                </h3>

                {/* Currency Indicator Badge */}
                <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-lg text-[10px] font-sans font-bold">
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, moneda_ticket_default: 'USD' }))}
                    className={`px-2 py-0.5 rounded transition-all ${
                      (formData.moneda_ticket_default || 'USD') === 'USD'
                        ? 'bg-emerald-600 text-white shadow-2xs font-extrabold'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    💵 USD ($)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, moneda_ticket_default: 'VES' }))}
                    className={`px-2 py-0.5 rounded transition-all ${
                      formData.moneda_ticket_default === 'VES'
                        ? 'bg-blue-600 text-white shadow-2xs font-extrabold'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    🇻🇪 VES (Bs)
                  </button>
                </div>
              </div>

              {/* Thermal Ticket Container - Official SENIAT SNAT/2026/00093 Preview */}
              {(() => {
                const isBs = formData.moneda_ticket_default === 'VES';
                const rate = config?.tasa_oficial_bcv || 1006.03;

                const sampleProducts = [
                  { desc: 'HARINA DE MAÍZ PAN 1KG', qty: 2, priceUSD: 1.20, isExempt: true },
                  { desc: 'ACEITE AMANECER SOYA 500ML', qty: 1, priceUSD: 2.50, isExempt: true },
                  { desc: 'REFRESCO COCA-COLA 2L', qty: 2, priceUSD: 2.00, isExempt: false },
                  { desc: 'GALLETAS CLUB SOCIAL PAQ', qty: 3, priceUSD: 0.60, isExempt: false }
                ];

                let grossTaxable = 0;
                let grossExempt = 0;
                sampleProducts.forEach(p => {
                  const tot = p.qty * p.priceUSD;
                  if (p.isExempt) grossExempt += tot;
                  else grossTaxable += tot;
                });

                const rawSubtotalUSD = grossTaxable + grossExempt;
                const baseImponibleUSD = grossTaxable / 1.16;
                const ivaCalculadoUSD = grossTaxable - baseImponibleUSD;
                const totalUSD = rawSubtotalUSD;
                const totalVES = totalUSD * rate;

                const nroFiscal = 'FE-00000458';
                const nroControl = '00-00000458';
                const serialFiscal = 'PAFE-SENIAT-ONLINE';
                const correlativoPos = 'FAC-000458';
                const fechaStr = `${new Date().toLocaleDateString('es-VE')} ${new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })}`;
                const qrData = encodeURIComponent(`SENIAT|${formData.rif || 'J-411332631'}|${nroFiscal}|${nroControl}|${totalVES.toFixed(2)}`);
                const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=110x110&data=${qrData}`;

                return (
                  <div className="bg-white border border-slate-300 rounded-xl p-5 shadow-md max-w-sm mx-auto space-y-2.5 font-mono text-[9.5px] text-slate-900 select-none relative overflow-hidden">
                    {/* Header Logo & Merchant Info */}
                    <div className="text-center font-bold space-y-0.5">
                      {formData.logo_url && (
                        <div className="flex justify-center mb-1.5">
                          <img src={formData.logo_url} alt="Logo" className="max-h-12 max-w-[140px] object-contain" />
                        </div>
                      )}
                      <h4 className="font-extrabold text-[12px] uppercase tracking-wide leading-tight text-slate-950">
                        {formData.nombre_comercio || 'INVERSIONES NIQUITAO 3000 C.A.'}
                      </h4>
                      <p className="text-[9.5px]">RIF: {formData.rif || 'J-411332631'}</p>
                      <p className="text-[8.5px] font-normal leading-tight text-slate-600">{formData.direccion || 'Caracas, Venezuela'}</p>
                      <p className="text-[8.5px] font-normal text-slate-600">Telf: {formData.telefono || '0412-5515172'}</p>
                    </div>

                    <div className="border-t border-dashed border-black my-1"></div>

                    {/* Fiscal Document Banner */}
                    <div className="my-1">
                      <div className="text-center font-bold text-[11px] bg-emerald-50 text-emerald-950 border border-emerald-200 py-0.5 rounded tracking-wider mb-1">
                        FACTURA FISCAL
                      </div>
                      <div className="font-bold">FACTURA N°: {nroFiscal}</div>
                      <div className="font-bold">N° DE CONTROL: {nroControl}</div>
                      <div>SERIAL FISCAL: {serialFiscal}</div>
                      <div className="text-[7.5px] text-center text-slate-500 my-0.5 font-sans tracking-wide">
                        PROVIDENCIA SENIAT SNAT/2026/00093
                      </div>
                    </div>

                    {/* POS Metadata */}
                    <div className="space-y-0.5 text-[9px] text-slate-800">
                      <div>CORRELATIVO POS: {correlativoPos}</div>
                      <div>FECHA: {fechaStr}</div>
                      <div>CAJERO: ANDERSON LAGUNA</div>
                      <div>VENDEDOR: ANDERSON LAGUNA</div>
                      <div>CLIENTE: PUBLICO GENERAL</div>
                      <div>ID/RIF: V-00000000</div>
                    </div>

                    <div className="border-t border-dashed border-black my-1"></div>

                    {/* Column Header */}
                    <div className="flex font-bold justify-between text-slate-700 text-[9px] uppercase">
                      <span>DESCRIPCIÓN / CANT x PRECIO</span>
                      <span>TOTAL</span>
                    </div>
                    <div className="border-t border-dashed border-slate-300 my-0.5"></div>

                    {/* Items List - Two-line High Clarity Format */}
                    <div className="space-y-1.5 py-0.5">
                      {sampleProducts.map((p, idx) => {
                        const itemTotalUSD = p.qty * p.priceUSD;
                        const taxLabel = p.isExempt ? ' (E)' : ' (G)';
                        const priceDisplay = isBs
                          ? `Bs ${(p.priceUSD * rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          : `$${p.priceUSD.toFixed(2)}`;
                        const totalDisplay = isBs
                          ? `Bs ${(itemTotalUSD * rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          : `$${itemTotalUSD.toFixed(2)}`;

                        return (
                          <div key={idx} className="border-b border-dashed border-slate-200 pb-1 last:border-none last:pb-0">
                            <div className="font-bold text-slate-900 break-words text-[10px] leading-tight uppercase flex items-center flex-wrap gap-1">
                              <span>{p.desc}</span>
                              <span className={p.isExempt ? "text-amber-800 font-extrabold text-[9px]" : "text-slate-800 font-bold text-[9px]"}>
                                {taxLabel}
                              </span>
                            </div>
                            <div className="flex justify-between items-center text-[9.5px] mt-0.5 pl-1 text-slate-800">
                              <span>
                                <span className="font-bold">{p.qty}</span> x {priceDisplay}
                              </span>
                              <span className="font-bold font-mono">
                                {totalDisplay}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="border-t border-dashed border-black my-1"></div>

                    {/* Totals Summary - Official SENIAT Breakdown */}
                    {isBs ? (
                      <div className="text-right space-y-0.5 text-[9.5px]">
                        <div className="flex justify-between">
                          <span>SUBTOTAL VES:</span>
                          <span>Bs {(rawSubtotalUSD * rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>BASE IMPONIBLE (G 16%):</span>
                          <span>Bs {(baseImponibleUSD * rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>IVA (16%):</span>
                          <span>Bs {(ivaCalculadoUSD * rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>MONTO EXENTO (E):</span>
                          <span>Bs {(grossExempt * rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between font-extrabold text-[12px] border-t-2 border-black pt-1 mt-1 text-black">
                          <span>TOTAL VES:</span>
                          <span>Bs {totalVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between text-slate-600 font-normal border-t border-dashed border-slate-300 pt-0.5 mt-0.5 text-[9px]">
                          <span>REF TOTAL USD:</span>
                          <span>${totalUSD.toFixed(2)} (Tasa: Bs {rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span>
                        </div>
                      </div>
                    ) : (
                      <div className="text-right space-y-0.5 text-[9.5px]">
                        <div className="flex justify-between">
                          <span>SUBTOTAL USD:</span>
                          <span>${rawSubtotalUSD.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>BASE IMPONIBLE (G 16%):</span>
                          <span>${baseImponibleUSD.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>IVA (16%):</span>
                          <span>${ivaCalculadoUSD.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>MONTO EXENTO (E):</span>
                          <span>${grossExempt.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between font-extrabold text-[12px] border-t-2 border-black pt-1 mt-1 text-black">
                          <span>TOTAL USD:</span>
                          <span>${totalUSD.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between font-bold text-slate-800 border-t border-dashed border-slate-300 pt-0.5 mt-0.5 text-[10px]">
                          <span>TOTAL VES:</span>
                          <span>Bs {totalVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                      </div>
                    )}

                    <div className="border-t border-dashed border-black my-1"></div>

                    {/* Payment methods */}
                    <div className="space-y-0.5 text-[9.5px]">
                      <span className="font-bold block">MEDIOS DE PAGO LIQUIDADOS:</span>
                      <div className="flex justify-between">
                        <span>{isBs ? 'EfectivoBs:' : 'Efectivo$: '}</span>
                        <span>{isBs ? `Bs ${totalVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${totalUSD.toFixed(2)}`}</span>
                      </div>
                    </div>

                    <div className="border-t border-dashed border-black my-1"></div>

                    {/* Footer Message & QR */}
                    <div className="text-center text-[8.5px] italic leading-tight text-slate-600 mt-1">
                      {formData.mensaje_pie_ticket || '¡Gracias por su compra!'}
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
            </div>
          </div>
        )}

        {/* TAB 2: USUARIOS Y ROLES */}
        {activeTab === 'usuarios' && (
          <div className="space-y-6">
            
            {/* SUB TABS */}
            <div className="flex gap-4 border-b border-slate-200 pb-2">
              <button
                onClick={() => setSubTabUsers('users')}
                className={`pb-1 text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                  subTabUsers === 'users'
                    ? 'border-b-2 border-winter-configStart text-winter-configStart'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Users className="w-4 h-4" />
                Gestión de Usuarios
              </button>
              <button
                onClick={() => setSubTabUsers('roles')}
                className={`pb-1 text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                  subTabUsers === 'roles'
                    ? 'border-b-2 border-winter-configStart text-winter-configStart'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <ShieldAlert className="w-4 h-4" />
                Perfiles y Roles
              </button>
              <button
                onClick={() => setSubTabUsers('sesiones')}
                className={`pb-1 text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                  subTabUsers === 'sesiones'
                    ? 'border-b-2 border-emerald-600 text-emerald-700 font-extrabold'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Globe className="w-4 h-4 text-emerald-600" />
                Sesiones Activas en Red
                {activeSessionsList.length > 0 && (
                  <span className="bg-emerald-100 text-emerald-800 text-[10px] px-1.5 py-0.2 rounded-full font-mono">
                    {activeSessionsList.length}
                  </span>
                )}
              </button>
              <button
                onClick={() => setSubTabUsers('politicas')}
                className={`pb-1 text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                  subTabUsers === 'politicas'
                    ? 'border-b-2 border-winter-configStart text-winter-configStart font-extrabold'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Settings className="w-4 h-4 text-winter-configStart" />
                Políticas de Multisesión
              </button>
              <button
                onClick={() => setSubTabUsers('masterpass')}
                className={`pb-1 text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                  subTabUsers === 'masterpass'
                    ? 'border-b-2 border-amber-500 text-amber-700 font-extrabold'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <KeyRound className="w-4 h-4 text-amber-500" />
                Master Pass
              </button>
            </div>

            {/* SUBTAB: USERS LIST */}
            {subTabUsers === 'users' && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="text-xs font-bold text-slate-700 uppercase font-sans">Listado de Usuarios del Sistema</h3>
                  <button
                    onClick={handleOpenNewUser}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold font-sans text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 transition-all shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nuevo Usuario
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left font-sans border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400 text-[10px] uppercase font-bold">
                        <th className="py-2.5 px-3">Usuario (Login)</th>
                        <th className="py-2.5 px-3">Nombre Completo</th>
                        <th className="py-2.5 px-3">Rol / Perfil</th>
                        <th className="py-2.5 px-3">Estado</th>
                        <th className="py-2.5 px-3">Huella / Biometría</th>
                        <th className="py-2.5 px-3 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userList.map(u => (
                        <tr key={u.id} className="border-b border-slate-100 hover:bg-slate-50/50 text-xs">
                          <td className="py-3 px-3 font-mono font-bold text-slate-700">{u.usuario}</td>
                          <td className="py-3 px-3 text-slate-655 font-bold">{u.nombre}</td>
                          <td className="py-3 px-3 text-sky-700 font-bold uppercase">{u.rol}</td>
                          <td className="py-3 px-3">
                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                              u.estado === 'Activo' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                            }`}>
                              {u.estado}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            {(() => {
                              const prints = getUserFingerprints(u);
                              if (prints.length === 0) {
                                return (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-medium bg-slate-100 text-slate-400">
                                    <span>Sin Huella</span>
                                  </span>
                                );
                              }
                              return (
                                <div className="flex flex-wrap items-center gap-1 max-w-[280px]">
                                  {prints.map((p, idx) => {
                                    const shortLabel = p.dedo
                                      .replace('Pulgar Derecho', '👍 Pulgar D.')
                                      .replace('Índice Derecho', '☝️ Índice D.')
                                      .replace('Pulgar Izquierdo', '👍 Pulgar I.')
                                      .replace('Índice Izquierdo', '☝️ Índice I.');
                                    return (
                                      <span
                                        key={idx}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold bg-teal-50 text-teal-800 border border-teal-200/90 shadow-2xs hover:bg-teal-100 transition-colors"
                                        title={`${p.dedo} - Registrada: ${p.fecha || 'Activa'}`}
                                      >
                                        <span>{shortLabel}</span>
                                      </span>
                                    );
                                  })}
                                  <span className="text-[8.5px] font-mono text-teal-700 font-extrabold ml-0.5">
                                    ({prints.length}/4)
                                  </span>
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-3 px-3 text-right flex justify-end gap-2">
                            {(!isAdmin && (u.usuario?.toLowerCase() === 'admin' || u.rol?.toUpperCase() === 'ADMINISTRADOR')) ? (
                              <span
                                className="text-slate-300 p-1 cursor-not-allowed flex items-center justify-center"
                                title="No posee permisos para modificar usuarios Administradores."
                              >
                                <Lock className="w-4 h-4 text-slate-400 opacity-60" />
                              </span>
                            ) : (
                              <button
                                onClick={() => handleOpenEditUser(u)}
                                className="text-slate-400 hover:text-sky-600 p-1 transition-all"
                                title="Editar Usuario"
                              >
                                <Edit className="w-4 h-4" />
                              </button>
                            )}
                            {u.usuario?.toLowerCase() === 'admin' || (!isAdmin && u.rol?.toUpperCase() === 'ADMINISTRADOR') ? (
                              <span
                                className="text-slate-300 p-1 cursor-not-allowed flex items-center justify-center"
                                title={u.usuario?.toLowerCase() === 'admin' ? "El usuario principal admin es el administrador del sistema y está protegido contra eliminación." : "Sólo un Administrador puede gestionar o eliminar a otros Administradores."}
                              >
                                <Lock className="w-4 h-4 text-slate-400 opacity-60" />
                              </span>
                            ) : (
                              <button
                                onClick={() => handleDeleteUser(u.id)}
                                className="text-slate-400 hover:text-rose-600 p-1 transition-all"
                                title="Eliminar Usuario"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* SUBTAB: ROLES LIST */}
            {subTabUsers === 'roles' && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="text-xs font-bold text-slate-700 uppercase font-sans">Perfiles de Rol y Plantillas de Acceso</h3>
                  <button
                    onClick={handleOpenNewRole}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold font-sans text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 transition-all shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nuevo Perfil
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left font-sans border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400 text-[10px] uppercase font-bold">
                        <th className="py-2.5 px-3">Perfil / Rol</th>
                        <th className="py-2.5 px-3">Módulos Permitidos</th>
                        <th className="py-2.5 px-3 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const hasAdminRole = roleList.some(r => r.nombre?.trim().toLowerCase() === 'administrador');
                        const displayRoles = hasAdminRole ? roleList : [
                          {
                            id: -1,
                            nombre: 'Administrador',
                            permisos: MODULOS_PERMISOS.reduce((acc, m) => {
                              acc[m.id] = { ver: true, crear: true, editar: true, eliminar: true, admin: true };
                              return acc;
                            }, {} as any)
                          },
                          ...roleList
                        ];

                        return displayRoles.map(r => {
                          const isSystemAdmin = r.nombre?.trim().toLowerCase() === 'administrador';
                          const activeModules = MODULOS_PERMISOS.filter(m => !!r.permisos?.[m.id]?.ver);
                          return (
                            <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50/50 text-xs">
                              <td className="py-3 px-3 font-bold text-slate-700 uppercase flex items-center gap-2">
                                <span>{r.nombre}</span>
                                {isSystemAdmin && (
                                  <span className="bg-sky-100 text-sky-800 text-[9px] font-extrabold px-1.5 py-0.5 rounded">SISTEMA</span>
                                )}
                              </td>
                              <td className="py-3 px-3 text-slate-500 font-sans">
                                {activeModules.length === 0 ? (
                                  <span className="text-slate-400 italic text-[11px]">Sin permisos asignados</span>
                                ) : activeModules.length === MODULOS_PERMISOS.length ? (
                                  <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] px-2.5 py-1 rounded-lg font-bold">
                                    <CheckSquare className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>Acceso Total (Todos los Módulos F1-F10)</span>
                                  </span>
                                ) : (
                                  <div className="flex flex-wrap gap-1">
                                    {activeModules.map(m => (
                                      <span key={m.id} className="inline-block bg-slate-100 border border-slate-250 text-slate-700 text-[10px] px-2 py-0.5 rounded-md font-bold">
                                        {m.label}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3 text-right flex justify-end gap-2">
                                {isSystemAdmin && !isAdmin ? (
                                  <span
                                    className="text-slate-300 p-1 cursor-not-allowed flex items-center justify-center"
                                    title="Sólo el usuario Administrador principal del sistema puede modificar la plantilla del perfil Administrador."
                                  >
                                    <Lock className="w-4 h-4 text-slate-400 opacity-60" />
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => handleOpenEditRole(r)}
                                    className="text-slate-400 hover:text-sky-600 p-1 transition-all"
                                    title="Editar Perfil"
                                  >
                                    <Edit className="w-4 h-4" />
                                  </button>
                                )}
                                {!isSystemAdmin && (
                                  <button
                                    onClick={() => handleDeleteRole(r.id, r.nombre)}
                                    className="text-slate-400 hover:text-rose-600 p-1 transition-all"
                                    title="Eliminar Perfil"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        });
                      })()}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* SUBTAB: ACTIVE SESSIONS LIST */}
            {subTabUsers === 'sesiones' && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="text-xs font-bold text-slate-800 uppercase font-sans flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      Sesiones Activas en Red ({activeSessionsList.length})
                    </h3>
                    <p className="text-[11px] text-slate-500 font-sans mt-0.5">
                      Muestra los usuarios conectados actualmente en las terminales del sistema.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={fetchActiveSessions}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold font-sans text-xs px-3 py-1.5 rounded-lg flex items-center gap-1 transition-all"
                  >
                    🔄 Actualizar
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left font-sans border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400 text-[10px] uppercase font-bold">
                        <th className="py-2.5 px-3">Usuario (Login)</th>
                        <th className="py-2.5 px-3">Nombre</th>
                        <th className="py-2.5 px-3">Rol</th>
                        <th className="py-2.5 px-3">Estación / Equipo</th>
                        <th className="py-2.5 px-3">Hora Ingreso</th>
                        <th className="py-2.5 px-3 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeSessionsList.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400 font-sans italic">
                            No hay sesiones activas en la red en este momento.
                          </td>
                        </tr>
                      ) : (
                        activeSessionsList.map(s => (
                          <tr key={s.userId} className="border-b border-slate-100 hover:bg-slate-50/50 text-xs">
                            <td className="py-3 px-3 font-mono font-bold text-slate-800 flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-emerald-500" />
                              {s.username}
                            </td>
                            <td className="py-3 px-3 text-slate-700 font-medium">{s.nombre}</td>
                            <td className="py-3 px-3 text-sky-700 font-bold uppercase">{s.rol}</td>
                            <td className="py-3 px-3 font-mono text-emerald-800 font-bold">{s.terminal}</td>
                            <td className="py-3 px-3 font-mono text-slate-500">{new Date(s.loginTime).toLocaleTimeString()}</td>
                            <td className="py-3 px-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleForceDisconnectSession(s.userId, s.username)}
                                  className="bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 px-2.5 py-1 rounded text-[11px] font-bold transition-all flex items-center gap-1"
                                  title="Liberar registro de terminal en red (permite reconexión sin cerrar aplicación)"
                                >
                                  <Unplug className="w-3 h-3" />
                                  Desconectar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleForceLogoutSession(s.userId, s.username)}
                                  className="bg-red-600 hover:bg-red-700 text-white px-2.5 py-1 rounded text-[11px] font-bold transition-all shadow-sm flex items-center gap-1"
                                  title="Expulsar usuario del sistema de inmediato (Cerrar Sesión / Logout)"
                                >
                                  <LogOut className="w-3 h-3" />
                                  Logout
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* MONITOR Y CONTROL DE CAJAS / TURNOS ABIERTOS EN LA RED */}
                <div className="border-t border-slate-200 pt-6 mt-6 space-y-4">
                  <div className="flex justify-between items-center">
                    <div>
                      <h3 className="text-xs font-bold text-slate-800 uppercase font-sans flex items-center gap-2">
                        <Lock className="w-3.5 h-3.5 text-amber-600" />
                        Turnos de Caja Abiertos en la Red ({openCajasList.length})
                      </h3>
                      <p className="text-[11px] text-slate-500 font-sans mt-0.5">
                        Si un usuario quedó con el turno abierto o bloqueado en otra estación (ej. CAJA_02), el Administrador puede forzar el cierre y liberarlo de inmediato.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={fetchOpenCajas}
                      className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold font-sans text-xs px-3 py-1.5 rounded-lg flex items-center gap-1 transition-all"
                    >
                      🔄 Refrescar Cajas
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-sans border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-400 text-[10px] uppercase font-bold">
                          <th className="py-2.5 px-3">Estación / Terminal</th>
                          <th className="py-2.5 px-3">Usuario Asignado</th>
                          <th className="py-2.5 px-3">Fecha y Hora Apertura</th>
                          <th className="py-2.5 px-3">Monto Apertura ($ / Bs)</th>
                          <th className="py-2.5 px-3 text-right">Acción de Administrador</th>
                        </tr>
                      </thead>
                      <tbody>
                        {openCajasList.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 text-center text-slate-400 font-sans italic">
                              ✅ No hay turnos de caja abiertos en este momento. Todas las cajas están cerradas.
                            </td>
                          </tr>
                        ) : (
                          openCajasList.map(c => (
                            <tr key={c.id} className="border-b border-slate-100 hover:bg-amber-50/40 text-xs">
                              <td className="py-3 px-3 font-mono font-black text-amber-800 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                                {c.terminal}
                              </td>
                              <td className="py-3 px-3">
                                <span className="font-bold text-slate-800 block">{c.usuarioNombre || c.usuario}</span>
                                <span className="text-[10px] text-slate-400 font-mono">ID: {c.usuarioId} ({c.usuario})</span>
                              </td>
                              <td className="py-3 px-3 font-mono text-slate-600 text-[11px]">{c.fechaApertura}</td>
                              <td className="py-3 px-3 font-mono">
                                <span className="font-bold text-slate-800">${c.montoAperturaUsd.toFixed(2)}</span>
                                <span className="text-[11px] text-slate-500 ml-1.5">/ {formatBs(c.montoAperturaVes)}</span>
                              </td>
                              <td className="py-3 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleForceCloseCaja(c)}
                                  className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs transition-all shadow-sm flex items-center gap-1.5 ml-auto"
                                  title="Forzar el cierre de esta caja y desbloquear al usuario"
                                >
                                  <Lock className="w-3.5 h-3.5" />
                                  Forzar Cierre Remoto
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

              </div>
            )}
            {/* SUBTAB: POLITICAS DE MULTISESION */}
            {subTabUsers === 'politicas' && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-6">
                <div>
                  <h3 className="text-xs font-bold text-slate-700 uppercase font-sans flex items-center gap-2">
                    <Globe className="w-4 h-4 text-winter-configStart" />
                    Políticas de Multisesión y Acceso Multi-Terminal
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 font-sans">
                    Configure las reglas de concurrencia y comportamiento de turnos de caja para los usuarios en la red local. Solo administradores pueden guardar estos cambios.
                  </p>
                </div>

                {!isAdmin && (
                  <div className="bg-amber-50 border border-amber-250 text-amber-800 p-3 rounded-lg text-xs font-sans flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-600 flex-shrink-0" />
                    <span>Solo los usuarios con rol de <strong>Administrador</strong> tienen permisos para modificar estas políticas.</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 font-sans">
                  {/* 1. Permitir Multisesión */}
                  <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl flex flex-col justify-between space-y-3 shadow-xs">
                    <div>
                      <span className="font-bold text-slate-800 text-xs block">
                        Permitir Multisesión en Diferentes Equipos
                      </span>
                      <p className="text-xs text-slate-500 mt-1">
                        Permite que un mismo usuario (ej. vendedor o cajero) mantenga sesiones abiertas simultáneamente en diferentes computadoras de la red local.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => {
                        const updated = { ...formData, permitir_multisesion: formData.permitir_multisesion === false };
                        setFormData(updated);
                        handleSavePoliticasDirect(updated);
                      }}
                      className={`w-full py-2.5 rounded-lg font-bold text-xs transition-all shadow-sm ${
                        !isAdmin ? 'opacity-60 cursor-not-allowed bg-slate-300 text-slate-600' :
                        formData.permitir_multisesion !== false
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                      }`}
                    >
                      {formData.permitir_multisesion !== false ? '✅ Multisesión Permitida (Habilitado)' : '⛔ Solo 1 Equipo por Usuario (Deshabilitado)'}
                    </button>
                  </div>

                  {/* 2. Compartir Apertura de Caja */}
                  <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl flex flex-col justify-between space-y-3 shadow-xs">
                    <div>
                      <span className="font-bold text-slate-800 text-xs block">
                        Compartir Apertura de Caja entre Estaciones
                      </span>
                      <p className="text-xs text-slate-500 mt-1">
                        Permite que si el mismo usuario ingresa desde otra computadora o tablet, pueda facturar compartiendo la misma apertura de caja activa de su turno.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => {
                        const updated = { ...formData, compartir_apertura_caja: formData.compartir_apertura_caja === false };
                        setFormData(updated);
                        handleSavePoliticasDirect(updated);
                      }}
                      className={`w-full py-2.5 rounded-lg font-bold text-xs transition-all shadow-sm ${
                        !isAdmin ? 'opacity-60 cursor-not-allowed bg-slate-300 text-slate-600' :
                        formData.compartir_apertura_caja !== false
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                      }`}
                    >
                      {formData.compartir_apertura_caja !== false ? '🔗 Compartir Misma Caja (Habilitado)' : '🔒 Apertura Independiente por Estación'}
                    </button>
                  </div>

                  {/* 3. Mostrar Fotos en Buscador de Caja POS */}
                  <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl flex flex-col justify-between space-y-4 shadow-xs md:col-span-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-800 text-xs block">
                          🖼️ Mostrar Fotos de Productos en Buscador POS (Caja)
                        </span>
                        <span className="text-[10px] bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded-full">
                          Asistente Visual
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        Muestra la miniatura de cada producto directamente en el menú de sugerencias mientras el cajero escribe el nombre o código, permitiendo una confirmación visual inmediata del empaque/presentación para evitar errores al facturar.
                      </p>
                    </div>

                    <div className="space-y-3 pt-1">
                      {/* Botón Principal Activar/Desactivar */}
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          const updated = { ...formData, mostrar_fotos_en_buscador_pos: formData.mostrar_fotos_en_buscador_pos === false };
                          setFormData(updated);
                          handleSavePoliticasDirect(updated);
                        }}
                        className={`w-full sm:w-auto px-6 py-2.5 rounded-lg font-bold text-xs transition-all shadow-sm flex items-center justify-center gap-2 ${
                          !isAdmin ? 'opacity-60 cursor-not-allowed bg-slate-300 text-slate-600' :
                          formData.mostrar_fotos_en_buscador_pos !== false
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                        }`}
                      >
                        {formData.mostrar_fotos_en_buscador_pos !== false ? '✅ Vista Visual con Fotos (Habilitado)' : '📄 Vista Compacta de Solo Texto (Deshabilitado)'}
                      </button>

                      {/* Selector de Tamaño de Imagen (Solo visible si está habilitado) */}
                      {formData.mostrar_fotos_en_buscador_pos !== false && (
                        <div className="mt-3 pt-3 border-t border-slate-200/80">
                          <label className="text-[11px] font-bold text-slate-700 block mb-2">
                            📐 Tamaño de la Miniatura en el Buscador:
                          </label>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 max-w-4xl">
                            {/* Tamaño Pequeño */}
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => {
                                const updated = { ...formData, tamano_foto_buscador_pos: 'pequena' as const };
                                setFormData(updated);
                                handleSavePoliticasDirect(updated);
                              }}
                              className={`p-2.5 rounded-lg border text-left transition-all flex items-center gap-2 ${
                                (formData.tamano_foto_buscador_pos === 'pequena')
                                  ? 'bg-blue-50 border-blue-400 text-blue-900 shadow-xs font-bold ring-2 ring-blue-300/50'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 font-medium'
                              }`}
                            >
                              <div className="w-7 h-7 rounded bg-slate-100 border border-slate-300 flex items-center justify-center text-[10px] text-slate-500 font-mono font-bold flex-shrink-0">
                                32px
                              </div>
                              <div>
                                <div className="text-xs font-semibold">Pequeña</div>
                                <div className="text-[10px] text-slate-500 font-normal">Compacta</div>
                              </div>
                            </button>

                            {/* Tamaño Mediano */}
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => {
                                const updated = { ...formData, tamano_foto_buscador_pos: 'mediana' as const };
                                setFormData(updated);
                                handleSavePoliticasDirect(updated);
                              }}
                              className={`p-2.5 rounded-lg border text-left transition-all flex items-center gap-2 ${
                                (!formData.tamano_foto_buscador_pos || formData.tamano_foto_buscador_pos === 'mediana')
                                  ? 'bg-blue-50 border-blue-400 text-blue-900 shadow-xs font-bold ring-2 ring-blue-300/50'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 font-medium'
                              }`}
                            >
                              <div className="w-8 h-8 rounded bg-slate-100 border border-slate-300 flex items-center justify-center text-[10px] text-slate-500 font-mono font-bold flex-shrink-0">
                                44px
                              </div>
                              <div>
                                <div className="text-xs font-semibold">Mediana ★</div>
                                <div className="text-[10px] text-slate-500 font-normal">Estándar</div>
                              </div>
                            </button>

                            {/* Tamaño Grande */}
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => {
                                const updated = { ...formData, tamano_foto_buscador_pos: 'grande' as const };
                                setFormData(updated);
                                handleSavePoliticasDirect(updated);
                              }}
                              className={`p-2.5 rounded-lg border text-left transition-all flex items-center gap-2 ${
                                (formData.tamano_foto_buscador_pos === 'grande')
                                  ? 'bg-blue-50 border-blue-400 text-blue-900 shadow-xs font-bold ring-2 ring-blue-300/50'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 font-medium'
                              }`}
                            >
                              <div className="w-9 h-9 rounded bg-slate-100 border border-slate-300 flex items-center justify-center text-[10px] text-slate-500 font-mono font-bold flex-shrink-0">
                                56px
                              </div>
                              <div>
                                <div className="text-xs font-semibold">Grande</div>
                                <div className="text-[10px] text-slate-500 font-normal">Detallada</div>
                              </div>
                            </button>

                            {/* Tamaño Extra Grande */}
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => {
                                const updated = { ...formData, tamano_foto_buscador_pos: 'extragrande' as const };
                                setFormData(updated);
                                handleSavePoliticasDirect(updated);
                              }}
                              className={`p-2.5 rounded-lg border text-left transition-all flex items-center gap-2 ${
                                (formData.tamano_foto_buscador_pos === 'extragrande')
                                  ? 'bg-blue-50 border-blue-400 text-blue-900 shadow-xs font-bold ring-2 ring-blue-300/50'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 font-medium'
                              }`}
                            >
                              <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-300 flex items-center justify-center text-[10px] text-slate-500 font-mono font-bold flex-shrink-0">
                                72px
                              </div>
                              <div>
                                <div className="text-xs font-semibold">Extra Grande</div>
                                <div className="text-[10px] text-slate-500 font-normal">Ultra detalle</div>
                              </div>
                            </button>

                            {/* Tamaño Gigante */}
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => {
                                const updated = { ...formData, tamano_foto_buscador_pos: 'gigante' as const };
                                setFormData(updated);
                                handleSavePoliticasDirect(updated);
                              }}
                              className={`p-2.5 rounded-lg border text-left transition-all flex items-center gap-2 ${
                                (formData.tamano_foto_buscador_pos === 'gigante')
                                  ? 'bg-blue-50 border-blue-400 text-blue-900 shadow-xs font-bold ring-2 ring-blue-300/50'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 font-medium'
                              }`}
                            >
                              <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-300 flex items-center justify-center text-[10px] text-slate-500 font-mono font-bold flex-shrink-0">
                                96px
                              </div>
                              <div>
                                <div className="text-xs font-semibold">Gigante</div>
                                <div className="text-[10px] text-slate-500 font-normal">Máxima vista</div>
                              </div>
                            </button>

                            {/* Tamaño Enorme */}
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => {
                                const updated = { ...formData, tamano_foto_buscador_pos: 'enorme' as const };
                                setFormData(updated);
                                handleSavePoliticasDirect(updated);
                              }}
                              className={`p-2.5 rounded-lg border text-left transition-all flex items-center gap-2 ${
                                (formData.tamano_foto_buscador_pos === 'enorme')
                                  ? 'bg-blue-50 border-blue-400 text-blue-900 shadow-xs font-bold ring-2 ring-blue-300/50'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 font-medium'
                              }`}
                            >
                              <div className="w-12 h-12 rounded-lg bg-slate-100 border border-slate-300 flex items-center justify-center text-[10px] text-slate-500 font-mono font-bold flex-shrink-0">
                                120px
                              </div>
                              <div>
                                <div className="text-xs font-semibold">Enorme</div>
                                <div className="text-[10px] text-slate-500 font-normal">Gran formato HD</div>
                              </div>
                            </button>
                          </div>

                          {/* Selector de Cantidad de Productos Visibles a Primera Vista */}
                          <div className="mt-4 pt-3 border-t border-slate-200/80">
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-2">
                              <div>
                                <label className="text-[11px] font-bold text-slate-700 block">
                                  🔢 Productos Visibles a Primera Vista (Alto del Desplegable):
                                </label>
                                <span className="text-[9.5px] text-slate-450 block">
                                  Define el alto inicial de la ventana; podrás deslizar (scroll) para ver todos los demás resultados.
                                </span>
                              </div>
                              <span className="text-[10px] text-slate-500 font-semibold flex-shrink-0">
                                Vista: <span className="text-blue-700 font-bold font-mono">{formData.limite_productos_buscador_pos || 5} filas</span>
                              </span>
                            </div>
                            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 max-w-xl">
                              {[2, 4, 5, 6, 8, 10].map((qty) => {
                                const isSelected = (formData.limite_productos_buscador_pos || 5) === qty;
                                return (
                                  <button
                                    key={qty}
                                    type="button"
                                    disabled={!isAdmin}
                                    onClick={() => {
                                      const updated = { ...formData, limite_productos_buscador_pos: qty };
                                      setFormData(updated);
                                      handleSavePoliticasDirect(updated);
                                    }}
                                    className={`py-2 px-3 rounded-lg border text-center transition-all ${
                                      isSelected
                                        ? 'bg-blue-600 border-blue-600 text-white font-bold shadow-sm ring-2 ring-blue-300'
                                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 font-semibold text-xs'
                                    }`}
                                  >
                                    <div className="text-sm font-mono font-bold">{qty}</div>
                                    <div className={`text-[9px] ${isSelected ? 'text-blue-100' : 'text-slate-400'} font-normal`}>
                                      {qty === 5 ? 'Estándar ★' : `${qty} filas`}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SUBTAB: MASTER PASS */}
            {subTabUsers === 'masterpass' && (
              <div className="bg-white border border-amber-200 rounded-xl p-6 shadow-sm space-y-5 font-sans">
                <div className="border-b border-amber-100 pb-4 flex items-center gap-3">
                  <div className="p-2 bg-amber-50 border border-amber-200 rounded-xl">
                    <KeyRound className="w-5 h-5 text-amber-600" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-800 uppercase">
                      Configuración de Clave Master Pass — Módulo Inversiones y Accionistas
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Esta clave protege el acceso al módulo privado de Control de Inversiones. Solo administradores pueden modificarla. La clave por defecto inicial es <strong className="font-mono">1234</strong>.
                    </p>
                  </div>
                </div>

                {mpMessage && (
                  <div className={`px-4 py-3 rounded-lg text-xs flex items-center gap-2 font-medium ${
                    mpMessage.type === 'success'
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border border-red-200 text-red-800'
                  }`}>
                    {mpMessage.type === 'success' ? '✅' : '⚠️'} {mpMessage.text}
                  </div>
                )}

                <div className="max-w-md space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wide flex items-center gap-1">
                      <Lock className="w-3.5 h-3.5" /> Clave Actual (verificación):
                    </label>
                    <div className="relative">
                      <input
                        type={mpShowCurrent ? 'text' : 'password'}
                        value={mpCurrentPass}
                        onChange={(e) => setMpCurrentPass(e.target.value)}
                        placeholder="Ingrese la clave actual"
                        className="w-full border border-slate-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-300 rounded-lg px-3 py-2.5 text-sm font-mono outline-none transition-all pr-10"
                      />
                      <button type="button" onClick={() => setMpShowCurrent(!mpShowCurrent)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                        {mpShowCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wide flex items-center gap-1">
                      <KeyRound className="w-3.5 h-3.5 text-amber-500" /> Nueva Clave Master Pass:
                    </label>
                    <div className="relative">
                      <input
                        type={mpShowNew ? 'text' : 'password'}
                        value={mpNewPass}
                        onChange={(e) => setMpNewPass(e.target.value)}
                        placeholder="Nueva clave de acceso"
                        className="w-full border border-slate-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-300 rounded-lg px-3 py-2.5 text-sm font-mono outline-none transition-all pr-10"
                      />
                      <button type="button" onClick={() => setMpShowNew(!mpShowNew)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                        {mpShowNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">
                      Confirmar Nueva Clave:
                    </label>
                    <input
                      type="password"
                      value={mpConfirmPass}
                      onChange={(e) => setMpConfirmPass(e.target.value)}
                      placeholder="Repita la nueva clave"
                      className="w-full border border-slate-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-300 rounded-lg px-3 py-2.5 text-sm font-mono outline-none transition-all"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={mpLoading || !isAdmin}
                    onClick={async () => {
                      setMpMessage(null);
                      if (!mpCurrentPass.trim()) {
                        setMpMessage({ type: 'error', text: 'Debe ingresar la clave actual para verificación.' });
                        return;
                      }
                      if (!mpNewPass.trim()) {
                        setMpMessage({ type: 'error', text: 'La nueva clave no puede estar vacía.' });
                        return;
                      }
                      if (mpNewPass !== mpConfirmPass) {
                        setMpMessage({ type: 'error', text: 'La nueva clave y la confirmación no coinciden.' });
                        return;
                      }
                      setMpLoading(true);
                      try {
                        const res = await fetch(getApiUrl('/config/master-pass'), {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ currentPass: mpCurrentPass, newPass: mpNewPass })
                        });
                        const data = await res.json().catch(() => ({ success: false, message: 'Error al interpretar respuesta del servidor.' }));
                        if (res.ok && data.success) {
                          setMpMessage({ type: 'success', text: 'Clave Master Pass actualizada exitosamente.' });
                          setMpCurrentPass(''); setMpNewPass(''); setMpConfirmPass('');
                        } else {
                          setMpMessage({ type: 'error', text: data.message || data.error || 'No se pudo actualizar la clave.' });
                        }
                      } catch {
                        setMpMessage({ type: 'error', text: 'Error de conexión con el servidor.' });
                      } finally {
                        setMpLoading(false);
                      }
                    }}
                    className={`w-full py-2.5 rounded-xl font-bold text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-2 shadow-sm ${
                      !isAdmin ? 'bg-slate-200 text-slate-500 cursor-not-allowed' : 'bg-amber-500 hover:bg-amber-600 text-white'
                    }`}
                  >
                    <KeyRound className="w-4 h-4" />
                    {mpLoading ? 'Actualizando...' : 'Actualizar Clave Master Pass'}
                  </button>

                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 space-y-1">
                    <div className="font-bold">⚠️ Información de Seguridad:</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-amber-700">
                      <li>La clave por defecto inicial es: <strong className="font-mono">1234</strong></li>
                      <li>Esta clave se solicita cada vez que el Administrador abre el Módulo de Inversiones y Accionistas.</li>
                      <li>Comparta esta clave solo con personas de máxima confianza.</li>
                    </ul>
                  </div>
                </div>
              </div>
            )}

          </div>
        )}

        {/* TAB 3: BASCULAS, IMPRESORAS Y MAQUINAS FISCALES SENIAT */}
        {activeTab === 'perifericos' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start animate-fade-in font-sans">
            
            {/* LEFT COLUMN: Thermal Printer & Scale Config */}
            <form onSubmit={handleSavePerifericos} className="bg-white border border-slate-200 p-5 rounded-xl space-y-5 shadow-sm">
              {/* PRINTER SETTINGS */}
              <div>
                <h2 className="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2.5 mb-4 flex items-center gap-2">
                  <Printer className="w-4 h-4 text-winter-configStart" />
                  Configuración de Impresora térmica de Tickets
                </h2>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div>
                    <label className="text-xs text-slate-600 block mb-1 font-medium">Método de Conexión / Puerto</label>
                    <select
                      value={printerConfig.puerto}
                      onChange={(e) => setPrinterConfig(prev => ({ ...prev, puerto: e.target.value }))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none"
                    >
                      <option value="SISTEMA">Impresora del Sistema Operativo</option>
                      <option value="USB">Conexión Directa USB (Raw)</option>
                      <option value="IP">Conexión por Red IP (Ethernet/Wi-Fi)</option>
                      <option value="NINGUNA">No Utilizar Impresora (Guardado Digital)</option>
                    </select>
                  </div>
                  {printerConfig.puerto === 'IP' && (
                    <div>
                      <label className="text-xs text-slate-600 block mb-1 font-medium">Dirección IP de la Impresora</label>
                      <input
                        type="text"
                        placeholder="192.168.1.200"
                        value={printerConfig.ipAddress || ''}
                        onChange={(e) => setPrinterConfig(prev => ({ ...prev, ipAddress: e.target.value }))}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none font-mono"
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3.5 text-xs">
                  <div>
                    <label className="text-xs text-slate-600 block mb-1 font-medium">Ancho de Papel Térmico</label>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPrinterConfig(prev => ({ ...prev, anchoPapel: '58mm' }))}
                        className={`flex-1 p-2 rounded-lg border text-center transition-all ${
                          printerConfig.anchoPapel === '58mm'
                            ? 'bg-sky-50 border-sky-300 text-sky-800 font-bold'
                            : 'bg-slate-50 border-slate-200 text-slate-500'
                        }`}
                      >
                        58 mm
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrinterConfig(prev => ({ ...prev, anchoPapel: '80mm' }))}
                        className={`flex-1 p-2 rounded-lg border text-center transition-all ${
                          printerConfig.anchoPapel === '80mm'
                            ? 'bg-sky-50 border-sky-300 text-sky-800 font-bold'
                            : 'bg-slate-50 border-slate-200 text-slate-500'
                        }`}
                      >
                        80 mm
                      </button>
                    </div>
                  </div>
                  
                  <div className="flex flex-col justify-end">
                    <div className="bg-white border border-slate-200 p-2.5 rounded-lg flex items-center justify-between shadow-xs">
                      <span className="text-xs text-slate-700 font-bold">Corte Automático</span>
                      <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                        <button
                          type="button"
                          onClick={() => setPrinterConfig(prev => ({ ...prev, cortarAutomatico: true }))}
                          className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                            printerConfig.cortarAutomatico
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          SÍ
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrinterConfig(prev => ({ ...prev, cortarAutomatico: false }))}
                          className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                            !printerConfig.cortarAutomatico
                              ? 'bg-rose-500 text-white shadow-xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          NO
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col justify-end">
                    <div className="bg-white border border-slate-200 p-2.5 rounded-lg flex items-center justify-between shadow-xs">
                      <span className="text-xs text-slate-700 font-bold">Copia de Ticket</span>
                      <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                        <button
                          type="button"
                          onClick={() => setPrinterConfig(prev => ({ ...prev, copiaTicket: true }))}
                          className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                            printerConfig.copiaTicket
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          SÍ
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrinterConfig(prev => ({ ...prev, copiaTicket: false }))}
                          className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                            !printerConfig.copiaTicket
                              ? 'bg-rose-500 text-white shadow-xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          NO
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* SCALE SETTINGS */}
              <div className="border-t border-slate-100 pt-5">
                <h2 className="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2.5 mb-4 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-winter-configStart" />
                  Configuración de Báscula / Balanza de Peso
                </h2>
                
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs text-slate-600 block mb-1 font-medium">Método de Peso</label>
                    <select
                      value={scaleConfig.puerto}
                      onChange={(e) => setScaleConfig(prev => ({ ...prev, puerto: e.target.value }))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none"
                    >
                      <option value="MANUAL">Entrada Manual</option>
                      <option value="COM1">Puerto COM1</option>
                      <option value="COM2">Puerto COM2</option>
                      <option value="USB">USB Emulado</option>
                      <option value="RED">Red IP</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-slate-600 block mb-1 font-medium">Protocolo</label>
                    <select
                      value={scaleConfig.protocolo}
                      onChange={(e) => setScaleConfig(prev => ({ ...prev, protocolo: e.target.value }))}
                      disabled={scaleConfig.puerto === 'MANUAL'}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none disabled:opacity-50"
                    >
                      <option value="CAS">CAS Estándar</option>
                      <option value="Toledo">Toledo (P03)</option>
                      <option value="Custom">Custom ASCII</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-slate-600 block mb-1 font-medium">Baud Rate</label>
                    <select
                      value={scaleConfig.baudRate}
                      onChange={(e) => setScaleConfig(prev => ({ ...prev, baudRate: parseInt(e.target.value) }))}
                      disabled={scaleConfig.puerto === 'MANUAL'}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-winter-configStart focus:outline-none font-mono disabled:opacity-50"
                    >
                      <option value="2400">2400 bps</option>
                      <option value="4800">4800 bps</option>
                      <option value="9600">9600 bps</option>
                      <option value="19200">19200 bps</option>
                    </select>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="w-full bg-winter-configStart hover:bg-emerald-800 text-white font-bold py-2.5 px-4 rounded-lg text-xs transition-all shadow-sm"
              >
                GUARDAR CONFIGURACIÓN DE PERIFÉRICOS
              </button>
            </form>

            {/* RIGHT COLUMN: SENIAT Homologated Fiscal Printer Config */}
            <form onSubmit={handleSaveFiscalPrinter} className="bg-white border border-slate-200 p-5 rounded-xl space-y-5 shadow-sm">
              <div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3.5">
                  <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                    <ShieldCheck className="w-4.5 h-4.5 text-emerald-600" />
                    Máquinas Fiscales Homologadas (SENIAT)
                  </h2>
                  <span className="bg-emerald-100 text-emerald-800 text-[10px] font-extrabold px-2 py-0.5 rounded font-mono">
                    SENIAT VE
                  </span>
                </div>

                <p className="text-xs text-slate-500 mb-4 leading-relaxed">
                  Configuración tributaria conforme a la Providencia Administrativa SNAT/2026/00093 (G.O. 43.484, derogatoria de la Providencia 0071): Libre elección entre Imprenta Digital, Máquinas Fiscales y Talonarios de Contingencia.
                </p>

                <div className="space-y-3.5 text-xs">
                  {/* Marca y Modelo de Impresora Fiscal */}
                  <div>
                    <label className="text-xs text-slate-700 block mb-1 font-bold">
                      Marca / Modelo Fiscal Homologado
                    </label>
                    <select
                      value={fiscalPrinterConfig.modelo}
                      onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, modelo: e.target.value }))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none font-bold"
                    >
                      <option value="HKA_FACTORY">The Factory HKA / PNP (Tally / Custom / Bematech)</option>
                      <option value="BIXOLON">Bixolon Fiscal (SRP-350 / SRP-270 / SRP-812)</option>
                      <option value="DASCOM">Dascom Tally / Elepon / Aclas Fiscal</option>
                      <option value="BEMATECH">Bematech Fiscal (MP-4000 TH FI)</option>
                      <option value="CUSTOM">Custom / Spooler Fiscal SENIAT (TFHKA)</option>
                      <option value="DLL_GENERICA">Driver DLL / Servidor Spooler Fiscal Local</option>
                    </select>
                  </div>

                  {/* Puerto de Comunicación y BaudRate */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-slate-700 block mb-1 font-bold">Puerto / Interface</label>
                      <select
                        value={fiscalPrinterConfig.puerto}
                        onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, puerto: e.target.value }))}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none font-mono font-bold"
                      >
                        <option value="COM1">Puerto Serial COM1</option>
                        <option value="COM2">Puerto Serial COM2</option>
                        <option value="COM3">Puerto Serial COM3</option>
                        <option value="COM4">Puerto Serial COM4</option>
                        <option value="USB">Conexión USB (Driver SENIAT)</option>
                        <option value="SPOOLER_IP">Spooler de Red / IP Local</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs text-slate-700 block mb-1 font-bold">Velocidad (Baud Rate)</label>
                      <select
                        value={fiscalPrinterConfig.baudRate}
                        onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, baudRate: parseInt(e.target.value) }))}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none font-mono"
                      >
                        <option value="9600">9600 bps (Estándar HKA)</option>
                        <option value="19200">19200 bps</option>
                        <option value="38400">38400 bps</option>
                        <option value="115200">115200 bps (USB Alta Velocidad)</option>
                      </select>
                    </div>
                  </div>

                  {/* Serial Asignado por SENIAT & IP Spooler */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-slate-700 block mb-1 font-bold">Serial Máquina Fiscal (SENIAT)</label>
                      <input
                        type="text"
                        placeholder="Ej. Z3C1234567"
                        value={fiscalPrinterConfig.serialMaquina}
                        onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, serialMaquina: e.target.value.toUpperCase() }))}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none font-mono uppercase font-bold"
                      />
                    </div>

                    {fiscalPrinterConfig.puerto === 'SPOOLER_IP' ? (
                      <div>
                        <label className="text-xs text-slate-700 block mb-1 font-bold">IP / Puerto Spooler Fiscal</label>
                        <input
                          type="text"
                          placeholder="127.0.0.1:8080"
                          value={fiscalPrinterConfig.ipSpooler}
                          onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, ipSpooler: e.target.value }))}
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none font-mono"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="text-xs text-slate-700 block mb-1 font-bold">Estado / Modalidad del Servicio Fiscal</label>
                        <select
                          value={fiscalPrinterConfig.estadoFiscal}
                          onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, estadoFiscal: e.target.value }))}
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none font-bold"
                        >
                          <option value="IMPRENTA_DIGITAL">🖨️ Imprenta Digital / Facturación Electrónica (Providencia SNAT/2026/00093)</option>
                          <option value="ACTIVA">🟢 Máquina Fiscal Homologada (HKA / Bixolon / PNP)</option>
                          <option value="CONTINGENCIA">📋 Talonario de Contingencia (Providencia SNAT/2026/00093)</option>
                          <option value="PAFE_ELECTRONICA">🌐 Facturación Portal / App SENIAT (SNAT/2026/00093)</option>
                          <option value="MODO_PRUEBA">🟡 Modo Simulación / Prueba (Sin validez fiscal)</option>
                          <option value="DESACTIVADA">🔴 Facturación Fiscal Desactivada</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Campos adicionales para IMPRENTA DIGITAL */}
                  {fiscalPrinterConfig.estadoFiscal === 'IMPRENTA_DIGITAL' && (
                    <div className="bg-blue-50/60 border border-blue-200 p-3.5 rounded-xl space-y-3">
                      <div className="flex items-center gap-2 text-blue-900 font-bold text-xs">
                        <Printer className="w-4 h-4 text-blue-600" />
                        <span>Datos Legales de la Imprenta Digital Autorizada (SENIAT)</span>
                      </div>
                      
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] text-slate-700 block font-semibold mb-1">RIF Imprenta Autorizada</label>
                          <input
                            type="text"
                            placeholder="Ej. J-40123456-7"
                            value={fiscalPrinterConfig.imprentaRif || ''}
                            onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, imprentaRif: e.target.value.toUpperCase() }))}
                            className="w-full bg-white border border-blue-200 rounded-lg p-2 text-xs font-mono uppercase"
                          />
                        </div>

                        <div>
                          <label className="text-[11px] text-slate-700 block font-semibold mb-1">N° Providencia SENIAT Imprenta</label>
                          <input
                            type="text"
                            placeholder="Ej. SNAT/2014/0032"
                            value={fiscalPrinterConfig.providenciaSeniat || ''}
                            onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, providenciaSeniat: e.target.value }))}
                            className="w-full bg-white border border-blue-200 rounded-lg p-2 text-xs font-mono"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] text-slate-700 block font-semibold mb-1">Razón Social de la Imprenta</label>
                        <input
                          type="text"
                          placeholder="Ej. IMPRENTA DIGITAL AUTORIZADA SENIAT C.A."
                          value={fiscalPrinterConfig.imprentaRazonSocial || ''}
                          onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, imprentaRazonSocial: e.target.value }))}
                          className="w-full bg-white border border-blue-200 rounded-lg p-2 text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] text-slate-700 block font-semibold mb-1">Rango Control Desde</label>
                          <input
                            type="text"
                            placeholder="00-00000001"
                            value={fiscalPrinterConfig.rangoControlDesde || ''}
                            onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, rangoControlDesde: e.target.value }))}
                            className="w-full bg-white border border-blue-200 rounded-lg p-2 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-700 block font-semibold mb-1">Rango Control Hasta</label>
                          <input
                            type="text"
                            placeholder="00-00005000"
                            value={fiscalPrinterConfig.rangoControlHasta || ''}
                            onChange={(e) => setFiscalPrinterConfig(prev => ({ ...prev, rangoControlHasta: e.target.value }))}
                            className="w-full bg-white border border-blue-200 rounded-lg p-2 text-xs font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  )}


                  {/* Switches de Opciones Fiscales */}
                  <div className="border-t border-slate-100 pt-3.5 space-y-2.5">
                    <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Parámetros Tributarios SENIAT</h3>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="bg-white border border-slate-200 p-2.5 rounded-lg flex items-center justify-between shadow-xs">
                        <span className="text-xs text-slate-700 font-bold">Reporte Z al Cerrar Caja</span>
                        <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, reporteZAutomatico: true }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              fiscalPrinterConfig.reporteZAutomatico
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            SÍ
                          </button>
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, reporteZAutomatico: false }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              !fiscalPrinterConfig.reporteZAutomatico
                                ? 'bg-rose-500 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            NO
                          </button>
                        </div>
                      </div>

                      <div className="bg-white border border-slate-200 p-2.5 rounded-lg flex items-center justify-between shadow-xs">
                        <span className="text-xs text-slate-700 font-bold">Desglose IGTF (3%)</span>
                        <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, imprimirIgtf: true }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              fiscalPrinterConfig.imprimirIgtf
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            SÍ
                          </button>
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, imprimirIgtf: false }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              !fiscalPrinterConfig.imprimirIgtf
                                ? 'bg-rose-500 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            NO
                          </button>
                        </div>
                      </div>

                      <div className="bg-white border border-slate-200 p-2.5 rounded-lg flex items-center justify-between shadow-xs">
                        <span className="text-xs text-slate-700 font-bold">Exigir RIF/Cédula en Factura</span>
                        <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, exigirRifCliente: true }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              fiscalPrinterConfig.exigirRifCliente
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            SÍ
                          </button>
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, exigirRifCliente: false }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              !fiscalPrinterConfig.exigirRifCliente
                                ? 'bg-rose-500 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            NO
                          </button>
                        </div>
                      </div>

                      <div className="bg-white border border-slate-200 p-2.5 rounded-lg flex items-center justify-between shadow-xs">
                        <span className="text-xs text-slate-700 font-bold">Duplicado de Factura Fiscal</span>
                        <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, imprimirCopiaFiscal: true }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              fiscalPrinterConfig.imprimirCopiaFiscal
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            SÍ
                          </button>
                          <button
                            type="button"
                            onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, imprimirCopiaFiscal: false }))}
                            className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all ${
                              !fiscalPrinterConfig.imprimirCopiaFiscal
                                ? 'bg-rose-500 text-white shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            NO
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Tipo de Comprobante Predeterminado en Caja POS */}
                    <div className="bg-slate-50 border border-slate-200 p-3 rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shadow-xs mt-3">
                      <div>
                        <span className="text-xs text-slate-800 font-black block">Tipo de Comprobante Predeterminado (Caja POS)</span>
                        <span className="text-[10px] text-slate-500 block">Determina la opción predeterminada al ingresar al módulo de venta F1 Caja.</span>
                      </div>
                      <div className="flex bg-white p-0.5 rounded-lg border border-slate-300 gap-1">
                        <button
                          type="button"
                          onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, tipoDocumentoDefault: 'FACTURA_FISCAL' }))}
                          className={`px-3 py-1.5 text-[11px] rounded-md font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
                            (fiscalPrinterConfig.tipoDocumentoDefault || 'FACTURA_FISCAL') === 'FACTURA_FISCAL'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Fiscal SENIAT
                        </button>
                        <button
                          type="button"
                          onClick={() => setFiscalPrinterConfig(prev => ({ ...prev, tipoDocumentoDefault: 'NOTA_ENTREGA' }))}
                          className={`px-3 py-1.5 text-[11px] rounded-md font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
                            fiscalPrinterConfig.tipoDocumentoDefault === 'NOTA_ENTREGA'
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Nota Entrega
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={handleTestFiscalStatus}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-2.5 px-2 rounded-lg text-xs transition-all border border-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
                  title="Verificar comunicación con la máquina fiscal"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
                  VERIFICAR ESTADO
                </button>

                <button
                  type="button"
                  onClick={handleEmitReporteX}
                  className="bg-sky-50 hover:bg-sky-100 text-sky-800 font-bold py-2.5 px-2 rounded-lg text-xs transition-all border border-sky-250 flex items-center justify-center gap-1.5 cursor-pointer"
                  title="Emite un Reporte X (Lectura Parcial Informativa de Mediodía)"
                >
                  <FileText className="w-3.5 h-3.5 text-sky-600" />
                  LECTURA X (MEDIODÍA)
                </button>

                <button
                  type="button"
                  onClick={handleEmitReporteZ}
                  className="bg-rose-50 hover:bg-rose-100 text-rose-800 font-bold py-2.5 px-2 rounded-lg text-xs transition-all border border-rose-250 flex items-center justify-center gap-1.5 cursor-pointer"
                  title="Emite el Reporte Z oficial (Cierre Fiscal Diario definitivo)"
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
                  REPORTE Z (CIERRE)
                </button>

                <button
                  type="submit"
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-2.5 px-2 rounded-lg text-xs transition-all shadow-sm cursor-pointer"
                >
                  GUARDAR CONFIGURACIÓN
                </button>
              </div>
            </form>

            {/* THIRD CARD: MULTI-VENDOR BIOMETRIC FINGERPRINT SCANNER (FUTRONIC FS88 & COMPATIBLE) */}
            <div className="col-span-1 lg:col-span-2 bg-white border border-slate-200 p-6 rounded-2xl shadow-sm space-y-6 text-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-150 pb-4 gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-600 shadow-sm flex-shrink-0">
                    <Fingerprint className="w-6 h-6 animate-pulse" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                      <span>Lector Biométrico de Huellas Dactilares</span>
                      <span className="bg-teal-100 text-teal-800 text-[10px] font-black px-2 py-0.5 rounded font-mono">
                        FUTRONIC FS88 / MULTI-MARCA
                      </span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Permite a los operadores y supervisores iniciar sesión y autorizar ventas colocando su huella en el sensor USB.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-600">Servicio Biométrico:</span>
                  <button
                    type="button"
                    onClick={() => setBiometricConfig(prev => ({ ...prev, habilitado: !prev.habilitado }))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                      biometricConfig.habilitado
                        ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700'
                        : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                    }`}
                  >
                    <Fingerprint className="w-4 h-4" />
                    <span>{biometricConfig.habilitado ? 'HABILITADO' : 'DESACTIVADO'}</span>
                  </button>
                </div>
              </div>

              {/* Informative alert banner about zero-lag and multi-terminal LAN */}
              <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-xs space-y-1.5">
                <div className="font-bold text-slate-700 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-teal-600" />
                  <span>Arquitectura Desacoplada y Contingencia Automática:</span>
                </div>
                <p className="text-slate-600 leading-relaxed text-[11.5px]">
                  Si el lector está conectado por USB en esta terminal, el cajero puede tocar el cristal para ingresar al instante. Si la estación de cobro (o caja secundaria en red LAN) <strong>no posee lector físico conectado</strong>, el sistema opera con normalidad permitiendo el acceso tradicional mediante <strong>Usuario y Contraseña</strong> sin demoras ni bloqueos.
                </p>
              </div>

              {/* Grid of Settings */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {/* 1. Proveedor */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Marca / Proveedor del Lector
                  </label>
                  <select
                    value={biometricConfig.proveedor}
                    onChange={(e) => setBiometricConfig(prev => ({ ...prev, proveedor: e.target.value as any }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 font-bold focus:bg-white focus:border-teal-600 focus:outline-none"
                  >
                    <option value="FUTRONIC">Futronic FS88 / FS80 USB (Recomendado)</option>
                    <option value="DIGITAL_PERSONA">DigitalPersona U.are.U (4500 / 5160 / 5300)</option>
                    <option value="SECUGEN">SecuGen Hamster (Pro 20 / Plus / IV)</option>
                    <option value="ZKTECO">ZKTeco USB (Live20R / SLK20R)</option>
                    <option value="UNIVERSAL_REST">Universal REST / WebSocket Bridge</option>
                  </select>
                </div>

                {/* 2. Modo de Autenticación */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Modo de Autenticación en Caja
                  </label>
                  <select
                    value={biometricConfig.modoAutenticacion}
                    onChange={(e) => setBiometricConfig(prev => ({ ...prev, modoAutenticacion: e.target.value as any }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 font-bold focus:bg-white focus:border-teal-600 focus:outline-none"
                  >
                    <option value="1_A_N">Identificación 1:N (Automática: solo poner huella)</option>
                    <option value="1_A_1">Verificación 1:1 (Ingresar usuario y confirmar con huella)</option>
                  </select>
                </div>

                {/* 3. Umbral de Seguridad */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Umbral de Minucias / Tolerancia
                  </label>
                  <select
                    value={biometricConfig.umbralSeguridad}
                    onChange={(e) => setBiometricConfig(prev => ({ ...prev, umbralSeguridad: e.target.value as any }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 font-bold focus:bg-white focus:border-teal-600 focus:outline-none"
                  >
                    <option value="NORMAL">Normal (Recomendado para cajas de cobro rápido)</option>
                    <option value="ALTO">Alto (Mayor rigurosidad)</option>
                    <option value="ESTRICTO">Estricto (Máxima precisión biométrica)</option>
                  </select>
                </div>

                {/* 4. Puerto de Servicio Local */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Puerto del Servicio / Driver Local
                  </label>
                  <input
                    type="number"
                    value={biometricConfig.puertoServicio}
                    onChange={(e) => setBiometricConfig(prev => ({ ...prev, puertoServicio: parseInt(e.target.value) || 8088 }))}
                    placeholder="8088"
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 font-mono font-bold focus:bg-white focus:border-teal-600 focus:outline-none"
                  />
                </div>

                {/* 5. URL Servicio Local */}
                <div className="md:col-span-2">
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    URL Puente del Servicio Local (Bridge SDK)
                  </label>
                  <input
                    type="text"
                    value={biometricConfig.urlServicio}
                    onChange={(e) => setBiometricConfig(prev => ({ ...prev, urlServicio: e.target.value }))}
                    placeholder="http://127.0.0.1:8088"
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 font-mono font-bold focus:bg-white focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Switches de Políticas Biométricas */}
              <div className="border-t border-slate-150 pt-4 space-y-3">
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Políticas de Autenticación</h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Fallback Clave */}
                  <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl flex items-center justify-between">
                    <div>
                      <span className="text-xs text-slate-800 font-bold block">Fallback a Clave</span>
                      <span className="text-[10px] text-slate-500 block">Permitir clave tradicional</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBiometricConfig(prev => ({ ...prev, permitirFallbackClave: !prev.permitirFallbackClave }))}
                      className={`px-3 py-1 text-xs font-black rounded-lg transition-all ${
                        biometricConfig.permitirFallbackClave
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-500 text-white'
                      }`}
                    >
                      {biometricConfig.permitirFallbackClave ? 'SÍ' : 'NO'}
                    </button>
                  </div>

                  {/* MasterPass */}
                  <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl flex items-center justify-between">
                    <div>
                      <span className="text-xs text-slate-800 font-bold block">Huella MasterPass</span>
                      <span className="text-[10px] text-slate-500 block">Autorizar con huella supervisor</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBiometricConfig(prev => ({ ...prev, autorizarMasterPass: !prev.autorizarMasterPass }))}
                      className={`px-3 py-1 text-xs font-black rounded-lg transition-all ${
                        biometricConfig.autorizarMasterPass
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-500 text-white'
                      }`}
                    >
                      {biometricConfig.autorizarMasterPass ? 'SÍ' : 'NO'}
                    </button>
                  </div>

                  {/* Auto-escanear en Login */}
                  <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl flex items-center justify-between">
                    <div>
                      <span className="text-xs text-slate-800 font-bold block">Auto-Escanear Login</span>
                      <span className="text-[10px] text-slate-500 block">Sensor listo al iniciar</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBiometricConfig(prev => ({ ...prev, autoEscanearEnLogin: !prev.autoEscanearEnLogin }))}
                      className={`px-3 py-1 text-xs font-black rounded-lg transition-all ${
                        biometricConfig.autoEscanearEnLogin
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-500 text-white'
                      }`}
                    >
                      {biometricConfig.autoEscanearEnLogin ? 'SÍ' : 'NO'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Status and Diagnostics Box */}
              {(bioTestResult || bioScanFeedback) && (
                <div className={`p-4 rounded-xl border text-xs font-sans space-y-1 ${
                  bioTestResult?.online || bioScanFeedback.includes('✅')
                    ? 'bg-teal-50 border-teal-200 text-teal-850'
                    : 'bg-amber-50 border-amber-250 text-amber-900'
                }`}>
                  {bioTestResult && (
                    <div className="font-bold flex items-center gap-1.5">
                      <span className={`w-2.5 h-2.5 rounded-full ${bioTestResult.online ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
                      <span>Diagnóstico de Conexión: {bioTestResult.message}</span>
                    </div>
                  )}
                  {bioScanFeedback && (
                    <div className="font-mono text-[11px] mt-1">
                      {bioScanFeedback}
                    </div>
                  )}
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-2 flex flex-col sm:flex-row items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleTestBiometricConnection}
                  disabled={bioTesting}
                  className="w-full sm:w-auto bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-2.5 px-4 rounded-xl text-xs transition-all border border-slate-300 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  title="Verifica si el servicio local del lector está respondiendo en el puerto configurado"
                >
                  <RefreshCw className={`w-4 h-4 text-slate-600 ${bioTesting ? 'animate-spin' : ''}`} />
                  <span>{bioTesting ? 'Verificando...' : 'PROBAR COMUNICACIÓN'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleTestBiometricScan}
                  disabled={bioScanning}
                  className="w-full sm:w-auto bg-teal-50 hover:bg-teal-100 text-teal-800 font-bold py-2.5 px-4 rounded-xl text-xs transition-all border border-teal-250 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  title="Activa el sensor del lector para realizar una lectura de prueba"
                >
                  <Fingerprint className={`w-4 h-4 text-teal-600 ${bioScanning ? 'animate-pulse' : ''}`} />
                  <span>{bioScanning ? 'Leyendo sensor...' : 'PROBAR CAPTURA EN VIVO'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveBiometricConfig}
                  className="w-full sm:w-auto bg-teal-700 hover:bg-teal-800 text-white font-bold py-2.5 px-5 rounded-xl text-xs transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>GUARDAR CONFIGURACIÓN BIOMETRÍA</span>
                </button>
              </div>
            </div>

          </div>
        )}

        {/* TAB 4: DATABASE ADMIN */}
        {activeTab === 'db' && isAdmin && (
          <div className="space-y-6 w-full px-2 lg:px-4 mx-auto animate-fade-in">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              
              {/* LEFT COLUMN: DANGER ZONE */}
              <div className="lg:col-span-6 space-y-6">
          
            
            {/* WIPE SYSTEM */}
            <div className="bg-white border border-red-200 rounded-xl p-6 shadow-sm space-y-4">
              <h3 className="text-xs font-bold text-red-800 uppercase flex items-center gap-1.5 font-sans">
                <ShieldAlert className="w-4 h-4 text-red-600" />
                Limpieza y Puesta a Cero de Base de Datos (Danger Zone)
              </h3>
              <p className="text-slate-500 font-sans text-xs">
                Estas opciones permiten borrar de forma definitiva la información registrada en el sistema. Es ideal para limpiar datos de prueba antes de la salida a producción.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-lg p-4 space-y-3 flex flex-col justify-between">
                  <div>
                    <span className="font-bold text-slate-700 block">Vaciar Inventario / Catálogo</span>
                    <p className="text-[10px] text-slate-500 font-sans">Elimina todos los productos registrados, así como sus movimientos e historial de cambios de precio.</p>
                  </div>
                  <button
                    onClick={() => handleWipeDb('inventory')}
                    className="w-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 py-2 rounded font-bold font-sans text-xs transition-all"
                  >
                    Borrar Catálogo de Productos
                  </button>
                </div>

                <div className="border border-slate-200 rounded-lg p-4 space-y-3 flex flex-col justify-between">
                  <div>
                    <span className="font-bold text-slate-700 block">Vaciar Existencias (Poner a Cero Stock)</span>
                    <p className="text-[10px] text-slate-500 font-sans">Establece el stock/existencia de todos los productos en cero (0), conservando sus nombres, códigos y precios.</p>
                  </div>
                  <button
                    onClick={() => handleWipeDb('stock')}
                    className="w-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 py-2 rounded font-bold font-sans text-xs transition-all"
                  >
                    Poner Existencias a Cero
                  </button>
                </div>

                <div className="border border-slate-200 rounded-lg p-4 space-y-3 flex flex-col justify-between">
                  <div>
                    <span className="font-bold text-slate-700 block">Vaciar Registro de Ventas y Facturas</span>
                    <p className="text-[10px] text-slate-500 font-sans">Elimina todas las transacciones históricas, reinicia folios de factura, limpia cierres de caja y kardex (mantiene intactas las tasas de cambio BCV).</p>
                  </div>
                  <button
                    onClick={() => handleWipeDb('sales')}
                    className="w-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 py-2 rounded font-bold font-sans text-xs transition-all"
                  >
                    Borrar Historial de Ventas
                  </button>
                </div>

                <div className="border border-slate-200 rounded-lg p-4 space-y-3 flex flex-col justify-between">
                  <div>
                    <span className="font-bold text-slate-700 block">Vaciar Directorio o Saldos de Clientes</span>
                    <p className="text-[10px] text-slate-500 font-sans mt-0.5">
                      {onlyClientBalances 
                        ? 'Reinicia a cero el saldo pendiente de todos los clientes y vacía el historial de abonos en la BD, manteniendo los clientes.'
                        : 'Elimina todos los clientes registrados, a excepción del cliente genérico (Consumidor Final).'}
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-sans text-slate-700 font-bold bg-slate-50 p-2 rounded border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyClientBalances}
                      onChange={(e) => setOnlyClientBalances(e.target.checked)}
                      className="w-4 h-4 text-sky-600 rounded focus:ring-sky-500 cursor-pointer"
                    />
                    <span>Eliminar solo saldos pendientes y abonos (Mantener clientes)</span>
                  </label>
                  <button
                    onClick={() => handleWipeDb(onlyClientBalances ? 'client_balances' : 'clients')}
                    className="w-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 py-2 rounded font-bold font-sans text-xs transition-all"
                  >
                    {onlyClientBalances ? 'Reiniciar Saldos y Abonos de Clientes' : 'Borrar Directorio de Clientes'}
                  </button>
                </div>

                <div className="border border-slate-200 rounded-lg p-4 space-y-3 flex flex-col justify-between">
                  <div>
                    <span className="font-bold text-slate-700 block">Vaciar Módulo de Accionistas e Inversiones</span>
                    <p className="text-[10px] text-slate-500 font-sans">Elimina todos los accionistas registrados y sus aportes de capital, dejando el módulo de inversiones en cero (0).</p>
                  </div>
                  <button
                    onClick={() => handleWipeDb('accionistas')}
                    className="w-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 py-2 rounded font-bold font-sans text-xs transition-all"
                  >
                    Borrar Módulo de Accionistas
                  </button>
                </div>

                <div className="border border-red-200 bg-red-50/20 rounded-lg p-4 space-y-3 flex flex-col justify-between">
                  <div>
                    <span className="font-bold text-red-700 block">⚠️ Limpieza General (Dejar en Blanco)</span>
                    <p className="text-[10px] text-slate-500 font-sans">Elimina toda la información general: productos, clientes, ventas, abonos, accionistas y cierres, listos para empezar una nueva instalación.</p>
                  </div>
                  <button
                    onClick={() => handleWipeDb('all')}
                    className="w-full bg-red-600 hover:bg-red-700 text-white py-2 rounded font-bold font-sans text-xs transition-all shadow-sm"
                  >
                    Limpiar Sistema Completo
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 flex flex-col md:flex-row items-center gap-3">
                <span className="text-[10px] text-slate-655 font-bold uppercase font-sans">Escriba "CONFIRMAR" para autorizar:</span>
                <input
                  type="text"
                  placeholder="Escriba aquí..."
                  value={dbConfirmWord}
                  onChange={(e) => setDbConfirmWord(e.target.value)}
                  className="bg-slate-50 border border-slate-300 rounded px-3 py-2 text-xs font-bold text-center text-slate-800 focus:bg-white focus:outline-none placeholder-slate-350 focus:border-red-400 w-full md:w-44 font-mono"
                />
              </div>
            </div>
          </div>

              {/* RIGHT COLUMN: BACKUPS & AUTOMATIC BACKUP */}
              <div className="lg:col-span-6 space-y-6">
                {/* BACKUPS & EXPORT/IMPORT */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              
              <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <h3 className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5 font-sans">
                  <Download className="w-4 h-4 text-sky-600" />
                  Copias de Seguridad (Backups)
                </h3>
                <p className="text-slate-500 font-sans text-xs">
                  Descargue un respaldo consolidado con toda la información y base de datos local para resguardar su negocio.
                </p>
                <button
                  disabled={isDownloadingBackup}
                  onClick={handleDownloadBackup}
                  className="w-full bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white py-3 rounded-lg font-bold font-sans text-xs transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className={`w-4 h-4 ${isDownloadingBackup ? 'animate-bounce' : ''}`} />
                  {isDownloadingBackup ? 'Generando Respaldo...' : 'Generar y Descargar Respaldo (.json)'}
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                <h3 className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5 font-sans">
                  <Upload className="w-4 h-4 text-emerald-600" />
                  Restaurar e Importar Datos
                </h3>
                <p className="text-slate-500 font-sans text-xs">
                  Cargue un archivo de respaldo generado anteriormente por WinterPos para restaurar todo el sistema.
                </p>
                <label className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-3 rounded-lg font-bold font-sans text-xs transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer text-center text-left">
                  <Upload className="w-4 h-4" />
                  Seleccionar y Cargar Archivo
                  <input
                    type="file"
                    accept=".json"
                    onChange={handleImportBackup}
                    className="hidden"
                  />
                </label>
              </div>

            </div>

            {/* AUTOMATIC BACKUP SCHEDULER */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5">
              <h3 className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5 font-sans">
                <HardDrive className="w-4 h-4 text-amber-600" />
                Programación de Respaldo Automático
              </h3>
              <p className="text-slate-500 font-sans text-xs">
                Defina la frecuencia con la que el servidor local de la sucursal guardará de forma automática copias de seguridad de la base de datos en su carpeta de backups del disco duro.
              </p>

              {/* Row 1: Frecuencia + Hora */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Frecuencia */}
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide">Frecuencia</label>
                  <select
                    value={dbBackupSchedule}
                    onChange={(e) => setDbBackupSchedule(e.target.value)}
                    className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-amber-500 focus:outline-none font-sans w-full"
                  >
                    <option value="Diario">🔁 Cada 24 horas (Recomendado)</option>
                    <option value="2VecesAlDia">🔄 2 veces al día (Personalizar 2 horarios)</option>
                    <option value="Semanal">📅 Semanalmente (Cada Domingo)</option>
                    <option value="Mensual">🗓️ Mensualmente (Fin de Mes)</option>
                    <option value="Especifico">📌 Fecha específica (único respaldo)</option>
                    <option value="Desactivado">⛔ Desactivar respaldos automáticos</option>
                  </select>
                </div>

                {/* Hora del respaldo */}
                {dbBackupSchedule !== 'Desactivado' && (
                  dbBackupSchedule === '2VecesAlDia' ? (
                    <div className="grid grid-cols-2 gap-3">
                      {/* Horario 1 */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide flex items-center gap-1">
                          <span>☀️</span> 1er Respaldo
                        </label>
                        <div className="relative">
                          <input
                            type="time"
                            value={backupHour}
                            onChange={(e) => setBackupHour(e.target.value)}
                            className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-amber-500 focus:outline-none font-mono w-full"
                          />
                          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-[10px] font-sans pointer-events-none">24h</span>
                        </div>
                        <p className="text-[9px] text-slate-400 font-sans">1ra ejecución diaria</p>
                      </div>
                      {/* Horario 2 */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide flex items-center gap-1">
                          <span>🌙</span> 2do Respaldo
                        </label>
                        <div className="relative">
                          <input
                            type="time"
                            value={backupHour2}
                            onChange={(e) => setBackupHour2(e.target.value)}
                            className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-amber-500 focus:outline-none font-mono w-full"
                          />
                          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-[10px] font-sans pointer-events-none">24h</span>
                        </div>
                        <p className="text-[9px] text-slate-400 font-sans">2da ejecución diaria</p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide">Hora del Respaldo</label>
                      <div className="relative">
                        <input
                          type="time"
                          value={backupHour}
                          onChange={(e) => setBackupHour(e.target.value)}
                          className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-amber-500 focus:outline-none font-mono w-full"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[10px] font-sans pointer-events-none">24h</span>
                      </div>
                      <p className="text-[10px] text-slate-400 font-sans">El servidor ejecutará el respaldo a esta hora local.</p>
                    </div>
                  )
                )}
              </div>

              {/* Ruta / Carpeta de guardado */}
              <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-100">
                <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide flex items-center gap-1">
                  <span>📁</span> Carpeta / Ruta de Guardado de la Copia de Seguridad
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    value={backupDir}
                    onChange={(e) => setBackupDir(e.target.value)}
                    placeholder="Ej: C:\Backups_WinterPos o ./data/backups"
                    className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 pl-3 pr-24 text-xs font-mono text-slate-800 focus:bg-white focus:border-amber-500 focus:outline-none w-full"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      fetch(getApiUrl('/db/backup/schedule'))
                        .then(r => r.json())
                        .then(d => { if (d.defaultBackupDir) setBackupDir(d.defaultBackupDir); });
                    }}
                    className="absolute right-2 text-[10px] font-sans font-bold text-amber-700 hover:text-amber-800 bg-amber-100 hover:bg-amber-200 px-2 py-1 rounded transition-colors"
                  >
                    Por Defecto
                  </button>
                </div>
                <p className="text-[10px] text-slate-400 font-sans">
                  Las copias de seguridad automáticas se guardarán en esta carpeta del servidor local.
                </p>
              </div>

              {/* Fecha específica (calendario) — solo cuando se elige "Especifico" */}
              {dbBackupSchedule === 'Especifico' && (
                <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="text-amber-600 text-sm">📌</span>
                    <span className="text-[11px] font-bold font-sans text-amber-800 uppercase tracking-wide">Seleccione la Fecha del Respaldo Único</span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-4 items-start">
                    <div className="flex flex-col gap-1.5 flex-1">
                      <label className="text-[10px] font-bold font-sans uppercase text-amber-700 tracking-wide">Fecha</label>
                      <input
                        type="date"
                        value={backupSpecificDate}
                        min={getLocalDateStr()}
                        onChange={(e) => setBackupSpecificDate(e.target.value)}
                        className="bg-white border border-amber-300 rounded-lg p-2.5 text-xs text-slate-800 focus:outline-none focus:border-amber-500 font-sans w-full shadow-sm"
                      />
                    </div>
                    {backupSpecificDate && (
                      <div className="flex flex-col gap-1 justify-end pt-5">
                        <div className="bg-amber-100 border border-amber-300 rounded-lg px-4 py-2.5 text-center">
                          <p className="text-[10px] font-sans text-amber-700 uppercase font-bold">Respaldo programado para:</p>
                          <p className="text-sm font-black font-sans text-amber-900 mt-0.5">
                            {new Date(backupSpecificDate + 'T12:00:00').toLocaleDateString('es-VE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                          </p>
                          <p className="text-xs font-bold font-mono text-amber-800 mt-0.5">a las {backupHour} hrs</p>
                        </div>
                      </div>
                    )}
                  </div>
                  <p className="text-[10px] text-amber-700 font-sans">
                    ⚠️ Un respaldo de "Fecha Específica" se ejecuta una sola vez en la fecha y hora indicadas, luego queda desactivado automáticamente.
                  </p>
                </div>
              )}
              {/* Resumen de configuración actual */}
              {dbBackupSchedule !== 'Desactivado' && dbBackupSchedule !== 'Especifico' && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 flex items-center gap-2">
                  <span className="text-slate-400 text-xs">🕐</span>
                  <span className="text-[11px] font-sans text-slate-600">
                    Configuración activa:
                    {dbBackupSchedule === '2VecesAlDia' ? (
                      <>
                        <span className="font-bold text-slate-800 ml-1">2 veces al día</span>
                        <span className="text-slate-500 ml-1">a las</span>
                        <span className="font-black font-mono text-amber-600 ml-1">{backupHour} hrs</span>
                        <span className="text-slate-500 ml-1">y a las</span>
                        <span className="font-black font-mono text-amber-600 ml-1">{backupHour2} hrs</span>
                      </>
                    ) : (
                      <>
                        <span className="font-bold text-slate-800 ml-1">
                          {dbBackupSchedule === 'Diario' ? 'Cada día' : dbBackupSchedule === 'Semanal' ? 'Cada domingo' : 'Fin de cada mes'}
                        </span>
                        <span className="text-slate-500 ml-1">a las</span>
                        <span className="font-black font-mono text-amber-600 ml-1">{backupHour} hrs</span>
                      </>
                    )}
                  </span>
                </div>
              )}

              {/* Action button */}
              <div className="flex justify-end">
                <button
                  onClick={handleSaveBackupSchedule}
                  className="bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-bold font-sans text-xs px-6 py-2.5 rounded-lg transition-all shadow-sm flex items-center gap-2"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  Guardar Programación Local
                </button>
              </div>
            </div>

            {/* GOOGLE DRIVE CLOUD BACKUP INTEGRATION */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center border border-blue-200">
                    <Cloud className="w-4 h-4 text-blue-600" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-800 uppercase font-sans">
                      Respaldo Automático en la Nube (Google Drive)
                    </h3>
                    <p className="text-[11px] text-slate-500 font-sans">
                      Sincronice copias de seguridad en su cuenta de Google Drive para máxima seguridad ante robos o fallas de disco.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-700 font-sans">Sincronización Cloud</span>
                  <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                    <button
                      type="button"
                      onClick={() => setGdriveConfig(prev => ({ ...prev, enabled: true }))}
                      className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all cursor-pointer ${
                        gdriveConfig.enabled ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      ACTIVO
                    </button>
                    <button
                      type="button"
                      onClick={() => setGdriveConfig(prev => ({ ...prev, enabled: false }))}
                      className={`px-3 py-1 text-[11px] rounded-md font-extrabold transition-all cursor-pointer ${
                        !gdriveConfig.enabled ? 'bg-slate-400 text-white shadow-xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      INACTIVO
                    </button>
                  </div>
                </div>
              </div>

              {gdriveConfig.enabled && (
                <div className="space-y-4 pt-1 font-sans text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Método de Integración</label>
                      <select
                        value={gdriveConfig.method}
                        onChange={(e) => setGdriveConfig(prev => ({ ...prev, method: e.target.value }))}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-medium text-slate-800 focus:bg-white focus:border-blue-500 focus:outline-none"
                      >
                        <option value="WEBHOOK">Google Apps Script Webhook (Recomendado - Fácil)</option>
                        <option value="ACCESS_TOKEN">Google Drive OAuth2 / API Token</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Nombre de Carpeta en Google Drive</label>
                      <input
                        type="text"
                        placeholder="Ej. WinterPOS_Backups"
                        value={gdriveConfig.folderName}
                        onChange={(e) => setGdriveConfig(prev => ({ ...prev, folderName: e.target.value }))}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800 focus:bg-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {gdriveConfig.method === 'WEBHOOK' ? (
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        URL de Webhook (Google Apps Script Web App)
                      </label>
                      <input
                        type="text"
                        placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                        value={gdriveConfig.webhookUrl}
                        onChange={(e) => setGdriveConfig(prev => ({ ...prev, webhookUrl: e.target.value }))}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800 focus:bg-white focus:border-blue-500 focus:outline-none"
                      />
                      <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
                        💡 Pegue aquí la URL de la aplicación web desplegada en su cuenta de Google Apps Script. El servidor enviará el JSON automáticamente.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">Google OAuth Bearer Token</label>
                        <input
                          type="password"
                          placeholder="ya29.a0AfH6S..."
                          value={gdriveConfig.accessToken}
                          onChange={(e) => setGdriveConfig(prev => ({ ...prev, accessToken: e.target.value }))}
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800 focus:bg-white focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">ID de Carpeta de Google Drive (Opcional)</label>
                        <input
                          type="text"
                          placeholder="1A2B3C4D5E6F..."
                          value={gdriveConfig.folderId}
                          onChange={(e) => setGdriveConfig(prev => ({ ...prev, folderId: e.target.value }))}
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800 focus:bg-white focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Status Banner */}
                  <div className="bg-slate-50 border border-slate-200 p-3 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs font-sans">
                    <div>
                      <span className="text-slate-500 font-bold block">Última Sincronización en la Nube:</span>
                      <span className="text-slate-800 font-mono font-bold">
                        {gdriveConfig.lastSync ? new Date(gdriveConfig.lastSync).toLocaleString('es-VE') : 'Nunca sincronizado'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 font-bold block">Estado:</span>
                      <span className={`font-extrabold px-2 py-0.5 rounded text-[10.5px] font-mono ${
                        gdriveConfig.lastStatus?.startsWith('SUCCESS')
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : gdriveConfig.lastStatus?.startsWith('ERROR')
                            ? 'bg-rose-100 text-rose-800 border border-rose-300'
                            : 'bg-slate-200 text-slate-700'
                      }`}>
                        {gdriveConfig.lastStatus || 'PENDING'}
                      </span>
                    </div>
                  </div>

                  {/* Buttons */}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={gdriveTesting}
                      onClick={handleTestGDrive}
                      className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-2 px-3 rounded-lg text-xs transition-all border border-slate-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${gdriveTesting ? 'animate-spin' : ''}`} />
                      {gdriveTesting ? 'Probando...' : 'Probar Subida a Drive'}
                    </button>

                    <button
                      type="button"
                      disabled={gdriveSyncing}
                      onClick={handleSyncGDriveNow}
                      className="bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold py-2 px-3 rounded-lg text-xs transition-all border border-blue-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Cloud className="w-3.5 h-3.5 text-blue-600" />
                      {gdriveSyncing ? 'Subiendo...' : 'Sincronizar Respaldo Ahora'}
                    </button>

                    <button
                      type="button"
                      onClick={handleSaveGDriveConfig}
                      className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-lg text-xs transition-all shadow-sm cursor-pointer"
                    >
                      Guardar Configuración Drive
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    )}
        {/* TAB 5: WHATSAPP INTEGRATION */}
        {activeTab === 'whatsapp' && (
          <div className="space-y-6 w-full px-2 lg:px-4 mx-auto animate-fade-in">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              
              {/* LEFT COLUMN: STATUS & TROUBLESHOOTING */}
              <div className="lg:col-span-6 space-y-6">
                
                {/* Side-by-side Grid: Status & QR/Connection Card */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
                  {/* WhatsApp Connection status & Self-Management */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4 flex flex-col justify-between h-full">
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <h3 className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5 font-sans">
                          <Globe className="w-4 h-4 text-indigo-650" />
                          Estado del Servicio
                        </h3>
                        <button
                          type="button"
                          onClick={() => fetchWaStatus()}
                          className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 p-1 rounded hover:bg-indigo-50 transition-all"
                          title="Actualizar estado ahora"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Actualizar</span>
                        </button>
                      </div>
                      
                      <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className={`w-3 h-3 rounded-full animate-pulse ${
                              waStatus.status === 'CONNECTED' ? 'bg-emerald-500' :
                              waStatus.status === 'QR_READY' ? 'bg-amber-500' :
                              waStatus.isAutoRetrying ? 'bg-amber-500' :
                              waStatus.status === 'AUTHENTICATING' ? 'bg-sky-500' : 'bg-rose-500'
                            }`} />
                            <span className="text-xs font-black uppercase font-sans text-slate-800">
                              {waStatus.status === 'CONNECTED' ? '🟢 Conectado' :
                               waStatus.status === 'QR_READY' ? '🟡 Esperando Escaneo' :
                               waStatus.isAutoRetrying ? '🔄 Reconectando por Red...' :
                               waStatus.status === 'AUTHENTICATING' ? '🔵 Conectando / Iniciando...' : '🔴 Desconectado'}
                            </span>
                          </div>

                          <span className={`text-[9px] font-bold px-2 py-0.5 rounded uppercase flex items-center gap-1 ${
                            waStatus.isMock
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : waStatus.isAutoRetrying
                              ? 'bg-sky-100 text-sky-800 border border-sky-300 animate-pulse'
                              : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          }`}>
                            {waStatus.isMock
                              ? 'Simulación'
                              : waStatus.isAutoRetrying
                              ? 'Auto-Reconexión'
                              : 'Motor Real Chrome'}
                          </span>
                        </div>
                        
                        <p className="text-[10.5px] text-slate-600 leading-normal font-sans">
                          {waStatus.status === 'CONNECTED' ? 'El servidor central tiene una sesión activa vinculada. Los reportes y cierres se enviarán de forma automática.' :
                           waStatus.status === 'QR_READY' ? 'Requiere vincular una cuenta. Escanee el código QR de la derecha con la cámara de su WhatsApp.' :
                           waStatus.isAutoRetrying ? `Conexión a Internet intermitente o lenta. El sistema detectó la falla y se auto-recupera automáticamente (intento #${waStatus.autoRetryAttempt || 1}). No requiere acción manual.` :
                           waStatus.status === 'AUTHENTICATING' ? 'Iniciando navegador y sincronizando con WhatsApp. Por favor espere unos segundos...' : 
                           'La integración está inactiva o requiere habilitarse en el panel.'}
                        </p>

                        {/* DETECTED CHROME PATH */}
                        {waStatus.detectedChromePath && (
                          <div className="pt-2 border-t border-slate-200/70 text-[9.5px] font-sans text-slate-500 flex items-center gap-1 overflow-hidden text-ellipsis whitespace-nowrap">
                            <span className="font-bold text-slate-700">Ruta Navegador:</span>
                            <span className="font-mono text-slate-600 truncate" title={waStatus.detectedChromePath}>
                              {waStatus.detectedChromePath}
                            </span>
                          </div>
                        )}

                        {/* LAST ERROR BANNER */}
                        {waStatus.lastError && (
                          <div className={`p-2.5 rounded-lg text-[10px] space-y-1 font-sans ${
                            waStatus.isAutoRetrying || waStatus.lastError.includes('Intermitencia') || waStatus.lastError.includes('Internet') || waStatus.lastError.includes('ERR_')
                              ? 'bg-amber-50 border border-amber-200 text-amber-800'
                              : 'bg-rose-50 border border-rose-200 text-rose-800'
                          }`}>
                            <div className={`font-bold flex items-center gap-1 ${
                              waStatus.isAutoRetrying || waStatus.lastError.includes('Intermitencia') || waStatus.lastError.includes('Internet') || waStatus.lastError.includes('ERR_')
                                ? 'text-amber-900'
                                : 'text-rose-900'
                            }`}>
                              {waStatus.isAutoRetrying ? (
                                <RefreshCw className="w-3.5 h-3.5 text-amber-600 animate-spin" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                              )}
                              <span>
                                {waStatus.isAutoRetrying ? 'Auto-recuperación activa por intermitencia de red:' : 'Última advertencia registrada:'}
                              </span>
                            </div>
                            <p className="font-mono text-[9px] bg-white/80 p-1.5 rounded border border-amber-200 break-all">
                              {waStatus.lastError}
                            </p>
                            {waStatus.isAutoRetrying && (
                              <p className="text-[10px] text-amber-900 font-sans font-medium">
                                💡 El sistema auto-detecta la señal y reanudará el servicio de WhatsApp automáticamente tan pronto se estabilice el Internet.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* BOTONES DE ACCION DIRECTA */}
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      {waStatus.status === 'CONNECTED' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={handleSendTestMessage}
                            className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 py-2 px-3 rounded-lg text-xs font-bold font-sans transition-all active:scale-95 flex items-center justify-center gap-1.5"
                          >
                            <span>🧪 Mensaje Prueba</span>
                          </button>
                          <button
                            type="button"
                            disabled={isLoggingOutWa}
                            onClick={handleLogoutWa}
                            className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 py-2 px-3 rounded-lg text-xs font-bold font-sans transition-all active:scale-95 flex items-center justify-center gap-1.5"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>{isLoggingOutWa ? 'Cerrando...' : 'Cerrar Sesión'}</span>
                          </button>
                        </div>
                      )}

                      {/* BOTÓN INSTALAR CHROME: SÓLO si realmente NO está instalado en el equipo */}
                      {waStatus.isMock && !waStatus.detectedChromePath && (
                        <button
                          type="button"
                          disabled={isInstallingChrome}
                          onClick={async () => {
                            try {
                              setIsInstallingChrome(true);
                              showToast('Iniciando instalación de Chrome/Puppeteer en el servidor. Esto puede tomar unos minutos...');
                              const res = await fetch(getApiUrl('/whatsapp/install-chromium'), { method: 'POST' });
                              if (res.ok) {
                                showAlert('Chrome/Puppeteer se instaló correctamente en el servidor. El servicio de WhatsApp se reiniciará.', 'Instalación Exitosa', 'success');
                                fetchWaStatus();
                              } else {
                                const errData = await res.json().catch(() => ({}));
                                showAlert(`Error al instalar: ${errData.error || 'Desconocido'}`, 'Fallo de Instalación', 'error');
                              }
                            } catch (err: any) {
                              showAlert(`Error de red: ${err.message}`, 'Error', 'error');
                            } finally {
                              setIsInstallingChrome(false);
                            }
                          }}
                          className={`w-full text-xs font-bold py-2 px-3 rounded-lg font-sans transition-all text-white flex items-center justify-center gap-1.5 shadow-sm ${
                            isInstallingChrome ? 'bg-amber-400 cursor-not-allowed' : 'bg-amber-600 hover:bg-amber-700 active:scale-95'
                          }`}
                        >
                          <Settings className="w-3.5 h-3.5" />
                          <span>{isInstallingChrome ? '⏳ Instalando Chrome...' : '🔧 Instalar / Reparar Chrome'}</span>
                        </button>
                      )}

                      {/* BOTÓN FORZAR RECONEXIÓN: Si Chrome está presente pero hay intermitencia de red o timeout */}
                      {waStatus.detectedChromePath && (waStatus.isAutoRetrying || (waStatus.status === 'AUTHENTICATING' && waStatus.lastError)) && (
                        <button
                          type="button"
                          disabled={isUnlockingSession}
                          onClick={handleUnlockSession}
                          className="w-full text-xs font-bold py-2 px-3 rounded-lg font-sans transition-all bg-sky-600 hover:bg-sky-700 active:scale-95 text-white flex items-center justify-center gap-1.5 shadow-sm"
                          title="Fuerza una comprobación y reconexión inmediata sin esperar el temporizador automático"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isUnlockingSession ? 'animate-spin' : ''}`} />
                          <span>{isUnlockingSession ? 'Reintentando...' : '⚡ Forzar Reconexión Ahora'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* QR Code display or Connected state info */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4 flex flex-col items-center justify-center text-center h-full min-h-[300px]">
                    {waStatus.status === 'QR_READY' && waStatus.qr ? (
                      <div className="space-y-4 flex flex-col items-center">
                        <div className="flex items-center justify-between w-full border-b border-slate-100 pb-1">
                          <span className="text-[11px] font-bold font-sans text-slate-700 uppercase tracking-wide">Código QR de Vinculación</span>
                          <button
                            type="button"
                            onClick={handleResetSession}
                            disabled={isResettingSession}
                            className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1"
                            title="Generar otro código QR"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Regenerar</span>
                          </button>
                        </div>
                        <div className="p-3 bg-white border-2 border-slate-200 rounded-xl shadow-md">
                          <img src={waStatus.qr} alt="Código QR de WhatsApp" className="w-48 h-48 rounded" />
                        </div>
                        <div className="max-w-xs space-y-1 text-slate-600">
                          <p className="text-[11px] font-sans font-bold text-indigo-900 uppercase">¿Cómo escanear?</p>
                          <p className="text-[10px] text-slate-500 font-sans leading-relaxed">
                            Abra WhatsApp en su teléfono &gt; <strong>Dispositivos vinculados</strong> &gt; <strong>Vincular un dispositivo</strong> &gt; Escanee el código QR.
                          </p>
                        </div>
                      </div>
                    ) : waStatus.status === 'CONNECTED' ? (
                      <div className="space-y-3 p-4">
                        <div className="w-16 h-16 bg-emerald-50 border-2 border-emerald-300 rounded-full flex items-center justify-center mx-auto text-emerald-600 text-2xl shadow-sm">
                          ✓
                        </div>
                        <h4 className="text-sm font-black text-slate-800 uppercase font-sans tracking-wide">¡Sesión Activa y Vinculada!</h4>
                        <p className="text-xs text-slate-500 max-w-xs mx-auto font-sans leading-relaxed">
                          El bot de WhatsApp está conectado y listo para despachar reportes y comprobantes automáticamente.
                        </p>
                      </div>
                    ) : waStatus.status === 'AUTHENTICATING' ? (
                      <div className="space-y-3 p-4">
                        <div className="animate-spin rounded-full h-10 w-10 border-4 border-indigo-200 border-t-indigo-600 mx-auto" />
                        <h4 className="text-xs font-bold text-slate-700 font-sans">Iniciando motor de WhatsApp...</h4>
                        <p className="text-[10.5px] text-slate-500 font-sans max-w-xs">
                          Cargando entorno seguro de Chrome y sincronizando con WhatsApp. Si tarda mucho, use el botón de <strong>Desbloquear Sesión</strong>.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5 text-slate-400 p-4">
                        <span className="text-4xl block">🔌</span>
                        <p className="text-xs font-sans font-bold text-slate-600">Servicio deshabilitado o inactivo</p>
                        <p className="text-[10.5px] max-w-xs font-sans text-slate-400">
                          Active la casilla "Habilitar Integración de WhatsApp" en el panel derecho para activar el motor.
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* NUEVO PANEL DE AUTOGESTION Y DESBLOQUEO DE SESIONES */}
                <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-indigo-900/60 rounded-xl p-5 shadow-lg text-white space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-800/60 pb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-indigo-600/40 border border-indigo-500/50 flex items-center justify-center text-indigo-300">
                        <Unlock className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-xs font-black uppercase tracking-wider text-white font-sans">
                          Centro de Autogestión y Desbloqueo de Sesiones
                        </h3>
                        <p className="text-[10px] text-indigo-200/80 font-sans">
                          Resuelva fallos de sesión, procesos atrapados de Chrome o errores de timeout con un solo clic.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* BOTÓN 1: DESBLOQUEAR SESIONES ATRAPADAS */}
                    <button
                      type="button"
                      disabled={isUnlockingSession}
                      onClick={handleUnlockSession}
                      className="bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 p-3 rounded-xl text-left transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed group flex flex-col justify-between"
                      title="Cierra procesos colgados de Chrome y elimina archivos de bloqueo sin borrar credenciales"
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-6 h-6 rounded-md bg-amber-500/30 flex items-center justify-center text-amber-300 group-hover:scale-110 transition-transform">
                          <Unlock className="w-3.5 h-3.5" />
                        </div>
                        <span className="text-xs font-bold text-amber-200 font-sans">
                          {isUnlockingSession ? 'Desbloqueando...' : 'Desbloquear Sesión'}
                        </span>
                      </div>
                      <p className="text-[9.5px] text-slate-300/90 font-sans leading-tight">
                        Cierra procesos huérfanos de Chrome en segundo plano y libera bloqueos de archivo.
                      </p>
                    </button>

                    {/* BOTÓN 2: RESTABLECER Y FORZAR NUEVO QR */}
                    <button
                      type="button"
                      disabled={isResettingSession}
                      onClick={handleResetSession}
                      className="bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 p-3 rounded-xl text-left transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed group flex flex-col justify-between"
                      title="Limpia por completo sesiones corruptas y genera un nuevo código QR limpio"
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-6 h-6 rounded-md bg-rose-500/30 flex items-center justify-center text-rose-300 group-hover:scale-110 transition-transform">
                          <RotateCcw className="w-3.5 h-3.5" />
                        </div>
                        <span className="text-xs font-bold text-rose-200 font-sans">
                          {isResettingSession ? 'Restableciendo...' : 'Restablecer y Nuevo QR'}
                        </span>
                      </div>
                      <p className="text-[9.5px] text-slate-300/90 font-sans leading-tight">
                        Elimina datos temporales corruptos y genera un código QR fresco para vincular.
                      </p>
                    </button>

                    {/* BOTÓN 3: REINICIAR MOTOR */}
                    <button
                      type="button"
                      disabled={isRestartingWa}
                      onClick={handleRestartWa}
                      className="bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 p-3 rounded-xl text-left transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed group flex flex-col justify-between"
                      title="Reinicia el servicio de WhatsApp en el backend"
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-6 h-6 rounded-md bg-sky-500/30 flex items-center justify-center text-sky-300 group-hover:scale-110 transition-transform">
                          <RefreshCw className={`w-3.5 h-3.5 ${isRestartingWa ? 'animate-spin' : ''}`} />
                        </div>
                        <span className="text-xs font-bold text-sky-200 font-sans">
                          {isRestartingWa ? 'Reiniciando...' : 'Reiniciar Motor'}
                        </span>
                      </div>
                      <p className="text-[9.5px] text-slate-300/90 font-sans leading-tight">
                        Reinicia el cliente en segundo plano y comprueba el estado de conexión.
                      </p>
                    </button>
                  </div>
                </div>

                {/* GUIA DE RESOLUCION DE PROBLEMAS (TROUBLESHOOTING) */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4 font-sans text-xs">
                  <h3 className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5 font-sans border-b border-slate-100 pb-2 text-indigo-700">
                    <ShieldAlert className="w-4 h-4 text-indigo-650" />
                    Guía de Resolución de Problemas y Diagnóstico
                  </h3>
                  
                  <div className="space-y-4 text-[11px] leading-relaxed text-slate-600">
                    <div className="space-y-1.5">
                      <h4 className="font-extrabold text-slate-800 uppercase tracking-wide text-[10.5px]">⚠️ El Bot no genera el código QR o dice "auth timeout"</h4>
                      <ul className="list-disc pl-4 space-y-1">
                        <li>Haga clic en el botón <strong>"🔓 Desbloquear Sesión"</strong> para cerrar cualquier proceso oculto de Chrome y liberar los archivos de perfil.</li>
                        <li>Si el problema persiste, presione <strong>"🔄 Restablecer y Nuevo QR"</strong> para crear una sesión totalmente limpia.</li>
                      </ul>
                    </div>

                    <div className="space-y-1.5">
                      <h4 className="font-extrabold text-slate-800 uppercase tracking-wide text-[10.5px]">🔌 Desconexiones o Falla de Envío</h4>
                      <ul className="list-disc pl-4 space-y-1">
                        <li><strong>Conexión a Internet:</strong> El servidor local requiere acceso a internet para comunicarse con los servidores de WhatsApp.</li>
                        <li><strong>Enlace de Grupo:</strong> Asegúrese de escribir el enlace de invitación de grupo de WhatsApp completo (<code className="bg-slate-100 text-indigo-700 px-1 rounded font-mono">https://chat.whatsapp.com/...</code>) o el ID correspondiente.</li>
                      </ul>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-[10px] text-slate-500 font-sans">
                      <strong>💡 Autogestión 100% desde la Interfaz:</strong> Ya no necesita abrir terminales de Node.js ni la consola de comandos CMD. Todas las operaciones de mantenimiento se realizan pulsando los botones del panel superior.
                    </div>
                  </div>
                </div>

              </div>

              {/* RIGHT COLUMN: CONFIG FORM CARD */}
              <form onSubmit={handleSaveWaConfig} className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5">
                <h3 className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5 font-sans border-b border-slate-100 pb-2">
                  <Settings className="w-4 h-4 text-indigo-650" />
                  Configuración del Grupo & Notificaciones
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* Enable checkbox */}
                  <div className="flex flex-col gap-1.5 justify-center">
                    <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide">Estado de la Integración</label>
                    <label className="flex items-center gap-2.5 bg-slate-50 border border-slate-300 rounded-lg p-3 text-xs select-none cursor-pointer hover:bg-slate-100/50 transition-all">
                      <input
                        type="checkbox"
                        checked={waConfig.enabled}
                        onChange={(e) => setWaConfig(prev => ({ ...prev, enabled: e.target.checked }))}
                        className="w-4 h-4 rounded text-indigo-600 border-slate-350 focus:ring-indigo-500"
                      />
                      <span className="font-sans font-bold text-slate-750">Habilitar Integración de WhatsApp</span>
                    </label>
                    <p className="text-[9px] text-slate-400 font-sans">Activa el bot en segundo plano del servidor local.</p>
                  </div>

                  {/* Group ID / Invite Link */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide">Grupo de Destino (Link de Invitación / ID)</label>
                    <input
                      type="text"
                      value={waConfig.groupId}
                      onChange={(e) => setWaConfig(prev => ({ ...prev, groupId: e.target.value }))}
                      placeholder="https://chat.whatsapp.com/..."
                      required={waConfig.enabled}
                      disabled={!waConfig.enabled}
                      className="bg-slate-5- border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-indigo-500 focus:outline-none font-sans w-full disabled:opacity-50"
                    />
                    <p className="text-[9px] text-slate-400 font-sans leading-relaxed">
                      Copie y pegue el enlace de invitación de su grupo de WhatsApp. El bot se unirá automáticamente para mandar los arqueos.
                    </p>
                  </div>
                </div>

                {/* MESSAGE TEMPLATE & PREVIEW AREA */}
                <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 border-t border-slate-100 pt-5">
                  {/* Template Editor */}
                  <div className="lg:col-span-3 space-y-4">
                    {/* Selector de Pestaña de Plantilla */}
                    <div className="flex gap-2 border-b border-slate-200 pb-2">
                      <button
                        type="button"
                        onClick={() => setWaTemplateTab('cierre')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                          waTemplateTab === 'cierre'
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        📦 Plantilla Cierre de Caja
                      </button>
                      <button
                        type="button"
                        onClick={() => setWaTemplateTab('utilidades')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                          waTemplateTab === 'utilidades'
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        💼 Plantilla Distribución Utilidades
                      </button>
                      <button
                        type="button"
                        onClick={() => setWaTemplateTab('cobro_clientes')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold font-sans transition-all flex items-center gap-1.5 ${
                          waTemplateTab === 'cobro_clientes'
                            ? 'bg-amber-600 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        👤 Plantilla Cobro a Clientes
                      </button>
                    </div>

                    {waTemplateTab === 'cierre' ? (
                      <>
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide">Plantilla del Mensaje de Arqueo y Cierre</label>
                            <button
                              type="button"
                              onClick={() => {
                                setWaConfig(prev => ({ ...prev, messageTemplate: DEFAULT_WA_TEMPLATE }));
                                showToast('Plantilla recomendada cargada (con Tickets, Medios de Pago y Utilidad).');
                              }}
                              className="text-[9.5px] font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-0.5 rounded transition-all flex items-center gap-1 cursor-pointer"
                              title="Carga la plantilla completa con tickets emitidos, desglose de pagos y utilidad neta"
                            >
                              <span>✨ Restaurar Plantilla Recomendada</span>
                            </button>
                          </div>
                          <textarea
                            value={waConfig.messageTemplate}
                            onChange={(e) => setWaConfig(prev => ({ ...prev, messageTemplate: e.target.value }))}
                            disabled={!waConfig.enabled}
                            rows={15}
                            className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-indigo-500 focus:outline-none font-mono w-full disabled:opacity-50"
                            placeholder="Escriba la plantilla del mensaje de WhatsApp..."
                          />
                        </div>
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                          <span className="text-[9px] font-bold text-slate-600 uppercase font-sans tracking-wide block">Variables Disponibles (Arqueo y Cierre)</span>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[9.5px] font-sans text-slate-500">
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{fechaApertura}'}</code>: Fecha y hora de apertura</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{fechaCierre}'}</code>: Fecha y hora de cierre</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{fecha}'}</code>: Fecha del reporte</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{usuario}'}</code>: Nombre del cajero</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{terminal}'}</code>: Nombre de la terminal</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{totalTickets}'}</code>: Total de tickets del turno</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{dineroEnCajaExpected}'}</code>: USD esperado</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{expectedVes}'}</code>: VES esperado</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{realUsd}'}</code>: USD real contado</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{realVes}'}</code>: VES real contado</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{diffUsd}'}</code>: Diferencia USD</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{diffVes}'}</code>: Diferencia VES</div>
                            <div className="col-span-2 bg-emerald-50/70 border border-emerald-200/80 p-1.5 rounded text-emerald-900 font-semibold">
                              <code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{desglosePagos}'}</code>: Ingresos por medio de pago (solo mayores a cero: Punto, Biopago, Efectivo Bs/$, etc.)
                            </div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{ventaTotalUsd}'}</code>: Venta neta total</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-indigo-700 font-mono font-bold">{'{descuentosUsd}'}</code>: Descuentos total</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{utilidadNetaUsd}'}</code>: Utilidad neta real ($)</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{utilidadNetaVes}'}</code>: Utilidad neta real (Bs)</div>
                          </div>
                        </div>
                      </>
                    ) : waTemplateTab === 'utilidades' ? (
                      <>
                        <div className="flex flex-col gap-1.5">
                          <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide">Plantilla del Reporte de Utilidades y Gastos</label>
                          <textarea
                            value={waConfig.utilidadesMessageTemplate || ''}
                            onChange={(e) => setWaConfig(prev => ({ ...prev, utilidadesMessageTemplate: e.target.value }))}
                            disabled={!waConfig.enabled}
                            rows={14}
                            className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-indigo-500 focus:outline-none font-mono w-full disabled:opacity-50"
                            placeholder="Escriba la plantilla del reporte de utilidades..."
                          />
                        </div>
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                          <span className="text-[9px] font-bold text-slate-600 uppercase font-sans tracking-wide block">Variables Disponibles (Distribución de Utilidades)</span>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[9.5px] font-sans text-slate-500">
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{empresa}'}</code>: Nombre del comercio</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{fecha}'}</code>: Fecha del reporte</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{tasaBcv}'}</code>: Tasa oficial de cambio</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{utilidadBrutaUsd}'}</code>: Utilidad Bruta $</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{utilidadBrutaVes}'}</code>: Utilidad Bruta Bs</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{totalGastosUsd}'}</code>: Total Gastos $</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{totalGastosVes}'}</code>: Total Gastos Bs</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{utilidadNetaUsd}'}</code>: Utilidad Neta $</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{utilidadNetaVes}'}</code>: Utilidad Neta Bs</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{cantGastos}'}</code>: Cantidad de gastos</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{desgloseGastos}'}</code>: Lista de gastos</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-emerald-700 font-mono font-bold">{'{desgloseAccionistas}'}</code>: Cobro accionistas</div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex flex-col gap-1.5">
                          <label className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide">Plantilla del Recordatorio de Cobro a Clientes</label>
                          <textarea
                            value={waConfig.cobroClientesMessageTemplate || ''}
                            onChange={(e) => setWaConfig(prev => ({ ...prev, cobroClientesMessageTemplate: e.target.value }))}
                            disabled={!waConfig.enabled}
                            rows={14}
                            className="bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:bg-white focus:border-indigo-500 focus:outline-none font-mono w-full disabled:opacity-50"
                            placeholder="Escriba la plantilla del recordatorio de pago a clientes..."
                          />
                        </div>
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                          <span className="text-[9px] font-bold text-slate-600 uppercase font-sans tracking-wide block">Variables Disponibles (Recordatorio de Cobro a Clientes)</span>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[9.5px] font-sans text-slate-500">
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{empresa}'}</code>: Nombre del comercio</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{fecha}'}</code>: Fecha y hora</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{cliente}'}</code>: Nombre del cliente</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{cedulaRif}'}</code>: Cédula o RIF</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{saldoPendienteUsd}'}</code>: Saldo adeudado USD</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{saldoPendienteVes}'}</code>: Saldo adeudado Bs</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{tasaBcv}'}</code>: Tasa oficial de cambio</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{limiteCreditoUsd}'}</code>: Límite de crédito $</div>
                            <div><code className="bg-white border px-1 py-0.5 rounded text-amber-700 font-mono font-bold">{'{creditoDisponibleUsd}'}</code>: Crédito disponible $</div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Live Preview */}
                  <div className="lg:col-span-2 flex flex-col">
                    <span className="text-[10px] font-bold font-sans uppercase text-slate-500 tracking-wide mb-1.5">
                      Vista Previa ({waTemplateTab === 'cierre' ? 'Cierre de Caja' : waTemplateTab === 'utilidades' ? 'Distribución Utilidades' : 'Cobro a Clientes'})
                    </span>
                    <div className="flex-grow border border-slate-200 rounded-xl overflow-hidden shadow-md flex flex-col min-h-[450px]" style={{ backgroundColor: '#efeae2' }}>
                      {/* Header preview bubble */}
                      <div className="bg-[#075e54] px-4 py-2.5 flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-emerald-700/60 flex items-center justify-center text-white text-xs font-bold font-sans">
                          🤖
                        </div>
                        <div className="flex flex-col text-left">
                          <span className="text-white font-sans font-bold text-[11px] leading-tight">WinterPos Bot</span>
                          <span className="text-emerald-100 font-sans text-[8.5px] leading-tight">en línea</span>
                        </div>
                      </div>

                      {/* Chat Messages */}
                      <div className="p-3 flex-grow flex flex-col justify-start space-y-3 overflow-y-auto max-h-[400px]">
                        {/* Image preview mock */}
                        {waTemplateTab !== 'cobro_clientes' && (
                          <div className="bg-slate-100/80 rounded flex items-center justify-center h-20 w-full text-slate-400 font-sans text-[10px] gap-1.5 flex-shrink-0">
                            🖼️ <span>[{waTemplateTab === 'cierre' ? 'Imagen del Cierre y Arqueo' : 'Imagen del Reporte de Utilidades'}]</span>
                          </div>
                        )}
                        <div className="bg-[#d9fdd3] p-1.5 rounded-lg shadow-sm border border-emerald-100/50 self-start max-w-[95%] flex flex-col">
                          { (waTemplateTab === 'cierre' ? waConfig.messageTemplate : waTemplateTab === 'utilidades' ? waConfig.utilidadesMessageTemplate : waConfig.cobroClientesMessageTemplate) ? (
                            <div 
                              className="p-2 text-slate-800 text-[10px] font-sans text-left leading-relaxed break-all select-text whitespace-pre-wrap"
                              dangerouslySetInnerHTML={{ __html: formatWhatsAppMessage(getTemplatePreview(waTemplateTab === 'cierre' ? waConfig.messageTemplate : waTemplateTab === 'utilidades' ? (waConfig.utilidadesMessageTemplate || '') : (waConfig.cobroClientesMessageTemplate || ''))) }}
                            />
                          ) : (
                            <span className="p-2 text-slate-400 italic text-[10px] font-sans text-left">
                              Sin plantilla definida. Se enviará el formato por defecto.
                            </span>
                          )}
                          <span className="text-[8px] text-slate-400 text-right pr-1 pb-1 font-sans">{new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                  <button
                    type="submit"
                    disabled={isWaLoading}
                    className="bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-bold font-sans text-xs px-6 py-2.5 rounded-lg transition-all shadow-sm flex items-center gap-1.5"
                  >
                    {isWaLoading ? 'Guardando...' : 'Guardar Configuración'}
                  </button>
                </div>
              </form>

            </div>
          </div>
        )}

        {/* TAB 6: INTEGRACIÓN PAGO MÓVIL (TÚNEL SEGURO BDV) */}
        {activeTab === 'pagomovil' && (
          <div className="space-y-6 w-full px-2 lg:px-4 mx-auto animate-fade-in font-sans">
            
            {/* SUB-SECTION SWITCHER */}
            <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200 pb-3">
              <button
                type="button"
                onClick={() => setPmSubSection('bdv_api')}
                className={`px-4 py-2.5 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer ${
                  pmSubSection === 'bdv_api'
                    ? 'bg-gradient-to-r from-red-700 to-rose-700 text-white shadow-md border border-red-800'
                    : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Landmark className="w-4 h-4 text-yellow-300" />
                <span>API Oficial BDV (Core Bancario Directo)</span>
                <span className="bg-yellow-400 text-red-950 text-[9px] px-2 py-0.5 rounded-full font-black uppercase">
                  Recomendado
                </span>
              </button>

              <button
                type="button"
                onClick={() => setPmSubSection('sms_tunnel')}
                className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                  pmSubSection === 'sms_tunnel'
                    ? 'bg-emerald-800 text-white shadow-md border border-emerald-900'
                    : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Smartphone className="w-4 h-4 text-emerald-500" />
                <span>Túnel SMS & Webhook en Segundo Plano</span>
              </button>
            </div>

            {/* SECCIÓN 1: API OFICIAL BANCO DE VENEZUELA (BDV) */}
            {pmSubSection === 'bdv_api' && (
              <div className="space-y-6 animate-fade-in font-sans">
                {/* HERO BANNER BDV */}
                <div className="bg-gradient-to-r from-red-700 via-rose-800 to-slate-900 text-white rounded-2xl p-6 shadow-md border border-red-600/40 relative overflow-hidden">
                  <div className="relative z-10 space-y-2">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 bg-white/15 rounded-xl border border-white/20">
                        <Landmark className="w-6 h-6 text-yellow-300" />
                      </div>
                      <div>
                        <h2 className="text-base font-extrabold tracking-wide uppercase">
                          API Oficial Banco de Venezuela (BDV) - Conciliación en Vivo
                        </h2>
                        <span className="text-[11px] text-rose-200 font-medium">
                          Validación directa contra el Core Bancario con autenticación X-API-Key
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-rose-100/90 max-w-3xl leading-relaxed">
                      Configure sus credenciales del BDV y registre los números de teléfono autorizados a recibir pagos móviles en su negocio. Cuando un cliente pague en caja, WinterPOS verificará al instante si los fondos fueron realmente acreditados en su cuenta bancaria. Si el equipo no tiene internet o el banco no responde, el sistema le permitirá facturar de todas formas sin bloquear la venta.
                    </p>
                  </div>
                </div>

                {/* 2-COLUMN GRID */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  
                  {/* COLUMNA IZQUIERDA: CREDENCIALES & AMBIENTE & DIAGNÓSTICO */}
                  <div className="lg:col-span-6 space-y-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-5">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                        <h3 className="text-xs font-bold text-slate-800 uppercase flex items-center gap-2">
                          <KeyRound className="w-4 h-4 text-rose-600" />
                          Credenciales & Entorno de Conexión
                        </h3>
                        <span className="text-[10px] bg-rose-50 text-rose-700 px-2 py-0.5 rounded-full font-bold">
                          Parámetros del Comercio
                        </span>
                      </div>

                      {/* API KEY INPUT */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold text-slate-700">
                            Código KEY Asignado (X-API-Key) *
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowBdvKeyText(!showBdvKeyText)}
                            className="text-[10.5px] text-rose-600 hover:text-rose-800 font-bold flex items-center gap-1 cursor-pointer"
                          >
                            {showBdvKeyText ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            <span>{showBdvKeyText ? 'Ocultar Key' : 'Ver Key'}</span>
                          </button>
                        </div>
                        <input
                          type={showBdvKeyText ? 'text' : 'password'}
                          value={bdvApiKey}
                          onChange={(e) => setBdvApiKey(e.target.value.trim())}
                          placeholder="Pegue aquí su clave API de BDV (ej: 070597925FCE6DBE6243E4915DD81EB6)"
                          className="w-full font-mono text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900 focus:bg-white focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20 outline-none"
                        />
                        <span className="text-[10px] text-slate-400 block">
                          Clave asignada a su comercio desde el canal BDVenLínea Empresa.
                        </span>
                      </div>

                      {/* AMBIENTE SELECTOR */}
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <label className="text-xs font-bold text-slate-700 block">
                          Ambiente de Operación del BDV
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setBdvAmbiente('produccion')}
                            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                              bdvAmbiente === 'produccion'
                                ? 'bg-rose-50/80 border-rose-500 text-rose-950 ring-2 ring-rose-500/20'
                                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-black uppercase">Producción (En Vivo)</span>
                              {bdvAmbiente === 'produccion' && <Check className="w-4 h-4 text-rose-600" />}
                            </div>
                            <span className="text-[10px] text-slate-500 block font-mono mt-1 truncate">
                              bdvconciliacion.banvenez.com
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setBdvAmbiente('calidad')}
                            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                              bdvAmbiente === 'calidad'
                                ? 'bg-amber-50/80 border-amber-500 text-amber-950 ring-2 ring-amber-500/20'
                                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-black uppercase">Calidad / Sandbox</span>
                              {bdvAmbiente === 'calidad' && <Check className="w-4 h-4 text-amber-600" />}
                            </div>
                            <span className="text-[10px] text-slate-500 block font-mono mt-1 truncate">
                              200.11.243.176:444 (Pruebas)
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* DIAGNOSTIC TEST BUTTON */}
                      <div className="pt-2 border-t border-slate-100 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-700">Comprobación en Vivo:</span>
                          <button
                            type="button"
                            disabled={isTestingBdv || !bdvApiKey.trim()}
                            onClick={handleTestBdvConn}
                            className="px-4 py-2 bg-slate-800 hover:bg-slate-900 disabled:bg-slate-300 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                          >
                            {isTestingBdv ? (
                              <>
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                <span>Verificando con BDV...</span>
                              </>
                            ) : (
                              <>
                                <Sparkles className="w-3.5 h-3.5 text-yellow-300" />
                                <span>Probar Conexión con BDV</span>
                              </>
                            )}
                          </button>
                        </div>

                        {bdvTestStatus && (
                          <div
                            className={`p-3.5 rounded-xl text-xs font-mono border ${
                              bdvTestStatus.success
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                : 'bg-rose-50 border-rose-300 text-rose-900'
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {bdvTestStatus.success ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                              ) : (
                                <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                              )}
                              <div className="space-y-0.5 font-sans">
                                <span className="font-bold block">{bdvTestStatus.message}</span>
                                {bdvTestStatus.latencyMs && (
                                  <span className="text-[10.5px] text-slate-500 block font-mono">
                                    Tiempo de respuesta del banco: {bdvTestStatus.latencyMs} ms
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* COLUMNA DERECHA: TELÉFONOS DESTINO AUTORIZADOS DE LA EMPRESA */}
                  <div className="lg:col-span-6 space-y-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs space-y-5">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                        <h3 className="text-xs font-bold text-slate-800 uppercase flex items-center gap-2">
                          <Smartphone className="w-4 h-4 text-indigo-600" />
                          Líneas Autorizadas (Teléfonos Destino BDV)
                        </h3>
                        <span className="text-[10.5px] font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full font-mono">
                          {bdvTelefonos.length} {bdvTelefonos.length === 1 ? 'Línea' : 'Líneas'}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Registre los números de teléfono afiliados al Pago Móvil BDV de su empresa. Si tiene varias líneas de cobro (por ejemplo varias cajas o dueños), puede agregarlas todas aquí y marcar cuál es la principal.
                      </p>

                      {/* AGREGAR NUEVO TELÉFONO */}
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                        <span className="text-[11px] font-bold text-slate-700 uppercase block">
                          Agregar Nuevo Número de Cobro
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <input
                              type="text"
                              value={nuevoBdvTel}
                              onChange={(e) => setNuevoBdvTel(e.target.value.replace(/[^0-9]/g, ''))}
                              placeholder="Ej: 04121234567"
                              className="w-full text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg p-2 text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                            <span className="text-[9.5px] text-slate-400 block mt-0.5">11 dígitos (0412, 0414, etc.)</span>
                          </div>
                          <div>
                            <input
                              type="text"
                              value={nuevoBdvAlias}
                              onChange={(e) => setNuevoBdvAlias(e.target.value)}
                              placeholder="Alias: Caja 1, Principal..."
                              className="w-full text-xs font-bold bg-white border border-slate-300 rounded-lg p-2 text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                            <span className="text-[9.5px] text-slate-400 block mt-0.5">Identificador opcional</span>
                          </div>
                        </div>

                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            onClick={handleAddBdvPhone}
                            disabled={!nuevoBdvTel.trim()}
                            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Agregar Número</span>
                          </button>
                        </div>
                      </div>

                      {/* LISTA DE TELÉFONOS CONFIGURADOS */}
                      <div className="space-y-2">
                        <span className="text-[11px] font-bold text-slate-700 uppercase block">
                          Líneas de Pago Móvil Registradas:
                        </span>

                        {bdvTelefonos.length === 0 ? (
                          <div className="text-center py-6 border border-dashed border-slate-300 rounded-xl bg-slate-50/50 text-slate-500 text-xs">
                            No hay números autorizados registrados. Ingrese al menos un número arriba.
                          </div>
                        ) : (
                          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                            {bdvTelefonos.map((item, idx) => (
                              <div
                                key={item.telefono + idx}
                                className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-all ${
                                  item.esDefault
                                    ? 'bg-amber-50/60 border-amber-300 shadow-2xs'
                                    : 'bg-white border-slate-200'
                                }`}
                              >
                                <div className="flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => handleSetDefaultBdvPhone(idx)}
                                    title={item.esDefault ? 'Línea Principal' : 'Hacer línea principal'}
                                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                                      item.esDefault
                                        ? 'bg-amber-400 text-amber-950 font-black'
                                        : 'bg-slate-100 text-slate-400 hover:text-amber-600 hover:bg-amber-50'
                                    }`}
                                  >
                                    <Star className={`w-3.5 h-3.5 ${item.esDefault ? 'fill-current' : ''}`} />
                                  </button>
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-mono font-black text-slate-900">{item.telefono}</span>
                                      {item.esDefault && (
                                        <span className="bg-amber-200 text-amber-900 text-[9.5px] px-2 py-0.2 rounded-full font-black uppercase">
                                          Principal
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[11px] text-slate-500">{item.alias}</span>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleRemoveBdvPhone(idx)}
                                  className="text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50 transition-all cursor-pointer"
                                  title="Eliminar número"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                    </div>
                  </div>

                </div>

                {/* BOTÓN GENERAL DE GUARDADO BDV */}
                <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={isSavingBdv}
                    onClick={handleSaveBdvConfig}
                    className="px-6 py-2.5 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 disabled:bg-slate-300 text-white font-black text-xs rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>{isSavingBdv ? 'Guardando Configuración...' : 'Guardar Configuración BDV'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* SECCIÓN 2: TÚNEL SMS & WEBHOOK EXISTENTE */}
            {pmSubSection === 'sms_tunnel' && (
              <div className="space-y-6 animate-fade-in font-sans">
                {/* HERO HEADER */}
                <div className="bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 text-white rounded-2xl p-6 shadow-md border border-emerald-700/40 relative overflow-hidden">
                  <div className="relative z-10 space-y-2">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 bg-emerald-500/20 rounded-xl border border-emerald-400/30">
                        <Smartphone className="w-5 h-5 text-emerald-400" />
                      </div>
                      <h2 className="text-base font-extrabold tracking-wide uppercase">
                        Integración y Conciliación de Pago Móvil BDV en Segundo Plano
                      </h2>
                    </div>
                    <p className="text-xs text-emerald-100/80 max-w-3xl leading-relaxed">
                      Conecte el reenvío de SMS de su Banco de Venezuela a WinterPos. Al activar el modo automático, el servidor levantará silenciosamente el túnel de internet en segundo plano <strong>sin ventanas de CMD</strong> y <strong>sin que el cajero tenga que ejecutar nada</strong>.
                    </p>
                  </div>
                </div>

                {/* MAIN 2-COLUMN GRID */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

              
              {/* LEFT COLUMN: ESTADO, AUTOMATIZACIÓN Y SERVICIO */}
              <div className="lg:col-span-6 space-y-6">
                
                {/* CARD 1: AUTOMATIZACIÓN & CONTROL DEL TÚNEL */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h3 className="text-xs font-bold text-slate-800 uppercase flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-emerald-600" />
                      Automatización y Estado del Servicio
                    </h3>
                    <button
                      type="button"
                      onClick={() => fetchPmTunnelStatus(false)}
                      className="text-[10.5px] text-emerald-700 hover:text-emerald-900 font-bold flex items-center gap-1 bg-emerald-50 px-2 py-1 rounded-lg transition-all cursor-pointer"
                      title="Actualizar estado en vivo"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Actualizar</span>
                    </button>
                  </div>

                  {/* MASTER TOGGLE: AUTO-START ON BOOT */}
                  <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <span className="text-xs font-black text-emerald-950 uppercase tracking-wide block">
                          🚀 Inicio Automático al Encender la PC / Servidor
                        </span>
                        <p className="text-[11px] text-emerald-800/90 leading-snug">
                          El túnel se activará solo en segundo plano al arrancar WinterPos. <strong>El cajero no tendrá que intervenir nunca.</strong>
                        </p>
                      </div>

                      {/* Switch Button */}
                      <button
                        type="button"
                        disabled={pmSaving}
                        onClick={() => {
                          const nextVal = !pmAutoStart;
                          setPmAutoStart(nextVal);
                          handleSavePmConfig(nextVal);
                        }}
                        className={`relative inline-flex h-6 w-12 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          pmAutoStart ? 'bg-emerald-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                            pmAutoStart ? 'translate-x-6' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="pt-1 flex items-center gap-1.5 text-[10.5px] text-emerald-700 font-bold">
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{pmAutoStart ? 'Modo 100% Autónomo Habilitado (Recomendado)' : 'Modo Manual (Requiere iniciar túnel a mano)'}</span>
                    </div>
                  </div>

                  {/* SILENT BACKGROUND RUNTIME ANSWER CARD */}
                  <div className="bg-slate-900 text-slate-100 rounded-xl p-4 space-y-2 text-xs">
                    <div className="flex items-center gap-2 text-emerald-400 font-bold text-[11.5px]">
                      <Terminal className="w-4 h-4 text-emerald-400" />
                      <span>¿La ventana CMD tiene que permanecer abierta?</span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed font-sans">
                      <strong>NO.</strong> Este servicio se ejecuta con <code className="bg-black/40 text-emerald-300 px-1 py-0.5 rounded font-mono">windowsHide: true</code> dentro del motor Node.js. <strong>No aparece ninguna ventana CMD en pantalla ni en la barra de tareas</strong>, permitiendo que la computadora del cajero trabaje 100% limpia sin riesgo de que cierren la consola por error.
                    </p>
                  </div>

                  {/* LIVE STATUS BANNER */}
                  <div className="p-4 rounded-xl border space-y-3 bg-slate-50 border-slate-200">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-600 uppercase">Estado en Vivo:</span>
                      
                      {pmTunnelStatus.status === 'running' ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-full font-black text-xs shadow-xs">
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping" />
                          <span>EN LÍNEA (SEGUNDO PLANO)</span>
                        </span>
                      ) : pmTunnelStatus.status === 'starting' ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 border border-amber-300 text-amber-800 rounded-full font-black text-xs animate-pulse">
                          <RefreshCw className="w-3 h-3 animate-spin text-amber-700" />
                          <span>INICIANDO TÚNEL...</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-slate-200 border border-slate-300 text-slate-700 rounded-full font-bold text-xs">
                          <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                          <span>DETENIDO / REPOSO</span>
                        </span>
                      )}
                    </div>

                    {/* Metadata indicators */}
                    <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-slate-200 text-slate-600">
                      <div>
                        <span className="text-slate-400 block text-[10px] uppercase">Puerto Local:</span>
                        <strong className="font-mono text-slate-800">http://localhost:5000</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px] uppercase">Proceso en Memoria:</span>
                        <strong className="font-mono text-slate-800">
                          {pmTunnelStatus.hasActiveProcess ? 'Activo (Daemon)' : 'Inactivo'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* ACTION BUTTONS */}
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    {pmTunnelStatus.status === 'running' || pmTunnelStatus.hasActiveProcess ? (
                      <button
                        type="button"
                        disabled={pmStopping}
                        onClick={handleStopPmTunnel}
                        className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Square className="w-3.5 h-3.5 text-white" />
                        <span>{pmStopping ? 'Deteniendo...' : 'Detener Túnel'}</span>
                      </button>
                    ) : pmTunnelStatus.status === 'starting' ? (
                      <button
                        type="button"
                        disabled
                        className="px-5 py-2.5 bg-amber-600 text-white rounded-lg text-xs font-black uppercase transition-all shadow-sm flex items-center gap-2 opacity-80 cursor-wait"
                      >
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-white" />
                        <span>Iniciando Túnel...</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={pmStarting}
                        onClick={handleStartPmTunnel}
                        className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-black uppercase transition-all shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{pmStarting ? 'Iniciando Túnel...' : 'Iniciar Túnel en Segundo Plano'}</span>
                      </button>
                    )}
                  </div>

                </div>

                {/* CARD 2: DOMINIO PERMANENTE (CLOUDFLARE O NGROK) */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                  {/* SELECTOR DE PROVEEDOR */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-sky-600" />
                      <h3 className="text-xs font-bold text-slate-800 uppercase">
                        Proveedor de Túnel de Internet
                      </h3>
                    </div>

                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setTunnelProvider('localtunnel')}
                        className={`px-3 py-1.5 rounded-md text-[11px] font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                          tunnelProvider === 'localtunnel'
                            ? 'bg-white text-teal-700 shadow-2xs font-extrabold'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <span>Localtunnel</span>
                        <span className="bg-teal-100 text-teal-800 text-[9px] px-1.5 py-0.2 rounded-full font-black">
                          Recomendado VE
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTunnelProvider('cloudflare')}
                        className={`px-3 py-1.5 rounded-md text-[11px] font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                          tunnelProvider === 'cloudflare'
                            ? 'bg-white text-sky-700 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <span>Cloudflare</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTunnelProvider('ngrok')}
                        className={`px-3 py-1.5 rounded-md text-[11px] font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                          tunnelProvider === 'ngrok'
                            ? 'bg-white text-emerald-700 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <span>Ngrok</span>
                        <span className="bg-amber-100 text-amber-800 text-[9px] px-1.5 py-0.2 rounded-full font-black">
                          Requiere VPN
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* CASO 1: PROVEEDOR LOCALTUNNEL (100% PERMANENTE, SIN REGISTRO, SIN BLOQUEOS EN VENEZUELA) */}
                  {tunnelProvider === 'localtunnel' ? (
                    <div className="space-y-4 animate-fadeIn">
                      <div className="bg-teal-50/90 border border-teal-200 rounded-xl p-3.5 text-xs text-teal-950 space-y-1">
                        <strong className="flex items-center gap-1.5 text-teal-950 font-black">
                          🌟 Solución Permanente Recomendada para Venezuela: Sin Registro, Sin Tarjetas ni Bloqueos
                        </strong>
                        <p className="text-[11px] text-teal-800 leading-relaxed">
                          Localtunnel <strong>no requiere crear cuentas</strong>, ni contraseñas, ni VPNs, y funciona 100% libre desde Venezuela sin bloqueos de IP. Tú decides tu subdominio permanente (ej: <code className="bg-teal-100 px-1 py-0.2 rounded font-mono">winterpos-niquitao-caja</code>). Lo configuras <strong>una sola vez en el teléfono</strong> y no lo tocas nunca más.
                        </p>
                      </div>

                      {/* SUBDOMINIO PERSONALIZADO */}
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block">
                          Nombre / Subdominio Fijo Personalizado:
                        </label>
                        <div className="flex items-center rounded-lg border border-slate-300 bg-slate-50 overflow-hidden focus-within:bg-white focus-within:border-teal-600">
                          <span className="px-3 py-2 text-xs font-mono text-slate-400 bg-slate-100 border-r border-slate-200 select-none">
                            https://
                          </span>
                          <input
                            type="text"
                            value={ltSubdomain}
                            onChange={(e) => {
                              const val = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
                              setLtSubdomain(val);
                            }}
                            placeholder="ej: winterpos-niquitao-caja"
                            className="flex-1 bg-transparent p-2.5 text-xs font-mono font-bold text-slate-800 focus:outline-none"
                          />
                          <span className="px-3 py-2 text-xs font-mono text-slate-400 bg-slate-100 border-l border-slate-200 select-none">
                            .loca.lt
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-500 block">
                          Enlace Webhook que quedará en tu teléfono: <strong className="text-teal-700 font-mono">https://{ltSubdomain || 'tu-nombre'}.loca.lt/api/conciliacion/sms-webhook</strong>
                        </span>
                      </div>

                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          disabled={pmSaving}
                          onClick={() => handleSavePmConfig()}
                          className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{pmSaving ? 'Guardando...' : 'Guardar Preferencias'}</span>
                        </button>
                      </div>
                    </div>
                  ) : tunnelProvider === 'ngrok' ? (
                    <div className="space-y-4 animate-fadeIn">
                      <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-900 space-y-1">
                        <strong className="flex items-center gap-1.5 text-emerald-950 font-black">
                          🌟 Opción 100% Permanente: 1 Dominio Fijo Gratuito de por vida
                        </strong>
                        <p className="text-[11px] text-emerald-800 leading-relaxed">
                          Ngrok regala a cada cuenta gratuita <strong>1 dominio estático permanente</strong> (ej: <code className="bg-emerald-100 px-1 py-0.2 rounded font-mono">winterpos-caja.ngrok-free.app</code>) sin pedir tarjetas ni comprar dominios. Lo configuras en el teléfono <strong>una sola vez</strong> y no lo tocas nunca más.
                        </p>
                      </div>

                      {/* AUTHTOKEN NGROK */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                            Authtoken de Ngrok:
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowNgrokTokenText(!showNgrokTokenText)}
                            className="text-[10px] text-emerald-600 hover:text-emerald-800 font-bold flex items-center gap-1 cursor-pointer"
                          >
                            {showNgrokTokenText ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                            <span>{showNgrokTokenText ? 'Ocultar código' : 'Ver código'}</span>
                          </button>
                        </div>

                        <div className="relative">
                          <input
                            type={showNgrokTokenText ? "text" : "password"}
                            value={ngrokAuthtoken}
                            onChange={(e) => {
                              setNgrokAuthtoken(e.target.value.trim());
                            }}
                            placeholder="Pegue aquí su Authtoken de Ngrok (ej: 2tABC123...)"
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs font-mono text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none pr-8"
                          />
                          {ngrokAuthtoken && (
                            <button
                              type="button"
                              onClick={() => {
                                setNgrokAuthtoken('');
                              }}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                              title="Borrar token"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>

                      {/* DOMINIO ESTÁTICO NGROK */}
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block">
                          Dominio Fijo Asignado de Ngrok:
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            value={ngrokDomain}
                            onChange={(e) => {
                              setNgrokDomain(e.target.value.trim().toLowerCase());
                            }}
                            placeholder="Ejemplo: winterpos-caja.ngrok-free.app"
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs font-mono text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none pr-8"
                          />
                          {ngrokDomain && (
                            <button
                              type="button"
                              onClick={() => {
                                setNgrokDomain('');
                              }}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                              title="Borrar dominio"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                        <span className="text-[9.5px] text-slate-400 block">
                          El dominio que reclamaste gratis en el panel de Ngrok (Cloud Edge &gt; Domains).
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowNgrokGuide(!showNgrokGuide)}
                          className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                        >
                          <HelpCircle className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{showNgrokGuide ? 'Ocultar Guía' : '¿Cómo obtener este Dominio Gratis? (Paso a Paso)'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={pmSaving}
                          onClick={() => handleSavePmConfig()}
                          className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ml-auto"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{pmSaving ? 'Guardando...' : 'Guardar Preferencias'}</span>
                        </button>
                      </div>

                      {/* GUÍA PASO A PASO NGROK */}
                      {showNgrokGuide && (
                        <div className="mt-3 bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 text-xs space-y-3 animate-fadeIn text-slate-700">
                          <div className="flex items-center justify-between border-b border-emerald-200/80 pb-2">
                            <span className="font-extrabold text-emerald-950 uppercase text-[11.5px] flex items-center gap-1.5 font-sans">
                              📘 Guía: Cómo Activar tu Dominio Fijo Gratuito en Ngrok (2 Minutos)
                            </span>
                            <a 
                              href="https://dashboard.ngrok.com/signup" 
                              target="_blank" 
                              rel="noreferrer"
                              className="text-[10.5px] text-emerald-700 hover:text-emerald-900 font-bold flex items-center gap-1 underline"
                            >
                              <span>Ir a Ngrok</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>

                          <div className="space-y-2.5 text-[11px] leading-relaxed">
                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">1</span>
                              <div>
                                <strong className="text-slate-800">Registrarse con Google:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  Entra en <a href="https://dashboard.ngrok.com/signup" target="_blank" rel="noreferrer" className="text-emerald-700 font-mono underline font-bold">dashboard.ngrok.com/signup</a> y haz clic en <strong>"Sign up with Google"</strong> (100% gratis de por vida, sin pedir tarjeta).
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">2</span>
                              <div>
                                <strong className="text-slate-800">Copiar tu Authtoken:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  En el panel de Ngrok, haz clic en el menú izquierdo en <strong>"Your Authtoken"</strong> y haz clic en <strong>Copy</strong>. Pégalo en la casilla de Authtoken de arriba.
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-emerald-200 text-emerald-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">3</span>
                              <div>
                                <strong className="text-slate-800">Reclamar tu Dominio Fijo Gratuito:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  En el menú lateral de Ngrok, ve a <strong>Cloud Edge</strong> &gt; <strong>Domains</strong> &gt; Haz clic en <strong>"Create Domain"</strong> o <strong>"New Domain"</strong>. Ngrok te asignará gratis tu dominio permanente (ej: <code className="bg-emerald-100 px-1 py-0.2 rounded font-mono">winterpos-caja.ngrok-free.app</code>).
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-emerald-300 text-emerald-950 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">4</span>
                              <div>
                                <strong className="text-slate-800">Pegar y Guardar en WinterPos:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  Copia ese dominio, pégalo en la casilla de arriba y presiona <strong>"Guardar Preferencias"</strong>. Tu webhook quedará fijo para siempre y nunca más tendrás que tocar el teléfono.
                                </p>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* CASO 2: PROVEEDOR CLOUDFLARE (EXISTENTE INTACTO) */
                    <div className="space-y-4 animate-fadeIn">
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Si usa el enlace automático rápido (trycloudflare.com), el sistema generará una dirección válida. Sin embargo, para que el enlace en el teléfono <strong>NUNCA CAMBIE aunque reinicie el equipo mil veces</strong>, puede ingresar un Token de Túnel Gratuito de Cloudflare:
                      </p>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                            Token de Cloudflare Tunnel (Opcional):
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowTokenText(!showTokenText)}
                            className="text-[10px] text-sky-600 hover:text-sky-800 font-bold flex items-center gap-1 cursor-pointer"
                          >
                            {showTokenText ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                            <span>{showTokenText ? 'Ocultar código' : 'Ver código'}</span>
                          </button>
                        </div>

                        <div className="relative">
                          <input
                            type={showTokenText ? "text" : "password"}
                            value={pmToken}
                            onChange={(e) => {
                              let val = e.target.value.trim();
                              // Auto-limpieza si pegó el comando entero de Cloudflare:
                              if (val.includes('install ')) {
                                const parts = val.split('install ');
                                val = parts[parts.length - 1].trim();
                              }
                              setPmToken(val);
                            }}
                            placeholder="Pegue aquí el token eyJhIjoiYmQ4..."
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2.5 text-xs font-mono text-slate-800 focus:bg-white focus:border-sky-500 focus:outline-none pr-8"
                          />
                          {pmToken && (
                            <button
                              type="button"
                              onClick={() => {
                                setPmToken('');
                                localStorage.removeItem('pos_pago_movil_token');
                              }}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                              title="Borrar token"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                        <span className="text-[9.5px] text-slate-400 block">
                          {pmToken ? '✓ Token detectado listo para guardar.' : 'Deje en blanco para usar túneles rápidos automáticos gratuitos sin cuenta.'}
                        </span>
                      </div>

                      {/* DOMINIO / HOSTNAME ASIGNADO EN CLOUDFLARE */}
                      <div className="space-y-1 pt-1 border-t border-slate-100">
                        <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block">
                          Dominio / Hostname configurado en Cloudflare (Opcional):
                        </label>
                        <input
                          type="text"
                          value={pmCustomDomain}
                          onChange={(e) => {
                            setPmCustomDomain(e.target.value.trim().toLowerCase());
                          }}
                          placeholder="Ejemplo: pagos.midominio.com"
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800 focus:bg-white focus:border-sky-500 focus:outline-none"
                        />
                        <span className="text-[9.5px] text-slate-400 block">
                          Solo si creaste un Public Hostname en Cloudflare. Si no tienes dominio propio, puedes usar la pestaña Ngrok de arriba.
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowPmTokenGuide(!showPmTokenGuide)}
                          className="px-3 py-2 bg-sky-50 hover:bg-sky-100 text-sky-700 hover:text-sky-900 border border-sky-200 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                        >
                          <HelpCircle className="w-3.5 h-3.5 text-sky-600" />
                          <span>{showPmTokenGuide ? 'Ocultar Guía de Ayuda' : '¿Cómo obtener este Token Gratis? (Paso a Paso)'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={pmSaving}
                          onClick={() => handleSavePmConfig()}
                          className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ml-auto"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{pmSaving ? 'Guardando...' : 'Guardar Preferencias'}</span>
                        </button>
                      </div>

                      {/* GUÍA PASO A PASO DESPLEGABLE */}
                      {showPmTokenGuide && (
                        <div className="mt-3 bg-sky-50/70 border border-sky-200 rounded-xl p-4 text-xs space-y-3 animate-fadeIn text-slate-700">
                          <div className="flex items-center justify-between border-b border-sky-200/80 pb-2">
                            <span className="font-extrabold text-sky-950 uppercase text-[11.5px] flex items-center gap-1.5 font-sans">
                              📘 Guía Rápida: Cómo Crear tu Token Gratuito de Cloudflare (3 Minutos)
                            </span>
                            <a 
                              href="https://dash.cloudflare.com/sign-up" 
                              target="_blank" 
                              rel="noreferrer"
                              className="text-[10.5px] text-sky-700 hover:text-sky-900 font-bold flex items-center gap-1 underline"
                            >
                              <span>Ir a Cloudflare</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>

                          <div className="space-y-2.5 text-[11px] leading-relaxed">
                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-sky-200 text-sky-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">1</span>
                              <div>
                                <strong className="text-slate-800">Crear cuenta gratuita:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  Entra en <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noreferrer" className="text-sky-700 font-mono underline font-bold">dash.cloudflare.com/sign-up</a> y regístrate con tu correo (el plan Free es 100% gratuito de por vida).
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-sky-200 text-sky-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">2</span>
                              <div>
                                <strong className="text-slate-800">Acceder a Zero Trust:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  En el menú lateral izquierdo de Cloudflare, haz clic en <strong>Zero Trust</strong>. Elige un nombre para tu equipo (ej. <code className="bg-sky-100 px-1 rounded">mitienda-pos</code>) y confirma el plan <strong>Free ($0)</strong>.
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-sky-200 text-sky-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">3</span>
                              <div>
                                <strong className="text-slate-800">Crear el Túnel:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  En el menú de Zero Trust, ve a <strong>Networks</strong> &gt; <strong>Tunnels</strong> &gt; Haz clic en <strong>"Add a Tunnel"</strong> &gt; Selecciona <strong>Cloudflared</strong> &gt; Ponle de nombre <code className="bg-sky-100 px-1 rounded">WinterPos-Caja</code> y presiona Guardar.
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-sky-200 text-sky-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">4</span>
                              <div>
                                <strong className="text-slate-800">Copiar el Token:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  En el comando que Cloudflare muestra para Windows, verás un texto largo que empieza por <code className="bg-black/70 text-emerald-300 font-mono px-1.5 py-0.5 rounded text-[10px]">eyJhIjoi...</code>. <strong>Copia únicamente ese código del token.</strong>
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-sky-200 text-sky-800 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">5</span>
                              <div>
                                <strong className="text-slate-800">Configurar Hostname Público:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  En la pestaña <em>Public Hostname</em>, indica tu subdominio deseado (ej. <code className="bg-sky-100 px-1 rounded">pagos.tunegocio.com</code>) apuntando a Servicio: <strong>HTTP</strong> y URL: <strong>localhost:5000</strong>.
                                </p>
                              </div>
                            </div>

                            <div className="flex items-start gap-2">
                              <span className="w-5 h-5 rounded-full bg-emerald-200 text-emerald-900 font-black flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">6</span>
                              <div>
                                <strong className="text-slate-800">Pegar en WinterPos:</strong>
                                <p className="text-slate-600 mt-0.5">
                                  Pega el token copiado en la casilla de arriba y haz clic en <strong>"Guardar Preferencias"</strong>. A partir de ese momento, la URL será fija y permanente sin importar cuántas veces reinicies el equipo.
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="bg-sky-100/70 border border-sky-200 rounded-lg p-2.5 text-[10px] text-sky-900 leading-snug">
                            💡 <strong>Nota:</strong> Si no deseas crear la cuenta o no dispones de un dominio propio, puedes dejar ambas casillas vacías para usar túneles rápidos, o usar la pestaña Ngrok para dominio fijo gratis.
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

              </div>

              {/* RIGHT COLUMN: WEBHOOK URL, QR & SIMULATOR */}
              <div className="lg:col-span-6 space-y-6">
                
                {/* CARD 3: ENLACE WEBHOOK & QR PARA EL TELÉFONO */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                    <QrCode className="w-4 h-4 text-emerald-600" />
                    <h3 className="text-xs font-bold text-slate-800 uppercase">
                      Enlace Webhook para el Teléfono del Dueño
                    </h3>
                  </div>

                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Copie este enlace en la aplicación de reenvío de SMS instalada en el teléfono Android que recibe los mensajes del BDV (2661 / 2662):
                  </p>

                  {/* URL BOX */}
                  <div className="bg-slate-900 text-slate-100 p-3.5 rounded-xl space-y-2">
                    <span className="text-[10px] uppercase font-mono font-bold text-emerald-400 block">
                      URL del Webhook de Pagos BDV:
                    </span>
                    {pmTunnelStatus.webhookUrl ? (
                      <div className="flex items-center gap-2">
                        <code className="flex-1 font-mono text-xs text-emerald-300 bg-black/40 px-3 py-2 rounded-lg select-all overflow-x-auto break-all">
                          {pmTunnelStatus.webhookUrl}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyPmWebhook}
                          className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 flex-shrink-0 cursor-pointer shadow-xs"
                        >
                          {pmCopiedUrl ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                          <span>{pmCopiedUrl ? '¡Copiado!' : 'Copiar'}</span>
                        </button>
                      </div>
                    ) : pmTunnelStatus.status === 'starting' ? (
                      <div className="flex items-center gap-2 text-amber-400 text-xs font-mono bg-black/40 p-2.5 rounded-lg">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                        <span>Generando enlace seguro en vivo con Cloudflare...</span>
                      </div>
                    ) : pmToken ? (
                      <div className="bg-sky-950/90 border border-sky-600/50 p-3 rounded-lg text-[11px] text-sky-200 space-y-2">
                        <div className="flex items-center gap-2 text-emerald-400 font-bold">
                          <Check className="w-4 h-4 text-emerald-400" />
                          <span>¡Túnel con Token Conectado a Cloudflare!</span>
                        </div>
                        <p className="text-slate-300 leading-relaxed">
                          Cloudflare Zero Trust requiere un <strong>Public Hostname</strong> (ej: <code className="bg-black/40 px-1 py-0.5 rounded text-sky-300 font-mono">pagos.tunegocio.com</code>) en su panel web para enrutar el tráfico de internet a este equipo. Escríbelo en la casilla <strong>Dominio</strong> de la izquierda y presiona <strong>Guardar Preferencias</strong>.
                        </p>
                        <div className="p-2 bg-black/40 rounded border border-sky-500/30 text-[10px] text-sky-300">
                          💡 <strong>¿No posees un dominio propio en Cloudflare?</strong> Simplemente <strong>borra el token</strong> (deja la casilla vacía) y haz clic en <strong>Guardar Preferencias</strong>. WinterPos activará el túnel automático rápido gratuito (<code>trycloudflare.com</code>) y te dará tu enlace listo al instante sin requerir ningún dominio.
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <code className="flex-1 font-mono text-xs text-slate-400 bg-black/40 px-3 py-2 rounded-lg select-all overflow-x-auto break-all">
                          {`${window.location.protocol}//${window.location.hostname}:5000/api/conciliacion/sms-webhook`}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyPmWebhook}
                          className="px-3 py-2 bg-slate-700 hover:bg-slate-600 active:scale-95 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 flex-shrink-0 cursor-pointer shadow-xs"
                        >
                          {pmCopiedUrl ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                          <span>{pmCopiedUrl ? '¡Copiado!' : 'Copiar'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* QR CODE DISPLAY */}
                  {pmTunnelStatus.webhookUrl && (
                    <div className="flex flex-col sm:flex-row items-center gap-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                      <div className="bg-white p-2 border border-slate-300 rounded-xl shadow-xs">
                        <img 
                          src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(pmTunnelStatus.webhookUrl)}&color=0f172a&bgcolor=ffffff&qzone=2`}
                          alt="Código QR del Webhook"
                          className="w-28 h-28 object-contain"
                        />
                      </div>
                      <div className="space-y-1.5 text-center sm:text-left">
                        <span className="text-xs font-black text-slate-800 uppercase block">
                          Escanee con la cámara del teléfono
                        </span>
                        <p className="text-[11px] text-slate-500 leading-snug">
                          Puede escanear este código QR directamente en la app del teléfono para no tener que escribir la URL manualmente.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* ANDROID APPS GUIDES */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-[11px]">
                    <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl space-y-1">
                      <span className="font-bold text-slate-800 block text-xs">📱 App "SMS Forwarder"</span>
                      <ul className="list-disc pl-4 space-y-0.5 text-slate-600 text-[10.5px]">
                        <li>Filtro remitente: <strong>2661 o 2662</strong></li>
                        <li>Destino: <strong>Webhook / HTTP POST</strong></li>
                        <li>Formato: <strong>JSON</strong></li>
                        <li>Cuerpo: <code className="font-mono text-[10px] bg-slate-100 px-1">{`{"smsText":"[sms_body]"}`}</code></li>
                      </ul>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl space-y-1">
                      <span className="font-bold text-slate-800 block text-xs">⚙️ App "MacroDroid"</span>
                      <ul className="list-disc pl-4 space-y-0.5 text-slate-600 text-[10.5px]">
                        <li>Disparador: <strong>SMS Recibido (2661/2662)</strong></li>
                        <li>Acción: <strong>Solicitud HTTP POST</strong></li>
                        <li>Tipo de contenido: <strong>application/json</strong></li>
                        <li>Cuerpo: <code className="font-mono text-[10px] bg-slate-100 px-1">{`{"smsText":"{sms_body}"}`}</code></li>
                      </ul>
                    </div>
                  </div>

                </div>

                {/* CARD 4: SIMULADOR DE SMS EN VIVO */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <Send className="w-4 h-4 text-indigo-600" />
                      <h3 className="text-xs font-bold text-slate-800 uppercase">
                        Simulador y Diagnóstico de SMS BDV
                      </h3>
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono">TEST INTERNO</span>
                  </div>

                  <p className="text-[11px] text-slate-600">
                    Pruebe el procesamiento automático simulando un SMS del Banco de Venezuela para verificar que el sistema lo registre en la base de datos:
                  </p>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Teléfono Origen</label>
                      <input 
                        type="text" 
                        value={pmTestPhone} 
                        onChange={(e) => setPmTestPhone(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Referencia BDV</label>
                      <input 
                        type="text" 
                        value={pmTestRef} 
                        onChange={(e) => setPmTestRef(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Monto Bs.</label>
                      <input 
                        type="text" 
                        value={pmTestMonto} 
                        onChange={(e) => setPmTestMonto(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono text-slate-800 font-bold"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] text-slate-400">
                      Ej: Recibiste Bs {pmTestMonto} de {pmTestPhone} Ref: {pmTestRef}
                    </span>
                    <button
                      type="button"
                      disabled={pmTestingSms}
                      onClick={handleTestSmsWebhook}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{pmTestingSms ? 'Enviando...' : 'Simular Notificación'}</span>
                    </button>
                  </div>

                  {pmTestResult && (
                    <div className={`p-3 rounded-xl text-xs font-mono border ${
                      pmTestResult.success ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}>
                      {pmTestResult.success ? (
                        <div className="space-y-1">
                          <strong className="text-emerald-900 block font-sans">✓ Notificación Procesada con Éxito:</strong>
                          <div>Referencia guardada: <span className="font-bold">{pmTestResult.parsed?.referencia}</span></div>
                          <div>Monto registrado: <span className="font-bold">Bs. {pmTestResult.parsed?.monto_ves}</span></div>
                        </div>
                      ) : (
                        <div>Error: {JSON.stringify(pmTestResult)}</div>
                      )}
                    </div>
                  )}

                </div>

                {/* CARD 5: CONSOLA DE AUDITORÍA (LOGS EN VIVO) */}
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 shadow-sm space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="text-[10.5px] font-mono font-bold text-slate-400 flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                      Registro de Eventos del Túnel (Logs Silenciosos)
                    </span>
                    <span className="text-[9.5px] font-mono text-emerald-400">Daemon en Vivo</span>
                  </div>

                  <div className="h-28 overflow-y-auto font-mono text-[10px] text-slate-300 space-y-1 bg-black/50 p-2.5 rounded-lg">
                    {pmTunnelStatus.logs && pmTunnelStatus.logs.length > 0 ? (
                      pmTunnelStatus.logs.map((log: string, idx: number) => (
                        <div key={idx} className="whitespace-pre-wrap leading-tight text-slate-400">
                          {log}
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-600 italic">No hay registros recientes. Inicie el túnel para ver la actividad.</div>
                    )}
                  </div>
                </div>

              </div>

            </div>
          </div>
        )}

          </div>
        )}

        {/* TAB 6B: INTEGRACIÓN CASHEA (MULTI-COMERCIO) */}
        {activeTab === 'cashea' && isAdmin && (
          <IntegracionCasheaTab />
        )}

        {/* TAB 7: DIAGNÓSTICO Y SISTEMA (SOLO ADMINISTRADOR) */}
        {activeTab === 'diagnostico' && isAdmin && (
          <DiagnosticoSistemaTab
            authToken={diagAuthToken}
            onLock={() => {
              setDiagAuthToken('');
              setActiveTab('empresa');
            }}
          />
        )}

      </div>

      {/* USER MODAL FORM (SPACIOUS 2-COLUMN LAYOUT WITH BATCH ACTIONS) */}
      {showUserModal && (
        <div className="fixed inset-0 bg-slate-955/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 text-left font-sans animate-fade-in">
          <form 
            onSubmit={handleSaveUser} 
            className="bg-white border border-slate-200 rounded-2xl max-w-6xl w-full overflow-hidden shadow-2xl flex flex-col max-h-[94vh] text-slate-800"
          >
            {/* Header */}
            <div className="flex justify-between items-center bg-slate-50 border-b border-slate-200 px-6 py-4">
              <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                <Users className="w-5 h-5 text-emerald-600" />
                <span>{editingUser ? `MODIFICAR USUARIO: ${editingUser.usuario.toUpperCase()}` : 'REGISTRAR NUEVO USUARIO'}</span>
              </h3>
              <button 
                type="button" 
                onClick={() => setShowUserModal(false)} 
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {errorMsg && (
              <div className="mx-6 mt-4 bg-rose-50 border border-rose-200 text-rose-700 px-4 py-2.5 rounded-lg text-xs font-sans">
                {errorMsg}
              </div>
            )}

            {/* 2-Column Body Content */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 p-6 overflow-y-auto flex-1">
              
              {/* LEFT COLUMN: User Form Inputs + Quick Matrix Actions + Special Permissions */}
              <div className="lg:col-span-5 space-y-4 border-b lg:border-b-0 lg:border-r border-slate-200 pb-4 lg:pb-0 lg:pr-6">
                
                {/* Inputs */}
                <div className="space-y-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1 mb-1 font-sans uppercase whitespace-nowrap h-5">
                      <span>Usuario (Login)</span>
                      <span className="text-red-500 font-black inline">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      disabled={!!editingUser}
                      placeholder="ej. pedro.perez"
                      autoComplete="off"
                      value={userForm.usuario}
                      onChange={(e) => {
                        const cleanVal = e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '');
                        setUserForm(prev => ({ ...prev, usuario: cleanVal }));
                      }}
                      className="w-full h-10 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs focus:bg-white focus:border-emerald-600 focus:outline-none font-mono disabled:bg-slate-100 disabled:text-slate-500 font-bold"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1 mb-1 font-sans uppercase whitespace-nowrap h-5">
                      <span>Nombre Completo</span>
                      <span className="text-red-500 font-black inline">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="ej. Pedro Pérez"
                      autoComplete="off"
                      value={userForm.nombre}
                      onChange={(e) => setUserForm(prev => ({ ...prev, nombre: e.target.value }))}
                      className="w-full h-10 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs focus:bg-white focus:border-emerald-600 focus:outline-none font-sans font-bold"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 items-end">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1 mb-1 font-sans uppercase whitespace-nowrap h-5">
                        <span>Contraseña / PIN</span>
                        <span className="text-red-500 font-black inline">*</span>
                      </label>
                      <input
                        type="password"
                        required={!editingUser}
                        placeholder={editingUser ? "Sin cambios" : "••••••••"}
                        autoComplete="new-password"
                        value={userForm.clave}
                        onChange={(e) => setUserForm(prev => ({ ...prev, clave: e.target.value.toLowerCase() }))}
                        className="w-full h-10 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs focus:bg-white focus:border-emerald-600 focus:outline-none font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 flex items-center mb-1 font-sans uppercase whitespace-nowrap h-5">
                        <span>Estado</span>
                      </label>
                      <select
                        value={userForm.estado}
                        onChange={(e) => setUserForm(prev => ({ ...prev, estado: e.target.value as any }))}
                        className="w-full h-10 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs focus:bg-white focus:border-emerald-600 focus:outline-none font-sans font-bold"
                      >
                        <option value="Activo">Activo</option>
                        <option value="Inactivo">Inactivo</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 flex items-center mb-1 font-sans uppercase whitespace-nowrap h-5">
                      <span>Perfil / Rol Base</span>
                    </label>
                    <select
                      value={userForm.rol?.toUpperCase()}
                      disabled={editingUser?.usuario?.toLowerCase() === 'admin'}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setUserForm(prev => ({ ...prev, rol: val }));
                        handleApplyRolePermissions(val);
                      }}
                      className="w-full h-10 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs focus:bg-white focus:border-emerald-600 focus:outline-none font-sans font-extrabold uppercase text-slate-800 disabled:bg-slate-100 disabled:text-slate-500 font-bold"
                    >
                      <option value="">Seleccione Rol Base...</option>
                      {(isAdmin && (editingUser?.usuario?.toLowerCase() === 'admin' || editingUser?.rol?.toUpperCase() === 'ADMINISTRADOR')) && (
                        <option value="ADMINISTRADOR">ADMINISTRADOR (SISTEMA - ÚNICO)</option>
                      )}
                      {roleList
                        .filter(r => r.nombre?.trim().toUpperCase() !== 'ADMINISTRADOR')
                        .map(r => (
                          <option key={r.id} value={r.nombre.toUpperCase()}>{r.nombre.toUpperCase()}</option>
                        ))
                      }
                    </select>
                  </div>
                </div>

                {/* BIOMETRIC FINGERPRINT ENROLLMENT (UP TO 4 FINGERS: THUMBS & INDEX) */}
                <div className="bg-gradient-to-br from-teal-50/70 via-emerald-50/40 to-slate-50 border border-teal-200/80 rounded-xl p-3.5 space-y-3 font-sans">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-teal-900 uppercase flex items-center gap-1.5">
                      <Fingerprint className="w-4 h-4 text-teal-600" />
                      <span>Huellas Dactilares del Operador (Hasta 4 Huellas)</span>
                    </span>
                    <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border ${
                      (userForm.huellas || []).length > 0
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}>
                      {(userForm.huellas || []).length} de 4 REGISTRADAS
                    </span>
                  </div>

                  <p className="text-[10px] text-slate-600 leading-tight">
                    Enrole los <strong>pulgares e índices</strong> del operador. Podrá iniciar sesión o autorizar transacciones colocando <strong>cualquiera de las huellas registradas</strong> en el sensor {biometricConfig.proveedor || 'Futronic FS88'}.
                  </p>

                  {/* 4 FINGER CARDS GRID */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {STANDARD_BIOMETRIC_FINGERS.map((finger) => {
                      const enrolled = (userForm.huellas || []).find(h => h.dedo === finger.id);
                      const isThisScanning = userBioScanning && activeScanningFinger === finger.id;

                      return (
                        <div
                          key={finger.id}
                          className={`p-2.5 rounded-xl border transition-all ${
                            enrolled
                              ? 'bg-white border-emerald-300 shadow-xs'
                              : 'bg-white/70 border-slate-200 hover:border-teal-200'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm">{finger.icon}</span>
                              <div>
                                <span className="text-[11px] font-bold text-slate-800 block leading-tight">
                                  {finger.label}
                                </span>
                                <span className="text-[9px] text-slate-400 font-medium">
                                  {finger.mano}
                                </span>
                              </div>
                            </div>
                            {enrolled ? (
                              <span className="bg-emerald-100 text-emerald-800 text-[8.5px] font-bold px-1.5 py-0.5 rounded-full border border-emerald-250 flex items-center gap-1">
                                <Check className="w-2.5 h-2.5 text-emerald-600" />
                                <span>{enrolled.fecha || 'Enrolada'}</span>
                              </span>
                            ) : (
                              <span className="bg-slate-100 text-slate-400 text-[8.5px] font-medium px-1.5 py-0.5 rounded-full">
                                Sin registrar
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 pt-1">
                            {enrolled ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleCaptureFingerprintSlot(finger.id)}
                                  disabled={userBioScanning}
                                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[10.5px] font-bold py-1.5 px-2 rounded-lg flex items-center justify-center gap-1 transition-all cursor-pointer shadow-xs"
                                  title={`Recapturar huella de ${finger.label}`}
                                >
                                  <Fingerprint className={`w-3 h-3 ${isThisScanning ? 'animate-pulse' : ''}`} />
                                  <span>{isThisScanning ? 'Escaneando...' : 'Recapturar'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFingerprintSlot(finger.id)}
                                  disabled={userBioScanning}
                                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10.5px] font-bold p-1.5 rounded-lg flex items-center justify-center transition-all cursor-pointer"
                                  title={`Eliminar huella de ${finger.label}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleCaptureFingerprintSlot(finger.id)}
                                  disabled={userBioScanning}
                                  className="flex-1 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-[10.5px] font-bold py-1.5 px-2 rounded-lg flex items-center justify-center gap-1 transition-all cursor-pointer shadow-xs"
                                  title={`Escanear y registrar ${finger.label}`}
                                >
                                  <Fingerprint className={`w-3 h-3 ${isThisScanning ? 'animate-pulse' : ''}`} />
                                  <span>{isThisScanning ? 'Escaneando...' : 'Capturar'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSimulateFingerprintSlot(finger.id)}
                                  disabled={userBioScanning}
                                  className="bg-slate-100 hover:bg-slate-200 text-slate-600 text-[9.5px] font-semibold py-1.5 px-2 rounded-lg transition-all cursor-pointer"
                                  title="Asignar plantilla de prueba simulada"
                                >
                                  <Sparkles className="w-3 h-3 text-slate-400" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {userBioFeedback && (
                    <div className={`p-2 rounded-lg text-[10.5px] font-mono ${
                      userBioFeedback.includes('✅')
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}>
                      {userBioFeedback}
                    </div>
                  )}
                </div>

                {/* ACCIONES RÁPIDAS DE MATRIZ (SELECCIONAR / DESSELECCIONAR TODO) */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <span className="text-[11px] font-extrabold text-slate-700 uppercase block flex items-center gap-1.5">
                    <CheckSquare className="w-4 h-4 text-emerald-600" />
                    <span>Acciones Rápidas de Matriz</span>
                  </span>
                  <p className="text-[10px] text-slate-500 leading-tight">
                    Marque o desmarque masivamente todas las casillas de este usuario.
                  </p>
                  
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSelectAllUserMatrix}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-xs font-bold font-sans transition-all flex items-center justify-center gap-1 shadow-sm"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      <span>Seleccionar Todo</span>
                    </button>
                    
                    <button
                      type="button"
                      onClick={handleDeselectAllUserMatrix}
                      className="bg-slate-200 hover:bg-slate-300 text-slate-700 px-3 py-2 rounded-lg text-xs font-bold font-sans transition-all flex items-center justify-center gap-1"
                    >
                      <Square className="w-3.5 h-3.5 text-slate-500" />
                      <span>Desseleccionar</span>
                    </button>
                  </div>
                </div>

                {/* PERMISOS ESPECIALES */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-700 uppercase block">
                      Permisos Especiales & Avanzados
                    </span>
                    {!isAdmin && (
                      <span className="text-[9.5px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-bold flex items-center gap-1">
                        <Lock className="w-2.5 h-2.5" /> Solo Admin puede modificar
                      </span>
                    )}
                  </div>

                  {/* 1. PRECIO COSTO TOGGLE */}
                  <div className="p-3 bg-amber-50/90 border border-amber-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <DollarSign className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Visualizar Precios de Costo (F2 Inventario)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Muestra la columna "P. Costo" y totales financieros en Inventario.
                        </span>
                      </div>
                    </div>

                    {userForm.rol?.toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-amber-100 border border-amber-300 text-amber-800 rounded font-bold text-[9.5px] uppercase">
                        Siempre Visible (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setUserForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currInv = nextPerms.inventario || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.inventario = {
                              ...currInv,
                              ver_costos: !currInv.ver_costos
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-amber-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {userForm.permisos?.inventario?.ver_costos ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Visible (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Oculto (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 2. GESTION DE CATEGORIAS TOGGLE */}
                  <div className="p-3 bg-emerald-50/90 border border-emerald-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Tag className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Gestión de Categorías (F2 Inventario)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite crear, renombrar y eliminar categorías del catálogo de productos.
                        </span>
                      </div>
                    </div>

                    {userForm.rol?.toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-emerald-100 border border-emerald-300 text-emerald-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setUserForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currInv = nextPerms.inventario || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.inventario = {
                              ...currInv,
                              categorias: !currInv.categorias
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-emerald-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {userForm.permisos?.inventario?.categorias ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 3. AJUSTES AVANZADOS DE STOCK TOGGLE */}
                  <div className="p-3 bg-purple-50/90 border border-purple-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Layers className="w-4 h-4 text-purple-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Ajuste Masivo & General de Stock (F2)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Habilita la Toma Física de Stock simultánea y Ajustes Generales de inventario.
                        </span>
                      </div>
                    </div>

                    {userForm.rol?.toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-purple-100 border border-purple-300 text-purple-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setUserForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currInv = nextPerms.inventario || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.inventario = {
                              ...currInv,
                              ajustes_avanzados: !currInv.ajustes_avanzados
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-purple-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {userForm.permisos?.inventario?.ajustes_avanzados ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 4. EMISION NO FISCAL TOGGLE */}
                  <div className="p-3 bg-blue-50/90 border border-blue-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <FileText className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Notas de Entrega / No Fiscal (F1 Caja)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite emitir comprobantes de venta no fiscales sin pasar por la impresora fiscal.
                        </span>
                      </div>
                    </div>

                    {userForm.rol?.toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-blue-100 border border-blue-300 text-blue-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setUserForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currCaja = nextPerms.caja || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.caja = {
                              ...currCaja,
                              emitir_no_fiscal: !currCaja.emitir_no_fiscal
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-blue-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {userForm.permisos?.caja?.emitir_no_fiscal ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 5. DESCUENTOS EN CAJA TOGGLE */}
                  <div className="p-3 bg-rose-50/90 border border-rose-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Percent className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Descuentos Manuales en Caja POS (F1)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite ingresar porcentaje de descuento (%) manual directo en la venta.
                        </span>
                      </div>
                    </div>

                    {userForm.rol?.toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-rose-100 border border-rose-300 text-rose-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setUserForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currCaja = nextPerms.caja || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.caja = {
                              ...currCaja,
                              aplicar_descuentos: !currCaja.aplicar_descuentos
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-rose-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {userForm.permisos?.caja?.aplicar_descuentos ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 6. HISTORIAL DE FACTURAS EN DEVOLUCIONES TOGGLE */}
                  <div className="p-3 bg-cyan-50/90 border border-cyan-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Calendar className="w-4 h-4 text-cyan-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Historial de Facturas / Devoluciones (F1)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite buscar y filtrar facturas por fecha y ver todos los turnos/cajeros.
                        </span>
                      </div>
                    </div>

                    {userForm.rol?.toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-cyan-100 border border-cyan-300 text-cyan-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setUserForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currCaja = nextPerms.caja || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.caja = {
                              ...currCaja,
                              ver_todas_facturas: !currCaja.ver_todas_facturas
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-cyan-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {userForm.permisos?.caja?.ver_todas_facturas ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Histórico Total (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Solo Turno Actual (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Permissions Matrix + Guide */}
              <div className="lg:col-span-7 space-y-4 pl-0 lg:pl-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold text-slate-800 block uppercase font-sans">
                    Matriz de Permisos Personalizados del Usuario
                  </label>
                  <span className="text-[10px] text-slate-500">
                    Haga clic en las columnas para marcar/desmarcar por acción
                  </span>
                </div>

                {/* Matrix Table */}
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-sm">
                  <table className="w-full text-left font-sans text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-250 text-slate-700 uppercase font-bold">
                        <th className="py-2.5 px-3 text-left">Módulo</th>
                        {ACCIONES_PERMISOS.map(act => {
                          const actionId = act.id as 'ver' | 'crear' | 'editar' | 'eliminar';
                          const isColAllChecked = MODULOS_PERMISOS.every(m => !!userForm.permisos[m.id]?.[actionId]);
                          return (
                            <th key={act.id} className="py-2.5 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => handleToggleColumnUserMatrix(actionId)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase transition-all ${
                                  isColAllChecked 
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    : 'bg-white hover:bg-slate-200 text-slate-700 border border-slate-300'
                                }`}
                                title={`Alternar columna ${act.label}`}
                              >
                                <span>{act.label}</span>
                                {isColAllChecked ? <CheckSquare className="w-3 h-3 text-emerald-600" /> : <Square className="w-3 h-3 text-slate-400" />}
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {MODULOS_PERMISOS.map(mod => (
                        <tr key={mod.id} className="border-b border-slate-100 hover:bg-slate-50/70 transition-colors">
                          <td className="py-2.5 px-3 font-bold text-slate-800 text-left">
                            {mod.label}
                          </td>
                          {ACCIONES_PERMISOS.map(act => {
                            const isUserAdmin = userForm.rol?.toUpperCase() === 'ADMINISTRADOR' || userForm.usuario?.toLowerCase() === 'admin';
                            const isChecked = isUserAdmin || !!userForm.permisos[mod.id]?.[act.id];
                            return (
                              <td key={act.id} className="py-2.5 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isUserAdmin) {
                                      showAlert('Este usuario cuenta con Rol ADMINISTRADOR y posee Control Total permanente. Sus privilegios no pueden ser reducidos.', 'Usuario Protegido', 'warning');
                                      return;
                                    }
                                    setUserForm(prev => {
                                      const nextPerms = { ...prev.permisos };
                                      const currentModPerms = nextPerms[mod.id] || { ver: false, crear: false, editar: false, eliminar: false };
                                      nextPerms[mod.id] = {
                                        ...currentModPerms,
                                        [act.id]: !currentModPerms[act.id]
                                      };
                                      return { ...prev, permisos: nextPerms };
                                    });
                                  }}
                                  className={`inline-flex items-center justify-center p-1.5 rounded-lg transition-all ${
                                    isUserAdmin 
                                      ? 'text-emerald-600 opacity-90 cursor-not-allowed' 
                                      : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50'
                                  }`}
                                  title={isUserAdmin ? 'Permiso permanente (Control Total Admin)' : 'Alternar permiso'}
                                >
                                  {isChecked ? (
                                    <CheckSquare className="w-4 h-4 text-emerald-600" />
                                  ) : (
                                    <Square className="w-4 h-4 text-slate-300" />
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Interactive Operations Guide */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs leading-relaxed text-slate-700 space-y-2 font-sans">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2 gap-2">
                    <span className="font-extrabold text-slate-800 uppercase text-[10.5px] flex items-center gap-1.5">
                      💡 Guía de Operaciones por Módulo:
                    </span>
                    <div className="flex gap-1 overflow-x-auto">
                      {MODULOS_PERMISOS.map(m => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setActiveGuideModule(m.id)}
                          className={`px-2 py-0.5 rounded font-mono font-bold text-[9px] transition-all cursor-pointer ${
                            activeGuideModule === m.id
                              ? 'bg-slate-800 text-white shadow-xs'
                              : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-250'
                          }`}
                        >
                          {m.id.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(() => {
                    const guide = MODULE_GUIDES_MAP[activeGuideModule] || MODULE_GUIDES_MAP.inventario;
                    return (
                      <div className="space-y-1">
                        <span className="font-extrabold text-slate-800 block text-[10px] uppercase font-mono">
                          📌 {guide.title}
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-white p-2.5 rounded-lg border border-slate-200 text-slate-700 text-[11px]">
                          <div><strong className="text-sky-700">Ver:</strong> {guide.ver}</div>
                          <div><strong className="text-emerald-700">Crear:</strong> {guide.crear}</div>
                          <div><strong className="text-amber-700">Editar:</strong> {guide.editar}</div>
                          <div><strong className="text-rose-700">Eliminar:</strong> {guide.eliminar}</div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex justify-end items-center gap-3 bg-slate-50 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 rounded-xl font-bold font-sans text-xs transition-all"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-7 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-black font-sans text-xs uppercase shadow-md transition-all"
              >
                Guardar Usuario
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ROLE MODAL FORM (SPACIOUS 2-COLUMN LAYOUT WITH BATCH ACTIONS) */}
      {showRoleModal && (
        <div className="fixed inset-0 bg-slate-955/80 backdrop-blur-sm flex items-center justify-center p-4 z-50 text-left font-sans animate-fade-in">
          <form 
            onSubmit={handleSaveRole} 
            className="bg-white border border-slate-200 rounded-2xl max-w-5xl w-full overflow-hidden shadow-2xl flex flex-col max-h-[92vh] text-slate-800"
          >
            {/* Header */}
            <div className="flex justify-between items-center bg-slate-50 border-b border-slate-200 px-6 py-4">
              <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-emerald-600" />
                <span>{editingRole ? `MODIFICAR PERFIL: ${editingRole.nombre.toUpperCase()}` : 'REGISTRAR NUEVO PERFIL DE ROL'}</span>
              </h3>
              <button 
                type="button" 
                onClick={() => setShowRoleModal(false)} 
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {errorMsg && (
              <div className="mx-6 mt-4 bg-rose-50 border border-rose-200 text-rose-700 px-4 py-2.5 rounded-lg text-xs font-sans">
                {errorMsg}
              </div>
            )}

            {/* 2-Column Body Content */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 p-6 overflow-y-auto flex-1">
              
              {/* LEFT COLUMN: Role Name + Quick Matrix Actions + Special Permissions */}
              <div className="lg:col-span-4 space-y-4 border-b lg:border-b-0 lg:border-r border-slate-200 pb-4 lg:pb-0 lg:pr-5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1 font-sans uppercase">
                    Nombre del Rol / Perfil <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    disabled={editingRole?.nombre?.trim().toUpperCase() === 'ADMINISTRADOR'}
                    placeholder="Ej. CAJERO, SUPERVISOR, VENDEDOR"
                    autoComplete="off"
                    value={roleForm.nombre}
                    onChange={(e) => setRoleForm(prev => ({ ...prev, nombre: e.target.value.toUpperCase() }))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-xs focus:bg-white focus:border-emerald-600 focus:outline-none font-sans font-bold disabled:bg-slate-100 disabled:text-slate-500 uppercase"
                  />
                </div>

                {/* ACCIONES RÁPIDAS DE MATRIZ (SELECCIONAR / DESSELECCIONAR TODO) */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <span className="text-[11px] font-extrabold text-slate-700 uppercase block flex items-center gap-1.5">
                    <CheckSquare className="w-4 h-4 text-emerald-600" />
                    <span>Acciones Rápidas de Matriz</span>
                  </span>
                  <p className="text-[10px] text-slate-500 leading-tight">
                    Marque o desmarque masivamente todas las casillas de verificación de permisos con un solo clic.
                  </p>
                  
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSelectAllRoleMatrix}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-xs font-bold font-sans transition-all flex items-center justify-center gap-1 shadow-sm"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      <span>Seleccionar Todo</span>
                    </button>
                    
                    <button
                      type="button"
                      onClick={handleDeselectAllRoleMatrix}
                      className="bg-slate-200 hover:bg-slate-300 text-slate-700 px-3 py-2 rounded-lg text-xs font-bold font-sans transition-all flex items-center justify-center gap-1"
                    >
                      <Square className="w-3.5 h-3.5 text-slate-500" />
                      <span>Desseleccionar</span>
                    </button>
                  </div>
                </div>

                {/* PERMISOS ESPECIALES EN PERFIL */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-700 uppercase block">
                      Permisos Especiales del Perfil
                    </span>
                    {!isAdmin && (
                      <span className="text-[9.5px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-bold flex items-center gap-1">
                        <Lock className="w-2.5 h-2.5" /> Solo Admin puede modificar
                      </span>
                    )}
                  </div>

                  {/* 1. PRECIO COSTO TOGGLE */}
                  <div className="p-3 bg-amber-50/90 border border-amber-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <DollarSign className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Visualizar Precios de Costo (F2 Inventario)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Muestra la columna "P. Costo" y totales financieros.
                        </span>
                      </div>
                    </div>

                    {roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-amber-100 border border-amber-300 text-amber-800 rounded font-bold text-[9.5px] uppercase">
                        Siempre Visible (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setRoleForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currInv = nextPerms.inventario || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.inventario = {
                              ...currInv,
                              ver_costos: !currInv.ver_costos
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-amber-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {roleForm.permisos?.inventario?.ver_costos ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Visible (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Oculto (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 2. GESTION DE CATEGORIAS TOGGLE */}
                  <div className="p-3 bg-emerald-50/90 border border-emerald-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Tag className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Gestión de Categorías (F2 Inventario)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite crear, renombrar y eliminar categorías del catálogo de productos.
                        </span>
                      </div>
                    </div>

                    {roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-emerald-100 border border-emerald-300 text-emerald-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setRoleForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currInv = nextPerms.inventario || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.inventario = {
                              ...currInv,
                              categorias: !currInv.categorias
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-emerald-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {roleForm.permisos?.inventario?.categorias ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 3. AJUSTES AVANZADOS DE STOCK TOGGLE */}
                  <div className="p-3 bg-purple-50/90 border border-purple-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Layers className="w-4 h-4 text-purple-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Ajuste Masivo & General de Stock (F2)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Habilita la Toma Física de Stock simultánea y Ajustes Generales de inventario.
                        </span>
                      </div>
                    </div>

                    {roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-purple-100 border border-purple-300 text-purple-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setRoleForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currInv = nextPerms.inventario || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.inventario = {
                              ...currInv,
                              ajustes_avanzados: !currInv.ajustes_avanzados
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-purple-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {roleForm.permisos?.inventario?.ajustes_avanzados ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 4. EMISION NO FISCAL TOGGLE */}
                  <div className="p-3 bg-blue-50/90 border border-blue-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <FileText className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Notas de Entrega / No Fiscal (F1 Caja)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite emitir comprobantes no fiscales sin pasar por la impresora fiscal.
                        </span>
                      </div>
                    </div>

                    {roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-blue-100 border border-blue-300 text-blue-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setRoleForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currCaja = nextPerms.caja || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.caja = {
                              ...currCaja,
                              emitir_no_fiscal: !currCaja.emitir_no_fiscal
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-blue-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {roleForm.permisos?.caja?.emitir_no_fiscal ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 5. DESCUENTOS EN CAJA TOGGLE */}
                  <div className="p-3 bg-rose-50/90 border border-rose-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Percent className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Descuentos Manuales en Caja POS (F1)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite ingresar porcentaje de descuento (%) manual directo en la venta.
                        </span>
                      </div>
                    </div>

                    {roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-rose-100 border border-rose-300 text-rose-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setRoleForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currCaja = nextPerms.caja || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.caja = {
                              ...currCaja,
                              aplicar_descuentos: !currCaja.aplicar_descuentos
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-rose-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {roleForm.permisos?.caja?.aplicar_descuentos ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Habilitado (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Bloqueado (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 6. HISTORIAL DE FACTURAS EN DEVOLUCIONES TOGGLE */}
                  <div className="p-3 bg-cyan-50/90 border border-cyan-250 rounded-xl space-y-2 font-sans">
                    <div className="flex items-start gap-2">
                      <Calendar className="w-4 h-4 text-cyan-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 text-[11px] block">
                          Historial de Facturas / Devoluciones (F1)
                        </span>
                        <span className="text-[10px] text-slate-600 block leading-tight mt-0.5">
                          Permite buscar y filtrar facturas por fecha y ver todos los turnos/cajeros.
                        </span>
                      </div>
                    </div>

                    {roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR' ? (
                      <span className="inline-block px-2.5 py-1 bg-cyan-100 border border-cyan-300 text-cyan-800 rounded font-bold text-[9.5px] uppercase">
                        Autorizado (Admin)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => {
                          setRoleForm(prev => {
                            const nextPerms = { ...prev.permisos };
                            const currCaja = nextPerms.caja || { ver: false, crear: false, editar: false, eliminar: false };
                            nextPerms.caja = {
                              ...currCaja,
                              ver_todas_facturas: !currCaja.ver_todas_facturas
                            };
                            return { ...prev, permisos: nextPerms };
                          });
                        }}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border transition-all font-bold text-xs ${
                          !isAdmin ? 'bg-slate-100 border-slate-250 text-slate-400 cursor-not-allowed' :
                          'bg-white border-slate-300 hover:border-cyan-500 text-slate-700 shadow-2xs cursor-pointer'
                        }`}
                      >
                        {roleForm.permisos?.caja?.ver_todas_facturas ? (
                          <span className="flex items-center gap-1 text-emerald-700">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> Histórico Total (Permitido)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-500">
                            <Square className="w-3.5 h-3.5 text-slate-400" /> Solo Turno Actual (Denegado)
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Permissions Matrix + Guide */}
              <div className="lg:col-span-8 space-y-4">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold text-slate-800 block uppercase font-sans">
                    Matriz de Permisos del Perfil
                  </label>
                  <span className="text-[10px] text-slate-500">
                    Haga clic en las columnas para marcar/desmarcar por acción
                  </span>
                </div>

                {/* Matrix Table */}
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-sm">
                  <table className="w-full text-left font-sans text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-250 text-slate-700 uppercase font-bold">
                        <th className="py-2.5 px-3 text-left">Módulo</th>
                        {ACCIONES_PERMISOS.map(act => {
                          const actionId = act.id as 'ver' | 'crear' | 'editar' | 'eliminar';
                          const isColAllChecked = MODULOS_PERMISOS.every(m => !!roleForm.permisos[m.id]?.[actionId]);
                          return (
                            <th key={act.id} className="py-2.5 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => handleToggleColumnRoleMatrix(actionId)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase transition-all ${
                                  isColAllChecked 
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    : 'bg-white hover:bg-slate-200 text-slate-700 border border-slate-300'
                                }`}
                                title={`Alternar columna ${act.label}`}
                              >
                                <span>{act.label}</span>
                                {isColAllChecked ? <CheckSquare className="w-3 h-3 text-emerald-600" /> : <Square className="w-3 h-3 text-slate-400" />}
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {MODULOS_PERMISOS.map(mod => (
                        <tr key={mod.id} className="border-b border-slate-100 hover:bg-slate-50/70 transition-colors">
                          <td className="py-2.5 px-3 font-bold text-slate-800 text-left">
                            {mod.label}
                          </td>
                          {ACCIONES_PERMISOS.map(act => {
                            const isRoleAdmin = roleForm.nombre?.trim().toUpperCase() === 'ADMINISTRADOR';
                            const isChecked = isRoleAdmin || !!roleForm.permisos[mod.id]?.[act.id];
                            return (
                              <td key={act.id} className="py-2.5 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isRoleAdmin) {
                                      showAlert('El perfil ADMINISTRADOR cuenta con Control Total permanente sobre todas las funciones del sistema. Sus privilegios no pueden ser reducidos.', 'Perfil Protegido', 'warning');
                                      return;
                                    }
                                    setRoleForm(prev => {
                                      const nextPerms = { ...prev.permisos };
                                      const currentModPerms = nextPerms[mod.id] || { ver: false, crear: false, editar: false, eliminar: false };
                                      nextPerms[mod.id] = {
                                        ...currentModPerms,
                                        [act.id]: !currentModPerms[act.id]
                                      };
                                      return { ...prev, permisos: nextPerms };
                                    });
                                  }}
                                  className={`inline-flex items-center justify-center p-1.5 rounded-lg transition-all ${
                                    isRoleAdmin 
                                      ? 'text-emerald-600 opacity-90 cursor-not-allowed' 
                                      : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50'
                                  }`}
                                  title={isRoleAdmin ? 'Permiso permanente (Control Total Admin)' : 'Alternar permiso'}
                                >
                                  {isChecked ? (
                                    <CheckSquare className="w-4 h-4 text-emerald-600" />
                                  ) : (
                                    <Square className="w-4 h-4 text-slate-300" />
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Interactive Operations Guide */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs leading-relaxed text-slate-700 space-y-2 font-sans">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2 gap-2">
                    <span className="font-extrabold text-slate-800 uppercase text-[10.5px] flex items-center gap-1.5">
                      💡 Guía de Operaciones por Módulo:
                    </span>
                    <div className="flex gap-1 overflow-x-auto">
                      {MODULOS_PERMISOS.map(m => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setActiveGuideModule(m.id)}
                          className={`px-2 py-0.5 rounded font-mono font-bold text-[9px] transition-all cursor-pointer ${
                            activeGuideModule === m.id
                              ? 'bg-slate-800 text-white shadow-xs'
                              : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-250'
                          }`}
                        >
                          {m.id.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(() => {
                    const guide = MODULE_GUIDES_MAP[activeGuideModule] || MODULE_GUIDES_MAP.inventario;
                    return (
                      <div className="space-y-1">
                        <span className="font-extrabold text-slate-800 block text-[10px] uppercase font-mono">
                          📌 {guide.title}
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-white p-2.5 rounded-lg border border-slate-200 text-slate-700 text-[11px]">
                          <div><strong className="text-sky-700">Ver:</strong> {guide.ver}</div>
                          <div><strong className="text-emerald-700">Crear:</strong> {guide.crear}</div>
                          <div><strong className="text-amber-700">Editar:</strong> {guide.editar}</div>
                          <div><strong className="text-rose-700">Eliminar:</strong> {guide.eliminar}</div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex justify-end items-center gap-3 bg-slate-50 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowRoleModal(false)}
                className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 rounded-xl font-bold font-sans text-xs transition-all"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-7 py-2.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-black font-sans text-xs uppercase shadow-md transition-all"
              >
                Guardar Perfil
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MASTER PASS MODAL FOR DATABASE & DIAGNOSTICS ACCESS */}
      <MasterPassModal
        isOpen={showMasterPassModal}
        onClose={() => setShowMasterPassModal(false)}
        onSuccess={(token) => {
          setShowMasterPassModal(false);
          if (masterPassTarget === 'diagnostico') {
            setDiagAuthToken(token || 'verified');
            setActiveTab('diagnostico');
          } else {
            setDbUnlocked(true);
            setActiveTab('db');
          }
        }}
      />

    </div>
  );
}
