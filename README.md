# [AkashicGrimoire](https://github.com/YanChenBai/akashic-grimoire)

阿卡西魔典是 tModLoader 1.4.4 的游戏内图鉴，提供物品检索、合成树、Boss 进度、地脉占卜和目标追踪。

| 模块 | 源码 | 构建产物 |
| --- | --- | --- |
| tModLoader 模组 | `mod/AkashicGrimoire` | `AkashicGrimoire.tmod` |
| SolidJS / PocketJS 界面 | `ui` | `ui/dist/ui.pkb` |
| Rust 渲染库 | `native` | `native/target/release/akashic_grimoire_native.dll` |

联机时客户端和服务端应启用同一版本的 `AkashicGrimoire.tmod`。独立服务器使用 C# 扫描世界并同步矿脉。Windows 客户端还需要将界面包和渲染库放入 tModLoader 用户目录下的 `AkashicGrimoireHost/pocket/`。

在游戏中按 F6 或输入 `/akashic` 打开魔典。`AkashicGrimoireHost/resources/data/` 存放词典、地图快照和追踪清单。更新时请同时替换模组、原生库和界面包，保留个人数据。

书页背景已内嵌在原生库中。可见物品和 Boss 头像直接取自游戏纹理，每帧最多回读 4 张，耗时达到 1 毫秒后暂停发起新的回读。魔典使用 LRU 缓存，最多保留 384 张图标，RGBA 像素数据上限为 24 MiB。该上限不包括游戏自身的纹理、临时缓冲区和书页。

## 构建与验证

在仓库根目录使用 PowerShell 7 运行下列命令。无头测试默认读取本机的 `AkashicGrimoireHost/resources`，可通过环境变量 `AKASHIC_RESOURCES` 指定测试数据目录。

```powershell
Push-Location ui
bun install --frozen-lockfile && bun test && bun run build
Pop-Location

Push-Location native
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test && cargo build --release
Pop-Location

uv run --with pillow python native/tests/verify_map.py
uv run --with pillow python native/tests/verify_sprites.py
```

将 `mod/AkashicGrimoire` 同步至 tModLoader 的 `ModSources` 后，可在模组开发菜单中编译模组。构建前请退出正在使用客户端文件的游戏实例。
