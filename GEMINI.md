---
description: Reglas de compilación, versionado automático, blindaje de backend y estándares técnicos de WinterPos.
---

# Reglas del Proyecto WinterPos

## 1. Compilación, Protección y Subida de Versión Automática (Obligatorio)
Siempre que se realicen cambios en el código, se descarguen actualizaciones (`git pull`) o el usuario pida preparar/verificar el sistema para compilar con **Inno Setup**, el agente debe ejecutar automáticamente el pipeline completo de preparación (sin pedirle al usuario que lo corra manualmente):

1. **Subir versión siempre:** Ejecutar `node tools/bump-version.js` para incrementar y sincronizar la versión automáticamente en:
   - `package.json`
   - `WinterPosAL/package.json`
   - `backend/package.json`
   - `WinterPosAL/src/version.ts`
   - `installer/version.iss`
   *(Nota: No usar `--no-bump` salvo instrucción explícita del usuario; la versión siempre debe incrementarse al preparar una nueva compilación).*
2. **Compilar Frontend:** Ejecutar `npm --prefix WinterPosAL run build` (`tsc -b && vite build`) y verificar `0` errores.
3. **Proteger Backend:** Ejecutar `node tools/protect-backend.js` para actualizar `dist_backend/` y `dist_root/desktop-main.js` manteniendo `backend/` limpio, y verificar sintaxis con `node --check`.

Al finalizar, confirmar la nueva versión generada para que el usuario solo tenga que abrir Inno Setup (`installer/WinterPos_Installer_Completo.iss`) y presionar `Ctrl + F9`.

## 2. Principios de Desarrollo de WinterPos
- **Producto multi-comercio:** WinterPos se vende e instala a distintos comercios. Nunca hardcodear RIFs, nombres de negocio, Store IDs, URLs privadas ni API Keys de un cliente específico; todo debe guardarse en configuración (PostgreSQL + respaldo JSON).
- **Ejecución silenciosa en Windows:** Mantener `windowsHide: true` / `SW_HIDE` para evitar ventanas negras de CMD visibles al cajero.
- **Resiliencia PostgreSQL:** Mantener `max: 50` en `pg.Pool` y evitar romper los mecanismos de reconexión automática y cola WAL.
- **Edición segura de archivos grandes (>8.000 líneas):** Al modificar `CajaPOS.tsx`, `Inventario.tsx`, `ConfiguracionEmpresa.tsx` o `backend/db-store.js`, preservar fin de línea (`CRLF`) y verificar integridad tras editar.
