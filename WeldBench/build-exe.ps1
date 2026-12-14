$ErrorActionPreference = 'Stop'
$Compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $Compiler)) { throw '需要 Windows .NET Framework 4.x 编译器。' }
Push-Location -LiteralPath $PSScriptRoot
try {
    & $Compiler /nologo /target:winexe /optimize+ /utf8output /out:WeldBench.exe /reference:System.Windows.Forms.dll .\launcher\Program.cs
    if ($LASTEXITCODE -ne 0) { throw 'EXE 编译失败。' }
    Get-Item -LiteralPath (Join-Path $PSScriptRoot 'WeldBench.exe') | Select-Object FullName,Length,LastWriteTime
} finally { Pop-Location }
