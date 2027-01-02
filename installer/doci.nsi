Unicode true

!ifndef APP_VERSION
  !define APP_VERSION "1.0.0"
!endif
!ifndef APP_EXE
  !define APP_EXE "..\dist\doci-v${APP_VERSION}-windows-x64.exe"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\dist\doci-v${APP_VERSION}-windows-x64-setup.exe"
!endif
!ifndef APP_SIZE_KB
  !define APP_SIZE_KB "25600"
!endif
!ifndef APP_SIZE_MB
  !define APP_SIZE_MB "25"
!endif

Name "doci"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\doci"
RequestExecutionLevel user
ShowInstDetails show
ShowUnInstDetails show

!define MUI_ICON "doci.ico"
!define MUI_UNICON "doci.ico"
!define MUI_ABORTWARNING

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"

Var isElevated
Var assocFailed
Var unChkData
Var unChkAppData
Var unDelData
Var unDelAppData
Var unSkipDefault

!define MUI_PAGE_CUSTOMFUNCTION_LEAVE "OnDirectoryLeave"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
uninstPage custom un.DataPage un.DataPageLeave
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  StrCpy $isElevated "0"
  StrCpy $assocFailed "0"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/ELEVATED=" $R1
  ${IfNot} ${Errors}
    ${If} $R1 == "1"
      StrCpy $isElevated "1"
    ${EndIf}
  ${EndIf}
  IfSilent silent_check
  Goto init_done

silent_check:
  ; 静默安装不显示目录页，不会执行 OnDirectoryLeave；写入任何文件/注册表前先做同样的校验。
  Call SilentPreCheck
  StrCmp $R9 "0" init_done
  SetErrorLevel $R9
  Quit

init_done:
FunctionEnd

Function SilentPreCheck
  ; 返回值 $R9：0 通过；2 目录不可写；3 doci.exe 被占用；4 磁盘空间不足
  StrCpy $R9 "0"
  CreateDirectory "$INSTDIR"
  ClearErrors
  FileOpen $R0 "$INSTDIR\.doci-write-test" w
  StrCmp $R0 "" silent_unwritable
  FileWrite $R0 "doci"
  FileClose $R0
  Delete "$INSTDIR\.doci-write-test"
  Goto silent_check_busy

silent_unwritable:
  DetailPrint "静默安装中止：目标目录不可写（$INSTDIR）。请以管理员身份运行安装包，或用 /D= 指定可写目录。"
  StrCpy $R9 "2"
  Return

silent_check_busy:
  ClearErrors
  IfFileExists "$INSTDIR\doci.exe" 0 silent_check_space
  FileOpen $R0 "$INSTDIR\doci.exe" a
  StrCmp $R0 "" silent_locked
  FileClose $R0
  Goto silent_check_space

silent_locked:
  DetailPrint "静默安装中止：目标目录内的 doci.exe 正被占用（$INSTDIR）。"
  StrCpy $R9 "3"
  Return

silent_check_space:
  System::Call 'kernel32::GetDiskFreeSpaceExW(w "$INSTDIR", *l .r1, *l, *l) i .r2'
  StrCmp $R2 "0" silent_ok
  StrCmp $R2 "" silent_ok
  System::Int64Op $R1 / 1048576
  Pop $R3
  IntCmp $R3 ${APP_SIZE_MB} silent_ok silent_space_low silent_ok
  Goto silent_ok

silent_space_low:
  DetailPrint "静默安装中止：磁盘空间不足（需要 ${APP_SIZE_MB} MB，当前可用 $R3 MB）。"
  StrCpy $R9 "4"
  Return

silent_ok:
  Return
FunctionEnd

Function OnDirectoryLeave
  StrCpy $R0 ""
  CreateDirectory "$INSTDIR"
  ClearErrors
  FileOpen $R0 "$INSTDIR\.doci-write-test" w
  StrCmp $R0 "" dir_unwritable
  FileWrite $R0 "doci"
  FileClose $R0
  Delete "$INSTDIR\.doci-write-test"
  Goto check_busy

dir_unwritable:
  StrCmp $isElevated "1" 0 dir_ask_elevate
  MessageBox MB_OK|MB_ICONEXCLAMATION "目标目录不可写，请重新选择安装目录。" /SD IDOK
  Abort

dir_ask_elevate:
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "目标目录需要管理员权限才能写入（受保护位置或当前用户无写入权限）。点击“确定”后将弹出 UAC 提权窗口；若取消提权，安装不会继续。$\r$\n$\r$\n受保护目录提示：doci 运行期数据目录将回退至 %APPDATA%\doci\，安装目录内不会创建 data\。" /SD IDCANCEL IDOK dir_elevate
  Abort

dir_elevate:
  ExecShell "runas" "$EXEPATH" "/ELEVATED=1 /D=$INSTDIR"
  Quit

check_busy:
  ClearErrors
  IfFileExists "$INSTDIR\doci.exe" 0 check_space
  FileOpen $R0 "$INSTDIR\doci.exe" a
  StrCmp $R0 "" dir_locked
  FileClose $R0
  Goto check_space

dir_locked:
  MessageBox MB_OK|MB_ICONEXCLAMATION "目标目录内的 doci.exe 正被占用，请关闭正在运行的 doci 后重试，或重新选择安装目录。" /SD IDOK
  Abort

check_space:
  System::Call 'kernel32::GetDiskFreeSpaceExW(w "$INSTDIR", *l .r1, *l, *l) i .r2'
  StrCmp $R2 "0" dir_ok
  StrCmp $R2 "" dir_ok
  System::Int64Op $R1 / 1048576
  Pop $R3
  IntCmp $R3 ${APP_SIZE_MB} dir_ok space_low dir_ok
  Goto dir_ok

space_low:
  MessageBox MB_OK|MB_ICONEXCLAMATION "空间不足（需要 ${APP_SIZE_MB} MB，当前可用 $R3 MB），请重新选择安装目录。" /SD IDOK
  Abort

dir_ok:
FunctionEnd

Function .onInstSuccess
  ${If} $assocFailed == "1"
    MessageBox MB_OK|MB_ICONEXCLAMATION "文件关联未能注册，可稍后通过“打开方式”手动选择 doci" /SD IDOK
  ${EndIf}
FunctionEnd

Section "主程序（必需）" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  File /oname=doci.exe "${APP_EXE}"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  SetShellVarContext current
  CreateDirectory "$SMPROGRAMS\doci"
  CreateShortCut "$SMPROGRAMS\doci\doci.lnk" "$INSTDIR\doci.exe" "" "$INSTDIR\doci.exe" 0
  CreateShortCut "$SMPROGRAMS\doci\卸载 doci.lnk" "$INSTDIR\uninstall.exe" "" "$INSTDIR\doci.exe" 0
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "DisplayName" "doci"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "Publisher" "doci"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "DisplayIcon" "$INSTDIR\doci.exe,0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "NoRepair" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci" "EstimatedSize" ${APP_SIZE_KB}
SectionEnd

Section "桌面快捷方式" SecDesktop
  SetShellVarContext current
  CreateShortCut "$DESKTOP\doci.lnk" "$INSTDIR\doci.exe" "" "$INSTDIR\doci.exe" 0
SectionEnd

Section "关联 .doci 文件" SecAssoc
  SetShellVarContext current
  StrCpy $assocFailed "0"
  ClearErrors
  WriteRegStr HKCU "Software\Classes\doci.Document" "" "doci 文档"
  WriteRegStr HKCU "Software\Classes\doci.Document\DefaultIcon" "" "$INSTDIR\doci.exe,0"
  WriteRegStr HKCU "Software\Classes\doci.Document\shell\open\command" "" '"$INSTDIR\doci.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.doci" "" "doci.Document"
  WriteRegStr HKCU "Software\Classes\.doci\OpenWithProgids" "doci.Document" ""
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.doci\OpenWithProgids" "doci.Document" ""
  IfErrors assoc_fail
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  Goto assoc_done

assoc_fail:
  StrCpy $assocFailed "1"
  DeleteRegValue HKCU "Software\Classes\.doci" ""
  DeleteRegValue HKCU "Software\Classes\.doci\OpenWithProgids" "doci.Document"
  DeleteRegKey /ifempty HKCU "Software\Classes\.doci\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Classes\.doci"
  DeleteRegKey HKCU "Software\Classes\doci.Document"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.doci\OpenWithProgids" "doci.Document"

assoc_done:
SectionEnd

Function un.onInit
  StrCpy $unDelData "0"
  StrCpy $unDelAppData "0"
  StrCpy $unSkipDefault "0"
FunctionEnd

Function un.DataPage
  !insertmacro MUI_HEADER_TEXT "保留用户数据" "选择卸载时要删除的用户数据"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 30u "卸载将删除程序文件、快捷方式与文件关联；用户文档不会被删除。以下数据默认保留，只有勾选时才会删除："
  Pop $0
  ${NSD_CreateCheckbox} 0 40u 100% 12u "同时删除程序数据目录 $INSTDIR\data"
  Pop $unChkData
  ${NSD_CreateCheckbox} 0 58u 100% 12u "同时删除用户配置与数据目录 %APPDATA%\doci"
  Pop $unChkAppData
  nsDialogs::Show
FunctionEnd

Function un.DataPageLeave
  ${NSD_GetState} $unChkData $unDelData
  ${NSD_GetState} $unChkAppData $unDelAppData
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$DESKTOP\doci.lnk"
  Delete "$SMPROGRAMS\doci\doci.lnk"
  Delete "$SMPROGRAMS\doci\卸载 doci.lnk"
  RMDir "$SMPROGRAMS\doci"

  StrCpy $unSkipDefault "0"
  ReadRegStr $0 HKCU "Software\Classes\.doci" ""
  ${If} $0 == ""
    Nop
  ${ElseIf} $0 == "doci.Document"
    DeleteRegValue HKCU "Software\Classes\.doci" ""
  ${Else}
    StrCpy $unSkipDefault "1"
    DetailPrint "跳过 .doci 扩展名默认值：已被其他程序或用户改写"
  ${EndIf}
  DeleteRegValue HKCU "Software\Classes\.doci\OpenWithProgids" "doci.Document"
  DeleteRegKey /ifempty HKCU "Software\Classes\.doci\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Classes\.doci"
  DeleteRegKey HKCU "Software\Classes\doci.Document"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.doci\OpenWithProgids" "doci.Document"
  DeleteRegKey /ifempty HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.doci\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.doci"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  DetailPrint "已清理文件关联与快捷方式"

  ${If} $unDelData == "1"
    RMDir /r "$INSTDIR\data"
    DetailPrint "已删除程序数据目录 $INSTDIR\data"
  ${Else}
    DetailPrint "已保留程序数据目录 $INSTDIR\data"
  ${EndIf}
  ${If} $unDelAppData == "1"
    RMDir /r "$APPDATA\doci"
    DetailPrint "已删除用户配置与数据目录 $APPDATA\doci"
  ${Else}
    DetailPrint "已保留用户配置与数据目录 $APPDATA\doci"
  ${EndIf}

  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\doci"
  Delete "$INSTDIR\doci.exe"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd

Function un.onUninstSuccess
  StrCpy $0 "doci 已卸载，文件关联、快捷方式与程序文件已清理。"
  ${If} $unSkipDefault == "1"
    StrCpy $0 "$0$\r$\n$\r$\n.doci 默认关联已被其他程序改写，未改动其值。"
  ${EndIf}
  IfFileExists "$INSTDIR\doci.exe" 0 un_ok
  StrCpy $0 "$0$\r$\n$\r$\n部分文件未删除（可能仍在运行）：$INSTDIR\doci.exe"
un_ok:
  MessageBox MB_OK|MB_ICONINFORMATION "$0" /SD IDOK
FunctionEnd