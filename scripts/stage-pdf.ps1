param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$root=Join-Path $Destination 'node_modules'
$modules=@('pdfjs-dist','@napi-rs/canvas','@napi-rs/canvas-win32-x64-msvc','node-readable-to-web-readable-stream')
foreach($module in $modules){
    $target=Join-Path $root $module
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    $source=Join-Path 'node_modules' $module
    if($module -eq 'pdfjs-dist'){
        $build=Join-Path $target 'legacy/build'
        New-Item -ItemType Directory -Path $build -Force | Out-Null
        Copy-Item "$source/legacy/build/pdf.mjs","$source/legacy/build/pdf.worker.mjs" -Destination $build -Force
        Copy-Item "$source/package.json","$source/LICENSE" -Destination $target -Force
    }else{
        Copy-Item "$source/*" -Destination $target -Force -Recurse
    }
}
