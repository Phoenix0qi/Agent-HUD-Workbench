[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Enable','Disable','Status')][string]$Action)

$ErrorActionPreference = 'Stop'
$strictUtf8 = [Text.UTF8Encoding]::new($false, $true)
$begin = '<!-- agent-hud-workbench:codex-questions:v1 -->'
$end = '<!-- /agent-hud-workbench:codex-questions -->'
$template = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'questions.md'), $strictUtf8).TrimEnd()
$directory = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$directory = [IO.Path]::GetFullPath($directory)
$standard = Join-Path $directory 'AGENTS.md'
$override = Join-Path $directory 'AGENTS.override.md'

function Read-Policy([string]$Path) {
    if (![IO.File]::Exists($Path)) { return '' }
    # Preserve any UTF-8 BOM along with all unrelated text.
    return $strictUtf8.GetString([IO.File]::ReadAllBytes($Path))
}

function Write-Policy([string]$Path, [string]$Original, [string]$Next) {
    $exists = [IO.File]::Exists($Path)
    [void][IO.Directory]::CreateDirectory($directory)
    $temp = Join-Path $directory ('.hud-questions-' + [Guid]::NewGuid().ToString('N'))
    $backup = $temp + '.bak'
    try {
        [IO.File]::WriteAllBytes($temp, $strictUtf8.GetBytes($Next))
        if ((Read-Policy $Path) -cne $Original) { throw "文件刚被其他程序修改，请重试：$Path" }
        if ($exists) {
            [IO.File]::Replace($temp, $Path, $backup)
            if ((Read-Policy $backup) -cne $Original) {
                throw "检测到同时发生的编辑；编辑前的内容已保留在 $backup"
            }
            [IO.File]::Delete($backup)
        } else {
            [IO.File]::Move($temp, $Path)
        }
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

function Update-Policy([string]$Path, [string]$Operation) {
    $source = Read-Policy $Path
    $bom = [string][char]0xFEFF
    $text = $source
    if ($source.StartsWith($bom, [StringComparison]::Ordinal)) {
        $text = $source.Substring(1)
    } else { $bom = '' }
    $nl = if ($text.Contains([Environment]::NewLine) -or !$text.Contains([char]10)) {
        [Environment]::NewLine
    } else { [string][char]10 }
    $block = $begin + $nl + (($template -split '\r?\n') -join $nl) + $nl + $end
    $start = $text.IndexOf($begin, [StringComparison]::Ordinal)
    $finish = $text.IndexOf($end, [StringComparison]::Ordinal)
    if ($start -ge 0 -or $finish -ge 0) {
        if ($start -lt 0 -or $finish -lt $start -or
            $text.IndexOf($begin, $start + 1, [StringComparison]::Ordinal) -ge 0 -or
            $text.IndexOf($end, $finish + 1, [StringComparison]::Ordinal) -ge 0 -or
            $text.Substring($start, $finish + $end.Length - $start) -cne $block) {
            throw "工作台配置块曾被编辑，请在文件中核对；已保留原文：$Path"
        }
        if ($Operation -eq 'Disable') {
            $last = $finish + $end.Length
            if ($text.Substring($last).StartsWith($nl, [StringComparison]::Ordinal)) { $last += $nl.Length }
            $prefix = $text.Substring(0, $start)
            if ($prefix.EndsWith($nl + $nl, [StringComparison]::Ordinal)) {
                $prefix = $prefix.Substring(0, $prefix.Length - 2 * $nl.Length)
            }
            Write-Policy $Path $source ($bom + $prefix + $text.Substring($last))
            Write-Output "已移除工作台添加的提问偏好：$Path"
        } else { Write-Output "已启用 Codex 双端追问：$Path" }
        return
    }
    $legacy = $text.Contains('# 本机 Codex 聊天的默认提问方式') -and
              $text.Contains('hud_ask_user') -and $text.Contains('hud_answer_question') -and
              $text.Contains('hud_question_result') -and $text.Contains('逐字引用原题')
    if ($legacy) {
        Write-Output "当前文件已单独配置双端追问及留档，保留原有设置。修改时请打开：$Path"
        return
    }
    if ($Operation -ne 'Enable') {
        if ($Operation -eq 'Status') { Write-Output "此文件尚未添加工作台的双端追问设置：$Path" }
        return
    }
    $spacing = if ($text.Length) { $nl + $nl } else { '' }
    Write-Policy $Path $source ($bom + $text + $spacing + $block + $nl)
    Write-Output "已设置双端追问及问答留档：$Path"
}

# Serialize enable and disable operations started from two shortcuts.
$mutex = [Threading.Mutex]::new($false, 'Local\AgentHUD.Workbench.CodexQuestions')
$locked = $false
try {
    try { $locked = $mutex.WaitOne(10000) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw '另一项设置操作正在进行，请稍后重试。' }
    $active = if ((Read-Policy $override).Trim([char]0xFEFF).Trim()) { $override } else { $standard }
    if ($Action -eq 'Disable') {
        foreach ($entry in @($standard, $override)) {
            if ([IO.File]::Exists($entry)) { Update-Policy $entry $Action }
        }
        Write-Output '停用检查完成。重新打开 Codex 聊天后使用当前设置。'
    } else {
        Update-Policy $active $Action
        if ($Action -eq 'Enable') {
            Write-Output '请在工作台「设置 → 智能体 → Codex → HUD 工具」中添加 MCP，再新开 Codex 聊天。详见同目录的迁移说明。'
        }
    }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
