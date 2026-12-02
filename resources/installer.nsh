; Extra NSIS steps for the Windows Easy installer (included by electron-builder).

!macro customUnInstall
  ; things the app itself creates at runtime
  Delete "$APPDATA\Microsoft\Windows\SendTo\Windows Easy.lnk"
  Delete "$APPDATA\Microsoft\Windows\SendTo\Windows Easy - Convert.lnk"
  Delete "$APPDATA\Microsoft\Windows\SendTo\Windows Easy - Share.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.windowseasy.app"
  DeleteRegKey HKCU "Software\Classes\*\shell\WindowsEasy"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\WindowsEasy"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\WindowsEasy"
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\com.windowseasy.app"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.Windows Easy"
!macroend
