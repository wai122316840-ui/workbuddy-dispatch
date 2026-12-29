#Requires -Version 7.4
[CmdletBinding()]
param(
    [string]$SkillsDirectory,
    [string]$Model,
    [string]$Mode,
    [string]$After,
    [string]$Allow,
    [string]$Workspace,
    [string]$Exe,
    [string]$Effort,
    [string]$ContextWindow
)
$ErrorActionPreference='Stop'
if (-not $SkillsDirectory) {
    $base = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
    $SkillsDirectory = Join-Path $base 'skills'
}
$dest = Join-Path $SkillsDirectory 'workbuddy-dispatch'
if (Test-Path -LiteralPath $dest) { throw "Existing skill, will not overwrite: $dest" }
$files = 'SKILL.md','setup.mjs','policy.mjs','session.mjs','live.mjs','start.ps1'
foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $file) -PathType Leaf)) {
        throw "Missing $file"
    }
}
if ([Console]::IsInputRedirected) { [Console]::InputEncoding=[Text.Encoding]::UTF8 }
if (-not $Model) { $Model=Read-Host '默认使用哪个 WorkBuddy 模型？请输入模型 ID' }
if (-not $Mode) { $Mode=Read-Host '验收失败后保持原模型 keep、先询问你 ask、授权 Agent 判断 agent？' }
if ($Mode -in 'agent','ask' -and -not $After) { $After=Read-Host '连续失败几次后触发？' }
if ($Mode -eq 'agent' -and -not $Allow) { $Allow=Read-Host '允许切换到哪些模型？ID 用英文逗号分隔' }
if (-not $Workspace) { $Workspace=Read-Host '共享工作目录绝对路径' }
if (-not $Exe) { $Exe=Read-Host 'WorkBuddy.exe 绝对路径' }
if (-not $Model -or -not $Mode -or -not $Workspace -or -not $Exe) { throw 'Incomplete choices' }
$flags=@('--model',$Model,'--mode',$Mode,'--workspace',$Workspace,'--exe',$Exe)
if ($After) { $flags+=@('--after',$After) }
if ($Allow) { $flags+=@('--allow',$Allow) }
if ($Effort) { $flags+=@('--effort',$Effort) }
if ($ContextWindow) { $flags+=@('--window',$ContextWindow) }
node (Join-Path $PSScriptRoot 'setup.mjs') @flags
if ($LASTEXITCODE -ne 0) { throw 'Setup failed. No skill copied.' }
New-Item -ItemType Directory -Path $dest | Out-Null
foreach ($file in $files) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $dest }
Write-Output "Installed: $dest"
