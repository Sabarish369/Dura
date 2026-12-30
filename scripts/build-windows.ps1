param([switch]$Portable)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not [Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell on Windows x64.' }
foreach ($command in 'node.exe','dotnet.exe') {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "Missing $command. See README.md for prerequisites." }
}
if (-not (Test-Path node_modules/electron/install.js)) { throw 'Run npm ci --include=dev first.' }
& node.exe node_modules/electron/install.js
if ($LASTEXITCODE -ne 0 -or !(Test-Path node_modules/electron/dist/electron.exe)) { throw 'Electron download failed.' }

$fx = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
& "$fx\csc.exe" /nologo /target:exe /out:main\DuraGuard.exe /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll "/r:$fx\WPF\UIAutomationClient.dll" "/r:$fx\WPF\UIAutomationTypes.dll" "/r:$fx\WPF\WindowsBase.dll" main\GuardPhase2.cs main\Privacy.cs main\Volume.cs
if ($LASTEXITCODE -ne 0) { throw 'Windows privacy monitor compilation failed.' }

$stage = Join-Path $PWD ('dist/build-' + [guid]::NewGuid().ToString('N'))
$helper = Join-Path $stage 'helper'
& "$PSScriptRoot/build-duradesk.ps1" -Stage $stage -Portable:$Portable
& dotnet.exe publish os_helper/DuraUIA.csproj -c Release -r win-x64 --self-contained true -o $helper
if ($LASTEXITCODE -ne 0) { throw 'Windows accessibility helper compilation failed.' }
if (!$Portable) {
    Copy-Item "$helper\*" os_helper -Force -Recurse
    return
}

$root = Join-Path $stage 'Dura'
Copy-Item node_modules/electron/dist $root -Recurse
Rename-Item "$root\electron.exe" Dura.exe
$app = Join-Path $root 'resources/app'
New-Item -ItemType Directory -Path $app -Force | Out-Null
Copy-Item main,config,renderer,preload,vendor,package.json,README.md -Destination $app -Recurse
& "$PSScriptRoot/stage-pdf.ps1" -Destination $app
Copy-Item $helper "$app\os_helper" -Recurse
New-Item -ItemType Directory -Path "$app\duradesk" -Force | Out-Null
Copy-Item "$stage\DuraDesk" "$app\duradesk\runtime" -Recurse
Copy-Item duradesk/README.md,duradesk/requirements.txt "$app\duradesk"
$artifact = Join-Path $PWD 'dist/Dura-Windows-x64.zip'
& tar.exe -a -cf $artifact -C $stage Dura
if ($LASTEXITCODE -ne 0) { throw 'ZIP creation failed.' }
(Get-FileHash $artifact -Algorithm SHA256).Hash + '  Dura-Windows-x64.zip' | Set-Content "$artifact.sha256" -Encoding ascii
