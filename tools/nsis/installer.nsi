; Установщик mc-ide (NSIS Unicode).
;
; Сборка выполняется после того, как electron-builder подготовил
; packages/ide-shell/dist/win-unpacked:
;
;   makensis -INPUTCHARSET UTF8 -DAPP_VERSION=0.1.18 ^
;     "-DAPP_SRC=<репозиторий>\packages\ide-shell\dist\win-unpacked" ^
;     "-DOUT_FILE=<репозиторий>\packages\ide-shell\dist\mc-ide Setup 0.1.18.exe" ^
;     <репозиторий>\tools\nsis\installer.nsi
;
; Пути в -DAPP_SRC и -DOUT_FILE — абсолютные. Сборка детерминирована:
; из одного и того же win-unpacked получается установщик с тем же SHA-256.
; Установка per-user в %LOCALAPPDATA%\Programs\mc-ide, поддерживаются /S и /D=путь.
; Регистрирует ключи деинсталляции в HKCU (включая ключ по GUID приложения —
; его использует механизм автообновления), создаёт ярлыки и uninstall.exe.

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "0.1.18"
!endif
!ifndef APP_SRC
  !define APP_SRC "..\..\packages\ide-shell\dist\win-unpacked"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\..\packages\ide-shell\dist\mc-ide Setup ${APP_VERSION}.exe"
!endif

!define APP_NAME "mc-ide"
!define APP_PUBLISHER "mc-ide"
!define APP_EXE "mc-ide.exe"
!define APP_GUID "52a724c7-b8c6-5f50-8d53-90dcef26fcce"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}"
!define UNINST_KEY_GUID "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_GUID}"
Name "${APP_NAME} ${APP_VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "FileDescription" "mc-ide - IDE для модов, плагинов и интерфейсов Minecraft"
VIAddVersionKey /LANG=1033 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "mc-ide"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APP_VERSION}"

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить mc-ide"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ; Перед установкой закрываем запущенный mc-ide — и в тихом режиме, и при
  ; обычном запуске установщика из GitHub. Иначе занятые файлы (mc-ide.exe,
  ; resources\app.asar, DLL Electron) дают десятки ошибок «Error opening file
  ; for writing» при установке поверх работающей IDE.
  ; Сначала просим закрыться штатно (WM_CLOSE), затем добиваем оставшиеся
  ; процессы, чтобы установщик мог заменить файлы.
  nsExec::Exec 'taskkill /IM mc-ide.exe'
  Pop $0
  Sleep 1500
  nsExec::Exec 'taskkill /IM mc-ide.exe /F /T'
  Pop $0
  Sleep 400
FunctionEnd

Section "mc-ide" SecInstall
  SectionIn RO
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  File /r "${APP_SRC}\*"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"

  WriteRegStr HKCU "${UNINST_KEY_GUID}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY_GUID}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY_GUID}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY_GUID}" "UninstallString" '"$INSTDIR\uninstall.exe"'

  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\Удалить ${APP_NAME}.lnk" "$INSTDIR\uninstall.exe"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${UNINST_KEY_GUID}"
SectionEnd
