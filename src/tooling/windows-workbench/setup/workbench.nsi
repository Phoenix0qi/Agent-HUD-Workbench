Unicode true
RequestExecutionLevel user
ManifestSupportedOS all
CRCCheck force
SetCompressor zlib
Name "Agent HUD 会话工作台"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Agent HUD"
Icon "${ICONFILE}"
UninstallIcon "${ICONFILE}"
VIProductVersion "${FILEVERSION}"
VIAddVersionKey "ProductName" "Agent HUD 会话工作台"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Agent HUD 会话工作台 · 当前用户安装程序"
VIAddVersionKey "LegalCopyright" "Agent HUD contributors"
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!define MUI_ICON "${ICONFILE}"
!define MUI_UNICON "${ICONFILE}"
!define MUI_WELCOMEPAGE_TEXT "为当前 Windows 用户安装 Agent HUD 会话工作台。已有官方版时保存原程序，并接管原来的启动入口。以后可以在 Windows 的「已安装的应用」卸载工作台并恢复原程序。$\r$\n$\r$\n安装时会关闭此安装目录内正在运行的 HUD 主窗口。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$LOCALAPPDATA\Agent HUD\Agent HUD.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动 Agent HUD 会话工作台"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

!macro EXTRACT_CONTROL
  SetOutPath "$PLUGINSDIR"
  File "${CONTROL}\deploy.ps1"
  File "${CONTROL}\setup-files.ps1"
!macroend

!macro DEPLOY ACTION
  StrCpy $1 ""
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/TESTROOT" $2
  ${IfNot} ${Errors}
    StrCpy $1 "-Sandbox"
  ${EndIf}
  ClearErrors
  StrCpy $3 "$WINDIR\sysnative\WindowsPowerShell\v1.0\powershell.exe"
  IfFileExists "$3" +2 0
    StrCpy $3 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  nsExec::ExecToStack '"$3" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\deploy.ps1" -Action ${ACTION} -Version "${VERSION}" $1'
  Pop $2
  Pop $4
  ${If} $2 != 0
    DetailPrint "$4"
    StrCpy $5 "工作台操作失败（$2）。"
    ClearErrors
    FileOpen $6 "$PLUGINSDIR\error.txt" r
    ${IfNot} ${Errors}
      FileReadUTF16LE $6 $5
      FileClose $6
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "$5" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  SetErrorLevel 0
!macroend

Section "工作台"
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "此安装包需要 64 位 Windows。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  InitPluginsDir
  !insertmacro EXTRACT_CONTROL
  File /oname=MicrosoftEdgeWebView2Setup.exe "${BOOTSTRAP}"
  SetOutPath "$PLUGINSDIR\payload"
  File "${PACKAGE}\Agent HUD.exe"
  File "${PACKAGE}\agent-hud-engine.exe"
  File "${PACKAGE}\agent-hud-mcp.exe"
  WriteUninstaller "$PLUGINSDIR\payload\Remove-Workbench.exe"
  SetOutPath "$PLUGINSDIR\payload\workbench-info"
  File "${PACKAGE}\LICENSE"
  File "${PACKAGE}\third-party.md"
  SetOutPath "$PLUGINSDIR\payload\workbench-codex"
  File "${CODEX}\*.cmd"
  File "${CODEX}\*.md"
  File "${CODEX}\*.ps1"
  !insertmacro DEPLOY Install
SectionEnd

Section "Uninstall"
  InitPluginsDir
  !insertmacro EXTRACT_CONTROL
  !insertmacro DEPLOY Remove
SectionEnd
