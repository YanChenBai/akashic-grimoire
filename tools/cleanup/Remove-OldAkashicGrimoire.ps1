#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
param(
    [string]$TmlDir = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'My Games\Terraria\tModLoader')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# 旧测试版编号为 1.0.0，不能按版本号大小判断。
function Test-OldGrimoireMod([string]$Path) {
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($Path))
    try {
        if ([Text.Encoding]::ASCII.GetString($reader.ReadBytes(4)) -ne 'TMOD') { return $false }
        $null = $reader.ReadString() # tModLoader 版本
        $null = $reader.ReadBytes(20 + 256) # 内容摘要和签名
        $length = $reader.ReadInt32()
        if ($length -ne ($reader.BaseStream.Length - $reader.BaseStream.Position)) { return $false }
        return ($reader.ReadString() -ceq 'AkashicGrimoire' -and $reader.ReadString() -ceq '1.0.0')
    }
    catch [IO.IOException] { return $false }
    catch [FormatException] { return $false }
    finally { $reader.Dispose() }
}

function Get-GrimoireFileHash([string]$Path) {
    # Windows PowerShell 5.1 的 Get-FileHash 会继承调用者的 WhatIf 设置。
    $stream = [IO.File]::OpenRead($Path)
    try {
        $sha = [Security.Cryptography.SHA256]::Create()
        try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
        finally { $sha.Dispose() }
    }
    finally { $stream.Dispose() }
}

function Assert-GameClosed {
    $running = Get-CimInstance Win32_Process -Filter "Name='Terraria.exe' OR Name='tModLoader.exe' OR Name='dotnet.exe' OR Name='tModLoaderServer.exe'" |
        Where-Object {
            $_.Name -ne 'dotnet.exe' -or ($_.CommandLine -match 'tModLoader\.dll' -and
                -not ($_.CommandLine -match '\s-server\b' -and $_.CommandLine -match '\s-savedirectory\s' -and
                    $_.CommandLine -notmatch [regex]::Escape($TmlDir)))
        }
    if ($running) { throw '请先正常退出 Terraria / tModLoader，再运行清理工具。' }
}

# DLL 和 UI 包没有可用于区分所有测试版的版本字段，只匹配已知旧文件。
$legacy = @{
    'akashic_grimoire_native.dll' = @(
        '61c29d8bff97d90c68ad5fe239fbc4493e5d0742959589e285e559c6852f5cb3'
        '7bbd94ec6b642d5cf565f8f5c886094ca1bc237b4af4d3a95ba3114e17085159'
        '8b2f174c3f62249c83b198419959f2cb0521f6938f30440cc42e15ab47db5501'
        '8d07070289303ebcd0a8c3dfb44d809f7aa33840cc0f274dde030045c87775d8'
        'ab7e3090417a8478c319f29773df2224f3fb3e1db55776f4d5a59a7adb30b8ec'
    )
    'ui.pkb' = @(
        '1d9be706436ae39b8c7d3e21c2b9f28a27b568c266f991c22ab9d8c268cde550'
        '2b9cad9601cebba77d4c39c3c5abda1b4f53e1f29113d48fe2ed6261a82e300f'
        '2eb7eb6a97acdfa19c10d74a45aa34e05e61352ed1a77eb8881406692290267a'
        '661636edb74de9ebe383a7a2eee8dea60f0653bd6a3551f85e694b5c882456e3'
        '6c133cd7ea8dff042107230947e98dfe7c17feb14f30fd5d783e44a968f4b298'
        '7513e5adb223368d6000f334b16b210e10013683bd9edefdddaf331e91be1568'
        '901ae6aa8e8679c275a469501c13b6b088b8cc0eafde13cf3dbfbc3ce1840cf2'
        'ac72cc8b9970bf0bbc8d4a2a945078a5a18b6d1afacaefa8fbd5fceed956eb4c'
        'daafab78f99aa1db309a04bfbf21e80f6b4828585246b80c5dedec11fe4f4b8a'
    )
}

$root = Get-Item -LiteralPath $TmlDir
if (-not $root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw '请指定真实的 tModLoader 目录。'
}
$TmlDir = $root.FullName
Write-Host "阿卡西魔典 | 清理旧测试版 1.0.0"
Write-Host "检查目录  $TmlDir"
Write-Host '保留存档、角色、模组设置、追踪清单和全部图标缓存。'

$files = @('Mods\AkashicGrimoire.tmod', 'AkashicGrimoireHost\pocket\akashic_grimoire_native.dll', 'AkashicGrimoireHost\pocket\ui.pkb')
$plan = foreach ($relative in $files) {
    $path = $TmlDir
    foreach ($part in $relative.Split('\')) {
        $path = Join-Path $path $part
        if (-not (Test-Path -LiteralPath $path)) { break }
        if ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "遇到链接，已停止清理  $path"
        }
    }
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
    $hash = Get-GrimoireFileHash $path
    $name = [IO.Path]::GetFileName($path)
    $old = if ($name -eq 'AkashicGrimoire.tmod') { Test-OldGrimoireMod $path } else { $legacy[$name] -contains $hash }
    if ($old) {
        Write-Host "[移出] $relative" -ForegroundColor Yellow
        [pscustomobject]@{ Path = $path; Relative = $relative; Hash = $hash }
    } else {
        Write-Host "[保留] $relative"
    }
}
if (-not $plan) { Write-Host '没有识别到需要移除的旧版文件。'; return }

$backupRoot = Join-Path $root.Parent.FullName 'AkashicBackups'
if ((Test-Path -LiteralPath $backupRoot) -and ((Get-Item -LiteralPath $backupRoot).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw '备份目录是链接，已停止清理。'
}
$backup = Join-Path $backupRoot ("cleanup-" + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
Write-Host "备份位置  $backup"
if (-not $WhatIfPreference) { Assert-GameClosed }
if (-not $PSCmdlet.ShouldProcess($TmlDir, '将清单中标为“移出”的旧版文件移至备份目录')) { return }
Assert-GameClosed
$moved = @()
try {
    foreach ($item in $plan) {
        if ((Get-GrimoireFileHash $item.Path) -ne $item.Hash) {
            throw "文件已变更，已停止清理  $($item.Path)"
        }
        $dest = Join-Path $backup $item.Relative
        $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
        [IO.File]::Move($item.Path, $dest)
        $moved += $item
    }
} catch {
    foreach ($item in $moved) {
        [IO.File]::Move((Join-Path $backup $item.Relative), $item.Path)
    }
    throw
}
Write-Host "已移出 $($moved.Count) 个旧版文件。请安装与服务器版本一致的完整客户端包。" -ForegroundColor Green
