; The setup program. Built by instalador.ps1, which fills dist\app and passes the values below.
; It installs for the current user only, so Windows does not ask for the administrator's password.

[Setup]
AppId={{#Id}
AppName={#Nome}
AppVersion={#Versao}
AppVerName={#Nome} {#Versao}
AppPublisher=Maestro Agents
VersionInfoVersion={#Versao}
DefaultDirName={autopf}\{#Nome}
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
AppMutex=MaestroAgents-{#Porta}
OutputDir=..\dist
OutputBaseFilename={#StringChange(Nome, " ", "-")}-Instalador-{#Versao}
SetupIconFile=maestro-agents.ico
UninstallDisplayIcon={app}\Maestro Agents.exe
WizardStyle=modern dynamic
WizardSmallImageFile=..\web\public\icon-192.png
WizardSmallImageFileDynamicDark=..\web\public\icon-192.png
WizardImageFile=instalador-lateral.png
WizardImageFileDynamicDark=instalador-lateral.png
Compression=lzma2/max
SolidCompression=yes

[Languages]
Name: "pt"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Messages]
SetupAppRunningError=O {#Nome} está aberto.%n%nFeche a janela dele e clique em OK para continuar, ou em Cancelar para sair. As conversas ficam guardadas.
UninstallAppRunningError=O {#Nome} está aberto.%n%nFeche a janela dele e clique em OK para continuar, ou em Cancelar para sair.
ConfirmUninstall=Quer mesmo desinstalar o %1?%n%nSeus projetos, conversas e notas continuam neste computador.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"

[InstallDelete]
; An update must not leave files of the previous version behind.
Type: filesandordirs; Name: "{app}\server"
Type: filesandordirs; Name: "{app}\web"
Type: filesandordirs; Name: "{app}\cli"
Type: filesandordirs; Name: "{app}\node_modules"

[Files]
Source: "..\dist\app\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#WebView}"; DestDir: "{tmp}"; DestName: "webview2.exe"; Flags: deleteafterinstall; Check: NeedsWebView

[Icons]
Name: "{autoprograms}\{#Nome}"; Filename: "{app}\Maestro Agents.exe"
Name: "{autodesktop}\{#Nome}"; Filename: "{app}\Maestro Agents.exe"; Tasks: desktopicon

[Run]
Filename: "{tmp}\webview2.exe"; Parameters: "/silent /install"; StatusMsg: "Instalando um componente da Microsoft..."; Check: NeedsWebView
Filename: "{app}\Maestro Agents.exe"; Description: "{cm:LaunchProgram,{#Nome}}"; Flags: nowait postinstall skipifsilent
; An update runs without questions (scripts\launch.mjs), and Maestro comes back by itself.
Filename: "{app}\Maestro Agents.exe"; Flags: nowait; Check: WizardSilent

[UninstallRun]
Filename: "{app}\node\node.exe"; Parameters: """{app}\server\uninstall.mjs"""; Flags: runhidden; RunOnceId: "Limpar"

[Code]
// The window of the program is drawn by WebView2. Windows 11 has it; an old Windows 10 may not.
function NeedsWebView: Boolean;
var
  V: String;
begin
  Result := not (
    (RegQueryStringValue(HKLM32, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', V) and (V <> '') and (V <> '0.0.0.0')) or
    (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', V) and (V <> '') and (V <> '0.0.0.0')));
end;
