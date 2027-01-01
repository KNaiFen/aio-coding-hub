# Changelog

## [0.60.90](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.90) (2027-01-01)

### 供应商级强制 HTTP/1.1 上传与上游请求体压缩

* **新增供应商级 HTTP 协议开关（`自动协商` / `强制 HTTP/1.1`）**：网关代理连接池新增独立 `http1_only` 客户端（含 `307`/`308` 重定向回放路径），在面对前置反代 HTTP/2 单流 64 KiB 窗口限速或单连接复用连坐断流时，可按供应商强制走独立 HTTP/1.1 连接突破大包上传瓶颈。
* **新增供应商级上游请求体压缩（`不压缩` / `Zstd` / `Gzip`）**：网关在发送 `POST`/`PUT`/`PATCH` 且 `≥ 1 KiB` 的可压缩请求体时支持按供应商开启 `zstd`（level 1）或 `gzip`（fast）压缩（`≥ 64 KiB` 自动走阻塞线程池，压缩后未变小则自动保持明文）；若上游不支持压缩并返回 `415` 或编码/JSON 解析类 `400`，网关自动一次性回退明文重试且不计入熔断与瞬态重试预算。
* **全链路配置持久化与 UI 接入**：新增 SQLite `v63 -> v64` 迁移、供应商分享与配置迁移导入导出支持（桥接供应商自动复用源供应商传输配置）；供应商编辑弹窗「网络与请求头」新增 HTTP 协议与上游请求体压缩配置，卡片同步展示非默认 `HTTP/1.1` 与压缩微标。

## [0.60.89](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.89) (2026-12-29)

### 修复供应商智商状态节点点击误跳画图画廊

* **修复供应商智商状态节点点击误跳画图画廊**：移除旧版按 `hasVisualArtifact` 分流的跳转逻辑，点击供应商卡片智商状态格的「点击查看该次详情」现统一进入「智商历史」并精确聚焦对应测试记录（画图题已在历史详情内联渲染，文本/逻辑/指纹题与画作可一次看全）。

## [0.60.88](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.88) (2026-12-29)

### 智商测试时间线延续上限收紧与 AIO Float 自适应高度修复

* **智商测试时间线延续上限收紧至 30 分钟**：桌面主应用与 Observer / AIO Float 共用的智商时间线投影不再对历史有效结论无限延续，单次有效实测（`pass` / `degraded` / `fail`）最多向后延续 30 分钟，超期后自动恢复无数据灰格；同步收紧窗口前预加载边界并防止过期后的异常样本复活旧结论。
* **同步附带 AIO Float `0.60.70` 浮层自适应高度修复**：移除详情卡硬编码扣高并改为弹性自然高度测量，悬停请求行时默认一次完整展示底部路由链路与状态码，无需再挪动鼠标滚动。

## [0.60.87](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.87) (2026-12-29)

### AIO Float 交互与动效升级及 Observer 协议 v1 观测扩展

* **AIO Float（`0.60.69`）交互与动效升级**：请求列表支持无滚动条隐形上下滚动（容量放宽至 50 条）、窗口尺寸按渲染内容自然边界动态限位、供应商智商详情改展示单题原始结果与指纹分布、单条请求详情内置与桌面端一致的 10 阶段彩色耗时瀑布流及实时阶段条、新请求入场升级为旧行平滑下移顶出（FLIP）并修复活跃请求光带越界裁切、新增可自定义的全局快捷键录制与托盘提示（显示/隐藏、穿透、胶囊、锁定）。
* **Observer 协议 v1 增量观测字段**：在保持向后兼容的前提下，`snapshot` 增量补充按 run 去重限界的智商单题原始结果与指纹 Top-K，以及活跃请求实时阶段与已完成请求各阶段耗时瀑布流数据。

## [0.60.86](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.86) (2026-12-27)

### AIO Float 原生通透双浮卡重构与 Observer 降智观测扩展

* **AIO Float（`0.60.68`）原生零构建通透双浮卡界面重构**：脱离旧 `ratatui` 字符网格重构为原生零构建双浮卡界面，支持 10px 真实透明间隙双卡、12 格固定胶囊态与独立几何持久化、深色磨砂 / 浅色磨砂 / 穿透 HUD 三种材质、等线与内嵌 Cascadia Mono 数字对齐、合成层低耗动效、统一托盘与右键菜单、带实时预览的定制设置窗，以及外置无焦点操作翼与详情浮层。
* **Observer 协议 v1 纯增量扩展降智检测（IQ）观测与触发**：新增可选 `bucket_count=12|36` 参数开启 12/36 格可用性 + 降智双半胶囊（缺省保持旧版 `aio-tui` 零新增开销、失败安全降级且不外发原始裁判自由文本）；新增本机/LAN `POST /api/observer/v1/providers/:provider_id/test-iq` 异步受理与共享并发限流，`aio-tui` 客户端支持 `36 → 12 → 旧版` 自动回退。

## [0.60.85](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.85) (2026-12-26)

### 智商测试全题型共享并发池、画作自适应展开、画廊卡片重构与视觉双标杆校准

* **智商历史与画图画廊大图自适应展开**：在本地回环预览沙箱中注入无循环的内容高度上报机制，`IqArtifactStage` 默认启用 `autoFitHeight`（初始 480px 对齐 640×480 画布并随实际作品高度自动伸展，裁判多帧切片按原图比例铺开），彻底消除智商历史与画图画廊大图被固定矮框裁剪和 iframe 内部上下滚动的问题。
* **画图画廊缩略图卡片视觉重构**：全站画图画廊卡片升级为 `4:3` 完整画幅 `object-contain` 展示（不再裁剪鹈鹕头顶与车轮），底部信息收敛为半透明毛玻璃两行 HUD（题名与分数 / `[CLI] 供应商` 与时间），整体卡片更扁更紧凑；供应商侧栏缩略图同步切换为 `object-contain`。
* **智商测试跨题型与指纹共享并发池**：同一供应商单次测试改为按全局「测试并发数（`1–3`）」共享统一并发信号量，普通题、画图题与指纹 3 路采样共用槽位；画图/文本题在上游生成返回后立即释放槽位给等待中的指纹采样或其他题（例如 3 并发下可一边画鹈鹕一边跑两路指纹，任一路结束立即补位），并串行保护 WebView 截帧队列、保持原题序持久化与实时并发进度展示。
* **视觉裁判双极标杆校准（高分 95 分 + 低分 30 分）**：新增数据库迁移 `v62 -> v63` 为视觉题引入低分反例字段（内置典型低分反例默认锚定 30 分），收紧动画轴心错乱/车轮飞离与结构脱节扣分颗粒度，在视觉裁判提示词与多图/紧凑兜底包中同时提供高/低两极标尺；「题库与裁判」支持独立配置/导入/清空/恢复默认高分与低分参考，画图画廊支持一键「设为高分参考」与「设为低分反例」。
* **测试与探活请求逐次独立随机会话隔离**：移除智商测试模拟 CLI 模式的进程级全局单例 `SESSION_ID`，改为所有智商测试（含标准 API / 模拟 CLI、画图题、指纹采样与裁判）及可用性探活请求每次现生成独立随机会话标识（Codex 同步写入 `session_id` / `x-session-id` / `prompt_cache_key` 及模拟模式下的 `session-id` / `thread-id` / `x-client-request-id`，Claude 同步写入 `x-session-id` / `metadata.user_id` 及模拟模式下的 `x-claude-code-session-id`，其余协议写入 `x-session-id`），同时 CX2CC 内部测试路径跳过 5 分钟指纹缓存复用，避免定时复测在中转站号池中长期粘滞到同一降智会话或账号。

## [0.60.84](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.84) (2026-12-26)

### 智商测试模型下拉滚动修复、手动测试指纹目标自动对齐与思考强度覆盖

* **修复弹窗内模型下拉列表无法滚动**：为 `DialogContent` 提供 Portal 容器上下文并由 `PopoverContent` 自动继承，使弹窗内的供应商模型候选列表（`ProviderModelCombobox`）落入模态滚动锁作用域内，彻底恢复鼠标滚轮与触控板滚动；同时补充 `overscroll-contain` 防滚穿与键盘上下键自动滚动跟随。
* **手动智商测试自动对齐指纹校验目标**：当手动运行智商测试并临时覆盖模型（或未绑定定时指纹题而自选试跑指纹题）时，后端自动按当前被测模型对齐参考指纹库目标（支持命名空间前缀、`-`/`.` 版本号归一化、日期/`:thinking`/`-latest` 后缀与合并别名匹配），不再误用定时测试配置中的旧模型目标导致误判 0 分；若覆盖模型未收录于参考指纹库，则安全降级为仅观测待复核并如实写入运行条件供原条件复测复用。
* **手动智商测试与模型指纹支持临时选择思考强度**：在「测试与智商 → 快速测试 → 立即运行智商测试」与「模型指纹」面板新增「思考强度」选择器（默认沿用供应商配置，可按次临时覆盖 `none` / `low` / `medium` / `high` / `xhigh`），并在运行结果与智商历史详情中展示本次实际使用的思考强度。

## [0.60.83](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.83) (2026-12-26)

### Codex Responses 假触顶自动重试、可用性探测禁用重试与流式缓冲简化

* **Codex Responses 假触顶自动重试（默认关闭）**：在「网关策略 → 整流与兼容 → Codex 网关兼容与探活」新增「Responses 假触顶自动重试」开关。仅针对外部原生 Codex Responses SSE 且满足严格安全护栏（未设小上限或 `>= 4096`、无工具调用、无已完成非推理输出项、可见正文 `<= 512` 字节且 `output_tokens <= 2048`）的上游异常早退 `max_output_tokens`，在提交前触发网关重试/切供应商，在提交后改写为 `event: response.failed`（`server_error`）交由 Codex CLI 自动重试；请求日志完整保留原始 `response.incomplete` / `max_output_tokens` 与用量并记录 `codex_responses_max_output_tokens_retry_rewrite` 留痕，真实写爆输出上限不会误触发。
* **供应商可用性探测改为严格单次直探**：可用性探测（`AvailabilityProbe`）彻底关闭网关自动重试（同步忽略全局与供应商级重试覆写）、将单供应商尝试与切换上限锁定为 `1`、观察窗口置 `0` 并禁用被动整流器重试，确保探活如实暴露上游瞬态故障。
* **简化流式错误缓冲机制**：移除内部测试专属的整包缓冲分支（智商测试 / 模型指纹 / 裁判与普通请求统一共用网关重试与观察窗口，不再掩盖中途断流，同时保留 `8 MiB` 智商/指纹流解析上限防止大流截断），并移除冗余的「思考期错误缓冲上限」配置项（旧配置自动平滑迁移忽略）。

## [0.60.82](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.82) (2026-12-26)

### 全协议流内部错误重试、内部测试整包缓冲与思考期错误缓冲上限

* **内部测试整包缓冲重试（智商测试 / 模型指纹 / 裁判）**：针对调用方本身等待整包完成的内部流式请求启用网关侧整包缓冲后再提交（共享 `8 MiB` 缓冲上限，超限自动 fail-open 透传且不丢字节），彻底解决思考摘要刚吐出就提前提交导致中后段 `Upstream` 报错或断流（`GW_FAKE_200` / `GW_STREAM_ERROR`）完全不走重试配置的问题，同时消除模型指纹大流触及旧 `2 MiB` 截断上限的隐患；供应商可用性探活保持即时透传语义不变。
* **全协议流内部错误检测与单次 Gzip 解码**：将提交前流内部错误识别、自动重试与提交后证据观测从仅限原生 Codex Responses 扩展至 Anthropic Messages（Claude）、OpenAI Chat（含 `data: [DONE]` 与 `/chat/completions` 路径识别）、Gemini（含 OAuth 包装）以及 CX2CC/桥接上游协议；纯元数据/心跳帧不再过早提交，所有 SSE 协议统一在前缀检测前单次解压 Gzip，并保持非可重试首帧错误与 `GW_EMPTY_RESPONSE` 原有兼容边界。
* **普通 CLI 思考期错误缓冲上限（默认关闭）**：在「网关策略 → 网络与超时 → 超时策略」中新增「思考期错误缓冲上限（0=禁用）」（`0–60` 秒，默认 `0`），按需在尚未出现可见正文或工具调用、仅输出思考摘要的早期阶段额外暂存并捕获可重试流内部错误，同时正常满足首输出期限避免误判空闲超时。

## [0.60.81](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.81) (2026-12-26)

### 标题栏首选供应商余额自动刷新、日志列宽可拖动与后台画图截帧修复

* 修复标题栏当前首选供应商余额长期不刷新并在离开供应商页后消失的问题：为已配置账户用量且凭据完整的首选/活跃 API Key 供应商挂载共享的可见态按需消费者心跳，窗口可见时自动按配置周期刷新，隐藏/最小化时自动暂停并在恢复可见时轻量读取最新缓存，刷新失败时同步清空陈旧余额。
* 首页代理记录与「请求日志」页面共享的 8 列明细表格支持拖动列边界自由调整列宽（实时联动表头、进行中实时卡片与历史虚拟化行），支持键盘 `←`/`→` 微调与双击/`Home` 一键恢复默认，`localStorage` 持久化同步并在窄容器下自动压缩防止横向溢出。
* 修复主窗口隐藏至托盘或最小化期间定时画图智商测试因旧版窗口可见性守卫而直接降级为代码评判的问题：仅在主窗口缺失或 WebView 心跳失活时快速回退，并在截帧沙箱内补齐强制样式布局刷新与 SVG `viewBox`/宽高回退逻辑，同时记录截帧失败诊断日志。

## [0.60.80](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.80) (2026-12-24)

### 智商历史详情内联画作实时渲染预览

* 智商测试「历史记录」与供应商测试面板「历史记录」的画图题现已原地直接渲染沙箱成品画面，复用受信任回环沙箱与运行期报错诊断，支持单题内一键切换「渲染预览 / 裁判切片 / 原始源码」、重播动画与复制源码；模型原始回答收敛至底部折叠项，不再与画布重复堆积代码（未产出画作的截断或异常记录保持展示原始回答）。

## [0.60.79](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.79) (2026-12-24)

### 智商测试内置题默认输出上限解除封顶

* 将内置智商题库中 4 道带有偏小 `max_tokens` 封顶的题目（「糖果分配逻辑测试」`1024`、「精确计数与格式遵循」`128`、「边界 Bug 定位」`1024`、「鹈鹕骑自行车」`4096`）默认输出上限统一调整为 `0`（不设上限：OpenAI / Gemini 不下发 `max_output_tokens` / `max_tokens` / `maxOutputTokens`，Anthropic 自动按 `64000` 处理），彻底避免深度思考模型（如 `xhigh` / 高推理档位）在思考阶段即耗尽额度导致画图或答题提前截断。
* 新增幂等数据库平滑升级补丁：已有数据库启动时自动将仍为旧默认值的上述 4 道内置题升级为 `0`，同时保持自定义题目与手动覆写值不受影响。

## [0.60.78](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.78) (2026-12-24)

### 画图截帧防冻结虚拟时钟与动画权重升级

* 修复 Windows WebView2 / 托盘后台或视口外 `<iframe>` 节流导致画图测试 `requestAnimationFrame` 冻结为 0 FPS（6 帧静止、动态率 0.00%）的问题：在沙箱截帧文档前置注入确定性虚拟时钟（同步推进 `performance.now`、`Date.now`、`requestAnimationFrame`、CSS Animations 与 SVG SMIL）并将隐藏截帧容器移入视口底层，确保后台与非激活态均以精确 `320ms` 步长捕获平滑连续动态帧；同时升级参考图预览缓存版本号（`v2`），自动刷新旧版可能静止的参考图缓存。
* 调整画图测试多模态评分权重并强化动画失真扣分细则：总分分配调整为**动画物理联动 30 分** + 关键结构与接触贴合 25 分 + 主体辨识与比例 20 分 + 构图色彩 15 分 + 自包含稳定性 10 分（完全静止上限 70 分自动判为 `degraded`），重点识别车轮脱离/飞出、轴心偏心甩动与脚掌倒挂翻转等典型降智缺陷。

### 侧栏分组整理与智商测试 / 供应商 / 设置 / 网关策略界面统一

* 侧边栏将「智商测试」从配置组移至 `MAIN` 组「供应商」正下方；智商测试中心移除冗余的静态「指纹参考库」标签页，将参考库状态、「刷新指纹库」与「查看目录」弹窗直接整合至「题库与裁判」的自动更新与并发设置栏旁。
* 智商历史详情对齐请求日志极细线紧凑风格：以 `#1 / #2 / #3` 序号标识各题、将结论与分数紧贴题目标题、长模型回答默认折叠前数行并支持一键展开与复制、题目 Prompt 与思考片段收敛至底部单行折叠。
* 全面统一供应商编辑弹窗（5 个选项卡）、设置页与网关策略页的字体阶梯、控件高度（统一 `h-8`）与极细线布局：消除多处双分割线与窄列标签挤压（「模型指纹校验目标」三列对齐），设置页升级为与首页一致的全宽对称双栏工作台，网关策略页重构为与供应商弹窗同款的左侧垂直分组选项卡（「熔断与重试」「错误响应规则」「全局模型路由」各自独立成页并带条数徽标），并将「本地接入端点」收敛为左下角小按钮点击弹窗复制。

## [0.60.77](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.77) (2026-12-24)

### Windows 免 UAC 自动更新、真实首选供应商指示与全站模型选择框

* 修复 Windows MSI 安装包被误判为便携版的问题并升级一键自动重启更新：升级 `@tauri-apps/cli` 至 `2.13.1` 对齐 Tauri 2.12 二进制打包标记机制，改用 per-user WiX 安装模板（`InstallScope="perUser"`、`REBOOT=ReallySuppress`、`util:CloseApplication`、`AUTOLAUNCHAPP` 自动拉起新版）；应用内安装更新前自动停止网关与观测、刷盘 SQLite WAL、移除托盘图标并释放单实例锁，避免文件锁回滚与重启误判；Windows 便携包改为通过同目录 `portable.ini` 显式识别，CI 增加 MSI 解包校验 `__TAURI_BUNDLE_TYPE_VAR_MSI` 硬门禁。
* 标题栏改为展示网关口径下的真实“当前首选供应商”：新增只读后端命令 `providers_preferred_overview_get`，与当前激活排序模式（`sort_modes`）及熔断/冷却/智商熔断/消费限额/OAuth 限额门禁完全一致，区分「活跃」「首选」「全部受限」与当前路由名，严守零主动远端拉取。
* 全站 7 处模型输入统一接入可搜索供应商模型组合选择框（`ProviderModelCombobox`）：覆盖供应商可用性探测模型、定时智商目标模型、自定义裁判模型、连通性探测模型、立即测试临时覆盖模型、模型指纹被测模型与全局默认裁判模型，支持从供应商模型目录（兼容 CX2CC 源供应商）一键选择、刷新目录或自由手输。

### 画图裁判引擎重构、模型指纹多并发与内置题便捷开关

* 重构画图测试截帧器与多模态裁判链路（SQLite 升级至 `v62`）：修复 `<defs>`/`<pattern>`/`<symbol>` 样式污染导致的 SVG 黑块 Bug 与 256 KiB 超限静默退化问题，覆写 `prefers-reduced-motion` 并默认截取 6 张带时间戳角标的 800×500 高清 JPEG（可配 4/6/8 帧，附 3×2 总览切片与像素动态率实测）；停用 4 KB 截断源码摘要，改为 Rust 全文静态审计（闭合性、全文外链扫描、脚本与动态率、JS 报错）配合 5 维可复现逐项评分卡（`temperature=0.0`，后端按分项求和校准总分与结论）及 8 图对比/3 图自动降级。
* 所有画图题（`visual_html`）支持通用参考答案 HTML、参考分与缓存参考图对比：内置 `6.2Sol` 鹈鹕作品作为默认参考标杆（参考分 `95` 分，支持自定义替换与一键恢复默认），画图画廊新增查看裁判实拍切片与一键「设为本题参考答案」。
* 模型指纹支持多并发采样（默认并发 `3`，可配置 `1–3`）：独立指纹页与题库指纹题均通过 `Semaphore` + `JoinSet` 并发执行 3 次采样并按原索引确定性回填，支持界面快捷切换并发数。
* 优化系统内置测试管理体验：题库列表每行支持一键即时切换开启/关闭开关及「隐藏已停用」过滤，供应商智商测试勾选列表默认不再展示已停用题目并对历史绑定提供一键清理提示。

## [0.60.76](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.76) (2026-12-24)

### 统一本机网关测试通道、实时流式观测与日志同步

* 全站测试与探测统一经由本机网关进程内强类型直通（`InternalGatewayRequestContext`）以真实流式 SSE 转发：智商测试、AI 裁判、模型指纹与定时/手动可用性探测完整复用日常 CLI 的 HTTP/2、多 Base URL 选优回退、上游重试、协议整流器、CX2CC（含整站 Codex 池与单源桥接）、OAuth、自定义请求头与三级代理；强制锁定单个已启用供应商、严守 USD 限额与 OAuth 最低剩余阈值、穿透普通与智商熔断并保持普通熔断健康中性；响应超过采集上限时继续 drain 至自然 EOF 防误记 `client_abort`，本机网关未运行时明确返回 `GW_NOT_RUNNING` 不降级直连。
* 请求日志与统计一视同仁并新增全局开关（SQLite 升级至 `v61`）：所有内部测试与探测请求正常落盘 `request_logs` 与 `usage_ledger` 并记录来源标记（`探测` / `智商` / `裁判` / `指纹`）；首页代理记录与 `/logs` 新增默认开启的持久化「显示探测与测试」开关，关闭时同步过滤历史分页、活跃请求与实时追踪三路数据源。
* 新增实时流式遥测与面板动态进度条：复用网关 `SseUsageTracker` 实时上报流分片、累计字节与实时输出 Token，配合 `iq_test:progress` 实时步骤事件在测试面板展示跳动秒表、当前步骤与真实网关阶段（准备中 / 上传字节 / 等待首字 / 接收流中）；内存活跃快照（`iq_active_runs_snapshot`）支持在全站与单供应商智商历史顶部实时置顶显示进行中的「测试中」条目与已完成阶段单题，落库后平滑衔接至正式结果。

### 模型指纹入题库、独立「智商测试」中心与顶栏活跃供应商指示

* 模型指纹验真正式接入智商题库与定时调度：内置第 6 题 `builtin-model-fingerprint`（「模型指纹验真（3 采样）」，输出封顶 `16384` tokens），在供应商配置勾选后条件展开「预期底层家族/模型（按家族分组下拉 + 手填）」与「最低置信度门槛（50–99%，默认 85%）」；严格采用 fail-open 判定矩阵（定时无缓存不阻塞拉库、`Partial`/`Unscorable`/`NotModel`/未配预期/置信度不足一律判 `review` 不触发熔断）；参考库支持延迟启动与每 24 小时低流量 `bundle.json` 哈希比对自动更新，哈希未变跳过分片下载。
* 侧边栏新增独立「智商测试」中心（`/iq-tests`，4 个顶栏融合页签）：集中承载全站跨供应商「历史记录」（含筛选、指纹 Top-3 对照明细、星标保护、原条件复测与置顶进行中状态）、跨供应商同屏双作品并排对比「画图画廊」（保留严格回环沙箱与运行期报错诊断）、与弹窗共用的「题库与裁判」，以及支持家族搜索与自动更新开关的「指纹参考库」。
* 顶栏「网关已开启」左侧新增当前活跃供应商与余额/额度紧凑指示胶囊：严格只读本地缓存（零主动远端刷新），自动展示当前活跃或首位启用供应商及本地缓存余额 / OAuth 剩余额度，窄窗渐进收敛保留拖拽区，点击展开三 CLI 浮层并一键直达 `/providers` 对应页签。

## [0.60.75](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.75) (2026-12-23)

### 供应商定时智商测试、鹈鹕动效画廊与降智自动熔断

* 新增供应商定时智商测试系统与独立题库管理（SQLite 升级至 `v60`）：支持 5 道内置经典题（含原版「可选形状的糖果（答案 21）」及支持交互动画的「鹈鹕骑自行车」画图题）与自定义题目 CRUD，支持精确匹配（含严格多行数值一致性 `strict_unique_line`）、关键词、跨 CLI 可信 AI 裁判及混合评判；全链路复用独立传输与凭据脱敏，测试 Token 账本与网关主用量隔离。
* 落地自适应调度与降智自动熔断联动：正常态按常规间隔测试，检测到 `degraded`/`fail` 自动切至独立异常复测高频间隔，并配备本机自然日自动上限与跨午夜静音时段防烧穿；支持配置连续异常阈值与兜底时长触发独立紫色「智商熔断」并接入网关故障切换门禁（`GW_PROVIDER_IQ_QUARANTINED`），跳过记录计入路由审计且不影响普通可用性熔断，支持一键手动解除。
* 落地四协议截断与思考观测、客户端环境模拟及防误熔断机制：统一提取 OpenAI Responses（含 SSE `response.incomplete`）、Anthropic Messages、Gemini 与 Chat Completions 的 `finish_reason`、思考字数/片段与实际响应模型，输出上限截断（`truncated`）与待复核（`review`）均不触发降智熔断、不覆盖历史有效延续态；支持思考档位覆盖、`max_tokens = 0` 不限上限、以及严格不覆写 OAuth/Bridge 适配器头的匿名 CLI 环境模拟。
* 新增隔离回环预览沙箱与画廊诊断：通过 `127.0.0.1:0` 临时回环服务叠加严格 CSP（含 `frame-src/worker-src/object-src 'none'`）安全展示与静默截帧 HTML/SVG/JS 动效作品（视觉评判自动降级源码评判），捕获动画运行期 JS 报错并同步纳入 AI 裁判与画廊底部诊断条；支持智商记录、画作与指纹报告星标保护锁定（免受过期清理）及原条件一键复测。

### 原生离线模型指纹检测与供应商弹窗重构

* 内置原生 Rust `lmfpd` 三采样模型指纹检测引擎（MIT 归属，零新增依赖）：在测试面板新增第 4 页签「模型指纹」，经应用自身代理下载并流式校验 SHA-256 与清单一致性的离线参考库，执行 3 次低熵随机序列采样并呈现声称模型 vs 预测模型对照、Top-5 相似度条形图、采样明细与受保护历史（纯手动专项验真，不入定时调度与熔断）。
* 升级供应商编辑弹窗与可视化面板：将编辑弹窗重构为左侧 5 分组二级菜单与单滚动区；供应商卡片时间线升级为可用性（上半）+ 智商状态（下半，支持延续态、裁判异常斜纹及截断/待复核中性态）双半胶囊条，并新增集「快速测试 / 智商历史 / 画图画廊 / 模型指纹」于一体的宽屏测试面板与全局智商题库弹窗。

## [0.60.74](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.74) (2026-12-18)

### 多预设代理系统与三级出站路由重构

* 彻底禁用系统代理与环境变量代理（忽略操作系统代理及 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`，同时废弃 `AIO_OAUTH_PROXY_URL`），未配置代理时一律直连；本机与局域网观测通道保持固定直连。
* 在「网关策略（`/gateway`）」新增「代理管理」页签，支持创建与维护多条命名代理预设（`http` / `https` / `socks5` / `socks5h`，独立用户名密码字段、禁止 URL 内联账密、单条连通性测试与出口 IP 检测），每条预设独立配置不走代理地址（Bypass）规则且新建时默认预填本地与私网地址；删除预设时严格拦截并展示所有引用该预设的默认路由与供应商（含已停用）。
* 落地三级出站代理路由（SQLite 升级至 `v58`，整包导入导出升级至 Bundle `v6` 并向下兼容 `v1–v6`）：支持独立设置「上游默认代理」「单供应商代理（跟随上游默认 / 强制直连 / 指定预设，桥接供应商自动继承源供应商，编辑草稿即时作用于 Base URL Ping、OAuth 操作与自定义账户用量脚本测试）」与「AIO 自身代理（覆盖仅 HTTPS 的自动更新检查与下载、Release Notes 与模型价格同步）」。
* 自动将旧版单一全局上游代理配置迁移为命名预设（保留原有空 Bypass 语义，非法旧配置安全降级直连并在界面提示）；增强本地网关自环拦截保护与多级重定向处理语义。

## [0.60.73](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.73) (2026-12-17)

### 细节修正与交互优化

* 重构请求耗时拆解瀑布条配色并统一详情弹窗与原地展开单一配色源：为可同屏出现的 9 个耗时阶段分配浅/深双主题独立高区分度色相，消除灰/蓝/黄多段撞色及原地展开将流式吐字涂灰的问题。
* 优化耗时拆解瀑布条与原地展开可读性：两处瀑布条过滤 `0ms` 空段（弹窗文字图例仍完整保留）并补充各分段 `<阶段名> <耗时>` 悬停提示，原地展开瀑布条加高至 `h-1.5` 并为单段时长严格对应的指标（切换损耗、建连等待、已测得上传耗时、纯吐字）补充同步色点。

## [0.60.72](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.72) (2026-12-16)

### 细节修正与交互优化

* 修正 Token 紧凑数量单位：将十亿级单位由 `G` 修正为行业通用的 `B` 并补充万亿级 `T` 档位（`K / M / B / T`），与图表及 TUI 展示口径保持一致。
* 请求日志行新增双击交互（共享于首页与 `/logs`，常规与简洁模式均生效）：保持单击零延迟原地展开/收起三栏剖析，双击请求行直接打开完整详情弹窗且不在弹窗背后残留展开状态。
* 修正顶栏网关状态中 `Port: xxxxx` 端口文案偏上的对齐问题，统一字阶与偶数盒高并与绿点、状态文案及右侧图标保持光学垂直居中。

## [0.60.71](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.71) (2026-12-16)

### 全站外壳、控件精密化与设置/网关策略居中重构

* 顶部 38px 标题栏融合页面面包屑与一级页签（首页 `概览 | 用量`、供应商 CLI 切换、网关策略 `通用策略 | CX2CC 桥接` 等），移除各页内容区内重复的独立标题栏并切换全站 Full-Bleed 通栏极细线布局；窄窗自动折叠次要文案以保留页签与拖拽区。
* 统一全站桌面端 `13px / 1.42` 基准字阶与精密表单控件：开关收紧至 `18×32px`（`sm` 为 `16×28px`），输入框/下拉框统一 `h-8` 与按钮等高，去除 `RadioGroup` 阴影与全站遗留圆角套盒。
* 首页彻底对齐 `v4` 结构：消除桌面端双重滚动与并发重复展示，将底部独立运行时状态栏（活跃会话 / 供应商限额 / OAuth 配额）收拢至代理记录工具栏右侧并以可收起浮层展开，新增「全部 / 切换 / 重试 / 模型路由异常」快捷筛选。
* 设置页与网关策略页彻底重置为居中单列瑞士分节流（设置 `max-w-[880px]`、网关策略 `max-w-[920px]`）：拆除设置页三栏嵌套与盒装分段器并将「关于应用」移至底部紧凑网格；修复网关策略页左偏及上下栏错位问题。
* 扫尾统一供应商页窄窗分栏断点（`xl:`）与双容器滚动恢复，拆除用量页、首页用量 Tab 及控制台残留盒装分段器，全站统一边沿水平对齐。

## [0.60.70](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.70) (2026-12-16)

### 全站界面重构补齐与交互完善（瑞士极细线 × 哑光石墨）

* 新增请求日志行原地展开三栏剖析（共享于首页与 `/logs`）：点击请求行直接在下方展开全宽内嵌三栏（耗时拆解瀑布 / 路由决策链 / 载荷与响应语义，失败请求附顶部错误诊断条），并保留右上角「完整详情 / 原始数据」入口打开完整详情弹窗。
* 优化首页上方空间密度与 `/logs` 筛选栏：首页 KPI 升级为 4 列（补齐「实时并发」与运行态摘要）并压实中段右侧「按平台拆分 + 单排 6 列用量明细」，释放更多纵向日志可视区域；`/logs` 高级筛选收敛为单排扁平内联查询与同排观测快捷筛选。
* 补齐供应商页（`/providers`）与编辑/导入/分享弹窗体系重构：移除卡片嵌套圆角与彩色胶囊，统一等宽状态与配额排版、右侧可拖拽调用顺序栏及窄屏操作栏换行防裁切。
* 补齐用量分析页（`/usage`）与首页「用量」Tab：统一页签层级与统计摘要行，移除彩色圆点与厚重表格外框，升级可用性时间线为等宽密度条，并优化趋势图隐藏图例的双主题文字可读性。
* 补齐控制台页（`/console`）、网关策略页（`/gateway`）及 CX2CC 桥接页签：控制台收敛顶部工具栏并补齐瑞士表格列头与嵌入式细线展开抽屉；网关策略升级为瑞士双栏分节布局（左侧章节说明 + 右侧紧致配置行）。
* 补齐设置页（`/settings`）、定价匹配/自定义定价弹窗、首页底部运行态展开面板（活跃会话 / 供应商限额 / OAuth 配额）、请求详情错误观察/决策链、熔断弹窗与更新弹窗：彻底移除全站残留的多层套盒与彩色胶囊。

### 代理网络与遥测增强

* 启用上游 HTTP/2 支持，并修正经由本机回环代理转发时的上传耗时与速率展示口径。

## [0.60.69](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.69) (2026-12-16)

### 全站界面重构（瑞士极细线 × 哑光石墨）

* 全面重构双主题色彩与视觉基座：浅色升级为纯净白底 + 1px 极细分割线，暗色升级为低眩光哑光石墨（`#181A1F` / `#1E2026` / `#2C3039`），优化暗色主按钮前景对比度并同步更新图表主题、自定义标题栏、精简侧边栏（`52px` 折叠态）与无框下划线页签（`TabList underline`）。
* 首页重构为全宽上下结构并消除左侧栏嵌套滚动：顶部按需展示纤细熔断告警条与 3 列单色 KPI 条，中段并排呈现用量趋势图、水平平台分布条与紧凑用量明细，下方全幅释放给实时与历史请求日志流，运行态栏（活跃会话 / 供应商限额 / OAuth 配额）收至底部展开不挤占日志视口。
* 重构共享请求日志行与实时进行中行为去框 8 列双层对齐排版（基于 CSS `@container` 响应式列宽）：彻底移除请求行内堆砌的边框胶囊，统一采用纯排版与语义着色展示状态、模型路由与思考等级不一致诊断、`切/跳/重/请` 路由汇总（保留悬停链路浮层）及两端对齐紧身数值列，长模型路由在桌面宽屏与紧凑窗口下均不再截断。
* 全站拉齐代理记录（`/logs`）、详情弹窗、供应商（`/providers`）、用量分析（`/usage`）、控制台（`/console`）、网关策略（`/gateway`）与设置（`/settings`）页面：移除多层框套框与厚重阴影，统一极细线分区、无框下划线筛选与克制单色层次。

## [0.60.68](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.68) (2026-12-15)

### 纯本地代理网关重构与界面瘦身

* 全面聚焦「纯本地 AI API 代理与路由网关」定位并坚持对本机 CLI 零侵入：彻底移除本机 CLI 配置接管、CLI 管理、WSL 同步、MCP/提示词/技能/工作区、生图、会话历史等非代理功能与旧数据库表（SQLite 升级至 `v57`）。
* 新增「网关策略」独立页面，集中管理本地接入端点、通用代理策略、上游重试、模型路由规则、协议整流器与响应修复配置；移除了侧边栏底部重复的网关状态栏，点击标题栏状态胶囊可直达网关策略页。
* 重构首页为纯动态统计驾驶舱：顶部展示按需熔断告警条与核心 KPI（今日/累计消费、缓存命中率圆环、今日请求与近 1 分钟 RPM/TPM），提供「今日 / 近 7 天 / 本月 / 历史」同口径用量明细、支持「近 N 天 / 今日 24h」切换的用量趋势图、按平台消费拆分及底部可折叠运行态栏（活跃会话、供应商限额、OAuth 配额）。
* 精简代理记录页（`/logs`）：去重列表头与重复刷新按钮，高频筛选收拢为单行并将高级条件与快捷观测筛选默认折叠，向下滚动长列表时自动收起筛选栏、回顶恢复。

### 代理稳定性与协议修复

* 修复 Claude OAuth 授权入口与 User-Agent 透传问题，保护官方/OAuth 上游身份不再被全局剥离 `x-anthropic-billing-header`（仅对第三方 API Key 供应商按需清理）。
* 新增并增强多项协议整流器与异常兜底：支持 Gemini 工具调用 `unknown name "id"` 整流、Thinking 与 Effort 冲突整流、Responses 输入规范化，以及更全面的非 SSE 伪 `200` 错误识别；开关统一收口至「网关策略」页。
* 修复 Codex Responses SSE 中转站仅发空白心跳导致的「假活」挂死问题，在收到首条有效输出前执行硬超时截断；补充 `previous_response_id` 增量续话会话粘滞与 `/v1/alpha/search` 隔离；修复模型缺少输出单价时错误按 `0` 计费的问题。
* 全局输入组件关闭自动首字母大写、自动纠错与拼写检查，代理决策链将客户端主动取消（`499`）统一以中性状态展示。

### 供应商增强与 OAuth 额度感知路由

* 新增供应商自定义请求头（Custom Headers）：支持为直连供应商配置额外静态请求头，强制拦截受保护传输头防覆盖、全链路敏感脱敏、同步接入探活与模型目录请求，并兼容 v5 配置备份迁移（单供应商分享与桥接壳严格隔离）。
* 增强供应商管理体验：右侧调用顺序栏点击供应商可自动清空筛选并平滑滚动定位到对应卡片；可用性测试弹窗支持临时自定义测试模型与提示词，且覆盖测试与常规共享探活及熔断器完全隔离。
* 新增 OAuth 额度感知路由、Codex Credits 策略与实时窗口额度预估：支持为直连 OAuth 账号配置最低剩余额度切换阈值与 Codex Credits 续用开关（兼容 spend cap 后继续使用套餐剩余额度），在发送热路径严格按本地快照失败开放、由后台调度器异步节流刷新，基于持久 `usage_ledger` 实时估算 5h/周窗口剩余额度，并统一首页与供应商卡片的实时缓存订阅。

## [0.60.67](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.67) (2026-12-13)

### 可观测性与请求诊断

* 新增单次请求全链路耗时拆解与载荷画像：计量建连等待、32 KiB 零拷贝分块上传耗时与速率（支持 `307/308` 单跳接力）、收到响应头、首包 TTFB、真首字 TTFT、纯吐字耗时/速率及故障切换损耗，并记录入站解码体积、上游实际发送体积/编码、原始响应体积、图片/附件数量与估算大小、消息数和工具定义数（SQLite `v56` 扩展单列 `request_telemetry_json`，兼容历史日志）。
* 新增网络元数据、上游响应语义与流健康度诊断：原子记录出口代理策略与脱敏短标签、HTTP 协议版本、白名单上游请求 ID（逐次尝试独立归属并支持一键复制）、CF-Ray、上游处理耗时与限流余量；在协议桥接前统一提取 Claude / OpenAI Chat / Responses / Gemini 结束原因、工具调用数与思考 Token，并监测流式分片数与最大停顿（下游背压时自动抑制误报）。
* 列表与详情展示增强：首页和 `/logs` 展示图片/大载荷徽章、输出截断预警徽章与非 Codex 显式思考等级；`/logs` 宽屏行新增单次缓存命中率、思考 Token、工具调用与流停顿副指标条；详情页新增彩色耗时瀑布图、载荷明细、网络与响应语义卡片及原始遥测 JSON 折叠段。
* 新增进行中请求实时阶段与 `/logs` 观测快捷筛选：实时卡片展示「准备中 → 上传中（字节进度条）→ 等待响应 → 接收响应」并按需 1 秒节流刷新；`/logs` 新增「含图片」「慢上传 ≥1s」「慢首字 ≥3s」「输出截断」可组合快捷筛选，完整对齐快照分页与实时叠加层。

## [0.60.66](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.66) (2026-12-12)

### 性能优化

* 优化 Rust 网关流式转发热路径，关闭调试日志时跳过逐块 SSE 解析与缓冲克隆，并将 OAuth 401 刷新、限额复核与启动未决日志核销移入阻塞线程池，补齐部分索引与周期限额索引查询。
* 降低后台常驻开销：无探活供应商时退回低频等待并由变更通知唤醒，消除供应商扩展 N+1 查询，为 Windows WSL `ipconfig` 探测补充 5 秒超时与进程清理。
* 优化桌面端首屏与内存占用：移除 `@mdxeditor/editor` 改用轻量只读更新说明组件，按窗口模式拆分主界面/托盘入口并按需加载图表与更新弹窗，优化日志刷新缓存复用、窗口隐藏态轮询收敛与生图图片内存回收。

### 修复与架构清理

* 移除未启用的自研插件元框架、`claude_model_validation`、冗余依赖与僵尸 IPC 命令，精简超过 7.4 万行代码。
* 修复错误兜底与维护页缺失 Windows 无边框标题栏、`claude_settings`/`claude_hooks` 在损坏或非对象 JSON 下静默清零配置、WSL `config.toml` 恢复丢失注释以及 `codex_config` 备份回滚顺序等缺陷。
* 统一 WSL 限流读取、跨平台安全文件系统句柄操作与 `toml_edit` 解析，下沉 OAuth 命令层业务逻辑并精简前端 CLI Manager 与首页/设置重复组件。

## [0.60.65](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.65) (2026-12-12)

### 界面重构

* Windows 桌面端切换为无边框自定义标题栏，集成窗口控制、拖拽、网关状态胶囊、主题切换与侧边栏折叠控制，并避免窗口状态插件还原原生标题栏。
* 全面重构浅色 / 暗色双主题视觉体系、Windows 原生精密字体栈与全局基础 UI 组件，移除网格底纹与彩虹路由光晕并收紧圆角与排版密度。
* 重构一体化顶栏、可折叠精简侧边栏及底部 CLI 代理快捷坞，统一全部 14 个业务页面与启动/维护/错误兜底界面的视觉层次与暗色对比度。

### 安全与依赖

* 升级 `serde_json` 至 `1.0.157`，修复 `RUSTSEC-2026-0649`、`RUSTSEC-2026-0650`、`RUSTSEC-2026-0659` 安全通告。

## [0.60.64](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.64) (2026-11-30)

### 修复

* 网关请求不再依赖 Codex 等 CLI 的配置接管开关，手动配置客户端也可直接使用已启动的网关。
* 修复供应商可用性检测与延迟测速未使用 AIO 上游代理的问题，统一 OAuth、账号用量、模型验证、下载与更新等对外请求的代理配置。
* 启动时先加载上游代理再启动定时检测，更新说明通过后端代理读取。
* 升级数据库、签名、归档和网络依赖，并更新自动更新插件及 Tauri 的兼容版本。

## [0.60.63](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.63) (2026-09-23)

### Highlights

* add a switch to stop forwarding Codex model catalog requests to upstream providers
* keep the switch enabled by default for existing installations

## [AIO Float 0.60.64](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-float-v0.60.64) (2026-09-18)

### Highlights

* keep the Windows dashboard and settings out of the taskbar, including first launch
* retain tray access to show the dashboard, open settings, disable click-through and exit

## [AIO Float 0.60.63](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-float-v0.60.63) (2026-09-18)

### Highlights

* add a subtle one-pixel border to distinguish the floating dashboard from the desktop
* disable q/Q in AIO Float and remove its quit hints from dashboard, details, and help
* preserve terminal TUI shortcuts, tray/context-menu exit, and Ctrl-C
* isolate Float CI and releases from the AIO desktop application, which stays at 0.60.62

## [0.60.62](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.62) (2026-09-17)

### Highlights

* add AIO Float for Windows x64 and macOS ARM64 with the shared TUI dashboard
* add opt-in LAN observation with separate credentials while preserving existing local TUI connections
* redesign Float settings with appearance preview, compact controls, color presets, and connection feedback
* include Float EXE and app ZIP in release downloads and SHA-256 checksums alongside the AIO updater packages

## [0.60.61](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.61) (2026-09-11)

### Highlights

* reset local 5-hour, daily, weekly, and monthly limits independently in provider settings
* restart each selected window immediately and keep future periods anchored to the reset time
* preserve other limit windows, total usage, and historical costs without restarting the gateway

## [0.60.60](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.60) (2026-09-08)

### Highlights

* customize model prices with independent input, output, and cache pricing
* set a model-wide multiplier or individual item multipliers in one form with conflict validation
* apply pricing changes to new completed requests while preserving historical costs

## [0.60.59](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.59) (2026-09-07)

### Highlights

* keep TUI provider snapshots responsive while the macOS app is in the background or tray
* preserve unchanged cross-provider routing when editing a disabled route member
* require a real model answer and valid completion for manual and scheduled provider tests
* show the requested and tested models with readable failure reasons and bounded probe work

## [0.60.58](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.58) (2026-09-05)

### Highlights

* place the estimated token speed marker before the unit in TUI and desktop request logs
* remove the abandoned legacy planning task and stale local-verification references

## [0.60.57](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.57) (2026-09-04)

### Highlights

* align estimated output token speed with the final upstream attempt timing boundary

## [0.60.56](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.56) (2026-09-03)

### Highlights

* show an estimated output token speed in TUI request details when precise timing is unavailable

## [0.60.55](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.55) (2026-08-17)

### Highlights

* add opt-in Codex Responses overload retry compatibility for third-party relays
* preserve original upstream error evidence while rewriting only the client SSE view
* bound streaming rewrite memory and fail open on oversized or incomplete frames

## [0.60.54](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.54) (2026-08-17)

### Highlights

* preserve local and remote compaction modes across narrow TUI request cards
* align cross-provider model routing, route outcomes, and request metrics in the TUI
* split provider availability time and results while tightening multi-worktree verification workflows

## [0.60.53](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.53) (2026-08-14)

### Highlights

* restore live elapsed time for active TUI requests while preserving terminal TTFB
* fix CLI gateway listen rebinding and LAN token reveal timing across tabs
* streamline redundant tests, consolidate CI contracts, and archive completed delivery records

## [0.60.52](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.52) (2026-08-14)

### Highlights

* route compatible model requests across configured providers with guarded fallback behavior
* refine TUI request timing and route summaries
* apply the current nanoid security baseline and close delivery records for completed work

## [0.60.51](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.51) (2026-08-13)

### Highlights

* restore availability circuit recovery after scheduled provider probes
* harden GitHub Actions validation, cloud-only verification, and release promotion
* improve upstream synchronization and multi-worktree delivery safeguards

## [0.60.50](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.50) (2026-08-09)

### Highlights

* complete the final hardening stack across provider usage and availability, cross-restart data reset, gateway authentication, and dependency security

## [0.60.49](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.49) (2026-08-06)

### Highlights

* tighten request observability correctness and ship coordinated plugin, CI, security, cache, and UI hardening

## [0.60.48](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.48) (2026-08-05)

### Highlights

* integrate codebase health fixes, request observability and provider status, immutable candidate promotion, and release tag-fetch recovery

## [0.60.47](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.47) (2026-08-04)

### Highlights

* deliver selective upstream fixes, provider metric trends, in-stream error retry behavior, and tiered CI validation

## [0.60.46](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.46) (2026-08-03)

### Highlights

* refine the macOS tray hover panel and correct quota-aware provider routing

## [0.60.45](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.45) (2026-08-03)

### Highlights

* deliver and close deferred work items PENDING-012 through PENDING-015

## [0.60.44](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.44) (2026-08-03)

### Highlights

* complete TUI and macOS tray observability improvements

## [0.60.43](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.43) (2026-08-03)

### Highlights

* deliver and close deferred work items PENDING-001 through PENDING-011

## [0.60.42](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.42) (2026-08-02)

### Highlights

* align upstream error-response handling and establish durable pending-work governance

## [0.60.41](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.41) (2026-08-02)

### Highlights

* improve model-route notifications and refine TUI selection and visual behavior

## [0.60.40](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.40) (2026-08-02)

### Highlights

* improve home-route tooltip density and repair release-candidate downloads

## [0.60.39](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.39) (2026-08-01)

### Highlights

* add the Observer TUI, cloud-only artifact workflows, and release-signing migration

## [0.60.38](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.38) (2026-07-31)

### Highlights

* restore home overview visibility and archive the completed delivery tasks

## [0.60.37](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.37) (2026-07-31)

### Highlights

* count only live model-inference requests in concurrency metrics

## [0.60.36](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.36) (2026-07-31)

### Highlights

* add Codex compaction-ledger pagination and close request-encoding compatibility work

## [0.60.35](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.35) (2026-07-30)

### Highlights

* normalize compressed Codex requests and make macOS path tests portable

## [0.60.34](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.34) (2026-07-30)

### Highlights

* validate zstd-compressed Codex requests and expose real-time session concurrency

## [0.60.33](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.33) (2026-07-29)

### Highlights

* add active-session concurrency on Home, surface query failures as unavailable state, and reuse verified `main` candidates in releases

## [0.60.32](https://github.com/KNaiFen/aio-coding-hub/releases/tag/aio-coding-hub-v0.60.32) (2026-07-27)

### Features

* add configurable and priority-aware session reuse
* add custom JavaScript provider account usage requests
* move release builds to the public KNaiFen fork

### Bug Fixes

* clear stale session bindings after switching route plans
* apply configured backoff to transport retries before reusing a provider
* fix PowerShell packaging for the Windows portable release ZIP

## [0.60.30](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.29...aio-coding-hub-v0.60.30) (2026-07-21)


### Features

* add provider model catalog UI ([f59cb45](https://github.com/FingerCaster/aio-coding-hub/commit/f59cb4588db1420a7b49c4adb2bdd0c4a745d1c7))
* add provider model discovery and managed profiles ([b444b98](https://github.com/FingerCaster/aio-coding-hub/commit/b444b9819faf25c9c69cf0e2f7e59010240e4ef8))
* complete managed model gateway routing ([71662b6](https://github.com/FingerCaster/aio-coding-hub/commit/71662b622a10ce406839a3e65c3ed9b0ee598508))
* configure managed Codex model capabilities ([ee50ac8](https://github.com/FingerCaster/aio-coding-hub/commit/ee50ac8c55b4a7706b3d72052d0b8f6058b2f2b6))
* expose managed profiles in Codex model picker ([884b258](https://github.com/FingerCaster/aio-coding-hub/commit/884b258a7cddf4bc573e58b8aafb3bd7eb07f98b))


### Bug Fixes

* clear 0.60.30 release blockers ([f7b7ea8](https://github.com/FingerCaster/aio-coding-hub/commit/f7b7ea86ab9c24cb734f761c44eeda1b2cb82529))
* expose reasoning effort for managed Codex models ([85ea3fb](https://github.com/FingerCaster/aio-coding-hub/commit/85ea3fbb143e3926aabb8f62887e4dd9fa8ca883))
* stabilize bundled Codex catalog launch ([6bd591a](https://github.com/FingerCaster/aio-coding-hub/commit/6bd591a38cc68fc12b747b16b645beaad6bf9bdd))

## [0.60.29](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.28...aio-coding-hub-v0.60.29) (2026-07-19)


### Features

* add rule-based transient error retries ([45d01dd](https://github.com/FingerCaster/aio-coding-hub/commit/45d01dd707102d0de8d24497cb49d53f9ed32345))
* collapse provider account usage settings ([ffdba4b](https://github.com/FingerCaster/aio-coding-hub/commit/ffdba4b0721914296bc4f86b78c3336c7dc9e2ce))


### Bug Fixes

* balance provider account usage controls ([9169245](https://github.com/FingerCaster/aio-coding-hub/commit/916924544f82092370ece4ee04e6d34cc08d9590))
* clear Linux Clippy release blockers ([495e9d1](https://github.com/FingerCaster/aio-coding-hub/commit/495e9d1b1275a304c800a432a92427751ccb5fb1))
* decouple autostart from unrelated settings saves ([54ba206](https://github.com/FingerCaster/aio-coding-hub/commit/54ba206e62e37968ba72d535362e6d2a39605a56))
* reorder provider editor configuration sections ([b2277c5](https://github.com/FingerCaster/aio-coding-hub/commit/b2277c5f0c7cb951a79313153c43892ddfd4350f))
* satisfy transient retry Clippy gate ([4f2621a](https://github.com/FingerCaster/aio-coding-hub/commit/4f2621ab30d2e5feebde4e963029e3708bf1156f))
* unify provider account usage labels ([cb5f8f8](https://github.com/FingerCaster/aio-coding-hub/commit/cb5f8f8356c118569d1e50c5ead4908394654e64))

## [0.60.28](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.27...aio-coding-hub-v0.60.28) (2026-07-19)


### Features

* **providers:** 支持安全分享、预览和导入单个供应商配置，导入项默认保持禁用。 ([0fe30af](https://github.com/FingerCaster/aio-coding-hub/commit/0fe30af13155a6b7856ef93f981f092bf5b41fd2))
* **account usage:** 新增可配置的 NewAPI 用户账户余额查询，并兼容模型令牌无限额度与 sub2api 日周期限额，避免展示无法证明语义的余额。 ([4ef9604](https://github.com/FingerCaster/aio-coding-hub/commit/4ef960474b74369f7a0460af7213537dfc0b4a9c))

## [0.60.27](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.26...aio-coding-hub-v0.60.27) (2026-07-18)


### Features

* **providers:** 改进供应商路由与账户用量展示，保留实际请求、统一 gate 跳过和路由跳转的可诊断信息。
* **config:** 配置导入导出现在可在既有 8 MiB Skill 总预算内完整保留大于 1 MiB 的必要 Skill 资源。


### Bug Fixes

* **failover:** 修复多供应商场景中候选被 gate 跳过时可能过早返回 503 的问题；可用候选会继续尝试，跳过原因会被正确记录。
* **account usage:** 手动刷新余额不再被较早的首次或定时查询结果覆盖，并兼容 NewAPI billing 响应及其应用层错误语义。
* **config migration:** 导出和导入对大 Skill 资源保持对称校验，拒绝不完整 bundle、越界路径、符号链接和超预算内容。


### Security and Reliability

* **settings:** 强化设置写入、外部副作用回滚与并发更新保护，避免无关配置被旧状态覆盖。
* **oauth and diagnostics:** 收紧设备授权流程、响应预算与错误脱敏，避免令牌、上游响应和敏感账户信息进入诊断输出。
* **filesystem and image generation:** 加强本地文件、Skill 与图像资产的可信根、路径校验、下载和历史记录边界。

## [0.60.26](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.25...aio-coding-hub-v0.60.26) (2026-07-14)


### Features

* **codex:** add approvals reviewer setting ([aa8f4ef](https://github.com/FingerCaster/aio-coding-hub/commit/aa8f4efa562cfa2d19352e76053def6d7b5920dc))

### Upstream changes

## [0.60.15](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.14...aio-coding-hub-v0.60.15) (2026-07-16)


### Features

* **grok:** 支持供应商 OAuth 登录 ([#348](https://github.com/dyndynjyxa/aio-coding-hub/issues/348)) ([9e19e7c](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e19e7c1b0bb2f1656b806757c7b23c7e0c412d4))
* **image-gen:** 生图页面、并发生成与历史持久化 ([#351](https://github.com/dyndynjyxa/aio-coding-hub/issues/351)) ([656b077](https://github.com/dyndynjyxa/aio-coding-hub/commit/656b07780016b3ed25a7059bbcafbb5a7cc2d531))

## [0.60.14](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.13...aio-coding-hub-v0.60.14) (2026-07-15)


### Features

* **grok:** 接入 Grok CLI 网关 ([#342](https://github.com/dyndynjyxa/aio-coding-hub/issues/342)) ([2deb7e8](https://github.com/dyndynjyxa/aio-coding-hub/commit/2deb7e82ca8672cefd994327990fda4d5ccd9419))

## [0.60.13](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.12...aio-coding-hub-v0.60.13) (2026-07-14)

## [0.60.25](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.24...aio-coding-hub-v0.60.25) (2026-07-14)


### Features

* **gateway:** detect requested versus returned model routing mismatches ([d975b68](https://github.com/FingerCaster/aio-coding-hub/commit/d975b686a5ac47f87af5b61ffa83de4bf24907e8))


### Bug Fixes

* **gateway:** harden model route detection across bridged and streamed responses ([ace4f22](https://github.com/FingerCaster/aio-coding-hub/commit/ace4f22ac0e9588c03b16523124c378fcbdd2ec0))

## [0.60.24](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.23...aio-coding-hub-v0.60.24) (2026-07-13)


### Features

* **codex:** integrate installed model catalog and dynamic reasoning capabilities ([50db2a1](https://github.com/FingerCaster/aio-coding-hub/commit/50db2a181af685c6342d3c7d3e0e425352b172d0))
* **usage:** unify cache, CX2CC, and request-cost semantics ([50db2a1](https://github.com/FingerCaster/aio-coding-hub/commit/50db2a181af685c6342d3c7d3e0e425352b172d0))


### Bug Fixes

* **codex:** preserve continuation usage accounting across the upstream merge ([0943e70](https://github.com/FingerCaster/aio-coding-hub/commit/0943e708526e67a798d57361ea944915627b9011))


### Code Refactoring

* **cli-manager:** streamline reasoning effort controls and descriptions ([3db9a55](https://github.com/FingerCaster/aio-coding-hub/commit/3db9a553bc7188b0cc25e502673041d6cdc6fc14))
* **home:** consolidate cost views into usage and request activity surfaces ([50db2a1](https://github.com/FingerCaster/aio-coding-hub/commit/50db2a181af685c6342d3c7d3e0e425352b172d0))

## [0.60.23](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.22...aio-coding-hub-v0.60.23) (2026-07-11)


### Bug Fixes

* **codex:** remove unsupported minimal reasoning effort ([236c656](https://github.com/FingerCaster/aio-coding-hub/commit/236c65658e4a9fc49fe8c04be3c8db0f820650fb))
* **gateway:** 为后台请求保留尝试进度 ([57198a0](https://github.com/FingerCaster/aio-coding-hub/commit/57198a00937d1991923c832294d81e3d61b2221c))
* **home:** 收敛请求日志生命周期投影 ([5860eda](https://github.com/FingerCaster/aio-coding-hub/commit/5860edad6950c49421c62aaac6da463c3a397aa1))

## [0.60.22](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.21...aio-coding-hub-v0.60.22) (2026-07-10)


### Bug Fixes

* **codex:** stream responses when guard disabled ([0dbfcf9](https://github.com/FingerCaster/aio-coding-hub/commit/0dbfcf9b9ccedcf56f4a910f2ed0ab9ba4ca6a51))

## [0.60.21](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.20...aio-coding-hub-v0.60.21) (2026-07-09)


### Features

* **ui:** 增加用量总耗时展示 ([#334](https://github.com/FingerCaster/aio-coding-hub/issues/334)) ([5a67eb2](https://github.com/FingerCaster/aio-coding-hub/commit/5a67eb2a2e0048204a56d0396c171bdc24aed525))


### Bug Fixes

* **codex:** reload raw config from disk ([8b9731b](https://github.com/FingerCaster/aio-coding-hub/commit/8b9731be7734ac518a4ff252f520a34d3c8d7772))
* **gateway:** ignore terminal stale active requests ([012d70f](https://github.com/FingerCaster/aio-coding-hub/commit/012d70f3ac323b29eb6ab17634d60c5737dc1005))
* **plugins:** stabilize extension host process CI ([ea4001a](https://github.com/FingerCaster/aio-coding-hub/commit/ea4001a5e7ff92f6e204322b3340d0427d014632))
* **settings:** serialize settings writes ([3f54494](https://github.com/FingerCaster/aio-coding-hub/commit/3f54494d0b8230fca05534c4c97d5d82f44bb35d))


### Styles

* format release validation files ([5b2b722](https://github.com/FingerCaster/aio-coding-hub/commit/5b2b7227c4232d3627a36aa64cbc5bb28ae192ed))

## [0.60.20](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.19...aio-coding-hub-v0.60.20) (2026-07-09)


### Features

* **providers:** add optional automatic balance refresh for enabled providers ([2fa0a48](https://github.com/FingerCaster/aio-coding-hub/commit/2fa0a48268d56528e841f403de42ffc4489f4fa2))


### Bug Fixes

* **codex:** harden stable continuation folding and usage accounting ([650b31b](https://github.com/FingerCaster/aio-coding-hub/commit/650b31b1fa00da38b8272b0da1a492c39c99cc71))
* **codex:** remove experimental continuation repair surface ([a3c8f2f](https://github.com/FingerCaster/aio-coding-hub/commit/a3c8f2fd554217a7f2f24cc9c7d399a2f211d067))
* **providers:** adapt segmented controls to dark theme ([de78962](https://github.com/FingerCaster/aio-coding-hub/commit/de789628be6b5742f56b9ae0e9744e78d5fd97b1))
* **providers:** show sub2api plan remaining alongside balance ([8984bba](https://github.com/FingerCaster/aio-coding-hub/commit/8984bbabbad7ce57a720d203d60a17ace23e2007))

## [0.60.11](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.10...aio-coding-hub-v0.60.11) (2026-07-09)


### Bug Fixes

* **plugins:** stabilize extension host process CI ([ea4001a](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea4001a5e7ff92f6e204322b3340d0427d014632))

## [0.60.10](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.9...aio-coding-hub-v0.60.10) (2026-07-09)


### Bug Fixes

* **gateway:** arm request abort guard before active-request registration ([49d590c](https://github.com/dyndynjyxa/aio-coding-hub/commit/49d590c4df63a4cd9a1428cb5cbacb58b1d0f080))
* **home:** keep freshness watchdog alive while a recent log row lacks terminal state ([46ce59e](https://github.com/dyndynjyxa/aio-coding-hub/commit/46ce59eebce5ad962592db6121c9e77ae8cc0044))
* **home:** keep signal-driven request log refresh alive while backgrounded ([4ed3b4b](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ed3b4b4d89ef840813e3f32e2ccc0a6ccd1e432))

## [0.60.9](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.8...aio-coding-hub-v0.60.9) (2026-07-07)


### Bug Fixes

* **home:** refresh stale request log activity ([dc30559](https://github.com/dyndynjyxa/aio-coding-hub/commit/dc30559e63ed37d3946ca2f6b8061bc5d3cc6c33))

## [0.60.19](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.18...aio-coding-hub-v0.60.19) (2026-07-06)


### Bug Fixes

* **codex:** restore continuation repair timeout policy ([4dc3401](https://github.com/FingerCaster/aio-coding-hub/commit/4dc3401d785e8a2887253e98e59c7998d9cb49d5))
* **providers:** compact account usage display ([bda1fad](https://github.com/FingerCaster/aio-coding-hub/commit/bda1fadb61a7b8af0838f5196776e755ccca1a1f))

## [0.60.8](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.7...aio-coding-hub-v0.60.8) (2026-07-05)


### Features

* **gateway:** 熔断跳过归因落库并在日志详情展示原因与冷却时间 ([530e6d3](https://github.com/dyndynjyxa/aio-coding-hub/commit/530e6d3b16815b67bf5fe036fc356cfab267b2c8))
* **settings:** 请求日志留存策略可见并提供数据库压缩入口 ([c23e4bd](https://github.com/dyndynjyxa/aio-coding-hub/commit/c23e4bd7f19355dba75afa63bec19666ae613c7f))


### Bug Fixes

* **gateway:** 流式空闲超时在流式转发路径真正生效 ([6197e81](https://github.com/dyndynjyxa/aio-coding-hub/commit/6197e81046867e229f0e1dfe0a98f1bf311a484a))
* **ui:** failover 徽章推导与落库语义收敛并清理状态死代码 ([5b5eae8](https://github.com/dyndynjyxa/aio-coding-hub/commit/5b5eae8ee0088b0be407e64acd2a36426768976b))


### Code Refactoring

* **gateway:** 熔断通知文案迁移前端渲染并删除后端文本构造 ([5cd4915](https://github.com/dyndynjyxa/aio-coding-hub/commit/5cd49151d1ea93034d0e371a3d68aa09800f10f7))
* **ui:** 拆分 HomeLogShared 杂物间为三个单一职责模块 ([8590f3f](https://github.com/dyndynjyxa/aio-coding-hub/commit/8590f3f04fdbfc2529d754ac90e93c189af81540))
* **ui:** 清理 review 发现的 P2 项并移除 traceRoute skipped 死分支 ([ddf131f](https://github.com/dyndynjyxa/aio-coding-hub/commit/ddf131fe735a4459d4ed0e177dd1b4c82063bb93))
* **ui:** 网关事件 payload 类型改由 Specta 生成派生 ([85b4007](https://github.com/dyndynjyxa/aio-coding-hub/commit/85b40072327181f00e2efe7020353dbcf4fbe9ab))

## [0.60.7](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.6...aio-coding-hub-v0.60.7) (2026-07-05)


### Features

* **ui:** 请求日志错误卡片展示失败尝试归因摘要 ([bdca955](https://github.com/dyndynjyxa/aio-coding-hub/commit/bdca955f9ce48c2abfd1a1ae33a29aeace322f2b))


### Bug Fixes

* **gateway:** 识别 compact 请求并放宽首字节超时至 300 秒 ([bbbdeaf](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbbdeaf019f93b3069d8a554647c24ef5813fd8c))

## [0.60.6](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.5...aio-coding-hub-v0.60.6) (2026-07-03)

## [0.60.18](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.17...aio-coding-hub-v0.60.18) (2026-07-05)


### Features

* **providers:** add account usage display ([6396d35](https://github.com/FingerCaster/aio-coding-hub/commit/6396d35a84ed7fe2babac99d93105014e1012911))


### Bug Fixes

* repair codex continuation response contract ([d508a4e](https://github.com/FingerCaster/aio-coding-hub/commit/d508a4eae5e64a22d06c048967b5bd1c94e2bba3))

## [0.60.17](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.16...aio-coding-hub-v0.60.17) (2026-07-05)


### Features

* merge upstream main through 0.60.6 with WebView watchdog recovery, gateway event contracts, request-log retention, usage cache-rate semantics, and release pipeline updates ([6855df8](https://github.com/FingerCaster/aio-coding-hub/commit/6855df8441af73965164b148535c05ceb9085839))


### Bug Fixes

* preserve fork release identity and manual release gates after upstream reconciliation ([5e1e71e](https://github.com/FingerCaster/aio-coding-hub/commit/5e1e71e0ccd59c1272d89225609f33add608c015))
* make request log retention purge portable ([72f825d](https://github.com/FingerCaster/aio-coding-hub/commit/72f825d35e9f6368c86f5431dac5b56de57151f0))
* clean provider validation review findings ([fb47fe2](https://github.com/FingerCaster/aio-coding-hub/commit/fb47fe223d38412eefe890a945adb7aa728324dd))

## [0.60.16](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.15...aio-coding-hub-v0.60.16) (2026-07-04)


### Features

* unify Codex reasoning guard ([9918684](https://github.com/FingerCaster/aio-coding-hub/commit/99186846e232056437830f18b21e63b3f038bf35))


### Bug Fixes

* clarify unified reasoning guard legacy paths ([d219fd3](https://github.com/FingerCaster/aio-coding-hub/commit/d219fd365fae11765c2393c7b6123bafba4d8bb6))
* repair request logs schema and dialog ACL ([476c4b1](https://github.com/FingerCaster/aio-coding-hub/commit/476c4b124d97d48b4867d5df7deea61e7d327a4b))
* satisfy release validation after reasoning guard merge ([d6f68f5](https://github.com/FingerCaster/aio-coding-hub/commit/d6f68f5e7c9ea7e2cd0c3c6ca34f148f519e8bcc))

## [0.60.15](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.14...aio-coding-hub-v0.60.15) (2026-07-03)


### Features

* **codex:** sync degradation intercept update branch ([8b8d01c](https://github.com/FingerCaster/aio-coding-hub/commit/8b8d01c3578e85772f50d24d5688678edcd5ff0f))
* sync degradation intercept update branch ([7088dcf](https://github.com/FingerCaster/aio-coding-hub/commit/7088dcf45e7b8d07a26e1e63a20b9f3e3967b75f))


### Bug Fixes

* keep plugin wasm sdk for ci compatibility ([b53ca12](https://github.com/FingerCaster/aio-coding-hub/commit/b53ca123a9272dde862626b8058856fbd3c3f888))
* satisfy ci contract and cargo audit ([7491e1a](https://github.com/FingerCaster/aio-coding-hub/commit/7491e1aeee449bf4b66df377c20524099d58076e))
* unblock degradation intercept pr ci ([3dcb062](https://github.com/FingerCaster/aio-coding-hub/commit/3dcb062d34c7756b6d43b06b0b6b31cbe39fdf4a))

## [0.60.14](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.13...aio-coding-hub-v0.60.14) (2026-07-01)


### Bug Fixes

* avoid requiring Codex to be closed when saving non-provider Codex config fields
* keep the custom Codex reasoning guard hit label inside the guard details dialog
* call `tasklist` directly when checking for a running Codex process on Windows


### Tests

* add regression coverage for non-provider Codex config saves while Codex is running
* update Codex tab coverage for the guard hit label dialog placement

## [0.60.13](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.12...aio-coding-hub-v0.60.13) (2026-07-01)


### Bug Fixes

* add customizable Codex reasoning guard hit labels across settings, logs, and request details
* show `预算耗尽后切换模型` when Codex reasoning guard fallback switches models, and prefer the actual fallback model in success request logs
* fix Codex bridge provider availability and bridge revert flows after the earlier 0.60.12 merge drift


### Tests

* lock the Codex reasoning guard fallback log visibility with frontend and Rust regression coverage
* rerun the full verification matrix: front-end unit shards, Tauri tests, lint, typecheck, formatting, generated bindings, cargo check, and clippy

## [0.60.12](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.11...aio-coding-hub-v0.60.12) (2026-07-01)


### Features

* add Codex bridge model mapping so translated Codex requests can target non-Codex upstream models, including exact mappings such as `gpt-5.5` to `deepseek-chat` plus a default fallback such as `deepseek-reasoner`
* persist Codex bridge model mapping through provider CRUD, provider duplication, generated bindings, MSW mocks, and gateway bridge preparation
* apply provider model mapping during Codex-to-OpenAI Chat Completions and Codex-to-Anthropic Messages translation instead of preserving the original Codex model unconditionally
* split Codex reasoning guard statistics by model and reasoning effort after merging `b4ceeea5`
* replace the Codex reasoning guard stats scope buttons with a single date-range selector that defaults to today and supports 今天, 昨天, 近24小时, 近7天, 近14天, 近30天, 本月, 上月, custom start/end dates, 应用, and 刷新


### Bug Fixes

* reset provider runtime state when Codex bridge model mapping changes so active proxy behavior picks up the new upstream model routing
* keep legacy flat provider `model_mapping_json` imports readable while writing the new structured mapping shape
* remove the obsolete “本次应用打开后统计” and “全部统计” Codex reasoning guard stats paths from the page data model and tests
* regenerate Tauri bindings for the new `ModelMapping` provider fields


### Tests

* add Codex bridge e2e coverage for exact and default model mapping behavior
* update provider editor, provider service, MSW, page model, and Codex tab tests for model mapping and date-only reasoning guard stats
* run full local verification: front-end unit shards, Tauri tests, lint, typecheck, formatting, generated bindings, cargo check, and clippy

## [0.60.11](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.10...aio-coding-hub-v0.60.11) (2026-07-01)


### Features

* add Codex bridge provider support for chat/completions and messages-compatible endpoint flows ([cacc253](https://github.com/FingerCaster/aio-coding-hub/commit/cacc253), [e5dd1e4](https://github.com/FingerCaster/aio-coding-hub/commit/e5dd1e4))
* add concurrent Codex reasoning guard retry fallback with model fallback handling ([547df7a](https://github.com/FingerCaster/aio-coding-hub/commit/547df7a))
* add date-range filtering for Codex reasoning guard statistics, including session, all-time, and custom windows ([8aed9e1](https://github.com/FingerCaster/aio-coding-hub/commit/8aed9e1))
* add Codex guard stats scope controls across the merged stats UI and query flow ([8ca244d](https://github.com/FingerCaster/aio-coding-hub/commit/8ca244d))


### Bug Fixes

* classify fake-200 quota/error bodies before bridge response translation so provider failover keeps `GW_FAKE_200` semantics ([401099a](https://github.com/FingerCaster/aio-coding-hub/commit/401099a))
* handle empty Codex response streams without breaking request logging or stream completion ([6703616](https://github.com/FingerCaster/aio-coding-hub/commit/6703616))
* add Codex provider sync support and harden backup restore rollback behavior ([e195b7b](https://github.com/FingerCaster/aio-coding-hub/commit/e195b7b))
* clarify Codex provider sync process-check errors and stabilize the related bindings/tests ([6d31227](https://github.com/FingerCaster/aio-coding-hub/commit/6d31227), [070e60e](https://github.com/FingerCaster/aio-coding-hub/commit/070e60e))
* satisfy strict Clippy checks for Codex guard retry internals after the branch merges ([0466003](https://github.com/FingerCaster/aio-coding-hub/commit/0466003))


### Tests

* update Codex stats query expectations for the merged date-range stats API ([3cacc8f](https://github.com/FingerCaster/aio-coding-hub/commit/3cacc8f))
* refresh generated Tauri bindings after the merged gateway and provider-sync changes ([478d729](https://github.com/FingerCaster/aio-coding-hub/commit/478d729))
* run and restore the full local verification matrix, including unit shards, Tauri tests, e2e, build, plugin SDK, create-aio-plugin, and WASM SDK checks ([9ba0191](https://github.com/FingerCaster/aio-coding-hub/commit/9ba0191))


### Build System

* skip stale release-PR changelog checks during publish-triggered release workflow runs ([ed21da1](https://github.com/FingerCaster/aio-coding-hub/commit/ed21da1))
* fix repository-wide Prettier checks by ignoring OMX runtime state and WiX XML fragments, then formatting the tracked source/config files Prettier owns ([9ba0191](https://github.com/FingerCaster/aio-coding-hub/commit/9ba0191))


### Documentation

* add fork disclaimer to the README so users know this fork owns the current update/release channel ([0beb2bb](https://github.com/FingerCaster/aio-coding-hub/commit/0beb2bb))

## [0.60.10](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.9...aio-coding-hub-v0.60.10) (2026-06-30)


### Features

* add Codex guard stats scope toggle ([4b7ed85](https://github.com/FingerCaster/aio-coding-hub/commit/4b7ed858fcea0020100420aa36a3799c0f173aea))


### Bug Fixes

* update vulnerable quinn proto lockfile ([8eca75f](https://github.com/FingerCaster/aio-coding-hub/commit/8eca75fcbb0a84d27142315cc71dec3fb22f3bc8))

## [0.60.9](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.8...aio-coding-hub-v0.60.9) (2026-06-29)


### Bug Fixes

* **release:** avoid duplicate Windows app manifest ([0ce1e6e](https://github.com/FingerCaster/aio-coding-hub/commit/0ce1e6e8f75e0eb0ce4f5a7fedc61a012a784e12))

## [0.60.8](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.7...aio-coding-hub-v0.60.8) (2026-06-29)


### Features

* add codex reasoning guard backoff ([32b88bb](https://github.com/FingerCaster/aio-coding-hub/commit/32b88bb653069c7cb0b64c46c79d19786d0ece06))


### Bug Fixes

* **home:** reconcile realtime request state by trace id ([41f8774](https://github.com/FingerCaster/aio-coding-hub/commit/41f8774fe0662d11d7d33ef8bf800c11a25b2ab9))

## [0.60.7](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.6...aio-coding-hub-v0.60.7) (2026-06-29)


### Bug Fixes

* **home:** show live codex reasoning effort ([42d03fa](https://github.com/FingerCaster/aio-coding-hub/commit/42d03fa))

## [0.60.6](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.5...aio-coding-hub-v0.60.6) (2026-06-29)


### Bug Fixes

* update dialog changelog links ([5aa2b92](https://github.com/FingerCaster/aio-coding-hub/commit/5aa2b92))

## [0.60.5](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.4...aio-coding-hub-v0.60.5) (2026-06-29)


### Features

* add configurable upstream retry policy ([f148f69](https://github.com/FingerCaster/aio-coding-hub/commit/f148f69))
* **home:** show reasoning token metrics ([3647475](https://github.com/FingerCaster/aio-coding-hub/commit/3647475))


### Bug Fixes

* **codex:** accept default reasoning guard compare mode ([4970211](https://github.com/FingerCaster/aio-coding-hub/commit/4970211))
* request log token display and msi shortcut warning ([3f40124](https://github.com/FingerCaster/aio-coding-hub/commit/3f40124))
* show Codex reasoning effort in request logs ([4426cd3](https://github.com/FingerCaster/aio-coding-hub/commit/4426cd3))
* **tauri:** embed example manifest for type export ([1effa07](https://github.com/FingerCaster/aio-coding-hub/commit/1effa07))

## [0.60.4](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.3...aio-coding-hub-v0.60.4) (2026-06-28)


### Features

* **codex:** add model-aware reasoning guard stats and ui ([7e7b011](https://github.com/FingerCaster/aio-coding-hub/commit/7e7b011a94ea640e9ccfc5289d37777389ae28f1))

## [0.60.3](https://github.com/FingerCaster/aio-coding-hub/compare/aio-coding-hub-v0.60.2...aio-coding-hub-v0.60.3) (2026-06-28)


### Features

* add codex reasoning guard compare modes ([0b6d324](https://github.com/FingerCaster/aio-coding-hub/commit/0b6d324))


### Bug Fixes

* correct guard-aware TTFB tracking and display ([bfa1491](https://github.com/FingerCaster/aio-coding-hub/commit/bfa1491))
* use fork-owned update sources ([aaeb366](https://github.com/FingerCaster/aio-coding-hub/commit/aaeb366))

## [0.60.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.1...aio-coding-hub-v0.60.2) (2026-06-21)


### Features

* add Codex OAuth reset quota controls ([3bc184b](https://github.com/dyndynjyxa/aio-coding-hub/commit/3bc184b0da93f6edf212d0cfc4a1665c7ca000f8))


### Bug Fixes

* keep long-running request logs visible ([6c4e3aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/6c4e3aa7a56b4c26a7c9bb78cbe590cc3439ce34))
* **providers:** delete request logs with usage cleanup ([a6b1705](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6b170509ca9e4010410c346b2bff076d2749044))


### Code Refactoring

* **claude-validation:** 移除Claude模型验证相关组件和实现 ([dfde520](https://github.com/dyndynjyxa/aio-coding-hub/commit/dfde520166d1d79f8961de8af730316a2c00fa73))
* **providers:** 删除 Provider 时支持清理用量统计 ([0393a75](https://github.com/dyndynjyxa/aio-coding-hub/commit/0393a758065f0107646205b869ce4638bed595e0))

## [0.60.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.60.0...aio-coding-hub-v0.60.1) (2026-06-15)


### Features

* **app:** 优化升级检测以支持GitHub发布内容回退 ([8fa895f](https://github.com/dyndynjyxa/aio-coding-hub/commit/8fa895fe8a9cb0cb6b40622c3fd770faeef9bc9d))


### Bug Fixes

* **providers:** enable provider card drag handle ([560db46](https://github.com/dyndynjyxa/aio-coding-hub/commit/560db46793c409418eb5d18b2f40ea3666febdb8))
* **release:** keep pre-1.0 features as patch releases ([1e9d19e](https://github.com/dyndynjyxa/aio-coding-hub/commit/1e9d19e0b72f0906a922a7d6c16437b66bac62dd))
* **release:** patch-bump pre-1.0 features ([519b8f5](https://github.com/dyndynjyxa/aio-coding-hub/commit/519b8f5b8fca0ad94c570743e22361823fe79ab6))
* **release:** prepare 0.60.1 patch ([97d59e6](https://github.com/dyndynjyxa/aio-coding-hub/commit/97d59e65ae63bca7c9946a5e3333f2ee7a631f32))

## [0.60.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.56.0...aio-coding-hub-v0.60.0) (2026-06-14)


### Features

* complete Claude/Codex unified plugin system ([#296](https://github.com/dyndynjyxa/aio-coding-hub/issues/296)) ([ae4734b](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae4734b6548f5e6808e587b4f6e36d6a9fba503b))
* **providers:** 支持 Codex 设备码 OAuth 登录 ([#279](https://github.com/dyndynjyxa/aio-coding-hub/issues/279)) ([16ac1b6](https://github.com/dyndynjyxa/aio-coding-hub/commit/16ac1b621d39e76b1b48d3044b89afcd22f36b8d))


### Bug Fixes

* **cli:** normalize CLI version comparison ([4590af0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4590af00dfc39939e4ae162f7bdd6c84c935aff6)), closes [#289](https://github.com/dyndynjyxa/aio-coding-hub/issues/289)
* **skills:** 修复外来 managed skill 刷新识别 ([1ab7378](https://github.com/dyndynjyxa/aio-coding-hub/commit/1ab7378c8d66db0b3319f3a080cc14504ab99a16))
* 保留供应商编辑后的列表滚动位置 ([#291](https://github.com/dyndynjyxa/aio-coding-hub/issues/291)) ([42271ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/42271ecef5be84db88545eb93ed5c683b14ebdcc))


### Styles

* **ui:** 统一对话框最大宽度及交互样式调整 ([94ea461](https://github.com/dyndynjyxa/aio-coding-hub/commit/94ea461bf032d448ca2616ff37cf988efb620e70))


### Miscellaneous

* **release:** set next release to 0.60.0 ([9346fe3](https://github.com/dyndynjyxa/aio-coding-hub/commit/9346fe3ea6c3d7cc3a8a9fa4522e2c9e0e32c7b8))

## [0.56.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.55.0...aio-coding-hub-v0.56.0) (2026-06-04)


### Features

* **providers:** 复制供应商时副本插入到源供应商下方 ([#249](https://github.com/dyndynjyxa/aio-coding-hub/issues/249)) ([5888a60](https://github.com/dyndynjyxa/aio-coding-hub/commit/5888a6009dab29dddec40dae6b44ecb62ae08083))


### Bug Fixes

* **skills:** list Windows linked local skills ([36296bd](https://github.com/dyndynjyxa/aio-coding-hub/commit/36296bd2b2a5990a5dae06e299e518bfb5531895))

## [0.55.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.54.0...aio-coding-hub-v0.55.0) (2026-06-03)


### Features

* **skills:** 支持按仓库单独刷新技能发现 ([83d112b](https://github.com/dyndynjyxa/aio-coding-hub/commit/83d112bd4b33ccbf23ff00bd99a5021651460561))


### Code Refactoring

* **ui:** 统一原子组件浮层圆角/阴影/焦点环/状态色 ([18ad29d](https://github.com/dyndynjyxa/aio-coding-hub/commit/18ad29d5c32c80ae67c9f4752d675b0ca9f5653f))
* **ui:** 补齐 Select/Textarea/TabList 焦点环一致性 ([be9b9bd](https://github.com/dyndynjyxa/aio-coding-hub/commit/be9b9bd6c391460c5b06af298bed650c50a6f481))


### Styles

* **layout:** 统一外壳节奏与 Sidebar 精修 ([bcfb24e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcfb24e3d38311f0eb039e6dca4858fc24749f53))
* **pages:** 统一页面垂直节奏与表单控件 token ([5ed53bf](https://github.com/dyndynjyxa/aio-coding-hub/commit/5ed53bfc4346e335d47608d3056ae0daaaf490d1))
* **skills:** 重构技能卡片布局并清理硬编码 ([e165343](https://github.com/dyndynjyxa/aio-coding-hub/commit/e1653438e1307917c5ee27d045e4e160fde24676))
* **tokens:** 新增阴影语义 token 并注册 display 字体 ([c9ee72a](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9ee72a9d54eedc92cc01ca0887d5f6935e0b19a))

## [0.54.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.53.0...aio-coding-hub-v0.54.0) (2026-06-03)


### Features

* **config:** 优化release-please配置的changelog分区 ([69315b7](https://github.com/dyndynjyxa/aio-coding-hub/commit/69315b7543bacf590ed25392ed0fa6940307b681))


### Code Refactoring

* **proxy:** 移除内部请求标记相关代码并简化测试逻辑 ([5f16257](https://github.com/dyndynjyxa/aio-coding-hub/commit/5f1625707dd1df85de460463e2901864080eb7c6))

## [0.53.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.52.1...aio-coding-hub-v0.53.0) (2026-06-02)


### Features

* **proxy:** 本地拦截处理CX2CC Claude计数Token请求 ([9fa1201](https://github.com/dyndynjyxa/aio-coding-hub/commit/9fa12019f9e0c1a641f31419fa730cca6f813e47))


### Bug Fixes

* **gateway:** prioritize Claude model slots before thinking fallback ([95d5ece](https://github.com/dyndynjyxa/aio-coding-hub/commit/95d5ece7fe80e03b834b56e3e4cb394c7c952a8c))
* **scripts:** 修复pnpm audit命令参数以只检查生产依赖 ([d0bc737](https://github.com/dyndynjyxa/aio-coding-hub/commit/d0bc737cbb054aedac97c4a75c596de438364e8f))

## [0.52.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.52.0...aio-coding-hub-v0.52.1) (2026-05-28)


### Bug Fixes

* **windows:** hide native titlebar icon ([06f7d70](https://github.com/dyndynjyxa/aio-coding-hub/commit/06f7d70d951ec1333dbecd2d2091b362af15ac95))

## [0.52.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.51.1...aio-coding-hub-v0.52.0) (2026-05-28)


### Features

* **sidebar:** 在Windows运行环境中隐藏侧边栏Logo ([15b9bcf](https://github.com/dyndynjyxa/aio-coding-hub/commit/15b9bcfc18178871cc1c95369dec227e82a1ca93))

## [0.51.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.51.0...aio-coding-hub-v0.51.1) (2026-05-28)


### Bug Fixes

* **sidebar:** restore repair button accessibility ([ce38ce8](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce38ce82cb189eefa66480657e2fea7bcf37b7e4))

## [0.51.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.50.0...aio-coding-hub-v0.51.0) (2026-05-27)


### Features

* **sidebar:** 优化侧边栏主题按钮样式和全局样式变量 ([fda23a8](https://github.com/dyndynjyxa/aio-coding-hub/commit/fda23a8f11c669c134f17931073bad2f501e9fe0))

## [0.50.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.49.0...aio-coding-hub-v0.50.0) (2026-05-27)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))
* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))
* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **app:** 集成应用启动状态管理和展示组件 ([2c7eb80](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c7eb802e5317e12105eceed9533d3865b69b201))
* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **circuit-breaker:** 支持运行时动态更新断路器配置 ([3cb8722](https://github.com/dyndynjyxa/aio-coding-hub/commit/3cb87220345020ea8916f192ac6c84281d2736f2))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli_proxy:** 添加自动同步以修复代理配置漂移问题 ([0a7b856](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a7b856e87d62fd3be84f6314a89f3f1a6706e92))
* **cli_sessions:** 优化 Claude-CLI 项目路径解析和工作目录提取 ([a0024ac](https://github.com/dyndynjyxa/aio-coding-hub/commit/a0024acf6c2e3bc1615d304d6ae681fbb4550371))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** 在通用配置页新增上游代理相关设置支持 ([0b2489f](https://github.com/dyndynjyxa/aio-coding-hub/commit/0b2489f4c201af5daba697b4f272ca6de5767e54))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持 Claude Code 环境变量配置并修复网关重置缓存 ([#192](https://github.com/dyndynjyxa/aio-coding-hub/issues/192)) ([b41a2cf](https://github.com/dyndynjyxa/aio-coding-hub/commit/b41a2cfad6a964fe3f7dd9bd97a3db523bcc59b4))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **deps:** 新增 react-markdown 和 tailwindcss 排版插件依赖 ([a58f747](https://github.com/dyndynjyxa/aio-coding-hub/commit/a58f7477ba4c35f4f0c5b4812d985c8294cf8cf3))
* **deps:** 添加 @mdxeditor/editor 依赖 ([8da488a](https://github.com/dyndynjyxa/aio-coding-hub/commit/8da488a5c0296b793eb184d0a081f09eda14af2e))
* **domain:** 优化按小时统计总 token 计算方式 ([8f3df70](https://github.com/dyndynjyxa/aio-coding-hub/commit/8f3df7039eb5b66d1780359e0ecbface88d3bec9))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** Circuit Breaker 引入 5 分钟滑动窗口衰减与 HalfOpen 渐进恢复 ([f90e59e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f90e59e3e72b5ff889ce37c1e8e9a225f15e7de3))
* **gateway:** Session TTL 改为滑动窗口，每次使用自动续期 ([3a6cb5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a6cb5c631c733133c96aa172be7e445d85444dd))
* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))
* **gateway:** 增强上游错误处理与界面错误详情展示 ([85f67c4](https://github.com/dyndynjyxa/aio-coding-hub/commit/85f67c4c1ffe08d102883458a2d9d29e0b2b98cf))
* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** 在主面板中添加 OAuth 配额标签页及相关刷新功能 ([fd8e57b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd8e57b820ad780140c4284a71ab31d9d25eac6e))
* **home:** 支持Codex优先服务层并展示fast徽章 ([bbdb79d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbdb79d8940473fb81847b60c238f78415a7f504))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* implement batch 1-2 issues ([#19](https://github.com/dyndynjyxa/aio-coding-hub/issues/19), [#225](https://github.com/dyndynjyxa/aio-coding-hub/issues/225), [#226](https://github.com/dyndynjyxa/aio-coding-hub/issues/226), [#227](https://github.com/dyndynjyxa/aio-coding-hub/issues/227), [#228](https://github.com/dyndynjyxa/aio-coding-hub/issues/228), [#231](https://github.com/dyndynjyxa/aio-coding-hub/issues/231)) ([#232](https://github.com/dyndynjyxa/aio-coding-hub/issues/232)) ([83b9f6e](https://github.com/dyndynjyxa/aio-coding-hub/commit/83b9f6e788523bfd9411a21ad5beea10e478209f))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-chain:** 优化展示故障切换尝试详情和错误结构化信息 ([e2d530f](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2d530fceb3fcf52e9a7745847b13963e854994c))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 实现供应商编辑器和多功能配置组件 ([e9f2a45](https://github.com/dyndynjyxa/aio-coding-hub/commit/e9f2a45f64b30c12b66ddad13cf378cccfd4d3a7))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加 OAuth 限制重置倒计时 & 修复托盘退出重启问题 ([#168](https://github.com/dyndynjyxa/aio-coding-hub/issues/168)) ([4ca1248](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ca124860c48fd3764ecf1da861adef072267ba7))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 丰富错误详情上下文并优化请求记录错误展示 ([1ac8eef](https://github.com/dyndynjyxa/aio-coding-hub/commit/1ac8eefbf6107de383ee349abb5ee0e89c774a6f))
* **proxy:** 优化 Codex 上游请求的 continuation ID 重试机制 ([7aad32c](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aad32c63b19c13534ccb9deeac7ed28dc0031cb))
* **proxy:** 增加活动排序模式ID支持并改进失败重试逻辑 ([3383982](https://github.com/dyndynjyxa/aio-coding-hub/commit/33839827e36cf7af495174cd809d185c4144d0f1))
* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **service:** 增加辅助函数 mapGeneratedCommandResponse ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **settings:** 新增cx2cc配置项并添加序列化支持 ([3afaa64](https://github.com/dyndynjyxa/aio-coding-hub/commit/3afaa64ca0ca7c505a83a9906218ba3167769cd0))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 支持推理强度新增等级xhigh ([36dbb77](https://github.com/dyndynjyxa/aio-coding-hub/commit/36dbb773c94f7acaa9d1a9e6ed68d8df02d6c950))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri-domain:** 增强Provider可用性状态检测逻辑 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **tauri-infra-claude_hooks:** 支持合并已有Hook Group中的未知字段和Hook条目 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **theme:** 支持 Windows 系统主题跟随 ([#218](https://github.com/dyndynjyxa/aio-coding-hub/issues/218)) ([71b7b5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/71b7b5df0310657d7919b8ba1b3c29ebcc37c70d))
* **ui:** 优化首页最近代理记录卡片展示与预览数据 ([#181](https://github.com/dyndynjyxa/aio-coding-hub/issues/181)) ([c5a0068](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5a0068ac81e6d97fd9a021c346ee7f0024da42d))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 建立 shadcn 标准设计系统并完成 UI 层 token 迁移 ([194048f](https://github.com/dyndynjyxa/aio-coding-hub/commit/194048f98ecdfa982d284c303ad14ef2a0bdb0d2))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **ui:** 设置与首页展示优化，并修复 Node 24 下 pre-push 单测问题 ([#169](https://github.com/dyndynjyxa/aio-coding-hub/issues/169)) ([165db18](https://github.com/dyndynjyxa/aio-coding-hub/commit/165db18dce650cee175a8df07f9bc80168575aab))
* **ui:** 首页个性化布局新增今日供应商用量总览 ([#222](https://github.com/dyndynjyxa/aio-coding-hub/issues/222)) ([07e3f92](https://github.com/dyndynjyxa/aio-coding-hub/commit/07e3f929f1102c54162b1a70cc842e5f1acbb151))
* **ui:** 首页最近代理记录与配置信息展示优化 ([#185](https://github.com/dyndynjyxa/aio-coding-hub/issues/185)) ([84d98ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/84d98ef1b0489bb64e83f577c355a4780fe07227))
* **update:** 更新对话框展示更新日志 ([#171](https://github.com/dyndynjyxa/aio-coding-hub/issues/171)) ([c55ccb2](https://github.com/dyndynjyxa/aio-coding-hub/commit/c55ccb2cb1fc18b1e109f41192a4362f3a4ff8af))
* **usage:** 新增供应商可用率时间线功能模块 ([8ab09b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/8ab09b1356d069dcbb7002c53a01038aa5a5a216))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))
* 优化首页用量面板的日期详情、文件夹筛选和列表展示 ([#242](https://github.com/dyndynjyxa/aio-coding-hub/issues/242)) ([5218ec5](https://github.com/dyndynjyxa/aio-coding-hub/commit/5218ec5cb48210a40ac1ba36d405fd096f33f6b9))
* 展示 Claude 模型映射 ([#236](https://github.com/dyndynjyxa/aio-coding-hub/issues/236)) ([5554b46](https://github.com/dyndynjyxa/aio-coding-hub/commit/5554b468583f5fd287d9b4c31ea40cdfeb5ec36c))
* 支持 CX2CC 使用当前 AIO 服务 Codex 网关作为来源 ([#194](https://github.com/dyndynjyxa/aio-coding-hub/issues/194)) ([2bf7117](https://github.com/dyndynjyxa/aio-coding-hub/commit/2bf7117585f20e03971831a04bd721fb6f620d67))
* 首页新增 Token 用量面板 ([#204](https://github.com/dyndynjyxa/aio-coding-hub/issues/204)) ([4513106](https://github.com/dyndynjyxa/aio-coding-hub/commit/45131069f2d67a0c909c1558102305f1cfe41028))


### Bug Fixes

* **app:** 修复启动状态空值判断，改进Cx2cc选项卡状态管理 ([654eb78](https://github.com/dyndynjyxa/aio-coding-hub/commit/654eb7843fe48c3393d4119f89510de7462a0442))
* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复Rust测试线程数为单线程运行 ([87ec1fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/87ec1fe962d7b2913841e739e3ee7026f7145c36))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **claude-model-validation:** 优化界面中文提示文本 ([57651b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/57651b8bafc32c782733c938b44c95a423216b79))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **cli_update:** 修复提取语义版本字符串的字符截取逻辑 ([782fb95](https://github.com/dyndynjyxa/aio-coding-hub/commit/782fb95d05236afbbfdf80b4bfb15921b9c34b88))
* **cli-manager:** 优化Hooks配置保存及编辑器行为 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **codex:** 修复 Pi 本地 endpoint 与 Responses 兼容约束 ([#180](https://github.com/dyndynjyxa/aio-coding-hub/issues/180)) ([8e7085e](https://github.com/dyndynjyxa/aio-coding-hub/commit/8e7085e69d1aabca28d398190239e99bcab4fe03))
* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** price CX2CC requests with translated model basis ([#175](https://github.com/dyndynjyxa/aio-coding-hub/issues/175)) ([342f585](https://github.com/dyndynjyxa/aio-coding-hub/commit/342f585c9b713077431e83ada0d008550fa5f708))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **failover:** 区分网关过滤与上游请求失败 ([441b6f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/441b6f0d84565bdd21b8d52334aaedd60425ebef))
* gate OAuth quota snapshots ([0a6e53c](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a6e53c67869b3b6713813807e533313534d830e))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** claude api-key auth fallback ([ac68780](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac687808a15cc8d412714d623e4a32ef10ece310))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** preserve provider order and fail over on quota exhaustion ([#255](https://github.com/dyndynjyxa/aio-coding-hub/issues/255)) ([13bba9b](https://github.com/dyndynjyxa/aio-coding-hub/commit/13bba9b047b1e7f2867cc0cbbbb8ba5e58a37ea6))
* **gateway:** 修复 CX2CC 无 SSE 响应头成功响应的分类时机 ([#160](https://github.com/dyndynjyxa/aio-coding-hub/issues/160)) ([9edcd5b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9edcd5bf8396a0a2a84e5b368d984717b4d7c81f))
* **gateway:** 修复 HALF_OPEN 状态下熔断未及时解除的前端展示问题 ([#166](https://github.com/dyndynjyxa/aio-coding-hub/issues/166)) ([4c809f9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c809f9b0b6aee4e426d8f3a6d2aa53699fd7b35))
* **gateway:** 修复代理初始化时未启用代理配置的问题 ([934aee9](https://github.com/dyndynjyxa/aio-coding-hub/commit/934aee94964226860ff40e885763685227af2535))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** reload 返回 Ok 但实际异步失败时升级到窗口重建 ([#172](https://github.com/dyndynjyxa/aio-coding-hub/issues/172)) ([e4f77b0](https://github.com/dyndynjyxa/aio-coding-hub/commit/e4f77b01c7204767b61d8bb787a374b270383736))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** 修正 HomeRequestLogsPanel 多处测试数据的时间戳字段 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **hooks/useGatewayQuerySync:** 在invalidateUsageDerived中添加providerLimitUsageKeys缓存失效 ([4fee7e9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4fee7e90b2492ed0bbb0150eaf7ab897c2fbd36b))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **mcp:** 修复 MCP Server Dialog 支持 SSE 类型和保存逻辑 ([a219783](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2197836c2aa9a431be0e2c8bc8b243dad2072fd))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **mcp:** 修正 McpServerDialog 组件中 patch 对象命名规范 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **mcp:** 修正测试用例中 McpServerDialog 的 preserveKeys 命名 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **notification:** 优化系统通知及心跳监测逻辑 ([cfeb63f](https://github.com/dyndynjyxa/aio-coding-hub/commit/cfeb63f6b331df3be3feddbf0aac258018dba824))
* **notification:** 修复 macOS 媒体键被通知音效抢占的问题 ([#251](https://github.com/dyndynjyxa/aio-coding-hub/issues/251)) ([831bcf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/831bcf8146e7dd8f5c5ce221507d70c0875edbee))
* **oauth:** 调整 OAuth 刷新周期并移除 CLI 管理页 Claude OAuth 卡片 ([#184](https://github.com/dyndynjyxa/aio-coding-hub/issues/184)) ([3640ec7](https://github.com/dyndynjyxa/aio-coding-hub/commit/3640ec7853d81ba9dce8d8e4a049f0319f4827af))
* open sidebar repo link in system browser ([d3bd836](https://github.com/dyndynjyxa/aio-coding-hub/commit/d3bd83615b99c287b7f606eb75373fdc62d8c971))
* **pages:** 统一 SessionsMessagesPage 参数命名风格 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **pages:** 统一 SessionsProjectPage 参数命名风格 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **provider:** 修正anthropic模型名称版本号 ([c668b7a](https://github.com/dyndynjyxa/aio-coding-hub/commit/c668b7a29c37081c117a06d51d38b3f0bcef68e1))
* **proxy:** 优化未匹配客户端错误的中止逻辑 ([05eb435](https://github.com/dyndynjyxa/aio-coding-hub/commit/05eb435e499786d8308f548d5115adf378adc7f6))
* **proxy:** 修改 failover_loop 逻辑中的匹配分支 ([2f8eff5](https://github.com/dyndynjyxa/aio-coding-hub/commit/2f8eff5fa4a4fc85f7bcd4f18d80a40d40f23ee8))
* **proxy:** 修正非匹配客户端错误的中止判定逻辑 ([56f37e7](https://github.com/dyndynjyxa/aio-coding-hub/commit/56f37e75fbf0e9266f031e9daabc5d215eea1593))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **query:** 规范 query 模块参数命名和传递 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* reduce macOS webview memory pressure ([273fe70](https://github.com/dyndynjyxa/aio-coding-hub/commit/273fe70bc3faab6590fcec0890ebf81361bbe64e))
* **release:** keep bindings exporter out of app bundle ([a6dc64f](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6dc64f363db4d2e9106a636b896f1c450394de6))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))
* repair CI lockfile and clippy ([d403671](https://github.com/dyndynjyxa/aio-coding-hub/commit/d4036715b46ef9a6b6237f8cce8d0839bc94873e))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **rust:** resolve clippy warnings for needless lifetimes and useless conversion ([b5f204f](https://github.com/dyndynjyxa/aio-coding-hub/commit/b5f204f1d309cc3e21f56427760f5969d1972e95))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **settings:** 保持完整快照防止默认值变更导致设置漂移 ([6a8626c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6a8626cdc93b06134279fe3d2020ecf1ce0d48f8))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))
* **settings:** 设置默认关闭Billing Header整流器 ([9331253](https://github.com/dyndynjyxa/aio-coding-hub/commit/933125358a9574225cd1f317fcdc9d6b1679c6c4))
* **settings:** 限制上游流式空闲超时最小值为60秒 ([e7284c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e7284c251950bcfa27db72385603756472329646))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri-infra-cli_proxy:** 防止Codex代理启用时部分写入配置 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **test:** 调整请求日志测试中 created_at_ms 赋值逻辑 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **ui:** 修复 Sidebar 组件状态文字显示异常问题 ([ff0b1ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/ff0b1ae74e8c08fa5c73044fa924e7c78e24284d))
* **update:** restore changelog and local preview flow ([#178](https://github.com/dyndynjyxa/aio-coding-hub/issues/178)) ([36a564d](https://github.com/dyndynjyxa/aio-coding-hub/commit/36a564dcaa33a6bd9c76a9bda30599a1d3f92c52))
* **usage:** 修复 Usage 统计中的 CX2CC 缓存命中率计算 ([#159](https://github.com/dyndynjyxa/aio-coding-hub/issues/159)) ([3472560](https://github.com/dyndynjyxa/aio-coding-hub/commit/3472560f62f88e4eae4b4d53e920c290869a2c7d))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **util:** 增加请求体大小限制至100MB并更新体积错误消息 ([b12c1ba](https://github.com/dyndynjyxa/aio-coding-hub/commit/b12c1baeccbfd29b8bcc4a055e1b6d7764d6d3dd))
* WebView2 不可恢复状态检测与分级恢复 ([#156](https://github.com/dyndynjyxa/aio-coding-hub/issues/156)) ([4869745](https://github.com/dyndynjyxa/aio-coding-hub/commit/4869745cb352279829317f18b5e1956c381b5b38))
* **workflows:** 修正release.yml中skip-github-pull-request的语法问题 ([ba32d2d](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba32d2d43660e94b1ac58ab1db664ac57b0c5e18))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正wsl_auto_sync_core函数调用路径 ([cdb62a4](https://github.com/dyndynjyxa/aio-coding-hub/commit/cdb62a43d97d461696ebbc936c56f6982b3e0dae))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.41.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.41.1...aio-coding-hub-v0.41.2) (2026-05-22)


### Features

* **home:** 在主面板中添加 OAuth 配额标签页及相关刷新功能 ([fd8e57b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd8e57b820ad780140c4284a71ab31d9d25eac6e))


### Bug Fixes

* gate OAuth quota snapshots ([0a6e53c](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a6e53c67869b3b6713813807e533313534d830e))

## [0.41.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.41.0...aio-coding-hub-v0.41.1) (2026-05-21)


### Bug Fixes

* open sidebar repo link in system browser ([d3bd836](https://github.com/dyndynjyxa/aio-coding-hub/commit/d3bd83615b99c287b7f606eb75373fdc62d8c971))

## [0.41.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.10...aio-coding-hub-v0.41.0) (2026-05-21)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))
* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))
* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **app:** 集成应用启动状态管理和展示组件 ([2c7eb80](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c7eb802e5317e12105eceed9533d3865b69b201))
* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **circuit-breaker:** 支持运行时动态更新断路器配置 ([3cb8722](https://github.com/dyndynjyxa/aio-coding-hub/commit/3cb87220345020ea8916f192ac6c84281d2736f2))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli_proxy:** 添加自动同步以修复代理配置漂移问题 ([0a7b856](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a7b856e87d62fd3be84f6314a89f3f1a6706e92))
* **cli_sessions:** 优化 Claude-CLI 项目路径解析和工作目录提取 ([a0024ac](https://github.com/dyndynjyxa/aio-coding-hub/commit/a0024acf6c2e3bc1615d304d6ae681fbb4550371))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** 在通用配置页新增上游代理相关设置支持 ([0b2489f](https://github.com/dyndynjyxa/aio-coding-hub/commit/0b2489f4c201af5daba697b4f272ca6de5767e54))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持 Claude Code 环境变量配置并修复网关重置缓存 ([#192](https://github.com/dyndynjyxa/aio-coding-hub/issues/192)) ([b41a2cf](https://github.com/dyndynjyxa/aio-coding-hub/commit/b41a2cfad6a964fe3f7dd9bd97a3db523bcc59b4))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **deps:** 新增 react-markdown 和 tailwindcss 排版插件依赖 ([a58f747](https://github.com/dyndynjyxa/aio-coding-hub/commit/a58f7477ba4c35f4f0c5b4812d985c8294cf8cf3))
* **deps:** 添加 @mdxeditor/editor 依赖 ([8da488a](https://github.com/dyndynjyxa/aio-coding-hub/commit/8da488a5c0296b793eb184d0a081f09eda14af2e))
* **domain:** 优化按小时统计总 token 计算方式 ([8f3df70](https://github.com/dyndynjyxa/aio-coding-hub/commit/8f3df7039eb5b66d1780359e0ecbface88d3bec9))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** Circuit Breaker 引入 5 分钟滑动窗口衰减与 HalfOpen 渐进恢复 ([f90e59e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f90e59e3e72b5ff889ce37c1e8e9a225f15e7de3))
* **gateway:** Session TTL 改为滑动窗口，每次使用自动续期 ([3a6cb5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a6cb5c631c733133c96aa172be7e445d85444dd))
* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))
* **gateway:** 增强上游错误处理与界面错误详情展示 ([85f67c4](https://github.com/dyndynjyxa/aio-coding-hub/commit/85f67c4c1ffe08d102883458a2d9d29e0b2b98cf))
* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** 支持Codex优先服务层并展示fast徽章 ([bbdb79d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbdb79d8940473fb81847b60c238f78415a7f504))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* implement batch 1-2 issues ([#19](https://github.com/dyndynjyxa/aio-coding-hub/issues/19), [#225](https://github.com/dyndynjyxa/aio-coding-hub/issues/225), [#226](https://github.com/dyndynjyxa/aio-coding-hub/issues/226), [#227](https://github.com/dyndynjyxa/aio-coding-hub/issues/227), [#228](https://github.com/dyndynjyxa/aio-coding-hub/issues/228), [#231](https://github.com/dyndynjyxa/aio-coding-hub/issues/231)) ([#232](https://github.com/dyndynjyxa/aio-coding-hub/issues/232)) ([83b9f6e](https://github.com/dyndynjyxa/aio-coding-hub/commit/83b9f6e788523bfd9411a21ad5beea10e478209f))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-chain:** 优化展示故障切换尝试详情和错误结构化信息 ([e2d530f](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2d530fceb3fcf52e9a7745847b13963e854994c))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 实现供应商编辑器和多功能配置组件 ([e9f2a45](https://github.com/dyndynjyxa/aio-coding-hub/commit/e9f2a45f64b30c12b66ddad13cf378cccfd4d3a7))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加 OAuth 限制重置倒计时 & 修复托盘退出重启问题 ([#168](https://github.com/dyndynjyxa/aio-coding-hub/issues/168)) ([4ca1248](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ca124860c48fd3764ecf1da861adef072267ba7))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 丰富错误详情上下文并优化请求记录错误展示 ([1ac8eef](https://github.com/dyndynjyxa/aio-coding-hub/commit/1ac8eefbf6107de383ee349abb5ee0e89c774a6f))
* **proxy:** 优化 Codex 上游请求的 continuation ID 重试机制 ([7aad32c](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aad32c63b19c13534ccb9deeac7ed28dc0031cb))
* **proxy:** 增加活动排序模式ID支持并改进失败重试逻辑 ([3383982](https://github.com/dyndynjyxa/aio-coding-hub/commit/33839827e36cf7af495174cd809d185c4144d0f1))
* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **service:** 增加辅助函数 mapGeneratedCommandResponse ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **settings:** 新增cx2cc配置项并添加序列化支持 ([3afaa64](https://github.com/dyndynjyxa/aio-coding-hub/commit/3afaa64ca0ca7c505a83a9906218ba3167769cd0))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 支持推理强度新增等级xhigh ([36dbb77](https://github.com/dyndynjyxa/aio-coding-hub/commit/36dbb773c94f7acaa9d1a9e6ed68d8df02d6c950))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri-domain:** 增强Provider可用性状态检测逻辑 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **tauri-infra-claude_hooks:** 支持合并已有Hook Group中的未知字段和Hook条目 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **theme:** 支持 Windows 系统主题跟随 ([#218](https://github.com/dyndynjyxa/aio-coding-hub/issues/218)) ([71b7b5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/71b7b5df0310657d7919b8ba1b3c29ebcc37c70d))
* **ui:** 优化首页最近代理记录卡片展示与预览数据 ([#181](https://github.com/dyndynjyxa/aio-coding-hub/issues/181)) ([c5a0068](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5a0068ac81e6d97fd9a021c346ee7f0024da42d))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 建立 shadcn 标准设计系统并完成 UI 层 token 迁移 ([194048f](https://github.com/dyndynjyxa/aio-coding-hub/commit/194048f98ecdfa982d284c303ad14ef2a0bdb0d2))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **ui:** 设置与首页展示优化，并修复 Node 24 下 pre-push 单测问题 ([#169](https://github.com/dyndynjyxa/aio-coding-hub/issues/169)) ([165db18](https://github.com/dyndynjyxa/aio-coding-hub/commit/165db18dce650cee175a8df07f9bc80168575aab))
* **ui:** 首页个性化布局新增今日供应商用量总览 ([#222](https://github.com/dyndynjyxa/aio-coding-hub/issues/222)) ([07e3f92](https://github.com/dyndynjyxa/aio-coding-hub/commit/07e3f929f1102c54162b1a70cc842e5f1acbb151))
* **ui:** 首页最近代理记录与配置信息展示优化 ([#185](https://github.com/dyndynjyxa/aio-coding-hub/issues/185)) ([84d98ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/84d98ef1b0489bb64e83f577c355a4780fe07227))
* **update:** 更新对话框展示更新日志 ([#171](https://github.com/dyndynjyxa/aio-coding-hub/issues/171)) ([c55ccb2](https://github.com/dyndynjyxa/aio-coding-hub/commit/c55ccb2cb1fc18b1e109f41192a4362f3a4ff8af))
* **usage:** 新增供应商可用率时间线功能模块 ([8ab09b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/8ab09b1356d069dcbb7002c53a01038aa5a5a216))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))
* 优化首页用量面板的日期详情、文件夹筛选和列表展示 ([#242](https://github.com/dyndynjyxa/aio-coding-hub/issues/242)) ([5218ec5](https://github.com/dyndynjyxa/aio-coding-hub/commit/5218ec5cb48210a40ac1ba36d405fd096f33f6b9))
* 展示 Claude 模型映射 ([#236](https://github.com/dyndynjyxa/aio-coding-hub/issues/236)) ([5554b46](https://github.com/dyndynjyxa/aio-coding-hub/commit/5554b468583f5fd287d9b4c31ea40cdfeb5ec36c))
* 支持 CX2CC 使用当前 AIO 服务 Codex 网关作为来源 ([#194](https://github.com/dyndynjyxa/aio-coding-hub/issues/194)) ([2bf7117](https://github.com/dyndynjyxa/aio-coding-hub/commit/2bf7117585f20e03971831a04bd721fb6f620d67))
* 首页新增 Token 用量面板 ([#204](https://github.com/dyndynjyxa/aio-coding-hub/issues/204)) ([4513106](https://github.com/dyndynjyxa/aio-coding-hub/commit/45131069f2d67a0c909c1558102305f1cfe41028))


### Bug Fixes

* **app:** 修复启动状态空值判断，改进Cx2cc选项卡状态管理 ([654eb78](https://github.com/dyndynjyxa/aio-coding-hub/commit/654eb7843fe48c3393d4119f89510de7462a0442))
* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复Rust测试线程数为单线程运行 ([87ec1fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/87ec1fe962d7b2913841e739e3ee7026f7145c36))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **claude-model-validation:** 优化界面中文提示文本 ([57651b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/57651b8bafc32c782733c938b44c95a423216b79))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **cli_update:** 修复提取语义版本字符串的字符截取逻辑 ([782fb95](https://github.com/dyndynjyxa/aio-coding-hub/commit/782fb95d05236afbbfdf80b4bfb15921b9c34b88))
* **cli-manager:** 优化Hooks配置保存及编辑器行为 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **codex:** 修复 Pi 本地 endpoint 与 Responses 兼容约束 ([#180](https://github.com/dyndynjyxa/aio-coding-hub/issues/180)) ([8e7085e](https://github.com/dyndynjyxa/aio-coding-hub/commit/8e7085e69d1aabca28d398190239e99bcab4fe03))
* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** price CX2CC requests with translated model basis ([#175](https://github.com/dyndynjyxa/aio-coding-hub/issues/175)) ([342f585](https://github.com/dyndynjyxa/aio-coding-hub/commit/342f585c9b713077431e83ada0d008550fa5f708))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **failover:** 区分网关过滤与上游请求失败 ([441b6f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/441b6f0d84565bdd21b8d52334aaedd60425ebef))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** claude api-key auth fallback ([ac68780](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac687808a15cc8d412714d623e4a32ef10ece310))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** preserve provider order and fail over on quota exhaustion ([#255](https://github.com/dyndynjyxa/aio-coding-hub/issues/255)) ([13bba9b](https://github.com/dyndynjyxa/aio-coding-hub/commit/13bba9b047b1e7f2867cc0cbbbb8ba5e58a37ea6))
* **gateway:** 修复 CX2CC 无 SSE 响应头成功响应的分类时机 ([#160](https://github.com/dyndynjyxa/aio-coding-hub/issues/160)) ([9edcd5b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9edcd5bf8396a0a2a84e5b368d984717b4d7c81f))
* **gateway:** 修复 HALF_OPEN 状态下熔断未及时解除的前端展示问题 ([#166](https://github.com/dyndynjyxa/aio-coding-hub/issues/166)) ([4c809f9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c809f9b0b6aee4e426d8f3a6d2aa53699fd7b35))
* **gateway:** 修复代理初始化时未启用代理配置的问题 ([934aee9](https://github.com/dyndynjyxa/aio-coding-hub/commit/934aee94964226860ff40e885763685227af2535))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** reload 返回 Ok 但实际异步失败时升级到窗口重建 ([#172](https://github.com/dyndynjyxa/aio-coding-hub/issues/172)) ([e4f77b0](https://github.com/dyndynjyxa/aio-coding-hub/commit/e4f77b01c7204767b61d8bb787a374b270383736))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** 修正 HomeRequestLogsPanel 多处测试数据的时间戳字段 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **hooks/useGatewayQuerySync:** 在invalidateUsageDerived中添加providerLimitUsageKeys缓存失效 ([4fee7e9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4fee7e90b2492ed0bbb0150eaf7ab897c2fbd36b))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **mcp:** 修复 MCP Server Dialog 支持 SSE 类型和保存逻辑 ([a219783](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2197836c2aa9a431be0e2c8bc8b243dad2072fd))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **mcp:** 修正 McpServerDialog 组件中 patch 对象命名规范 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **mcp:** 修正测试用例中 McpServerDialog 的 preserveKeys 命名 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **notification:** 优化系统通知及心跳监测逻辑 ([cfeb63f](https://github.com/dyndynjyxa/aio-coding-hub/commit/cfeb63f6b331df3be3feddbf0aac258018dba824))
* **notification:** 修复 macOS 媒体键被通知音效抢占的问题 ([#251](https://github.com/dyndynjyxa/aio-coding-hub/issues/251)) ([831bcf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/831bcf8146e7dd8f5c5ce221507d70c0875edbee))
* **oauth:** 调整 OAuth 刷新周期并移除 CLI 管理页 Claude OAuth 卡片 ([#184](https://github.com/dyndynjyxa/aio-coding-hub/issues/184)) ([3640ec7](https://github.com/dyndynjyxa/aio-coding-hub/commit/3640ec7853d81ba9dce8d8e4a049f0319f4827af))
* **pages:** 统一 SessionsMessagesPage 参数命名风格 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **pages:** 统一 SessionsProjectPage 参数命名风格 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **provider:** 修正anthropic模型名称版本号 ([c668b7a](https://github.com/dyndynjyxa/aio-coding-hub/commit/c668b7a29c37081c117a06d51d38b3f0bcef68e1))
* **proxy:** 优化未匹配客户端错误的中止逻辑 ([05eb435](https://github.com/dyndynjyxa/aio-coding-hub/commit/05eb435e499786d8308f548d5115adf378adc7f6))
* **proxy:** 修改 failover_loop 逻辑中的匹配分支 ([2f8eff5](https://github.com/dyndynjyxa/aio-coding-hub/commit/2f8eff5fa4a4fc85f7bcd4f18d80a40d40f23ee8))
* **proxy:** 修正非匹配客户端错误的中止判定逻辑 ([56f37e7](https://github.com/dyndynjyxa/aio-coding-hub/commit/56f37e75fbf0e9266f031e9daabc5d215eea1593))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **query:** 规范 query 模块参数命名和传递 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* reduce macOS webview memory pressure ([273fe70](https://github.com/dyndynjyxa/aio-coding-hub/commit/273fe70bc3faab6590fcec0890ebf81361bbe64e))
* **release:** keep bindings exporter out of app bundle ([a6dc64f](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6dc64f363db4d2e9106a636b896f1c450394de6))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))
* repair CI lockfile and clippy ([d403671](https://github.com/dyndynjyxa/aio-coding-hub/commit/d4036715b46ef9a6b6237f8cce8d0839bc94873e))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **rust:** resolve clippy warnings for needless lifetimes and useless conversion ([b5f204f](https://github.com/dyndynjyxa/aio-coding-hub/commit/b5f204f1d309cc3e21f56427760f5969d1972e95))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **settings:** 保持完整快照防止默认值变更导致设置漂移 ([6a8626c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6a8626cdc93b06134279fe3d2020ecf1ce0d48f8))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))
* **settings:** 设置默认关闭Billing Header整流器 ([9331253](https://github.com/dyndynjyxa/aio-coding-hub/commit/933125358a9574225cd1f317fcdc9d6b1679c6c4))
* **settings:** 限制上游流式空闲超时最小值为60秒 ([e7284c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e7284c251950bcfa27db72385603756472329646))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri-infra-cli_proxy:** 防止Codex代理启用时部分写入配置 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **test:** 调整请求日志测试中 created_at_ms 赋值逻辑 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **ui:** 修复 Sidebar 组件状态文字显示异常问题 ([ff0b1ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/ff0b1ae74e8c08fa5c73044fa924e7c78e24284d))
* **update:** restore changelog and local preview flow ([#178](https://github.com/dyndynjyxa/aio-coding-hub/issues/178)) ([36a564d](https://github.com/dyndynjyxa/aio-coding-hub/commit/36a564dcaa33a6bd9c76a9bda30599a1d3f92c52))
* **usage:** 修复 Usage 统计中的 CX2CC 缓存命中率计算 ([#159](https://github.com/dyndynjyxa/aio-coding-hub/issues/159)) ([3472560](https://github.com/dyndynjyxa/aio-coding-hub/commit/3472560f62f88e4eae4b4d53e920c290869a2c7d))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **util:** 增加请求体大小限制至100MB并更新体积错误消息 ([b12c1ba](https://github.com/dyndynjyxa/aio-coding-hub/commit/b12c1baeccbfd29b8bcc4a055e1b6d7764d6d3dd))
* WebView2 不可恢复状态检测与分级恢复 ([#156](https://github.com/dyndynjyxa/aio-coding-hub/issues/156)) ([4869745](https://github.com/dyndynjyxa/aio-coding-hub/commit/4869745cb352279829317f18b5e1956c381b5b38))
* **workflows:** 修正release.yml中skip-github-pull-request的语法问题 ([ba32d2d](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba32d2d43660e94b1ac58ab1db664ac57b0c5e18))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正wsl_auto_sync_core函数调用路径 ([cdb62a4](https://github.com/dyndynjyxa/aio-coding-hub/commit/cdb62a43d97d461696ebbc936c56f6982b3e0dae))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.40.10](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.9...aio-coding-hub-v0.40.10) (2026-05-21)


### Bug Fixes

* **gateway:** preserve provider order and fail over on quota exhaustion ([#255](https://github.com/dyndynjyxa/aio-coding-hub/issues/255)) ([13bba9b](https://github.com/dyndynjyxa/aio-coding-hub/commit/13bba9b047b1e7f2867cc0cbbbb8ba5e58a37ea6))
* **notification:** 修复 macOS 媒体键被通知音效抢占的问题 ([#251](https://github.com/dyndynjyxa/aio-coding-hub/issues/251)) ([831bcf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/831bcf8146e7dd8f5c5ce221507d70c0875edbee))
* reduce macOS webview memory pressure ([273fe70](https://github.com/dyndynjyxa/aio-coding-hub/commit/273fe70bc3faab6590fcec0890ebf81361bbe64e))

## [0.40.9](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.8...aio-coding-hub-v0.40.9) (2026-05-18)


### Features

* 优化首页用量面板的日期详情、文件夹筛选和列表展示 ([#242](https://github.com/dyndynjyxa/aio-coding-hub/issues/242)) ([5218ec5](https://github.com/dyndynjyxa/aio-coding-hub/commit/5218ec5cb48210a40ac1ba36d405fd096f33f6b9))


### Bug Fixes

* **proxy:** 修正非匹配客户端错误的中止判定逻辑 ([56f37e7](https://github.com/dyndynjyxa/aio-coding-hub/commit/56f37e75fbf0e9266f031e9daabc5d215eea1593))
* repair CI lockfile and clippy ([d403671](https://github.com/dyndynjyxa/aio-coding-hub/commit/d4036715b46ef9a6b6237f8cce8d0839bc94873e))

## [0.40.8](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.7...aio-coding-hub-v0.40.8) (2026-05-16)


### Features

* **proxy:** 增加活动排序模式ID支持并改进失败重试逻辑 ([3383982](https://github.com/dyndynjyxa/aio-coding-hub/commit/33839827e36cf7af495174cd809d185c4144d0f1))

## [0.40.7](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.6...aio-coding-hub-v0.40.7) (2026-05-09)


### Features

* 展示 Claude 模型映射 ([#236](https://github.com/dyndynjyxa/aio-coding-hub/issues/236)) ([5554b46](https://github.com/dyndynjyxa/aio-coding-hub/commit/5554b468583f5fd287d9b4c31ea40cdfeb5ec36c))

## [0.40.6](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.5...aio-coding-hub-v0.40.6) (2026-05-02)


### Features

* **usage:** 新增供应商可用率时间线功能模块 ([8ab09b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/8ab09b1356d069dcbb7002c53a01038aa5a5a216))

## [0.40.5](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.4...aio-coding-hub-v0.40.5) (2026-05-01)


### Features

* implement batch 1-2 issues ([#19](https://github.com/dyndynjyxa/aio-coding-hub/issues/19), [#225](https://github.com/dyndynjyxa/aio-coding-hub/issues/225), [#226](https://github.com/dyndynjyxa/aio-coding-hub/issues/226), [#227](https://github.com/dyndynjyxa/aio-coding-hub/issues/227), [#228](https://github.com/dyndynjyxa/aio-coding-hub/issues/228), [#231](https://github.com/dyndynjyxa/aio-coding-hub/issues/231)) ([#232](https://github.com/dyndynjyxa/aio-coding-hub/issues/232)) ([83b9f6e](https://github.com/dyndynjyxa/aio-coding-hub/commit/83b9f6e788523bfd9411a21ad5beea10e478209f))
* **tauri-domain:** 增强Provider可用性状态检测逻辑 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **tauri-infra-claude_hooks:** 支持合并已有Hook Group中的未知字段和Hook条目 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **ui:** 建立 shadcn 标准设计系统并完成 UI 层 token 迁移 ([194048f](https://github.com/dyndynjyxa/aio-coding-hub/commit/194048f98ecdfa982d284c303ad14ef2a0bdb0d2))


### Bug Fixes

* **cli-manager:** 优化Hooks配置保存及编辑器行为 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))
* **provider:** 修正anthropic模型名称版本号 ([c668b7a](https://github.com/dyndynjyxa/aio-coding-hub/commit/c668b7a29c37081c117a06d51d38b3f0bcef68e1))
* **tauri-infra-cli_proxy:** 防止Codex代理启用时部分写入配置 ([478a3ec](https://github.com/dyndynjyxa/aio-coding-hub/commit/478a3ec910ed7a6e3c84fa4fa6f8a017912867a2))

## [0.40.4](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.3...aio-coding-hub-v0.40.4) (2026-04-28)


### Features

* **proxy:** 优化 Codex 上游请求的 continuation ID 重试机制 ([7aad32c](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aad32c63b19c13534ccb9deeac7ed28dc0031cb))

## [0.40.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.2...aio-coding-hub-v0.40.3) (2026-04-27)


### Features

* **ui:** 首页个性化布局新增今日供应商用量总览 ([#222](https://github.com/dyndynjyxa/aio-coding-hub/issues/222)) ([07e3f92](https://github.com/dyndynjyxa/aio-coding-hub/commit/07e3f929f1102c54162b1a70cc842e5f1acbb151))

## [0.40.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.1...aio-coding-hub-v0.40.2) (2026-04-24)


### Features

* **theme:** 支持 Windows 系统主题跟随 ([#218](https://github.com/dyndynjyxa/aio-coding-hub/issues/218)) ([71b7b5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/71b7b5df0310657d7919b8ba1b3c29ebcc37c70d))


### Bug Fixes

* **workflows:** 修正release.yml中skip-github-pull-request的语法问题 ([ba32d2d](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba32d2d43660e94b1ac58ab1db664ac57b0c5e18))

## [0.40.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.40.0...aio-coding-hub-v0.40.1) (2026-04-24)


### Features

* **home:** 支持Codex优先服务层并展示fast徽章 ([bbdb79d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbdb79d8940473fb81847b60c238f78415a7f504))
* **service:** 增加辅助函数 mapGeneratedCommandResponse ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))


### Bug Fixes

* **home:** 修正 HomeRequestLogsPanel 多处测试数据的时间戳字段 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **hooks/useGatewayQuerySync:** 在invalidateUsageDerived中添加providerLimitUsageKeys缓存失效 ([4fee7e9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4fee7e90b2492ed0bbb0150eaf7ab897c2fbd36b))
* **mcp:** 修正 McpServerDialog 组件中 patch 对象命名规范 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **mcp:** 修正测试用例中 McpServerDialog 的 preserveKeys 命名 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **pages:** 统一 SessionsMessagesPage 参数命名风格 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **pages:** 统一 SessionsProjectPage 参数命名风格 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **proxy:** 修改 failover_loop 逻辑中的匹配分支 ([2f8eff5](https://github.com/dyndynjyxa/aio-coding-hub/commit/2f8eff5fa4a4fc85f7bcd4f18d80a40d40f23ee8))
* **query:** 规范 query 模块参数命名和传递 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))
* **test:** 调整请求日志测试中 created_at_ms 赋值逻辑 ([b8e14eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/b8e14ebc0ae8449e1fcebe939d1c95b67c033d4f))

## [0.40.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.39.3...aio-coding-hub-v0.40.0) (2026-04-21)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))
* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))
* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **app:** 集成应用启动状态管理和展示组件 ([2c7eb80](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c7eb802e5317e12105eceed9533d3865b69b201))
* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **circuit-breaker:** 支持运行时动态更新断路器配置 ([3cb8722](https://github.com/dyndynjyxa/aio-coding-hub/commit/3cb87220345020ea8916f192ac6c84281d2736f2))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli_proxy:** 添加自动同步以修复代理配置漂移问题 ([0a7b856](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a7b856e87d62fd3be84f6314a89f3f1a6706e92))
* **cli_sessions:** 优化 Claude-CLI 项目路径解析和工作目录提取 ([a0024ac](https://github.com/dyndynjyxa/aio-coding-hub/commit/a0024acf6c2e3bc1615d304d6ae681fbb4550371))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 在通用配置页新增上游代理相关设置支持 ([0b2489f](https://github.com/dyndynjyxa/aio-coding-hub/commit/0b2489f4c201af5daba697b4f272ca6de5767e54))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持 Claude Code 环境变量配置并修复网关重置缓存 ([#192](https://github.com/dyndynjyxa/aio-coding-hub/issues/192)) ([b41a2cf](https://github.com/dyndynjyxa/aio-coding-hub/commit/b41a2cfad6a964fe3f7dd9bd97a3db523bcc59b4))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* **deps:** 新增 react-markdown 和 tailwindcss 排版插件依赖 ([a58f747](https://github.com/dyndynjyxa/aio-coding-hub/commit/a58f7477ba4c35f4f0c5b4812d985c8294cf8cf3))
* **deps:** 添加 @mdxeditor/editor 依赖 ([8da488a](https://github.com/dyndynjyxa/aio-coding-hub/commit/8da488a5c0296b793eb184d0a081f09eda14af2e))
* **domain:** 优化按小时统计总 token 计算方式 ([8f3df70](https://github.com/dyndynjyxa/aio-coding-hub/commit/8f3df7039eb5b66d1780359e0ecbface88d3bec9))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** Circuit Breaker 引入 5 分钟滑动窗口衰减与 HalfOpen 渐进恢复 ([f90e59e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f90e59e3e72b5ff889ce37c1e8e9a225f15e7de3))
* **gateway:** Session TTL 改为滑动窗口，每次使用自动续期 ([3a6cb5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a6cb5c631c733133c96aa172be7e445d85444dd))
* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))
* **gateway:** 增强上游错误处理与界面错误详情展示 ([85f67c4](https://github.com/dyndynjyxa/aio-coding-hub/commit/85f67c4c1ffe08d102883458a2d9d29e0b2b98cf))
* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-chain:** 优化展示故障切换尝试详情和错误结构化信息 ([e2d530f](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2d530fceb3fcf52e9a7745847b13963e854994c))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 实现供应商编辑器和多功能配置组件 ([e9f2a45](https://github.com/dyndynjyxa/aio-coding-hub/commit/e9f2a45f64b30c12b66ddad13cf378cccfd4d3a7))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加 OAuth 限制重置倒计时 & 修复托盘退出重启问题 ([#168](https://github.com/dyndynjyxa/aio-coding-hub/issues/168)) ([4ca1248](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ca124860c48fd3764ecf1da861adef072267ba7))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 丰富错误详情上下文并优化请求记录错误展示 ([1ac8eef](https://github.com/dyndynjyxa/aio-coding-hub/commit/1ac8eefbf6107de383ee349abb5ee0e89c774a6f))
* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增cx2cc配置项并添加序列化支持 ([3afaa64](https://github.com/dyndynjyxa/aio-coding-hub/commit/3afaa64ca0ca7c505a83a9906218ba3167769cd0))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 支持推理强度新增等级xhigh ([36dbb77](https://github.com/dyndynjyxa/aio-coding-hub/commit/36dbb773c94f7acaa9d1a9e6ed68d8df02d6c950))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** 优化首页最近代理记录卡片展示与预览数据 ([#181](https://github.com/dyndynjyxa/aio-coding-hub/issues/181)) ([c5a0068](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5a0068ac81e6d97fd9a021c346ee7f0024da42d))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **ui:** 设置与首页展示优化，并修复 Node 24 下 pre-push 单测问题 ([#169](https://github.com/dyndynjyxa/aio-coding-hub/issues/169)) ([165db18](https://github.com/dyndynjyxa/aio-coding-hub/commit/165db18dce650cee175a8df07f9bc80168575aab))
* **ui:** 首页最近代理记录与配置信息展示优化 ([#185](https://github.com/dyndynjyxa/aio-coding-hub/issues/185)) ([84d98ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/84d98ef1b0489bb64e83f577c355a4780fe07227))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **update:** 更新对话框展示更新日志 ([#171](https://github.com/dyndynjyxa/aio-coding-hub/issues/171)) ([c55ccb2](https://github.com/dyndynjyxa/aio-coding-hub/commit/c55ccb2cb1fc18b1e109f41192a4362f3a4ff8af))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))
* 支持 CX2CC 使用当前 AIO 服务 Codex 网关作为来源 ([#194](https://github.com/dyndynjyxa/aio-coding-hub/issues/194)) ([2bf7117](https://github.com/dyndynjyxa/aio-coding-hub/commit/2bf7117585f20e03971831a04bd721fb6f620d67))
* 首页新增 Token 用量面板 ([#204](https://github.com/dyndynjyxa/aio-coding-hub/issues/204)) ([4513106](https://github.com/dyndynjyxa/aio-coding-hub/commit/45131069f2d67a0c909c1558102305f1cfe41028))


### Bug Fixes

* **app:** 修复启动状态空值判断，改进Cx2cc选项卡状态管理 ([654eb78](https://github.com/dyndynjyxa/aio-coding-hub/commit/654eb7843fe48c3393d4119f89510de7462a0442))
* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复Rust测试线程数为单线程运行 ([87ec1fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/87ec1fe962d7b2913841e739e3ee7026f7145c36))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **claude-model-validation:** 优化界面中文提示文本 ([57651b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/57651b8bafc32c782733c938b44c95a423216b79))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **cli_update:** 修复提取语义版本字符串的字符截取逻辑 ([782fb95](https://github.com/dyndynjyxa/aio-coding-hub/commit/782fb95d05236afbbfdf80b4bfb15921b9c34b88))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **codex:** 修复 Pi 本地 endpoint 与 Responses 兼容约束 ([#180](https://github.com/dyndynjyxa/aio-coding-hub/issues/180)) ([8e7085e](https://github.com/dyndynjyxa/aio-coding-hub/commit/8e7085e69d1aabca28d398190239e99bcab4fe03))
* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** price CX2CC requests with translated model basis ([#175](https://github.com/dyndynjyxa/aio-coding-hub/issues/175)) ([342f585](https://github.com/dyndynjyxa/aio-coding-hub/commit/342f585c9b713077431e83ada0d008550fa5f708))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **failover:** 区分网关过滤与上游请求失败 ([441b6f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/441b6f0d84565bdd21b8d52334aaedd60425ebef))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** claude api-key auth fallback ([ac68780](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac687808a15cc8d412714d623e4a32ef10ece310))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** 修复 CX2CC 无 SSE 响应头成功响应的分类时机 ([#160](https://github.com/dyndynjyxa/aio-coding-hub/issues/160)) ([9edcd5b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9edcd5bf8396a0a2a84e5b368d984717b4d7c81f))
* **gateway:** 修复 HALF_OPEN 状态下熔断未及时解除的前端展示问题 ([#166](https://github.com/dyndynjyxa/aio-coding-hub/issues/166)) ([4c809f9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c809f9b0b6aee4e426d8f3a6d2aa53699fd7b35))
* **gateway:** 修复代理初始化时未启用代理配置的问题 ([934aee9](https://github.com/dyndynjyxa/aio-coding-hub/commit/934aee94964226860ff40e885763685227af2535))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** reload 返回 Ok 但实际异步失败时升级到窗口重建 ([#172](https://github.com/dyndynjyxa/aio-coding-hub/issues/172)) ([e4f77b0](https://github.com/dyndynjyxa/aio-coding-hub/commit/e4f77b01c7204767b61d8bb787a374b270383736))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **mcp:** 修复 MCP Server Dialog 支持 SSE 类型和保存逻辑 ([a219783](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2197836c2aa9a431be0e2c8bc8b243dad2072fd))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **notification:** 优化系统通知及心跳监测逻辑 ([cfeb63f](https://github.com/dyndynjyxa/aio-coding-hub/commit/cfeb63f6b331df3be3feddbf0aac258018dba824))
* **oauth:** 调整 OAuth 刷新周期并移除 CLI 管理页 Claude OAuth 卡片 ([#184](https://github.com/dyndynjyxa/aio-coding-hub/issues/184)) ([3640ec7](https://github.com/dyndynjyxa/aio-coding-hub/commit/3640ec7853d81ba9dce8d8e4a049f0319f4827af))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **proxy:** 优化未匹配客户端错误的中止逻辑 ([05eb435](https://github.com/dyndynjyxa/aio-coding-hub/commit/05eb435e499786d8308f548d5115adf378adc7f6))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **rust:** resolve clippy warnings for needless lifetimes and useless conversion ([b5f204f](https://github.com/dyndynjyxa/aio-coding-hub/commit/b5f204f1d309cc3e21f56427760f5969d1972e95))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **settings:** 保持完整快照防止默认值变更导致设置漂移 ([6a8626c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6a8626cdc93b06134279fe3d2020ecf1ce0d48f8))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))
* **settings:** 设置默认关闭Billing Header整流器 ([9331253](https://github.com/dyndynjyxa/aio-coding-hub/commit/933125358a9574225cd1f317fcdc9d6b1679c6c4))
* **settings:** 限制上游流式空闲超时最小值为60秒 ([e7284c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e7284c251950bcfa27db72385603756472329646))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **ui:** 修复 Sidebar 组件状态文字显示异常问题 ([ff0b1ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/ff0b1ae74e8c08fa5c73044fa924e7c78e24284d))
* **update:** restore changelog and local preview flow ([#178](https://github.com/dyndynjyxa/aio-coding-hub/issues/178)) ([36a564d](https://github.com/dyndynjyxa/aio-coding-hub/commit/36a564dcaa33a6bd9c76a9bda30599a1d3f92c52))
* **usage:** 修复 Usage 统计中的 CX2CC 缓存命中率计算 ([#159](https://github.com/dyndynjyxa/aio-coding-hub/issues/159)) ([3472560](https://github.com/dyndynjyxa/aio-coding-hub/commit/3472560f62f88e4eae4b4d53e920c290869a2c7d))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **util:** 增加请求体大小限制至100MB并更新体积错误消息 ([b12c1ba](https://github.com/dyndynjyxa/aio-coding-hub/commit/b12c1baeccbfd29b8bcc4a055e1b6d7764d6d3dd))
* WebView2 不可恢复状态检测与分级恢复 ([#156](https://github.com/dyndynjyxa/aio-coding-hub/issues/156)) ([4869745](https://github.com/dyndynjyxa/aio-coding-hub/commit/4869745cb352279829317f18b5e1956c381b5b38))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正wsl_auto_sync_core函数调用路径 ([cdb62a4](https://github.com/dyndynjyxa/aio-coding-hub/commit/cdb62a43d97d461696ebbc936c56f6982b3e0dae))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.39.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.39.2...aio-coding-hub-v0.39.3) (2026-04-21)


### Features

* **app:** 集成应用启动状态管理和展示组件 ([2c7eb80](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c7eb802e5317e12105eceed9533d3865b69b201))
* **settings:** 新增cx2cc配置项并添加序列化支持 ([3afaa64](https://github.com/dyndynjyxa/aio-coding-hub/commit/3afaa64ca0ca7c505a83a9906218ba3167769cd0))


### Bug Fixes

* **app:** 修复启动状态空值判断，改进Cx2cc选项卡状态管理 ([654eb78](https://github.com/dyndynjyxa/aio-coding-hub/commit/654eb7843fe48c3393d4119f89510de7462a0442))
* **settings:** 保持完整快照防止默认值变更导致设置漂移 ([6a8626c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6a8626cdc93b06134279fe3d2020ecf1ce0d48f8))

## [0.39.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.39.1...aio-coding-hub-v0.39.2) (2026-04-19)


### Bug Fixes

* **rust:** resolve clippy warnings for needless lifetimes and useless conversion ([b5f204f](https://github.com/dyndynjyxa/aio-coding-hub/commit/b5f204f1d309cc3e21f56427760f5969d1972e95))

## [0.39.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.39.0...aio-coding-hub-v0.39.1) (2026-04-18)


### Bug Fixes

* **gateway:** 修复代理初始化时未启用代理配置的问题 ([934aee9](https://github.com/dyndynjyxa/aio-coding-hub/commit/934aee94964226860ff40e885763685227af2535))

## [0.39.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.38.4...aio-coding-hub-v0.39.0) (2026-04-17)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))
* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))
* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **circuit-breaker:** 支持运行时动态更新断路器配置 ([3cb8722](https://github.com/dyndynjyxa/aio-coding-hub/commit/3cb87220345020ea8916f192ac6c84281d2736f2))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli_proxy:** 添加自动同步以修复代理配置漂移问题 ([0a7b856](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a7b856e87d62fd3be84f6314a89f3f1a6706e92))
* **cli_sessions:** 优化 Claude-CLI 项目路径解析和工作目录提取 ([a0024ac](https://github.com/dyndynjyxa/aio-coding-hub/commit/a0024acf6c2e3bc1615d304d6ae681fbb4550371))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 在通用配置页新增上游代理相关设置支持 ([0b2489f](https://github.com/dyndynjyxa/aio-coding-hub/commit/0b2489f4c201af5daba697b4f272ca6de5767e54))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持 Claude Code 环境变量配置并修复网关重置缓存 ([#192](https://github.com/dyndynjyxa/aio-coding-hub/issues/192)) ([b41a2cf](https://github.com/dyndynjyxa/aio-coding-hub/commit/b41a2cfad6a964fe3f7dd9bd97a3db523bcc59b4))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* **deps:** 新增 react-markdown 和 tailwindcss 排版插件依赖 ([a58f747](https://github.com/dyndynjyxa/aio-coding-hub/commit/a58f7477ba4c35f4f0c5b4812d985c8294cf8cf3))
* **deps:** 添加 @mdxeditor/editor 依赖 ([8da488a](https://github.com/dyndynjyxa/aio-coding-hub/commit/8da488a5c0296b793eb184d0a081f09eda14af2e))
* **domain:** 优化按小时统计总 token 计算方式 ([8f3df70](https://github.com/dyndynjyxa/aio-coding-hub/commit/8f3df7039eb5b66d1780359e0ecbface88d3bec9))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** Circuit Breaker 引入 5 分钟滑动窗口衰减与 HalfOpen 渐进恢复 ([f90e59e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f90e59e3e72b5ff889ce37c1e8e9a225f15e7de3))
* **gateway:** Session TTL 改为滑动窗口，每次使用自动续期 ([3a6cb5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a6cb5c631c733133c96aa172be7e445d85444dd))
* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))
* **gateway:** 增强上游错误处理与界面错误详情展示 ([85f67c4](https://github.com/dyndynjyxa/aio-coding-hub/commit/85f67c4c1ffe08d102883458a2d9d29e0b2b98cf))
* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-chain:** 优化展示故障切换尝试详情和错误结构化信息 ([e2d530f](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2d530fceb3fcf52e9a7745847b13963e854994c))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 实现供应商编辑器和多功能配置组件 ([e9f2a45](https://github.com/dyndynjyxa/aio-coding-hub/commit/e9f2a45f64b30c12b66ddad13cf378cccfd4d3a7))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加 OAuth 限制重置倒计时 & 修复托盘退出重启问题 ([#168](https://github.com/dyndynjyxa/aio-coding-hub/issues/168)) ([4ca1248](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ca124860c48fd3764ecf1da861adef072267ba7))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 丰富错误详情上下文并优化请求记录错误展示 ([1ac8eef](https://github.com/dyndynjyxa/aio-coding-hub/commit/1ac8eefbf6107de383ee349abb5ee0e89c774a6f))
* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 支持推理强度新增等级xhigh ([36dbb77](https://github.com/dyndynjyxa/aio-coding-hub/commit/36dbb773c94f7acaa9d1a9e6ed68d8df02d6c950))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** 优化首页最近代理记录卡片展示与预览数据 ([#181](https://github.com/dyndynjyxa/aio-coding-hub/issues/181)) ([c5a0068](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5a0068ac81e6d97fd9a021c346ee7f0024da42d))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **ui:** 设置与首页展示优化，并修复 Node 24 下 pre-push 单测问题 ([#169](https://github.com/dyndynjyxa/aio-coding-hub/issues/169)) ([165db18](https://github.com/dyndynjyxa/aio-coding-hub/commit/165db18dce650cee175a8df07f9bc80168575aab))
* **ui:** 首页最近代理记录与配置信息展示优化 ([#185](https://github.com/dyndynjyxa/aio-coding-hub/issues/185)) ([84d98ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/84d98ef1b0489bb64e83f577c355a4780fe07227))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **update:** 更新对话框展示更新日志 ([#171](https://github.com/dyndynjyxa/aio-coding-hub/issues/171)) ([c55ccb2](https://github.com/dyndynjyxa/aio-coding-hub/commit/c55ccb2cb1fc18b1e109f41192a4362f3a4ff8af))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))
* 支持 CX2CC 使用当前 AIO 服务 Codex 网关作为来源 ([#194](https://github.com/dyndynjyxa/aio-coding-hub/issues/194)) ([2bf7117](https://github.com/dyndynjyxa/aio-coding-hub/commit/2bf7117585f20e03971831a04bd721fb6f620d67))
* 首页新增 Token 用量面板 ([#204](https://github.com/dyndynjyxa/aio-coding-hub/issues/204)) ([4513106](https://github.com/dyndynjyxa/aio-coding-hub/commit/45131069f2d67a0c909c1558102305f1cfe41028))


### Bug Fixes

* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复Rust测试线程数为单线程运行 ([87ec1fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/87ec1fe962d7b2913841e739e3ee7026f7145c36))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **claude-model-validation:** 优化界面中文提示文本 ([57651b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/57651b8bafc32c782733c938b44c95a423216b79))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **cli_update:** 修复提取语义版本字符串的字符截取逻辑 ([782fb95](https://github.com/dyndynjyxa/aio-coding-hub/commit/782fb95d05236afbbfdf80b4bfb15921b9c34b88))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **codex:** 修复 Pi 本地 endpoint 与 Responses 兼容约束 ([#180](https://github.com/dyndynjyxa/aio-coding-hub/issues/180)) ([8e7085e](https://github.com/dyndynjyxa/aio-coding-hub/commit/8e7085e69d1aabca28d398190239e99bcab4fe03))
* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** price CX2CC requests with translated model basis ([#175](https://github.com/dyndynjyxa/aio-coding-hub/issues/175)) ([342f585](https://github.com/dyndynjyxa/aio-coding-hub/commit/342f585c9b713077431e83ada0d008550fa5f708))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **failover:** 区分网关过滤与上游请求失败 ([441b6f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/441b6f0d84565bdd21b8d52334aaedd60425ebef))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** claude api-key auth fallback ([ac68780](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac687808a15cc8d412714d623e4a32ef10ece310))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** 修复 CX2CC 无 SSE 响应头成功响应的分类时机 ([#160](https://github.com/dyndynjyxa/aio-coding-hub/issues/160)) ([9edcd5b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9edcd5bf8396a0a2a84e5b368d984717b4d7c81f))
* **gateway:** 修复 HALF_OPEN 状态下熔断未及时解除的前端展示问题 ([#166](https://github.com/dyndynjyxa/aio-coding-hub/issues/166)) ([4c809f9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c809f9b0b6aee4e426d8f3a6d2aa53699fd7b35))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** reload 返回 Ok 但实际异步失败时升级到窗口重建 ([#172](https://github.com/dyndynjyxa/aio-coding-hub/issues/172)) ([e4f77b0](https://github.com/dyndynjyxa/aio-coding-hub/commit/e4f77b01c7204767b61d8bb787a374b270383736))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **mcp:** 修复 MCP Server Dialog 支持 SSE 类型和保存逻辑 ([a219783](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2197836c2aa9a431be0e2c8bc8b243dad2072fd))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **notification:** 优化系统通知及心跳监测逻辑 ([cfeb63f](https://github.com/dyndynjyxa/aio-coding-hub/commit/cfeb63f6b331df3be3feddbf0aac258018dba824))
* **oauth:** 调整 OAuth 刷新周期并移除 CLI 管理页 Claude OAuth 卡片 ([#184](https://github.com/dyndynjyxa/aio-coding-hub/issues/184)) ([3640ec7](https://github.com/dyndynjyxa/aio-coding-hub/commit/3640ec7853d81ba9dce8d8e4a049f0319f4827af))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **proxy:** 优化未匹配客户端错误的中止逻辑 ([05eb435](https://github.com/dyndynjyxa/aio-coding-hub/commit/05eb435e499786d8308f548d5115adf378adc7f6))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))
* **settings:** 设置默认关闭Billing Header整流器 ([9331253](https://github.com/dyndynjyxa/aio-coding-hub/commit/933125358a9574225cd1f317fcdc9d6b1679c6c4))
* **settings:** 限制上游流式空闲超时最小值为60秒 ([e7284c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e7284c251950bcfa27db72385603756472329646))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **ui:** 修复 Sidebar 组件状态文字显示异常问题 ([ff0b1ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/ff0b1ae74e8c08fa5c73044fa924e7c78e24284d))
* **update:** restore changelog and local preview flow ([#178](https://github.com/dyndynjyxa/aio-coding-hub/issues/178)) ([36a564d](https://github.com/dyndynjyxa/aio-coding-hub/commit/36a564dcaa33a6bd9c76a9bda30599a1d3f92c52))
* **usage:** 修复 Usage 统计中的 CX2CC 缓存命中率计算 ([#159](https://github.com/dyndynjyxa/aio-coding-hub/issues/159)) ([3472560](https://github.com/dyndynjyxa/aio-coding-hub/commit/3472560f62f88e4eae4b4d53e920c290869a2c7d))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **util:** 增加请求体大小限制至100MB并更新体积错误消息 ([b12c1ba](https://github.com/dyndynjyxa/aio-coding-hub/commit/b12c1baeccbfd29b8bcc4a055e1b6d7764d6d3dd))
* WebView2 不可恢复状态检测与分级恢复 ([#156](https://github.com/dyndynjyxa/aio-coding-hub/issues/156)) ([4869745](https://github.com/dyndynjyxa/aio-coding-hub/commit/4869745cb352279829317f18b5e1956c381b5b38))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.38.4](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.38.3...aio-coding-hub-v0.38.4) (2026-04-17)


### Features

* **cli-manager:** 在通用配置页新增上游代理相关设置支持 ([0b2489f](https://github.com/dyndynjyxa/aio-coding-hub/commit/0b2489f4c201af5daba697b4f272ca6de5767e54))


### Bug Fixes

* **mcp:** 修复 MCP Server Dialog 支持 SSE 类型和保存逻辑 ([a219783](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2197836c2aa9a431be0e2c8bc8b243dad2072fd))
* **ui:** 修复 Sidebar 组件状态文字显示异常问题 ([ff0b1ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/ff0b1ae74e8c08fa5c73044fa924e7c78e24284d))

## [0.38.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.38.2...aio-coding-hub-v0.38.3) (2026-04-16)


### Features

* 首页新增 Token 用量面板 ([#204](https://github.com/dyndynjyxa/aio-coding-hub/issues/204)) ([4513106](https://github.com/dyndynjyxa/aio-coding-hub/commit/45131069f2d67a0c909c1558102305f1cfe41028))


### Bug Fixes

* **util:** 增加请求体大小限制至100MB并更新体积错误消息 ([b12c1ba](https://github.com/dyndynjyxa/aio-coding-hub/commit/b12c1baeccbfd29b8bcc4a055e1b6d7764d6d3dd))

## [0.38.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.38.1...aio-coding-hub-v0.38.2) (2026-04-16)


### Features

* **skills:** 支持推理强度新增等级xhigh ([36dbb77](https://github.com/dyndynjyxa/aio-coding-hub/commit/36dbb773c94f7acaa9d1a9e6ed68d8df02d6c950))

## [0.38.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.38.0...aio-coding-hub-v0.38.1) (2026-04-12)


### Features

* **provider-chain:** 优化展示故障切换尝试详情和错误结构化信息 ([e2d530f](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2d530fceb3fcf52e9a7745847b13963e854994c))

## [0.38.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.7...aio-coding-hub-v0.38.0) (2026-04-12)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))
* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))
* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **circuit-breaker:** 支持运行时动态更新断路器配置 ([3cb8722](https://github.com/dyndynjyxa/aio-coding-hub/commit/3cb87220345020ea8916f192ac6c84281d2736f2))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli_proxy:** 添加自动同步以修复代理配置漂移问题 ([0a7b856](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a7b856e87d62fd3be84f6314a89f3f1a6706e92))
* **cli_sessions:** 优化 Claude-CLI 项目路径解析和工作目录提取 ([a0024ac](https://github.com/dyndynjyxa/aio-coding-hub/commit/a0024acf6c2e3bc1615d304d6ae681fbb4550371))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持 Claude Code 环境变量配置并修复网关重置缓存 ([#192](https://github.com/dyndynjyxa/aio-coding-hub/issues/192)) ([b41a2cf](https://github.com/dyndynjyxa/aio-coding-hub/commit/b41a2cfad6a964fe3f7dd9bd97a3db523bcc59b4))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* **deps:** 新增 react-markdown 和 tailwindcss 排版插件依赖 ([a58f747](https://github.com/dyndynjyxa/aio-coding-hub/commit/a58f7477ba4c35f4f0c5b4812d985c8294cf8cf3))
* **deps:** 添加 @mdxeditor/editor 依赖 ([8da488a](https://github.com/dyndynjyxa/aio-coding-hub/commit/8da488a5c0296b793eb184d0a081f09eda14af2e))
* **domain:** 优化按小时统计总 token 计算方式 ([8f3df70](https://github.com/dyndynjyxa/aio-coding-hub/commit/8f3df7039eb5b66d1780359e0ecbface88d3bec9))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** Circuit Breaker 引入 5 分钟滑动窗口衰减与 HalfOpen 渐进恢复 ([f90e59e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f90e59e3e72b5ff889ce37c1e8e9a225f15e7de3))
* **gateway:** Session TTL 改为滑动窗口，每次使用自动续期 ([3a6cb5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a6cb5c631c733133c96aa172be7e445d85444dd))
* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))
* **gateway:** 增强上游错误处理与界面错误详情展示 ([85f67c4](https://github.com/dyndynjyxa/aio-coding-hub/commit/85f67c4c1ffe08d102883458a2d9d29e0b2b98cf))
* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 实现供应商编辑器和多功能配置组件 ([e9f2a45](https://github.com/dyndynjyxa/aio-coding-hub/commit/e9f2a45f64b30c12b66ddad13cf378cccfd4d3a7))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加 OAuth 限制重置倒计时 & 修复托盘退出重启问题 ([#168](https://github.com/dyndynjyxa/aio-coding-hub/issues/168)) ([4ca1248](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ca124860c48fd3764ecf1da861adef072267ba7))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 丰富错误详情上下文并优化请求记录错误展示 ([1ac8eef](https://github.com/dyndynjyxa/aio-coding-hub/commit/1ac8eefbf6107de383ee349abb5ee0e89c774a6f))
* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** 优化首页最近代理记录卡片展示与预览数据 ([#181](https://github.com/dyndynjyxa/aio-coding-hub/issues/181)) ([c5a0068](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5a0068ac81e6d97fd9a021c346ee7f0024da42d))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **ui:** 设置与首页展示优化，并修复 Node 24 下 pre-push 单测问题 ([#169](https://github.com/dyndynjyxa/aio-coding-hub/issues/169)) ([165db18](https://github.com/dyndynjyxa/aio-coding-hub/commit/165db18dce650cee175a8df07f9bc80168575aab))
* **ui:** 首页最近代理记录与配置信息展示优化 ([#185](https://github.com/dyndynjyxa/aio-coding-hub/issues/185)) ([84d98ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/84d98ef1b0489bb64e83f577c355a4780fe07227))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **update:** 更新对话框展示更新日志 ([#171](https://github.com/dyndynjyxa/aio-coding-hub/issues/171)) ([c55ccb2](https://github.com/dyndynjyxa/aio-coding-hub/commit/c55ccb2cb1fc18b1e109f41192a4362f3a4ff8af))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))
* 支持 CX2CC 使用当前 AIO 服务 Codex 网关作为来源 ([#194](https://github.com/dyndynjyxa/aio-coding-hub/issues/194)) ([2bf7117](https://github.com/dyndynjyxa/aio-coding-hub/commit/2bf7117585f20e03971831a04bd721fb6f620d67))


### Bug Fixes

* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复Rust测试线程数为单线程运行 ([87ec1fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/87ec1fe962d7b2913841e739e3ee7026f7145c36))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **claude-model-validation:** 优化界面中文提示文本 ([57651b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/57651b8bafc32c782733c938b44c95a423216b79))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **cli_update:** 修复提取语义版本字符串的字符截取逻辑 ([782fb95](https://github.com/dyndynjyxa/aio-coding-hub/commit/782fb95d05236afbbfdf80b4bfb15921b9c34b88))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **codex:** 修复 Pi 本地 endpoint 与 Responses 兼容约束 ([#180](https://github.com/dyndynjyxa/aio-coding-hub/issues/180)) ([8e7085e](https://github.com/dyndynjyxa/aio-coding-hub/commit/8e7085e69d1aabca28d398190239e99bcab4fe03))
* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** price CX2CC requests with translated model basis ([#175](https://github.com/dyndynjyxa/aio-coding-hub/issues/175)) ([342f585](https://github.com/dyndynjyxa/aio-coding-hub/commit/342f585c9b713077431e83ada0d008550fa5f708))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **failover:** 区分网关过滤与上游请求失败 ([441b6f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/441b6f0d84565bdd21b8d52334aaedd60425ebef))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** claude api-key auth fallback ([ac68780](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac687808a15cc8d412714d623e4a32ef10ece310))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** 修复 CX2CC 无 SSE 响应头成功响应的分类时机 ([#160](https://github.com/dyndynjyxa/aio-coding-hub/issues/160)) ([9edcd5b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9edcd5bf8396a0a2a84e5b368d984717b4d7c81f))
* **gateway:** 修复 HALF_OPEN 状态下熔断未及时解除的前端展示问题 ([#166](https://github.com/dyndynjyxa/aio-coding-hub/issues/166)) ([4c809f9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c809f9b0b6aee4e426d8f3a6d2aa53699fd7b35))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** reload 返回 Ok 但实际异步失败时升级到窗口重建 ([#172](https://github.com/dyndynjyxa/aio-coding-hub/issues/172)) ([e4f77b0](https://github.com/dyndynjyxa/aio-coding-hub/commit/e4f77b01c7204767b61d8bb787a374b270383736))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **notification:** 优化系统通知及心跳监测逻辑 ([cfeb63f](https://github.com/dyndynjyxa/aio-coding-hub/commit/cfeb63f6b331df3be3feddbf0aac258018dba824))
* **oauth:** 调整 OAuth 刷新周期并移除 CLI 管理页 Claude OAuth 卡片 ([#184](https://github.com/dyndynjyxa/aio-coding-hub/issues/184)) ([3640ec7](https://github.com/dyndynjyxa/aio-coding-hub/commit/3640ec7853d81ba9dce8d8e4a049f0319f4827af))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **proxy:** 优化未匹配客户端错误的中止逻辑 ([05eb435](https://github.com/dyndynjyxa/aio-coding-hub/commit/05eb435e499786d8308f548d5115adf378adc7f6))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))
* **settings:** 设置默认关闭Billing Header整流器 ([9331253](https://github.com/dyndynjyxa/aio-coding-hub/commit/933125358a9574225cd1f317fcdc9d6b1679c6c4))
* **settings:** 限制上游流式空闲超时最小值为60秒 ([e7284c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e7284c251950bcfa27db72385603756472329646))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **update:** restore changelog and local preview flow ([#178](https://github.com/dyndynjyxa/aio-coding-hub/issues/178)) ([36a564d](https://github.com/dyndynjyxa/aio-coding-hub/commit/36a564dcaa33a6bd9c76a9bda30599a1d3f92c52))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **usage:** 修复 Usage 统计中的 CX2CC 缓存命中率计算 ([#159](https://github.com/dyndynjyxa/aio-coding-hub/issues/159)) ([3472560](https://github.com/dyndynjyxa/aio-coding-hub/commit/3472560f62f88e4eae4b4d53e920c290869a2c7d))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* WebView2 不可恢复状态检测与分级恢复 ([#156](https://github.com/dyndynjyxa/aio-coding-hub/issues/156)) ([4869745](https://github.com/dyndynjyxa/aio-coding-hub/commit/4869745cb352279829317f18b5e1956c381b5b38))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.37.7](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.6...aio-coding-hub-v0.37.7) (2026-04-11)


### Features

* **deps:** 添加 @mdxeditor/editor 依赖 ([8da488a](https://github.com/dyndynjyxa/aio-coding-hub/commit/8da488a5c0296b793eb184d0a081f09eda14af2e))

## [0.37.6](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.5...aio-coding-hub-v0.37.6) (2026-04-11)


### Features

* **providers:** 实现供应商编辑器和多功能配置组件 ([e9f2a45](https://github.com/dyndynjyxa/aio-coding-hub/commit/e9f2a45f64b30c12b66ddad13cf378cccfd4d3a7))
* 支持 CX2CC 使用当前 AIO 服务 Codex 网关作为来源 ([#194](https://github.com/dyndynjyxa/aio-coding-hub/issues/194)) ([2bf7117](https://github.com/dyndynjyxa/aio-coding-hub/commit/2bf7117585f20e03971831a04bd721fb6f620d67))

## [0.37.5](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.4...aio-coding-hub-v0.37.5) (2026-04-10)


### Features

* **cli-manager:** 支持 Claude Code 环境变量配置并修复网关重置缓存 ([#192](https://github.com/dyndynjyxa/aio-coding-hub/issues/192)) ([b41a2cf](https://github.com/dyndynjyxa/aio-coding-hub/commit/b41a2cfad6a964fe3f7dd9bd97a3db523bcc59b4))
* **gateway:** Circuit Breaker 引入 5 分钟滑动窗口衰减与 HalfOpen 渐进恢复 ([f90e59e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f90e59e3e72b5ff889ce37c1e8e9a225f15e7de3))
* **gateway:** Session TTL 改为滑动窗口，每次使用自动续期 ([3a6cb5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a6cb5c631c733133c96aa172be7e445d85444dd))

## [0.37.4](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.3...aio-coding-hub-v0.37.4) (2026-04-08)


### Bug Fixes

* **proxy:** 优化未匹配客户端错误的中止逻辑 ([05eb435](https://github.com/dyndynjyxa/aio-coding-hub/commit/05eb435e499786d8308f548d5115adf378adc7f6))

## [0.37.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.2...aio-coding-hub-v0.37.3) (2026-04-08)


### Features

* **cli_sessions:** 优化 Claude-CLI 项目路径解析和工作目录提取 ([a0024ac](https://github.com/dyndynjyxa/aio-coding-hub/commit/a0024acf6c2e3bc1615d304d6ae681fbb4550371))


### Bug Fixes

* **failover:** 区分网关过滤与上游请求失败 ([441b6f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/441b6f0d84565bdd21b8d52334aaedd60425ebef))
* **settings:** 限制上游流式空闲超时最小值为60秒 ([e7284c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e7284c251950bcfa27db72385603756472329646))

## [0.37.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.1...aio-coding-hub-v0.37.2) (2026-04-07)


### Features

* **deps:** 新增 react-markdown 和 tailwindcss 排版插件依赖 ([a58f747](https://github.com/dyndynjyxa/aio-coding-hub/commit/a58f7477ba4c35f4f0c5b4812d985c8294cf8cf3))
* **domain:** 优化按小时统计总 token 计算方式 ([8f3df70](https://github.com/dyndynjyxa/aio-coding-hub/commit/8f3df7039eb5b66d1780359e0ecbface88d3bec9))
* **proxy:** 丰富错误详情上下文并优化请求记录错误展示 ([1ac8eef](https://github.com/dyndynjyxa/aio-coding-hub/commit/1ac8eefbf6107de383ee349abb5ee0e89c774a6f))
* **ui:** 首页最近代理记录与配置信息展示优化 ([#185](https://github.com/dyndynjyxa/aio-coding-hub/issues/185)) ([84d98ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/84d98ef1b0489bb64e83f577c355a4780fe07227))


### Bug Fixes

* **claude-model-validation:** 优化界面中文提示文本 ([57651b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/57651b8bafc32c782733c938b44c95a423216b79))
* **oauth:** 调整 OAuth 刷新周期并移除 CLI 管理页 Claude OAuth 卡片 ([#184](https://github.com/dyndynjyxa/aio-coding-hub/issues/184)) ([3640ec7](https://github.com/dyndynjyxa/aio-coding-hub/commit/3640ec7853d81ba9dce8d8e4a049f0319f4827af))

## [0.37.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.37.0...aio-coding-hub-v0.37.1) (2026-04-06)


### Features

* **ui:** 优化首页最近代理记录卡片展示与预览数据 ([#181](https://github.com/dyndynjyxa/aio-coding-hub/issues/181)) ([c5a0068](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5a0068ac81e6d97fd9a021c346ee7f0024da42d))


### Bug Fixes

* **codex:** 修复 Pi 本地 endpoint 与 Responses 兼容约束 ([#180](https://github.com/dyndynjyxa/aio-coding-hub/issues/180)) ([8e7085e](https://github.com/dyndynjyxa/aio-coding-hub/commit/8e7085e69d1aabca28d398190239e99bcab4fe03))
* **update:** restore changelog and local preview flow ([#178](https://github.com/dyndynjyxa/aio-coding-hub/issues/178)) ([36a564d](https://github.com/dyndynjyxa/aio-coding-hub/commit/36a564dcaa33a6bd9c76a9bda30599a1d3f92c52))

## [0.37.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.36.0...aio-coding-hub-v0.37.0) (2026-04-05)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))
* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))
* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **circuit-breaker:** 支持运行时动态更新断路器配置 ([3cb8722](https://github.com/dyndynjyxa/aio-coding-hub/commit/3cb87220345020ea8916f192ac6c84281d2736f2))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli_proxy:** 添加自动同步以修复代理配置漂移问题 ([0a7b856](https://github.com/dyndynjyxa/aio-coding-hub/commit/0a7b856e87d62fd3be84f6314a89f3f1a6706e92))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))
* **gateway:** 增强上游错误处理与界面错误详情展示 ([85f67c4](https://github.com/dyndynjyxa/aio-coding-hub/commit/85f67c4c1ffe08d102883458a2d9d29e0b2b98cf))
* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加 OAuth 限制重置倒计时 & 修复托盘退出重启问题 ([#168](https://github.com/dyndynjyxa/aio-coding-hub/issues/168)) ([4ca1248](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ca124860c48fd3764ecf1da861adef072267ba7))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **ui:** 设置与首页展示优化，并修复 Node 24 下 pre-push 单测问题 ([#169](https://github.com/dyndynjyxa/aio-coding-hub/issues/169)) ([165db18](https://github.com/dyndynjyxa/aio-coding-hub/commit/165db18dce650cee175a8df07f9bc80168575aab))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **update:** 更新对话框展示更新日志 ([#171](https://github.com/dyndynjyxa/aio-coding-hub/issues/171)) ([c55ccb2](https://github.com/dyndynjyxa/aio-coding-hub/commit/c55ccb2cb1fc18b1e109f41192a4362f3a4ff8af))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复Rust测试线程数为单线程运行 ([87ec1fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/87ec1fe962d7b2913841e739e3ee7026f7145c36))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **cli_update:** 修复提取语义版本字符串的字符截取逻辑 ([782fb95](https://github.com/dyndynjyxa/aio-coding-hub/commit/782fb95d05236afbbfdf80b4bfb15921b9c34b88))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** price CX2CC requests with translated model basis ([#175](https://github.com/dyndynjyxa/aio-coding-hub/issues/175)) ([342f585](https://github.com/dyndynjyxa/aio-coding-hub/commit/342f585c9b713077431e83ada0d008550fa5f708))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** claude api-key auth fallback ([ac68780](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac687808a15cc8d412714d623e4a32ef10ece310))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 修复 CX2CC 无 SSE 响应头成功响应的分类时机 ([#160](https://github.com/dyndynjyxa/aio-coding-hub/issues/160)) ([9edcd5b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9edcd5bf8396a0a2a84e5b368d984717b4d7c81f))
* **gateway:** 修复 HALF_OPEN 状态下熔断未及时解除的前端展示问题 ([#166](https://github.com/dyndynjyxa/aio-coding-hub/issues/166)) ([4c809f9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c809f9b0b6aee4e426d8f3a6d2aa53699fd7b35))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** reload 返回 Ok 但实际异步失败时升级到窗口重建 ([#172](https://github.com/dyndynjyxa/aio-coding-hub/issues/172)) ([e4f77b0](https://github.com/dyndynjyxa/aio-coding-hub/commit/e4f77b01c7204767b61d8bb787a374b270383736))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **notification:** 优化系统通知及心跳监测逻辑 ([cfeb63f](https://github.com/dyndynjyxa/aio-coding-hub/commit/cfeb63f6b331df3be3feddbf0aac258018dba824))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))
* **settings:** 设置默认关闭Billing Header整流器 ([9331253](https://github.com/dyndynjyxa/aio-coding-hub/commit/933125358a9574225cd1f317fcdc9d6b1679c6c4))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **usage:** 修复 Usage 统计中的 CX2CC 缓存命中率计算 ([#159](https://github.com/dyndynjyxa/aio-coding-hub/issues/159)) ([3472560](https://github.com/dyndynjyxa/aio-coding-hub/commit/3472560f62f88e4eae4b4d53e920c290869a2c7d))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* WebView2 不可恢复状态检测与分级恢复 ([#156](https://github.com/dyndynjyxa/aio-coding-hub/issues/156)) ([4869745](https://github.com/dyndynjyxa/aio-coding-hub/commit/4869745cb352279829317f18b5e1956c381b5b38))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.35.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.35.2...aio-coding-hub-v0.35.3) (2026-04-04)


### Features

* **update:** 更新对话框展示更新日志 ([#171](https://github.com/dyndynjyxa/aio-coding-hub/issues/171)) ([c55ccb2](https://github.com/dyndynjyxa/aio-coding-hub/commit/c55ccb2cb1fc18b1e109f41192a4362f3a4ff8af))


### Bug Fixes

* **heartbeat_watchdog:** reload 返回 Ok 但实际异步失败时升级到窗口重建 ([#172](https://github.com/dyndynjyxa/aio-coding-hub/issues/172)) ([e4f77b0](https://github.com/dyndynjyxa/aio-coding-hub/commit/e4f77b01c7204767b61d8bb787a374b270383736))

## [0.35.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.35.1...aio-coding-hub-v0.35.2) (2026-04-04)


### Features

* **providers:** 添加 OAuth 限制重置倒计时 & 修复托盘退出重启问题 ([#168](https://github.com/dyndynjyxa/aio-coding-hub/issues/168)) ([4ca1248](https://github.com/dyndynjyxa/aio-coding-hub/commit/4ca124860c48fd3764ecf1da861adef072267ba7))
* **ui:** 设置与首页展示优化，并修复 Node 24 下 pre-push 单测问题 ([#169](https://github.com/dyndynjyxa/aio-coding-hub/issues/169)) ([165db18](https://github.com/dyndynjyxa/aio-coding-hub/commit/165db18dce650cee175a8df07f9bc80168575aab))


### Bug Fixes

* **gateway:** 修复 HALF_OPEN 状态下熔断未及时解除的前端展示问题 ([#166](https://github.com/dyndynjyxa/aio-coding-hub/issues/166)) ([4c809f9](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c809f9b0b6aee4e426d8f3a6d2aa53699fd7b35))

## [0.35.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.35.0...aio-coding-hub-v0.35.1) (2026-04-03)


### Features

* **circuit-breaker:** 支持运行时动态更新断路器配置 ([3cb8722](https://github.com/dyndynjyxa/aio-coding-hub/commit/3cb87220345020ea8916f192ac6c84281d2736f2))
* **gateway:** 增强上游错误处理与界面错误详情展示 ([85f67c4](https://github.com/dyndynjyxa/aio-coding-hub/commit/85f67c4c1ffe08d102883458a2d9d29e0b2b98cf))


### Bug Fixes

* **ci:** 修复Rust测试线程数为单线程运行 ([87ec1fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/87ec1fe962d7b2913841e739e3ee7026f7145c36))
* **cli_update:** 修复提取语义版本字符串的字符截取逻辑 ([782fb95](https://github.com/dyndynjyxa/aio-coding-hub/commit/782fb95d05236afbbfdf80b4bfb15921b9c34b88))
* **gateway:** claude api-key auth fallback ([ac68780](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac687808a15cc8d412714d623e4a32ef10ece310))
* **gateway:** 修复 CX2CC 无 SSE 响应头成功响应的分类时机 ([#160](https://github.com/dyndynjyxa/aio-coding-hub/issues/160)) ([9edcd5b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9edcd5bf8396a0a2a84e5b368d984717b4d7c81f))
* **usage:** 修复 Usage 统计中的 CX2CC 缓存命中率计算 ([#159](https://github.com/dyndynjyxa/aio-coding-hub/issues/159)) ([3472560](https://github.com/dyndynjyxa/aio-coding-hub/commit/3472560f62f88e4eae4b4d53e920c290869a2c7d))
* WebView2 不可恢复状态检测与分级恢复 ([#156](https://github.com/dyndynjyxa/aio-coding-hub/issues/156)) ([4869745](https://github.com/dyndynjyxa/aio-coding-hub/commit/4869745cb352279829317f18b5e1956c381b5b38))

## [0.35.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.34.0...aio-coding-hub-v0.35.0) (2026-04-02)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))
* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))
* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))
* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **notification:** 优化系统通知及心跳监测逻辑 ([cfeb63f](https://github.com/dyndynjyxa/aio-coding-hub/commit/cfeb63f6b331df3be3feddbf0aac258018dba824))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.33.11](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.10...aio-coding-hub-v0.33.11) (2026-04-02)


### Features

* add Claude OAuth support with multi-account switching ([#149](https://github.com/dyndynjyxa/aio-coding-hub/issues/149)) ([ef787b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef787b1ddf309ffcf9ffcb923d92bf2af3f557b6))

## [0.33.10](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.9...aio-coding-hub-v0.33.10) (2026-03-31)


### Features

* **gateway:** 实现熔断器半开状态与相关逻辑 ([9bd8146](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd81467541ceb40009dce68e052aeee44e82e36))
* **gateway:** 新增计费头修正功能及提供流空闲超时配置能力 ([bbf3d29](https://github.com/dyndynjyxa/aio-coding-hub/commit/bbf3d2910d6e5c7cda76b3a11032eb117b709376))

## [0.33.9](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.8...aio-coding-hub-v0.33.9) (2026-03-29)


### Features

* **proxy:** 实现对 Claude 请求的观察与请求日志生命周期管理 ([107d892](https://github.com/dyndynjyxa/aio-coding-hub/commit/107d89202defcd4bbb8727b15ec88bcf6bfe49e0))

## [0.33.8](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.7...aio-coding-hub-v0.33.8) (2026-03-29)


### Bug Fixes

* **tauri:** 修复 Windows 下 WSL 同步触发引用错误 ([696453d](https://github.com/dyndynjyxa/aio-coding-hub/commit/696453d0ab794902c20166d0ee2c5c5356911738))

## [0.33.7](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.6...aio-coding-hub-v0.33.7) (2026-03-29)


### Features

* add CX2CC tab, config export/import, Gemini config enhance, CLI… ([#138](https://github.com/dyndynjyxa/aio-coding-hub/issues/138)) ([7aba381](https://github.com/dyndynjyxa/aio-coding-hub/commit/7aba381a462812e6c6ea505de3650397d23b48b4))


### Bug Fixes

* **cli_proxy:** 修复数据库初始化错误处理逻辑 ([9230475](https://github.com/dyndynjyxa/aio-coding-hub/commit/9230475e4401e93e3dc34ad285ace4a03186cd16))
* **settings:** 增强设置读取错误处理和写入保护 ([6759e60](https://github.com/dyndynjyxa/aio-coding-hub/commit/6759e60edf1cb93e63f8c05787ed4f0a320a175b))

## [0.33.6](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.5...aio-coding-hub-v0.33.6) (2026-03-27)


### Features

* **proxy:** 增加请求中断日志中尝试信息的捕获与展示 ([0ad0955](https://github.com/dyndynjyxa/aio-coding-hub/commit/0ad0955730da9ee46e1904838412fe546794e0f5))
* **settings:** 添加通知声音开关配置项 ([d13ee18](https://github.com/dyndynjyxa/aio-coding-hub/commit/d13ee18228cde971e7490468c6831aa679a636ab))
* **settings:** 添加通知音效开关及完善通用配置界面 ([e8d285a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8d285a704ba3f1a82fda9b16f9c2dbba393a57d))

## [0.33.5](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.4...aio-coding-hub-v0.33.5) (2026-03-26)


### Bug Fixes

* **codex:** 修复切换 Codex Home 后代理状态与实际配置不一致 ([#125](https://github.com/dyndynjyxa/aio-coding-hub/issues/125)) ([e8f80b2](https://github.com/dyndynjyxa/aio-coding-hub/commit/e8f80b2838509b748d38ed6411219218b4077bf5))
* **macOS:** 修复macOS 在 CLI 管理页面读取不到工具 version 并提示 INTERNAL_ERROR ([#126](https://github.com/dyndynjyxa/aio-coding-hub/issues/126)) ([ce35a94](https://github.com/dyndynjyxa/aio-coding-hub/commit/ce35a945dd278b453a1ddebbe8e95fd5f4f12ee6))
* **skills:** unify card layout between general and local skill sections ([7f3b7bb](https://github.com/dyndynjyxa/aio-coding-hub/commit/7f3b7bba9efe0818b11ae6ddbfa0dc1c1576f0fa))
* **skills:** 优化目录复制以正确处理符号链接 ([8b21265](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b21265d116a184f82008b13792d472d68f13356))

## [0.33.4](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.3...aio-coding-hub-v0.33.4) (2026-03-25)


### Features

* **bindings:** 添加 HomeUsagePeriod 类型契约断言 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))


### Bug Fixes

* **commands:** 修复构建Claude启动命令时路径参数传递 ([9e714f4](https://github.com/dyndynjyxa/aio-coding-hub/commit/9e714f48bdbf7dff2d729131774518845303290a))
* **gateway:** 修正 Heartbeat 事件变量可见性及用法 ([a540d52](https://github.com/dyndynjyxa/aio-coding-hub/commit/a540d52012652075deee18c58d3e4b5611f4d547))

## [0.33.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.2...aio-coding-hub-v0.33.3) (2026-03-24)


### Features

* **gateway:** 优化协议兼容性处理与请求头管理 ([6be9161](https://github.com/dyndynjyxa/aio-coding-hub/commit/6be91613fbc0bfcd9b87fe419a8f9ad08178a1f7))


### Bug Fixes

* **app:** 修复并增强数据库重置和WSL配置功能 ([caf135a](https://github.com/dyndynjyxa/aio-coding-hub/commit/caf135a98905bcc4594f9f6c3729297e3c6dcf1c))
* **ci:** 优化 pre-push 钩子和测试命令的标准输入配置 ([d14abe2](https://github.com/dyndynjyxa/aio-coding-hub/commit/d14abe2ce2f35e53ea0ab750e8598aafb65f33ed))
* **tauri:** 修复可执行文件查找时的权限判断问题 ([e3815ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3815cec86d2f3bd8635fd7f95de8e30b5f36fa9))

## [0.33.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.1...aio-coding-hub-v0.33.2) (2026-03-24)


### Bug Fixes

* **codex:** resolve oauth login failure and stale provider names ([#116](https://github.com/dyndynjyxa/aio-coding-hub/issues/116)) ([48d647e](https://github.com/dyndynjyxa/aio-coding-hub/commit/48d647ef429232562c9b56e88d8a37f57960604a))
* **release:** keep Cargo.lock synced for release PRs ([c5bd423](https://github.com/dyndynjyxa/aio-coding-hub/commit/c5bd42355641cb8dcef13a1fa04d41795aeb5c82))

## [0.33.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.33.0...aio-coding-hub-v0.33.1) (2026-03-24)


### Features

* **codex:** support configurable Windows .codex locations ([#114](https://github.com/dyndynjyxa/aio-coding-hub/issues/114)) ([a8c77cd](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c77cdebdca52f7bb5ca758837c2b04bac14e3f))
* **skills:** support repo market and local CLI workflows ([3a0a24f](https://github.com/dyndynjyxa/aio-coding-hub/commit/3a0a24f13405d493237402dace175807b42de462))

## [0.33.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.8...aio-coding-hub-v0.33.0) (2026-03-22)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))
* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))
* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.32.8](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.7...aio-coding-hub-v0.32.8) (2026-03-22)


### Features

* **ui:** 本次主要优化了首页概览、设置页和代理记录页，同时顺手处理了首页包体和 Tauri 构建告警。 ([#111](https://github.com/dyndynjyxa/aio-coding-hub/issues/111)) ([4e6dbad](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e6dbad14cab8334d47a3a30ebfcf70485ad2e0d))

## [0.32.7](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.6...aio-coding-hub-v0.32.7) (2026-03-21)


### Features

* **home:** 添加供应商限额面板刷新按钮 ([18f4f91](https://github.com/dyndynjyxa/aio-coding-hub/commit/18f4f91d375f860312a126354a65efad6244e7ae))
* **proxy:** 支持 Codex 会话 ID 补全功能 ([25f8321](https://github.com/dyndynjyxa/aio-coding-hub/commit/25f8321536ccdfe9a68de1866bb9762794ac97b7))
* **ui:** 优化首页概览、CLI 代理状态与供应商页交互 ([#106](https://github.com/dyndynjyxa/aio-coding-hub/issues/106)) ([358e73f](https://github.com/dyndynjyxa/aio-coding-hub/commit/358e73f598fd48c7bbf131a3117e4801cec03ced))

## [0.32.6](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.5...aio-coding-hub-v0.32.6) (2026-03-18)


### Features

* **provider-chain:** 优化供应商链路视图及日志详情显示 ([72d4bc4](https://github.com/dyndynjyxa/aio-coding-hub/commit/72d4bc49dfd1380ce503ec23a98eb81b55a1d488))

## [0.32.5](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.4...aio-coding-hub-v0.32.5) (2026-03-18)


### Features

* **cx2cc:** add Codex-to-Claude-Code translation bridge ([#100](https://github.com/dyndynjyxa/aio-coding-hub/issues/100)) ([44d9c41](https://github.com/dyndynjyxa/aio-coding-hub/commit/44d9c416e434b72699e95984dbc156d413fc78dc))
* **domain:** 支持 cx2cc 提供者及缓存令牌追踪 ([3662c26](https://github.com/dyndynjyxa/aio-coding-hub/commit/3662c26c2ea72c25ef7e330a52a414a708164cd1))
* **home:** 添加工作区模式切换按钮并持久化请求日志简洁模式 ([d73bedd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d73bedd3bc27d82375969d09fa94336a268bd075))
* **ui:** 优化首页概览、供应商管理与设置页主题入口 ([#102](https://github.com/dyndynjyxa/aio-coding-hub/issues/102)) ([0adec0a](https://github.com/dyndynjyxa/aio-coding-hub/commit/0adec0af676842e9c5aee3e08e3a46d890d31c11))


### Bug Fixes

* **domain:** 修正 claude_terminal_launch_context 函数中 provider_id 验证和查询逻辑 ([316d375](https://github.com/dyndynjyxa/aio-coding-hub/commit/316d3754fc628d0a1e435aabf469ca992cb63efa))

## [0.32.4](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.3...aio-coding-hub-v0.32.4) (2026-03-16)


### Bug Fixes

* **ci:** 修复release.yml中AppImage路径解析问题 ([1876bd4](https://github.com/dyndynjyxa/aio-coding-hub/commit/1876bd428f888e9c2eb286a20b9aeeb00dda5c5a))

## [0.32.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.2...aio-coding-hub-v0.32.3) (2026-03-16)


### Bug Fixes

* **ci:** 修复release工作流中appimagetool下载地址 ([67d8071](https://github.com/dyndynjyxa/aio-coding-hub/commit/67d8071fecf6dfc227f8e41d03f067ec481bfd4f))

## [0.32.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.1...aio-coding-hub-v0.32.2) (2026-03-16)


### Features

* **build:** 添加Wayland兼容的AppImage构建支持 ([95c7130](https://github.com/dyndynjyxa/aio-coding-hub/commit/95c71307038962fc0e37fbd7b6df844301d8decb))
* **cli_proxy:** 添加 merge-restore 功能以保留用户更改 ([a7d05c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/a7d05c97fe1228d83ccf97be5ed9b6ec26c7bde0))
* **settings:** 新增关闭 Claude Git 参与者功能 ([cf23f0d](https://github.com/dyndynjyxa/aio-coding-hub/commit/cf23f0dec000cff63f222b0198360485deb60804))
* **wsl:** 添加 WSL 配置生命周期管理 — 退出恢复与崩溃自愈 ([bcbf54d](https://github.com/dyndynjyxa/aio-coding-hub/commit/bcbf54df5bf1e6b851f223ffad2a0ee135647c13))


### Bug Fixes

* suppress dead_code warnings on non-Windows CI and fix clippy lint ([8371047](https://github.com/dyndynjyxa/aio-coding-hub/commit/8371047c8a09fbf448f9aa11babc0fafe8b15f20))
* **wsl:** atomic write, remove dead fallback, add TOML comment ([7decfb5](https://github.com/dyndynjyxa/aio-coding-hub/commit/7decfb5803378ee3bfb5433bc88adb64562a6857))

## [0.32.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.32.0...aio-coding-hub-v0.32.1) (2026-03-15)


### Features

* **config:** 新增 personality 输出风格和 websocket 实验功能支持 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 在供应商列表页增加名称搜索功能 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))


### Bug Fixes

* **prompts:** 修改新增和编辑时 Prompt 保存按钮禁用条件 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))
* **providers:** 敏感配置信息变更时清理运行时 session 绑定 ([a8df6f1](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8df6f1e9bfef48ded10f0175fb95ee028e933a5))

## [0.32.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.31.2...aio-coding-hub-v0.32.0) (2026-03-14)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.31.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.31.1...aio-coding-hub-v0.31.2) (2026-03-14)


### Bug Fixes

* **tauri:** 修复注册表键句柄初始化问题 ([6f468c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f468c9a692e1b7aa8bd343a8ce74ce07d7ad813))

## [0.31.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.31.0...aio-coding-hub-v0.31.1) (2026-03-14)


### Features

* **build:** 添加Windows便携版ZIP构建和WebView2检查 ([fef41e1](https://github.com/dyndynjyxa/aio-coding-hub/commit/fef41e12f2a1301743b40de4c7402f4b02fa80f4))

## [0.31.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.15...aio-coding-hub-v0.31.0) (2026-03-12)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))
* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))
* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))
* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.30.15](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.14...aio-coding-hub-v0.30.15) (2026-03-12)


### Features

* **wsl:** 完善 WSL 会话浏览、MCP/提示词同步及删除功能，补充前端测试覆盖率 ([b1308a1](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1308a1e7f3eaf7e871862f3119d7678be72c6aa))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([6147df2](https://github.com/dyndynjyxa/aio-coding-hub/commit/6147df28f904798b7d8e02c5e5946ec3453187c6))
* **wsl:** 支持浏览 WSL 环境中的 CLI 会话记录，增加wsl提示词和mcp同步，并有可见提示 ([41d7d26](https://github.com/dyndynjyxa/aio-coding-hub/commit/41d7d2661a03a3dea90bcb63a06f384fde1ac31a))


### Bug Fixes

* **wsl:** 修正同步边界与 sessions 状态 ([cc41840](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc41840fb88744c926544436cf885b440f240403))

## [0.30.14](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.13...aio-coding-hub-v0.30.14) (2026-03-11)


### Features

* **usage:** 添加供应商过滤支持以改进使用统计查询 ([e2178d9](https://github.com/dyndynjyxa/aio-coding-hub/commit/e2178d93ae413307cd4bb5f830c30550a6e0af1d))


### Performance Improvements

* **home:** 优化实时追踪卡片动画与样式过渡效果 ([48c9966](https://github.com/dyndynjyxa/aio-coding-hub/commit/48c99669d5658884bc594dcebdb35219d0c25e23))

## [0.30.13](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.12...aio-coding-hub-v0.30.13) (2026-03-10)


### Features

* add gemini oauth code assist proxy support ([4a892d0](https://github.com/dyndynjyxa/aio-coding-hub/commit/4a892d035fbcdd5273c909de063eede5d42598fa))
* **Oauth:** adding gemini Oauth support ([fd1eb79](https://github.com/dyndynjyxa/aio-coding-hub/commit/fd1eb7933410510e9ee46e469234d91658a49fcf))
* **providers:** 支持复制供应商配置并预填创建表单 ([c8fb707](https://github.com/dyndynjyxa/aio-coding-hub/commit/c8fb7078131ad67e4d2895f81467a9358b897d2c))


### Bug Fixes

* **ci:** satisfy rust clippy checks ([38d0bc0](https://github.com/dyndynjyxa/aio-coding-hub/commit/38d0bc0081cc90b24bd83e4ced30566d861ea69b))
* **cli-proxy:** 修复 Codex CLI 在 Windows 下的沙箱配置与认证模式 ([b79d072](https://github.com/dyndynjyxa/aio-coding-hub/commit/b79d072f39405c15125a8a6391bff122c9a5f315))
* **gateway:** allow failover success handler arg count ([0c559cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/0c559cba801d59332a94eb650571487b6b18a53b))
* **scripts:** 修复生成绑定文件格式化问题 ([9ff697b](https://github.com/dyndynjyxa/aio-coding-hub/commit/9ff697b6b8c93238f48518f27f274df33ba55a9a))

## [0.30.12](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.11...aio-coding-hub-v0.30.12) (2026-03-09)


### Features

* **cli-manager:** 支持自定义GPT-5.4模型上下文窗口和自动压缩限制 ([024dca7](https://github.com/dyndynjyxa/aio-coding-hub/commit/024dca78798022fef014a6a4c5b7a63eb6ecd663))
* **config:** 添加 GPT-5.4 关联配置及快速模式支持 ([38a11cb](https://github.com/dyndynjyxa/aio-coding-hub/commit/38a11cb4c33300a2a7edb19848d97e25e966688b))
* **gateway,providers,oauth:** codex-oauth-with-proxy ([#76](https://github.com/dyndynjyxa/aio-coding-hub/issues/76)) ([f37e59a](https://github.com/dyndynjyxa/aio-coding-hub/commit/f37e59a3dbfdc8a95d18e592f1931c775f19c2ab))
* **settings:** 新增静默启动配置支持 ([fcc436b](https://github.com/dyndynjyxa/aio-coding-hub/commit/fcc436b5dc5baf3b57e7160bd7e3562275535072))


### Bug Fixes

* **cli-manager:** 修正模型参数解析逻辑以避免默认值覆盖 ([ae2b7fe](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae2b7feecfd6e06462b8b0990204fc55d6ad3ccf))
* **utils:** 修正computeOutputTokensPerSecond回退逻辑 ([7c59559](https://github.com/dyndynjyxa/aio-coding-hub/commit/7c59559ad0b525e478577d74518173753530a980))

## [0.30.11](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.10...aio-coding-hub-v0.30.11) (2026-03-03)


### Bug Fixes

* **cost:** 修正成本乘数比较逻辑为包含零值 ([db69776](https://github.com/dyndynjyxa/aio-coding-hub/commit/db6977635f96fc55fa1b4d84d1d71e67dd8dd0b1))

## [0.30.10](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.9...aio-coding-hub-v0.30.10) (2026-03-03)


### Features

* **providers:** 增加供应商备注字段并支持读取API Key ([fec7057](https://github.com/dyndynjyxa/aio-coding-hub/commit/fec7057d137a7c0b38b46b5591a9e19e624b679a))


### Bug Fixes

* **db:** 修复providers表note字段迁移及数据处理问题 ([fa8ecda](https://github.com/dyndynjyxa/aio-coding-hub/commit/fa8ecda9bad231ed424c812c1c7cd3d0850b8565))

## [0.30.9](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.8...aio-coding-hub-v0.30.9) (2026-03-02)


### Features

* **mcp:** 优化服务器键生成与导入逻辑，支持保留大小写 ([f61a5c6](https://github.com/dyndynjyxa/aio-coding-hub/commit/f61a5c6be09795efaf9c4aafe7fee5f86329c0ea))
* **skills:** 支持从本地源恢复缺失的ssot技能目录 ([4414f7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/4414f7d38a44e4aff7de0730fe591b93146d7468))


### Bug Fixes

* **mcp:** 修复导入服务器时基于 server_key 的重复处理 ([f6e6458](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6e64582e1e4c478ec014e61258611d971f8b3b4))

## [0.30.8](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.7...aio-coding-hub-v0.30.8) (2026-03-02)


### Features

* **skills:** 添加 Skill 返回本机已安装功能 ([84cfd0b](https://github.com/dyndynjyxa/aio-coding-hub/commit/84cfd0be09c5c38dbd9613533062a3daef6c57df))


### Bug Fixes

* **skills:** 优化符号链接目录的移除逻辑 ([2ef9928](https://github.com/dyndynjyxa/aio-coding-hub/commit/2ef9928eb3d1d4fa23cb22e2035384e7be2a01f6))

## [0.30.7](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.6...aio-coding-hub-v0.30.7) (2026-03-01)


### Features

* **gateway:** 添加决策链以丰富失败重试事件细节 ([262e98c](https://github.com/dyndynjyxa/aio-coding-hub/commit/262e98cb0ac974c5452e037ac51d5730625d1ef2))
* **mcp:** 添加 env 和 header 键值对格式校验 ([7d698ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/7d698ca04f1cc9f9c0d420f6d7fec2a53f2d643a))


### Bug Fixes

* **gateway:** 修正 provider 重新排序时清除会话绑定逻辑 ([f03c02e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f03c02e5332fe84496a029b2e5d130b558cfad31))

## [0.30.6](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.5...aio-coding-hub-v0.30.6) (2026-03-01)


### Features

* **claudeModelValidation:** 优化模型验证对话框和多轮验证流程支持 ([3f6c031](https://github.com/dyndynjyxa/aio-coding-hub/commit/3f6c03102db7aaeaa2d8399ebdac1cc4787c2a84))

## [0.30.5](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.4...aio-coding-hub-v0.30.5) (2026-02-28)


### Features

* **cli-manager:** 对齐 CCH 基础配置开关 ([55779ef](https://github.com/dyndynjyxa/aio-coding-hub/commit/55779efce6964a17b423869af77f3ebff567d62c))
* **config:** 新增计划模式推理强度配置项 ([6f5da87](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f5da87696af5c90054d6ca5be0f25e0a91eba40))
* **gateway:** 对齐 CCH 基础配置整流 ([a1c1b5c](https://github.com/dyndynjyxa/aio-coding-hub/commit/a1c1b5c2b730b89184d59fac207d252e9d415c93))

## [0.30.4](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.3...aio-coding-hub-v0.30.4) (2026-02-27)


### Bug Fixes

* **heartbeat_watchdog:** 优化窗口重载的错误处理逻辑 ([6188e6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6188e6c29135c0126490882ceb54302d112ec79c))

## [0.30.3](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.2...aio-coding-hub-v0.30.3) (2026-02-25)


### Features

* **cli-sessions:** P0批次1 - 安全校验/React Query/Router state/虚拟化依赖 ([53c9d43](https://github.com/dyndynjyxa/aio-coding-hub/commit/53c9d4320566b03ff5e655ad2442d46a67f77572))
* **cli-sessions:** P0批次2 - 应用安全校验和状态管理重构 ([2dd098f](https://github.com/dyndynjyxa/aio-coding-hub/commit/2dd098fd39d0d45040b83a0cbd80cb13d4a29352))
* **cli-sessions:** P0批次3 - 三个列表虚拟化 ([d48fccd](https://github.com/dyndynjyxa/aio-coding-hub/commit/d48fccd775086bd11c6cf01147fedf0a3c44e86a))
* **cli-sessions:** P1批次 - 布局一致性和Shell转义安全 ([84723f3](https://github.com/dyndynjyxa/aio-coding-hub/commit/84723f377e5088d2f80574be84e6fa819038bb36))
* **codex:** add multi_agent feature toggle ([f56a201](https://github.com/dyndynjyxa/aio-coding-hub/commit/f56a2016bb535812e1a00edb0056e0faa6f44957))


### Bug Fixes

* **cli-sessions:** 修复SessionsPage Card容器flex布局 ([2d2a048](https://github.com/dyndynjyxa/aio-coding-hub/commit/2d2a0481f9811160223f9753d6edec5a28dcfc6c))
* **components:** 修复ClaudeModelValidationDialog点击事件阻塞问题 ([9bd5f53](https://github.com/dyndynjyxa/aio-coding-hub/commit/9bd5f53f38d01fc312b979e3620b5e0badaba585))
* **sessions:** 剥离替换字符并调整按钮样式 ([3586a16](https://github.com/dyndynjyxa/aio-coding-hub/commit/3586a165ceb8ba3afc42a34fdf4228c71b18cce5))
* 修复clippy redundant_pattern_matching警告 ([b0274a6](https://github.com/dyndynjyxa/aio-coding-hub/commit/b0274a663396a2958e470e2167933470bf34a70a))

## [0.30.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.1...aio-coding-hub-v0.30.2) (2026-02-23)


### Bug Fixes

* **router:** 修复侧边栏快速点击导航卡死问题 ([8b1f862](https://github.com/dyndynjyxa/aio-coding-hub/commit/8b1f862542b8bd94770ab5f937772a53a4bd1d22))
* **tauri:** 修复 Cargo.lock 同步及 CLI 代理切换后 MCP 同步问题 ([1854b00](https://github.com/dyndynjyxa/aio-coding-hub/commit/1854b00205b4b3a257b984b5a6c5271067b2545e))

## [0.30.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.30.0...aio-coding-hub-v0.30.1) (2026-02-23)


### Features

* **settings:** 新增任务结束提醒开关和相关功能 ([2fb4022](https://github.com/dyndynjyxa/aio-coding-hub/commit/2fb4022ff2f1078238ced25188960f19da188260))
* **taskCompleteNotifyEvents:** 改进任务完成通知的请求追踪与静默期控制 ([e3f03d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/e3f03d4bf2276db371e170ee4739cd379b6d3fe5))

## [0.30.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.29.1...aio-coding-hub-v0.30.0) (2026-02-23)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.29.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.29.0...aio-coding-hub-v0.29.1) (2026-02-23)


### Features

* **ClaudeModelValidationDialog:** 添加综合协议验证功能与UI展示 ([b6ede30](https://github.com/dyndynjyxa/aio-coding-hub/commit/b6ede30e61e19f9af69e8d7153cbc711b3e3a180))
* **gateway:** 支持会话绑定提供者的查询与恢复 ([cbfb17e](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbfb17e385f6ee4689148c8630f56bed0c281c95))


### Bug Fixes

* **ci:** 修正发布流程中更新器 JSON 文件参数名称 ([9a4c0f0](https://github.com/dyndynjyxa/aio-coding-hub/commit/9a4c0f063bd645e3286e67f1607334a84a5cb6fd))
* **proxy:** 允许 resolve_session_bound_provider_id 函数有多个参数 ([705457e](https://github.com/dyndynjyxa/aio-coding-hub/commit/705457eac5092ccd98a0f3523ea1986c67dd9d9c))

## [0.29.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.28.2...aio-coding-hub-v0.29.0) (2026-02-22)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))
* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.28.2](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.28.1...aio-coding-hub-v0.28.2) (2026-02-22)


### Features

* **app:** 添加应用心跳机制与监听支持 ([df78171](https://github.com/dyndynjyxa/aio-coding-hub/commit/df781712d16a2f5ccc99e37a687d39cb4e4f56c5))
* **wsl:** 支持WSL宿主机地址模式自动检测与自定义 ([f809e86](https://github.com/dyndynjyxa/aio-coding-hub/commit/f809e86ab3690214ba2407c14e4dee1febd9ab14))
* **wsl:** 添加启动时自动检测和配置 WSL 环境功能 ([707bd55](https://github.com/dyndynjyxa/aio-coding-hub/commit/707bd5518fd9881715ec5f3df0ef9250970570bb))


### Bug Fixes

* **wsl:** 修复 WSL 脚本错误消息编码和路径写入问题 ([bccd5c9](https://github.com/dyndynjyxa/aio-coding-hub/commit/bccd5c93110641898e04cd1cde031df604af637b))
* **wsl:** 修复WSL适配器IPv4解析和状态脚本处理 ([06ae9b1](https://github.com/dyndynjyxa/aio-coding-hub/commit/06ae9b1f462572550f327c3afe4034179b1da491))

## [0.28.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.28.0...aio-coding-hub-v0.28.1) (2026-02-16)


### Bug Fixes

* **domain:** 修复 SSE 流错误处理逻辑 ([4446939](https://github.com/dyndynjyxa/aio-coding-hub/commit/4446939c457735727f96dce0b09c91ae6b616c1d))

## [0.28.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.27.0...aio-coding-hub-v0.28.0) (2026-02-13)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Features

* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))
* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))


### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.27.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.26.0...aio-coding-hub-v0.27.0) (2026-02-13)


### ⚠ BREAKING CHANGES

* **infra:** request_attempt_logs 表不再创建或写入

### Code Refactoring

* **infra:** 移除 request_attempt_logs 独立表，改用 request_logs.attempts_json 派生 ([3fb2627](https://github.com/dyndynjyxa/aio-coding-hub/commit/3fb2627407e1b9b57758a8a40d3a7d7393278e1b))

## [0.26.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.25.0...aio-coding-hub-v0.26.0) (2026-02-13)


### Features

* **console:** 改进控制台界面并增加日志过滤和搜索功能 ([93badf8](https://github.com/dyndynjyxa/aio-coding-hub/commit/93badf8766c9a415c821c3f14084183d18d31687))
* **providers:** 添加供应商标签功能，支持分类筛选 ([7671732](https://github.com/dyndynjyxa/aio-coding-hub/commit/76717329a119f9a65dc2f3a9dffe0a887063b0bd))


### Bug Fixes

* **cli_manager:** 修复 run_in_login_shell 的平台兼容性处理 ([9f81433](https://github.com/dyndynjyxa/aio-coding-hub/commit/9f814337d08f36c08e37486f95b9c9da62880fc1))

## [0.25.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.24.1...aio-coding-hub-v0.25.0) (2026-02-12)


### Features

* **cli:** 添加 Claude 终端启动命令生成及剪贴板管理插件支持 ([ba3d3c2](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba3d3c20d8d1d40accc0d97780c4dae54d48c71a))
* **gateway:** 支持强制指定请求的Provider并更新Claude终端启动逻辑 ([904a9aa](https://github.com/dyndynjyxa/aio-coding-hub/commit/904a9aa6805681fb5642e350105803ce01ae998b))


### Bug Fixes

* **ci:** 修复正则表达式转义字符问题 ([ba805c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/ba805c3b2f147f153cbe39042b078547eb36da5a))

## [0.24.1](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.24.0...aio-coding-hub-v0.24.1) (2026-02-11)


### Bug Fixes

* **gateway:** 调整上游连接超时与错误切换逻辑 ([a6870ae](https://github.com/dyndynjyxa/aio-coding-hub/commit/a6870ae14b6b5bb8edce814ca37da2000e84f6b4))

## [0.24.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.23.0...aio-coding-hub-v0.24.0) (2026-02-10)


### Features

* **settings:** 新增缓存异常监测功能开关 ([ea681c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/ea681c155346da3057f25e25867ab75a818f4157))
* **ui:** 统一 Loading/Empty/Error 状态反馈组件 ([b27f64a](https://github.com/dyndynjyxa/aio-coding-hub/commit/b27f64a79a1ad655a37992527794759f9f8c5370))


### Bug Fixes

* **ci:** 修复CI流程中正则表达式重复问题 ([609f2ea](https://github.com/dyndynjyxa/aio-coding-hub/commit/609f2ea657034a58b6f175b995e05431829f6dd9))
* **codex-tab:** sandbox_mode danger-full-access 选择不生效及高级配置不回显 ([3943401](https://github.com/dyndynjyxa/aio-coding-hub/commit/3943401524c8ef6a179e65e8ee62fd2ac4f784cb))
* **deps:** 升级 react-router-dom 7.11→7.13 修复 XSS 漏洞 ([c4db630](https://github.com/dyndynjyxa/aio-coding-hub/commit/c4db630b4478cab2f1180f03b324cfc0af9d42e3))
* **theme:** 修复 dark mode 切换闪烁回退问题 ([ac9500c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ac9500c04a108c5bc15921353b691394a689ac54))

## [0.23.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.22.0...aio-coding-hub-v0.23.0) (2026-02-08)


### Features

* **app:** 优化页面路由懒加载和加载反馈体验 ([504256e](https://github.com/dyndynjyxa/aio-coding-hub/commit/504256e11ed517797405f8bb4ab3d353607cb1ae))
* mac最小化优化 ([1f11a5d](https://github.com/dyndynjyxa/aio-coding-hub/commit/1f11a5df9623f8cab90bb40f5c499c5d3569f01d))
* **route:** 支持展示同一 provider 的连续尝试次数及跳过状态 ([6659157](https://github.com/dyndynjyxa/aio-coding-hub/commit/6659157a12c3809b1e4d8de7bf95b95afe6ed383))


### Bug Fixes

* **gateway:** finalize failed requests and align error codes ([871de9c](https://github.com/dyndynjyxa/aio-coding-hub/commit/871de9c9c9e06ed6cb03026ceb21dfc4b0ba18d3))
* **skills:** 移除批量导入功能并改为刷新本机列表 ([45b9618](https://github.com/dyndynjyxa/aio-coding-hub/commit/45b961847b458f72f2bc062bdcdfef93c8722da8))

## [0.22.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.21.0...aio-coding-hub-v0.22.0) (2026-02-07)


### Features

* **cli-manager:** add experimental agent teams setting and update related tests ([6e1dd0c](https://github.com/dyndynjyxa/aio-coding-hub/commit/6e1dd0c82a19f7fa40728fa7fa6d7f23605dfab0))
* **components:** enhance HomeRequestLogsPanel and RealtimeTraceCards with new formatting utilities ([e6a3550](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6a3550636e4278100a24d009e49ade1056733bc))
* **home:** enhance status handling with failover support ([5aab8a9](https://github.com/dyndynjyxa/aio-coding-hub/commit/5aab8a92c4440062d18a3ecf495375d11a461660))
* **theme:** add dark mode and native window theme sync ([588a373](https://github.com/dyndynjyxa/aio-coding-hub/commit/588a37311c456bd2182ac1676c8e9b309157353f))


### Bug Fixes

* **tests:** update RealtimeTraceCards test to reflect token display format change ([f43633e](https://github.com/dyndynjyxa/aio-coding-hub/commit/f43633e5381f44447bbf8aa64c1065d222687c59))

## [0.21.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.20.0...aio-coding-hub-v0.21.0) (2026-02-06)


### Features

* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))
* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))
* **updater:** display release notes in update dialog ([b891ed7](https://github.com/dyndynjyxa/aio-coding-hub/commit/b891ed75a1b67a9df281917ffa94e684fb372664))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))
* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))
* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))

## [0.20.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.19.0...aio-coding-hub-v0.20.0) (2026-02-06)


### Features

* **core:** improve workspace imports and startup resilience ([1d7dbf0](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d7dbf0b73cde2b78a70be945c6fd8e248b30c1d))
* **mcp:** implement batch import for local skills and add global error reporting ([51e053c](https://github.com/dyndynjyxa/aio-coding-hub/commit/51e053c81f1db00696f0cb968860033deee12cce))


### Bug Fixes

* **ClaudeModelValidationDialog:** adjust dialog max-width for responsive design ([11bdfd0](https://github.com/dyndynjyxa/aio-coding-hub/commit/11bdfd0df1b51923a561211f6cc6d5383eedf76c))

## [0.19.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.18.0...aio-coding-hub-v0.19.0) (2026-02-04)


### Features

* **sort-modes:** add toggle functionality for enabling/disabling providers in sort modes and update related services ([e6cd992](https://github.com/dyndynjyxa/aio-coding-hub/commit/e6cd99241f5c86da3f62afebefeffdf33e62b8f0))


### Bug Fixes

* **ci:** add explicit permissions to release-please job ([8c77c04](https://github.com/dyndynjyxa/aio-coding-hub/commit/8c77c041b0d6f5081abf6ea9a39e1031dc56ad75))
* **ci:** ensure consistent use of RELEASE_PLEASE_TOKEN in release workflow for GitHub actions ([f8a439d](https://github.com/dyndynjyxa/aio-coding-hub/commit/f8a439d213346a907dfc7355b6b6caf4b4194799))
* **ci:** quote FALLBACK_NOTES value in release workflow ([536896c](https://github.com/dyndynjyxa/aio-coding-hub/commit/536896ca4072f48002e8c83b91d78164ed40384f))
* **ci:** revert release-please job to original config ([0d1afad](https://github.com/dyndynjyxa/aio-coding-hub/commit/0d1afade58707c53554f7680dd7455d6ef547187))
* **ci:** update release workflow to consistently use RELEASE_PLEASE_TOKEN for GitHub actions ([2c45c46](https://github.com/dyndynjyxa/aio-coding-hub/commit/2c45c461ddf157a4b781c146a0ebed5cd9dc1a44))
* **ci:** update release workflow to use RELEASE_PLEASE_TOKEN for GitHub actions ([48ec3ce](https://github.com/dyndynjyxa/aio-coding-hub/commit/48ec3ce92e28702ee9920eaa42d2f7374b07be31))
* **ci:** use PAT for release-please to fix permission issue ([a2919f2](https://github.com/dyndynjyxa/aio-coding-hub/commit/a2919f2446d8fcb1c4c7ac8dc6a1b4f63f705157))

## [0.18.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.17.0...aio-coding-hub-v0.18.0) (2026-02-03)


### Features

* **charts:** migrate from ECharts to Recharts for improved charting capabilities ([b747b61](https://github.com/dyndynjyxa/aio-coding-hub/commit/b747b61a8dd587043a7e8de01a5f9b3d64ead7ae))
* **cli-manager:** add TOML configuration support for Codex ([826737a](https://github.com/dyndynjyxa/aio-coding-hub/commit/826737a89b74076d5bd90d960e876fb86a12e1cd))
* **cli:** add CLI proxy startup recovery feature ([eb40a6f](https://github.com/dyndynjyxa/aio-coding-hub/commit/eb40a6f03d9a3b50b501795727a06b7ce9013fc1))
* **home:** add provider limit usage overview tab ([c224748](https://github.com/dyndynjyxa/aio-coding-hub/commit/c224748c590d1b242df045a7e81667a623d0ec0b))
* **home:** add provider limit usage overview tab ([6473253](https://github.com/dyndynjyxa/aio-coding-hub/commit/64732536a25e140193242e9829aacb2cce15f05d))
* **home:** add window start timestamps for provider limit usage ([69a91a2](https://github.com/dyndynjyxa/aio-coding-hub/commit/69a91a21567b6a2c9af2ac879936dd75a6004e37))
* **home:** enhance HomeCostPanel with data-testid attributes and update tests ([b1d23d2](https://github.com/dyndynjyxa/aio-coding-hub/commit/b1d23d2575afb25d3314911b0c6488a872f56b46))
* **home:** enhance UI components and improve layout consistency ([70d9655](https://github.com/dyndynjyxa/aio-coding-hub/commit/70d9655cf1a740676e81bcb0a1e204b81abdd1c9))
* **home:** implement CLI proxy environment conflict checks ([aceff42](https://github.com/dyndynjyxa/aio-coding-hub/commit/aceff428537261c5132b5cb4ebdcb22d16efec82))
* **home:** implement CLI proxy environment conflict checks ([4c014ca](https://github.com/dyndynjyxa/aio-coding-hub/commit/4c014ca5ab04dab7aa5ca38799d69d1a8eb3cc3e))
* **responsive:** enhance layout and styling for improved mobile experience ([e22483a](https://github.com/dyndynjyxa/aio-coding-hub/commit/e22483a8da8c35822c6e5b0532aa1461cb68cf95))
* **settings:** update Claude settings and remove deprecated options ([49e055a](https://github.com/dyndynjyxa/aio-coding-hub/commit/49e055aeb176819cb56a925aecbd51f362008762))
* **tauri:** update error handling and add thiserror dependency ([10d918a](https://github.com/dyndynjyxa/aio-coding-hub/commit/10d918a0a0a746b4d25c1c236f88c0110ec664c3))
* **usage:** add summary stat cards with filter layout optimization ([f6c9206](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6c9206ba6e0b424748ba05f0ac749884d5bf0d3))


### Bug Fixes

* **home:** update HomeCostPanel with accessibility labels and improve test assertions ([0bda6c1](https://github.com/dyndynjyxa/aio-coding-hub/commit/0bda6c1ce8aec6920b30810882f3a804c62ab732))

## [0.17.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.16.0...aio-coding-hub-v0.17.0) (2026-02-02)


### Features

* **provider-editor:** enhance ProviderEditorDialog with limit configuration cards ([cc14a00](https://github.com/dyndynjyxa/aio-coding-hub/commit/cc14a009303129793ceec840933155dcfad775d8))
* **usage:** add cache rate trend functionality to UsagePage ([5535e7d](https://github.com/dyndynjyxa/aio-coding-hub/commit/5535e7d3480237284037ef841d2878bfa6a180f5))
* **workspaces:** add WorkspacesPage route and enhance CLI manager settings ([2784072](https://github.com/dyndynjyxa/aio-coding-hub/commit/2784072e26748aa21f679c245f74cf3063f4177c))
* **workspaces:** enhance MCP and Prompts management with workspace support ([791ee6c](https://github.com/dyndynjyxa/aio-coding-hub/commit/791ee6c88b06c16c596b82dcf7956ea5b98dc18d))
* **workspaces:** improve workspace switching and management functionality ([496c9c3](https://github.com/dyndynjyxa/aio-coding-hub/commit/496c9c35daa23be4d2c44f0653bb11bcb5206e1f))

## [0.16.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.15.0...aio-coding-hub-v0.16.0) (2026-01-29)


### Features

* **app:** add LogsPage route and enhance CLI manager settings ([6796715](https://github.com/dyndynjyxa/aio-coding-hub/commit/679671526be935129211978b3598a3962f7e2a8e))
* **cache-anomaly-monitor:** implement cache anomaly monitoring feature ([59d69d1](https://github.com/dyndynjyxa/aio-coding-hub/commit/59d69d1528d888a84d71038873321f3273d4ded1))
* **cli-manager:** add collaboration features to CodexTab ([f6ab4e4](https://github.com/dyndynjyxa/aio-coding-hub/commit/f6ab4e48ebdc5cdafa132e1513c25be01964b81d))
* **cli-manager:** add experimental MCP CLI features and max output tokens management ([84ac464](https://github.com/dyndynjyxa/aio-coding-hub/commit/84ac4645e7f4eb1e6235b85d7ca63f16b04c8ee6))
* **cli-manager:** enhance WSL settings and improve CLI manager performance ([be50456](https://github.com/dyndynjyxa/aio-coding-hub/commit/be50456432ef1f00cf1567c664a168779a23fc58))
* **cli-manager:** update GeneralTab and cache anomaly monitoring logic ([c84a1eb](https://github.com/dyndynjyxa/aio-coding-hub/commit/c84a1eb6c312c938ba067551e7b3303bba761edf))
* **date-range:** refactor custom date range handling in HomeCostPanel and UsagePage ([95b1ad1](https://github.com/dyndynjyxa/aio-coding-hub/commit/95b1ad11b16a0f3e9b187b4883ef85a367d712e0))
* **failover-loop:** refactor context management for improved clarity and usability ([b96df01](https://github.com/dyndynjyxa/aio-coding-hub/commit/b96df013317c77ca610bb640a43b2d60058e6847))
* **failover-loop:** refactor error handling and logging in failover loop ([ef2662c](https://github.com/dyndynjyxa/aio-coding-hub/commit/ef2662c335ae4057c591b531b0784c86cd73951e))
* **request-end:** enhance request logging and event emission ([809a684](https://github.com/dyndynjyxa/aio-coding-hub/commit/809a6843a2c2eb952bbb00f7c56694c908d99bd1))
* **request-end:** refactor request logging and event emission ([e56909e](https://github.com/dyndynjyxa/aio-coding-hub/commit/e56909e374c26608407a1d63d32c9d55f914b355))

## [0.15.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.14.0...aio-coding-hub-v0.15.0) (2026-01-27)


### Features

* **cli-manager:** add Codex and Gemini tabs for CLI management ([6f1ee01](https://github.com/dyndynjyxa/aio-coding-hub/commit/6f1ee011fdef3aa323e35dfe537e6ea3fc03e087))
* **cli-manager:** enhance Claude and WSL settings management ([3aacb6a](https://github.com/dyndynjyxa/aio-coding-hub/commit/3aacb6ad4a05b238a80064529445de398b1978b5))
* **cli-manager:** enhance Claude settings management and UI ([cbc1160](https://github.com/dyndynjyxa/aio-coding-hub/commit/cbc11605ee2cc64b9b08c51e4b33b70b72d168fa))
* **cli-manager:** enhance CodexTab with sandbox mode management ([759c19d](https://github.com/dyndynjyxa/aio-coding-hub/commit/759c19d02553f929f5a91c6051a0134e198e298e))
* **tests:** add comprehensive unit tests for various components ([98fb022](https://github.com/dyndynjyxa/aio-coding-hub/commit/98fb022d1487e593e1fe50a1e9d02592671a4944))
* **usage:** add cost tracking to usage statistics ([765ea8a](https://github.com/dyndynjyxa/aio-coding-hub/commit/765ea8ae06efe2cc39c6eac7e95dccfbba4de541))

## [0.14.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.13.0...aio-coding-hub-v0.14.0) (2026-01-25)


### Features

* **ClaudeModelValidation:** enhance cross-provider validation and UI feedback ([bf83c7e](https://github.com/dyndynjyxa/aio-coding-hub/commit/bf83c7e03c7edf78795cd51a943c01a88e0b17d7))
* **ClaudeModelValidation:** enhance output token validation and error handling ([d245288](https://github.com/dyndynjyxa/aio-coding-hub/commit/d245288d7a4937ca7b0213ebd79d9c0d5e3c76b4))
* **ClaudeModelValidation:** implement cross-provider signature validation and enhance request handling ([2e102d4](https://github.com/dyndynjyxa/aio-coding-hub/commit/2e102d4f3fd2745e4480a5884272baeafe66b6d0))
* **CliManager:** add response fixer configuration limits and UI inputs ([0023ad6](https://github.com/dyndynjyxa/aio-coding-hub/commit/0023ad69abf91f48a5144250e20b53ea0b2e24bf))
* **ConsolePage:** revamp console log display and functionality ([1d28397](https://github.com/dyndynjyxa/aio-coding-hub/commit/1d28397e88c0b6d43a4d73b348c49c93cb18efde))
* integrate PageHeader component across multiple pages for consistent UI ([330da27](https://github.com/dyndynjyxa/aio-coding-hub/commit/330da276f9ef8e91744a9534d59590a3a6fec5ff))
* **SkillsMarketPage:** enhance UI with tab selection and external links ([2849017](https://github.com/dyndynjyxa/aio-coding-hub/commit/2849017554128279822fef9b667d8ec166a08432))

## [0.13.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.12.0...aio-coding-hub-v0.13.0) (2026-01-20)


### Features

* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))


### Bug Fixes

* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))

## [0.12.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.11.0...aio-coding-hub-v0.12.0) (2026-01-20)


### Features

* add TextEvidenceSection component for improved output display in ClaudeModelValidationResultPanel ([47be119](https://github.com/dyndynjyxa/aio-coding-hub/commit/47be119a83c365b3e7b41f22308be7550ecaede5))
* **claude-validation:** add signature and caching roundtrip probes ([15badee](https://github.com/dyndynjyxa/aio-coding-hub/commit/15badee08b0c14f71695e6e71f0b165e4844371c))
* enhance provider model configuration with support for model whitelisting and mapping ([4f44510](https://github.com/dyndynjyxa/aio-coding-hub/commit/4f445106fefa10badae230de52c9fee09bd2486f))
* **home:** implement window foreground detection for usage heatmap refresh ([4e66f35](https://github.com/dyndynjyxa/aio-coding-hub/commit/4e66f359f198ddddc52b6cd4c0ab8cdb59630a27))
* **model-prices:** add model price alias rules ([60cbcc1](https://github.com/dyndynjyxa/aio-coding-hub/commit/60cbcc1c65ff025e79313facaf27e625a3de9997))
* **providers:** collapse model mapping editors ([4672961](https://github.com/dyndynjyxa/aio-coding-hub/commit/4672961c8facbd27d715a762864c2bf4f32ac932))
* **tauri:** add WSL support and listen modes ([a357007](https://github.com/dyndynjyxa/aio-coding-hub/commit/a35700753e9633493f6e939d1700ce979d635c93))
* **ui:** align CLI manager with network and WSL settings ([ae5b5fc](https://github.com/dyndynjyxa/aio-coding-hub/commit/ae5b5fc99330b55872e1c30da6e653d7433b7d48))


### Bug Fixes

* **gateway:** reject forwarding when CLI proxy disabled ([c9edd10](https://github.com/dyndynjyxa/aio-coding-hub/commit/c9edd10cd2f41ef86c8c4c8a3ca2262c8bcb09ef))
* **usage:** align cache creation ttl to 5m only ([8d28bcd](https://github.com/dyndynjyxa/aio-coding-hub/commit/8d28bcd2f5d7f8d6bac1a7f65f974c04c5fce337))

## [0.11.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.10.0...aio-coding-hub-v0.11.0) (2026-01-18)


### Features

* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))

## [0.10.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.9.0...aio-coding-hub-v0.10.0) (2026-01-18)


### Features

* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))

## [0.9.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.8.0...aio-coding-hub-v0.9.0) (2026-01-18)


### Features

* init ([7e30c40](https://github.com/dyndynjyxa/aio-coding-hub/commit/7e30c40727d50980bcd43c2f275419a74fa3b148))

## [0.8.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.7.0...aio-coding-hub-v0.8.0) (2026-01-17)


### Features

* add lucide-react icons to CLI Manager and Prompts pages, enhance button styles for better UX ([a8c947a](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c947a6286ccb5db76e0722433454cb093e2319))
* add scatter plot functionality for cost analysis by CLI, provider, and model; update HomeCostPanel to support new data structure and improve cost tracking visuals ([5861144](https://github.com/dyndynjyxa/aio-coding-hub/commit/5861144e77076154be88160be2f30bbc72ce397f))
* enhance Claude model validation with new checks for output configuration, tool support, and multi-turn capabilities; update home overview panel and request log detail dialog for improved cost tracking ([56c4d8b](https://github.com/dyndynjyxa/aio-coding-hub/commit/56c4d8b8f05e7d142954c1230e9bcfe9b1503a71))
* enhance git hook installation process and improve error handling in install-git-hooks script; update package.json to ensure hooks are installed post-installation ([5030838](https://github.com/dyndynjyxa/aio-coding-hub/commit/5030838ccab6999f2351aae7ffa54f7e480b23c2))
* init ([7cf47ed](https://github.com/dyndynjyxa/aio-coding-hub/commit/7cf47ed0f0ab3b3f702e127ce9368d57d52ac9b5))
* 验证改为两轮分别测试不同指标 ([566f7b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/566f7b821a01e441d1044ce1ce3a26abfc0def22))


### Bug Fixes

* **tauri:** replace invalid saturating_shl retry backoff ([b789ace](https://github.com/dyndynjyxa/aio-coding-hub/commit/b789ace7c4ff4c882abd7e443b2657cbd8b82e2d))

## [0.7.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.6.0...aio-coding-hub-v0.7.0) (2026-01-17)


### Features

* add scatter plot functionality for cost analysis by CLI, provider, and model; update HomeCostPanel to support new data structure and improve cost tracking visuals ([5861144](https://github.com/dyndynjyxa/aio-coding-hub/commit/5861144e77076154be88160be2f30bbc72ce397f))
* enhance Claude model validation with new checks for output configuration, tool support, and multi-turn capabilities; update home overview panel and request log detail dialog for improved cost tracking ([56c4d8b](https://github.com/dyndynjyxa/aio-coding-hub/commit/56c4d8b8f05e7d142954c1230e9bcfe9b1503a71))
* enhance git hook installation process and improve error handling in install-git-hooks script; update package.json to ensure hooks are installed post-installation ([5030838](https://github.com/dyndynjyxa/aio-coding-hub/commit/5030838ccab6999f2351aae7ffa54f7e480b23c2))

## [0.6.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.5.0...aio-coding-hub-v0.6.0) (2026-01-17)


### Features

* add lucide-react icons to CLI Manager and Prompts pages, enhance button styles for better UX ([a8c947a](https://github.com/dyndynjyxa/aio-coding-hub/commit/a8c947a6286ccb5db76e0722433454cb093e2319))
* init ([7cf47ed](https://github.com/dyndynjyxa/aio-coding-hub/commit/7cf47ed0f0ab3b3f702e127ce9368d57d52ac9b5))
* 验证改为两轮分别测试不同指标 ([566f7b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/566f7b821a01e441d1044ce1ce3a26abfc0def22))


### Bug Fixes

* **tauri:** replace invalid saturating_shl retry backoff ([b789ace](https://github.com/dyndynjyxa/aio-coding-hub/commit/b789ace7c4ff4c882abd7e443b2657cbd8b82e2d))

## [0.5.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.4.0...aio-coding-hub-v0.5.0) (2026-01-17)


### Features

* init ([7cf47ed](https://github.com/dyndynjyxa/aio-coding-hub/commit/7cf47ed0f0ab3b3f702e127ce9368d57d52ac9b5))
* 验证改为两轮分别测试不同指标 ([566f7b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/566f7b821a01e441d1044ce1ce3a26abfc0def22))

## [0.4.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.3.0...aio-coding-hub-v0.4.0) (2026-01-17)


### Features

* init ([7cf47ed](https://github.com/dyndynjyxa/aio-coding-hub/commit/7cf47ed0f0ab3b3f702e127ce9368d57d52ac9b5))
* 验证改为两轮分别测试不同指标 ([566f7b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/566f7b821a01e441d1044ce1ce3a26abfc0def22))

## [0.3.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.2.0...aio-coding-hub-v0.3.0) (2026-01-17)


### Features

* 验证改为两轮分别测试不同指标 ([566f7b8](https://github.com/dyndynjyxa/aio-coding-hub/commit/566f7b821a01e441d1044ce1ce3a26abfc0def22))

## [0.2.0](https://github.com/dyndynjyxa/aio-coding-hub/compare/aio-coding-hub-v0.1.0...aio-coding-hub-v0.2.0) (2026-01-16)


### Features

* init ([7cf47ed](https://github.com/dyndynjyxa/aio-coding-hub/commit/7cf47ed0f0ab3b3f702e127ce9368d57d52ac9b5))
