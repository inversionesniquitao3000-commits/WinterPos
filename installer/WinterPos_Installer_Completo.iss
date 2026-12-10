; =====================================================================
; INSTALADOR COMPLETO OFFLINE DE WINTERPOS PUNTO DE VENTA (VERSION ~350MB)
; INCLUYE MOTOR POSTGRESQL DESATENDIDO E INTEGRACIÓN OFFLINE
; =====================================================================

#define MyAppName "WinterPos Punto de Venta (Completo Offline)"
#ifexist "version.iss"
  #include "version.iss"
#else
  #define MyAppVersion "1.1.0"
#endif
#define MyAppPublisher "WinterPos AL"
#define MyAppURL "https://winterpos.local"
#define MyAppExeName "Iniciar_WinterPos.vbs"

[Setup]
AppId={{D3F9B7A2-7E81-4C09-8F2B-9C8D4E1A5B3C}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\WinterPos
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\installer_output
OutputBaseFilename=WinterPosSetup_Completo_Offline
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
SetupIconFile=app_icon.ico
UninstallDisplayIcon={app}\installer\app_icon.ico
WizardImageFile=wizard_sidebar.bmp
WizardSmallImageFile=wizard_small.bmp

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "autostartbackend"; Description: "🚀 Iniciar Servidor WinterPOS en segundo plano al encender Windows (Recomendado para apertura instantánea y acceso en Red LAN)"; GroupDescription: "Rendimiento e Inicio Rápido:"; Flags: checkedonce
Name: "killnode"; Description: "🔄 Cerrar procesos Node.js en ejecución (Recomendado para aplicar actualizaciones limpias sin archivos bloqueados)"; GroupDescription: "Mantenimiento y Actualización:"; Flags: checkedonce
Name: "installpg"; Description: "🐘 Instalar Motor de Base de Datos PostgreSQL 15 (Recomendado para Servidor Central)"; GroupDescription: "Componentes del Servidor:"
Name: "installnode"; Description: "💚 Instalar Entorno de Ejecución Node.js v20 (Recomendado si la PC no posee Node.js previamente)"; GroupDescription: "Componentes del Servidor:"
Name: "firewallrules"; Description: "🛡️ Configurar reglas en Firewall de Windows (Puertos 5000 Web y 5432 Base de Datos para acceso en Red LAN)"; GroupDescription: "Configuración de Red y Seguridad:"; Flags: checkedonce
Name: "debugmode"; Description: "⚙️ Activar Modo Depuración / Debugger (Muestra la consola CMD con logs en vivo)"; GroupDescription: "Opciones de Auditoría:"; Flags: unchecked
Name: "power247"; Description: "🔋 Optimizar energía de Windows para Servidor POS 24/7 (Desactivar suspensión y apagado de disco)"; GroupDescription: "Adecuación Técnica para Producción:"; Flags: checkedonce
Name: "defenderexclusions"; Description: "🛡️ Excluir carpetas de PostgreSQL y WinterPos en Windows Defender (Evita bloqueos en la BD)"; GroupDescription: "Adecuación Técnica para Producción:"; Flags: checkedonce
Name: "winservice"; Description: "⚙️ Registrar Servicio Windows WinterPos (SYSTEM) con auto-recuperación (Permite auto-iniciar PostgreSQL sin UAC)"; GroupDescription: "Adecuación Técnica para Producción:"; Flags: checkedonce
Name: "runasadmin"; Description: "👑 Configurar icono de escritorio para ejecutar siempre como Administrador"; GroupDescription: "Adecuación Técnica para Producción:"; Flags: unchecked

[Files]
; Explicitly bundle PostgreSQL & Node.js installers for full offline installation
Source: "postgresql-installer.exe"; DestDir: "{app}\installer"; Flags: ignoreversion skipifsourcedoesntexist
Source: "postgresql-installer.exe.exe"; DestDir: "{app}\installer"; DestName: "postgresql-installer.exe"; Flags: ignoreversion skipifsourcedoesntexist
Source: "node-installer.msi"; DestDir: "{app}\installer"; Flags: ignoreversion skipifsourcedoesntexist
Source: "node-installer.msi.msi"; DestDir: "{app}\installer"; DestName: "node-installer.msi"; Flags: ignoreversion skipifsourcedoesntexist

; Icono principal del sistema
Source: "app_icon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "app_icon.ico"; DestDir: "{app}\installer"; Flags: ignoreversion
Source: "wizard_card.bmp"; Flags: dontcopy

; Launchers and root scripts
Source: "..\Iniciar_WinterPos.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Iniciar_WinterPos.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Iniciar_Servicio_Fondo.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Iniciar_Servicio_Fondo.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Reiniciar_Servidor_WinterPos.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Detener_Servidor_WinterPos.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist_root\desktop-main.js"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\desktop-main.js"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist

; Protected Backend (Takes obfuscated files from dist_backend)
Source: "..\dist_backend\*"; DestDir: "{app}\backend"; Flags: ignoreversion recursesubdirs createallsubdirs
; Backend runtime dependencies (Node modules)
Source: "..\backend\node_modules\*"; DestDir: "{app}\backend\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: ".cache\*,**\.cache\*"

; Compiled Frontend Dist (React Vite)
Source: "..\WinterPosAL\dist\*"; DestDir: "{app}\WinterPosAL\dist"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; Modo Silencioso Principal (Por defecto para Cajero / Operario) - Usa wscript para garantizar 0 ventanas de CMD
Name: "{group}\WinterPosAL"; Filename: "wscript.exe"; Parameters: """{app}\{#MyAppExeName}"""; WorkingDir: "{app}"; IconFilename: "{app}\app_icon.ico"; IconIndex: 0
Name: "{autodesktop}\WinterPosAL"; Filename: "wscript.exe"; Parameters: """{app}\{#MyAppExeName}"""; WorkingDir: "{app}"; Tasks: desktopicon; IconFilename: "{app}\app_icon.ico"; IconIndex: 0

; Inicio automatico con Windows (Startup)
Name: "{autostartup}\WinterPos Server"; Filename: "wscript.exe"; Parameters: """{app}\Iniciar_Servicio_Fondo.vbs"""; WorkingDir: "{app}"; Tasks: autostartbackend; IconFilename: "{app}\app_icon.ico"; IconIndex: 0; Check: ShouldCreateStartupShortcut

; Utilidades de mantenimiento en Menu Inicio
Name: "{group}\Utilidades\Reiniciar Servidor WinterPOS"; Filename: "{app}\Reiniciar_Servidor_WinterPos.bat"; IconFilename: "{app}\app_icon.ico"; IconIndex: 0
Name: "{group}\Utilidades\Detener Servidor WinterPOS"; Filename: "{app}\Detener_Servidor_WinterPos.bat"; IconFilename: "{app}\app_icon.ico"; IconIndex: 0

; Modo Depuración / Debugger (Si se selecciona la casilla Debugger)
Name: "{autodesktop}\WinterPosAL (Debug CMD)"; Filename: "{app}\Iniciar_WinterPos.bat"; Tasks: desktopicon; IconFilename: "{app}\app_icon.ico"; IconIndex: 0; Check: IsDebugModeSelected

; Acceso directo de diagnóstico permanente en Menú Inicio
Name: "{group}\WinterPosAL - Modo Depuración (Logs CMD)"; Filename: "{app}\Iniciar_WinterPos.bat"; IconFilename: "{app}\app_icon.ico"; IconIndex: 0

[UninstallRun]
Filename: "taskkill"; Parameters: "/F /IM node.exe"; Flags: runhidden
[Dirs]
Name: "{app}"; Permissions: users-full
Name: "{app}\data"; Permissions: users-full
Name: "{app}\data\product_images"; Permissions: users-full
Name: "{app}\backend\data"; Permissions: users-full
Name: "{app}\backend\data\product_images"; Permissions: users-full

[Run]
; Terminar procesos Node previos si se seleccionó la tarea de actualización limpia
Filename: "taskkill"; Parameters: "/F /IM node.exe"; Flags: runhidden; Check: WizardIsTaskSelected('killnode')

; Otorgar permisos totales de escritura en la carpeta de instalación (licenciamiento y datos)
Filename: "icacls"; Parameters: """{app}"" /grant Users:(OI)(CI)F /T"; Flags: runhidden; StatusMsg: "Configurando permisos de escritura para licencia y datos..."

; Install Node.js silently if selected by user and installer exists
Filename: "msiexec.exe"; Parameters: "/i ""{app}\installer\node-installer.msi"" /qn /norestart"; Flags: runhidden; StatusMsg: "Instalando entorno Node.js v20 en segundo plano..."; Check: ShouldInstallNode

; Install PostgreSQL silently in Server Mode if PostgreSQL installer is present in installer folder and selected
Filename: "{app}\installer\postgresql-installer.exe"; Parameters: "--mode unattended --superpassword postgres --serverport 5432"; Flags: runhidden; StatusMsg: "Instalando motor PostgreSQL 15 en segundo plano (Modo Offline)..."; Check: ShouldInstallPg

; Register Windows Service automatically (Runs silently in background)
Filename: "cmd.exe"; Parameters: "/c node ""{app}\backend\service\install_service.js"""; Flags: runhidden; StatusMsg: "Registrando servicio Windows WinterPos (SYSTEM)..."; Check: ShouldInstallWinService
Filename: "sc.exe"; Parameters: "failure WinterPosBackendService reset= 60 actions= restart/5000/restart/5000/restart/10000"; Flags: runhidden; Check: ShouldInstallWinService

; Limpiar reglas duplicadas antiguas y configurar regla única para Servidor Web (Puerto 5000)
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""WinterPos Server (Puerto 5000)"""; Flags: runhidden; Check: IsFirewallTaskSelected
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""WinterPos Server (Puerto 5000)"" dir=in action=allow protocol=TCP localport=5000 profile=any"; Flags: runhidden; StatusMsg: "Configurando Cortafuegos de Windows (Puerto 5000)..."; Check: IsFirewallTaskSelected

; Limpiar reglas duplicadas antiguas y configurar regla única para PostgreSQL (Puerto 5432) en Servidor Principal
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""PostgreSQL Server (Puerto 5432)"""; Flags: runhidden; Check: ShouldConfigurePgFirewall
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""PostgreSQL Server (Puerto 5432)"" dir=in action=allow protocol=TCP localport=5432 profile=any"; Flags: runhidden; StatusMsg: "Configurando Cortafuegos de Windows (Puerto 5432)..."; Check: ShouldConfigurePgFirewall

; Launch program
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: shellexec postinstall skipifsilent

[Code]
var
  AuthPage: TWizardPage;
  UserEdit: TNewEdit;
  PassEdit: TNewEdit;
  ShowPassCheck: TNewCheckBox;
  RolePage: TWizardPage;
  ServerRadio: TRadioButton;
  ClientRadio: TRadioButton;
  IpPage: TWizardPage;
  IpEdit: TNewEdit;
  IpLabel: TNewStaticText;
  HelpText: TNewStaticText;

function IsDebugModeSelected: Boolean;
begin
  Result := WizardIsTaskSelected('debugmode');
end;

function IsFirewallTaskSelected: Boolean;
begin
  Result := WizardIsTaskSelected('firewallrules');
end;

function IsServerModeSelected: Boolean;
begin
  Result := (ServerRadio <> nil) and ServerRadio.Checked;
end;

function ShouldInstallWinService: Boolean;
begin
  Result := IsServerModeSelected and WizardIsTaskSelected('winservice');
end;

function ShouldCreateStartupShortcut: Boolean;
begin
  Result := not ShouldInstallWinService;
end;

function ShouldConfigurePgFirewall: Boolean;
begin
  Result := IsFirewallTaskSelected and IsServerModeSelected;
end;

function IsNodeInstalled: Boolean;
begin
  Result := RegKeyExists(HKLM, 'SOFTWARE\Node.js') or 
            RegKeyExists(HKLM, 'SOFTWARE\WOW6432Node\Node.js') or 
            FileExists('C:\Program Files\nodejs\node.exe') or 
            FileExists('C:\Program Files (x86)\nodejs\node.exe');
end;

function IsPgInstalled: Boolean;
begin
  Result := RegKeyExists(HKLM, 'SOFTWARE\PostgreSQL\Services') or 
            RegKeyExists(HKLM, 'SOFTWARE\PostgreSQL\Installations') or 
            FileExists('C:\Program Files\PostgreSQL\15\bin\postgres.exe') or
            FileExists('C:\Program Files\PostgreSQL\16\bin\postgres.exe') or
            FileExists('C:\Program Files\PostgreSQL\14\bin\postgres.exe');
end;

function ShouldInstallPg: Boolean;
begin
  Result := WizardIsTaskSelected('installpg') and FileExists(ExpandConstant('{app}\installer\postgresql-installer.exe'));
end;

function ShouldInstallNode: Boolean;
begin
  Result := WizardIsTaskSelected('installnode') and FileExists(ExpandConstant('{app}\installer\node-installer.msi'));
end;

procedure OnShowPassCheckClick(Sender: TObject);
begin
  if (ShowPassCheck <> nil) and (PassEdit <> nil) then
  begin
    if ShowPassCheck.Checked then
      PassEdit.PasswordChar := #0
    else
      PassEdit.PasswordChar := '*';
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (AuthPage <> nil) and (CurPageID = AuthPage.ID) then
  begin
    if (Trim(UserEdit.Text) <> 'laguna12') or (PassEdit.Text <> 'Osopolar*01') then
    begin
      MsgBox('⛔ ACCESO DENEGADO' + #13#10 + #13#10 +
             'El usuario o la contraseña de instalación son incorrectos.' + #13#10 +
             'No está autorizado para instalar este software en este equipo.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

function IsPgSetupPresentAndServerMode: Boolean;
begin
  Result := ServerRadio.Checked and FileExists(ExpandConstant('{app}\installer\postgresql-installer.exe'));
end;

procedure InitializeWizard;
var
  InfoLabel: TNewStaticText;
  UserLabel: TNewStaticText;
  PassLabel: TNewStaticText;
  CardImage: TBitmapImage;
  CardImage2: TBitmapImage;
  CardFile: string;
begin
  ExtractTemporaryFile('wizard_card.bmp');
  CardFile := ExpandConstant('{tmp}\wizard_card.bmp');

  // Detección automática: Si Node.js o PostgreSQL ya están instalados en el sistema, desmarcar casillas por defecto
  if IsNodeInstalled then
    WizardSelectTasks('!installnode');
    
  if IsPgInstalled then
    WizardSelectTasks('!installpg');

  // Page 0: Autenticación de Seguridad de Instalador
  AuthPage := CreateCustomPage(wpWelcome, '🔒 Autenticación de Seguridad del Instalador', 'Ingrese las credenciales autorizadas del técnico para desbloquear la instalación.');

  // Visual card branding preview
  CardImage := TBitmapImage.Create(AuthPage);
  CardImage.Parent := AuthPage.Surface;
  CardImage.Left := ScaleX(290);
  CardImage.Top := ScaleY(10);
  CardImage.Width := ScaleX(175);
  CardImage.Height := ScaleY(205);
  CardImage.Stretch := True;
  CardImage.AutoSize := False;
  if FileExists(CardFile) then
    CardImage.Bitmap.LoadFromFile(CardFile);

  InfoLabel := TNewStaticText.Create(AuthPage);
  InfoLabel.Parent := AuthPage.Surface;
  InfoLabel.Left := ScaleX(10);
  InfoLabel.Top := ScaleY(10);
  InfoLabel.Width := ScaleX(270);
  InfoLabel.WordWrap := True;
  InfoLabel.Caption := 'Este paquete de instalación está protegido. Para continuar con la instalación de WinterPos en este equipo, introduzca las credenciales autorizadas:';

  UserLabel := TNewStaticText.Create(AuthPage);
  UserLabel.Parent := AuthPage.Surface;
  UserLabel.Left := ScaleX(10);
  UserLabel.Top := ScaleY(65);
  UserLabel.Caption := 'Usuario de Instalación:';
  UserLabel.Font.Style := [fsBold];

  UserEdit := TNewEdit.Create(AuthPage);
  UserEdit.Parent := AuthPage.Surface;
  UserEdit.Left := ScaleX(10);
  UserEdit.Top := ScaleY(85);
  UserEdit.Width := ScaleX(265);
  UserEdit.Text := '';

  PassLabel := TNewStaticText.Create(AuthPage);
  PassLabel.Parent := AuthPage.Surface;
  PassLabel.Left := ScaleX(10);
  PassLabel.Top := ScaleY(125);
  PassLabel.Caption := 'Contraseña de Acceso:';
  PassLabel.Font.Style := [fsBold];

  PassEdit := TNewEdit.Create(AuthPage);
  PassEdit.Parent := AuthPage.Surface;
  PassEdit.Left := ScaleX(10);
  PassEdit.Top := ScaleY(145);
  PassEdit.Width := ScaleX(265);
  PassEdit.PasswordChar := '*';
  PassEdit.Text := '';

  ShowPassCheck := TNewCheckBox.Create(AuthPage);
  ShowPassCheck.Parent := AuthPage.Surface;
  ShowPassCheck.Left := ScaleX(10);
  ShowPassCheck.Top := ScaleY(180);
  ShowPassCheck.Width := ScaleX(265);
  ShowPassCheck.Caption := '👁️ Mostrar contraseña';
  ShowPassCheck.OnClick := @OnShowPassCheckClick;

  // Page 1: Role Selection
  RolePage := CreateCustomPage(AuthPage.ID, 'Modo de Instalación (Completo Offline)', 'Seleccione el rol de este equipo en el sistema de ventas.');
  
  CardImage2 := TBitmapImage.Create(RolePage);
  CardImage2.Parent := RolePage.Surface;
  CardImage2.Left := ScaleX(295);
  CardImage2.Top := ScaleY(10);
  CardImage2.Width := ScaleX(170);
  CardImage2.Height := ScaleY(205);
  CardImage2.Stretch := True;
  CardImage2.AutoSize := False;
  if FileExists(CardFile) then
    CardImage2.Bitmap.LoadFromFile(CardFile);

  ServerRadio := TRadioButton.Create(RolePage);
  ServerRadio.Parent := RolePage.Surface;
  ServerRadio.Left := ScaleX(10);
  ServerRadio.Top := ScaleY(10);
  ServerRadio.Width := ScaleX(275);
  ServerRadio.Caption := '🖥️ Servidor Principal (Caja 1 / Central)';
  ServerRadio.Font.Style := [fsBold];
  ServerRadio.Checked := True;

  HelpText := TNewStaticText.Create(RolePage);
  HelpText.Parent := RolePage.Surface;
  HelpText.Left := ScaleX(26);
  HelpText.Top := ScaleY(34);
  HelpText.Width := ScaleX(260);
  HelpText.WordWrap := True;
  HelpText.Caption := 'Configura la PC central con PostgreSQL, Node.js y componentes locales sin requerir internet.';

  ClientRadio := TRadioButton.Create(RolePage);
  ClientRadio.Parent := RolePage.Surface;
  ClientRadio.Left := ScaleX(10);
  ClientRadio.Top := ScaleY(105);
  ClientRadio.Width := ScaleX(275);
  ClientRadio.Caption := '💻 Caja Secundaria (Terminal LAN)';
  ClientRadio.Font.Style := [fsBold];

  HelpText := TNewStaticText.Create(RolePage);
  HelpText.Parent := RolePage.Surface;
  HelpText.Left := ScaleX(26);
  HelpText.Top := ScaleY(129);
  HelpText.Width := ScaleX(260);
  HelpText.WordWrap := True;
  HelpText.Caption := 'Se conecta a la PC Servidor por la red local (Wi-Fi o Cable Ethernet) para facturación concurrente.';

  // Page 2: Server IP Configuration
  IpPage := CreateCustomPage(RolePage.ID, 'Configuración de Red Local (LAN)', 'Especifique la IP del Servidor Principal.');

  IpLabel := TNewStaticText.Create(IpPage);
  IpLabel.Parent := IpPage.Surface;
  IpLabel.Left := ScaleX(16);
  IpLabel.Top := ScaleY(16);
  IpLabel.Caption := 'Dirección IP de la PC Servidor Principal:';

  IpEdit := TNewEdit.Create(IpPage);
  IpEdit.Parent := IpPage.Surface;
  IpEdit.Left := ScaleX(16);
  IpEdit.Top := ScaleY(40);
  IpEdit.Width := ScaleX(250);
  IpEdit.Text := '192.168.11.40';

  HelpText := TNewStaticText.Create(IpPage);
  HelpText.Parent := IpPage.Surface;
  HelpText.Left := ScaleX(16);
  HelpText.Top := ScaleY(80);
  HelpText.Width := ScaleX(440);
  HelpText.WordWrap := True;
  HelpText.Caption := '💡 Ayuda: Si este equipo es la Caja Secundaria, introduzca la dirección IP local de la PC Servidor (ejemplo: 192.168.11.40). En la PC Servidor puede averiguar la IP ejecutando "cmd" y luego "ipconfig".';
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  if (PageID = IpPage.ID) and (ServerRadio.Checked) then
    Result := True
  else
    Result := False;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  EnvContent: string;
  EnvFile: string;
  ServerHost: string;
  ResultCode: Integer;
begin
  if CurStep = ssInstall then
  begin
    if WizardIsTaskSelected('killnode') then
    begin
      Exec('taskkill.exe', '/F /IM node.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      Sleep(400);
    end;
  end;

  if CurStep = ssPostInstall then
  begin
    if ServerRadio.Checked then
    begin
      ServerHost := 'localhost';
      EnvContent := 
        'PORT=5000' + #13#10 +
        'DB_USER=postgres' + #13#10 +
        'DB_PASSWORD=postgres' + #13#10 +
        'DB_HOST=' + ServerHost + #13#10 +
        'DB_PORT=5432' + #13#10 +
        'DB_DATABASE=Winter' + #13#10 +
        'IS_SECONDARY_TERMINAL=false' + #13#10 +
        'DEFAULT_TERMINAL=CAJA_01' + #13#10;
    end
    else
    begin
      ServerHost := IpEdit.Text;
      EnvContent := 
        'PORT=5000' + #13#10 +
        'DB_USER=postgres' + #13#10 +
        'DB_PASSWORD=postgres' + #13#10 +
        'DB_HOST=' + ServerHost + #13#10 +
        'DB_PORT=5432' + #13#10 +
        'DB_DATABASE=Winter' + #13#10 +
        'IS_SECONDARY_TERMINAL=true' + #13#10 +
        'DEFAULT_TERMINAL=CAJA_02' + #13#10;
    end;

    EnvFile := ExpandConstant('{app}\backend\.env');
    SaveStringToFile(EnvFile, EnvContent, False);

    // Configurar auto-recuperacion nativa de Windows para PostgreSQL (100% invisible, sin CMD) solo en Servidor Central
    if ServerRadio.Checked then
    begin
      Exec('sc.exe', 'failure postgresql-x64-19 reset= 60 actions= restart/5000/restart/5000/restart/10000', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      Exec('sc.exe', 'failure postgresql-x64-18 reset= 60 actions= restart/5000/restart/5000/restart/10000', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      Exec('sc.exe', 'failure postgresql-x64-17 reset= 60 actions= restart/5000/restart/5000/restart/10000', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      Exec('sc.exe', 'failure postgresql-x64-16 reset= 60 actions= restart/5000/restart/5000/restart/10000', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      Exec('sc.exe', 'failure postgresql-x64-15 reset= 60 actions= restart/5000/restart/5000/restart/10000', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

      // Optimizar energía de Windows para Servidor POS 24/7 (sin suspensión ni apagado de disco)
      if WizardIsTaskSelected('power247') then
      begin
        Exec('powercfg.exe', '/change standby-timeout-ac 0', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
        Exec('powercfg.exe', '/change hibernate-timeout-ac 0', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
        Exec('powercfg.exe', '/change disk-timeout-ac 0', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      end;

      // Excluir carpetas de WinterPos y PostgreSQL data en Windows Defender (100% silencioso)
      if WizardIsTaskSelected('defenderexclusions') then
      begin
        Exec('powershell.exe', '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "try { Add-MpPreference -ExclusionPath ''' + ExpandConstant('{app}') + ''' -ErrorAction SilentlyContinue; Get-ChildItem ''C:\Program Files\PostgreSQL\*\data'' -Directory -ErrorAction SilentlyContinue | ForEach-Object { Add-MpPreference -ExclusionPath $_.FullName -ErrorAction SilentlyContinue } } catch {}"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      end;
    end;

    // Configurar flag oficial RunAsAdmin en acceso directo de escritorio si el técnico lo marcó
    if WizardIsTaskSelected('runasadmin') then
    begin
      Exec('powershell.exe', '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "try { $p = ''' + ExpandConstant('{autodesktop}\WinterPosAL.lnk') + '''; if (Test-Path -LiteralPath $p) { $b=[System.IO.File]::ReadAllBytes($p); if($b.Length -gt 21){ $b[21]=$b[21] -bor 0x20; [System.IO.File]::WriteAllBytes($p,$b) } } } catch {}"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    end;
  end;
end;
