# Builds the setup program that people download: dist\Maestro-Agents-Instalador-<version>.exe
# Run with:  npm run instalador
# Everything goes inside it, Node included, so whoever installs needs nothing else. What is downloaded is kept in
# desktop\cache and checked: Node and Inno Setup by hash, the WebView2 installer by Microsoft's signature.
param([string]$Name = 'Maestro Agents', [string]$Id = '{8F0B5C1E-53B0-4B0E-9C39-2D4A7E61B7A4}', [string]$Port = '4317')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # the progress bar makes downloads many times slower
$root = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $PSScriptRoot 'cache'
$dist = Join-Path $root 'dist'
$app = Join-Path $dist 'app'
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

$node = 'node-v24.24.0-win-x64'
$nodeHash = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$inno = '7.1.1'
$innoHash = '116cc1548c861f2f9bb9aef9b3017ed834e49804b6435853a8b6ba2e8f76ba67'

function Get-Checked($url, $file, $hash) {
  if (-not (Test-Path $file)) {
    Write-Host "Baixando $url"
    Invoke-WebRequest -UseBasicParsing $url -OutFile "$file.part"
    if ((Get-FileHash "$file.part" -Algorithm SHA256).Hash -ne $hash) { throw "O arquivo baixado nao e o esperado: $url" }
    Move-Item "$file.part" $file
  }
}
function Invoke-Checked($what, [scriptblock]$run) {
  & $run
  if ($LASTEXITCODE -ne 0) { throw "Falhou: $what" }
}

# 1. Tools.
New-Item -ItemType Directory -Force $cache | Out-Null
$nodeZip = Join-Path $cache "$node.zip"
Get-Checked "https://nodejs.org/dist/$($node.Split('-')[1])/$node.zip" $nodeZip $nodeHash
if (-not (Test-Path (Join-Path $cache "$node\node.exe"))) { Expand-Archive $nodeZip -DestinationPath $cache -Force }
$innoZip = Join-Path $cache "innosetup-$inno.zip"
Get-Checked "https://api.nuget.org/v3-flatcontainer/tools.innosetup/$inno/tools.innosetup.$inno.nupkg" $innoZip $innoHash
$innoDir = Join-Path $cache "innosetup-$inno"
if (-not (Test-Path (Join-Path $innoDir 'tools\ISCC.exe'))) { Expand-Archive $innoZip -DestinationPath $innoDir -Force }
$webview = Join-Path $cache 'MicrosoftEdgeWebview2Setup.exe'
if (-not (Test-Path $webview)) { Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $webview }
$signed = Get-AuthenticodeSignature $webview
if ($signed.Status -ne 'Valid' -or $signed.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { Remove-Item $webview; throw 'O instalador do WebView2 nao esta assinado pela Microsoft.' }

# 2. The program's folder, as it will be on the other computer.
if (Test-Path $app) { Remove-Item -Recurse -Force $app }
New-Item -ItemType Directory -Force "$app\web", "$app\node", "$app\desktop" | Out-Null
Push-Location $root
try { Invoke-Checked 'compilar a interface' { npm run build --silent } } finally { Pop-Location }
Copy-Item -Recurse (Join-Path $root 'server') $app
Copy-Item -Recurse (Join-Path $root 'cli') $app
New-Item -ItemType Directory "$app\scripts" | Out-Null
Copy-Item (Join-Path $root 'scripts\launch.mjs') "$app\scripts"
Copy-Item -Recurse (Join-Path $root 'web\dist') "$app\web"
Copy-Item (Join-Path $root 'package.json'), (Join-Path $root 'package-lock.json') $app
Copy-Item (Join-Path $cache "$node\node.exe") "$app\node"
Push-Location $app
try { Invoke-Checked 'instalar as dependencias' { npm ci --omit=dev --no-audit --no-fund --silent } } finally { Pop-Location }
# The terminal library brings its sources and builds for other systems.
$pty = "$app\node_modules\node-pty"
'deps', 'src', 'third_party', 'typings', 'scripts', 'binding.gyp', 'prebuilds\darwin-arm64', 'prebuilds\darwin-x64', 'prebuilds\win32-arm64' |
  ForEach-Object { if (Test-Path "$pty\$_") { Remove-Item -Recurse -Force "$pty\$_" } }
Get-ChildItem -Recurse "$app\node_modules" -Include *.pdb, *.map | Remove-Item -Force
& (Join-Path $PSScriptRoot 'build.ps1') -Out "$app\Maestro Agents.exe"
Copy-Item -Recurse (Join-Path $PSScriptRoot 'lib') "$app\desktop"
Invoke-Checked 'juntar as licencas' { node (Join-Path $PSScriptRoot 'licencas.mjs') "$app\LICENCAS.txt" (Join-Path $cache "$node\LICENSE") }

# 3. The setup program.
Invoke-Checked 'montar o instalador' {
  & (Join-Path $innoDir 'tools\ISCC.exe') /Qp "/DVersao=$version" "/DNome=$Name" "/DId=$Id" "/DPorta=$Port" "/DWebView=$webview" (Join-Path $PSScriptRoot 'instalador.iss')
}
$file = Get-ChildItem $dist -Filter *.exe | Sort-Object LastWriteTime | Select-Object -Last 1
Write-Host ("Instalador criado: {0} ({1:N0} MB)" -f $file.FullName, ($file.Length / 1MB))
