; The app's name up to 0.4.1 was Archilog (D-182). To the installer a new product name is a new app,
; so without this an update would leave the old copy installed beside the new one.

!define OLD_PRODUCT_KEY "Software\Archilog\Archilog"

!macro ReplaceOldShortcut folder
  ${If} ${FileExists} "${folder}\Archilog.lnk"
    Delete "${folder}\Archilog.lnk"
    ; An update makes no shortcuts of its own.
    ${IfNot} ${FileExists} "${folder}\${PRODUCTNAME}.lnk"
      CreateShortcut "${folder}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "${folder}\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}
!macroend

; After the new files are in place, so a failed install leaves the old copy working.
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $R9 SHCTX "${OLD_PRODUCT_KEY}" ""
  ${If} $R9 != ""
  ${AndIf} ${FileExists} "$R9\archilog.exe"
  ${AndIf} ${FileExists} "$R9\uninstall.exe"
    ; /UPDATE keeps the old uninstaller from touching shortcuts, and _?= makes ExecWait wait for it.
    ; It never removes the library.
    ExecWait '"$R9\uninstall.exe" /S /UPDATE _?=$R9'
    ${IfNot} ${FileExists} "$R9\archilog.exe"
      Delete "$R9\uninstall.exe"
      RMDir /r "$R9\updates"
      ; Without /r: the cache is still in it, and the app moves that at its first start.
      RMDir "$R9"
      !insertmacro ReplaceOldShortcut "$SMPROGRAMS"
      !insertmacro ReplaceOldShortcut "$DESKTOP"
      DeleteRegKey SHCTX "${OLD_PRODUCT_KEY}"
      DeleteRegKey /ifempty SHCTX "Software\Archilog"
    ${EndIf}
  ${EndIf}
!macroend
