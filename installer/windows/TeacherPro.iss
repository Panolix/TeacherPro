#ifndef AppVersion
  #define AppVersion "1.3.0"
#endif
#ifndef StageDir
  #define StageDir "..\..\dist\TeacherPro-" + AppVersion + "-windows-x64"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\release-assets"
#endif
#ifndef WebView2Installer
  #error Supply /DWebView2Installer with Microsoft's signed offline WebView2 x64 installer
#endif

#define AppName "TeacherPro"
#define AppPublisher "Panagiotis Smponias"
#define AppRepo "https://github.com/Panolix/TeacherPro"
#define AppCopyright "Copyright © 2025-2026 Panagiotis Smponias. Licensed under CC BY-NC-SA 4.0."
#define AppExeName "TeacherPro.exe"

[Setup]
AppId={{390994CC-FF23-5EA6-99BF-C91B8E4F1635}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppRepo}
AppSupportURL={#AppRepo}/issues
AppUpdatesURL={#AppRepo}/releases
AppCopyright={#AppCopyright}
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
LicenseFile={#StageDir}\LICENSE
OutputDir={#OutputDir}
OutputBaseFilename={#AppName}-{#AppVersion}-windows-x64-setup
SetupIconFile=..\..\src-tauri\icons\icon.ico
UninstallDisplayIcon={app}\{#AppExeName}
Compression=lzma2/ultra64
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
VersionInfoVersion={#AppVersion}.0
VersionInfoCompany={#AppPublisher}
VersionInfoDescription={#AppName} Setup
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}
VersionInfoCopyright={#AppCopyright}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#WebView2Installer}"; DestDir: "{tmp}"; DestName: "MicrosoftEdgeWebView2RuntimeInstallerX64.exe"; Flags: dontcopy

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExeName}"
Name: "{group}\{cm:UninstallProgram,{#AppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExeName}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

[Code]
const
  CurrentAppIdKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{390994CC-FF23-5EA6-99BF-C91B8E4F1635}_is1';
  UninstallRoot = 'Software\Microsoft\Windows\CurrentVersion\Uninstall';

procedure StopAppProcesses;
var
  ResultCode: Integer;
  Script: string;
begin
  Exec('taskkill.exe', '/IM {#AppExeName} /T /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Script :=
    '$app = ''' + ExpandConstant('{app}') + '''; ' +
    '$cuda = Join-Path $env:APPDATA ''com.pano.teacherpro\engines\cuda-win-x64''; ' +
    'Get-CimInstance Win32_Process | Where-Object { ' +
    '($_.Name -eq ''llama-server.exe'') -and $_.ExecutablePath -and ' +
    '($_.ExecutablePath -like ($app + ''\*'') -or $_.ExecutablePath -like ($cuda + ''\*'')) ' +
    '} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }';
  Exec('powershell.exe', '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' + Script + '"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(300);
end;

function ExtractExePath(const Command: string): string;
var
  Trimmed: string;
  QuotePos: Integer;
begin
  Trimmed := Trim(Command);
  if (Length(Trimmed) > 0) and (Trimmed[1] = '"') then
  begin
    QuotePos := Pos('"', Copy(Trimmed, 2, Length(Trimmed)));
    if QuotePos > 0 then
      Result := Copy(Trimmed, 2, QuotePos - 1)
    else
      Result := '';
  end
  else
  begin
    QuotePos := Pos(' ', Trimmed);
    if QuotePos > 0 then
      Result := Copy(Trimmed, 1, QuotePos - 1)
    else
      Result := Trimmed;
  end;
end;

function ExtractMsiGuid(const Command: string): string;
var
  StartPos, EndPos: Integer;
begin
  Result := '';
  StartPos := Pos('{', Command);
  EndPos := Pos('}', Command);
  if (StartPos > 0) and (EndPos > StartPos) then
    Result := Copy(Command, StartPos, EndPos - StartPos + 1);
end;

function IsLegacyPublisher(const Publisher: string): Boolean;
var
  Lower: string;
begin
  Lower := Lowercase(Trim(Publisher));
  Result :=
    (Lower = 'panagiotis smponias') or
    (Lower = 'panolix') or
    (Lower = 'pano') or
    (Lower = 'teacherpro');
end;

function RemoveLegacyWixInHive(const RootKey: Integer; const RequireElevation: Boolean): string;
var
  Subkeys: TArrayOfString;
  I, ExitCode: Integer;
  KeyPath, DisplayName, Publisher, UninstallCmd, Guid: string;
  Ok: Boolean;
begin
  Result := '';
  if not RegGetSubkeyNames(RootKey, UninstallRoot, Subkeys) then
    Exit;
  for I := 0 to GetArrayLength(Subkeys) - 1 do
  begin
    KeyPath := UninstallRoot + '\' + Subkeys[I];
    DisplayName := '';
    Publisher := '';
    UninstallCmd := '';
    if RegQueryStringValue(RootKey, KeyPath, 'DisplayName', DisplayName) and
       (Lowercase(Trim(DisplayName)) = Lowercase('{#AppName}')) and
       RegQueryStringValue(RootKey, KeyPath, 'Publisher', Publisher) and
       IsLegacyPublisher(Publisher) and
       RegQueryStringValue(RootKey, KeyPath, 'UninstallString', UninstallCmd) and
       (Pos('msiexec', Lowercase(UninstallCmd)) > 0) then
    begin
      Guid := ExtractMsiGuid(UninstallCmd);
      if Guid = '' then
      begin
        Result := 'An old MSI installation of {#AppName} was detected, but its product code could not be read. Uninstall it from Settings > Apps, then run this installer again.';
        Exit;
      end;
      if RequireElevation then
        Ok := ShellExec('runas', 'msiexec.exe', '/x ' + Guid + ' /qn /norestart', '', SW_HIDE, ewWaitUntilTerminated, ExitCode)
      else
        Ok := Exec('msiexec.exe', '/x ' + Guid + ' /qn /norestart', '', SW_HIDE, ewWaitUntilTerminated, ExitCode);
      if (not Ok) or ((ExitCode <> 0) and (ExitCode <> 1605) and (ExitCode <> 3010)) then
      begin
        Result := 'Could not uninstall the previous MSI installation of {#AppName}. Uninstall it from Settings > Apps, then run this installer again.';
        Exit;
      end;
    end;
  end;
end;

function RemoveLegacyNsisInstall(const ProductName, ManuKey: string): string;
var
  SubKey, UninstallCmd, Uninstaller, OldDir: string;
  ExitCode: Integer;
begin
  Result := '';
  SubKey := UninstallRoot + '\' + ProductName;
  if not RegQueryStringValue(HKCU, SubKey, 'UninstallString', UninstallCmd) then
    Exit;
  Uninstaller := ExtractExePath(UninstallCmd);
  OldDir := '';
  if not RegQueryStringValue(HKCU, ManuKey, '', OldDir) then
    OldDir := ExtractFileDir(Uninstaller);
  OldDir := RemoveBackslashUnlessRoot(Trim(OldDir));
  if (Uninstaller <> '') and FileExists(Uninstaller) and (OldDir <> '') then
  begin
    if not Exec(Uninstaller, '/S _?=' + OldDir, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) then
    begin
      Result := 'Could not start the previous NSIS uninstaller for ' + ProductName + '. Uninstall it from Settings > Apps, then run this installer again.';
      Exit;
    end;
    if ExitCode <> 0 then
    begin
      Result := 'The previous NSIS uninstaller for ' + ProductName + ' failed (exit code ' + IntToStr(ExitCode) + '). Uninstall it from Settings > Apps, then run this installer again.';
      Exit;
    end;
    DeleteFile(Uninstaller);
    RemoveDir(OldDir);
  end;
  DeleteFile(ExpandConstant('{userprograms}\' + ProductName + '.lnk'));
  RegDeleteKeyIncludingSubkeys(HKCU, SubKey);
  RegDeleteKeyIncludingSubkeys(HKCU, ManuKey);
end;

function RemoveLegacyMachineInnoInstall: string;
var
  UninstallCmd, Uninstaller: string;
  ExitCode, Tries: Integer;
begin
  Result := '';
  if (not RegKeyExists(HKLM64, CurrentAppIdKey)) and (not RegKeyExists(HKLM32, CurrentAppIdKey)) then
    Exit;
  UninstallCmd := '';
  if not RegQueryStringValue(HKLM64, CurrentAppIdKey, 'UninstallString', UninstallCmd) then
    RegQueryStringValue(HKLM32, CurrentAppIdKey, 'UninstallString', UninstallCmd);
  Uninstaller := ExtractExePath(UninstallCmd);
  if (Uninstaller = '') or (not FileExists(Uninstaller)) then
  begin
    Result := 'An old all-users installation of {#AppName} was detected. Uninstall it from Settings > Apps, then run this installer again.';
    Exit;
  end;
  if not ShellExec('runas', Uninstaller, '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then
  begin
    Result := 'The old all-users {#AppName} installation could not be removed. Uninstall it from Settings > Apps, then run this installer again.';
    Exit;
  end;
  for Tries := 1 to 30 do
  begin
    if (not RegKeyExists(HKLM64, CurrentAppIdKey)) and (not RegKeyExists(HKLM32, CurrentAppIdKey)) then
      Exit;
    Sleep(500);
  end;
  Result := 'The old all-users {#AppName} installation is still registered. Uninstall it from Settings > Apps, then run this installer again.';
end;

procedure MigrateLegacyAppData;
var
  OldRoaming, NewRoaming, OldLocal, OldSettings, NewSettings: string;
begin
  OldRoaming := ExpandConstant('{userappdata}\com.pano.temp-app');
  NewRoaming := ExpandConstant('{userappdata}\com.pano.teacherpro');
  OldLocal := ExpandConstant('{localappdata}\com.pano.temp-app');
  OldSettings := OldRoaming + '\teacherpro-settings.json';
  NewSettings := NewRoaming + '\teacherpro-settings.json';
  ForceDirectories(NewRoaming);
  if (not FileExists(NewSettings)) and FileExists(OldSettings) then
    FileCopy(OldSettings, NewSettings, False);
  if FileExists(NewSettings) or (not FileExists(OldSettings)) then
  begin
    if DirExists(OldRoaming) then DelTree(OldRoaming, True, True, True);
    if DirExists(OldLocal) then DelTree(OldLocal, True, True, True);
  end;
end;

function WebView2At(const RootKey: Integer): Boolean;
var
  Version: string;
begin
  Result := RegQueryStringValue(
    RootKey,
    'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'pv',
    Version
  ) and (Version <> '') and (Version <> '0.0.0.0');
end;

function WebView2Installed: Boolean;
begin
  Result := WebView2At(HKLM32) or WebView2At(HKCU32);
end;

function PrepareToInstall(var NeedsRestart: Boolean): string;
var
  ExitCode: Integer;
begin
  NeedsRestart := False;
  StopAppProcesses;

  Result := RemoveLegacyNsisInstall('TeacherPro', 'Software\Panagiotis Smponias\TeacherPro');
  if Result <> '' then Exit;
  RegDeleteKeyIncludingSubkeys(HKCU, 'Software\pano\TeacherPro');
  RegDeleteKeyIfEmpty(HKCU, 'Software\pano');
  RegDeleteKeyIfEmpty(HKCU, 'Software\Panagiotis Smponias');

  Result := RemoveLegacyWixInHive(HKLM64, True);
  if Result <> '' then Exit;
  Result := RemoveLegacyWixInHive(HKLM32, True);
  if Result <> '' then Exit;
  Result := RemoveLegacyWixInHive(HKCU, False);
  if Result <> '' then Exit;

  Result := RemoveLegacyMachineInnoInstall;
  if Result <> '' then Exit;

  MigrateLegacyAppData;

  if not WebView2Installed then
  begin
    ExtractTemporaryFile('MicrosoftEdgeWebView2RuntimeInstallerX64.exe');
    if not Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebView2RuntimeInstallerX64.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, ExitCode) then
    begin
      Result := 'Microsoft WebView2 Runtime setup could not start. Install the Evergreen WebView2 Runtime and run Setup again.';
      Exit;
    end;
    if not WebView2Installed then
    begin
      Result := 'Microsoft WebView2 Runtime was not installed successfully (exit code ' + IntToStr(ExitCode) + '). Install the Evergreen WebView2 Runtime and run Setup again.';
      Exit;
    end;
  end;
end;
