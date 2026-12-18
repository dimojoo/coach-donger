; Clean in-place upgrade script for Coach Donger.
; Ensures updates replace the existing install directory in place and remove
; any legacy folders/shortcuts from previous app names without touching user data.

!macro customInstall
  ; Remove any leftover legacy program folders from previous app names
  RMDir /r "$LOCALAPPDATA\Programs\League of Legends Coach"
  RMDir /r "$LOCALAPPDATA\Programs\CoachHeimer"
  RMDir /r "$LOCALAPPDATA\Programs\Coach Heimer"

  ; Remove legacy updater download caches
  RMDir /r "$LOCALAPPDATA\league-of-legends-coach-updater"
  RMDir /r "$LOCALAPPDATA\coachheimer-updater"
  RMDir /r "$LOCALAPPDATA\coach-heimer-updater"

  ; Remove legacy Desktop & Start Menu shortcuts
  Delete "$DESKTOP\League of Legends Coach.lnk"
  Delete "$DESKTOP\CoachHeimer.lnk"
  Delete "$DESKTOP\Coach Heimer.lnk"
  Delete "$SMPROGRAMS\League of Legends Coach.lnk"
  Delete "$SMPROGRAMS\CoachHeimer.lnk"
  Delete "$SMPROGRAMS\Coach Heimer.lnk"
  RMDir /r "$SMPROGRAMS\League of Legends Coach"
  RMDir /r "$SMPROGRAMS\CoachHeimer"
  RMDir /r "$SMPROGRAMS\Coach Heimer"
!macroend
