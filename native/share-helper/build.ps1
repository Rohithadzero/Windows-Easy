# Compiles share-helper.exe with the C# compiler bundled in Windows (.NET Framework 4.x).
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'csc.exe (.NET Framework 4) not found' }
& $csc /nologo /optimize+ /platform:anycpu /target:winexe `
  /out:"$here\share-helper.exe" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll `
  "$here\ShareHelper.cs"
if ($LASTEXITCODE -ne 0) { throw "csc failed ($LASTEXITCODE)" }
Write-Host "built $here\share-helper.exe"
