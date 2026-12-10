import os from 'os';
import fs from 'fs';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT_DIR = path.resolve(__dirname, '..');

const PG_SERVICE_CANDIDATES = [
  'postgresql-x64-19',
  'postgresql-x64-18',
  'postgresql-x64-17',
  'postgresql-x64-16',
  'postgresql-x64-15',
  'postgresql-x64-14',
  'postgresql-x64-13',
  'postgresql'
];

const WINTERPOS_SERVICE_NAMES = [
  'WinterPosBackendService',
  'winterposbackendservice.exe'
];

// In-memory ring buffer for recent diagnostic / server log lines
const SERVER_LOG_BUFFER = [];
const MAX_SERVER_LOGS = 150;

export function pushDiagnosticLog(level, message) {
  SERVER_LOG_BUFFER.push({
    timestamp: new Date().toISOString(),
    level: level || 'info',
    message: String(message || '')
  });
  if (SERVER_LOG_BUFFER.length > MAX_SERVER_LOGS) {
    SERVER_LOG_BUFFER.splice(0, SERVER_LOG_BUFFER.length - MAX_SERVER_LOGS);
  }
}

export function getRecentDiagnosticLogs(limit = 80) {
  return SERVER_LOG_BUFFER.slice(-Math.min(limit, MAX_SERVER_LOGS));
}

async function runPowerShell(script, timeout = 12000) {
  if (process.platform !== 'win32') {
    return { ok: false, stdout: '', stderr: 'Solo disponible en Windows' };
  }
  try {
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout, maxBuffer: 2 * 1024 * 1024 }
    );
    return { ok: true, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err.stdout || '').trim(),
      stderr: String(err.stderr || err.message || '').trim()
    };
  }
}

async function runCmdExe(exe, args, timeout = 12000) {
  if (process.platform !== 'win32') {
    return { ok: false, stdout: '', stderr: 'Solo disponible en Windows' };
  }
  try {
    const { stdout, stderr } = await execFileAsync(exe, args, {
      windowsHide: true,
      timeout,
      maxBuffer: 1024 * 1024
    });
    return { ok: true, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err.stdout || '').trim(),
      stderr: String(err.stderr || err.message || '').trim()
    };
  }
}

function isAccessDeniedOutput(text = '') {
  const low = String(text).toLowerCase();
  return (
    low.includes('acceso denegado') ||
    low.includes('access is denied') ||
    low.includes('permisos suficientes') ||
    low.includes('error de sistema 5') ||
    low.includes('system error 5') ||
    low.includes('requires elevation') ||
    low.includes('unauthorizedaccessexception') ||
    low.includes('requested operation requires elevation')
  );
}

export async function checkIsElevatedWindows() {
  if (process.platform !== 'win32') return false;
  const r = await runPowerShell(
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    5000
  );
  return r.ok && r.stdout.toLowerCase().includes('true');
}

export async function detectPostgresServiceDetails() {
  if (process.platform !== 'win32') {
    return { found: false, name: null, status: 'UNKNOWN', recoveryConfigured: false, startType: 'UNKNOWN' };
  }

  for (const svc of PG_SERVICE_CANDIDATES) {
    const q = await runCmdExe('sc.exe', ['query', svc], 4000);
    if (q.ok && /SERVICE_NAME|NOMBRE_SERVICIO/i.test(q.stdout)) {
      let status = 'UNKNOWN';
      if (q.stdout.includes('RUNNING')) status = 'RUNNING';
      else if (q.stdout.includes('STOPPED')) status = 'STOPPED';
      else if (q.stdout.includes('START_PENDING')) status = 'START_PENDING';
      else if (q.stdout.includes('STOP_PENDING')) status = 'STOP_PENDING';

      const qf = await runCmdExe('sc.exe', ['qfailure', svc], 4000);
      const recoveryConfigured = qf.ok && /RESTART|REINICIAR/i.test(qf.stdout);

      const qc = await runCmdExe('sc.exe', ['qc', svc], 4000);
      let startType = 'UNKNOWN';
      if (qc.ok) {
        if (/AUTO_START/i.test(qc.stdout)) startType = 'AUTO_START';
        else if (/DEMAND_START/i.test(qc.stdout)) startType = 'MANUAL';
        else if (/DISABLED/i.test(qc.stdout)) startType = 'DISABLED';
      }

      return { found: true, name: svc, status, recoveryConfigured, startType };
    }
  }
  return { found: false, name: null, status: 'NOT_FOUND', recoveryConfigured: false, startType: 'UNKNOWN' };
}

export async function detectWinterPosServiceDetails() {
  if (process.platform !== 'win32') {
    return { found: false, name: 'WinterPosBackendService', status: 'UNKNOWN', recoveryConfigured: false, runsAsSystem: false, startupShortcutConflict: false };
  }

  let foundName = null;
  let status = 'NOT_INSTALLED';
  let recoveryConfigured = false;
  let runsAsSystem = false;

  for (const svc of WINTERPOS_SERVICE_NAMES) {
    const q = await runCmdExe('sc.exe', ['query', svc], 4000);
    if (q.ok && /SERVICE_NAME|NOMBRE_SERVICIO/i.test(q.stdout)) {
      foundName = svc;
      if (q.stdout.includes('RUNNING')) status = 'RUNNING';
      else if (q.stdout.includes('STOPPED')) status = 'STOPPED';
      else status = 'OTHER';

      const qf = await runCmdExe('sc.exe', ['qfailure', svc], 4000);
      recoveryConfigured = qf.ok && /RESTART|REINICIAR/i.test(qf.stdout);

      const qc = await runCmdExe('sc.exe', ['qc', svc], 4000);
      runsAsSystem = qc.ok && /LocalSystem/i.test(qc.stdout);
      break;
    }
  }

  // Check if duplicate Startup shortcut exists (WinterPos Server.lnk)
  const startupCandidates = [
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'WinterPos Server.lnk'),
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'WinterPos Server.lnk')
  ];
  const duplicateStartupPaths = startupCandidates.filter(p => p && fs.existsSync(p));

  return {
    found: Boolean(foundName),
    name: foundName || 'WinterPosBackendService',
    status,
    recoveryConfigured,
    runsAsSystem,
    startupShortcutConflict: Boolean(foundName && duplicateStartupPaths.length > 0),
    duplicateStartupPaths
  };
}

export async function detectPowerSettings() {
  if (process.platform !== 'win32') {
    return { standbyAcZero: false, diskAcZero: false, hibernateAcZero: false, ok: false };
  }
  const ps = `
    $s = (powercfg /q SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 2>$null) -join "\`n"
    $d = (powercfg /q SCHEME_CURRENT SUB_DISK DISKIDLE 2>$null) -join "\`n"
    $h = (powercfg /q SCHEME_CURRENT SUB_SLEEP HIBERNATEIDLE 2>$null) -join "\`n"
    function GetAcHex($txt) {
      if ($txt -match '(AC Power Setting Index|corriente alterna actual)[^:]*:\\s*(0x[0-9a-fA-F]+)') { return [Convert]::ToInt32($Matches[2], 16) }
      if ($txt -match 'AC[^:]*:\\s*(0x[0-9a-fA-F]+)') { return [Convert]::ToInt32($Matches[1], 16) }
      return -1
    }
    @{
      standbyAc = GetAcHex $s
      diskAc = GetAcHex $d
      hibernateAc = GetAcHex $h
    } | ConvertTo-Json -Compress
  `;
  const r = await runPowerShell(ps, 6000);
  if (r.ok && r.stdout) {
    try {
      const data = JSON.parse(r.stdout);
      const standbyAcZero = data.standbyAc === 0;
      const diskAcZero = data.diskAc === 0;
      const hibernateAcZero = data.hibernateAc === 0 || data.hibernateAc === -1;
      return {
        standbyAcSeconds: data.standbyAc,
        diskAcSeconds: data.diskAc,
        hibernateAcSeconds: data.hibernateAc,
        standbyAcZero,
        diskAcZero,
        hibernateAcZero,
        ok: standbyAcZero && diskAcZero
      };
    } catch (_) {}
  }
  return { standbyAcZero: false, diskAcZero: false, hibernateAcZero: false, ok: false };
}

export async function detectDefenderExclusions(pgDataDir) {
  if (process.platform !== 'win32') {
    return { pgExcluded: false, appExcluded: false, exclusions: [], readable: false };
  }
  const r = await runPowerShell(
    'try { $p = (Get-MpPreference).ExclusionPath; if ($null -eq $p) { "[]" } else { @($p) | ConvertTo-Json -Compress } } catch { "ERR" }',
    7000
  );
  if (!r.ok || r.stdout === 'ERR') {
    return { pgExcluded: false, appExcluded: false, exclusions: [], readable: false };
  }
  try {
    const parsed = JSON.parse(r.stdout || '[]');
    const list = Array.isArray(parsed) ? parsed : [parsed];
    if (list.some(item => /must be an administrator|requiere.*administrador|^n\/a:/i.test(String(item || '')))) {
      return { pgExcluded: false, appExcluded: false, exclusions: [], readable: false };
    }
    const norm = (s) => String(s || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    const normList = list.map(norm);
    const normApp = norm(APP_ROOT_DIR);
    const normPg = pgDataDir ? norm(pgDataDir) : '';

    const appExcluded = normList.some(ex => ex && (normApp === ex || normApp.startsWith(ex + '\\')));
    const pgExcluded = normPg
      ? normList.some(ex => ex && (normPg === ex || normPg.startsWith(ex + '\\')))
      : normList.some(ex => ex.includes('postgresql'));

    return { pgExcluded, appExcluded, exclusions: list, readable: true };
  } catch (_) {
    return { pgExcluded: false, appExcluded: false, exclusions: [], readable: false };
  }
}

export async function detectFirewallStatus() {
  if (process.platform !== 'win32') {
    return { port5000: false, port5432: false };
  }
  const [r5000, r5432] = await Promise.all([
    runCmdExe('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=WinterPos Server (Puerto 5000)'], 4000),
    runCmdExe('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=PostgreSQL Server (Puerto 5432)'], 4000)
  ]);
  return {
    port5000: r5000.ok && /5000/.test(r5000.stdout),
    port5432: r5432.ok && /5432/.test(r5432.stdout)
  };
}

export async function detectDiskStatus() {
  if (process.platform !== 'win32') {
    return { drive: 'C:', freeGB: 0, totalGB: 0, freePercent: 100, lowDiskWarning: false };
  }
  const driveLetter = (APP_ROOT_DIR.match(/^([A-Za-z]):/)?.[1] || 'C').toUpperCase();
  const r = await runPowerShell(
    `$d = Get-PSDrive -Name '${driveLetter}' -ErrorAction SilentlyContinue; if ($d) { @{ free = $d.Free; used = $d.Used } | ConvertTo-Json -Compress }`,
    5000
  );
  if (r.ok && r.stdout) {
    try {
      const parsed = JSON.parse(r.stdout);
      const freeBytes = Number(parsed.free || 0);
      const totalBytes = freeBytes + Number(parsed.used || 0);
      const freeGB = Number((freeBytes / (1024 ** 3)).toFixed(1));
      const totalGB = Number((totalBytes / (1024 ** 3)).toFixed(1));
      const freePercent = totalBytes > 0 ? Number(((freeBytes / totalBytes) * 100).toFixed(1)) : 100;
      return {
        drive: `${driveLetter}:`,
        freeGB,
        totalGB,
        freePercent,
        lowDiskWarning: freePercent < 10 || freeGB < 5
      };
    } catch (_) {}
  }
  return { drive: `${driveLetter}:`, freeGB: 0, totalGB: 0, freePercent: 100, lowDiskWarning: false };
}

export async function detectDesktopShortcutRunAsAdmin() {
  if (process.platform !== 'win32') return { found: false, runAsAdmin: false, paths: [] };
  const ps = `
    $paths = @(
      "$env:PUBLIC\\Desktop\\WinterPosAL.lnk",
      "$env:USERPROFILE\\Desktop\\WinterPosAL.lnk"
    ) | Where-Object { Test-Path $_ }
    $res = @()
    foreach ($p in $paths) {
      $bytes = [System.IO.File]::ReadAllBytes($p)
      $isAdmin = ($bytes.Length -gt 21) -and (($bytes[21] -band 0x20) -ne 0)
      $res += @{ path = $p; runAsAdmin = $isAdmin }
    }
    @($res) | ConvertTo-Json -Compress
  `;
  const r = await runPowerShell(ps, 5000);
  if (r.ok && r.stdout) {
    try {
      const parsed = JSON.parse(r.stdout);
      const items = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
      return {
        found: items.length > 0,
        runAsAdmin: items.length > 0 && items.every(i => i.runAsAdmin),
        paths: items.map(i => i.path)
      };
    } catch (_) {}
  }
  return { found: false, runAsAdmin: false, paths: [] };
}

export async function getRecentPostgresEventLogs(limit = 15) {
  if (process.platform !== 'win32') return [];
  const ps = `
    try {
      $evts = Get-WinEvent -FilterHashtable @{ LogName='Application'; ProviderName='PostgreSQL' } -MaxEvents ${Math.min(limit, 30)} -ErrorAction Stop |
        Select-Object @{N='time';E={$_.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss')}}, LevelDisplayName, Id, @{N='message';E={($_.Message -replace '\r?\n',' ').Substring(0, [Math]::Min(240, ($_.Message -replace '\r?\n',' ').Length))}}
      @($evts) | ConvertTo-Json -Compress
    } catch { "[]" }
  `;
  const r = await runPowerShell(ps, 7000);
  if (r.ok && r.stdout) {
    try {
      const parsed = JSON.parse(r.stdout);
      return Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
    } catch (_) {}
  }
  return [];
}

export async function detectInstalledPgDataDirFallback() {
  const bases = ['C:\\Program Files\\PostgreSQL', 'C:\\Program Files (x86)\\PostgreSQL'];
  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    try {
      const versions = fs.readdirSync(base).sort((a, b) => Number(b) - Number(a));
      for (const v of versions) {
        const candidate = path.join(base, v, 'data');
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch (_) {}
  }
  return null;
}

export async function getFullSystemDiagnostics({ poolDiag, dbHealth, walDetails, localIp, testDbLatencyAndInfo }) {
  const [
    isElevated,
    pgService,
    wpService,
    power,
    firewall,
    disk,
    shortcutAdmin,
    pgEvents,
    liveDbTest
  ] = await Promise.all([
    checkIsElevatedWindows(),
    detectPostgresServiceDetails(),
    detectWinterPosServiceDetails(),
    detectPowerSettings(),
    detectFirewallStatus(),
    detectDiskStatus(),
    detectDesktopShortcutRunAsAdmin(),
    getRecentPostgresEventLogs(15),
    testDbLatencyAndInfo ? testDbLatencyAndInfo() : Promise.resolve({ ok: false, latencyMs: null, dataDirectory: null, version: null })
  ]);

  const pgDataDir = liveDbTest?.dataDirectory || (await detectInstalledPgDataDirFallback());
  const defender = await detectDefenderExclusions(pgDataDir);

  const mem = process.memoryUsage();
  const runningAsService = wpService.found && wpService.status === 'RUNNING' && (isElevated || process.env.USERDOMAIN === 'NT AUTHORITY' || (os.userInfo().username || '').toUpperCase().includes('SYSTEM'));

  return {
    timestamp: new Date().toISOString(),
    node: {
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMB: Math.round(mem.rss / (1024 * 1024)),
      memoryHeapMB: Math.round(mem.heapUsed / (1024 * 1024)),
      nodeVersion: process.version,
      platform: `${os.platform()} ${os.arch()}`,
      hostname: os.hostname(),
      appDir: APP_ROOT_DIR,
      port: parseInt(process.env.PORT || '5000', 10),
      isElevated,
      runningAsService
    },
    network: {
      localIp: localIp || '127.0.0.1',
      lanUrl: `http://${localIp || '127.0.0.1'}:${process.env.PORT || 5000}`,
      dbHost: process.env.DB_HOST || 'localhost',
      dbPort: parseInt(process.env.DB_PORT || '5432', 10),
      isSecondaryTerminal: (process.env.DB_HOST && process.env.DB_HOST !== 'localhost' && process.env.DB_HOST !== '127.0.0.1') || process.env.IS_SECONDARY_TERMINAL === 'true',
      firewall
    },
    postgres: {
      service: pgService,
      connected: Boolean(dbHealth?.dbConnected),
      latencyMs: liveDbTest?.latencyMs ?? null,
      version: liveDbTest?.version ?? null,
      dataDirectory: pgDataDir,
      pool: poolDiag,
      health: dbHealth,
      recentEvents: pgEvents
    },
    winterPosService: wpService,
    wal: walDetails,
    windowsChecklist: {
      power,
      defender,
      firewall,
      disk,
      shortcutAdmin,
      pgRecoveryOk: pgService.recoveryConfigured,
      wpServiceOk: wpService.found && wpService.status === 'RUNNING' && wpService.runsAsSystem && !wpService.startupShortcutConflict
    },
    recentLogs: getRecentDiagnosticLogs(60)
  };
}

// =========================================================================
// ADMIN ACTIONS (POSTGRES, NODE, POWER, DEFENDER, FIREWALL, SERVICES, .LNK)
// =========================================================================

export async function controlPostgresService(action) {
  const pgSvc = await detectPostgresServiceDetails();
  if (!pgSvc.found || !pgSvc.name) {
    return { ok: false, message: 'No se detectó ningún servicio de PostgreSQL instalado en este equipo.' };
  }
  const svcName = pgSvc.name;
  pushDiagnosticLog('warn', `[Admin] Acción "${action}" solicitada sobre servicio ${svcName}`);

  if (action === 'start') {
    if (pgSvc.status === 'RUNNING') {
      return { ok: true, serviceName: svcName, status: 'RUNNING', message: `El servicio ${svcName} ya estaba en ejecución.` };
    }
    const r = await runCmdExe('net.exe', ['start', svcName], 20000);
    if (r.ok || /ya se ha iniciado|already been started/i.test(r.stderr + r.stdout)) {
      return { ok: true, serviceName: svcName, status: 'RUNNING', message: `Servicio ${svcName} iniciado correctamente.` };
    }
    const denied = isAccessDeniedOutput(r.stderr + ' ' + r.stdout);
    return {
      ok: false,
      accessDenied: denied,
      serviceName: svcName,
      adminCommand: `net start "${svcName}"`,
      message: denied
        ? `Windows requiere privilegios de Administrador/SYSTEM para iniciar ${svcName}. Instala el Servicio WinterPos (SYSTEM) o ejecuta el comando en PowerShell como Administrador.`
        : `Error iniciando ${svcName}: ${r.stderr || r.stdout}`
    };
  }

  if (action === 'stop') {
    if (pgSvc.status === 'STOPPED') {
      return { ok: true, serviceName: svcName, status: 'STOPPED', message: `El servicio ${svcName} ya estaba detenido.` };
    }
    const r = await runCmdExe('net.exe', ['stop', svcName, '/y'], 20000);
    if (r.ok || /no se ha iniciado|not started/i.test(r.stderr + r.stdout)) {
      return { ok: true, serviceName: svcName, status: 'STOPPED', message: `Servicio ${svcName} detenido correctamente.` };
    }
    const denied = isAccessDeniedOutput(r.stderr + ' ' + r.stdout);
    return {
      ok: false,
      accessDenied: denied,
      serviceName: svcName,
      adminCommand: `net stop "${svcName}" /y`,
      message: denied
        ? `Windows requiere privilegios de Administrador/SYSTEM para detener ${svcName}.`
        : `Error deteniendo ${svcName}: ${r.stderr || r.stdout}`
    };
  }

  if (action === 'restart') {
    const stopRes = await controlPostgresService('stop');
    if (!stopRes.ok && stopRes.accessDenied) {
      return {
        ...stopRes,
        adminCommand: `net stop "${svcName}" /y; net start "${svcName}"`
      };
    }
    await new Promise(r => setTimeout(r, 1200));
    const startRes = await controlPostgresService('start');
    return startRes;
  }

  return { ok: false, message: `Acción no válida: ${action}` };
}

export async function applyPower247() {
  const cmds = [
    ['powercfg', ['/change', 'standby-timeout-ac', '0']],
    ['powercfg', ['/change', 'hibernate-timeout-ac', '0']],
    ['powercfg', ['/change', 'disk-timeout-ac', '0']]
  ];
  const errors = [];
  let denied = false;
  for (const [exe, args] of cmds) {
    const r = await runCmdExe(exe, args, 6000);
    if (!r.ok) {
      if (isAccessDeniedOutput(r.stderr + ' ' + r.stdout)) denied = true;
      errors.push(`${args.join(' ')}: ${r.stderr || r.stdout}`);
    }
  }
  const status = await detectPowerSettings();
  if (errors.length === 0) {
    pushDiagnosticLog('info', '[Admin] Energía 24/7 aplicada (sin suspensión ni apagado de disco).');
    return { ok: true, power: status, message: 'Plan de energía 24/7 aplicado (suspensión de equipo y apagado de disco desactivados).' };
  }
  return {
    ok: false,
    accessDenied: denied,
    power: status,
    adminCommand: 'powercfg /change standby-timeout-ac 0; powercfg /change hibernate-timeout-ac 0; powercfg /change disk-timeout-ac 0',
    message: denied
      ? 'Se requieren permisos de Administrador para modificar Opciones de Energía.'
      : `Algunos parámetros no se aplicaron: ${errors.join(' | ')}`
  };
}

export async function applyDefenderExclusions(pgDataDir) {
  const rawPgDir = pgDataDir || (await detectInstalledPgDataDirFallback());
  const effectivePgDir = rawPgDir ? String(rawPgDir).replace(/\//g, '\\') : null;
  const pathsToExclude = [APP_ROOT_DIR];
  if (effectivePgDir) pathsToExclude.push(effectivePgDir);

  const escapedList = pathsToExclude.map(p => `'${p.replace(/'/g, "''")}'`).join(', ');
  const ps = `foreach ($p in @(${escapedList})) { Add-MpPreference -ExclusionPath $p -ErrorAction Stop }`;
  const r = await runPowerShell(ps, 10000);
  const status = await detectDefenderExclusions(effectivePgDir);

  if (r.ok) {
    pushDiagnosticLog('info', `[Admin] Exclusiones de Windows Defender aplicadas: ${pathsToExclude.join(', ')}`);
    return { ok: true, defender: status, excludedPaths: pathsToExclude, message: `Exclusiones aplicadas en Windows Defender (${pathsToExclude.length} ruta(s)).` };
  }
  const denied = isAccessDeniedOutput(r.stderr + ' ' + r.stdout);
  return {
    ok: false,
    accessDenied: denied,
    defender: status,
    adminCommand: pathsToExclude.map(p => `Add-MpPreference -ExclusionPath "${p}"`).join('; '),
    message: denied
      ? 'Windows Defender requiere privilegios de Administrador/SYSTEM para agregar exclusiones.'
      : `No se pudo agregar exclusión en Defender: ${r.stderr || r.stdout}`
  };
}

export async function applyFirewallRules() {
  const steps = [
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=WinterPos Server (Puerto 5000)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=WinterPos Server (Puerto 5000)', 'dir=in', 'action=allow', 'protocol=TCP', 'localport=5000', 'profile=any'],
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=PostgreSQL Server (Puerto 5432)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=PostgreSQL Server (Puerto 5432)', 'dir=in', 'action=allow', 'protocol=TCP', 'localport=5432', 'profile=any']
  ];
  let denied = false;
  let addFailed = false;
  let lastErr = '';
  for (let i = 0; i < steps.length; i++) {
    const r = await runCmdExe('netsh', steps[i], 6000);
    if (!r.ok && (i === 1 || i === 3)) {
      addFailed = true;
      lastErr = r.stderr || r.stdout;
      if (isAccessDeniedOutput(lastErr)) denied = true;
    }
  }
  const firewall = await detectFirewallStatus();
  if (!addFailed) {
    pushDiagnosticLog('info', '[Admin] Reglas de Firewall TCP 5000 y 5432 configuradas.');
    return { ok: true, firewall, message: 'Reglas de Firewall configuradas para puertos 5000 (WinterPos) y 5432 (PostgreSQL).' };
  }
  return {
    ok: false,
    accessDenied: denied,
    firewall,
    adminCommand: 'netsh advfirewall firewall add rule name="WinterPos Server (Puerto 5000)" dir=in action=allow protocol=TCP localport=5000 profile=any; netsh advfirewall firewall add rule name="PostgreSQL Server (Puerto 5432)" dir=in action=allow protocol=TCP localport=5432 profile=any',
    message: denied ? 'Se requieren permisos de Administrador para modificar el Firewall de Windows.' : `Error configurando Firewall: ${lastErr}`
  };
}

export async function configureWindowsServicesAndRecovery() {
  const pgSvc = await detectPostgresServiceDetails();
  let wpSvc = await detectWinterPosServiceDetails();
  const details = [];
  let denied = false;

  // 1. Apply sc failure on PostgreSQL service
  if (pgSvc.found && pgSvc.name) {
    const r = await runCmdExe('sc.exe', ['failure', pgSvc.name, 'reset=', '60', 'actions=', 'restart/5000/restart/5000/restart/10000'], 5000);
    if (r.ok) {
      details.push(`Auto-recuperación configurada en ${pgSvc.name}`);
    } else {
      if (isAccessDeniedOutput(r.stderr + ' ' + r.stdout)) denied = true;
      details.push(`No se pudo configurar recuperación en ${pgSvc.name}: ${r.stderr || r.stdout}`);
    }
  }

  // 2. Install WinterPosBackendService if not installed
  if (!wpSvc.found) {
    const installScript = path.join(__dirname, 'service', 'install_service.js');
    if (fs.existsSync(installScript)) {
      const r = await runCmdExe(process.execPath, [installScript], 20000);
      if (r.ok) {
        details.push('Servicio WinterPosBackendService registrado');
        await new Promise(res => setTimeout(res, 1500));
        wpSvc = await detectWinterPosServiceDetails();
      } else {
        if (isAccessDeniedOutput(r.stderr + ' ' + r.stdout)) denied = true;
        details.push(`No se pudo instalar WinterPosBackendService: ${r.stderr || r.stdout}`);
      }
    }
  }

  // 3. Apply sc failure on WinterPosBackendService
  if (wpSvc.found && wpSvc.name) {
    const r = await runCmdExe('sc.exe', ['failure', wpSvc.name, 'reset=', '60', 'actions=', 'restart/5000/restart/5000/restart/10000'], 5000);
    if (r.ok) {
      details.push(`Auto-recuperación configurada en ${wpSvc.name}`);
    } else if (isAccessDeniedOutput(r.stderr + ' ' + r.stdout)) {
      denied = true;
    }

    // 4. Remove duplicate Startup shortcut if Windows service is installed so they never fight for port 5000
    for (const dupPath of wpSvc.duplicateStartupPaths || []) {
      try {
        fs.unlinkSync(dupPath);
        details.push(`Acceso directo duplicado eliminado de Startup (${path.basename(dupPath)})`);
      } catch (_) {}
    }
  }

  const finalPg = await detectPostgresServiceDetails();
  const finalWp = await detectWinterPosServiceDetails();
  const ok = !denied && (!pgSvc.found || finalPg.recoveryConfigured) && finalWp.found;

  return {
    ok,
    accessDenied: denied,
    pgService: finalPg,
    winterPosService: finalWp,
    details,
    adminCommand: `sc failure "${pgSvc.name || 'postgresql-x64-16'}" reset= 60 actions= restart/5000/restart/5000/restart/10000; node "${path.join(__dirname, 'service', 'install_service.js')}"`,
    message: ok
      ? `Servicios configurados correctamente: ${details.join(' · ')}`
      : denied
      ? 'Se requieren privilegios de Administrador para instalar/configurar servicios de Windows.'
      : details.join(' · ')
  };
}

export async function setDesktopShortcutRunAsAdmin(enabled) {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'Solo disponible en Windows.' };
  }
  const flagExpr = enabled ? '$bytes[21] = $bytes[21] -bor 0x20' : '$bytes[21] = $bytes[21] -band (-bnot 0x20)';
  const ps = `
    $paths = @(
      "$env:PUBLIC\\Desktop\\WinterPosAL.lnk",
      "$env:USERPROFILE\\Desktop\\WinterPosAL.lnk"
    ) | Where-Object { Test-Path $_ }
    if ($paths.Count -eq 0) { Write-Output "NOT_FOUND"; exit 0 }
    foreach ($p in $paths) {
      $bytes = [System.IO.File]::ReadAllBytes($p)
      if ($bytes.Length -gt 21) {
        ${flagExpr}
        [System.IO.File]::WriteAllBytes($p, $bytes)
      }
    }
    Write-Output "OK"
  `;
  const r = await runPowerShell(ps, 6000);
  const status = await detectDesktopShortcutRunAsAdmin();
  if (r.ok && r.stdout.includes('NOT_FOUND')) {
    return {
      ok: false,
      shortcutAdmin: status,
      message: 'No se encontró el acceso directo "WinterPosAL.lnk" en el Escritorio de este equipo.'
    };
  }
  if (r.ok && r.stdout.includes('OK')) {
    pushDiagnosticLog('info', `[Admin] Acceso directo WinterPosAL.lnk RunAsAdmin=${enabled}`);
    return {
      ok: true,
      shortcutAdmin: status,
      message: enabled
        ? 'Acceso directo del escritorio configurado para ejecutarse siempre como Administrador.'
        : 'Flag "Ejecutar como Administrador" desactivado en el acceso directo del escritorio.'
    };
  }
  const denied = isAccessDeniedOutput(r.stderr + ' ' + r.stdout);
  return {
    ok: false,
    accessDenied: denied,
    shortcutAdmin: status,
    message: denied
      ? 'El acceso directo está en el Escritorio Público y requiere permisos de Administrador para modificarse.'
      : `Error modificando acceso directo: ${r.stderr || r.stdout}`
  };
}

export async function scheduleNodeBackendRestart() {
  const wpSvc = await detectWinterPosServiceDetails();
  pushDiagnosticLog('warn', '[Admin] Reinicio programado del servidor Node.js...');

  if (process.platform === 'win32' && wpSvc.found && wpSvc.status === 'RUNNING') {
    // Spawn detached hidden helper that restarts the Windows service after HTTP response is sent
    const helper = spawn(
      'cmd.exe',
      ['/c', `ping 127.0.0.1 -n 2 > nul && net stop "${wpSvc.name}" && net start "${wpSvc.name}"`],
      { detached: true, stdio: 'ignore', windowsHide: true }
    );
    helper.unref();
    return {
      ok: true,
      mode: 'windows_service',
      message: `Reinicio del servicio "${wpSvc.name}" iniciado. El sistema reconectará automáticamente en 3-5 segundos.`
    };
  }

  // Standalone / dev mode: spawn a fresh detached backend process after 1.5s and exit current process cleanly
  const entryScript = path.join(__dirname, 'server.js');
  const restartPs = `Start-Sleep -Milliseconds 1500; Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}' -ArgumentList '"${entryScript.replace(/'/g, "''")}"' -WorkingDirectory '${__dirname.replace(/'/g, "''")}' -WindowStyle Hidden`;
  const helper = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', restartPs],
    { detached: true, stdio: 'ignore', windowsHide: true }
  );
  helper.unref();

  setTimeout(() => {
    process.exit(0);
  }, 600);

  return {
    ok: true,
    mode: 'standalone',
    message: 'Servidor Node.js reiniciándose en segundo plano. Reconexión automática en 3-5 segundos...'
  };
}

export async function runFullAutoSetup(pgDataDir) {
  const results = [];

  const powerRes = await applyPower247();
  results.push({ step: 'Energía 24/7 (Sin suspensión ni apagado de disco)', ok: powerRes.ok, accessDenied: !!powerRes.accessDenied, message: powerRes.message });

  const defRes = await applyDefenderExclusions(pgDataDir);
  results.push({ step: 'Exclusiones en Windows Defender (PostgreSQL + WinterPos)', ok: defRes.ok, accessDenied: !!defRes.accessDenied, message: defRes.message });

  const fwRes = await applyFirewallRules();
  results.push({ step: 'Reglas de Firewall LAN (Puertos 5000 y 5432)', ok: fwRes.ok, accessDenied: !!fwRes.accessDenied, message: fwRes.message });

  const svcRes = await configureWindowsServicesAndRecovery();
  results.push({ step: 'Servicio Windows (SYSTEM) + Auto-recuperación sc failure', ok: svcRes.ok, accessDenied: !!svcRes.accessDenied, message: svcRes.message });

  const allOk = results.every(r => r.ok);
  const anyAccessDenied = results.some(r => r.accessDenied);

  const combinedAdminCmd = [
    powerRes.adminCommand,
    defRes.adminCommand,
    fwRes.adminCommand,
    svcRes.adminCommand
  ].filter(Boolean).join('; ');

  return {
    ok: allOk,
    anyAccessDenied,
    results,
    adminCommand: combinedAdminCmd || null,
    message: allOk
      ? '✅ Todas las adecuaciones técnicas fueron aplicadas correctamente.'
      : anyAccessDenied
      ? '⚠️ Algunas tareas requieren privilegios de Administrador/SYSTEM. Copia el comando de PowerShell Administrador o ejecuta el instalador.'
      : 'Algunas adecuaciones reportaron advertencias. Revisa el detalle paso a paso.'
  };
}

export async function runIntegrityHealthTest({ testDbLatencyAndInfo, dataDir, walDetails }) {
  const checks = [];

  // 1. DB connection & latency
  const dbRes = await testDbLatencyAndInfo();
  checks.push({
    name: 'Conexión y latencia PostgreSQL (SELECT 1)',
    ok: Boolean(dbRes.ok),
    detail: dbRes.ok ? `Conectado (${dbRes.latencyMs} ms)` : (dbRes.error || 'Sin respuesta de PostgreSQL')
  });

  // 2. Write permission on backend/data
  let writeOk = false;
  let writeDetail = '';
  try {
    const probeFile = path.join(dataDir, `.health_probe_${Date.now()}.tmp`);
    fs.writeFileSync(probeFile, 'ok', 'utf8');
    fs.unlinkSync(probeFile);
    writeOk = true;
    writeDetail = `Lectura/escritura OK en ${dataDir}`;
  } catch (err) {
    writeDetail = `Sin permiso de escritura en ${dataDir}: ${err.message}`;
  }
  checks.push({ name: 'Permisos de escritura en carpeta de datos / WAL', ok: writeOk, detail: writeDetail });

  // 3. WAL queue status
  const walPending = walDetails?.pendingCount || 0;
  const walDead = walDetails?.deadLetterCount || 0;
  checks.push({
    name: 'Integridad de Cola WAL (pending_tx.jsonl)',
    ok: walDead === 0,
    detail: walDead === 0
      ? (walPending === 0 ? 'Limpia (0 pendientes, 0 errores)' : `${walPending} transacción(es) en espera de sincronización`)
      : `${walDead} transacción(es) en deadletter requieren revisión`
  });

  // 4. Disk space
  const disk = await detectDiskStatus();
  checks.push({
    name: `Espacio libre en disco (${disk.drive})`,
    ok: !disk.lowDiskWarning,
    detail: `${disk.freeGB} GB libres de ${disk.totalGB} GB (${disk.freePercent}%)`
  });

  // 5. Internet / BCV DNS reachability
  let netOk = false;
  let netDetail = '';
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const r = await fetch('https://ve.dolarapi.com/v1/dolares/oficial', { signal: ctrl.signal });
    clearTimeout(t);
    netOk = r.ok;
    netDetail = r.ok ? 'Salida a internet y API de tasas operativa' : `HTTP ${r.status}`;
  } catch (e) {
    netDetail = 'Sin acceso externo a internet (modo offline operativo)';
  }
  checks.push({ name: 'Conectividad externa (Tasas BCV / IA)', ok: netOk, detail: netDetail });

  return {
    ok: checks.slice(0, 4).every(c => c.ok),
    testedAt: new Date().toISOString(),
    checks
  };
}
