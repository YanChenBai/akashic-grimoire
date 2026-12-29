<p align="center">
  <img src="docs/brand/readme-banner.webp" alt="阿卡西魔典 Akashic Grimoire" width="1600" />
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
> 占卜会标出整个世界的矿、遗迹和地形分布，包括还没探索的地方。联机开服前，先确认大家能接受。
>
> 界面目前只有中文。客户端只支持 Windows x64，独立服务器可以用 Windows 或 Linux。

## 它能做什么？

- **物品图鉴**：按名称、拼音、英文名或描述搜索。每件物品都列出获取来源、所需原料、完整合成树，哪些怪物会掉，以及它还能做成什么。
- **怪物图鉴**：游戏里装了什么模组就收什么怪物，按名称、拼音、英文名或出没地搜索。列出图鉴描述、属性、出没环境和全部掉落，点掉落物直接看物品。
- **地脉占卜**：地图上直接标出每一块矿，最大放大 32 倍。可以跟着推荐矿区走，也可以点选某一块单独追踪。「地形分布」标出丛林、地牢、沉沦之海等 22 种地形在哪，怪物的出没地和物品的「去哪找」可以直接跳过来。
- **追踪悬浮窗**：合上书后显示目标进度、方向和距离。收齐一种矿，自动转向下一种。
- **游戏地图标记**：追踪的目标直接标在游戏自己的小地图、叠加地图和全屏地图上，并从你的位置连一条虚线；目标在图外时，边上有箭头。联机时，好友追踪的目标用青色标出。
- **流程**：Boss、矿物、角色成长、新手路线和入侵事件五条路线，按当前世界的进度标出现在能做的事。
- **职业与城镇**：各职业每个阶段的装备建议，城镇 NPC 的入住条件、喜好，以及晶塔的最佳室友搭配。
- **按 K 直查**：鼠标停在物品、敌怪或 NPC 上按 **K**，直接翻到对应的那一页。

## 模组支持

- [x] **原版**：图鉴、占卜、流程、职业、城镇 NPC
- [x] **灾厄（Calamity）**：同上，包括灾厄的矿、Boss、NPC 和晶塔
- [x] **瑟银（Thorium）**：同上，包括瑟银的矿、Boss、NPC 和专属职业
- [x] **魔法存储（Magic Storage）**：图鉴与手册
- [x] **其他模组**：物品、配方和怪物自动收进图鉴，没有专门的流程和手册

以上模组都不是必需的。没有启用的模组，它的流程和条目会自动隐藏。

## 安装

先启动过一次 tModLoader，然后**退出游戏**，双击安装包里的 `Install.bat`。

安装脚本会移走旧版、装上新版并启用模组，中途出错会还原到原来的版本。追踪清单、浮窗位置、图鉴和地图数据都会保留。旧版放在 tModLoader 同级的 `AkashicBackups/install-*`，只留最近 3 份。

> [!TIP]
>
> 只想看看会改动什么，在安装包目录运行 `.\Install.bat -DryRun`。tModLoader 的数据不在“文档”目录时，用 `-TmlDir "路径"` 指定。

<details>
<summary>手动安装</summary>

安装包里的 `tModLoader` 与游戏的数据目录结构相同。把它拖进“文档”下的 `My Games/Terraria/`，合并并替换同名文件，再到模组管理里启用 **阿卡西魔典**。三个文件要一起换，只换一部分会报入口点错误。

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
| **Ctrl + Tab** | 翻到下一个书签页，加按 Shift 翻回上一个 |
| **Ctrl + 滚轮** | 在书上临时调整大小 |
| `/akashiclog` | 打包日志并打开所在文件夹，反馈卡顿和问题时附上 |
| `/akashicexport` | 重新导出图鉴，更换模组后词条或图标对不上时使用，之后重启游戏 |

按键在 tModLoader 的按键设置里修改。模组配置里可以调整书的默认大小（50%–150%），也可以关掉悬浮窗的坐标。

### 占卜与追踪

1. 打开「地脉占卜」，在左边选一种矿。滚轮缩放，按住左键拖动。
2. 点「加入追踪」，悬浮窗会指向离你最近的一块。
3. 想挖指定的那块，在地图上点它，再点「追踪这一处」。挖掉后接着指向同一片里剩下的，挖完再回到最近的一块。

地形会变：打败血肉墙等 Boss 后，以及游戏里每天清晨，会自动重新占卜。

做装备时，在图鉴里点「加入清单」，悬浮窗会把矿锭折算成还缺的原矿，依次带你去挖。库存包括背包、虚空袋和正在打开的箱子。

材料、工作站和条件都满足时，物品详情里会出现「合成」，点一次做一份，成品拿在鼠标上，背包会一起打开。做不了时按钮是灰的。规则与游戏自己的合成列表相同。

悬浮窗可以拖动标题移动，点标题折叠，鼠标指着方向那一行会显示目标坐标。以上设置都跟随游戏的界面缩放。

### 反馈问题

遇到卡顿、点不动或报错时，在聊天栏输入 `/akashiclog`，把生成的 `akashic-report-*.zip` 发过来，并说明大概几点发生的。进不去世界时，直接发 `AkashicGrimoireHost/logs` 里最新的日志。

日志只存在本机，不会自动上传。里面有模组列表、系统和显卡型号、每分钟的帧率与耗时、在书里点击的位置，以及出错信息；不含玩家名、世界名和搜索内容，系统用户名会换成 `~`。每次启动一个文件，只留最近 5 份。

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
- [`tools`](tools)：打包脚本 `package.ps1`，以及随安装包分发的 `install`

### 构建与打包

```powershell
./tools/package.ps1              # 构建全部，生成 dist/AkashicGrimoire.zip
./tools/package.ps1 -SkipBuild   # 沿用已构建的界面和原生库，只编译模组并打包
```

tModLoader 不在 Steam 默认位置时，用 `-Game "路径"` 指定。打包后运行 [`tools/install/Install.bat`](tools/install/Install.bat) 就能装到本机，压缩包可以直接发给别人：

```text
AkashicGrimoire.zip
├── Install.bat
├── Install-AkashicGrimoire.ps1
└── tModLoader/
    ├── Mods/AkashicGrimoire.tmod
    └── AkashicGrimoireHost/pocket/
        ├── akashic_grimoire_native.dll
        └── ui.pkb
```

只构建其中一部分时，在 `ui` 运行 `bun run build`，或在 `native` 运行 `cargo build --release`。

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
| `uv run --with pillow python -B native/tests/verify_log.py` | 根目录 | 脚本错误和耗时是否进日志 |

后四项需要 [uv](https://docs.astral.sh/uv/) 和构建好的界面、原生库，并且先进过一次世界，生成图鉴和地图数据。默认读取本机的数据目录，也可以用环境变量 `AKASHIC_RESOURCES` 指向一份副本。

真实帧耗时、多人同步和音效只能在游戏里确认。

### 数据目录

```text
AkashicGrimoireHost/
├── pocket/                 原生库和界面，更新时替换
├── logs/                   日志和打包好的反馈，自动清理旧的
└── resources/data/         用户数据，更新时保留
    ├── catalog.json        从游戏导出的图鉴
    ├── monsters.json       从游戏导出的怪物资料
    ├── catalog.cache.bin   图鉴的索引缓存
    ├── ore_scan.json       最近一次占卜的结果
    ├── hud_pos.json        悬浮窗位置
    └── saves/              每个角色在每个世界的追踪清单，每个世界的事件记录
```

## 致谢

界面基于 [PocketJS](https://www.npmjs.com/package/@pocketjs/framework) 与 [SolidJS](https://www.solidjs.com/)。Terraria、灾厄、瑟银和魔法存储的内容归各自作者所有，仓库不包含它们的素材。
