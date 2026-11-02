# Builds the desktop app "Maestro Agents.exe" (native window with WebView2, server hidden underneath)
# and creates the "Maestro Agents" shortcut on the Desktop.  Run with:  npm run atalho
# Needs Windows 10/11 (.NET Framework 4.x csc.exe and the WebView2 Runtime ship with it).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desk = Join-Path $root 'desktop'
$lib = Join-Path $desk 'lib'
$icon = Join-Path $desk 'maestro-agents.ico'
$exe = Join-Path $root 'Maestro Agents.exe'
$sdkVersion = '1.0.4258.31'  # NuGet package Microsoft.Web.WebView2

# 1. WebView2 SDK (only the 3 DLLs the app needs), downloaded once from nuget.org.
$stamp = Join-Path $lib "webview2-$sdkVersion.txt"
if (-not (Test-Path $stamp)) {
  Write-Host "Baixando o WebView2 SDK $sdkVersion (nuget.org)..."
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("webview2-sdk-" + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $zip = Join-Path $tmp 'webview2.zip'
    Invoke-WebRequest -UseBasicParsing "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg" -OutFile $zip
    Expand-Archive $zip -DestinationPath (Join-Path $tmp 'pkg')
    if (Test-Path $lib) { Remove-Item -Recurse -Force $lib }
    New-Item -ItemType Directory -Path $lib | Out-Null
    Copy-Item (Join-Path $tmp 'pkg\lib\net462\Microsoft.Web.WebView2.Core.dll') $lib
    Copy-Item (Join-Path $tmp 'pkg\lib\net462\Microsoft.Web.WebView2.WinForms.dll') $lib
    Copy-Item (Join-Path $tmp 'pkg\runtimes\win-x64\native\WebView2Loader.dll') $lib
    Set-Content -Path $stamp -Value $sdkVersion
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
}

# 2. Compile the exe with the C# compiler that ships with Windows.
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw 'csc.exe (.NET Framework 4.x) nao encontrado.' }
& $csc /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ `
  /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Management.dll `
  "/reference:$lib\Microsoft.Web.WebView2.Core.dll" "/reference:$lib\Microsoft.Web.WebView2.WinForms.dll" `
  "/win32icon:$icon" "/out:$exe" (Join-Path $desk 'MaestroAgents.cs')
if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o Maestro Agents.exe' }
Write-Host "Programa criado: $exe"

# 3. Desktop shortcut.
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Maestro Agents.lnk'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = $exe
$s.WorkingDirectory = $root
$s.IconLocation = "$exe,0"
$s.WindowStyle = 1
$s.Description = 'Abre o Maestro Agents'
$s.Save()
Write-Host "Atalho criado: $lnk"
