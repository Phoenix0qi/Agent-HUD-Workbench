[CmdletBinding()]
param([ValidateSet('Install','Remove')][string]$Action,[string]$Version,[switch]$Sandbox)
$env:PSModulePath=(Join-Path $PSHOME 'Modules')+[IO.Path]::PathSeparator+$env:PSModulePath
. (Join-Path $PSScriptRoot 'setup-files.ps1')

function Invoke-Setup {
    $local=[Environment]::GetFolderPath('LocalApplicationData')
    $menu=[Environment]::GetFolderPath('Programs')
    if ($Sandbox) {
        $sandboxDir=[IO.Path]::GetFullPath($env:AGENTHUD_SETUP_TEST_ROOT)
        if (!(Test-Path -LiteralPath (Join-Path $sandboxDir 'isolated-setup-test') -PathType Leaf)) { throw 'Missing isolated setup test marker' }
        $local=Join-Path $sandboxDir 'LocalAppData'
        $menu=Join-Path $sandboxDir 'Start Menu'
    }
    $install=Join-Path $local 'Agent HUD'
    $stateDir=Join-Path $install '.workbench-install'
    $store=Join-Path $stateDir 'originals'
    $journalPath=Join-Path $stateDir 'transaction.json'
    $statePath=Join-Path $stateDir 'state.json'
    $payload=Join-Path $PSScriptRoot 'payload'
    foreach ($owned in @($store,$statePath,$journalPath)) { Confirm-PlainPath $owned $install }
    $registry=Read-Registration $customKey
    $official=Read-Registration $officialKey
    $ownsOfficial=$false
    if ($official -and $official.InstallLocation) {
        $ownsOfficial=[IO.Path]::GetFullPath($official.InstallLocation.Trim('"')).TrimEnd('\') -eq $install
    }
    if ($registry -and $registry.InstallLocation -ne $install) { throw '另一个安装目录已注册为工作台。' }
    if ($Action -eq 'Install') { Ensure-WebView }
    if ($Action -eq 'Remove' -and ![IO.Directory]::Exists($stateDir)) { throw '未找到工作台安装记录；已保留现有程序。' }
    [void][IO.Directory]::CreateDirectory($store)
    $pending=Read-Record $journalPath
    if ($pending) {
        Undo-Transaction $pending
        $registry=Read-Registration $customKey
        $official=Read-Registration $officialKey
    }
    $state=Read-Record $statePath
    if ($registry -and !$state) { throw '工作台缺少原安装备份清单。已保留现有文件。' }
    if (!$state -and $Action -eq 'Remove') { throw '未找到可恢复的安装记录。' }
    $oldItems=@{}
    if ($state) {
        foreach ($i in $state.items) {
            [void](Managed-Path $i.name)
            [void](Backup-Path $i.original)
            $oldItems[$i.name]=$i
        }
    }
    $sources=@{}
    if ($Action -eq 'Install') {
        foreach ($f in @(Get-ChildItem -LiteralPath $payload -File -Recurse)) {
            $name=$f.FullName.Substring($payload.Length+1).Replace('\','/')
            [void](Managed-Path $name)
            $sources[$name]=$f.FullName
        }
        foreach ($file in @('Agent HUD.exe','agent-hud-engine.exe','agent-hud-mcp.exe','Remove-Workbench.exe','workbench-codex/启用 Codex 双端追问.cmd')) {
            if (!$sources.ContainsKey($file)) { throw "Missing package file: $file" }
        }
        $wsh=New-Object -ComObject WScript.Shell
        $index=0
        foreach ($entry in $menuTargets.Keys) {
            $relative=$menuTargets[$entry]
            if (!$sources.ContainsKey($relative.Replace('\','/'))) {throw "Missing shortcut target: $relative"}
            $staged=Join-Path $PSScriptRoot ("shortcut-$index.lnk")
            $link=$wsh.CreateShortcut($staged)
            $link.TargetPath=Join-Path $install $relative
            $link.WorkingDirectory=[IO.Path]::GetDirectoryName($link.TargetPath)
            $link.Save()
            $sources['menu/'+$entry.Replace('\','/')]=$staged
            $index++
        }
    }
    $before=@()
    $next=@()
    $writes=@{}
    $digests=@{}
    $all=@(@($sources.Keys)+@($oldItems.Keys)|Sort-Object -Unique)
    foreach ($name in $all) {
        $path=Managed-Path $name
        $actual=Add-Backup $path
        $old=$oldItems[$name]
        if ($old -and $actual -and $actual -ne $old.installed -and $actual -ne $old.original) {
            $sameLink=$false
            if ($name.StartsWith('menu/')) {
                $existing=(New-Object -ComObject WScript.Shell).CreateShortcut($path)
                $expected=$menuTargets[$name.Substring(5).Replace('/','\')]
                $sameLink=$existing.TargetPath -eq (Join-Path $install $expected) -and !$existing.Arguments
            }
            if (!$sameLink) { throw "文件在工作台安装后被其他程序改动。请先另存并移开它，再重试：$path" }
        }
        $before+=@{name=$name;hash=[string]$actual}
        $original=if($old){$old.original}else{$actual}
        if ($sources.ContainsKey($name)) {
            $digests[$name]=Get-RequiredHash $sources[$name]
            $next+=@{name=$name;original=[string]$original;installed=$digests[$name]}
            $writes[$name]=$sources[$name]
        } else {
            $writes[$name]=Backup-Path $original
            $digests[$name]=$original
        }
    }
    $journal=[ordered]@{before=$before;oldState=$state;registration=$registry;ownsOfficial=$ownsOfficial;visibility=$official.SystemComponent}
    Write-Atomic $journalPath ($journal|ConvertTo-Json -Depth 9)
    try {
        Stop-MatchedUI
        foreach ($n in $all) { Set-ManagedFile $n $writes[$n] }
        # Keep the recovery journal until every install or restoration has
        # been read back. Registration must describe what is actually on disk.
        Confirm-ManagedWrites $digests
        if ($Action -eq 'Install') {
            $remove='"'+(Join-Path $install 'Remove-Workbench.exe')+'"'
            Set-WorkbenchRegistration ([pscustomobject][ordered]@{
                DisplayName='Agent HUD 会话工作台';DisplayVersion=$Version;Publisher='Agent HUD 本地定制'
                InstallLocation=$install;DisplayIcon=(Join-Path $install 'Agent HUD.exe')
                UninstallString=$remove;QuietUninstallString="$remove /S";NoModify=1;NoRepair=1
            })
            $visibility=if($state){$state.priorVisibility}else{$official.SystemComponent}
            if ($ownsOfficial) { Set-OfficialVisibility 1 }
            Save-State ([pscustomobject]@{version=$Version;items=$next;priorVisibility=$visibility;official=$ownsOfficial})
        } else {
            Set-WorkbenchRegistration $null
            if ($ownsOfficial -and $state.official) { Set-OfficialVisibility $state.priorVisibility }
            Save-State $null
        }
        [IO.File]::Delete($journalPath)
    } catch {
        $cause=$_.Exception.Message
        Undo-Transaction (Read-Record $journalPath)
        throw $cause
    }

    # Only setup-owned content-addressed backups and empty directories are collected.
    $retain=@($next|ForEach-Object { $_.original }|Where-Object {$_})
    Get-ChildItem -File -LiteralPath $store | Where-Object { $_.Name -match '^[0-9A-F]{64}$' -and $retain -notcontains $_.Name } | ForEach-Object {
        try { [IO.File]::Delete($_.FullName) } catch [IO.IOException] {}
    }
    if ($Action -eq 'Remove') {
        $empty=@((Join-Path $menu 'Agent HUD 会话工作台'),(Join-Path $install 'workbench-info'),(Join-Path $install 'workbench-codex'),$store,$stateDir,$install)
        foreach ($dir in $empty) {
            if ([IO.Directory]::Exists($dir) -and [IO.Directory]::GetFileSystemEntries($dir).Count -eq 0) {
                try { [IO.Directory]::Delete($dir,$false) } catch [IO.IOException] {}
            }
        }
    }
}

# File operations and the uninstall registration are serialized for this user/session.
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$mutex=New-Object Threading.Mutex($false,("Local\AgentHudWorkbenchSetup-"+$sid))
$owns=$false
try {
    try { $owns=$mutex.WaitOne(60000) } catch [Threading.AbandonedMutexException] { $owns=$true }
    if (!$owns) { throw '另一项工作台安装或卸载正在进行。请稍后重试。' }
    Invoke-Setup
} catch {
    $message=$_.Exception.Message
    [Console]::Error.WriteLine($message)
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'error.txt'),$message,[Text.Encoding]::Unicode)
    if ($Sandbox -and (Test-Path -LiteralPath (Join-Path $env:AGENTHUD_SETUP_TEST_ROOT 'isolated-setup-test') -PathType Leaf)) {
        [IO.File]::WriteAllText((Join-Path $env:AGENTHUD_SETUP_TEST_ROOT 'error.txt'),$message+" | "+$_.ScriptStackTrace,$utf8)
    }
    exit 1
} finally {
    if ($owns) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
