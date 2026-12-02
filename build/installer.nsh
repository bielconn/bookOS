!macro customInstall
  ; Registrar BookOS no menu "Abrir com" e "Aplicativos padrao" para PDF e EPUB
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "BookOS.PDF" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.epub\OpenWithProgids" "BookOS.EPUB" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe" "FriendlyAppName" "BookOS"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe\DefaultIcon" "" "$INSTDIR\BookOS.exe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe\SupportedTypes" ".pdf" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe\SupportedTypes" ".epub" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe\shell\open" "FriendlyAppName" "BookOS"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe\shell\open\command" "" '"$INSTDIR\BookOS.exe" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\BookOS\Capabilities" "ApplicationName" "BookOS"
  WriteRegStr SHELL_CONTEXT "Software\BookOS\Capabilities" "ApplicationDescription" "Leitor de PDF e EPUB BookOS"
  WriteRegStr SHELL_CONTEXT "Software\BookOS\Capabilities\FileAssociations" ".pdf" "BookOS.PDF"
  WriteRegStr SHELL_CONTEXT "Software\BookOS\Capabilities\FileAssociations" ".epub" "BookOS.EPUB"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "BookOS" "Software\BookOS\Capabilities"
  ; Registrar provedor nativo de miniaturas (capa) para arquivos EPUB no Windows Explorer
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}" "" "BookOS EPUB Thumbnail Provider"
  WriteRegDWORD SHELL_CONTEXT "Software\Classes\CLSID\{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}" "DisableProcessIsolation" 0
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}\InprocServer32" "" "$INSTDIR\resources\BookOSEpubThumb.dll"
  WriteRegStr SHELL_CONTEXT "Software\Classes\CLSID\{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}\InprocServer32" "ThreadingModel" "Apartment"
  WriteRegStr SHELL_CONTEXT "Software\Classes\.epub\ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}" "" "{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BookOS.EPUB\ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}" "" "{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}"
  WriteRegStr SHELL_CONTEXT "Software\Microsoft\Windows\CurrentVersion\Shell Extensions\Approved" "{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}" "BookOS EPUB Thumbnail Provider"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "BookOS.PDF"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.epub\OpenWithProgids" "BookOS.EPUB"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe"
  DeleteRegKey SHELL_CONTEXT "Software\BookOS"
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "BookOS"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\.epub\ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\BookOS.EPUB\ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\CLSID\{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}"
  DeleteRegValue SHELL_CONTEXT "Software\Microsoft\Windows\CurrentVersion\Shell Extensions\Approved" "{6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
