import { useState, useEffect, useRef, useMemo } from 'react';
import { Shield, Network, Eye, EyeOff, ShieldCheck, Headphones, MessageCircle, Mail, Copy, Check, ExternalLink, X, LifeBuoy, Fingerprint } from 'lucide-react';
import { User, CompanyConfig } from '../types';
import { useDialog } from '../hooks/useDialog';
import { getApiBaseUrl } from '../utils';
import { APP_VERSION } from '../version';
import { checkBiometricReaderStatus, captureBiometricFingerprint, matchFingerprintAgainstUsers } from '../biometricHelper';

interface LoginTerminalProps {
  onLoginSuccess: (user: User) => void;
  systemUsers: User[];
  companyConfig: CompanyConfig;
  sessionNotice?: string;
  onOpenLicenseModal?: () => void;
}

export default function LoginTerminal({ onLoginSuccess, systemUsers, companyConfig, sessionNotice, onOpenLicenseModal }: LoginTerminalProps) {
  const { showAlert } = useDialog();
  const usernameInputRef = useRef<HTMLInputElement>(null);
  
  // Detección de entorno: Acceso directo Desktop vs Navegador Web estándar
  const isDesktopMode = new URLSearchParams(window.location.search).get('mode') === 'desktop' || 
    window.navigator.userAgent.includes('Electron') || 
    window.matchMedia('(display-mode: standalone)').matches;

  const [showConfig, setShowConfig] = useState(false);
  const [clickCount, setClickCount] = useState(0);
  const [serverIP, setServerIP] = useState(() => {
    const browserHost = window.location.hostname;
    const isLocalHost = browserHost === 'localhost' || browserHost === '127.0.0.1';
    if (!isLocalHost) return browserHost;
    const saved = (localStorage.getItem('pos_lan_ip') || '').trim();
    if (saved && saved !== '127.0.0.1' && saved.toLowerCase() !== 'localhost') return saved;
    return '';
  });
  const [serverPort, setServerPort] = useState(() => {
    const saved = localStorage.getItem('pos_lan_port');
    return saved || '5000';
  });
  const [dbMode, setDbMode] = useState(() => {
    const saved = localStorage.getItem('pos_db_mode');
    return saved || 'local';
  });
  const [terminalNameState, setTerminalNameState] = useState(() => {
    const saved = localStorage.getItem('pos_terminal_name');
    return saved || 'CAJA_01';
  });

  // Mantener los campos del panel de red sincronizados cuando se restaura configuración desde disco
  useEffect(() => {
    const syncLanInputsFromStorage = () => {
      const browserHost = window.location.hostname;
      const isLocalHost = browserHost === 'localhost' || browserHost === '127.0.0.1';
      const savedMode = localStorage.getItem('pos_db_mode') || (isLocalHost ? 'local' : 'remote');
      const savedIp = (localStorage.getItem('pos_lan_ip') || '').trim();
      const savedPort = localStorage.getItem('pos_lan_port') || '5000';
      const savedTerm = localStorage.getItem('pos_terminal_name') || 'CAJA_01';

      setDbMode(savedMode);
      setServerPort(savedPort);
      setTerminalNameState(savedTerm);
      if (!isLocalHost) {
        setServerIP(browserHost);
      } else if (savedIp && savedIp !== '127.0.0.1' && savedIp.toLowerCase() !== 'localhost') {
        setServerIP(savedIp);
      }
    };
    window.addEventListener('pos_terminal_changed', syncLanInputsFromStorage);
    if (showConfig) {
      syncLanInputsFromStorage();
    }
    return () => window.removeEventListener('pos_terminal_changed', syncLanInputsFromStorage);
  }, [showConfig]);
  
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [copiedType, setCopiedType] = useState<'whatsapp' | 'email' | null>(null);

  // Biometric Fingerprint states (Futronic FS88 & Multi-Vendor)
  const bioConfig = useMemo(() => {
    if (companyConfig?.biometrico) return companyConfig.biometrico;
    try {
      const saved = localStorage.getItem('pos_biometric_config');
      return saved ? JSON.parse(saved) : undefined;
    } catch (_) { return undefined; }
  }, [JSON.stringify(companyConfig?.biometrico)]);

  const [bioStatus, setBioStatus] = useState<{ available: boolean; online: boolean; device: string; message: string }>({
    available: false,
    online: false,
    device: 'Futronic FS88 USB',
    message: 'Lector biométrico no detectado'
  });
  const [isBioScanning, setIsBioScanning] = useState(false);
  const [bioFeedback, setBioFeedback] = useState('');
  const [isBioIdle, setIsBioIdle] = useState(false);

  const isAutoWatchingRef = useRef(false);
  const isMountedRef = useRef(true);
  const loginCompletedRef = useRef(false);
  const lastBioActivityTimeRef = useRef<number>(Date.now());

  // Auto-scan Live Touch Watcher: listens for finger touch on sensor without needing to click the button
  const startLiveBiometricWatcher = async () => {
    if (isAutoWatchingRef.current) return;
    isAutoWatchingRef.current = true;
    setIsBioIdle(false);
    lastBioActivityTimeRef.current = Date.now();

    // Small initial delay so inputs can focus smoothly first
    await new Promise(r => setTimeout(r, 600));

    while (isMountedRef.current && !loginCompletedRef.current) {
      // Regla de inactividad: si transcurren 2 minutos (120 seg) sin colocar huella ni usar la PC, apagar el LED y entrar en reposo
      if (Date.now() - lastBioActivityTimeRef.current >= 120000) {
        setIsBioIdle(true);
        setBioFeedback('💤 Lector en reposo por inactividad (2 min). Mueva el mouse, presione una tecla o haga clic para reactivar.');
        break;
      }

      let scanSuccess = false;
      try {
        setBioFeedback('🟢 LED encendido: Coloque su huella en el sensor...');
        const result = await captureBiometricFingerprint(bioConfig, 15000);
        scanSuccess = !!result.success;

        if (!isMountedRef.current || loginCompletedRef.current) break;

        if (result.success && result.template) {
          lastBioActivityTimeRef.current = Date.now();
          setBioFeedback('🔍 Verificando identidad biométrica...');

          // Match against enrolled users (1:1 if username field is populated, 1:N with collision margin guard if empty)
          const matchedLocal = matchFingerprintAgainstUsers(result.template, systemUsers, username);

          if (matchedLocal.error && !matchedLocal.user) {
            setErrorMsg(matchedLocal.error);
            setBioFeedback('');
            await new Promise(r => setTimeout(r, 2000));
            continue;
          }

          // Call backend with verified credentials
          const terminalSaved = localStorage.getItem('pos_terminal_name') || 'LOCAL';
          try {
            const res = await fetch(`${getApiBaseUrl()}/users/login-biometric`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                template: result.template,
                matchedUserId: matchedLocal.user?.id,
                username: username?.trim() || matchedLocal.user?.usuario,
                terminal: terminalSaved
              })
            });

            if (res.ok) {
              const data = await res.json();
              if (data.success && data.user) {
                loginCompletedRef.current = true;
                setBioFeedback(`✅ Bienvenido, ${data.user.nombre || data.user.usuario}`);
                onLoginSuccess(data.user);
                break;
              }
            } else {
              const errData = await res.json().catch(() => ({}));
              if (errData.message) {
                setErrorMsg(errData.message);
                setBioFeedback('');
                await new Promise(r => setTimeout(r, 2000));
                continue;
              }
            }
          } catch (backendErr) {
            console.warn('Backend login-biometric unreachable, testing local match:', backendErr);
          }

          // Fallback to local match if server was unreachable
          if (matchedLocal.user && !loginCompletedRef.current) {
            if (matchedLocal.user.estado === 'Inactivo') {
              setErrorMsg('Su usuario se encuentra inactivo. Consulte al Administrador.');
              setBioFeedback('');
            } else {
              loginCompletedRef.current = true;
              setBioFeedback(`✅ Bienvenido, ${matchedLocal.user.nombre || matchedLocal.user.usuario}`);
              onLoginSuccess(matchedLocal.user);
              break;
            }
          } else if (!loginCompletedRef.current) {
            setErrorMsg(matchedLocal.error || 'Huella no reconocida en el sistema. Intente de nuevo o use su clave.');
            setBioFeedback('');
          }
        }
      } catch (_) {
        // Sensor timeout pass, continue
      }

      // Rest between sensing passes (fast if success, backoff if sensor offline/timeout)
      const restMs = scanSuccess ? 300 : 2500;
      if (isMountedRef.current && !loginCompletedRef.current) {
        await new Promise(r => setTimeout(r, restMs));
      }
    }

    isAutoWatchingRef.current = false;
  };

  // Reactivación automática al detectar presencia/actividad del usuario en la terminal
  useEffect(() => {
    const handlePresence = () => {
      lastBioActivityTimeRef.current = Date.now();
      if (isBioIdle && !loginCompletedRef.current && bioConfig?.habilitado && bioConfig?.autoEscanearEnLogin !== false) {
        setIsBioIdle(false);
        setBioFeedback('');
        startLiveBiometricWatcher();
      }
    };

    window.addEventListener('mousemove', handlePresence);
    window.addEventListener('keydown', handlePresence);
    window.addEventListener('pointerdown', handlePresence);

    return () => {
      window.removeEventListener('mousemove', handlePresence);
      window.removeEventListener('keydown', handlePresence);
      window.removeEventListener('pointerdown', handlePresence);
    };
  }, [isBioIdle, bioConfig]);

  // Silent non-blocking probe of local biometric reader on terminal mount (runs ONCE on mount)
  useEffect(() => {
    isMountedRef.current = true;
    loginCompletedRef.current = false;

    const probeBiometrics = async () => {
      // Si el comercio no tiene habilitado el lector biométrico, no consultar hardware ni activar escáner
      if (!bioConfig?.habilitado) {
        setBioStatus({
          available: false,
          online: false,
          device: 'Futronic FS88 USB',
          message: 'Autenticación biométrica desactivada.'
        });
        return;
      }

      try {
        const res = await checkBiometricReaderStatus(bioConfig, false);
        if (isMountedRef.current) {
          setBioStatus(res);
          if (res.online && bioConfig?.habilitado && bioConfig?.autoEscanearEnLogin !== false) {
            setErrorMsg(prev => (prev.includes('lector') || prev.includes('huella') ? '' : prev));
            startLiveBiometricWatcher();
          }
        }
      } catch (_) {
        // Fails silently, absolutely zero impact on normal startup
      }
    };
    probeBiometrics();
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleCopy = (text: string, type: 'whatsapp' | 'email') => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
    }
    setCopiedType(type);
    setTimeout(() => setCopiedType(null), 2500);
  };

  const renderSupportModal = () => {
    if (!showSupportModal) return null;
    return (
      <div 
        className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200 font-sans"
        onClick={() => setShowSupportModal(false)}
      >
        <div 
          className="bg-gradient-to-b from-[#0f3562] to-[#071c35] border border-blue-400/40 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 text-white font-sans relative overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Decorative glowing background gradients */}
          <div className="absolute -top-12 -right-12 w-40 h-40 bg-blue-500/20 rounded-full blur-3xl pointer-events-none"></div>
          <div className="absolute -bottom-12 -left-12 w-40 h-40 bg-emerald-500/20 rounded-full blur-3xl pointer-events-none"></div>

          {/* Header */}
          <div className="flex items-start justify-between border-b border-white/10 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/30 flex-shrink-0">
                <Headphones className="w-6 h-6 text-white" />
              </div>
              <div>
                <h3 className="text-base font-black text-white tracking-wide">Centro de Asistencia y Soporte</h3>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                  <span className="text-[11px] text-emerald-300 font-semibold">Atención y Asesoría Técnica</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowSupportModal(false)}
              className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed">
            ¿Requieres asistencia técnica, configuración de red, soporte o activación de licencia? Comunícate directamente con nuestro desarrollador:
          </p>

          {/* Contact Cards */}
          <div className="space-y-3">
            {/* WhatsApp Card */}
            <div className="bg-slate-900/70 border border-emerald-500/40 rounded-xl p-3.5 flex items-center justify-between gap-3 hover:border-emerald-400 transition-all shadow-md group">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 flex-shrink-0 group-hover:scale-105 transition-transform">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider">WhatsApp Soporte</div>
                  <div className="text-sm font-mono font-black text-white tracking-wide truncate">0424-2042877</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy('04242042877', 'whatsapp')}
                  className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white text-xs font-semibold transition-all border border-white/10 flex items-center gap-1 cursor-pointer"
                  title="Copiar número"
                >
                  {copiedType === 'whatsapp' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <a
                  href="https://wa.me/584242042877?text=Hola%20Anderson,%20solicito%20asistencia%20técnica%20con%20el%20Sistema%20WinterPos."
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow-md shadow-emerald-900/40 flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Chatear</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            {/* Email Card */}
            <div className="bg-slate-900/70 border border-sky-500/40 rounded-xl p-3.5 flex items-center justify-between gap-3 hover:border-sky-400 transition-all shadow-md group">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-sky-400 flex-shrink-0 group-hover:scale-105 transition-transform">
                  <Mail className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] text-sky-400 font-bold uppercase tracking-wider">Correo Electrónico</div>
                  <div className="text-xs font-mono font-bold text-white tracking-tight truncate">andersonangellaguna@gmail.com</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy('andersonangellaguna@gmail.com', 'email')}
                  className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white text-xs font-semibold transition-all border border-white/10 flex items-center gap-1 cursor-pointer"
                  title="Copiar correo"
                >
                  {copiedType === 'email' ? <Check className="w-3.5 h-3.5 text-sky-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <a
                  href="mailto:andersonangellaguna@gmail.com?subject=Soporte%20Técnico%20WinterPos"
                  className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-all shadow-md shadow-sky-900/40 flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Escribir</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>

          {/* Footer info */}
          <div className="pt-2 border-t border-white/10 flex items-center justify-between text-[10px] text-slate-400 font-medium">
            <span>Desarrollado y Asistido por <strong className="text-yellow-400 font-bold">Anderson Laguna</strong></span>
            <span className="text-emerald-300 font-semibold flex items-center gap-1">
              <LifeBuoy className="w-3 h-3 text-emerald-400" /> WinterPos AL
            </span>
          </div>
        </div>
      </div>
    );
  };
  const [isTestingConnection, setIsTestingConnection] = useState(false);

  // Auto-focus username input on load, refresh, or window focus
  useEffect(() => {
    const focusInput = () => {
      if (!showConfig) {
        usernameInputRef.current?.focus();
      }
    };

    const timer = setTimeout(focusInput, 100);
    window.addEventListener('focus', focusInput);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', focusInput);
    };
  }, [showConfig]);

  // Forzar tamaño compacto nativo y centrado cuando se ejecuta en modo desktop app
  useEffect(() => {
    if (isDesktopMode) {
      try {
        const targetW = 840;
        const targetH = 520;
        window.resizeTo(targetW, targetH);
        const screenW = window.screen.availWidth || 1366;
        const screenH = window.screen.availHeight || 768;
        const left = Math.max(0, Math.round((screenW - targetW) / 2));
        const top = Math.max(0, Math.round((screenH - targetH) / 2));
        window.moveTo(left, top);
      } catch (_) {}
    }
  }, [isDesktopMode]);

  // Monitor key press: ESC to close modal, Ctrl + Alt + P for LAN settings, F9 for License
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSupportModal) {
          e.preventDefault();
          e.stopPropagation();
          setShowSupportModal(false);
        } else if (showConfig) {
          e.preventDefault();
          e.stopPropagation();
          setShowConfig(false);
        }
      } else if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setShowConfig(prev => !prev);
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (onOpenLicenseModal) onOpenLicenseModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onOpenLicenseModal, showSupportModal, showConfig]);

  const handleLogoClick = () => {
    const newCount = clickCount + 1;
    setClickCount(newCount);
    if (newCount >= 5) {
      setShowConfig(true);
      setClickCount(0);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalTerminal = terminalNameState.trim().toUpperCase() || (dbMode === 'remote' ? 'CAJA_02' : 'CAJA_01');
    const targetIP = serverIP.trim();
    const targetPort = serverPort.trim() || '5000';

    if (dbMode === 'remote') {
      const lowerIp = targetIP.toLowerCase();
      if (!targetIP || lowerIp === '127.0.0.1' || lowerIp === 'localhost' || lowerIp === '0.0.0.0') {
        showAlert(
          'En modo "Otra Computadora (Red LAN)" debe ingresar la dirección IP de la caja principal (por ejemplo: 192.168.11.99).\n\nNo utilice 127.0.0.1 ni localhost porque eso apunta a esta misma computadora.',
          'IP de Servidor Inválida',
          'warning'
        );
        return;
      }

      setIsTestingConnection(true);
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000); // 4 segundos timeout

        const testUrl = `http://${targetIP}:${targetPort}/api/status`;
        const res = await fetch(testUrl, { signal: controller.signal });
        clearTimeout(timeoutId);

        if (!res.ok) {
          throw new Error(`El servidor respondió con código HTTP ${res.status}`);
        }

        const data = await res.json();
        console.log('Servidor verificado con éxito:', data);
      } catch (err: any) {
        setIsTestingConnection(false);
        const isTimeout = err.name === 'AbortError';
        showAlert(
          `No se pudo establecer conexión con el Servidor Central en "${targetIP}:${targetPort}".\n\n- ${isTimeout ? 'La solicitud expiró por tiempo de espera (Timeout 4s).' : (err.message || 'Error de red')}\n\nPor favor verifique:\n1. Que el equipo Servidor (${targetIP}) esté encendido y conectado a la red LAN.\n2. Que el backend de WinterPOS esté ejecutándose en la IP ${targetIP}.\n3. Que el puerto ${targetPort} esté permitido en el Firewall de Windows del Servidor.`,
          'Fallo de Conexión LAN',
          'error'
        );
        return; // No guardar IP inaccesible
      }
      setIsTestingConnection(false);
    }

    if (dbMode === 'remote') {
      localStorage.setItem('pos_lan_ip', targetIP);
    } else {
      localStorage.removeItem('pos_lan_ip');
    }
    localStorage.setItem('pos_lan_port', targetPort);
    localStorage.setItem('pos_db_mode', dbMode);
    localStorage.setItem('pos_terminal_name', finalTerminal);

    // Persistir también en disco en el backend local (inmune a apagones o limpieza de caché del navegador)
    const browserHost = window.location.hostname;
    const isLocalHost = browserHost === 'localhost' || browserHost === '127.0.0.1';
    if (isLocalHost) {
      const localSaveUrl = window.location.port === '5173'
        ? '/api/local-terminal-config'
        : `http://${browserHost}:${window.location.port || '5000'}/api/local-terminal-config`;
      try {
        await fetch(localSaveUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dbMode,
            serverIp: dbMode === 'remote' ? targetIP : '',
            serverPort: targetPort,
            terminalName: finalTerminal
          })
        });
      } catch (diskErr) {
        console.warn('No se pudo respaldar configuración LAN en disco local:', diskErr);
      }
    }

    window.dispatchEvent(new Event('pos_terminal_changed'));
    setTerminalNameState(finalTerminal);
    setShowConfig(false);
    
    console.log('Saved network and terminal config', { dbMode, targetIP, targetPort, finalTerminal });
    showAlert(
      `Conexión Verificada. Configuración de la estación "${finalTerminal}" guardada permanentemente (${dbMode === 'local' ? 'Modo Local' : `${targetIP}:${targetPort}`}).`,
      'Conexión Exitosa con Servidor',
      'success'
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    
    if (!username.trim() || !password.trim()) {
      setErrorMsg('Usuario y contraseña son requeridos.');
      return;
    }

    loginCompletedRef.current = true;
    setIsLoading(true);

    try {
      const checkUrl = `${getApiBaseUrl()}/users/login-check`;
      const terminalSaved = localStorage.getItem('pos_terminal_name') || 'LOCAL';

      const checkRes = await fetch(checkUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          terminal: terminalSaved
        })
      });

      setIsLoading(false);

      if (checkRes.ok) {
        const checkData = await checkRes.json();
        if (checkData.success && checkData.user) {
          onLoginSuccess(checkData.user);
          return;
        }
      } else {
        const errData = await checkRes.json().catch(() => ({}));
        if (errData.message) {
          setErrorMsg(errData.message);
          return;
        }
      }
    } catch (err) {
      setIsLoading(false);
      console.warn('Backend no disponible para login-check, usando verificación local de respaldo:', err);
    }

    const matched = systemUsers.find(
      u => u.usuario.toLowerCase() === username.trim().toLowerCase() && password === (u.clave || 'admin*')
    );
    if (matched) {
      if (matched.estado === 'Inactivo') {
        setErrorMsg('Su usuario se encuentra inactivo. Consulte al Administrador.');
      } else {
        onLoginSuccess(matched);
      }
    } else {
      setErrorMsg('Usuario o contraseña incorrectos. Verifique sus credenciales.');
    }
  };

  const handleBiometricLogin = async () => {
    if (isBioScanning) return;
    lastBioActivityTimeRef.current = Date.now();
    setIsBioIdle(false);
    setIsBioScanning(true);
    setBioFeedback('🟢 LED encendido: Coloque su huella dactilar sobre el sensor...');
    setErrorMsg('');

    try {
      const result = await captureBiometricFingerprint(bioConfig, 6500);
      if (!result.success || !result.template) {
        setBioFeedback('');
        setErrorMsg(result.error || 'No se detectó huella dactilar en el sensor. Puede ingresar con usuario y contraseña.');
        setTimeout(() => setErrorMsg(prev => prev.includes('huella') || prev.includes('lector') ? '' : prev), 5000);
        return;
      }

      setBioFeedback('🔍 Verificando identidad biométrica...');

      // 1. First attempt fast match against enrolled systemUsers (1:1 if username field has text, 1:N with collision margin if empty)
      const matchedLocal = matchFingerprintAgainstUsers(result.template, systemUsers, username);

      if (matchedLocal.error && !matchedLocal.user) {
        setErrorMsg(matchedLocal.error);
        setBioFeedback('');
        return;
      }

      // 2. Call backend login-biometric
      const terminalSaved = localStorage.getItem('pos_terminal_name') || 'LOCAL';
      try {
        const res = await fetch(`${getApiBaseUrl()}/users/login-biometric`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            template: result.template,
            matchedUserId: matchedLocal.user?.id,
            username: username?.trim() || matchedLocal.user?.usuario,
            terminal: terminalSaved
          })
        });

        if (res.ok) {
          const data = await res.json();
          if (data.success && data.user) {
            loginCompletedRef.current = true;
            setBioFeedback('✅ Acceso biométrico concedido');
            onLoginSuccess(data.user);
            return;
          }
        } else {
          const errData = await res.json().catch(() => ({}));
          if (errData.message) {
            setErrorMsg(errData.message);
            setBioFeedback('');
            return;
          }
        }
      } catch (backendErr) {
        console.warn('Backend login-biometric unreachable, testing local match:', backendErr);
      }

      // 3. Fallback to local match if server endpoint was unreachable
      if (matchedLocal.user) {
        if (matchedLocal.user.estado === 'Inactivo') {
          setErrorMsg('Su usuario se encuentra inactivo. Consulte al Administrador.');
          setBioFeedback('');
          return;
        }
        setBioFeedback('✅ Acceso biométrico concedido');
        onLoginSuccess(matchedLocal.user);
        return;
      }

      setErrorMsg(matchedLocal.error || 'Huella no reconocida en el sistema. Ingrese con usuario y contraseña.');
      setBioFeedback('');
    } catch (err: any) {
      console.error('Error durante autenticación biométrica:', err);
      setErrorMsg('Fallo de comunicación con el sensor biométrico. Ingrese con clave.');
      setBioFeedback('');
    } finally {
      setIsBioScanning(false);
    }
  };

  if (!isDesktopMode) {
    // STANDARD BROWSER FULLSCREEN LOGIN LAYOUT (Previous Full Screen Design)
    return (
      <div className="flex h-screen w-screen select-none overflow-hidden font-mono text-white bg-slate-900">
        {/* LEFT SIDEBAR PANEL: 35% Width */}
        <div className="w-full md:w-[35%] h-full bg-[#0f3562] flex flex-col justify-between p-8 relative shadow-2xl z-20 border-r border-slate-700/40">
          <div className="flex justify-between items-center text-[10px] text-slate-300 font-sans">
            <span className="font-mono uppercase font-bold tracking-wider text-slate-300">
              ESTACIÓN: {localStorage.getItem('pos_terminal_name') || 'CAJA_01'}
            </span>
            <div className="flex items-center gap-2">
              {onOpenLicenseModal && (
                <button 
                  type="button"
                  onClick={onOpenLicenseModal}
                  className="text-emerald-300 hover:text-white px-2 py-0.5 rounded bg-emerald-950/60 hover:bg-emerald-900 border border-emerald-500/30 transition-all font-mono text-[9px] flex items-center gap-1 cursor-pointer"
                  title="Consultar o renovar información de licencia (F9)"
                >
                  <ShieldCheck className="w-3 h-3 text-emerald-400" />
                  <span>Licencia (F9)</span>
                </button>
              )}
              <button 
                type="button"
                onClick={() => setShowSupportModal(true)}
                className="text-emerald-300 hover:text-white px-2 py-0.5 rounded bg-emerald-950/60 hover:bg-emerald-900 border border-emerald-500/30 transition-all font-mono text-[9px] flex items-center gap-1 cursor-pointer"
                title="Contactar a Soporte Técnico (WhatsApp / Correo)"
              >
                <Headphones className="w-3 h-3 text-emerald-400" />
                <span>Soporte</span>
              </button>
              <button 
                type="button"
                onClick={() => setShowConfig(prev => !prev)}
                className="text-slate-300 hover:text-white p-1 rounded hover:bg-white/10"
                title="Ajustes de Red LAN"
              >
                <Network className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="space-y-6 my-auto">
            <div className="text-center cursor-pointer" onClick={handleLogoClick}>
              {companyConfig?.logo_url ? (
                <div className="w-24 h-24 mx-auto rounded-2xl bg-white/10 p-2 border border-white/20 shadow-xl flex items-center justify-center backdrop-blur-sm">
                  <img src={companyConfig.logo_url} alt="Logo" className="w-full h-full object-contain" />
                </div>
              ) : (
                <svg className="w-24 h-24 mx-auto drop-shadow-lg" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M 15,65 C 32,80 68,80 85,65" stroke="#14b8a6" strokeWidth="3" fill="none" strokeLinecap="round" />
                  <path d="M 8,58 C 28,78 72,78 92,58" stroke="#0ea5e9" strokeWidth="2.5" fill="none" strokeLinecap="round" />
                  <path d="M 22,71 C 37,84 63,84 78,71" stroke="#6366f1" strokeWidth="2" fill="none" strokeLinecap="round" />
                  <polygon points="50,8 54,32 78,32 59,45 68,69 50,54 32,69 41,45 22,32 46,32" fill="#0a2a50" stroke="#ffffff" strokeWidth="2.5" strokeLinejoin="miter" />
                  <polygon points="50,13 53,33 73,33 57,44 65,64 50,51 35,64 43,44 27,33 47,33" fill="#1c3e6a" stroke="#3b82f6" strokeWidth="1" strokeLinejoin="miter" />
                </svg>
              )}
              <h1 className="text-lg font-black text-yellow-400 tracking-wider mt-3 font-sans uppercase">
                {companyConfig.nombre_comercio?.trim() !== '' ? companyConfig.nombre_comercio : 'Sistema WinterPosAL'}
              </h1>
              <p className="text-[10px] text-slate-300 font-sans tracking-widest mt-1">
                Bienvenido
              </p>
            </div>

            {sessionNotice && (
              <div className="bg-amber-950/80 border border-amber-500/60 text-amber-200 px-3.5 py-2.5 rounded text-xs font-sans flex items-start gap-2 animate-in fade-in duration-200">
                <Shield className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <span className="font-semibold">{sessionNotice}</span>
              </div>
            )}

            {errorMsg && (
              <div className="bg-red-950/70 border border-red-800/60 text-red-200 px-3.5 py-2.5 rounded text-xs font-sans flex items-start gap-2 animate-pulse">
                <Shield className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {!showConfig ? (
              <div 
                className="space-y-4"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isLoading) {
                    e.preventDefault();
                    handleSubmit(e);
                  }
                }}
              >
                <div className="space-y-1">
                  <div className="relative">
                    <input
                      ref={usernameInputRef}
                      autoFocus
                      type="text"
                      name="wpos_operator_user"
                      id="wpos_operator_user"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))}
                      placeholder="Usuario"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-form-type="other"
                      className="w-full bg-white text-slate-800 border-none rounded px-3 py-2.5 text-xs font-sans pr-8 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-yellow-400 font-bold"
                      disabled={isLoading}
                    />
                    <span className="absolute right-2.5 top-3 text-yellow-400 text-[10px]">◀</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="relative">
                    <input
                      type="text"
                      name="wpos_operator_key"
                      id="wpos_operator_key"
                      value={password}
                      onChange={(e) => setPassword(e.target.value.toLowerCase())}
                      placeholder="Contraseña"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-form-type="other"
                      style={{ WebkitTextSecurity: showPassword ? 'none' : 'disc' } as React.CSSProperties}
                      className="w-full bg-white text-slate-800 border-none rounded px-3 py-2.5 text-xs font-sans pr-12 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-yellow-400 font-bold"
                      disabled={isLoading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(prev => !prev)}
                      className="absolute right-7 top-2 text-slate-400 hover:text-slate-600 outline-none z-10 cursor-pointer"
                      disabled={isLoading}
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <span className="absolute right-2.5 top-3 text-yellow-400 text-[10px]">◀</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSubmit}
                  className="w-full bg-[#08284c] hover:bg-[#061f3b] text-white py-3 rounded text-xs font-black tracking-wider transition-all duration-200 border border-slate-700/30 flex items-center justify-center gap-2 font-sans shadow cursor-pointer"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    'Iniciar sesión'
                  )}
                </button>

                {/* BIOMETRIC LOGIN BUTTON (FUTRONIC FS88 / MULTI-VENDOR) */}
                {bioConfig?.habilitado && (
                  <div className="pt-2 border-t border-white/10 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        lastBioActivityTimeRef.current = Date.now();
                        setIsBioIdle(false);
                        handleBiometricLogin();
                      }}
                      disabled={isBioScanning || isLoading}
                      className="w-full bg-gradient-to-r from-teal-700 via-emerald-600 to-teal-800 hover:from-teal-600 hover:to-emerald-500 active:scale-[0.99] text-white py-2.5 rounded text-xs font-black tracking-wider transition-all duration-200 border border-teal-400/40 flex items-center justify-center gap-2 font-sans shadow-lg cursor-pointer"
                    >
                      <Fingerprint className={`w-4 h-4 text-teal-200 ${isBioScanning ? 'animate-pulse' : ''}`} />
                      <span>{isBioScanning ? 'Leyendo huella...' : isBioIdle ? 'Reactivar Lector de Huella' : 'Ingresar con Huella Dactilar'}</span>
                    </button>
                    {bioFeedback && (
                      <p className={`text-[10px] font-sans text-center ${isBioIdle ? 'text-amber-300 font-semibold' : 'text-teal-300 animate-pulse'}`}>
                        {bioFeedback}
                      </p>
                    )}
                    <div 
                      onClick={() => {
                        if (isBioIdle) {
                          lastBioActivityTimeRef.current = Date.now();
                          setIsBioIdle(false);
                          setBioFeedback('');
                          startLiveBiometricWatcher();
                        }
                      }}
                      className="flex items-center justify-center gap-1.5 text-[10px] font-mono cursor-pointer"
                      title={isBioIdle ? 'Haga clic para reactivar el sensor y encender el LED' : ''}
                    >
                      <span className={`w-2 h-2 rounded-full ${bioStatus.online && !isBioIdle ? 'bg-emerald-400 shadow-sm shadow-emerald-400/80 animate-pulse' : isBioIdle ? 'bg-amber-400' : 'bg-slate-400'}`}></span>
                      <span className={bioStatus.online ? (isBioIdle ? 'text-amber-300 font-bold' : 'text-emerald-300 font-bold') : 'text-slate-400'}>
                        {bioStatus.online 
                          ? (isBioIdle ? 'Lector en reposo (LED apagado) • Clic para activar' : `${bioStatus.device || 'Futronic FS88 USB'} en línea • Toque el sensor para ingresar`) 
                          : 'Lector biométrico no detectado (Use usuario y contraseña)'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <form className="space-y-3 bg-[#0a2f58] p-4 rounded border border-yellow-500/20" onSubmit={handleSaveConfig}>
                <div className="flex justify-between items-center border-b border-white/10 pb-2">
                  <span className="text-[10px] text-yellow-400 font-bold flex items-center gap-1">
                    <Network className="w-3 h-3 text-yellow-400" />
                    AJUSTES DE RED LAN
                  </span>
                  <button type="button" onClick={() => setShowConfig(false)} className="text-slate-350 text-xs hover:text-white">✕</button>
                </div>
                
                <div className="space-y-2 text-[10px]">
                  <div>
                    <label className="text-slate-300 block mb-1 font-sans font-bold">Identificador de Estación / Caja</label>
                    <input
                      type="text"
                      value={terminalNameState}
                      onChange={(e) => setTerminalNameState(e.target.value)}
                      onBlur={() => setTerminalNameState(prev => prev.toUpperCase())}
                      placeholder="Ej: CAJA_01, CAJA_02, MOSTRADOR"
                      className="w-full bg-[#08284c] border border-slate-700 rounded p-1.5 text-yellow-400 font-bold uppercase outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 block mb-1 font-sans">Origen de Datos</label>
                    <select
                      value={dbMode}
                      onChange={(e) => setDbMode(e.target.value)}
                      className="w-full bg-[#08284c] border border-slate-700 text-white rounded p-1.5 outline-none"
                    >
                      <option value="local">Esta Computadora (Local)</option>
                      <option value="remote">Otra Computadora (Red LAN)</option>
                    </select>
                  </div>
                  {dbMode === 'remote' && (
                    <div className="grid grid-cols-3 gap-1">
                      <div className="col-span-2">
                        <label className="text-slate-300 block mb-1 font-sans">IP Servidor</label>
                        <input
                          type="text"
                          value={serverIP}
                          onChange={(e) => setServerIP(e.target.value)}
                          placeholder="192.168.1.100"
                          className="w-full bg-[#08284c] border border-slate-700 rounded p-1.5 text-yellow-400 outline-none font-bold"
                        />
                      </div>
                      <div>
                        <label className="text-slate-300 block mb-1 font-sans">Puerto</label>
                        <input
                          type="text"
                          value={serverPort}
                          onChange={(e) => setServerPort(e.target.value)}
                          placeholder="5000"
                          className="w-full bg-[#08284c] border border-slate-700 rounded p-1.5 text-yellow-400 outline-none font-bold"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isTestingConnection}
                  className="w-full bg-[#08284c] hover:bg-[#061f3b] disabled:bg-slate-700 text-white py-2 rounded text-[10px] font-bold font-sans tracking-wide transition-all border border-slate-700 flex items-center justify-center gap-2"
                >
                  {isTestingConnection ? (
                    <>
                      <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      <span>PROBANDO CONEXIÓN CON SERVIDOR...</span>
                    </>
                  ) : (
                    <span>GUARDAR Y RECONECTAR</span>
                  )}
                </button>
              </form>
            )}
          </div>

          {/* Footer Area: Info Centered with dynamic year */}
          <div className="text-center space-y-0.5 border-t border-white/10 pt-3 text-[9px] text-slate-300 leading-relaxed font-sans relative">
            <div>Módulo Punto de Venta</div>
            <div>Pos Venta Versión : {APP_VERSION}</div>
            <div>Derechos Reservados : {new Date().getFullYear()}</div>
          </div>
        </div>

        {/* RIGHT SIDEBAR PANEL: 65% Width cashier background */}
        <div 
          className="hidden md:block md:w-[65%] h-full bg-cover bg-center relative"
          style={{ backgroundImage: `url('/cashier.png')` }}
        >
          <div className="absolute inset-0 bg-slate-900/10"></div>
        </div>

        {/* Technical Support Modal */}
        {renderSupportModal()}
      </div>
    );
  }

  // DESKTOP NATIVE COMPACT LOGIN LAYOUT (100% Window, zero outer margins or dark backdrop)
  return (
    <div className="flex h-screen w-screen select-none overflow-hidden font-mono text-white bg-[#184675] relative">
      
      {/* LEFT PANEL: 42% Width */}
      <div className="w-full md:w-[42%] h-full bg-[#184675] flex flex-col justify-between p-6 relative z-20 shadow-2xl border-r border-slate-700/30">

        {/* Top Bar: Station & Network Button */}
        <div className="flex justify-between items-center text-[10px] text-slate-200 font-sans">
          <span className="font-mono uppercase font-bold tracking-wider text-slate-300">
            ESTACIÓN: {localStorage.getItem('pos_terminal_name') || 'CAJA_01'}
          </span>
          <div className="flex items-center gap-2">
            {onOpenLicenseModal && (
              <button 
                type="button"
                onClick={onOpenLicenseModal}
                className="text-emerald-300 hover:text-white px-2 py-0.5 rounded bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-500/30 transition-all font-mono text-[9px] flex items-center gap-1 cursor-pointer"
                title="Consultar o renovar información de licencia (F9)"
              >
                <ShieldCheck className="w-3 h-3 text-emerald-400" />
                <span>Licencia (F9)</span>
              </button>
            )}
            <button 
              type="button"
              onClick={() => setShowSupportModal(true)}
              className="text-emerald-300 hover:text-white px-2 py-0.5 rounded bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-500/30 transition-all font-mono text-[9px] flex items-center gap-1 cursor-pointer"
              title="Contactar a Soporte Técnico (WhatsApp / Correo)"
            >
              <Headphones className="w-3 h-3 text-emerald-400" />
              <span>Soporte</span>
            </button>
            <button 
              type="button"
              onClick={() => setShowConfig(prev => !prev)}
              className="text-slate-300 hover:text-white p-1 rounded hover:bg-white/10"
              title="Ajustes de Red LAN"
            >
              <Network className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center Contents: Logo, Title, Inputs */}
        <div className="space-y-3.5 my-auto">
          
          {/* Logo Star / Custom Image */}
          <div className="text-center cursor-pointer" onClick={handleLogoClick}>
            {companyConfig?.logo_url ? (
              <div className="w-20 h-20 mx-auto rounded-2xl bg-white/10 p-2 border border-white/20 shadow-xl flex items-center justify-center backdrop-blur-sm">
                <img src={companyConfig.logo_url} alt="Logo" className="w-full h-full object-contain" />
              </div>
            ) : (
              <svg className="w-20 h-20 mx-auto drop-shadow-lg" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M 15,65 C 32,80 68,80 85,65" stroke="#14b8a6" strokeWidth="3" fill="none" strokeLinecap="round" />
                <path d="M 8,58 C 28,78 72,78 92,58" stroke="#0ea5e9" strokeWidth="2.5" fill="none" strokeLinecap="round" />
                <path d="M 22,71 C 37,84 63,84 78,71" stroke="#6366f1" strokeWidth="2" fill="none" strokeLinecap="round" />
                
                <polygon 
                  points="50,8 54,32 78,32 59,45 68,69 50,54 32,69 41,45 22,32 46,32" 
                  fill="#0a2a50" 
                  stroke="#ffffff" 
                  strokeWidth="2.5" 
                  strokeLinejoin="miter"
                />
                <polygon 
                  points="50,13 53,33 73,33 57,44 65,64 50,51 35,64 43,44 27,33 47,33" 
                  fill="#1c3e6a" 
                  stroke="#3b82f6" 
                  strokeWidth="1" 
                  strokeLinejoin="miter"
                />
              </svg>
            )}

            <h1 className="text-base font-black text-yellow-400 tracking-wider mt-2 font-sans uppercase">
              {companyConfig.nombre_comercio?.trim() !== '' ? companyConfig.nombre_comercio : 'WinterPOS'}
            </h1>
            <p className="text-[10px] text-slate-200 font-sans tracking-widest mt-0.5">
              Bienvenido
            </p>
          </div>

          {/* Session Notice Dialog */}
          {sessionNotice && (
            <div className="bg-amber-950/80 border border-amber-500/60 text-amber-200 px-3 py-1.5 rounded text-[11px] font-sans flex items-start gap-1.5">
              <Shield className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
              <span className="font-semibold">{sessionNotice}</span>
            </div>
          )}

          {/* Error Dialog */}
          {errorMsg && (
            <div className="bg-red-950/80 border border-red-800/60 text-red-200 px-3 py-1.5 rounded text-[11px] font-sans flex items-start gap-1.5 animate-pulse">
              <Shield className="w-3.5 h-3.5 text-red-400 flex-shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Configuration mode vs standard login */}
          {!showConfig ? (
            <div 
              className="space-y-3"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isLoading) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
            >
              
              {/* Usuario Input */}
              <div className="space-y-1">
                <div className="relative">
                  <input
                    ref={usernameInputRef}
                    autoFocus
                    type="text"
                    name="wpos_operator_user_dk"
                    id="wpos_operator_user_dk"
                    value={username}
                    onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))}
                    placeholder="Usuario"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-form-type="other"
                    className="w-full bg-white text-slate-900 border-none rounded px-3 py-2 text-xs font-sans pr-8 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-yellow-400 font-bold shadow-inner"
                    disabled={isLoading}
                  />
                  <span className="absolute right-2.5 top-2.5 text-yellow-500 text-[10px]">◀</span>
                </div>
              </div>

              {/* Contraseña Input */}
              <div className="space-y-1">
                <div className="relative">
                  <input
                    type="text"
                    name="wpos_operator_key_dk"
                    id="wpos_operator_key_dk"
                    value={password}
                    onChange={(e) => setPassword(e.target.value.toLowerCase())}
                    placeholder="Contraseña"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-form-type="other"
                    style={{ WebkitTextSecurity: showPassword ? 'none' : 'disc' } as React.CSSProperties}
                    className="w-full bg-white text-slate-900 border-none rounded px-3 py-2 text-xs font-sans pr-12 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-yellow-400 font-bold shadow-inner"
                    disabled={isLoading}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    className="absolute right-7 top-2 text-slate-400 hover:text-slate-650 outline-none z-10 cursor-pointer"
                    disabled={isLoading}
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                  <span className="absolute right-2.5 top-2.5 text-yellow-500 text-[10px]">◀</span>
                </div>
              </div>

              {/* Login submit button - dark navy */}
              <button
                type="button"
                onClick={handleSubmit}
                className="w-full bg-[#0a325c] hover:bg-[#072444] active:scale-[0.99] text-white py-2.5 rounded text-xs font-black tracking-wider transition-all duration-200 border border-slate-600/40 flex items-center justify-center gap-2 font-sans shadow-md cursor-pointer"
                disabled={isLoading}
              >
                {isLoading ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                ) : (
                  'Iniciar sesión'
                )}
              </button>

              {/* BIOMETRIC LOGIN BUTTON (DESKTOP MODE) */}
              {bioConfig?.habilitado && (
                <div className="pt-1.5 border-t border-white/10 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      lastBioActivityTimeRef.current = Date.now();
                      setIsBioIdle(false);
                      handleBiometricLogin();
                    }}
                    disabled={isBioScanning || isLoading}
                    className="w-full bg-gradient-to-r from-teal-700 via-emerald-600 to-teal-800 hover:from-teal-600 hover:to-emerald-500 active:scale-[0.99] text-white py-2 rounded text-xs font-black tracking-wider transition-all duration-200 border border-teal-400/40 flex items-center justify-center gap-2 font-sans shadow-md cursor-pointer"
                  >
                    <Fingerprint className={`w-3.5 h-3.5 text-teal-200 ${isBioScanning ? 'animate-pulse' : ''}`} />
                    <span>{isBioScanning ? 'Leyendo huella...' : isBioIdle ? 'Reactivar Lector' : 'Ingresar con Huella'}</span>
                  </button>
                  {bioFeedback && (
                    <p className={`text-[9.5px] font-sans text-center ${isBioIdle ? 'text-amber-300 font-semibold' : 'text-teal-300 animate-pulse'}`}>
                      {bioFeedback}
                    </p>
                  )}
                  <div 
                    onClick={() => {
                      if (isBioIdle) {
                        lastBioActivityTimeRef.current = Date.now();
                        setIsBioIdle(false);
                        setBioFeedback('');
                        startLiveBiometricWatcher();
                      }
                    }}
                    className="flex items-center justify-center gap-1.5 text-[9.5px] font-mono cursor-pointer"
                    title={isBioIdle ? 'Haga clic para reactivar el sensor y encender el LED' : ''}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${bioStatus.online && !isBioIdle ? 'bg-emerald-400 shadow-sm shadow-emerald-400/80 animate-pulse' : isBioIdle ? 'bg-amber-400' : 'bg-slate-400'}`}></span>
                    <span className={bioStatus.online ? (isBioIdle ? 'text-amber-300 font-bold' : 'text-emerald-300 font-bold') : 'text-slate-400'}>
                      {bioStatus.online 
                        ? (isBioIdle ? 'Reposo (LED apagado) • Clic para activar' : `${bioStatus.device || 'Futronic'} listo (Toque el sensor)`) 
                        : 'Lector no detectado (Use clave)'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form className="space-y-2 bg-[#0d345e] p-3 rounded border border-yellow-500/30 shadow-inner" onSubmit={handleSaveConfig}>
              <div className="flex justify-between items-center border-b border-white/10 pb-1.5">
                <span className="text-[10px] text-yellow-400 font-bold flex items-center gap-1">
                  <Network className="w-3 h-3 text-yellow-400" />
                  AJUSTES DE RED LAN
                </span>
                <button
                  type="button"
                  onClick={() => setShowConfig(false)}
                  className="text-slate-300 text-xs hover:text-white"
                >
                  ✕
                </button>
              </div>
              
              <div className="space-y-1.5 text-[10px]">
                <div>
                  <label className="text-slate-200 block mb-0.5 font-sans font-bold">Identificador de Estación / Caja</label>
                  <input
                    type="text"
                    value={terminalNameState}
                    onChange={(e) => setTerminalNameState(e.target.value)}
                    onBlur={() => setTerminalNameState(prev => prev.toUpperCase())}
                    placeholder="Ej: CAJA_01, CAJA_02, MOSTRADOR"
                    className="w-full bg-[#08284c] border border-slate-600 rounded p-1 text-yellow-400 font-bold uppercase outline-none"
                  />
                </div>

                <div>
                  <label className="text-slate-200 block mb-0.5 font-sans">Origen de Datos</label>
                  <select
                    value={dbMode}
                    onChange={(e) => setDbMode(e.target.value)}
                    className="w-full bg-[#08284c] border border-slate-600 text-white rounded p-1 outline-none"
                  >
                    <option value="local">Esta Computadora (Local)</option>
                    <option value="remote">Otra Computadora (Red LAN)</option>
                  </select>
                </div>
                
                {dbMode === 'remote' && (
                  <div className="grid grid-cols-3 gap-1">
                    <div className="col-span-2">
                      <label className="text-slate-200 block mb-0.5 font-sans">IP Servidor</label>
                      <input
                        type="text"
                        value={serverIP}
                        onChange={(e) => setServerIP(e.target.value)}
                        placeholder="192.168.1.100"
                        className="w-full bg-[#08284c] border border-slate-600 rounded p-1 text-yellow-400 outline-none font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-slate-200 block mb-0.5 font-sans">Puerto</label>
                      <input
                        type="text"
                        value={serverPort}
                        onChange={(e) => setServerPort(e.target.value)}
                        placeholder="5000"
                        className="w-full bg-[#08284c] border border-slate-600 rounded p-1 text-yellow-400 outline-none font-bold"
                      />
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={isTestingConnection}
                className="w-full bg-[#08284c] hover:bg-[#061f3b] disabled:bg-slate-700 text-white py-1.5 rounded text-[10px] font-bold font-sans tracking-wide transition-all border border-slate-600 flex items-center justify-center gap-2"
              >
                {isTestingConnection ? (
                  <>
                    <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    <span>PROBANDO CONEXIÓN CON SERVIDOR...</span>
                  </>
                ) : (
                  <span>GUARDAR Y RECONECTAR</span>
                )}
              </button>
            </form>
          )}

        </div>

        {/* Footer Area: Info Centered with dynamic year (Desktop Layout) */}
        <div className="text-center space-y-0.5 border-t border-white/10 pt-2.5 text-[9px] text-slate-300 leading-relaxed font-sans relative">
          <div>Módulo Punto de Venta</div>
          <div>Pos Venta Versión : {APP_VERSION}</div>
          <div>Derechos Reservados : {new Date().getFullYear()}</div>

          {/* Circle X icon close app */}
          <div 
            className="absolute bottom-0 right-0 text-white/70 hover:text-white transition-all cursor-pointer p-1 rounded-md hover:bg-white/10" 
            onClick={() => window.close()}
            title="Cerrar aplicación"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
        </div>

      </div>

      {/* RIGHT PANEL: 58% Width cashier background */}
      <div 
        className="hidden md:block md:w-[58%] h-full bg-cover bg-center relative"
        style={{ backgroundImage: `url('/cashier.png')` }}
      >
        <div className="absolute inset-0 bg-slate-900/10"></div>
      </div>

      {/* Technical Support Modal */}
      {renderSupportModal()}
    </div>
  );
}

