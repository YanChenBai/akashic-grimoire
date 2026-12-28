<div align="center">
  <img src="mod/AkashicGrimoire/icon.png" width="88" alt="阿卡西魔典">
  <h1>阿卡西魔典 · AkashicGrimoire</h1>
  <p>在 Terraria 里查配方、找矿脉、追踪下一件装备。</p>
  <p><strong>v0.0.1</strong> · tModLoader 1.4.4 · Windows x64 客户端 · Windows / Linux 独立服务器</p>
</div>

## 从一件物品开始

把鼠标悬停在物品上，按 **K** 打开详情。沿合成树展开缺少的材料，把想做的装备加入清单，再为需要采集的材料打开地脉占卜。合上书后，浮窗会继续显示目标进度、当前坐标和目的地方向。

| 功能 | 用法 |
| --- | --- |
| 物品图鉴 | 按名称、拼音或描述搜索，按模组来源、分类和职业筛选。来源支持多选。 |
| 合成树 | 向下查看原料、合成站和材料缺口，向上查看可以做成哪些物品。 |
| 地脉占卜 | 地图直接标出每一块矿。滚轮以鼠标为中心缩放，最大 32×，放大后能看清单个方块。左键拖动，「定位我」回到玩家，「复位」看全图。悬停矿块会显示这一片的矿量和方位，下方列出推荐矿区，点一下地图就移过去。点击「加入追踪」把当前矿物加入清单，浮窗指向最近的一块。想挖指定的那块，就在地图上点它，再点「追踪这一处」：浮窗会一直指向它，挖掉后接着指向同一片里剩下的，挖完再回到最近的一块。 |
| 流程 | 分为 Boss 流程、矿物流程、角色成长、新手路线和入侵事件，结合原版、灾厄和瑟银。根据当前世界的进度标出「现在可做」的步骤，矿物流程按镐力分层，并列出每一层可做的镐。 |
| 追踪清单 | 在列表中编辑数量、切换追踪或移除目标。目标或材料有对应矿区时，点击「占卜」打开地图。 |
| 职业、模组与城镇 | 查阅职业阶段建议、模组手册和城镇 NPC 入住条件。 |

**常用操作**　按 **F6** 或输入 `/akashic` 开关魔典。按 **Esc** 先收起筛选浮层，再关闭魔典。拖动浮窗标题栏可移动，单击可折叠。快捷键可在 tModLoader 的按键设置里修改。

## 随身采集地图

在追踪清单中点击「追踪」，合上书后即可查看采集进度。多矿物目标可在「下一步」里点「导航到这」选先挖哪种。浮窗左右按钮只在还有至少两种矿物未收齐时出现。收齐当前矿物后会自动转向下一种，收齐全部矿物后会显示其余缺料或合成入口。

- 小地图以玩家为中心，一个像素对应一格，直接标出矿块，范围固定。金色虚线指向最近的矿，超出边界时显示箭头。悬停地图可查看目标坐标。
- 浮窗随游戏的界面缩放变化，并记住停靠在屏幕哪一侧，换分辨率后仍在原来的位置。
- 点击「收起」单独隐藏地图，点击标题折叠浮窗，拖动标题移动浮窗。
- 矿锭按已注册的原矿冶炼配方折算。先扣除库存中的锭，再按缺口取整计算炉次，合并相同原矿需求。存在多条可用配方时取首条匹配配方。判定依据为当前可用库存，关闭箱子或消耗材料后会重新计算。

## 安装

从旧版本升级时，退出游戏后可双击 [Remove-OldAkashicGrimoire.cmd](tools/cleanup/Remove-OldAkashicGrimoire.cmd)。请将同目录的 .ps1 脚本一起保留。确认清单后，工具会将识别出的旧文件移到 tModLoader 同级的 AkashicBackups 目录，保留存档、设置和图标缓存。遇到入口点错误时，请同时更新客户端的 .tmod、DLL 和 ui.pkb。

源码仓库不包含编译产物、第三方模组或世界存档。已有客户端安装包时，可在退出游戏后运行包内的 `一键安装.bat`，也可以按下方目录手动安装。从源码构建请跳到[开发与构建](#开发与构建)。

### Windows 客户端

将下列文件放到“文档”下的 `My Games/Terraria/tModLoader/`，在模组管理中启用 **阿卡西魔典** 并重新加载。更新时一起替换这三个文件。

```text
tModLoader/
├── Mods/
│   └── AkashicGrimoire.tmod
└── AkashicGrimoireHost/
    └── pocket/
        ├── akashic_grimoire_native.dll
        └── ui.pkb
```

词典、追踪清单、浮窗位置和地图快照保存在 `AkashicGrimoireHost/resources/data/`。更新时保留这个目录。从旧版本更新后，词典会自动重新导出一次，旧的地图快照需要重新占卜。更换模组组合后，如果词条或物品图标对应不上，可在游戏聊天框输入 `/akashicexport` 重新导出词典并重启游戏。

### 联机与独立服务器

模组使用 `side = Both`。服务器和所有玩家都需要启用同一版本的 `AkashicGrimoire.tmod`。独立服务器只需把该文件放进服务器使用的 `Mods/` 目录，并将 `AkashicGrimoire` 加入已有的 `Mods/enabled.json` 列表。无需安装原生渲染库或 UI 包。

- 服务器加载世界后扫描并缓存矿脉和点位，玩家进服时分片接收压缩快照。
- 采矿和放置方块后按批次同步变化。进入困难模式、砸祭坛或击败相关 Boss 后，自动安排重新扫描。
- 客户端叠加自己的探索记录。**未探索的地形保持黑色，但资源点位仍然可见。** 开服前请确认这符合团队的探索规则。

## 开发与构建

| 目录 | 职责 | 产物 |
| --- | --- | --- |
| [mod/AkashicGrimoire](mod/AkashicGrimoire) | C# 游戏接入、世界扫描、联机同步和浮窗 | `AkashicGrimoire.tmod` |
| [ui](ui) | SolidJS 和 PocketJS 书页界面 | `ui/dist/ui.pkb` |
| [native](native) | Rust 渲染、索引、地图与纹理缓存 | `native/target/release/akashic_grimoire_native.dll` |

在 Windows 上准备 tModLoader、.NET SDK、Bun、支持 Rust 2024 edition 的工具链和 PowerShell 7。在仓库根目录运行以下命令。

```powershell
Push-Location ui
bun install --frozen-lockfile && bun test && bun run build
Pop-Location

Push-Location native
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test && cargo build --release
Pop-Location
```

将 `mod/AkashicGrimoire` 复制到 tModLoader 的 `ModSources/`，在「模组开发」菜单编译。也可用以下命令在临时目录构建，按需修改 Steam 安装路径。

```powershell
$game = "C:\Program Files (x86)\Steam\steamapps\common\tModLoader"
$stage = Join-Path $env:TEMP ("AkashicGrimoire-" + [guid]::NewGuid())
$src = Join-Path $stage "ModSources\AkashicGrimoire"
New-Item -ItemType Directory -Path $src -Force | Out-Null
Copy-Item "mod\AkashicGrimoire\*" $src -Recurse
Push-Location $game
dotnet tModLoader.dll -build "$src" -savedirectory "$stage"
Pop-Location
Get-Item "$stage\tModLoader\Mods\AkashicGrimoire.tmod"
```

悬浮窗排版、各分辨率和界面缩放下的点击位置、矿块数据编码由 `dotnet run --project mod/tests` 检查，不需要启动游戏。

### 无头验证

先进入一个世界，等地脉扫描完成，生成词典和地图快照。安装 [uv](https://docs.astral.sh/uv/) 后，在仓库根目录运行以下命令。默认读取本机的 `AkashicGrimoireHost/resources`，也可将环境变量 `AKASHIC_RESOURCES` 指向包含 `data/` 的测试目录。

```powershell
uv run --with pillow python -B native/tests/verify_map.py
uv run --with pillow python -B native/tests/verify_sprites.py
uv run --with pillow python -B native/tests/verify_events.py
```

地图测试以 2160×1520 渲染，检查筛选浮层、鼠标锚点、拖拽、复位，以及标注的方块是否与扫描结果一致。纹理测试模拟游戏回传，检查离屏请求、缓存复用和淘汰。事件测试模拟游戏发来的库存、按 K 直查、走动、挖矿和换世界。真实帧耗时与多人同步仍需在游戏内验证。

### 图标缓存

书页背景内嵌在原生库中。魔典按可见区域请求物品和 Boss 纹理，每帧最多回读 4 张，累计耗时达到 1 毫秒后停止发起新请求。LRU 缓存最多保留 384 张图标，解码后的 RGBA 像素上限为 24 MiB，不含游戏自身纹理、书页和临时缓冲区。
