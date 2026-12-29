#requires -Version 7
# 构建界面、原生库和模组，在 dist 里按游戏目录结构打成安装包。
[CmdletBinding()]
param(
    # tModLoader 的安装位置，默认从 Steam 的安装目录里找
    [string]$Game,
    # 界面和原生库沿用上次的构建结果
    [switch]$SkipBuild,
    # 沿用 dist 里上次的 .tmod。进服时要比对它的哈希，重新编译就会变；只改了界面和原生库时用这个，服务器不必更新
    [switch]$KeepMod
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-StrictMode -Version Latest

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'

if (-not $Game) {
    $steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam' -ErrorAction Ignore)?.SteamPath ?? 'C:\Program Files (x86)\Steam'
    $Game = Join-Path $steam 'steamapps/common/tModLoader'
}
if (-not (Test-Path (Join-Path $Game 'tModLoader.dll'))) { throw "没有在 $Game 找到 tModLoader，请用 -Game 指定安装位置。" }

function Invoke-In([string]$Dir, [scriptblock]$Run) {
    Push-Location $Dir
    try { & $Run } finally { Pop-Location }
}

if (-not $SkipBuild) {
    Invoke-In (Join-Path $root 'ui') { bun install --frozen-lockfile; bun run build }
    Invoke-In (Join-Path $root 'native') { cargo build --release }
}

$kept = Join-Path $dist 'tModLoader/Mods/AkashicGrimoire.tmod'
if ($KeepMod -and -not (Test-Path $kept)) { throw "没有在 $kept 找到上次的模组文件。" }

$stage = Join-Path ([IO.Path]::GetTempPath()) "AkashicGrimoire-$([guid]::NewGuid())"
try {
    if (-not $KeepMod) {
        $source = Join-Path $stage 'ModSources/AkashicGrimoire'
        $null = New-Item -ItemType Directory $source
        Copy-Item (Join-Path $root 'mod/AkashicGrimoire/*') $source -Recurse
        Invoke-In $Game { dotnet tModLoader.dll -build $source -savedirectory $stage }
    }

    # 包里的 tModLoader 与“文档/My Games/Terraria/tModLoader”一一对应
    $files = @{
        "$root/native/target/release/akashic_grimoire_native.dll"        = 'AkashicGrimoireHost/pocket'
        "$root/ui/dist/ui.pkb"                                           = 'AkashicGrimoireHost/pocket'
    }
    if (-not $KeepMod) { $files["$stage/tModLoader/Mods/AkashicGrimoire.tmod"] = 'Mods' }
    foreach ($file in $files.Keys) {
        $folder = Join-Path $dist 'tModLoader' $files[$file]
        $null = New-Item -ItemType Directory $folder -Force
        Copy-Item $file $folder -Force
    }
}
finally { if (Test-Path $stage) { Remove-Item $stage -Recurse -Force } }

$zip = Join-Path $dist 'AkashicGrimoire.zip'
Compress-Archive -Force -DestinationPath $zip -Path (Join-Path $root 'tools/install/*'), (Join-Path $dist 'tModLoader')
Write-Host "安装包  $zip" -ForegroundColor Green
