[CmdletBinding()]
param([Parameter(Mandatory)][string]$PackageDirectory,[Parameter(Mandatory)][string]$OutputFile,
      [Parameter(Mandatory)][string]$MakeNsis,[Parameter(Mandatory)][string]$WebViewBootstrapper)
$ErrorActionPreference='Stop'
$package=(Resolve-Path -LiteralPath $PackageDirectory).Path
$compiler=(Resolve-Path -LiteralPath $MakeNsis).Path
$bootstrap=(Resolve-Path -LiteralPath $WebViewBootstrapper).Path
$signature=Get-AuthenticodeSignature -LiteralPath $bootstrap
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|, )O=Microsoft Corporation(?:,|$)') {
    throw 'Expected the Microsoft-signed Evergreen WebView2 bootstrapper.'
}
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..\..')).Path
$icon=(Resolve-Path -LiteralPath (Join-Path $root 'src\apps\desktop\src-tauri\icons\icon.ico')).Path
$codex=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\codex')).Path
$version=(Get-Item -LiteralPath (Join-Path $package 'Agent HUD.exe')).VersionInfo.ProductVersion
if ($version -notmatch '^(\d+)\.(\d+)\.(\d+)\+(\d+)$') {throw "Expected a workbench version: $version"}
$numbers=$Matches[1]+'.'+$Matches[2]+'.'+$Matches[3]+'.'+$Matches[4]
$output=[IO.Path]::GetFullPath($OutputFile)
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($output))
$lines=Get-Content -LiteralPath (Join-Path $package 'SHA256SUMS.txt')
foreach ($name in @('Agent HUD.exe','agent-hud-engine.exe','agent-hud-mcp.exe')) {
    $hash=(Get-FileHash -LiteralPath (Join-Path $package $name)).Hash
    if ($lines -notcontains ($hash+'  '+$name)) {throw "Frozen file hash differs: $name"}
}
$temp=Join-Path ([IO.Path]::GetTempPath()) ('hud-setup-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
    foreach ($name in @('deploy.ps1','setup-files.ps1')) {
        $content=[IO.File]::ReadAllText((Join-Path $PSScriptRoot $name))
        [IO.File]::WriteAllText((Join-Path $temp $name),$content,(New-Object Text.UTF8Encoding($true)))
    }
    $argsList=@('/INPUTCHARSET','UTF8','/V2',"/DPACKAGE=$package","/DVERSION=$version","/DFILEVERSION=$numbers",
        "/DCONTROL=$temp","/DCODEX=$codex","/DICONFILE=$icon","/DBOOTSTRAP=$bootstrap","/DOUTPUT=$output",
        (Join-Path $PSScriptRoot 'workbench.nsi'))
    & $compiler @argsList
    if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $output)){throw 'NSIS build failed'}
    [pscustomobject]@{path=$output;version=$version;sha256=(Get-FileHash -LiteralPath $output).Hash}
} finally {
    foreach ($name in @('deploy.ps1','setup-files.ps1')){[IO.File]::Delete((Join-Path $temp $name))}
    [IO.Directory]::Delete($temp,$false)
}
