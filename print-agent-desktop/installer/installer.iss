; RestroBomb Print Agent — Inno Setup Script
; Requires: Inno Setup 6+ (https://jrsoftware.org/isinfo.php)

#define MyAppName "RestroBomb Print Agent"
; Version comes from package.json, injected by installer/build.js as
; ISCC /DMyAppVersion=x.y.z. Hardcoding it here drifted once already — the
; installer announced 1.0.0 while the exe inside it was 1.0.1, so "which version
; is that shop on?" could not be answered from Add/Remove Programs. The fallback
; below only applies when ISCC is run by hand without the flag.
#ifndef MyAppVersion
  #define MyAppVersion "0.0.0-local"
#endif
#define MyAppPublisher "RestroBomb"
#define MyAppExeName "restrobomb-print-agent-desktop.exe"

[Setup]
AppId={{B8F3A2E1-9D4C-4F6A-8E7B-1C2D3E4F5A6B}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
OutputDir=..\dist
OutputBaseFilename=RestroBombPrintAgent-Setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}

[Files]
Source: "..\dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\assets\icon.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{commonstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch Print Agent"; Flags: nowait postinstall

[UninstallRun]
Filename: "taskkill"; Parameters: "/f /im {#MyAppExeName}"; Flags: runhidden

[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    if MsgBox('Remove configuration data?', mbConfirmation, MB_YESNO) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\RestroBomb Print Agent'), True, True, True);
    end;
  end;
end;
