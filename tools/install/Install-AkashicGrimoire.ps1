#requires -Version 5.1
# 移走旧版阿卡西魔典并装上新版。只动三个程序文件，中途失败会还原。
[CmdletBinding()]
param(
    [string]$TmlDir = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'My Games\Terraria\tModLoader'),
    # 新版文件所在的 tModLoader 目录。默认先找脚本旁边（安装包），再找仓库的 dist。
    [string]$Source,
    # 只列出要做的事
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$KeepBackups = 3
$files = [ordered]@{
    'AkashicGrimoire.tmod'         = 'Mods\AkashicGrimoire.tmod'
    'akashic_grimoire_native.dll'  = 'AkashicGrimoireHost\pocket\akashic_grimoire_native.dll'
    'ui.pkb'                       = 'AkashicGrimoireHost\pocket\ui.pkb'
}

function Get-Sha([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }

function Find-Source {
    $places = if ($Source) { @($Source) } else { @((Join-Path $PSScriptRoot 'tModLoader'), (Join-Path $PSScriptRoot '..\..\dist\tModLoader')) }
    foreach ($place in $places) {
        $missing = @($files.Keys | Where-Object { -not (Test-Path -LiteralPath (Join-Path $place $files[$_]) -PathType Leaf) })
        if (-not $missing) { return (Resolve-Path -LiteralPath $place).ProviderPath }
        # 有一部分说明就是这里，但包不完整
        if ($missing.Count -lt $files.Count) { throw "安装包不完整，$place 缺少 $($missing -join '、')" }
    }
    throw "没有找到新版文件。请先完整解压安装包，再运行里面的 Install.bat。"
}

function Test-Header([string]$Path, [string]$Magic) {
    $stream = [IO.File]::OpenRead($Path)
    try {
        $bytes = New-Object byte[] $Magic.Length
        return ($stream.Read($bytes, 0, $bytes.Length) -eq $bytes.Length -and [Text.Encoding]::ASCII.GetString($bytes) -ceq $Magic)
    }
    finally { $stream.Dispose() }
}

function Assert-GameClosed {
    $running = Get-CimInstance Win32_Process -Filter "Name='Terraria.exe' OR Name='tModLoader.exe' OR Name='tModLoaderServer.exe' OR Name='dotnet.exe'" |
        Where-Object { $_.Name -ne 'dotnet.exe' -or $_.CommandLine -match 'tModLoader\.dll' }
    if ($running) { throw '游戏还在运行。请先正常退出 Terraria / tModLoader，再重新安装。' }
}

# 返回提示文字。列表读不懂时不去改它。
function Enable-Mod {
    $path = Join-Path $TmlDir 'Mods\enabled.json'
    $names = @()
    if (Test-Path -LiteralPath $path) {
        try { $names = @([IO.File]::ReadAllText($path) | ConvertFrom-Json | ForEach-Object { $_ }) }
        catch { return '没能读懂 enabled.json，请在游戏的模组管理里手动启用「阿卡西魔典」。' }
    }
    if ($names -ccontains 'AkashicGrimoire') { return '模组已经是启用状态。' }
    $lines = @($names + 'AkashicGrimoire' | ForEach-Object { '  ' + (ConvertTo-Json ([string]$_)) })
    [IO.File]::WriteAllText($path, "[`r`n" + ($lines -join ",`r`n") + "`r`n]", (New-Object Text.UTF8Encoding $false))
    return '已自动启用模组。'
}

function Install-Grimoire {
    Write-Host '阿卡西魔典 | 安装' -ForegroundColor Cyan
    $from = Find-Source
    if (-not (Test-Header (Join-Path $from $files['AkashicGrimoire.tmod']) 'TMOD')) { throw 'AkashicGrimoire.tmod 已损坏，请重新下载。' }
    if (-not (Test-Header (Join-Path $from $files['akashic_grimoire_native.dll']) 'MZ')) { throw 'akashic_grimoire_native.dll 已损坏，请重新下载。' }
    if ((Get-Item -LiteralPath (Join-Path $from $files['ui.pkb'])).Length -eq 0) { throw 'ui.pkb 已损坏，请重新下载。' }
    if (-not (Test-Path -LiteralPath $TmlDir -PathType Container)) { throw "没有找到 $TmlDir`n请先启动一次 tModLoader，再运行安装。" }
    $script:TmlDir = (Resolve-Path -LiteralPath $TmlDir).ProviderPath
    Write-Host "新版文件  $from"
    Write-Host "安装到    $TmlDir"

    $backupRoot = Join-Path (Split-Path -Parent $TmlDir) 'AkashicBackups'
    $backup = Join-Path $backupRoot ('install-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    foreach ($name in $files.Keys) {
        $state = if (Test-Path -LiteralPath (Join-Path $TmlDir $files[$name])) { '替换' } else { '新增' }
        Write-Host "[$state] $($files[$name])"
    }
    if ($DryRun) { Write-Host '仅预览，没有改动任何文件。'; return }
    Assert-GameClosed

    $moved = @(); $added = @()
    try {
        # 先把新文件都拷到位并核对，再动旧文件
        foreach ($name in $files.Keys) {
            $target = Join-Path $TmlDir $files[$name]
            $null = [IO.Directory]::CreateDirectory((Split-Path -Parent $target))
            $added += "$target.new"
            Copy-Item -LiteralPath (Join-Path $from $files[$name]) -Destination "$target.new" -Force
            if ((Get-Sha "$target.new") -ne (Get-Sha (Join-Path $from $files[$name]))) { throw "拷贝 $name 时出错。" }
            # 下载来的文件带有“来自网络”标记，去掉后系统才不会拦截 DLL
            Unblock-File -LiteralPath "$target.new"
        }
        foreach ($name in $files.Keys) {
            $target = Join-Path $TmlDir $files[$name]
            if (Test-Path -LiteralPath $target) {
                $null = [IO.Directory]::CreateDirectory($backup)
                [IO.File]::Move($target, (Join-Path $backup $name))
                $moved += $name
            }
            [IO.File]::Move("$target.new", $target)
            $added += $target
        }
    }
    catch {
        $reason = $_.Exception.Message
        foreach ($path in $added) { if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force } }
        foreach ($name in $moved) { [IO.File]::Move((Join-Path $backup $name), (Join-Path $TmlDir $files[$name])) }
        if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup }
        throw "安装失败，已还原到原来的版本。$reason"
    }

    Write-Host (Enable-Mod)
    if ($moved) { Write-Host "旧版备份  $backup" }
    # 只清理本脚本自己留下的备份
    if (Test-Path -LiteralPath $backupRoot) {
        Get-ChildItem -LiteralPath $backupRoot -Directory |
            Where-Object { $_.Name -match '^install-\d{8}-\d{6}-\d{3}$' } |
            Sort-Object Name -Descending | Select-Object -Skip $KeepBackups |
            ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
    }
    Write-Host '安装完成。追踪清单、浮窗位置、图鉴和地图数据都已保留。' -ForegroundColor Green
}

try { Install-Grimoire }
catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
