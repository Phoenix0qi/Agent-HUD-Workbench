[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][string]$MakeNsis,
    [Parameter(Mandatory)][string]$WebViewBootstrapper,
    [string]$FromPackage
)
# Build from a clean source snapshot. Use a fresh directory for every release.
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$out=[IO.Path]::GetFullPath($OutputDirectory)
if(Test-Path -LiteralPath $out){throw 'Use a new output directory.'}
$compiler=(Resolve-Path -LiteralPath $MakeNsis).Path
$bootstrap=(Resolve-Path -LiteralPath $WebViewBootstrapper).Path
if($FromPackage){$FromPackage=(Resolve-Path -LiteralPath $FromPackage).Path}
$release=Join-Path $out 'release'
$pkg=Join-Path $out 'package'
[void][IO.Directory]::CreateDirectory($release)
[void][IO.Directory]::CreateDirectory($pkg)
$names=@('Agent HUD.exe','agent-hud-engine.exe','agent-hud-mcp.exe')
$info=@('LICENSE','NOTICE','third-party.md')
function Get-ArchiveLine([string]$path) {
    (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()+'  '+[IO.Path]::GetFileName($path)
}
function New-CheckedZip([string]$filename,[hashtable]$entries,[switch]$StoreOnly){
    $level=if($StoreOnly){[IO.Compression.CompressionLevel]::NoCompression}else{[IO.Compression.CompressionLevel]::Optimal}
    $zip=[IO.Compression.ZipFile]::Open($filename,[IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach($key in ($entries.Keys | Sort-Object)) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$entries[$key],$key,$level)
        }
    } finally { $zip.Dispose() }
    $zip=[IO.Compression.ZipFile]::OpenRead($filename)
    try {
        if($zip.Entries.Count -ne $entries.Count){throw 'Unexpected archive manifest.'}
        foreach($e in $zip.Entries){
            $stream=$e.Open()
            try {
                if((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $entries[$e.FullName]).Hash){
                    throw "ZIP content mismatch for $($e.FullName)"
                }
            } finally { $stream.Dispose() }
        }
    } finally {$zip.Dispose()}
}
Push-Location -LiteralPath $root
try {
    $tauri='src/apps/desktop/src-tauri'
    $version=(Get-Content -Raw -Encoding UTF8 -LiteralPath "$tauri/tauri.session-chat.conf.json" | ConvertFrom-Json).version
    if ($version -notmatch '^\d+\.\d+\.\d+\+\d+$') {throw 'Unexpected product version.'}
    $number=$version.Replace('+','.')
    if($FromPackage) {
        $verified=Get-Content -LiteralPath (Join-Path $FromPackage 'SHA256SUMS.txt')
        foreach($name in $names) {
            $file=Join-Path $FromPackage $name
            if($verified -notcontains (Get-ArchiveLine $file)){throw "Package changed: $name"}
            Copy-Item -LiteralPath $file -Destination $pkg
        }
    } else {
        # Avoid embedding a machine-specific PDB path in the Windows binaries.
        $oldLink=$env:LINK
        try {
            $env:LINK="$oldLink /PDBALTPATH:%_PDB%"
            pnpm.cmd --filter @agent-hud/desktop exec tauri build --no-bundle --config src-tauri/tauri.session-chat.conf.json
            if($LASTEXITCODE){throw 'Tauri release failed.'}
        } finally { $env:LINK=$oldLink }
        $meta=cargo metadata --format-version 1 --no-deps --locked | ConvertFrom-Json
        if($LASTEXITCODE -ne 0 -or !$meta.target_directory){throw 'Cannot locate the Cargo output.'}
        $app=Join-Path $meta.target_directory 'release\Agent HUD.exe'
        Copy-Item -LiteralPath $app,"$tauri/resources/agent-hud-engine.exe","$tauri/resources/agent-hud-mcp.exe" -Destination $pkg
    }
    if((Get-Item -LiteralPath (Join-Path $pkg $names[0])).VersionInfo.ProductVersion -ne $version){throw 'Wrong executable version.'}
    Copy-Item -LiteralPath 'LICENSE','NOTICE','docs/third-party.md' -Destination $pkg
    $lines=foreach($name in ($names+$info)){Get-ArchiveLine (Join-Path $pkg $name)}
    [IO.File]::WriteAllLines((Join-Path $pkg 'SHA256SUMS.txt'),[string[]]$lines,[Text.Encoding]::ASCII)
    $prefix="Agent-HUD-Workbench-$number-x64"
    $setup=Join-Path $release "$prefix-setup.exe"
    $portable=Join-Path $release "$prefix-portable.exe"
    & "$PSScriptRoot/setup/New-WorkbenchSetup.ps1" -PackageDirectory $pkg -OutputFile $setup -MakeNsis $compiler -WebViewBootstrapper $bootstrap
    $icon=(Resolve-Path -LiteralPath "$tauri/icons/icon.ico").Path
    $params=@('/INPUTCHARSET','UTF8','/V2',"/DPACKAGE=$pkg","/DVERSION=$version","/DFILEVERSION=$number",
        "/DICONFILE=$icon","/DOUTPUT=$portable",(Join-Path $PSScriptRoot 'setup/portable.nsi'))
    & $compiler @params
    if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $portable)){throw 'Unable to build the portable launcher.'}
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    New-CheckedZip (Join-Path $release "$prefix-setup.zip") @{"$prefix-setup.exe"=$setup} -StoreOnly
    $files=@{}
    foreach($name in ($names+$info+@('SHA256SUMS.txt'))){$files["Agent HUD/$name"]=Join-Path $pkg $name}
    New-CheckedZip (Join-Path $release "$prefix-portable.zip") $files
    $hashes=Get-ChildItem -LiteralPath $release -File | Sort-Object Name | ForEach-Object { Get-ArchiveLine $_.FullName }
    [IO.File]::WriteAllLines((Join-Path $release 'SHA256SUMS.txt'),[string[]]$hashes,[Text.Encoding]::ASCII)
    $hashes
} finally { Pop-Location }
