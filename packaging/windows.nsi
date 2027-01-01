Unicode true
!include "FileFunc.nsh"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_KEY}"
Name "${PRODUCT_NAME}"
OutFile "${INSTALLER}"
InstallDir "$LOCALAPPDATA\Programs\HugoManager"
RequestExecutionLevel user
SetCompressor zlib
Icon "${APPICON}"
UninstallIcon "${APPICON}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT_NAME}"
VIAddVersionKey "FileDescription" "${PRODUCT_NAME} Windows Installer"
VIAddVersionKey "CompanyName" "${PRODUCT_NAME}"
VIAddVersionKey "LegalCopyright" "Hugo Manager"
VIAddVersionKey "FileVersion" "${VERSION}"

Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Function .onInit
  SetShellVarContext current
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  StrCmp $0 "" legacy
  IfFileExists "$0\HugoManager.exe" useDirectory
legacy:
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "UninstallString"
  StrCmp $0 "" done
  StrCpy $1 $0 1
  StrCmp $1 '$\"' 0 checkUninstaller
  StrCpy $1 $0 1 -1
  StrCmp $1 '$\"' 0 done
  StrCpy $0 $0 -1 1
checkUninstaller:
  IfFileExists "$0" 0 done
  ${GetFileName} "$0" $1
  StrCmp $1 "Uninstall.exe" 0 done
  ${GetParent} "$0" $0
  IfFileExists "$0\HugoManager.exe" useDirectory done
useDirectory:
  StrCpy $INSTDIR "$0"
done:
FunctionEnd

Section "Install"
  SetShellVarContext current
checkExisting:
  IfFileExists "$INSTDIR\HugoManager.exe" 0 copyFiles
  ClearErrors
  FileOpen $0 "$INSTDIR\HugoManager.exe" a
  IfErrors locked
  FileClose $0
  Goto copyFiles
locked:
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close ${PRODUCT_NAME} and retry. The existing installation could not be updated." /SD IDCANCEL IDRETRY checkExisting
  Abort
copyFiles:
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${APPDIR}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\HugoManager.lnk" "$INSTDIR\HugoManager.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\HugoManager.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  Delete "$INSTDIR\HugoManager.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\version"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$INSTDIR\locales\*.pak"
  RMDir "$INSTDIR\locales"
  Delete "$INSTDIR\resources\app.asar"
  RMDir /r "$INSTDIR\resources\hugo"
  RMDir /r "$INSTDIR\resources\dart-sass"
  RMDir "$INSTDIR\resources"
  RMDir "$INSTDIR"
SectionEnd
