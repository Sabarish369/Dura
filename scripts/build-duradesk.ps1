param([string]$Stage, [switch]$Portable)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '../duradesk'
$venv = Join-Path $source '.venv'
if ($Portable) { $venv = Join-Path $Stage 'venv' }
$python = Join-Path $venv 'Scripts/python.exe'

if (!(Test-Path $python)) {
    if (Get-Command py.exe -ErrorAction SilentlyContinue) {
        & py.exe -3.12 -m venv $venv
    } else {
        & python.exe -m venv $venv
    }
    if ($LASTEXITCODE -ne 0) { throw 'Install Python 3.12 x64 for the DuraDesk source build.' }
}
& $python -m pip install --disable-pip-version-check -r "$source/requirements.txt"
if ($LASTEXITCODE -ne 0) { throw 'DuraDesk dependency installation failed.' }
if (!$Portable) { return }
& $python -m pip install --disable-pip-version-check 'pyinstaller==6.18.0'
if ($LASTEXITCODE -ne 0) { throw 'DuraDesk packager installation failed.' }
$arguments = @('--noconfirm', '--onedir', '--name', 'DuraDesk', '--distpath', $Stage,
    '--workpath', "$Stage/py-build", '--specpath', $Stage, '--hidden-import', 'pynput.keyboard._win32',
    '--hidden-import', 'pynput.mouse._win32', '--hidden-import', 'pywinauto.controls.uiawrapper',
    '--collect-submodules', 'uvicorn', '--collect-submodules', 'pywinauto', '--collect-submodules', 'comtypes',
    "$source/dura_server.py")
& $python -m PyInstaller @arguments
if ($LASTEXITCODE -ne 0 -or !(Test-Path "$Stage/DuraDesk/DuraDesk.exe")) {
    throw 'DuraDesk packaging failed.'
}
