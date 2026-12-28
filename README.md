<p align="center">
  <img src="docs/brand/readme-banner.png" alt="阿卡西魔典：查配方，找矿脉，追踪下一件装备。" width="1600" />
</p>

<p align="center">
  Terraria 的随身百科模组：查物品从哪来、能做成什么，看世界里的矿在哪，<br />
  合上书后由悬浮窗带你去挖。
</p>

<p align="center">
  <a href="#安装">安装</a>
  ·
  <a href="#怎么用">怎么用</a>
  ·
  <a href="#开发">开发</a>
</p>

<p align="center">
  <img alt="tModLoader 1.4.4" src="https://img.shields.io/badge/tModLoader-1.4.4-4C8255?style=flat" />
  <img alt="Windows x64" src="https://img.shields.io/badge/client-Windows%20x64-0078D4?style=flat" />
  <img alt="C#" src="https://img.shields.io/badge/C%23-.NET%208-512BD4?style=flat&logo=dotnet&logoColor=white" />
  <img alt="Rust" src="https://img.shields.io/badge/Rust-2024-000000?style=flat&logo=rust&logoColor=white" />
  <img alt="SolidJS" src="https://img.shields.io/badge/SolidJS-1.9-2C4F7C?style=flat&logo=solid&logoColor=white" />
</p>

> [!NOTE]
>
> 占卜会标出整个世界的矿，包括还没探索的地方。地形仍保持黑色，但矿的位置看得见。联机开服前，先确认大家能接受。
>
> 界面目前只有中文。客户端只支持 Windows x64，独立服务器可以用 Windows 或 Linux。

## 它能做什么？

- **物品图鉴**：按名称、拼音、英文名或描述搜索。每件物品都列出获取来源、所需原料、完整合成树，以及它还能做成什么。
- **地脉占卜**：地图上直接标出每一块矿，最大放大 32 倍。可以跟着推荐矿区走，也可以点选某一块单独追踪。
- **追踪悬浮窗**：合上书后显示目标进度、方向和小地图。收齐一种矿，自动转向下一种。
- **流程**：Boss、矿物、角色成长、新手路线和入侵事件五条路线，按当前世界的进度标出现在能做的事。
- **职业与城镇**：各职业每个阶段的装备建议，城镇 NPC 的入住条件、喜好，以及晶塔的最佳室友搭配。
- **按 K 直查**：鼠标停在物品、敌怪或 NPC 上按 **K**，直接翻到对应的那一页。

## 模组支持

- [x] **原版**：图鉴、占卜、流程、职业、城镇 NPC
- [x] **灾厄（Calamity）**：同上，包括灾厄的矿、Boss、NPC 和晶塔
- [x] **瑟银（Thorium）**：同上，包括瑟银的矿、Boss、NPC 和专属职业
- [x] **魔法存储（Magic Storage）**：图鉴与手册
- [x] **其他模组**：物品和配方自动收进图鉴，没有专门的流程和手册

以上模组都不是必需的。没有启用的模组，它的流程和条目会自动隐藏。

## 安装

先启动过一次 tModLoader，然后**退出游戏**，双击安装包里的 `Install.bat`。

安装脚本会移走旧版、装上新版并启用模组，中途出错会还原到原来的版本。追踪清单、浮窗位置、图鉴和地图数据都会保留。旧版放在 tModLoader 同级的 `AkashicBackups/install-*`，只留最近 3 份。

> [!TIP]
>
> 只想看看会改动什么，在安装包目录运行 `.\Install.bat -DryRun`。tModLoader 的数据不在“文档”目录时，用 `-TmlDir "路径"` 指定。

<details>
<summary>手动安装</summary>

把三个文件放到“文档”下的 `My Games/Terraria/tModLoader/`，再到模组管理里启用 **阿卡西魔典**。更新时三个文件要一起换，只换一部分会报入口点错误。

```text
tModLoader/
├── Mods/
│   └── AkashicGrimoire.tmod
└── AkashicGrimoireHost/
    └── pocket/
        ├── akashic_grimoire_native.dll
        └── ui.pkb
```

</details>

### 联机与独立服务器

服务器和所有玩家都要启用同一版本的 `AkashicGrimoire.tmod`。独立服务器只需要这一个文件：放进服务器的 `Mods/`，再把 `AkashicGrimoire` 加进 `Mods/enabled.json`。

矿脉由服务器扫描后分批发给玩家，挖矿和放置方块会持续同步。进入困难模式、砸祭坛或击败会生成矿的 Boss 后，自动重新扫描。

## 怎么用

| 操作 | 作用 |
| --- | --- |
| **F6** 或 `/akashic` | 打开、关闭魔典 |
| **K** | 查看鼠标所指的物品、敌怪或 NPC |
| **Esc** | 先收起筛选菜单，再关闭魔典 |
| **Ctrl + 滚轮** | 在书上临时调整大小 |
| `/akashicexport` | 重新导出图鉴，更换模组后词条或图标对不上时使用，之后重启游戏 |

按键在 tModLoader 的按键设置里修改。模组配置里可以调整书的默认大小（50%–150%），也可以关掉悬浮窗的坐标。

### 占卜与追踪

1. 打开「地脉占卜」，在左边选一种矿。滚轮缩放，按住左键拖动。
2. 点「加入追踪」，悬浮窗会指向离你最近的一块。
3. 想挖指定的那块，在地图上点它，再点「追踪这一处」。挖掉后接着指向同一片里剩下的，挖完再回到最近的一块。

做装备时，在图鉴里点「加入清单」，悬浮窗会把矿锭折算成还缺的原矿，依次带你去挖。库存包括背包、虚空袋和正在打开的箱子。

悬浮窗可以拖动标题移动，点标题折叠，点「收起」只隐藏地图。以上设置都跟随游戏的界面缩放。

## 开发

需要 Windows、PowerShell 7、tModLoader、.NET SDK、[Bun](https://bun.sh/) 和支持 2024 edition 的 Rust（MSVC 工具链）。

```mermaid
flowchart LR
  Game["Terraria / tModLoader"] <--> Mod["C# 模组<br/>扫描 · 联机同步 · 悬浮窗"]
  Mod <-->|C ABI| Native["Rust 原生库<br/>索引 · 地图 · 软件光栅"]
  Native <-->|QuickJS| UI["SolidJS 界面<br/>PocketJS"]
  Native -- RGBA 纹理 --> Mod
```

界面在 Rust 库里画成一张纹理，再由 C# 贴到游戏画面上。悬浮窗不经过这一层，直接用游戏自己的绘制。

### 项目结构

- [`mod/AkashicGrimoire`](mod/AkashicGrimoire)：接入游戏、导出图鉴、扫描世界、联机同步和悬浮窗
- [`mod/tests`](mod/tests)：悬浮窗排版、点击位置和矿块编码的测试，不需要启动游戏
- [`native`](native)：Rust 渲染、搜索索引、矿脉地图和图标缓存
- [`ui`](ui)：书页界面，`pages` 是各个页面，`data` 是 Boss、NPC、矿物和流程资料
- [`tools/install`](tools/install)：安装脚本

### 构建

```powershell
cd ui
bun install --frozen-lockfile
bun run build                  # ui/dist/ui.pkb

cd ../native
cargo build --release          # native/target/release/akashic_grimoire_native.dll
```

`.tmod` 可以把 `mod/AkashicGrimoire` 放进 `ModSources/`，在游戏的「模组开发」菜单里编译。也可以在仓库根目录用命令行构建：

```powershell
$game = "C:\Program Files (x86)\Steam\steamapps\common\tModLoader"   # 按实际位置修改
$stage = Join-Path $env:TEMP "AkashicGrimoire-$([guid]::NewGuid())"
$src = "$stage\ModSources\AkashicGrimoire"
New-Item -ItemType Directory $src -Force | Out-Null
Copy-Item mod\AkashicGrimoire\* $src -Recurse
Push-Location $game
dotnet tModLoader.dll -build $src -savedirectory $stage
Pop-Location
```

### 安装与打包

把三个产物放进 `dist/`，运行 [`tools/install/Install.bat`](tools/install/Install.bat) 就能装到本机。要发给别人，把它们和 `tools/install` 里的两个脚本打成一个压缩包：

```powershell
New-Item -ItemType Directory dist -Force | Out-Null
Copy-Item "$stage\tModLoader\Mods\AkashicGrimoire.tmod", ui\dist\ui.pkb, native\target\release\akashic_grimoire_native.dll dist
Compress-Archive -Force -DestinationPath dist\AkashicGrimoire.zip -Path tools\install\*, dist\AkashicGrimoire.tmod, dist\ui.pkb, dist\akashic_grimoire_native.dll
```

### 检查

| 命令 | 目录 | 内容 |
| --- | --- | --- |
| `bun run check` | `ui` | 类型检查 |
| `bun test` | `ui` | 地图手势与流程资料 |
| `cargo clippy --all-targets -- -D warnings` | `native` | 静态检查 |
| `cargo test` | `native` | 索引、矿脉地图与编码 |
| `dotnet run --project mod/tests` | 根目录 | 悬浮窗、点击换算和矿块编码 |
| `uv run --with pillow python -B native/tests/verify_map.py` | 根目录 | 地图缩放、拖动、点选，以及标注是否与扫描一致 |
| `uv run --with pillow python -B native/tests/verify_sprites.py` | 根目录 | 图标请求与缓存 |
| `uv run --with pillow python -B native/tests/verify_events.py` | 根目录 | 库存、直查、挖矿和换世界 |

后三项需要 [uv](https://docs.astral.sh/uv/) 和构建好的界面、原生库，并且先进过一次世界，生成图鉴和地图数据。默认读取本机的数据目录，也可以用环境变量 `AKASHIC_RESOURCES` 指向一份副本。

真实帧耗时、多人同步和音效只能在游戏里确认。

### 数据目录

```text
AkashicGrimoireHost/
├── pocket/                 原生库和界面，更新时替换
└── resources/data/         用户数据，更新时保留
    ├── catalog.json        从游戏导出的图鉴
    ├── catalog.cache.bin   图鉴的索引缓存
    ├── ore_scan.json       最近一次占卜的结果
    ├── tracked_goals.json  追踪清单
    └── hud_pos.json        悬浮窗位置
```

## 致谢

界面基于 [PocketJS](https://www.npmjs.com/package/@pocketjs/framework) 与 [SolidJS](https://www.solidjs.com/)。Terraria、灾厄、瑟银和魔法存储的内容归各自作者所有，仓库不包含它们的素材。
