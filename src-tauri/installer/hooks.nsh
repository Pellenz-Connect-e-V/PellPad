; PellPad installer hooks (included by the Tauri NSIS template).
; If no Git is found, unpack the bundled PortableGit (official Git for Windows build,
; includes the Git Credential Manager) to %LOCALAPPDATA%\PellPad\git. No admin rights needed.
; The PortableGit file is fetched and SHA-256 checked by scripts\fetch-git.ps1 before the build and
; ships as a Tauri resource (tauri.conf.json), so it lands in $INSTDIR\git-setup and is removed here.

; Open .md files with a double click. PellPad is always offered under "Open with"; it becomes the
; default only if no other program is registered for the type, so existing choices stay.
!macro PELLPAD_REGISTER_EXT EXT
  WriteRegStr HKCU "Software\Classes\${EXT}\OpenWithProgids" "PellPad.Markdown" ""
  ReadRegStr $0 HKCR "${EXT}" ""
  ${If} $0 == ""
    WriteRegStr HKCU "Software\Classes\${EXT}" "" "PellPad.Markdown"
  ${EndIf}
!macroend
!macro PELLPAD_REGISTER_MD
  WriteRegStr HKCU "Software\Classes\PellPad.Markdown" "" "Markdown-Datei"
  WriteRegStr HKCU "Software\Classes\PellPad.Markdown\DefaultIcon" "" "$INSTDIR\pellpad.exe,0"
  WriteRegStr HKCU "Software\Classes\PellPad.Markdown\shell\open" "FriendlyAppName" "PellPad"
  WriteRegStr HKCU "Software\Classes\PellPad.Markdown\shell\open\command" "" '"$INSTDIR\pellpad.exe" "%1"'
  !insertmacro PELLPAD_REGISTER_EXT ".md"
  !insertmacro PELLPAD_REGISTER_EXT ".markdown"
  ; "New" menu of the Explorer: an empty .md file. An entry of another program stays as it is.
  ClearErrors
  EnumRegValue $0 HKCR ".md\ShellNew" 0
  ${If} ${Errors}
  ${OrIf} $0 == ""
    WriteRegStr HKCU "Software\Classes\.md\ShellNew" "NullFile" ""
    WriteRegStr HKCU "Software\Classes\.md\ShellNew" "PellPad" "1" ; marks it as ours for the uninstaller
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
!macro PELLPAD_UNREGISTER_EXT EXT
  DeleteRegValue HKCU "Software\Classes\${EXT}\OpenWithProgids" "PellPad.Markdown"
  ReadRegStr $0 HKCU "Software\Classes\${EXT}" ""
  ${If} $0 == "PellPad.Markdown"
    DeleteRegValue HKCU "Software\Classes\${EXT}" ""
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToStack 'cmd /c git --version'
  Pop $0
  Pop $1
  ${If} $0 != 0
  ${AndIfNot} ${FileExists} "$PROGRAMFILES64\Git\cmd\git.exe"
  ${AndIfNot} ${FileExists} "$LOCALAPPDATA\Programs\Git\cmd\git.exe"
  ${AndIfNot} ${FileExists} "$LOCALAPPDATA\PellPad\git\cmd\git.exe"
    DetailPrint "Git wird eingerichtet ..."
    ExecWait '"$INSTDIR\git-setup\PortableGit-64-bit.7z.exe" -y -gm2 -o"$LOCALAPPDATA\PellPad\git"' $0
    ${IfNot} ${FileExists} "$LOCALAPPDATA\PellPad\git\cmd\git.exe"
      MessageBox MB_ICONEXCLAMATION "Git konnte nicht eingerichtet werden (Code $0).$\r$\nPellPad braucht Git: https://git-scm.com/download/win"
    ${EndIf}
  ${EndIf}
  Delete "$INSTDIR\git-setup\PortableGit-64-bit.7z.exe"
  RMDir "$INSTDIR\git-setup"
  !insertmacro PELLPAD_REGISTER_MD
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Only the Git copy PellPad brought along; settings stay unless the user ticks "delete app data".
  RMDir /r "$LOCALAPPDATA\PellPad\git"
  !insertmacro PELLPAD_UNREGISTER_EXT ".md"
  !insertmacro PELLPAD_UNREGISTER_EXT ".markdown"
  ReadRegStr $0 HKCU "Software\Classes\.md\ShellNew" "PellPad"
  ${If} $0 == "1"
    DeleteRegKey HKCU "Software\Classes\.md\ShellNew"
  ${EndIf}
  DeleteRegKey HKCU "Software\Classes\PellPad.Markdown"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
