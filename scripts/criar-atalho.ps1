# Creates the "Maestro Agents" shortcut on the Desktop, pointing at "Maestro Agents.cmd".
# Run it again if the project folder moves:  npm run atalho
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'Maestro Agents.lnk'

$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($lnk)
$s.TargetPath = Join-Path $root 'Maestro Agents.cmd'
$s.WorkingDirectory = $root
$s.IconLocation = (Join-Path $root 'scripts\maestro-agents.ico') + ',0'
$s.WindowStyle = 7  # minimized: the server window waits in the taskbar
$s.Description = 'Abre o Maestro Agents'
$s.Save()

Write-Host "Atalho criado: $lnk"
