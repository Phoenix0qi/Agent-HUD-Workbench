[CmdletBinding()]
param([Parameter(Mandatory)][string]$Setup,[Parameter(Mandatory)][string]$Package,[Parameter(Mandatory)][string]$TestDirectory)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path -LiteralPath $Setup).Path
$test=[IO.Path]::GetFullPath($TestDirectory)
if ([IO.Directory]::Exists($test)) {throw 'Use a new empty path for isolated setup QA'}
[void][IO.Directory]::CreateDirectory($test)
$names=@('Agent HUD.exe','agent-hud-engine.exe','agent-hud-mcp.exe')
$checks=[Collections.Generic.List[string]]::new()
function Require($ok,[string]$name){if(!$ok){throw "Failed: $name"};[void]$checks.Add($name)}
function Hash([string]$path){(Get-FileHash -LiteralPath $path).Hash}
function Invoke-Installer([string]$program,[string]$directory,[bool]$remove=$false){
    $env:AGENTHUD_SETUP_TEST_ROOT=$directory
    $argv=@('/S','/TESTROOT')
    if ($remove) {
        # Let NSIS remove its installed executable by launching a temporary uninstall copy.
        $copy=Join-Path $directory 'uninstall-test-copy.exe'
        [IO.File]::Copy($program,$copy,$true)
        $program=$copy
        $argv += ('_?='+[IO.Path]::GetDirectoryName($copy))
    }
    $proc=Start-Process -FilePath $program -ArgumentList $argv -WindowStyle Hidden -PassThru -Wait
    if ($proc.ExitCode -ne 0) {
        $errorFile=Join-Path $directory 'error.txt'
        $detail=if([IO.File]::Exists($errorFile)){[IO.File]::ReadAllText($errorFile)}else{''}
        throw "Setup exit $($proc.ExitCode), path $directory. $detail"
    }
}
foreach ($kind in @('fresh','official')) {
    $dir=Join-Path $test $kind
    [void][IO.Directory]::CreateDirectory($dir)
    [IO.File]::WriteAllText((Join-Path $dir 'isolated-setup-test'),'isolated')
    $install=Join-Path $dir 'LocalAppData\Agent HUD'
    $menu=Join-Path $dir 'Start Menu'
    [void][IO.Directory]::CreateDirectory($install)
    [void][IO.Directory]::CreateDirectory($menu)
    $link=Join-Path $menu 'Agent HUD.lnk'
    $untouched=Join-Path $install 'user-settings-test.json'
    [IO.File]::WriteAllText($untouched,'arbitrary settings must survive')
    $originalHashes=@{}
    $active=@()
    $officialKey=Join-Path $dir 'Agent HUD.json'
    if($kind -eq 'official'){
        foreach($n in $names){$p=Join-Path $install $n;[IO.File]::Copy((Join-Path $env:SystemRoot 'System32\ping.exe'),$p);$originalHashes[$n]=Hash $p}
        $prior=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
        $prior.TargetPath=Join-Path $install 'Agent HUD.exe';$prior.Arguments='--settings';$prior.Save()
        $linkHash=Hash $link
        [IO.File]::WriteAllText((Join-Path $install 'uninstall.exe'),'previous uninstaller')
        [IO.File]::WriteAllText($officialKey,(@{InstallLocation=('"'+$install+'"');DisplayVersion='0.6.14';TestValue='keep'}|ConvertTo-Json))
    }
    try {
    if ($kind -eq 'official') {
        foreach ($name in @($names) + @($names[0])) {
            $active+=Start-Process -FilePath (Join-Path $install $name) -ArgumentList '-t','127.0.0.1' -WindowStyle Hidden -PassThru
        }
    }
    foreach ($pass in 1,2) {
        Invoke-Installer $exe $dir
        foreach($n in $names){Require ((Hash (Join-Path $install $n)) -eq (Hash (Join-Path $Package $n))) "$kind install $pass exact $n"}
        $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
        Require ($shortcut.TargetPath -eq (Join-Path $install 'Agent HUD.exe') -and !$shortcut.Arguments) "$kind install $pass direct shortcut"
        $reg=Get-Content -Encoding utf8 -Raw -LiteralPath (Join-Path $dir 'AgentHUD.SessionWorkbench.json')|ConvertFrom-Json
        Require ($reg.InstallLocation -eq $install) "$kind install $pass uninstall registration"
        Require (Test-Path -LiteralPath (Join-Path $install 'workbench-codex\启用 Codex 双端追问.cmd')) "$kind install $pass migration command"
        foreach ($label in @('导出浮窗设置','导入浮窗设置')) {
            $tool=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $menu "Agent HUD 会话工作台\$label.lnk"))
            Require ($tool.TargetPath -eq (Join-Path $install "workbench-codex\$label.cmd")) "$kind install $pass $label shortcut"
        }
        if($kind -eq 'official'){Require ((Get-Content -Encoding utf8 -Raw -LiteralPath $officialKey|ConvertFrom-Json).SystemComponent -eq 1) "official install $pass hides duplicate entry"}
        if($kind -eq 'official'){Require (@($active|Where-Object {$_.HasExited}).Count -eq 0) "official install $pass kept all four old helpers alive"}
    }
    } finally {
        foreach ($process in $active) { if(!$process.HasExited){$process.Kill();$process.WaitForExit()} }
    }
    Invoke-Installer (Join-Path $install 'Remove-Workbench.exe') $dir $true
    Require (!(Test-Path -LiteralPath (Join-Path $dir 'AgentHUD.SessionWorkbench.json'))) "$kind removed workbench registration"
    Require ([IO.File]::ReadAllText($untouched) -eq 'arbitrary settings must survive') "$kind retained unrelated file"
    Require (!(Test-Path -LiteralPath (Join-Path $install 'Remove-Workbench.exe'))) "$kind removed custom uninstaller"
    if ($kind -eq 'official') {
        foreach($n in $names){Require ((Hash (Join-Path $install $n)) -eq $originalHashes[$n]) "restored original $n"}
        Require ((Hash $link) -eq $linkHash) 'restored original shortcut'
        Require ([IO.File]::ReadAllText((Join-Path $install 'uninstall.exe')) -eq 'previous uninstaller') 'retained original uninstaller'
        $reg=Get-Content -Encoding utf8 -Raw -LiteralPath $officialKey|ConvertFrom-Json
        Require ($null -eq $reg.SystemComponent -and $reg.TestValue -eq 'keep') 'restored original uninstall visibility'
    } else {
        foreach($n in $names){Require (!(Test-Path -LiteralPath (Join-Path $install $n))) "fresh removed $n"}
        Require (!(Test-Path -LiteralPath $link)) 'fresh removed shortcut'
    }
}
$blocked=Join-Path $test 'locked-write'
$target=Join-Path $blocked 'LocalAppData\Agent HUD'
[void][IO.Directory]::CreateDirectory($target)
[IO.File]::WriteAllText((Join-Path $blocked 'isolated-setup-test'),'isolated')
foreach($name in $names){[IO.File]::WriteAllText((Join-Path $target $name),"original $name")}
$denyDelete=[IO.File]::Open((Join-Path $target 'agent-hud-mcp.exe'),'Open','Read','Read')
try {
    $refused=$false
    try {Invoke-Installer $exe $blocked} catch {$refused=$true}
    Require $refused 'exclusive helper prevents partial install'
    foreach($name in $names){Require ([IO.File]::ReadAllText((Join-Path $target $name)) -eq "original $name") "rollback after locked helper: $name"}
    Require (!(Test-Path -LiteralPath (Join-Path $blocked 'AgentHUD.SessionWorkbench.json'))) 'failed install leaves no registration'
} finally { $denyDelete.Dispose() }
Invoke-Installer $exe $blocked
Require ((Hash (Join-Path $target 'Agent HUD.exe')) -eq (Hash (Join-Path $Package 'Agent HUD.exe'))) 'retry succeeds after exclusive helper exits'
Invoke-Installer (Join-Path $target 'Remove-Workbench.exe') $blocked $true
$aliased=Join-Path $test 'aliased'
$outside=Join-Path $test 'unrelated-data'
[void][IO.Directory]::CreateDirectory($outside)
$target=Join-Path $aliased 'LocalAppData\Agent HUD'
[void][IO.Directory]::CreateDirectory($target)
[IO.File]::WriteAllText((Join-Path $aliased 'isolated-setup-test'),'isolated')
New-Item -ItemType Junction -Path (Join-Path $target '.workbench-install') -Target $outside | Out-Null
$refused=$false
try {Invoke-Installer $exe $aliased} catch {$refused=$true}
Require $refused 'foreign backup junction is rejected'
Require ([IO.Directory]::GetFileSystemEntries($outside).Count -eq 0) 'junction target untouched'
# Exercise the same helpers as the installer, including the case where
# both the temporary source and its fresh destination have disappeared.
& {
    $dir=Join-Path $test 'write-validation'
    $install=Join-Path $dir 'LocalAppData\Agent HUD'
    [void][IO.Directory]::CreateDirectory($install)
    $helper=Join-Path $dir 'setup-files.ps1'
    $content=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'setup-files.ps1'))
    [IO.File]::WriteAllText($helper,$content,[Text.UTF8Encoding]::new($true))
    . $helper
    $missing=Join-Path $dir 'no-source.exe'
    $refused=$false
    try { Set-ManagedFile 'Agent HUD.exe' $missing } catch { $refused=$true }
    Require $refused 'missing payload cannot match absent destination'
    $source=Join-Path $dir 'source'
    [IO.File]::WriteAllText($source,'verified app bytes')
    $digests=@{'Agent HUD.exe'=(Get-RequiredHash $source); 'agent-hud-mcp.exe'=$null}
    Set-ManagedFile 'Agent HUD.exe' $source
    Confirm-ManagedWrites $digests
    Require ((Hash (Join-Path $install 'Agent HUD.exe')) -eq $digests['Agent HUD.exe']) 're-read written file and expected removal'
    [IO.File]::WriteAllText((Join-Path $install 'Agent HUD.exe'),'different bytes')
    $refused=$false
    try { Confirm-ManagedWrites $digests } catch { $refused=$true }
    Require $refused 'post-write verification rejects changed file'
}
[pscustomobject]@{setup=(Hash $exe);checks=$checks.ToArray()}|ConvertTo-Json -Depth 4
