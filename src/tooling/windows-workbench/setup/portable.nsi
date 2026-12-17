Unicode true
RequestExecutionLevel user
ManifestSupportedOS all
CRCCheck force
SetCompressor zlib
SilentInstall silent
AutoCloseWindow true
Name "Agent HUD 会话工作台 · 便携版"
OutFile "${OUTPUT}"
Icon "${ICONFILE}"
VIProductVersion "${FILEVERSION}"
VIAddVersionKey "ProductName" "Agent HUD 会话工作台"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Agent HUD 会话工作台 · 便携版"
VIAddVersionKey "LegalCopyright" "Agent HUD contributors"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
Section
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "需要 64 位 Windows。"
    SetErrorLevel 1
    Quit
  ${EndIf}
  ${GetParameters} $0
  StrCpy $1 $0 14
  ${If} $0 != ""
  ${AndIf} $0 != "--demo"
  ${AndIf} $1 != "--demo-script "
    MessageBox MB_OK|MB_ICONSTOP "便携启动器只接受 --demo 或 --demo-script 参数。"
    SetErrorLevel 2
    Quit
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${PACKAGE}\Agent HUD.exe"
  File "${PACKAGE}\agent-hud-engine.exe"
  File "${PACKAGE}\agent-hud-mcp.exe"
  File "${PACKAGE}\LICENSE"
  File "${PACKAGE}\NOTICE"
  File "${PACKAGE}\third-party.md"
  ; Keep the cached UI's working directory outside temporary storage.
  SetOutPath "$EXEDIR"
  ClearErrors
  ExecWait '"$PLUGINSDIR\Agent HUD.exe" $0' $2
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "无法启动。请在完整解压的 ZIP 中运行 Agent HUD.exe 并确认已安装 WebView2。"
    SetErrorLevel 1
    Quit
  ${EndIf}
  SetErrorLevel $2
SectionEnd
