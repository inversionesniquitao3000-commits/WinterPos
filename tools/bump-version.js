import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const noBump = args.has('--no-bump');
const bumpMajor = args.has('--major');
const bumpMinor = args.has('--minor');

const frontendPkgPath = path.join(rootDir, 'WinterPosAL', 'package.json');
const backendPkgPath = path.join(rootDir, 'backend', 'package.json');
const rootPkgPath = path.join(rootDir, 'package.json');
const versionTsPath = path.join(rootDir, 'WinterPosAL', 'src', 'version.ts');
const versionIssPath = path.join(rootDir, 'installer', 'version.iss');

function parseSemver(verStr) {
  const m = String(verStr || '').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return [1, 1, 0];
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
}

function updateJsonVersion(filePath, nextVersion) {
  if (!fs.existsSync(filePath)) return;
  const pkg = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  pkg.version = nextVersion;
  fs.writeFileSync(filePath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

// 1. Leer versión actual desde WinterPosAL/package.json
let currentVersion = '1.1.0';
if (fs.existsSync(frontendPkgPath)) {
  try {
    const pkg = JSON.parse(fs.readFileSync(frontendPkgPath, 'utf8'));
    if (pkg.version) currentVersion = String(pkg.version).trim();
  } catch (_) {}
}

let [major, minor, patch] = parseSemver(currentVersion);
if (!noBump) {
  if (bumpMajor) {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (bumpMinor) {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
}

const nextVersion = `${major}.${minor}.${patch}`;

// 2. Sincronizar en todos los package.json del monorepo
updateJsonVersion(frontendPkgPath, nextVersion);
updateJsonVersion(backendPkgPath, nextVersion);
updateJsonVersion(rootPkgPath, nextVersion);

// 3. Sincronizar en Frontend (WinterPosAL/src/version.ts) ANTES de compilar Vite
const versionTsContent = `// Central Application Version Definition (Synchronized automatically by tools/bump-version.js)
export const APP_VERSION = '${nextVersion}';
`;
fs.writeFileSync(versionTsPath, versionTsContent, 'utf8');

// 4. Sincronizar en Inno Setup (installer/version.iss)
const versionIssContent = `; =====================================================================
; ARCHIVO GENERADO AUTOMÁTICAMENTE POR TOOLS/BUMP-VERSION.JS
; VERSIÓN SINCRONIZADA CON PACKAGE.JSON: ${nextVersion}
; =====================================================================
#define MyAppVersion "${nextVersion}"
`;
fs.writeFileSync(versionIssPath, versionIssContent, 'utf8');

if (noBump) {
  console.log(`📌 Versión sincronizada sin incrementar: v${nextVersion}`);
} else {
  console.log(`📌 Versión incrementada automáticamente: v${currentVersion} -> v${nextVersion}`);
}
console.log('   ✅ WinterPosAL/package.json');
console.log('   ✅ backend/package.json');
console.log('   ✅ package.json');
console.log('   ✅ WinterPosAL/src/version.ts');
console.log('   ✅ installer/version.iss');
