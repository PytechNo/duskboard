# Creates Desktop and Start menu shortcuts that open Duskboard from this checkout. Run it again if the folder moves.
$repo = Split-Path $PSScriptRoot
$electron = Join-Path $repo 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electron)) { throw 'Run npm ci first.' }
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
  $link = $shell.CreateShortcut((Join-Path $folder 'Duskboard.lnk'))
  $link.TargetPath = $electron
  $link.Arguments = '"' + $repo + '"'
  $link.WorkingDirectory = $repo
  $link.IconLocation = Join-Path $PSScriptRoot 'icon.ico'
  $link.Description = 'Duskboard task board'
  $link.Save()
  Write-Output ('Created ' + $link.FullName)
}
