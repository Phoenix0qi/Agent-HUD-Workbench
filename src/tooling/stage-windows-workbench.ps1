# Prepare the local Windows runtime and Explorer shortcuts for a portable workspace.
[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$PackageDirectory)
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $PackageDirectory).Path
$names = @('Agent HUD.exe', 'agent-hud-engine.exe', 'agent-hud-mcp.exe')
$sample = Join-Path $source '示例会话.json'
if (!(Test-Path -LiteralPath $sample -PathType Leaf)) { throw "Missing sample scenario: $sample" }
$root = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'app.agenthud.sessionchat\runtime'))
[IO.Directory]::CreateDirectory($root) | Out-Null
$hashes = @{}
$sha = [Security.Cryptography.SHA256]::Create()
$manifest = [IO.MemoryStream]::new()
try {
    foreach ($name in $names) {
        $stream = [IO.File]::OpenRead((Join-Path $source $name))
        try { $digest = $sha.ComputeHash($stream) } finally { $stream.Dispose() }
        $hashes[$name] = [BitConverter]::ToString($digest).Replace('-', '')
        $encoded = [Text.Encoding]::UTF8.GetBytes($name)
        $manifest.Write($encoded, 0, $encoded.Length)
        $manifest.WriteByte(0)
        $manifest.Write($digest, 0, $digest.Length)
    }
    $key = [BitConverter]::ToString($sha.ComputeHash($manifest.ToArray())).Replace('-', '').ToLowerInvariant()
} finally {
    $manifest.Dispose()
    $sha.Dispose()
}
function Test-Generation([string]$folder) {
    foreach ($name in $names) {
        $target = Join-Path $folder $name
        if (!(Test-Path -LiteralPath $target -PathType Leaf) -or (Get-FileHash -LiteralPath $target).Hash -ne $hashes[$name]) { return $false }
    }
    return $true
}
$staging = $null
try {
    for ($n = 0; ; $n++) {
        $label = if ($n -eq 0) { $key } else { "$key-$n" }
        $directory = Join-Path $root $label
        if (Test-Path -LiteralPath $directory) {
            if (Test-Generation $directory) { break }
            continue
        }
        if (!$staging) {
            $staging = Join-Path $root ('.install-' + [Guid]::NewGuid().ToString('N'))
            [IO.Directory]::CreateDirectory($staging) | Out-Null
            foreach ($name in $names) { [IO.File]::Copy((Join-Path $source $name), (Join-Path $staging $name)) }
            if (!(Test-Generation $staging)) { throw 'Runtime files changed during staging.' }
        }
        if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($staging)) -ne $root -or [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($directory)) -ne $root) { throw 'Unexpected cache directory.' }
        try { [IO.Directory]::Move($staging, $directory); $staging = $null; break }
        catch [IO.IOException] {
            if (!(Test-Path -LiteralPath $directory)) { throw }
            if (Test-Generation $directory) { break }
        }
    }
} finally {
    if ($staging -and [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($staging)) -eq $root) {
        foreach ($name in $names) { [IO.File]::Delete((Join-Path $staging $name)) }
        [IO.Directory]::Delete($staging, $false)
    }
}
$shell = New-Object -ComObject WScript.Shell
foreach ($entry in @('启动工作台','示例预览')) {
    $link = $shell.CreateShortcut((Join-Path $source "$entry.lnk"))
    $link.TargetPath = Join-Path $directory 'Agent HUD.exe'
    $link.WorkingDirectory = $source
    $link.Arguments = if ($entry -eq '示例预览') { '--demo-script "' + $sample + '"' } else { '' }
    $link.Description = 'Agent HUD 会话工作台 · ' + $entry
    $link.Save()
}
$directory
