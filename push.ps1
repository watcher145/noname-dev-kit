# 推送 noname-dev-kit 到 GitHub（PAT 不落盘，用环境变量传入）
# 用法： $env:GITHUB_PAT = "<token>"; .\push.ps1
$ErrorActionPreference = 'Stop'
$pat = $env:GITHUB_PAT
if (-not $pat) { Write-Error "请先设置环境变量 GITHUB_PAT"; exit 1 }
$basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$pat"))
git -c "http.https://github.com/.extraheader=Authorization: Basic $basic" push -u origin main
