# Shared deployment primitives. Windows PowerShell 5.1 is present on the supported desktop OS.
$ErrorActionPreference = 'Stop'
$regParent = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'
$officialKey = 'Agent HUD'
$customKey = 'AgentHUD.SessionWorkbench'
$menuTargets = [ordered]@{
    'Agent HUD.lnk'='Agent HUD.exe'
    'Agent HUD 会话工作台\启用 Codex 双端追问.lnk'='workbench-codex\启用 Codex 双端追问.cmd'
    'Agent HUD 会话工作台\导出浮窗设置.lnk'='workbench-codex\导出浮窗设置.cmd'
    'Agent HUD 会话工作台\导入浮窗设置.lnk'='workbench-codex\导入浮窗设置.cmd'
}
$utf8 = New-Object Text.UTF8Encoding($false)

function Confirm-PlainPath([string]$path,[string]$root) {
    $path=[IO.Path]::GetFullPath($path)
    $root=[IO.Path]::GetFullPath($root).TrimEnd('\')
    if ($path -ne $root -and !$path.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)) { throw "Out of scope: $path" }
    while ($true) {
        try {
            $flags=[IO.File]::GetAttributes($path)
            if (($flags -band [IO.FileAttributes]::ReparsePoint) -ne 0) {throw "安装路径包含链接或重解析点：$path"}
        } catch [IO.FileNotFoundException] {} catch [IO.DirectoryNotFoundException] {}
        if ($path -eq $root) { break }
        $path=[IO.Path]::GetDirectoryName($path)
    }
}

function Write-Atomic([string]$path, [string]$text) {
    $temp = $path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    try {
        [IO.File]::WriteAllText($temp, $text, $utf8)
        if ([IO.File]::Exists($path)) { [IO.File]::Replace($temp,$path,[NullString]::Value) }
        else { [IO.File]::Move($temp,$path) }
    } finally { [IO.File]::Delete($temp) }
}

function Read-Record([string]$path) {
    if ([IO.File]::Exists($path)) { return ([IO.File]::ReadAllText($path) | ConvertFrom-Json) }
    return $null
}

function Read-Registration([string]$name) {
    if ($Sandbox) { return (Read-Record (Join-Path $sandboxDir ($name + '.json'))) }
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$regParent\$name")
    if (!$key) { return $null }
    try {
        $result = [ordered]@{}
        foreach ($field in $key.GetValueNames()) { $result[$field]=$key.GetValue($field) }
        return [pscustomobject]$result
    } finally { $key.Dispose() }
}

function Set-OfficialVisibility($value) {
    $entry = Read-Registration $officialKey
    if (!$entry) { return }
    if ($Sandbox) {
        $entry.PSObject.Properties.Remove('SystemComponent')
        if ($null -ne $value) { $entry|Add-Member NoteProperty SystemComponent ([int]$value) }
        Write-Atomic (Join-Path $sandboxDir ($officialKey+'.json')) ($entry|ConvertTo-Json -Depth 5)
        return
    }
    $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$regParent\$officialKey",$true)
    try {
        if ($null -eq $value) { $key.DeleteValue('SystemComponent',$false) }
        else { $key.SetValue('SystemComponent',[int]$value,[Microsoft.Win32.RegistryValueKind]::DWord) }
    } finally { $key.Dispose() }
}

function Set-WorkbenchRegistration($values) {
    if ($Sandbox) {
        $path=Join-Path $sandboxDir ($customKey+'.json')
        if ($null -eq $values) { [IO.File]::Delete($path) }
        else { Write-Atomic $path ($values|ConvertTo-Json -Depth 5) }
        return
    }
    if ($null -eq $values) {
        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey("$regParent\$customKey",$false)
        return
    }
    $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("$regParent\$customKey")
    try {
        foreach ($property in $values.PSObject.Properties) {
            $key.SetValue($property.Name,$property.Value)
        }
    } finally { $key.Dispose() }
}

function Managed-Path([string]$name) {
    if ($name.StartsWith('menu/')) {
        $leaf=$name.Substring(5).Replace('/','\')
        if (!$menuTargets.Contains($leaf)) { throw "Unexpected shortcut: $name" }
        $result=Join-Path $menu $leaf
        Confirm-PlainPath $result $menu
        return $result
    }
    if ($name -notmatch '^(Agent HUD\.exe|agent-hud-(engine|mcp)\.exe|Remove-Workbench\.exe|workbench-info/(LICENSE|third-party\.md)|workbench-codex/[^\\/:*?"<>|]+)$' -or $name -match '\.\.') {
        throw "Unexpected package path: $name"
    }
    $result=Join-Path $install $name.Replace('/','\')
    Confirm-PlainPath $result $install
    return $result
}

function Get-HashOrNull([string]$path) {
    if ([IO.Directory]::Exists($path)) { throw "Expected a file: $path" }
    if ([IO.File]::Exists($path)) {
        $stream=[IO.File]::Open($path,'Open','Read',([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
        $sha=[Security.Cryptography.SHA256]::Create()
        try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
        finally { $sha.Dispose();$stream.Dispose() }
    }
    return $null
}

# An absent destination is normal on a first install. An absent source
# must never compare equal to that destination and silently skip the copy.
function Get-RequiredHash([string]$path) {
    $digest=Get-HashOrNull $path
    if (!$digest) { throw "安装文件缺失，未能完成校验。请重新运行安装包。$path" }
    return $digest
}

function Confirm-ManagedWrites([hashtable]$digests) {
    foreach ($name in $digests.Keys) {
        $path=Managed-Path $name
        if ([string](Get-HashOrNull $path) -ne [string]$digests[$name]) {
            throw "安装后文件校验失败，正在还原。$path"
        }
    }
}

function Add-Backup([string]$path) {
    $hash=Get-HashOrNull $path
    if (!$hash) { return $null }
    $blob=Join-Path $store $hash
    Confirm-PlainPath $blob $install
    if (![IO.File]::Exists($blob)) {
        $temp=$blob+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
        try {
            [IO.File]::Copy($path,$temp)
            if ((Get-HashOrNull $temp) -ne $hash) { throw "File changed during backup: $path" }
            [IO.File]::Move($temp,$blob)
        } finally { [IO.File]::Delete($temp) }
    } elseif ((Get-HashOrNull $blob) -ne $hash) { throw "Damaged backup: $blob" }
    return $hash
}

function Backup-Path($hash) {
    if (!$hash) { return $null }
    if ($hash -notmatch '^[0-9a-f]{64}$') { throw 'Invalid backup hash' }
    $path=Join-Path $store $hash
    Confirm-PlainPath $path $install
    if ((Get-HashOrNull $path) -ne $hash) { throw "Missing original backup: $hash" }
    return $path
}

function Set-ManagedFile([string]$name,$source) {
    $path=Managed-Path $name
    if (!$source) {
        if ([IO.File]::Exists($path)) {
            try { [IO.File]::Delete($path) }
            catch [IO.IOException] {
                $retired=Join-Path $stateDir ('retired-'+[guid]::NewGuid().ToString('N'))
                [IO.File]::Move($path,$retired)
                try { [IO.File]::Delete($retired) } catch [IO.IOException] {}
            }
        }
        return
    }
    if ((Get-RequiredHash $source) -eq (Get-HashOrNull $path)) { return }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
    $tmp=$path+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
    try {
        [IO.File]::Copy($source,$tmp)
        if (![IO.File]::Exists($path)) { [IO.File]::Move($tmp,$path); return }
        try { [IO.File]::Replace($tmp,$path,[NullString]::Value) }
        catch [IO.IOException], [UnauthorizedAccessException] {
            # Some active image mappings allow a rename, but not ReplaceFile.
            # Keep the old image mapped and leave its MCP connections intact.
            $retired=$path+'.workbench-old-'+[guid]::NewGuid().ToString('N')
            [IO.File]::Move($path,$retired)
            try { [IO.File]::Move($tmp,$path) }
            catch { [IO.File]::Move($retired,$path); throw }
            try { [IO.File]::Delete($retired) } catch [IO.IOException] {} catch [UnauthorizedAccessException] {}
        }
    } finally { [IO.File]::Delete($tmp) }
}

function Save-State($state) {
    if ($state) { Write-Atomic $statePath ($state|ConvertTo-Json -Depth 8) }
    else { [IO.File]::Delete($statePath) }
}

function Undo-Transaction($pending) {
    foreach ($item in $pending.before) { Set-ManagedFile $item.name (Backup-Path $item.hash) }
    Set-WorkbenchRegistration $pending.registration
    if ($pending.ownsOfficial) { Set-OfficialVisibility $pending.visibility }
    Save-State $pending.oldState
    [IO.File]::Delete($journalPath)
}

function Stop-MatchedUI {
    if ($Sandbox) {return}
    $exact=Join-Path $install 'Agent HUD.exe'
    foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='Agent HUD.exe'")) {
        if ($p.ExecutablePath -ne $exact -or !$p.CommandLine -or $p.CommandLine.Trim().Trim('"') -ne $exact) { continue }
        $live=Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
        if ($live -and $live.Path -eq $exact -and !$live.HasExited) {
            [void]$live.CloseMainWindow()
            if (!$live.WaitForExit(1800)) { $live.Kill();$live.WaitForExit(3500)|Out-Null }
        }
    }
}

function Ensure-WebView {
    $bootstrap=Join-Path $PSScriptRoot 'MicrosoftEdgeWebView2Setup.exe'
    if ($Sandbox) {
        # Check the actual extracted name even on a machine with WebView2.
        if (!(Test-Path -LiteralPath $bootstrap -PathType Leaf)) { throw 'Missing WebView2 bootstrapper' }
        return
    }
    $id='{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    $locations=@("HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id","HKCU:\Software\Microsoft\EdgeUpdate\Clients\$id")
    foreach ($path in $locations) {
        $pv=(Get-ItemProperty -LiteralPath $path -Name pv -ErrorAction SilentlyContinue).pv -as [version]
        if ($pv -and $pv -gt [version]'0.0.0.0') { return }
    }
    $signed=Get-AuthenticodeSignature -LiteralPath $bootstrap
    if ($signed.Status -ne 'Valid' -or $signed.SignerCertificate.Subject -notmatch '(?:^|, )O=Microsoft Corporation(?:,|$)') {
        throw '无法验证 Microsoft WebView2 安装器。请从 Microsoft Edge 官网安装 Evergreen WebView2 Runtime 后重试。'
    }
    $proc=Start-Process -FilePath $bootstrap -ArgumentList '/silent','/install' -WindowStyle Hidden -PassThru -Wait
    if ($proc.ExitCode -ne 0) { throw '安装 WebView2 失败。请联网，或安装微软的 Evergreen x64 离线运行时后重试。' }
}
