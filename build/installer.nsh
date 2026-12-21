!include "nsDialogs.nsh"

; Keep electron-builder's normal uninstaller generation and signing. Only
; the installer needs the local overrides for the upgrade and copy steps.
!ifndef BUILD_UNINSTALLER
  !include "${BUILD_RESOURCES_DIR}\upgrade.nsh"
  !macro masArchiveArg arch
    !ifdef APP_${arch}
      !define /redef masArchives '${masArchives} ${arch} "${APP_${arch}}"'
    !endif
  !macroend
  !macro customHeader
    !define masArchives ""
    !insertmacro masArchiveArg 64
    !insertmacro masArchiveArg 32
    !insertmacro masArchiveArg ARM64
    !system 'node "${PROJECT_DIR}\scripts\prepare-nsis.cjs"${masArchives}' = 0
    !addincludedir "${PROJECT_DIR}\node_modules\app-builder-lib\templates\nsis"
    !cd "${PROJECT_DIR}\release\nsis"
    !include "payload.nsh"
  !macroend
!endif

!macro customPageAfterChangeDir
  Var masDataDirectory
  Var masDefaultDirectory
  Var masPreviousUserDirectory
  Var masPreviousMachineDirectory
  Var masDataSelectionMode
  Var masDataField

  Function masLoadDataSelection
    ; Keep edits when navigating back, but load the right previous install when
    ; the user switches between a per-user and a per-machine installation.
    ${If} $masDataSelectionMode != $installMode
      StrCpy $masDataSelectionMode $installMode
      StrCpy $masDataDirectory $masPreviousUserDirectory
      ${If} $installMode == "all"
        StrCpy $masDataDirectory $masPreviousMachineDirectory
      ${EndIf}
      ${If} $masDataDirectory == ""
        StrCpy $masDataDirectory $masDefaultDirectory
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function masChooseDataDirectory
    Pop $0
    ${NSD_GetText} $masDataField $0
    nsDialogs::SelectFolderDialog "选择 AUTO-MASC 数据目录" "$0"
    Pop $0
    ${If} $0 != "error"
      ${NSD_SetText} $masDataField "$0"
    ${EndIf}
  FunctionEnd

  Function masDataPage
    Call masLoadDataSelection
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "选择数据目录" "设置账号、任务和本地插件的保存位置。"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 25u "从 1.x 升级请先备份。新版会更新所选目录的数据，旧插件和配置可能需要重新设置。选择空目录可从头开始。"
    Pop $0
    ${NSD_CreateDirRequest} 0 32u 78% 14u "$masDataDirectory"
    Pop $masDataField
    ${NSD_CreateBrowseButton} 80% 31u 20% 16u "浏览…"
    Pop $0
    ${NSD_OnClick} $0 masChooseDataDirectory
    ${NSD_CreateLabel} 0 60u 100% 25u "默认位置：$masDefaultDirectory"
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function masDataPageLeave
    ${NSD_GetText} $masDataField $masDataDirectory
    Call masValidateDataDirectory
    ${If} ${Errors}
      MessageBox MB_ICONEXCLAMATION "请选择程序目录以外的绝对文件夹路径。"
      Abort
    ${EndIf}
  FunctionEnd

  Page custom masDataPage masDataPageLeave

  Function masValidateDataDirectory
    ClearErrors
    ; Accept drive-rooted or UNC paths, not relative/drive-relative paths.
    StrCpy $0 $masDataDirectory 2
    StrCpy $1 $masDataDirectory 2 1
    StrCpy $2 $masDataDirectory 4
    ${If} $2 == "\\?\"
    ${OrIf} $2 == "\\.\"
      SetErrors
      Return
    ${EndIf}
    ${If} $0 != "\\"
    ${AndIf} $1 != ":\"
      SetErrors
      Return
    ${EndIf}
    ; The NSIS GetFullPathName instruction can return empty for a new folder.
    System::Call 'kernel32::GetFullPathNameW(w "$masDataDirectory", i ${NSIS_MAX_STRLEN}, w .r0, p 0)i.r1'
    ${If} $1 == 0
    ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
      SetErrors
      Return
    ${EndIf}
    StrCpy $masDataDirectory $0
    System::Call 'shlwapi::PathIsPrefixW(w "$INSTDIR", w "$masDataDirectory")i.r0'
    ${If} $0 != 0
      SetErrors
      Return
    ${EndIf}
    IfFileExists "$masDataDirectory\." masValid
    IfFileExists "$masDataDirectory" 0 masValid
    SetErrors
    Return
    masValid:
    ClearErrors
  FunctionEnd
!macroend

!macro customInit
  ReadEnvStr $masDefaultDirectory "USERPROFILE"
  StrCpy $masDefaultDirectory "$masDefaultDirectory\.cordis-mas"
  ; The previous uninstaller removes the program directory before customInstall.
  ; Read both scopes here because the interactive scope can still change.
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != ""
    ReadINIStr $masPreviousUserDirectory "$0\mas-data-directory.ini" "Runtime" "DataDir"
  ${EndIf}
  ReadRegStr $0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != ""
    ReadINIStr $masPreviousMachineDirectory "$0\mas-data-directory.ini" "Runtime" "DataDir"
  ${EndIf}
  ClearErrors
  ; Unattended upgrades never visit the directory page. Reject unsafe /D
  ; destinations before the stock installer removes the previous program.
  ${If} ${Silent}
  ${OrIf} ${isUpdated}
    Call masLoadDataSelection
    Call masValidateDataDirectory
    ${If} ${Errors}
      SetErrorLevel 2
      Abort "数据目录无效或位于程序目录中，请重新选择。"
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  Call masLoadDataSelection
  Call masValidateDataDirectory
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "数据目录无效或位于程序目录中，请重新选择。" /SD IDOK
    Abort
  ${EndIf}
  ; No marker means Runtime computes its normal default for each Windows user.
  ClearErrors
  ${If} $masDataDirectory == $masDefaultDirectory
    ${If} ${FileExists} "$INSTDIR\mas-data-directory.ini"
      Delete "$INSTDIR\mas-data-directory.ini"
    ${EndIf}
  ${Else}
    FileOpen $0 "$INSTDIR\mas-data-directory.ini" w
    ${IfNot} ${Errors}
      FileWriteUTF16LE /BOM $0 "[Runtime]$\r$\nDataDir=$masDataDirectory$\r$\n"
      FileClose $0
    ${EndIf}
  ${EndIf}
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "无法保存数据目录设置，请检查程序目录权限。" /SD IDOK
    Abort
  ${EndIf}
!macroend
