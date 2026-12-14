; TeacherPro NSIS installer hooks (canonical Tauri Windows installer template).
;
; This file is included by Tauri before the generated product defines, so
; functions below use literal product/publisher names and TAURIDIR only.
;
; It provides:
;   - legacy publisher (<2.14.8, publisher "pano") registry compatibility
;   - clean shutdown of TeacherPro and an orphaned bundled llama-server.exe
;   - Start Menu folder shortcuts (app + Uninstall)
;   - removal of legacy <=2.14.7 shortcuts and registry keys
;   - safe cleanup of legacy com.pano.temp-app application data

; Called from installer.nsi .onInit before RestorePreviousInstallLocation.
; Copies the previous install directory from the legacy publisher key into the
; new publisher key so Tauri's reinstall/uninstall flow sees the same path.
Function TeacherProMigrateLegacyRegistry
  ReadRegStr $0 HKCU "Software\Panagiotis Smponias\TeacherPro" ""
  ${If} $0 != ""
    Return
  ${EndIf}

  ; Only NSIS installs store the install directory in the key's default
  ; value. Legacy MSI installs used the "InstallDir" value pointing at
  ; Program Files; those are uninstalled as MSI and the new per-user install
  ; must stay in %LOCALAPPDATA%\TeacherPro.
  ReadRegStr $0 HKCU "Software\pano\TeacherPro" ""
  ${If} $0 == ""
    Return
  ${EndIf}

  WriteRegStr HKCU "Software\Panagiotis Smponias\TeacherPro" "" $0

  ReadRegStr $1 HKCU "Software\pano\TeacherPro" "Installer Language"
  ${If} $1 != ""
    WriteRegStr HKCU "Software\Panagiotis Smponias\TeacherPro" "Installer Language" $1
  ${EndIf}
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  ; Close the app first; it normally shuts down its llama-server child itself.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ; Close an orphaned bundled engine so its DLLs and exe are not locked.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\resources\engines\windows-x64-vulkan\llama-server.exe" "TeacherPro AI engine"
  ; Also close an active downloaded CUDA pack engine in app data.
  !insertmacro CheckIfAppIsRunning "$APPDATA\com.pano.teacherpro\engines\cuda-win-x64\llama-server.exe" "TeacherPro AI engine (CUDA)"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Standard Start Menu layout: Programs\TeacherPro\TeacherPro.lnk and
  ; Programs\TeacherPro\Uninstall TeacherPro.lnk.
  ${If} $AppStartMenuFolder != ""
    StrCpy $0 $AppStartMenuFolder 1
    ${If} $0 != ">"
      CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
      CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\Uninstall ${PRODUCTNAME}.lnk" "$INSTDIR\uninstall.exe" "" "$INSTDIR\uninstall.exe" 0
    ${EndIf}
  ${EndIf}

  ; Remove the old <=2.14.7 root Start Menu shortcut if it points at this app.
  !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}

  ; Remove the legacy publisher registry key. Its install location and
  ; installer language were already migrated in .onInit.
  DeleteRegKey HKCU "Software\pano\TeacherPro"
  DeleteRegKey /ifempty HKCU "Software\pano"

  ; Clean up legacy com.pano.temp-app data only after ensuring settings are
  ; preserved in the current com.pano.teacherpro data directory.
  CreateDirectory "$APPDATA\com.pano.teacherpro"
  ${IfNot} ${FileExists} "$APPDATA\com.pano.teacherpro\teacherpro-settings.json"
    ${If} ${FileExists} "$APPDATA\com.pano.temp-app\teacherpro-settings.json"
      CopyFiles /SILENT "$APPDATA\com.pano.temp-app\teacherpro-settings.json" "$APPDATA\com.pano.teacherpro"
    ${EndIf}
  ${EndIf}
  ${If} ${FileExists} "$APPDATA\com.pano.teacherpro\teacherpro-settings.json"
    RMDir /r "$APPDATA\com.pano.temp-app"
    RMDir /r "$LOCALAPPDATA\com.pano.temp-app"
  ${Else}
    ${IfNot} ${FileExists} "$APPDATA\com.pano.temp-app\teacherpro-settings.json"
      RMDir /r "$APPDATA\com.pano.temp-app"
      RMDir /r "$LOCALAPPDATA\com.pano.temp-app"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ${If} $AppStartMenuFolder == ""
      !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
    ${EndIf}
    ${If} $AppStartMenuFolder != ""
      Delete "$SMPROGRAMS\$AppStartMenuFolder\Uninstall ${PRODUCTNAME}.lnk"
      RMDir "$SMPROGRAMS\$AppStartMenuFolder"
    ${EndIf}
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
  DeleteRegKey HKCU "Software\pano\TeacherPro"
  DeleteRegKey /ifempty HKCU "Software\pano"
!macroend
