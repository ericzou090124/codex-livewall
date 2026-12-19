# Codex LiveWall

原生高帧率动态壁纸引擎，为 Windows 版 Codex Desktop 提供 **Video、Scene、Web** 三类 Wallpaper Engine 壁纸。它直接播放原始视频、用自有 WebGL2 运行时绘制基础 Scene、在隔离 Chromium 中实时运行原始 Web 项目；不修改官方 Codex 安装包，不依赖其他换肤软件。

当前版本 **0.13.1**。它调整后台预热顺序，让体积不超过 128 MiB 的全部 Video 在 Scene 之前预热；完整大 Video 后台预热仍保留为未完成验收项。

## v0.13.1 后台预热优先级

- `backgroundWarmOrder` 先按体积排列并预热所有符合 128 MiB 上限的 Video，再把剩余 512 MiB 预算用于小 Scene。此前小 Scene 先占满预算，13 个 Video 中有 7 个未缓存；调整后 9 个符合上限的 Video 全部缓存，其余 4 个超过 128 MiB 的 Video 仍只能点播时缓冲。
- 新控制器在线稳定快照为 **Video 9/13、Scene 9/18、Web 0/3，共 18/34**，缓存 536,342,659 字节，低于 512 MiB 预算；压力 `normal`，零回退、零熔断、零硬越界，当前 Scene 约 59–60 FPS。保留项数比旧顺序的 22 少，因为预算优先给 Video，而不是更多小 Scene。
- 四个大 Video（236、429.5、319.2、320.7 MiB）总计超过 1.3 GiB，无法在 512 MiB 缓存与 128 MiB 单文件后台上限内全部常驻。因此本版改善了 Video 覆盖，但 **AC-V 的“全列表预热”仍未完成**，不会用降低指标或改写原契约来标成通过。67/67 自动化测试通过。

## v0.13.0 Web 交互与静音音频响应

- 管理面板新增默认关闭的“Web 壁纸交互模式”。开启后，只有当前活动的原生 Web 隔离 iframe 会临时覆盖 Codex 并接收作者界面的指针输入；从独立的管理页关闭开关后立即恢复 Native Glass 层级。Video、Scene 或未激活 Web 时不会覆盖 Codex。
- 官方 OOPIF 真机验证：开启时 iframe 为 `pointer-events:auto`、父页面命中测试返回隔离 iframe，父窗口级真实按压/释放使作者 `btn-play` 收到点击（`clicks=1`）；关闭后恢复 `pointer-events:none` 与 `z-index:-1`，同样点击不再到达作者界面。
- Web Audio 输出去向改经零增益静音箱，分析器仍位于信号链中；只有被作者 `createMediaElementSource` 捕获的媒体才解除静音供分析，普通媒体继续静音。当前随机片段 `paper_plane.webm` 自身读回为零能量；同一作者上下文中的 440 Hz 实时测试信号使 128 点分析器得到能量 `1347`、峰值 `255`，同时静音箱增益保持 `0`，证明分析链路可用且无可听输出路径。
- ES module 专用导入桥、可听音频输出与外网跨域接口仍是明确边界；交互模式为显式选择，不会默认拦截 Codex 输入。66/66 自动化测试通过。

## v0.12.0 自然光与粒子淡出修复

- 原生 `blur` 仅放行精确的四分之一分辨率双 FBO 图：4× 下采样、两次 3×3 可分离高斯、默认全透明度的白色 Under 合成及零偏移；独立实现 `common_composite.h` 所需的偏移/合成语义。`godrays` 增补 13×13 核与 Overlay，非直绘 `lightshafts` 增补渐变渲染，遮罩 `shake` 只在该实例实际绑定第 3 号透明度贴图时放行。
- 新准入 `3826867383` 在官方 Codex WebGL2 中为 59.5–59.8 FPS、3 个效果层共 13 pass、2 条光束，GPU 59.41 MiB、CPU 0.54 ms、零慢帧/错误；官方像素读回 1.2 秒内变化 89.2%，隔离全帧截图核对正常。
- 粒子容量准入预算从 4096 调至 4224；`3780509609` 的 4200 容量在官方 Codex WebGL2 中连续 180 秒运行 10,510 帧，平均约 58.4 FPS，GPU 稳定 345.4 MiB（低于 384 MiB 软线），CPU 平均 8.79 ms，21 个非连续慢帧、最大 43.5 ms，零错误和越界；官方读回 47.7% 像素变化并保留隔离截图。6048/13568 容量样本仍禁用，60 FPS、CPU 和 GPU 熔断线未放宽。
- 修复 `alphafade`：`fadeintime` 是淡入完成时占寿命的比例，`fadeouttime` 是开始淡出时占寿命的比例，并持续下降至寿命结束；缺省值修正为引擎使用的 50% 淡入、50% 开始淡出。此前错误地把它们当作秒数并把缺省淡出当作零或过晚，导致光束与短寿命火花在死亡前长期满亮后突然消失。
- `3625682624 / Frieren - Vertical Monitor` 的两组光束寿命 8–20 秒，指定 `fadeintime: 0.1`：现在分别用 0.8–2 秒渐亮，并在最后 10% 寿命（0.8–2 秒）渐暗，而不是 0.1 秒内突然出现、结束时瞬灭。
- 修复粒子 `sizechange` / `colorchange` 共性算子：按 `starttime`/`endtime` 生命周期比例插值，使用引擎缺省起止值，并按顺序相乘多个 `sizechange`。此前 `magic_sparkle`、`torch`、`ember` 等标准预设会长期超出作者尺寸；3752434971 的中央加色火花因此形成脉动亮斑。修复前后各 8 秒隔离采样中，平均亮度峰谷由约 10.6 降至约 1.9（0–255），中央爆亮团消失，只保留小幅渐隐的火花。
- 修复动画纹理：支持 `TEXV0005` + `TEXB0003` 多图集 + `TEXS0003` 帧表，按作者帧矩形和每帧时长取帧。`3223388556 / [VERTICAL SCREEN] Night city 2` 的 7200×8000 图集包含 6×5 格、4 个图集共 100 帧；此前整张图集被画进一个背景矩形而出现重复平铺。现在逐帧流式上传原始 1200×1600 画面并分片预取下一图集，隔离探针中该 Scene GPU 估算由 231.4 MB 降到 8.6 MB。
- 官方 Codex 真机 v0.12.0 自然光修复阶段记录过 55 个连续样本：56.8–60 FPS、CPU 最大 0.31 ms、估算 GPU 8.41 MiB；本轮隔离 Chromium 对爆闪候选做修复前后对照并保留截图。
- 本轮重启本地控制器后，官方 Codex 中 3752434971 为 54.3–55.1 FPS、CPU 0.85–0.98 ms、最大帧 5.6 ms、无慢帧或错误；3223388556 在约 58–59.7 FPS 下显示单幅 100 帧动画，GPU 估算 8.23 MiB，10 次图集切换中仅首次初始化同步解码、其余 9 次均为预取命中，无错误或越界。存在少量孤立慢帧（前约 14 秒 2 次、最大 21.6 ms；约 33 秒累计 12 次、最大 32.7 ms），未形成连续超预算，也不把 60 FPS 目标写成零抖动。
- 修复 R2 暴露的缓存瞬时超目标：`plannedNextId` 仅在正常规划/状态快照中显式保护，手动或回退切换不再让过期计划粘住第三份大缓存。相同复现场景由峰值 526.40 MiB 降到 510.43 MiB，并在淘汰与交接全过程保持 ≤512 MiB。
- Web 的预取/挂载在 Codex 页面隐藏时延迟而不开媒体熔断，恢复可见后再试；回归验证隐藏时不会创建隔离 frame target、也不会累计 `circuitOpenings`。用户重启官方 Codex 后，三个原生 Web 样本均恢复隔离 OOPIF 挂载：3842894862 达 104.6–240 FPS、3683176053 达 148–152 FPS、3828896000 达 240–285 FPS，均无错误，并保留官方截图。
- 65/65 自动化测试通过。`alphafade` 寿命比例、粒子尺寸/颜色斜坡、动画纹理帧表、缓存切换保护、隐藏态 Web 延迟、精确模糊/叠加辅助函数、遮罩抖动绑定与粒子容量边界均有回归覆盖。本机池为 **34 native / 31 experimental / 0 unsupported**，其中原生 Scene 18 个。

## v0.11.0 休眠 Video 缓存回收修复

- 真实长时采样发现：活跃 292.4 MiB Scene 与已交接但仍被保护的 429.5 MiB Video 同时驻留，缓存卡在 721.9 MiB `hard` 压力。
- 现在只有仍拥有舞台的活跃项与下一条受保护；交接给 Scene/Web 的休眠 Video 会按 LRU 回收，返回视频时重新缓冲。硬件缓存预算保持 512 MiB。
- 新增集成回归：300 MiB 活跃 Scene 迫使 250 MiB 休眠 Video 被回收并恢复到预算内。51 项自动化测试通过。失败的 v0.9.0 soak 样本保留，修复版本重新开始独立长时采样。

## v0.10.0 认证中继与管理端同步

- 运行 `node scripts/relay.mjs` 可在 `127.0.0.1:47879` 启动独立中继；首次启动在 `%LOCALAPPDATA%\CodexLiveWall\relay-token.txt` 生成随机配对令牌。中继不提供控制、调试或任意文件接口，仅提供健康检查、认证清单与加密快照。
- 管理面板输入中继地址和配对令牌即可同步原生 Web 能力清单；页面只接受回环 HTTP 或 HTTPS，令牌仅保存在当前页面内存，自动清空输入框，不写配置或浏览器存储。支持分页、ETag、短期重试、限流提示、取消与 2 MiB 字节预算。
- 清单只含后端与能力元数据，不下载远程壁纸资源；认证快照使用配对令牌经 HKDF 派生的 AES-256-GCM 加密。无需修改官方 Codex，也没有把任何令牌写入仓库或发布包。
- 50 项自动化测试通过。公网 TLS 反向代理与真实域名部署仍需部署方凭据；v0.9.0 的 8 小时 soak 正在后台独立运行，不把在跑状态写成已完成。

## v0.9.0 受限绳带、订阅基础与持续采样

- M5 `ropetrail` 只为严格白名单的单渲染器粒子定义生成带状三角网格：最多 32 粒子、轨迹 0.05–5 秒，只允许给定 lifetime/size/velocity/color 初始化器、movement/alphafade 算子和 box/sphere 发射器。复杂 rope/spring/spritetrail 继续 `experimental`；本机两个候选仍有其它 blocker，所以原生数量没有虚增。
- `/api/subscription/manifest` 只列出原生 Web 项，支持分页、ETag、每来源每分钟 120 次限速，不含本地路径；客户端实现取消、重试退避、304、字节预算；AES-256-GCM 信封与 Range 续传、配额及偏移校验有自动化测试。认证远程中继和公网加密交付仍未部署。
- 30 分钟实机 soak 采集 180 点、0 失败、覆盖 7 个壁纸，发现高粒子 Scene `3546736089` 的 CPU 帧时超限并已验证自动回退 Video。新增 4096 粒子容量准入预算，把它退回 `experimental`；本机池为 **32 native / 33 experimental / 0 unsupported**，其中原生 Scene 16 个。
- 47 项自动化测试通过。整夜 soak、远程认证中继和更广泛的 M7 效果族仍保留为后续目标。

## v0.8.0 稳定性治理与受限文本兼容

- 配置升级到 schema 4：旧版隐式 2 GiB 缓存迁移为 512 MiB；活跃与下一条受保护，其余按 LRU 回收。后台预热单文件上限 128 MiB，避免 300–430 MiB 大视频长时间占住调度 tick；大文件仍可在点播时按原始质量播放。
- Scene 默认以 60 FPS 呈现，并记录 CPU 帧时、GPU 纹理/反馈目标估算、软上限 384 MiB、硬上限 512 MiB。连续超过帧时预算或硬越界会熔断、销毁并释放实例，再回退到原生 Video；控制面板展示压力、回退、熔断与 GPU 账本。
- 修复隐藏窗口时 Video 淡化可能永久停在 `transitioning` 的问题；暂停/切走/销毁会释放纹理、FBO、字体和播放器映射。旧产物与隐藏状态不再让调度停转。
- M2 有限文本：读取包内字体，经 Canvas2D 栅格化后以自有 WebGL2 绘制；只放行已核对的时钟/日历 SceneScript 模板，不执行作者 JavaScript，其它脚本保持 `experimental`。支持已验证的单个 `blur_precise` 文本模糊；实测时钟跨分钟更新并改变像素。
- M3：全静音策略下纯音频对象不产生视觉输出；图像后处理放行 1–4 个已编译且组合/资源图白名单通过的 base-pass。官方 Codex 真机新增文本与多 pass Scene 验证；本机池为 **32 native / 33 experimental / 0 unsupported**，其中原生 Scene 16 个。
- 37 项自动化测试通过。其余未验证的 M5 rope/trail、M7 轻量 stock 扩展及远程订阅同步没有足够设备证据，仍保留为后续工作，不把实验性项目静默放行。

## v0.7.0 全界面铺满与原生 shape 光束

- 默认 `fit` 改为 `cover`；配置 schema 3 将旧版持久化的 `contain` 默认一次性迁移为 `cover`，使当前正在播放的 5102×2160 超宽 Video 也直接填满 1707×1066 Codex 窗口。`contain` 作为显式可选项保留；竖屏/异形 Scene 的完整人物加同图模糊延展仍可在管理面板手动启用。
- 新增独立 `shape:"quad"` 直绘路径：按正交投影尺寸构造真实四边形，由实测 `lightshafts` `DIRECTDRAW` 组合直接生成光束，不读取截图、不借用 Wallpaper Engine 运行时。已验证线性与右上角扇形两种组合，其它形状/组合继续禁用。
- Scene 对象变换改为完整父子世界矩阵，`origin`、`scale`、`angles.z` 与嵌套 `parent` 统一作用于图像、形状和精灵粒子；角度按 Wallpaper Engine 数据实际使用的弧度解释。`visible` 支持布尔值与 `{user,value}` 默认值，隐藏对象不再参与渲染或误报 blocker。
- GLSL 翻译器补齐 HLSL `atan2`、纹理格式组合与 RGBA 渐变分支；独立生成 256×256 RGBA 白噪声，以及原创建的 iridescent / ice / fire 渐变图，不复制官方或第三方贴图。
- 3674480971 与 3489495115 已进入 native：官方 Codex WebGL2 实测均为 240 FPS、`issues=[]`；前者 16:9 三个分辨率读回动态差分，后者五种横竖分辨率全部动态。3473549081 的 34-pass FBO 回归同为 240 FPS、无错误。27 项自动化测试通过；本机池更新为 27 native / 38 experimental / 0 unsupported。

## v0.6.2 智能填满与 Scene 指针复验

- 默认 `contain` 现在是智能适应：只有源场景与画布方向明显不匹配、按原比例铺满会截掉主体的竖屏/异形比例，才把完整前景按原比例居中，并用同一 Scene 纹理做低分辨率可分离高斯模糊、轻微压暗后铺满两侧。前景左右边缘做约 5.5% UV 羽化，让完整人物自然融入同图延展背景，不裁头、不拉伸，也不留下灰栏。
- 正常的横屏 Scene 放在横屏上仍走原生全屏投影，不启用模糊背景、不额外羽化；显式“铺满裁剪”仍可直接选择。
- 修复 Scene 初始化时在 canvas 还是默认 300×150 就计算顶点、随后才 resize 的问题。现在先按真实设备像素尺寸 resize，再计算图像投影；窗口尺寸变化时同步重算图层顶点。3032020481 的完整竖屏前景在 1977×1262 画布上 NDC 半宽为 0.359，保持原始 2160×3840 比例。
- 指针自检使用正常横屏 Scene 3656628849：`effectiveFit=cover`、`ambientBackdrop=false`。单次 pointermove 后首个非零持久力场在 **16 ms** 内读回；连续轨迹约 1.33 秒内指针 tick 增加79次（约59.3 Hz），渲染回调保持456–472 FPS，力场强度从2.93M持续升到29.66M，`_rt_EightBuffer2` 最终167,424个像素全部非零；停止后仍见扩散水波，截图确认脸部、头发和手部周围整张 Scene 都有实时折射。
- 25项系统/发布包自动化测试通过；本版 Release 含自包含 ZIP、SHA256、兼容矩阵、变更日志与面板截图。

## v0.6.1 适应屏幕与指针灵敏度修复

- Scene 默认改为 `fit: contain`“适应屏幕”：按原比例完整居中缩放，不裁掉头部、衣摆或粒子；1977×1262 画布上的 `nezuko for vertical`（源2160×3840）现保留从头顶到衣摆的完整人物，旧 `cover` 对照只剩胸腹并裁掉头部。未被竖屏覆盖的区域使用作者场景的 clear color。
- 配置升级为 schema 2；旧 v1 中由程序自动写入、且当时没有 UI 可改的隐式 `cover` 会一次性迁移为 `contain`，保留自定义轮换、列表、淡化与压暗。管理面板新增“壁纸适应：适应屏幕 / 铺满裁剪”，切换时当前 Scene 自动重新挂载；也可显式选择 `cover` 复现铺满裁剪。
- `cursorripple` 按 Wallpaper Engine 的 60 Hz 指针/反馈节奏运行：鼠标仍以页面事件实时接收，但 `g_PointerPositionLast`、`pressed` 与持久力场只每隔 16.67 ms 采样一次，apply/simulate 使用固定 60 Hz 步长，期间画面继续按 235–240 FPS 呈现并复用已更新的力场做折射。这避免高刷新率把每帧位移和 shader 衰减切成过小步长。
- 同一条约 1.27 秒连续轨迹下，v0.6.0 力场在第 0.49 秒达峰值 8,548,121 后于移动中迅速衰减，1.27 秒时只剩 697；v0.6.1 持续增强至 18,714,516，停止 0.35 秒后为 19,174,310，停止 1.25 秒后仍为 12,693,486。实测指针步进 60.2 Hz（16.6 ms），画面仍为 239 FPS。
- 25 项系统/发布包自动化测试通过，新增配置迁移测试；公开包、短 SHA 与回归详情见本版 Release。

## v0.6.0 原生指针水波

- Scene 运行时按帧记录 `g_Frametime`、归一化 `g_PointerPosition` / `g_PointerPositionLast` 与 `g_PointerState`（held / pressed）；在官方 Codex 页面监听真实 `pointermove` / `pointerdown` / `pointerup`，不挡住 Codex 自身的点击，也不把壁纸改成静态图。
- `cursorripple` 的 apply force → simulate → combine 三 pass 在两张 fit 512 的 RGBA8 命名目标间持续反馈，`bind[].index` 同时接入力场与 `previous` 原画面；混合 shader 使用力场梯度对原始图层做实时折射。暂停、恢复、隐藏和销毁会清理时钟、指针边沿与反馈资源。
- 3656628849（守岸人）在真实 Codex WebGL2 中编译 8 个效果 pass（cursorripple 3 + godrays 5），约 215–240 次/秒 rAF 回调、`issues=[]`。静置时两张反馈目标为零；指针路径后模拟目标从零升到 111,011 个非零字节、52,992 个非零像素，180 ms 后仍有 144,116 个非零字节、74,986 个非零像素，画布可见脸部与眼睛周围的实时折射；静止点击也产生非零力场并自然衰减。
- 分类器只放行已实测配置：`PERSPECTIVE=1`、`REFLECTION=1`、`SHADING=0`、`MASK=0`、双 fit 512 RGBA8 反馈图与精确绑定图；其它 cursorripple 变体继续明确列为 experimental，不靠“能编译”放行。
- 新增 `Install.cmd` 一键入口，方便 Release 下载者主动运行 `install-shortcuts.ps1 -TakeOverCodexIcon -RestartService`。普通 ZIP 下载或解压不会自行改快捷方式；脚本只在你明确双击/运行时修改当前用户快捷方式并备份原桌面 `ChatGPT.lnk`，不写系统级注册表。

## v0.5.0 启动体验（保留）

- `scripts/install-shortcuts.ps1 -TakeOverCodexIcon -RestartService` 会备份原桌面 `ChatGPT.lnk`，再让同名同图标快捷方式调用 LiveWall 启动器；同时在当前用户开始菜单创建 Codex 启动项，并更新 LiveWall 自己的桌面控制台与启动项快捷方式。修改的是用户快捷方式和 LiveWall 专用配置，不改官方 WindowsApps、app.asar 或签名。
- 点击 Codex 图标时，`scripts/start.ps1` 启动控制器并通知 `scripts/codex-guard.ps1`；守卫直接运行官方 Microsoft Store 包的 `ChatGPT.exe`，参数只在本机回环调试并指向持久化的 LiveWall 配置目录，因此登录状态和会话历史继续保留。
- 守卫识别所有带窗口的官方 Codex 主进程。已有受管窗口时，出现普通重复实例会关闭该重复进程、将带背景窗口切回前台；没有受管窗口时，会先拉起受管实例并等端口就绪，再关闭普通实例。首次从普通入口启动可能需要短暂重开一次，这是官方进程未带调试参数时恢复注入的唯一可靠方式。
- `Stop.cmd` 同时停止控制器和守卫并移除注入层；受管 Codex 窗口本身可继续使用，重新点击 LiveWall Codex 图标会再次启动服务与背景。守卫、启动器和安装器不引用 Codex++、不启动它，也不把它作为依赖。

## 当前能力概览

| 类型 | 原生后端 | 本机覆盖 | 动态来源 | 质量边界 |
|---|---|---:|---|---|
| Video | Chromium 原生 video + Blob + 双播放器 | 13 / 13 | 原始 MP4/WebM 实时解码 | 原始分辨率、源帧率，不转码 |
| Web | sandbox blob iframe + 隔离 Chromium + 本地资产拦截 | 3 / 3 | 原始 HTML/CSS/JS/Canvas/WebGL/video 实时执行 | 保留原项目资源与播放分辨率，不截图、不转码 |
| Scene | LiveWall 原创 WebGL2 引擎 + 效果编译器 + FBO pass 图 + shape 直绘 | 18 / 49 原生可播；31 项实验性 | 原始 scene.pkg 纹理、父子场景图、CPU 精灵粒子、本地效果链、FBO 卷积、后处理、shape 光束、指针水波反馈与受限 rope trail | 18 个已实机验证效果族；受限时钟/日历文字、动画纹理与 ropetrail 子集；音频驱动、高级 SceneScript/排版、动画模型、其它效果变体等不冒充完成 |

默认轮换、自定义列表、手动切换、混合列表与“下一条”只选择 34 个原生可播项目。31 个实验性 Scene 仍显示在管理面板并列出具体缺口，但不能被误设为轮播项。

## 下载与安装

1. 从 GitHub Releases 下载最新 **CodexLiveWall-0.13.1-win-x64.zip** 与同名 .sha256 文件。旧版本资产保留；Release 是普通用户的下载入口。
2. 校验 ZIP 的 SHA-256。
3. 解压后双击 **Start.cmd**。ZIP 内置官方 Node.js 22.23.1，无需 npm 或管理员权限。
4. 如希望普通桌面/开始菜单 Codex 图标也启动带背景的受管会话，可显式双击 **Install.cmd**。它会备份当前用户原快捷方式、提取官方 Codex 图标并重写桌面 `ChatGPT.lnk`、桌面与 Startup 的 `Codex LiveWall.lnk`、用户开始菜单 `Codex.lnk`；这一步不会在下载或解压时自动发生。
5. 管理面板位于 http://127.0.0.1:47878/ 。双击 **Stop.cmd** 暂停并移除所有注入层、恢复官方界面。

环境：Windows 10/11 x64、官方 Microsoft Store 版 Codex Desktop。Video/Web/Scene 的内容来自本机 Wallpaper Engine 工坊；发布包不包含任何第三方壁纸、字体、音乐或美术资源。

## 管理网页端

- 当前壁纸、类型、后端、质量路径、实测回调帧率、画质尺寸、轮换状态和当前预加载数。
- 全部 65 个本地项目的类型计数；可按 **视频 / 场景 / 网页** 与 **原生可播 / 实验性 / 已就绪** 筛选或搜索。
- 场景卡片展示 PKGV 版本、图像层与粒子系统数；实验项目显示具体 blocker，例如 “25 effect reference(s) · 3 text layer(s)”，按钮禁用，避免静默降级。
- 统一控制暂停/继续、下一条、重新扫描、300 秒间隔、随机/顺序、自定义列表、切换淡化、Native Glass 压暗与默认关闭的 Web 交互模式。
- 系统面板展示当前后端、类型分布与已就绪/预算字节数。

## Video：保持 v0.2.0 基线

- 工坊 MP4、WebM、M4V、MOV 以不可变 Blob 交给 Codex Chromium 的 video 元素，不重新编码。
- 全部 Video 列表按体积递增后台预热，默认采用 512 MiB 统一缓存预算；当前项与下一条优先，后台单文件上限 128 MiB，大文件点播仍按原始质量播放。
- 循环结束前第二个播放器从开头起播，两张真实运动的画面交叉淡化；手动切换先解码首帧再淡入，默认 1200 ms，静默无提示。
- 自动扫描 Steam 多库；默认 300 秒、随机/顺序、避开当前项、自定义列表；页面最小化时暂停并可恢复。
- v0.2.0 已记录的原始 4K 视频约 60.5 FPS、0 丢帧等实机证据继续有效；发布前本轮还回归了 Video 在 3840×2160 原文件上约 54–60 FPS 的实测读数。

## Scene：原创 WebGL2 运行时与效果栈

实现位于 src/scene-runtime.js、src/scene-shader.mjs；Node 侧只读能力检查位于 src/scene-package.mjs。

- PKGV0005–0025 容器入口读取；TEXB 容器、LZ4 块解压、RGBA/RG/R8 原始像素、JPEG/PNG FreeImage 载荷、DXT1/3/5 GPU 上传以及内嵌 MP4 视频纹理路径。
- 解析 scene.json 的相机、正交投影、对象 origin/scale/angles/color/alpha、模型→材质→pass 关系；genericimage2/3/4 以原生 WebGL2 纹理四边形绘制。
- genericparticle 精灵模拟：sphere/box 发射、寿命/大小/颜色/速度/旋转、重力与角运动、淡入淡出、alpha/size/position 振荡、size/color 变化、湍流等。粒子在 CPU 更新，由 GPU 批量绘制，不把整帧回传 controller。
- 工坊包未包含的官方默认粒子贴图不会被复制。LiveWall 用 Canvas2D 原创生成花瓣、柔光、雾气、雨滴、光柱等语义相近形状，并保留粒子颜色、运动与原始分辨率。这属于独立近似资源，不声称与官方 stock 贴图逐像素一致。
- 在开发机 Codex 中通过真实原生路径逐项播放并采集：v0.3.0 的 3818623811（Ye Shunguang）、1959836574（In The Early Morning Forest）、3032020481（nezuko for vertical）、3625682624（Frieren - Vertical Monitor）继续通过；非聚焦自动化采样约 238–240 次/秒并不等同显示器刷新率，报告只把它作为回调吞吐，不冒充显示器 FPS。
- v0.4.0 新增 `src/scene-shader.mjs`：无 `eval` 的递归下降组合表达式求值、`#if/#elif/#ifdef`、include 白名单、GLSL ES 3.00 两阶段转换、行向量 `mul`、显式浮点提升及整数数组/循环保留。Node 分类器与服务端注入浏览器使用同一翻译工厂。
- 单通道效果链由全尺寸 RGBA8 双目标乒乓驱动，支持参数化时间/分辨率/纹理 uniform、mask、缺省程序噪声与云密度；已验证 waterripple、foliagesway、clouds、opacity、waterwaves、pulse、tint、shake、iris、swing、twirl。
- 多通道 FBO 支持 `rgba_backbuffer`、`rgba8888`、R8 目标和 `bind[].index` 的 `previous`/命名目标重绑；`godrays`、`shine`、`glitter`、`localcontrast` 与 `lightshafts` 已进入实机验证的 Scene。`fullscreenlayer` 用翻转 blit 快照前序画面，方向与源纹理一致。
- v0.6.0 增加跨帧持久反馈目标与指针/帧时长/效果投影 uniform。3656628849 的两张 512×327 RGBA8 目标持续保存水波状态；鼠标移动和点击都经真实页面事件进入 shader，视觉与 FBO 读回证据见任务记录。v0.6.1 将指针差分、点击与持久反馈固定到 Wallpaper Engine 同等的 60 Hz 步进，防止高渲染帧率造成反馈失敏。
- v0.7.0 将对象变换提升为父子世界矩阵，统一用于图像、shape 与精灵粒子；3473549081 的 3 个 parent 子层与 34-pass FBO 链回归通过。3674480971、3489495115 的真实 Codex 读回分别记录 4,366 / 661,545 个独立光束贡献像素，其中 2,833 / 600,426 个随时间变化，详见兼容矩阵和任务证据。
- v0.12.0 增补 `blur` 精确四分之一分辨率双 FBO 图、`godrays` 13×13 Overlay 与受限 `shake` 透明度遮罩，并把粒子准入容量调到 4224。3826867383 在官方 Codex WebGL2 中实测 59.5–59.8 FPS、GPU 59.41 MiB、零错误；3780509609 连续 180 秒累计 10,510 帧、平均约 58.4 FPS、GPU 稳定 345.4 MiB、零错误和越界。像素差、资源峰值、慢帧与截图证据保存在任务证据中，不声称逐像素等同闭源引擎。

**仍未实现，因此不进入 native 池：** 音频驱动画面；受限时钟/日历之外的 SceneScript；缺失字体、高级文字排版与多文字效果；骨骼/动画模型（animationlayers）；网格/灯光等非图像非粒子对象；受限子集之外的 rope/ropetrail/spritetrail；`cursorripple` 的碰撞遮罩/着色变体；以及未列入实机验证的其它效果族/组合。31 个本机 Scene 因这些缺口被静态分类为 experimental；没有用静帧或预渲染视频替代。

## Web：隔离的原始网页运行时

实现位于 src/web-package.mjs 与 src/app.mjs。

- 在 Codex 渲染器内创建 sandbox="allow-scripts" 的 blob iframe，无 allow-same-origin、无 Node 权限，不能读取 Codex 页面 DOM。iframe 是独立 Chromium 进程目标。
- 原始 HTML、CSS、JS 在隔离目标内执行；样式内联、字体转 data URL，图片/音频/视频指向虚拟 https://livewall.local/asset/...。该域名的请求由本机 controller 的 CDP Fetch 拦截并从项目目录读取，支持 Range 206；不访问公网伪造资源，拒绝路径越界。
- 默认静音所有媒体。开场画面为暂停视频时，controller 对作者自己的可见 Play 控件发送一次 CDP 可信鼠标事件，使需要用户手势的 Web 壁纸真正开始播放。
- 实测三项：3828896000（原生 Canvas2D 落叶，1974×1254 画布持续变化）；3842894862（intro 与 loop 两个 2560×1690 视频就绪，intro 播放结束后自动切换为 loop，未见 console/runtime 错误）；3683176053（原 1920×1080 WebM MV 在本地 Range 响应后 readyState=4、静音自动播放，时钟与作者界面实时运行，资源请求 200/206，无 console/runtime 错误）。
- 停止或切走时 iframe 导航到 about:blank 并移除，CDP 会话解绑、交付记录删除；下次进入重新建立，原工坊文件从未修改。

**Web 边界：** 当前本地样本使用经典脚本与内联脚本；ES module 入口会明确报需专用导入桥，不会静默显示白页。默认壁纸层 `pointer-events:none`，保持 Codex 可直接操作；在管理面板显式开启 Web 交互模式后，隔离 iframe 可接收作者按钮的真实指针输入，关闭后立即恢复。媒体默认静音，Web Audio 分析器可通过零增益静音箱接收信号；可听音频输出、外网 API、依赖用户登录态或外部跨域策略的 Web 项目未列入原生验证集。

## 统一轮换、预加载与恢复

- 三类原生项目可放进同一随机/顺序池；Web、Scene、Video 之间切换使用完整舞台 opacity 过渡。旧 Video 在交接后暂停；旧 Scene 停止 rAF 并释放 WebGL 资源；旧 Web 清空并移除会话。
- warmAllVideos 继续完整预热 Video；原生 Scene 包体积较小，也按预算提前交付到浏览器内存并保留，重进时直接重建 GPU 播放器；Web 只预创建轮换下一条，避免多个重网页同时运行。控制台“已就绪”按实际交付计数。
- 暂停/继续：Video 停止/恢复原播放器；Scene 取消并重建 rAF，恢复粒子时钟；Web 暂停 CSS/WAAPI 动画与媒体，继续时恢复。最小化时 Scene 保留待执行 rAF，重新可见后继续。
- Stop/服务退出销毁三类运行时，移除舞台与 Native Glass 标记。未改官方 WindowsApps、app.asar、签名、API Key 或 Base URL；控制和调试端点仅回环。

## 开发与测试

    npm test
    npm start

使用系统 Node 22+ 做单元测试；交付包内置 Node 22.23.1。构建脚本为 scripts/build-release.ps1，默认读取 dist/.node-cache 中的官方 Node ZIP 并校验其 SHA-256。安装或升级后运行 `scripts\install-shortcuts.ps1 -TakeOverCodexIcon -RestartService` 更新当前用户的图标和守卫；原桌面 ChatGPT 快捷方式保存在 `%LOCALAPPDATA%\CodexLiveWall\backups`。

测试覆盖配置与缓存迁移、Web 交互开关、Video 扫描与大小限制、后台 Video 优先预热顺序、PKGV 索引与能力分类、效果翻译器的组合/if/数组/整数/atan2/纹理格式与 composite/overlay 语法、shape DIRECTDRAW 与可见性默认值、精确 pass 图白名单、cursorripple 反馈绑定、遮罩 shake、粒子容量边界、Web 宿主改写、静音 Web Audio 路由与安全路径解析、Video/Scene/Web 混合调度、Native Glass 独立性，以及启动守卫的 idle/显式启动/普通入口接管/重复实例策略与无 Codex++ 引用。v0.13.1 共 67 项自动化测试通过；`node scripts/report-compatibility.mjs` 可从只读盘点重现兼容矩阵；另有真机像素/截图证据保存在任务证据中，不把开发机路径或第三方素材塞进发布包。

## 研究与独立实现

公开实现研究见 [docs/RESEARCH.md](docs/RESEARCH.md)，模块职责见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。学习对象包括 linux-wallpaperengine、WebWallGL、DSH wallpaper engine 与 we-for-vscode 的公开文档/实现思路；LiveWall 未复制它们的源码、CSS、着色器、资源或构建产物，也不把任何其他壁纸工具列为依赖。项目无 npm dependencies、无 devDependencies、无 CDN 脚本或外部字体。

## 许可

MIT。项目不包含 Wallpaper Engine 壁纸、官方 Codex 二进制或第三方音乐/美术资源；本机工坊与内置 stock 贴图语义均由用户已有的 Wallpaper Engine 提供，LiveWall 的运行时形状为自己绘制。各壁纸和素材仍受原作者许可约束。
