; PellPad installer hooks (included by the Tauri NSIS template).
; If no Git is found, unpack the bundled PortableGit (official Git for Windows build,
; includes the Git Credential Manager) to %LOCALAPPDATA%\PellPad\git. No admin rights needed.
; The PortableGit file is fetched and SHA-256 checked by scripts\fetch-git.ps1 before the build and
; ships as a Tauri resource (tauri.conf.json), so it lands in $INSTDIR\git-setup and is removed here.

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
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Only the Git copy PellPad brought along; settings stay unless the user ticks "delete app data".
  RMDir /r "$LOCALAPPDATA\PellPad\git"
!macroend
