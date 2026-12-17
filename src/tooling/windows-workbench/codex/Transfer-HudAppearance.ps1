[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Export','Import')][string]$Action,
      [string]$FilePath, [int]$ScreenIndex = -1)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Web.Extensions
$json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$json.MaxJsonLength = 4194304
$json.RecursionLimit = 64
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$format = 'agent-hud-workbench-display-v1'
$agents = ('openai codex claude anthropic hermes deepseek chatgpt codex-cli claude-code antigravity grok grok-bot cursor opencode kimi glm pi copilot openclaw zcode codebuddy codebuddy-cn workbuddy qwen qoder qoder-cn qoder-work devin minimax minimax-code ark kilo mimocode cline roo-code goose trae trae-cn teleagent github-copilot grok-cli' -split ' ')
$blocks = @($agents) + @($agents | ForEach-Object { 'api:' + $_ })
$sections = @('blocks','tokens','sessions','quotaHistory','planValue')
$screenChoices = @{
    mode=@('simple','notch'); appearance=@('dark','light','system'); edge=@('top','bottom','left','right')
    restStyle=@('bar','logos','hidden')
    darkPalette=@('midnight','graphite'); lightPalette=@('porcelain','linen')
}
$defaults = @{
    width=540; spacing='regular'; separators=$true; countdown=$true
    chatScrollbarOpacity=0.5; solidTransparency=0
}

function As-Map($Value) {
    if ($null -eq $Value) { return @{} }
    if ($Value -isnot [Collections.IDictionary]) { throw '设置文件字段不是 JSON 对象。' }
    return $Value
}
function Read-Json([string]$Path) {
    if ((Get-Item -LiteralPath $Path).Length -gt $json.MaxJsonLength) { throw '设置文件超过 4 MiB。' }
    return As-Map ($json.DeserializeObject([IO.File]::ReadAllText($Path, $utf8)))
}
function Write-JsonText($Value) {
    # ConvertTo-Json unwraps PowerShell pipeline objects before serializing their values.
    return (ConvertTo-Json -InputObject $Value -Depth 100 -Compress)
}
# Emit only known IDs; account names, custom agents and paths never enter a preset.
function Known-List($List, [string[]]$Allowed) {
    if ($null -ne $List -and $List -isnot [array]) { throw '设置列表格式不正确。' }
    $selected = @()
    foreach ($entry in $List) {
        if ($entry -is [string] -and $Allowed -ccontains $entry -and $selected -cnotcontains $entry) {
            $selected += $entry
        }
    }
    return ,$selected
}
function Use-List($Incoming, $Current, [string[]]$Allowed) {
    $selected = Known-List $Incoming $Allowed
    $kept = @()
    $i = 0
    foreach ($item in $Current) {
        if ($Allowed -cnotcontains $item) { $kept += $item }
        elseif ($i -lt $selected.Count) { $kept += $selected[$i++] }
    }
    while ($i -lt $selected.Count) { $kept += $selected[$i++] }
    return ,$kept
}
function Number-InRange($Value, [double]$Min, [double]$Max) {
    return ($Value -is [int] -or $Value -is [long] -or $Value -is [decimal] -or $Value -is [double]) -and $Value -ge $Min -and $Value -le $Max
}
function Display-Settings($Value) {
    $out = @{}
    foreach ($key in $screenChoices.Keys) {
        if ($Value[$key] -is [string] -and $screenChoices[$key] -ccontains $Value[$key]) { $out[$key] = $Value[$key] }
    }
    if ($Value['autoHide'] -is [bool]) { $out['autoHide'] = $Value['autoHide'] }
    $width = $Value['chatWindowWidth']
    if ((Number-InRange $width 0 ([int]::MaxValue)) -and [Math]::Truncate($width) -eq $width) {
        $out['chatWindowWidth'] = [int]$width
    }
    foreach ($key in @('solidTransparency','chatScrollbarOpacity')) {
        if (Number-InRange $Value[$key] 0 1) { $out[$key] = $Value[$key] }
    }
    return $out
}
function Child($Parent, [string]$Key) {
    $child = As-Map $Parent[$Key]
    $Parent[$Key] = $child
    return $child
}
function Choose-File {
    Add-Type -AssemblyName System.Windows.Forms
    $dlg = if ($Action -eq 'Export') { New-Object Windows.Forms.SaveFileDialog } else { New-Object Windows.Forms.OpenFileDialog }
    try {
        $dlg.Filter = '工作台浮窗设置 (*.json)|*.json'
        $dlg.FileName = '工作台浮窗设置.json'
        $dlg.InitialDirectory = [Environment]::GetFolderPath('MyDocuments')
        if ($dlg.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) { return $dlg.FileName }
    } finally { $dlg.Dispose() }
}
function Get-Preset($Layout, $Screen) {
    $preset = @{format=$format; display=(Display-Settings $Screen)}
    $preset['order'] = Known-List $Layout['order'] $blocks
    $hud = As-Map $Layout['hud']
    $preset['agents'] = Known-List $hud['agents'] $agents
    if (!$preset['agents'].Count -and !@($hud['agents'] | Where-Object {$_}).Count) {
        $preset['agents'] = @('openai','claude','hermes','deepseek')
    }
    foreach ($key in @('sections','hiddenSections')) { $preset[$key] = Known-List $Layout[$key] $sections }
    $items = As-Map $Layout['blocks']
    $preset['hiddenBlocks'] = @($blocks | Where-Object { (As-Map $items[$_])['hidden'] -is [bool] -and $items[$_]['hidden'] })
    $style = As-Map $Layout['style']
    if (!(Number-InRange $style['width'] 480 960)) { $preset['width'] = $defaults.width } else { $preset['width'] = [int]$style['width'] }
    $preset['spacing'] = if (@('compact','regular','roomy') -ccontains $style['spacing']) { $style['spacing'] } else { $defaults.spacing }
    foreach ($key in @('countdown','separators')) {
        $value = if ($key -eq 'countdown') { $Layout[$key] } else { $style[$key] }
        $preset[$key] = if ($value -is [bool]) { $value } else { $defaults[$key] }
    }
    foreach ($key in @('solidTransparency','chatScrollbarOpacity')) {
        if (!$preset['display'].ContainsKey($key)) { $preset['display'][$key]=$defaults[$key] }
    }
    return $preset
}
function Apply-Preset($Preset, $Layout, $Screen) {
    if ($Preset['format'] -cne $format -or !(Number-InRange $Preset['width'] 480 960) -or
        [Math]::Truncate($Preset['width']) -ne $Preset['width'] -or
        @('compact','regular','roomy') -cnotcontains $Preset['spacing'] -or
        $Preset['separators'] -isnot [bool] -or $Preset['countdown'] -isnot [bool]) { throw '无法识别此工作台浮窗设置文件。' }
    foreach ($key in @('order','sections','hiddenSections','agents','hiddenBlocks')) {
        if ($Preset[$key] -isnot [array]) { throw "设置列表缺失：$key" }
    }
    $display = Display-Settings (As-Map $Preset['display'])
    foreach ($key in $display.Keys) { $Screen[$key] = $display[$key] }
    foreach ($key in @('sections','hiddenSections')) { $Layout[$key] = Use-List $Preset[$key] $Layout[$key] $sections }
    $Layout['order'] = Use-List $Preset['order'] $Layout['order'] $blocks
    $hud = Child $Layout 'hud'
    $hud['agents'] = Use-List $Preset['agents'] $hud['agents'] $agents
    $Layout['countdown'] = $Preset['countdown']
    $style = Child $Layout 'style'
    foreach ($key in @('width','spacing','separators')) { $style[$key] = $Preset[$key] }
    $hidden = Known-List $Preset['hiddenBlocks'] $blocks
    $items = Child $Layout 'blocks'
    foreach ($key in $blocks) {
        if ($hidden -ccontains $key) { (Child $items $key)['hidden'] = $true }
        elseif ($null -ne $items[$key]) { [void](As-Map $items[$key]).Remove('hidden') }
    }
}
$dir = if ($env:AGENTHUD_DATA_DIR) { $env:AGENTHUD_DATA_DIR } else {
    $current = Join-Path $env:LOCALAPPDATA 'app.agenthud.windows'
    $old = Join-Path $env:LOCALAPPDATA 'app.agenthud.next'
    if (!(Test-Path -LiteralPath (Join-Path $current 'instance.lock')) -and (Test-Path -LiteralPath $old -PathType Container)) { $old } else { $current }
}
$path = Join-Path $dir 'session-chat\presentation.json'
if (![IO.File]::Exists($path)) { throw '请先启动一次定制工作台，再退出；尚未找到它自己的显示偏好。' }
if (!$FilePath) { $FilePath = Choose-File }
if (!$FilePath) { return }
$FilePath = [IO.Path]::GetFullPath($FilePath)
$root = [IO.Path]::GetFullPath($dir).TrimEnd('\') + '\'
if ($FilePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw '请选择 HUD 数据目录以外的位置存放迁移文件。' }
$gate = $null
try {
    if ($Action -eq 'Import') {
        try { $gate = [IO.File]::Open((Join-Path $dir 'instance.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
        catch [IO.IOException] { throw '请从托盘正常退出 Agent HUD，然后重新导入。' }
    }
    $saved = Read-Json $path
    if ($saved['version'] -ne 3) { throw '当前版本仅支持工作台 v3 显示偏好。' }
    $before = Write-JsonText $saved
    $screens = Child $saved 'screens'
    $layouts = Child $saved 'layouts'
    $ids = @(@($screens.Keys) + @($layouts.Keys) | Sort-Object -Unique)
    if ($ScreenIndex -eq -1) {
        if ($ids.Count -le 1) { $ScreenIndex = $ids.Count }
        else {
            Write-Host '选择本机的一套显示配置。0 为共享默认，其余为本机保存的各屏幕。'
            for ($i=0; $i -lt $ids.Count; $i++) {
                $summary = Get-Preset (As-Map $layouts[$ids[$i]]) (As-Map $screens[$ids[$i]])
                Write-Host ("{0}. 宽度 {1}，顺序 {2}，显示 {3}" -f ($i+1), $summary.width, ($summary.order -join '/'), ($summary.agents -join '/'))
            }
            $ScreenIndex = [int](Read-Host '选哪一项')
        }
    }
    if ($ScreenIndex -lt 0 -or $ScreenIndex -gt $ids.Count) { throw '屏幕序号无效。' }
    $shared = Child $saved 'sharedLayout'
    $base = Child $saved 'screenDefaults'
    $layout = $shared
    $screen = $base
    if ($ScreenIndex -gt 0) {
        $id = $ids[$ScreenIndex - 1]
        if ($null -eq $layouts[$id]) { $layouts[$id] = $json.DeserializeObject((Write-JsonText $shared)) }
        $layout = Child $layouts $id
        $screen = Child $screens $id
    }
    if ($Action -eq 'Export') {
        $effective = @{}
        foreach ($part in @($base, $screen)) { foreach ($key in $part.Keys) { $effective[$key] = $part[$key] } }
        $preset = Get-Preset $layout $effective
        $output = Write-JsonText $preset
        $staging = Join-Path ([IO.Path]::GetDirectoryName($FilePath)) ('.hud-preset-' + [Guid]::NewGuid().ToString('N'))
        try {
            [IO.File]::WriteAllText($staging,$output,$utf8)
            if ([IO.File]::Exists($FilePath)) {
                $oldExport = $staging + '.previous'
                [IO.File]::Replace($staging,$FilePath,$oldExport)
                [IO.File]::Delete($oldExport)
            } else { [IO.File]::Move($staging,$FilePath) }
        } finally { if ([IO.File]::Exists($staging)) { [IO.File]::Delete($staging) } }
        Write-Output "已导出浮窗设置：$FilePath"
    } else {
        Apply-Preset (Read-Json $FilePath) $layout $screen
        $next = Write-JsonText $saved
        if ($next -ceq $before) { Write-Output '目标屏幕已经使用这些设置。'; return }
        $tag = [Guid]::NewGuid().ToString('N')
        $backup = "$path.before-import-$tag.bak"
        $staging = "$path.$tag.tmp"
        try {
            [IO.File]::WriteAllText($staging, $next, $utf8)
            [IO.File]::Replace($staging, $path, $backup)
        } finally { if ([IO.File]::Exists($staging)) { [IO.File]::Delete($staging) } }
        Write-Output "导入完成。重新启动工作台后生效。原文件已备份：$backup"
    }
} finally { if ($gate) { $gate.Dispose() } }
