# Codex LiveWall v0.13.1 架构

## v0.13.1 后台预热的 Video 优先级

- `backgroundWarmOrder` 对已在调度层筛选为不超过后台单文件上限的候选执行稳定排序：Video 在前、Scene 在后，同类按体积递增。它只改变预算分配顺序，不改变 512 MiB LRU 缓存、128 MiB 后台单文件上限或 GPU/CPU 熔断线。
- 新启动的控制器先缓存全部九个符合上限的 Video，再缓存能在剩余预算内放下的小 Scene；最终快照为 18/34、536,342,659 字节、压力 normal、零治理错误。四个更大 Video 依然排除在后台候选之外，因此该改动不把 AC-V 全列表预热伪装为已完成。

## v0.13.0 Web 交互与音频分析隔离

- `webInteractive` 是 schema 4 的新布尔配置，默认 `false`。`runtimeConfig` 将它只传给客户端运行时；只有 `externalNodes` 中确有 Web iframe 时才添加 `clw-web-interactive`。该显式状态把舞台临时提升到 Codex 之上并仅给 Web iframe 恢复指针事件；关闭配置或移除 Web 节点时 `applyMode()` 恢复默认 Native Glass 层级。
- Web 预执行代码在作者脚本之前包装 `AudioNode.connect`：任何到真实 `AudioContext.destination` 的连接都改接每上下文唯一的零增益 GainNode，再由该汇节点连接真实 destination。包装 `createMediaElementSource` 只为被作者音频图捕获的媒体设置内部标记；主控仅解除这些元素的静音，普通 `<video>/<audio>` 保持静音。
- 该路由不执行 `eval`，不修改壁纸文件，不改变 `sandbox="allow-scripts"` 与 OOPIF 边界。诊断 API `mediaRouting()` 只返回标签、是否进入分析图、muted/paused，不泄露项目路径或媒体内容。

## v0.12.0 M7 效果准入与资源边界

- GLSL 翻译器内置本项目独立编写的 `common_composite` 契约：已验证 Blur Under 在全透明度、白色和零偏移下以预乘覆盖率合成，其他模式保留在准入集合之外；`ApplyBlending` 增补 Overlay（模式 11）。翻译器仍不执行 `eval`，作者源码与着色器不被改写。
- 静态分类器只匹配精确资源图：`blur` 必须使用两个 scale=4 的 RGBA FBO、previous/quarter-buffer 绑定和 KERNEL=2 可分离高斯；`shake MASK=1` 必须实际绑定槽位 3 的透明度贴图；`godrays` 13×13 与 `lightshafts` 非直绘渐变只在编译后的组合匹配时放行。
- 粒子容量静态准入预算为 4224，运行时按包内各系统 `maxcount` 求和。4200 容量候选经 180 秒官方 WebGL2 采样后放行；6048/13568 仍被静态拒绝。GPU 软/硬 384/512 MiB、CPU 连续慢帧熔断和 60 FPS 目标均未改变。

## v0.12.0 粒子 Alpha fade 语义

- `src/particle-math.mjs` 将 `alphafade.fadeintime` 解释为淡入完成位置、`fadeouttime` 解释为淡出开始位置，两者均为寿命比例而非秒。缺省为 0.5/0.5；淡出持续到归一化年龄 1 并归零。先前记录的 0.1/0.9 缺省值与多份公开格式实现及标准预设行为不符，已在 r2 后修正。
- 运行时把该原创纯函数注入粒子绘制；`status().particleFade` 暴露层数、粒子数、透明度能量与模拟时间用于连续采样。该修复只纠正时间和透明度语义，不改变原贴图、颜色、运动、数量或 60 FPS/资源预算。
- `sizechange` 与 `colorchange` 是钳制的生命周期斜坡：`starttime`/`endtime` 缺省 0/1；size 的 `startvalue`/`endvalue` 缺省 1/0，colour 缺省白色到黑色。预设可以重复出现 `sizechange`，运行时保留每个算子并按顺序相乘，不再只保留最后一个或用 `1 + startvalue` 放大。

## v0.12.0 动画 Scene 纹理

- 遗留 `parseTexture` 只返回第一个 mip。对 `flags & 4`、RGBA8888、`TEXB0003` 的动画纹理，新增独立的图集/帧表解析：逐图集读取宽度、压缩和载荷，遍历全部 mip，再解析末尾 `TEXS0003` 的 frameCount、gifWidth/gifHeight 与每帧 32 字节（image、duration、x、y、width、height）。目前本机 16 个原生 Scene 中只有 3223388556 使用这种纹理；其它动画版本或压缩格式会明确报未支持，不能静默当作静态图。
- 动画纹理不再把 7200×8000 整张图集上传 GPU。运行时保留原始帧表，把一个原始尺寸 1200×1600 的 RGBA 帧裁进可复用缓冲并上传到小纹理；每帧显示时长来自 TEXS（候选为 100 帧 × 0.05 s，循环 5 s）。帧边界更新使用 `texSubImage2D`，只在 GPU 账本中登记目标帧大小。
- 每个图集先在初始化阶段同步解码首图集，后续图集在绘制帧内以自适应时间片预取，并允许在最后一个短图集播放时提前准备循环回绕的下一个图集。CPU 侧只保留当前/预取/短图集所需的少量大缓冲并循环复用；如果预取尚未完成，切帧会同步解码兜底而不会显示错误帧或整张图集。
- 预取状态与诊断计数保留在纹理对象内部；`destroy`/缓存淘汰释放纹理引用后，大块 CPU 缓冲可被回收。该路径不改变 Scene、Video、Web 的准入数量，也不引入其他壁纸软件运行时。

## v0.12.0 切换缓存保护与隐藏态 Web 延迟

- `protectedCacheIds(runtime, extra)` 不再自动并入 `state.plannedNextId`。稳态轮询和状态快照显式保护下一条；实际切换/回退只保护旧舞台拥有者与传入的 incoming。这样手动点播或回退时的旧规划不会与旧活动 Video、新壁纸形成三份不可淘汰缓存。
- `deliverWeb` 通过 `document.hidden === true` 在创建外部节点前、以及等待隔离 iframe target 失败时检查宿主可见性。隐藏时抛出带 `deferred` 标记的控制流错误，调用方保留请求并在后续 tick 重试，不调用 `markFailed`/`circuit.open`，也不累计熔断次数。真实可见但 target 始终不出现的错误仍走原有媒体失败路径。
- 限制：当前 Codex 进程在一次后续重启后不再向 `Target.getTargets` 暴露 sandbox/blob iframe target；可见 Web 重挂仍需恢复宿主隔离 target 后才能实机复验，本提交不把单元测试当作可见 Web 通过证据。

## v0.11.0 缓存保护修正

- CacheGovernor 的 protected 集合只包含舞台拥有者（活跃 Video 或外部 Scene/Web）、下一条与控制器显式临时保护项。
- 当外部 Scene/Web 活跃时，客户端运行时的 `dormantId` 是可重缓冲的交接缓存，不再纳入保护；否则大 Scene 与大 Video 合计可长期超过硬预算。
- 渲染器 `discard` 只拒绝仍可见或正在上传的 Video；已交接且不可见的 dormant 元素会暂停、移除、撤销 Blob URL 并清空缓存与 active 指针，返回该视频时由控制器重新交付。
- 外部 Scene/Web 激活前，只要 Video 客户端存在 active/dormant 视频就调用 `suspendVideo`，不再依赖“当前无 active Video”这一错误条件；交接完成后缓存保护集合才能正确释放该视频。

## v0.8.0 统一资源治理与受限扩展

- schema 4 默认总缓存 512 MiB；CacheGovernor 保护活跃/下一条，后台预热只填空闲预算且单文件不超过 128 MiB。
- Scene 绘制目标上限 60 FPS；每帧记录 CPU 绘制耗时，连续 12 帧超过 16.67 ms 或 GPU 估算超过硬上限 512 MiB 时熔断。GPU 软上限 384 MiB，达到后停止可选的 ambient 目标分配。
- 控制器对 CPU/GPU 硬越界 Scene 执行暂停、销毁、移除、丢弃包与回退原生 Video；冷却时间按 1/5/30 分钟升级。
- 文本层通过包内 FontFace、Canvas2D 和自有 WebGL2 绘制；SceneScript 只识别时钟/日历语义，不执行作者 JS。后处理图像可合成 1–4 个静态白名单 base-pass；纯音频对象在全静音策略下忽略。
- v0.8.0 本机池为 33 native / 32 experimental / 0 unsupported（Scene native 17）；v0.9 开发中依据 soak 结果加入 4096 粒子容量准入预算，调整后为 32 / 33 / 0（Scene native 16）。M5 rope/trail、M7 扩展与远程同步未在 v0.8.0 放行。

## v0.9.0 扩展

- `ropetrail` 仅为严格白名单的单渲染器粒子定义生成带状网格：上限 32 粒子、轨迹时长 0.05–5 秒，初始化器/算子/发射器仅允许已实现组合。候选 Scene 还受其它 blocker 阻挡时不会进入 native。
- `/api/subscription/manifest` 只返回可播放 Web 项，不含本地路径；支持 cursor/limit 分页、ETag 与每来源 120 次/分钟限速。`src/subscription-sync.mjs` 的客户端提供取消、重试退避、304 与字节预算；`sealSyncPayload/openSyncPayload` 提供可选 AES-256-GCM 信封；`downloadResumable` 以 Range 从最后收到的字节续传并校验偏移、总配额。远程认证中继不在本模块内，尚未部署。
- `scripts/soak.mjs` 对回环状态 API 进行持续 JSONL 采样，记录帧时/显存/缓存峰值、轮换覆盖、回退和熔断。

## v0.10.0 独立认证中继

- `scripts/relay.mjs` 是独立进程，默认仅绑定 `127.0.0.1:47879`，与控制器 47878 分离；不代理控制器 API 或本地文件，只读取库扫描结果并发布原生 Web 元数据。
- 除 `/health` 外均要求 `Authorization: Bearer <pairing token>`；比较 SHA-256 摘要以避免时序泄露，按 keyId 限速且不回显密钥。令牌来自环境变量或首次启动生成的用户数据文件。
- `/v1/manifest` 支持 cursor/limit、ETag；`/v1/snapshot` 返回 AES-256-GCM 加密信封，密钥经 HKDF-SHA256 从配对令牌派生；`/v1/whoami` 只返回 keyId、剩余额度与 scope。
- 管理页面 `src/ui/app.js` 的同步入口只把令牌发送给回环 HTTP 或 HTTPS 地址；不持久化令牌，限制分页数、重试次数和 2 MiB 响应预算，取消使用 AbortController。公网部署需由部署方配置 TLS 反向代理。

## 运行拓扑

- 官方 Codex 渲染器只负责显示与执行 LiveWall 注入的运行时代码；WindowsApps、app.asar、签名、API Key、Base URL 均未改写。
- controller（src/main.mjs）单实例运行，监听 127.0.0.1:47878，经回环 CDP 与官方 Codex 通信。调试端口属于本机可信边界，不对外网暴露。
- 三类壁纸共享一个调度器、一个 Native Glass 舞台与一套状态 API。

## Video 后端

MP4/WebM/MOV 原始字节按 256 KiB 经 CDP 送到渲染器 Blob 缓存；两个原生 video 元素承担切歌与循环交叉淡化。v0.2 的 13/13 预热、300 秒轮换、高透明 Native Glass 与停止恢复保持兼容。

## Scene 后端

controller 直接发送 scene.pkg 到 window.__CODEX_LIVEWALL_SCENE__，浏览器模块解析容器、纹理和场景图，创建覆盖整个舞台的 WebGL2 canvas。视频、Scene、Web 之间的切换使用 opacity 过渡；Scene 失去焦点或隐藏时保留待执行的 rAF，在恢复后继续粒子时钟。

所有壁纸默认采用 `fit: cover` 铺满整个 Codex 窗口。Video 对原始 `<video>` 使用 `object-fit: cover`，Scene 用 `max(canvasW/worldW, canvasH/worldH)` 投影，Web iframe 保持全舞台尺寸；配置 schema 3 将旧版 1–2 的 contain/ambient 默认一次性迁移到 cover。显式 `contain` 仍可选：它是唯一触发方向错配 Scene 环境延展的模式，配置变化由 controller 重新挂载当前 Scene。

### shape 图元与场景层级（v0.7.0）

- `shape:"quad"` 以正交投影的 world width/height 为原始四边形尺寸，再乘对象本地变换并沿 parent 链合成世界矩阵。`angles` 按弧度读取，图像、shape、精灵粒子与 resize 共用同一套矩阵和投影。
- 仅 `lightshafts` 的 DIRECTDRAW 已验证组合能捆绑到 shape：线性模式和右上角 RAYCORNER=1/RAYMODE=2；其它 shape/组合不进入 native。准备阶段编译作者 shader，绘制阶段直接向全屏舞台输出 premultiplied 光束并保留 authored intensity。
- stock `util/noise` 语义由自有确定性 256×256 RGBA 白噪声图提供；`gradient_iridescent`、`gradient_ice` 等由自有 RGBA ramp 提供。翻译器将 HLSL `atan2` 映射为 GLSL `atan`，并为 formatcombo 选择 RGBA 分支，避免把彩色渐变错误压成灰度。
- 对象/效果 `visible` 同时解析布尔值和 `{user,value}`；运行时接收 properties 覆盖，静态分类器按默认 value 阻断。状态新增 shapeLayers、parentedLayers 供真机核对。

### 智能环境延展

- 运行时在真实设备像素 resize 之后才计算图层顶点；窗口尺寸变化会同步重算，避免以默认 300×150 初始化造成投影比例偏差。
- 方向明显不匹配时，引擎从第一张可用图像层取原始纹理，以 cover 几何绘到约 1/4 画布的 RGBA8 目标，再做横/纵两遍 13-tap 二项式高斯模糊并轻微压暗，缓存到命名外的独立 ambient targets。结果每帧直接铺满背景；画布 resize 或重挂载时重建，销毁时统一释放。
- 完整前景仍以 contain 投影绘制；基础图像 shader 在环境模式启用约 5.5% UV 的左右边缘羽化，使前景自然过渡到同图延展。正常比例 Scene 的 `ambientTargets` 为空且 `uFeather=0`，不产生额外模糊或边缘淡出。

### 原创效果编译器

`src/scene-shader.mjs` 是独立、无 npm 依赖的翻译工厂，由 controller 连同 Scene 运行时注入。它解析组合元数据，执行有限的 C 预处理（`#include` 白名单、`#if/#elif/#ifdef`、宏、未声明组合按 0），把原生 shader 方言转换为 GLSL ES 3.00 两阶段，提供 `varying/attribute/gl_FragColor`、`atan2→atan`、纹理格式常量、投影/旋转/混合/模糊辅助、行向量 `mul`、浮点提升与整数数组/循环保留。表达式由递归下降解析器求值，不在 Codex CSP 下调用 `eval` 或动态 `Function`。

`src/scene-package.mjs` 在 Node 侧只读检查包与对象能力，并用同一编译器预处理实际 shader；native 还要求效果族、组合、pass 图和资源绑定匹配已实机验证的实现。未知配置继续 experimental，不参与选择、手动播放或预热。

### 本地效果链、FBO 与后处理

- 普通图像层的原始材质先绘入全尺寸 RGBA8 离屏目标，随后按作者顺序执行本地效果，使用两张引擎定向纹理乒乓，最终以透明混合回到主画布。斜杠方向、mask/default 纹理、`g_Time`、分辨率、常量与矩阵随 pass 提供；缺失的 stock 噪声/云密度由自有周期分形生成，不复制引擎资产。
- FBO pass 可为半分辨率 `rgba_backbuffer`、3840→四分之一的 `rgba8888`、256×256 `r8` 等命名目标；`bind[].index` 将命名的 render target 或 `previous` 接到指定 sampler。目标跨 pass 乒乓并可跨帧保留，销毁时统一释放 framebuffer、纹理与 program。
- `models/util/fullscreenlayer.json` 是内置占位，不含嵌入模型。运行时把当时已经绘好的画面翻转 blit 到引擎定向快照，执行效果后覆盖回舞台，使 `shine`、`localcontrast` 等后处理能读取未旋转方向的真实前序合成结果。
- v0.4.0 实机验证 16 个效果族；`godrays`、`shine`、`glitter`、`localcontrast` 使用 FBO。v0.6.0 加入 `cursorripple`：页面级 pointer 监听不阻断 Codex 输入；v0.6.1 将指针当前位置/上一帧位置、held/pressed 边沿及 apply/simulate 的 `g_Frametime` 固定为 60 Hz 时间步，避免高刷新渲染造成反馈失敏。apply force → simulate → combine 三 pass 在 `_rt_EightBuffer1/2` 两张 fit 512 RGBA8 目标间持久反馈；非采样帧跳过 apply/simulate、复用持久力场并每帧执行 combine，因而画面仍保持高刷新率。v0.6.2 在正常横屏 Scene 上复验：单次 pointermove 到非零 FBO 的读回延迟16 ms；连续轨迹约59.3 Hz tick、456–472渲染FPS，力场持续增长并覆盖整个167,424像素反馈目标。暂停、隐藏、恢复与销毁会重置采样钟，销毁同时释放监听和 FBO。文本、SceneScript、动画模型、绳带粒子和音频反应仍不在 native 池。

### 热更新与可观测性

运行时记录 build 标识、效果层/pass 数、prepare 错误和每帧 issues；controller 在本机页面中检测 build，不一致时重新注入。真实 WebGL 编译、输出尺寸、rAF 回调吞吐及读回像素用于逐场景验收；分类器仍只放行已测试的窄配置。

## Web 后端

controller 的 prepareWebPackage 只做本地宿主改写：原始 HTML、CSS、脚本保持在项目目录；样式内联，字体转 data URL，媒体与图片指向虚拟 HTTPS 资源地址。iframe 采用 sandbox="allow-scripts"，无 allow-same-origin，因此不拥有 Codex 页面 DOM、Cookie 或 Node 权限。

CDP Fetch 在隔离目标里截获 livewall.local 请求，由 controller 按项目根安全解析本地文件，支持 Content-Range 206；VRM/封面/视频不经过转码。脚本由回环 controller 注入，默认媒体静音；对作者可见的 Play 按钮发送一次 CDP 鼠标事件，使需要用户手势的初始幕开始播放。iframe 关闭时清空会话与已交付记录，下次播放重新创建。

## 统一状态与预加载

- library.counts：native / experimental / unsupported；v0.7.0 开发机为 27 / 38 / 0（Scene native 11，新增 3674480971 与 3489495115）。
- runtime.backend：video-native、livewall-scene-gl、isolated-chromium-oopif。
- runtime.quality：native-video、native-realtime、native-web；实验性项目不会启动。
- warmAllVideos 保持全 Video 列表预算预热；原生 Scene 包也按预算预先解码到浏览器内存；Web 仅预先创建轮换下一条，避免同时运行多个复杂网页。控制台以“已就绪”统计实际预加载结果。

## 网页控制台

src/ui/app.js 提供 Video/Scene/Web 类型筛选、原生可播/实验性/已就绪筛选、后端/质量/分辨率/帧率读数、显式阻塞项与不可用按钮。静态资源由同一回环 server 提供，新增 polish.css 仅扩展可读性与类型徽章。

## Codex 启动器与会话守卫

- `scripts/start.ps1` 负责控制器与守卫解耦启动：控制器继续只监听回环端口；守卫是独立隐藏 PowerShell 进程，持有 `%LOCALAPPDATA%\CodexLiveWall\guard.lock`，`guard.launch` 文件用于已运行守卫的唤醒请求。
- `scripts/codex-guard.ps1` 只调用当前用户官方 Microsoft Store `OpenAI.Codex` 包内的 `ChatGPT.exe`，使用 `--remote-debugging-address=127.0.0.1 --remote-debugging-port=<config>` 和专用持久化 `cdp-profile`。普通系统聊天或 Codex++ 都不是它的启动目标。
- 每 1.2 秒检查回环端口与有主窗口的 `ChatGPT` 主进程。端口未就绪且出现普通官方 Codex 实例时，先启动受管实例并等待 `/json/version`，再仅对先前捕获的普通 PID 调用 `CloseMainWindow`，超时后终止残留 PID，最后激活受管窗口。端口已就绪时，额外普通实例被关闭并把既有受管窗口带到前台。
- 守卫不因用户手动关闭受管 Codex 就无限重开；只有显式启动请求或新普通官方实例出现时才拉起。`Stop.cmd` 先终止守卫、删除锁与请求，再调用控制器停止 API，避免停止后自动恢复。
- `scripts/install-shortcuts.ps1 -TakeOverCodexIcon -RestartService` 是用户态安装入口：备份原 `ChatGPT.lnk`，从官方 exe 提取图标到 LiveWall 数据目录，再写当前用户桌面/开始菜单/启动项快捷方式。不写 HKLM，不改 WindowsApps、app.asar、签名、API Key 或 Base URL。
- Release 根目录的 `Install.cmd` 只是该显式安装入口的一键包装；下载/解压不会自动运行它，下载者主动执行后才会改写自己的用户快捷方式。
