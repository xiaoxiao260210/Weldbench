param(
    [string]$DataRoot = 'D:\WeldData',
    [string]$Reference = 'MMA_BVE_130_R1_Q',
    [int]$Port = 8766
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$ProjectPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $ProjectPython)) { throw '请先按 README 创建 .venv 并安装 requirements.txt。' }
if (!(Test-Path -LiteralPath 'node_modules\three\build\three.module.js')) { throw '请先运行 npm ci 安装 Three.js。' }
Write-Host "WeldBench: http://127.0.0.1:$Port"
& $ProjectPython -m weldbench.server --data-root $DataRoot --reference $Reference --port $Port
