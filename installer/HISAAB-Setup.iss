#define AppName "HISAAB"
#define AppVersion "0.1.0"

[Setup]
AppId={{B7A89F4C-61B4-4A1E-9C15-7E7D5B5C2A10}
AppName={#AppName} Online Setup
AppVersion={#AppVersion}
DefaultDirName={autopf}\HISAAB-Bootstrap
CreateAppDir=no
Uninstallable=no
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
OutputDir=..\dist
OutputBaseFilename=HISAAB-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\src-tauri\icons\icon.ico
CloseApplications=no

[Code]
const
  ReleaseBase = 'https://github.com/elite-coder01/Hisaab/releases/latest/download/';
  ChecksumFile = 'HISAAB-SHA256SUMS.txt';
  PayloadFile = 'HISAAB-Desktop-Payload.exe';

function OnDownloadProgress(const Url, FileName: String;
  const Progress, ProgressMax: Int64): Boolean;
begin
  Result := True;
end;

function ReadPayloadHash: String;
var
  ChecksumText: AnsiString;
  HashText: String;
  I: Integer;
begin
  if not LoadStringFromFile(ExpandConstant('{tmp}\' + ChecksumFile), ChecksumText) then
    RaiseException('Could not read the installer checksum from GitHub.');

  HashText := Trim(ChecksumText);
  if Length(HashText) < 64 then
    RaiseException('The checksum file from GitHub is invalid.');

  Result := Copy(HashText, 1, 64);
  for I := 1 to 64 do
    if Pos(Copy(Result, I, 1), '0123456789abcdefABCDEF') = 0 then
      RaiseException('The installer checksum contains invalid characters.');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  PayloadPath: String;
  PayloadHash: String;
  ResultCode: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    try
      MsgBox('HISAAB ka latest Windows package GitHub se download hoga. Internet connection zaroori hai.',
        mbInformation, MB_OK);

      DownloadTemporaryFile(ReleaseBase + ChecksumFile, ChecksumFile, '', @OnDownloadProgress);
      PayloadHash := ReadPayloadHash;

      DownloadTemporaryFile(ReleaseBase + PayloadFile, PayloadFile, PayloadHash, @OnDownloadProgress);
      PayloadPath := ExpandConstant('{tmp}\' + PayloadFile);

      if not Exec(PayloadPath, '', '', SW_SHOWNORMAL, ewWaitUntilTerminated, ResultCode) then
        RaiseException('HISAAB installer could not be started.');

      if ResultCode <> 0 then
        RaiseException('HISAAB installation did not finish successfully. Exit code: ' + IntToStr(ResultCode));
    except
      MsgBox('HISAAB download/install failed: ' + GetExceptionMessage + #13#10#13#10 +
        'Please check your internet connection and try again.', mbError, MB_OK);
      RaiseException('HISAAB bootstrap installation failed.');
    end;
  end;
end;
