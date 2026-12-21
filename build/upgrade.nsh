; The 2.0.0 uninstaller moves each file below $PLUGINSDIR\old-install.
; Even a one-letter TEMP can overflow MAX_PATH for its 240-character paths.
; Keep all three driver trees inside the old install so its own rollback and
; cleanup still apply. Never overwrite an existing path or touch user data.
!define MAS_PACKAGES "$installationDir\resources\app\node_modules\@auto-mas\runtime\dist\packages"

!macro masShortenDriver name flag
  ${If} ${FileExists} "${MAS_PACKAGES}\storage-${name}\dist\shared\vendor\*.*"
    ClearErrors
    Rename "${MAS_PACKAGES}\storage-${name}\dist\shared\vendor" "$installationDir\.mas-${name}"
    IfErrors masPrepareFailed
    StrCpy ${flag} 1
  ${EndIf}
!macroend

!macro masRestoreDriver name flag
  ${If} ${flag} == 1
    ClearErrors
    Rename "$installationDir\.mas-${name}" "${MAS_PACKAGES}\storage-${name}\dist\shared\vendor"
    ${If} ${Errors}
      StrCpy $R3 "$R3$\r$\n$installationDir\.mas-${name}"
    ${EndIf}
  ${EndIf}
!macroend

!macro masRestoreLegacy
  StrCpy $R3 ""
  !insertmacro masRestoreDriver mongodb $masMongo
  !insertmacro masRestoreDriver postgres $masPostgres
  !insertmacro masRestoreDriver mysql $masMySQL
  ${If} $R3 != ""
    MessageBox MB_ICONSTOP "无法恢复以下旧版依赖目录。请保留这些目录并检查权限。$R3" /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
!macroend

!macro masPrepareLegacy
  Var /GLOBAL masMongo
  Var /GLOBAL masPostgres
  Var /GLOBAL masMySQL
  StrCpy $masMongo 0
  StrCpy $masPostgres 0
  StrCpy $masMySQL 0
  !insertmacro readReg $R2 "$rootKey" "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ${If} $R2 == "2.0.0"
  ${AndIf} $uninstallerFileName == "$installationDir\${UNINSTALL_FILENAME}"
    !insertmacro masShortenDriver mongodb $masMongo
    !insertmacro masShortenDriver postgres $masPostgres
    !insertmacro masShortenDriver mysql $masMySQL
  ${EndIf}
  ClearErrors
  Goto masPrepared
  masPrepareFailed:
    !insertmacro masRestoreLegacy
    MessageBox MB_ICONSTOP "无法临时移动 2.0.0 的数据库驱动。请检查 $installationDir 的权限、文件占用或重名目录。" /SD IDOK
    SetErrorLevel 3
    Quit
  masPrepared:
!macroend

!macro masUninstallLaunchFailed
  MessageBox MB_ICONSTOP "无法启动旧版卸载程序。请检查文件和执行权限。$\r$\n$uninstallerFileName" /SD IDOK
  SetErrorLevel 2
  Quit
!macroend

!macro masUninstallFailed
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "无法卸载旧版 AUTO-MASC（退出码 $R0）。请检查文件占用、目录权限和临时路径长度。$\r$\n程序目录：$installationDir$\r$\n临时目录：$TEMP" /SD IDCANCEL IDRETRY OneMoreAttempt
  SetErrorLevel 2
  Quit
!macroend

!macro masStagePayload
  Var /GLOBAL packageArch
  !ifdef COMPRESS
    SetCompress off
  !endif
  !insertmacro identify_package
  !insertmacro compute_files_for_current_arch
  !ifdef COMPRESS
    SetCompress "${COMPRESS}"
  !endif

  ClearErrors
  SetOutPath "$PLUGINSDIR\payload"
  IfErrors masStageFailed
  Nsis7z::Extract "$PLUGINSDIR\app-$packageArch.7z"
  SetOutPath "$PLUGINSDIR"
  ; Nsis7z may silently skip overlong files. Check both count and exact bytes.
  ${GetSize} "$PLUGINSDIR\payload" "/S=0B" $R0 $R1 $R2
  !ifdef APP_64
    StrCmp "$packageArch:$R1:$R0" "64:${MAS_PAYLOAD_64}" masStageReady
  !endif
  !ifdef APP_32
    StrCmp "$packageArch:$R1:$R0" "32:${MAS_PAYLOAD_32}" masStageReady
  !endif
  !ifdef APP_ARM64
    StrCmp "$packageArch:$R1:$R0" "ARM64:${MAS_PAYLOAD_ARM64}" masStageReady
  !endif
  masStageFailed:
    MessageBox MB_ICONSTOP "安装包解压不完整。请检查临时目录的可用空间和路径长度，再重新运行安装包。$\r$\n$TEMP" /SD IDOK
    SetErrorLevel 4
    Quit
  masStageReady:
!macroend

!macro masCopyPayload
  ; Avoid the shell CopyFiles path limit and the unchecked direct-extract fallback.
  ; Never mirror or purge the destination. Robocopy returns 0..7 on success.
  masCopyRetry:
    nsExec::Exec '"$SYSDIR\robocopy.exe" "$PLUGINSDIR\payload" "$INSTDIR" /E /XJ /IS /IT /R:3 /W:1 /NFL /NDL /NJH /NJS /NP'
    Pop $R0
    ${If} $R0 == "error"
    ${OrIf} $R0 == "timeout"
    ${OrIf} $R0 >= 8
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "无法复制新版 AUTO-MASC 文件（Robocopy 返回 $R0）。请检查目标目录权限、文件占用和剩余空间。$\r$\n$INSTDIR" /SD IDCANCEL IDRETRY masCopyRetry
      SetErrorLevel 5
      Quit
    ${EndIf}
!macroend
