; Mito: al desinstalar (no al actualizar), quita el arranque al entrar y pregunta si borrar también sus datos.
; electron-builder lo incluye solo (build/installer.nsh) dentro de la sección del desinstalador.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; Arrancar con Windows va por dos sitios (main.js, atLogin): la entrada del registro y el acceso directo de Inicio.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Anselmo.Mito"
    Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\Mito.lnk"
    ; Sus datos, solo si se dice que sí (callado, /S, se quedan). Las llamadas grabadas (Vídeos\Mito) se quedan siempre.
    ${ifNot} ${Silent}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Borrar también los datos de Mito?$\r$\n$\r$\nLa clave de la IA, los ajustes, el móvil enlazado, las conversaciones y lo descargado para transcribir llamadas. Los vídeos de las llamadas (en Vídeos\Mito) se quedan.$\r$\n$\r$\nSi va a volver a instalarlo, mejor diga que no." IDNO mito_keep_data
        RMDir /r "$APPDATA\Mito"
      mito_keep_data:
    ${endIf}
  ${endIf}
!macroend
