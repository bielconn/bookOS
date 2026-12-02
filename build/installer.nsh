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
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "BookOS.PDF"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.epub\OpenWithProgids" "BookOS.EPUB"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\BookOS.exe"
  DeleteRegKey SHELL_CONTEXT "Software\BookOS"
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "BookOS"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
