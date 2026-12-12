<div align="center">
  <img src="public/logo.jpg" width="120" alt="AIO Coding Hub Logo" />

# AIO Coding Hub

**本地 AI CLI 统一网关** — 让 Claude Code / Codex / Gemini CLI / Grok CLI 共用同一个本机入口

[![Release](https://img.shields.io/github/v/release/KNaiFen/aio-coding-hub?style=flat-square)](https://github.com/KNaiFen/aio-coding-hub/releases)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20Apple%20Silicon-lightgrey?style=flat-square)](#安装与更新)

</div>

> **Fork 说明**：本仓库为个人维护的 Fork，主要用于日常试验与按需迭代，不保证与上游完全兼容或适用于生产环境；如需原始版本，请参考上游仓库。

---

## 这是什么？能帮你解决什么？

如果你平时同时在用多个 AI 编程工具（Claude Code、Codex、Gemini CLI、Grok CLI），经常会遇到切换 API 麻烦、单个上游抽风就断流、不知道花了多少钱、不同项目配置串味等问题。

**AIO Coding Hub** 在你的电脑本机启动一个统一的 HTTP 网关（默认监听 `http://127.0.0.1:37123`），所有数据都保存在本机，帮你把日常使用收拢到一个桌面端里：

| 常见痛点 | AIO Coding Hub 的处理方式 |
| --- | --- |
| 每个 CLI 都要反复改 Key 和 Base URL | 统一走本机网关，侧边栏一键接管或手动指向本机入口 |
| 上游限流、超时或报错导致对话中断 | 多供应商优先级排序、自动故障转移（Failover）与熔断保护 |
| 不同任务想切换不同供应商组合 | 支持「排序模板」，每个 CLI 各自激活一套组合并即时生效 |
| 看不清 Token 消耗、缓存命中率和真实花费 | 首页概览、用量趋势、请求日志、实时控制台与模型价格估算 |
| 不同项目需要不同的 Prompts / MCP / Skill | 按「工作区」隔离管理，一键切换并自动同步到各 CLI |
| SSH 远程开发或副屏想随时盯状态 | 附带终端面板 `aio-tui` 与独立悬浮窗 `AIO Float` |

---

## 核心功能

- **多 CLI 统一代理与路由**
  - 支持 **Claude Code / Codex / Gemini CLI / Grok CLI**；在侧边栏底部「CLI 代理」快捷坞可一键开关接管，也可手动把客户端请求指向已启动的本机网关。
  - 支持多供应商排序、自动故障转移、熔断器、会话粘滞（Sticky Session）、模型映射与自定义路由规则、CX2CC 跨协议桥接、SSE/JSON 响应修复。
  - 支持 OAuth 设备流授权、账号用量查询、单供应商导出与导入分享，以及 5 小时 / 每日 / 每周 / 每月独立限额管理。
- **用量统计与全链路观测**
  - 首页概览、Token 与费用统计、缓存命中率趋势、供应商可用性时间线、请求日志明细与实时控制台。
  - 支持模型价格自动同步与自定义单价/倍率规则（只影响新请求，不改写历史费用）。
  - 支持任务完成系统通知与提示音，以及托盘快捷面板快速查看状态。
- **工作区、配置与会话管理**
  - 按工作区管理并同步 Prompts、MCP 与 Skill（内置 Skill 市场，可从 Git 仓库发现与安装）。
  - 在「CLI 管理」集中编辑 Claude Code、Codex（含 `config.toml` 代码编辑器）、Gemini、Grok 配置，检测环境变量冲突，并支持 Windows WSL 一键配置。
  - 内置「Session 会话」历史浏览与「生图（Image Gen）」页面及本地历史管理。
- **独立观测端（终端 + 悬浮窗）**
  - **`aio-tui`**：轻量终端面板与状态栏，适合 SSH 或终端常驻查看请求与供应商状态。
  - **`AIO Float`**：独立透明悬浮仪表盘，支持同机或局域网连接主应用，支持单视图/分屏组合布局、窗口置顶、鼠标穿透与锁定。

---

## 安装与更新

前往 [GitHub Releases](https://github.com/KNaiFen/aio-coding-hub/releases) 下载对应资产，所有发布文件均可对照同版本下的 `SHA256SUMS.txt` 校验完整性。

### 1. 桌面主应用

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| Windows x64 | `aio-coding-hub-win64.msi` / `aio-coding-hub-win64-portable.zip` | 推荐安装版 `.msi`，也提供免安装便携压缩包 |
| macOS Apple Silicon | `aio-coding-hub-macos-arm.zip` | 解压后将 `AIO Coding Hub.app` 拖入「应用程序」 |

- **更新方式**：桌面端支持内置自动更新（覆盖 Windows x64 与 macOS Apple Silicon），也可在「设置」右侧卡片手动检查更新，或直接从 Releases 下载新版本覆盖安装。
- **macOS 首次打开提示「来源未验证 / 无法打开」**：在终端执行：

```bash
sudo xattr -cr /Applications/"AIO Coding Hub.app"
```

### 2. 终端面板 `aio-tui`（可选）

每个正式 Release 均附带以下四个平台的独立 `aio-tui` 压缩包（不参与桌面自动更新，升级时直接替换二进制即可）：

| 平台 | 发布文件 |
| --- | --- |
| Windows x64 | `aio-tui-win64.zip` |
| macOS Apple Silicon | `aio-tui-macos-arm.tar.gz` |
| macOS Intel | `aio-tui-macos-intel.tar.gz` |
| Linux x64 | `aio-tui-linux-x64.tar.gz` |

macOS / Linux 解压并安装到 `PATH`（Windows 解压 `aio-tui-win64.zip` 后把所在目录加入系统 `PATH`）：

```bash
tar -xzf aio-tui-macos-arm.tar.gz   # Intel Mac 替换为 aio-tui-macos-intel.tar.gz，Linux 替换为 aio-tui-linux-x64.tar.gz
chmod +x aio-tui
sudo install -m 0755 aio-tui /usr/local/bin/aio-tui
```

### 3. 独立悬浮窗 `AIO Float`（可选）

悬浮窗无需在展示电脑上安装主应用（Windows 需系统自带 WebView2），可在主版本 Release 或独立 `aio-float-v*` Release 中下载：

- Windows x64：`aio-float-windows-x64.exe`
- macOS Apple Silicon：`aio-float-macos-arm64.zip`

更新时先退出旧版本，直接用新文件替换即可。

---

## 日常使用

### 快速上手（3 步）

1. **添加供应商**：打开左侧「供应商」，选择目标 CLI 并添加你的上游 API（官方 Key、中转服务或 OAuth 授权）。
2. **开启代理**：在左侧边栏底部「CLI 代理」快捷坞打开对应 CLI 的开关（也可以不改本机 CLI 文件，手动将客户端地址指向 `http://127.0.0.1:37123`）。
3. **正常使用并观察**：回到终端照常运行 Claude Code / Codex / Gemini / Grok，即可在「首页」「请求日志」「用量」「控制台」实时查看请求走向、耗时与花费。

验证本机网关是否正常运行：

```bash
curl http://127.0.0.1:37123/health
# 返回包含 {"status":"ok","app":"aio-coding-hub",...} 的 JSON
```

### 使用 `aio-tui` 终端面板

桌面主应用运行时，会自动在本机回环地址提供只读观测接口（不会影响网关转发，TUI 离线时也不会崩溃或拉起主应用）：

```bash
# 打开交互式面板（←/→ 切换最近 50 条请求与供应商状态，Enter 查看只读详情，q 退出）
aio-tui

# 实时状态栏 / 单次输出指定 CLI 状态
aio-tui status
aio-tui status --once --cli codex

# 临时自定义展示项，或进入交互式状态栏配置（空格启停、←/→ 调序、c 切色、Enter 保存）
aio-tui status --items preferred-provider,last-request,concurrency,today-cost
aio-tui statusline
```

- 支持 `--cli claude|codex|grok|gemini|all`；`all` 模式下状态栏自动跟随最近一条模型推理请求所属的 CLI。
- 设置环境变量 `NO_COLOR=1` 可强制纯文本无色输出。

### 使用 `AIO Float` 悬浮窗

1. 在运行主应用的电脑上打开「设置 → 局域网观察」，开启服务并确认状态为「运行中」。
2. 记下页面显示的局域网 IP、端口（默认 `13799`）并复制观察令牌。
3. 打开 `AIO Float`，在设置窗口填入 IP、端口和令牌，点击「测试并保存连接」（同机使用填写 `127.0.0.1` 同样需要先开启主应用的局域网观察）。

常用操作与快捷键：

- 拖动顶部汇总栏移动窗口，拖动边缘或四角缩放；右键菜单或系统托盘/菜单栏可打开设置、置顶、鼠标穿透、隐藏与退出（`q` 键在悬浮窗中不退出，避免误触）。
- `m` 循环切换单视图 / 左右双列 / 上下单列；`s` 互换分屏位置；`l` 锁定/解锁窗口位置与大小（锁定后仍可点击、滚动和调分界）。
- 调整分屏分界：Windows 用 `Ctrl + 方向键`，macOS 用 `Command + Option + Shift + 方向键`。
- 缩放字体：`Ctrl`/`Cmd` + `+` / `-` / `0` 或 `Ctrl`/`Cmd` + 滚轮。
- Windows 下主悬浮窗与设置窗默认不占用任务栏，可随时从系统托盘找回窗口或解除鼠标穿透。

---

## 常用配置怎么改

- **修改网关端口 / 监听范围 / 上游代理**：
  - 在「设置 → 网关服务」修改端口（默认 `37123`，可选 `1024–65535`）并启停网关。
  - 在「CLI 管理 → 通用」可调整网关监听模式（切换到非本机回环监听时会自动启用 Bearer Token 认证）以及全局上游代理。
- **独立清零供应商限额周期**：
  - 编辑已保存供应商时，在「限流配置」里点击 5 小时、每日、每周或每月旁的刷新图标并确认，即可只清零该周期用量并从当前时刻起重新计算周期，运行中的网关立即生效，不影响历史费用、总累计和其他周期。
- **外观、启动、通知与日志保留**：
  - 在「设置 → 参数配置」可切换浅色 / 暗色 / 跟随系统主题，配置开机自启、静默启动、托盘常驻、调试日志、日志/请求记录保留天数（默认 7 天）、首页显示项以及系统通知测试。
- **数据存储与换机迁移**：
  - 应用数据默认保存在本机 `~/.aio-coding-hub` 目录（完全本地化，不上传云端）。
  - 换机或备份时，在「设置」右侧的数据管理卡片中使用**导出 / 导入**功能即可完整迁移配置与数据。

---

## 常见问题（FAQ）

**1. 开启 CLI 代理后，终端请求没有出现在首页或请求日志里？**
- 先确认左侧边栏底部对应 CLI 的代理开关已开启；如果旁边出现「修复」按钮，点一次重新同步配置。
- 执行 `curl http://127.0.0.1:37123/health` 确认网关正在运行。
- 打开「CLI 管理」检查是否存在系统环境变量冲突（例如终端里手动设置了旧的 `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL`）。

**2. Windows 下如何在 WSL 里使用宿主机网关？**
- 打开「CLI 管理 → 通用」中的 WSL 配置区域，检测发行版并按提示一键配置 WSL 内的客户端；如跨虚拟网卡访问，请确认宿主网关监听模式与 Windows 防火墙规则已放行对应端口。

**3. AIO Float 跨电脑连接失败怎么办？**
- 确认提供数据的电脑已保持 AIO Coding Hub 运行，且「设置 → 局域网观察」处于「运行中」。
- 确认两台电脑处于可互通的局域网（路由器未开启 Wi-Fi 客户端隔离），并在主机防火墙中仅对「专用网络 / 本地子网」放行观察端口（默认 TCP `13799`）；主应用与 Float 均不会自动修改系统防火墙。
- 若之前在主应用重置过观察令牌，需在 Float 设置中更新新令牌。

**4. 适合部署到公网服务器给多人共用吗？**
- **不适合**。本项目定位为**单机桌面工具 + 本地网关**，不包含公网安全隔离、多租户或企业级 RBAC 权限管理；局域网观察仅用于可信局域网内的个人多设备查看。

---

## 致谢与协议

- 致谢与灵感来源：[cc-switch](https://github.com/farion1231/cc-switch)、[claude-code-hub](https://github.com/ding113/claude-code-hub)、[code-switch-R](https://github.com/Rogers-F/code-switch-R)。
- Fork 侧参考设计：[codex-retry-gateway](https://github.com/nonononull/codex-retry-gateway)、[CodexCont](https://github.com/neteroster/CodexCont)。
- 版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。
- 本项目基于 [MIT License](LICENSE) 开源。
