# 研究简报：从 Video 扩展到 Scene / Web

日期：2026-12-19（开发机本地时间）。结论只记录公开资料与只读格式盘点的观察，不包含第三方源码、CSS、着色器或素材。

## 公开实现与可借鉴思路

| 来源 | 观察到的实现路径 | 对 LiveWall 的影响 |
|---|---|---|
| [Almamu/linux-wallpaperengine](https://github.com/Almamu/linux-wallpaperengine)（GPL-3.0，C++） | 读取工坊目录；包解析、纹理解码、材质/效果 pass、Web CEF 是独立层次。仓库还公开了 TEX 格式说明与 Scene JSON 结构说明。 | 采用“只读原始工坊 → 自有运行时 → 本机回环控制”的边界。GPL 代码未复制、未链接、未作为依赖。 |
| [oneincase/webwallgl](https://github.com/oneincase/webwallgl)（仓库 LICENSE 为 MIT） | 浏览器 WebGL2 场景引擎，核心涵盖 PKGV、TEX、HLSL→GLSL、材质效果、粒子、文字、脚本和网页 iframe。README 也指出 SceneScript 与复杂效果存在兼容边界。 | 证明浏览器 GPU 是可独立实现的方向；也说明完整 Scene 效果栈远超一个夜晚可安全照搬的范围。LiveWall 只独立实现能验证的子集，并公开矩阵；没有引入 npm 包、vendor 引擎或其代码。 |
| [elysia395/dsh-wallpaper-engine](https://github.com/elysia395/dsh-wallpaper-engine)（MIT） | 宿主负责发现和资源服务，渲染放在 WebView/iframe；Web 需要可执行原始脚本的隔离环境，复杂 Scene 失败时存在降级链。 | 学到“宿主/渲染隔离”和 Web 原始脚本文档需要被实际执行；LiveWall 拒绝静态截图和低清视频兜底，改为只启用可完整验证的项目。 |
| [Y1X1n/we-for-vscode](https://github.com/Y1X1n/we-for-vscode) 工程笔记 | 讨论了 CSP、blob 文档继承策略、预加载视频与场景首帧看门狗。 | 启发我们实测检查 Codex 页面 CSP：官方页面 frame-src 允许 blob:、worker-src 允许 blob:，但 connect-src 不含回环 HTTP。 |
| 本机 Wallpaper Engine 工坊（只读） | 69 个目录中 13 Video、49 Scene、3 Web、4 非壁纸预设；所有 49 Scene 都有 scene.pkg。 | 兼容性必须按本地真实项目统计；不把预览 GIF/JPG 或仅含依赖配置的目录当作可播放壁纸。 |

GitHub 仓库检索由 GitHub API 在 2026-12-19 执行，查询词、星标与许可证元数据保存在任务证据 github-repo-search.json。上述星标等会漂移，不应作为长期事实引用。

## 本地格式盘点

- Scene 容器为 PKGV0005–PKGV0025，入口表后是原始或压缩资源；实测含 scene.json、模型/材质/粒子/效果 JSON、纯文本 .vert/.frag、.tex 与字体。
- .tex 实测 700 张：RGBA8 252、R8 244、DXT5 126、RG88 64、DXT1 10、DXT3 4；FreeImage 载荷 JPEG 23、PNG 144。多数纹理用 LZ4 块压缩，部分为内嵌 MP4 视频纹理。
- Scene 对象字段以图像、粒子和文字为主；259 个粒子定义中 210 个为 sprite，其余为 rope/ropetrail/spritetrail。大量项目使用效果链、音频条、动画模型或 SceneScript，不能等同为“读一张背景图”。
- Web 三项均为本地 HTML/CSS/JS：15 MB Canvas2D 落叶、80 MB 双 video 眨眼衔接、878 MB 音乐播放器与 WebM MV。第三项需要执行本地脚本、读取缩略图/封面并通过 Range 请求取视频。

## 采用的独立架构

### Web

Codex 的官方 CSP 不允许直接嵌入回环 HTTP iframe，但允许 blob: iframe。LiveWall 在官方 Codex 渲染器中创建 sandbox="allow-scripts" 的 blob iframe；它是独立进程目标，没有同源权限、没有 Node 权限。控制器通过本机 CDP 附身到该目标：

1. 将本地 HTML、CSS 内联为 blob 文档；图片/媒体引用改成虚拟 https://livewall.local/asset/...。
2. 在隔离目标上启用 CDP Fetch 拦截，只由本地控制器从项目目录读取真实文件并 fulfill；虚拟域名不发包到公网，路径解析拒绝越界。
3. 原始本地脚本按原顺序在沙箱执行；离线存储以内存替代 opaque origin 上不可用的 localStorage。默认静音；开场暂停时对作者自己的播放按钮发送一次可信输入，使视频驱动型 Web 壁纸真正运动。
4. 以 CSS opacity 交接；停止时清空 iframe、撤销 blob、解绑会话与删除缓存记录。

### Scene

完全原创的浏览器 WebGL2 基础引擎 src/scene-runtime.js：

- 解析 PKGV、TEXB、LZ4、JPEG/PNG via createImageBitmap、RGBA/RG/R8、DXT1/3/5 GPU 压缩纹理与内嵌 MP4 视频纹理。
- 解析场景图、坐标/缩放/旋转、材质 pass 与 generic image/particle；使用 bottom-left 正交坐标与 cover/contain 投影。
- CPU 粒子模拟：sphere/box 发射、寿命/大小/颜色/速度/旋转、重力/角运动、淡入淡出、振荡、尺寸/颜色变化、湍流等操作；默认精灵的未内嵌官方贴图由本项目用 Canvas2D 原创绘制语义相近的临时形状，不复制官方美术资源。
- v0.3.0 的 4 个无效果基础项目保持原生；v0.4.0 又实机核对 4 个效果项目，其余 41 个含未实现能力，显式标为 experimental，默认不进入轮换。

### v0.4.0：从基础图层扩展到真实效果栈

官方已公开的 [Shader Headers](https://docs.wallpaperengine.io/en/scene/shader/headers.html) 与 [Shader Variables & Constants](https://docs.wallpaperengine.io/en/scene/shader/variables.html) 给出了组合宏、纹理 opacitymask 的 `MASK` 语义、`g_Time`/分辨率/矩阵常量、混合函数“blend=0 不修改、blend=1 完全应用”的契约，以及头文件的公开职责。这些文档只用于确认接口语义；实现仍为 LiveWall 自有翻译器与 WebGL2 pass 执行器，没有复制其他引擎的头文件、效果源码、着色器或资源。

- 先盘点本地 49 个 Scene：效果引用按族统计，分清单通道与带 `fbos`/`target`/`bind` 的 pass 图；从只缺低风险单通道效果的项目开始，逐项在真实 Codex 渲染器编译并读回时间样本。
- 翻译器只接受有限方言：C 风格组合预处理、GLSL ES 3.00 阶段转换、HLSL 式行向量乘、整数到浮点提升、数组/循环语法保留及少量公开辅助函数。未知配置不会因“能编译”自动成为 native。
- 单通道层用 RGBA8 双目标乒乓；FBO 层按定义分配半分辨率、四分之一分辨率或固定 R8 目标，支持命名目标、`previous` 重绑与跨帧保留；全屏后处理层通过翻转 blit 获取前序画面，保持逻辑 v=0 在屏幕顶端。
- 逐项验收不只查日志：在真实 Codex WebGL2 中核对 program 编译、uniform 绑定、FBO 完整性、输出分辨率、非零像素、不同时间点的像素差、约 234–240 次/秒回调吞吐，并人工检查截图。v0.4.0 本轮从 20 增至 24 项原生（Scene 4→8），不是把 41 个仍有文本/脚本/音频/交互缺口的项目批量放行。
- `cursorripple` 需要真实指针状态、效应空间投影与反馈手感；缺少这层验证时明确保持 experimental。它对“能否跑起来”与“是否忠实交互”是两种不同结论。

### v0.5.0：普通图标的启动边界

Microsoft Store 注册的普通 Codex 图标不会传入自定义调试参数，外部进程也无法事后为已启动 Electron/Chromium 主进程开启 CDP。可靠路径是控制官方可执行文件的启动参数，而不是修改受保护安装目录。v0.5.0 因而提供同外观的用户快捷方式启动器，并以独立会话守卫处理从普通入口产生的无端口实例：先建立受管官方实例，再关闭空白重复实例并聚焦受管窗口。该方案不调用 Codex++，也不依赖其他换肤工具；代价是首次从普通入口启动时可能需要短暂重开一次。

### v0.6.0：真实指针驱动的持久反馈水波

- 公开的 [Cursor Ripple Effect](https://docs.wallpaperengine.io/en/scene/effects/effect/cursorripple.html) 说明了四类交互含义：鼠标移动产生水波、点击也产生水波、反射在图层/透视边界回弹、可用遮罩限制活动区域，并支持可选的波纹着色。公开的 [Shader Variables & Constants](https://docs.wallpaperengine.io/en/scene/shader/variables.html) 定义了归一化的 `g_PointerPosition` / `g_PointerPositionLast`、帧时长及把光标投影到效果空间的矩阵语义。
- 另查阅公开的 [WallpaperMachine Scene 渲染说明](https://github.com/MMFoundation/WallpaperMachine/blob/11aa754a766ef76812ce11f0d0b5c8e2ee479fff/docs/features/scene-rendering.md) 与 shader uniform 更新实现，仅用于核对 `g_PointerState` 的观测语义：前两项是按住状态、第三项是按下边沿、末项为零。没有复制其代码、着色器或资源。
- LiveWall 的实现是自有的：ScenePlayer 在页面捕获阶段被动监听 pointer 事件，rAF 以实际帧间隔更新 uniform；双 RGBA8 命名目标跨帧保存力场，三 pass 按已实测绑定执行，暂停/恢复重置指针边沿，销毁移除监听并释放 FBO。
- 验收同时检查真实官方 Codex WebGL2 编译/运行、静置零状态、指针路径后的非零力场与衰减、点击脉冲、FBO 边界、rAF 回调吞吐和画布截图。3656628849 因该效果从 experimental 升为 native；另外两个包含不同 cursorripple 配置但还叠加反射、文字、音频或其它效果的项目继续保留 blocker，未批量放行。

### v0.6.1：显示适应与指针采样节奏

- 只读核对本机 Wallpaper Engine 安装目录的语言资源与用户配置：其显示对齐选项区分 Cover（填充裁剪）与 Fill/适应（完整显示），本机 Scene 更新率配置为 60 FPS。公开 [Resolution](https://docs.wallpaperengine.io/en/scene/performance/resolution.html) 文档也说明宽高比不匹配会造成裁切，因此 LiveWall 必须提供明确选择而不能把 cover 当成唯一模式。
- v0.6.0 的 v1 配置在 UI 尚无适应选项时由程序统一写入 `cover`。v0.6.1 将默认改为 `contain`，仅迁移旧 schema 1 的隐式默认；用户之后显式选择的 `cover` 保持。竖屏2160×3840样本在1977×1262窗口上由 `min` 投影完整显示，图像和粒子使用同一比例，未覆盖区域保留作者 clear color。
- 指针失敏来自采样频率与 shader 设计频率不一致。作者 apply force 用相邻两次指针位置差作为力、用 `min(1/30, g_Frametime)/0.02` 缩放，simulate 还存在逐帧最小衰减；在240 FPS下每帧位移仅约60 FPS设计的四分之一，逐帧衰减次数却增加四倍。
- 修复把实时 DOM pointer 坐标保留为最新值，但只在固定60 Hz tick 把当前坐标提交为上一帧、消费 pressed 边沿并执行 apply/simulate；tick 间继续渲染并复用持久力场。对比轨迹、FBO读数、指针tick数和渲染FPS均保存在 v0.6.1 任务证据。

### v0.6.2：异形比例的环境延展与指针实时性复验

- 用户反馈纯 contain 在竖屏壁纸两侧产生大面积空栏。采用的折中是只在方向明显不匹配、正常铺满会截掉主体时启用“完整前景 + 同图模糊延展”：前景不拉伸不裁切，两侧由同一纹理经可分离高斯模糊和轻微压暗后填满，并给前景左右边缘少量羽化。
- 正常同方向电脑 Scene 不应用延展层或羽化，仍以原生铺满投影专注渲染作者场景。另发现初始化顺序先用默认 canvas 尺寸算顶点再 resize 会让 contain 比例偏窄；已改为先按真实设备像素 resize，并在后续窗口尺寸变化时重算顶点。
- 指针自检使用正常横屏 Scene3656628849：单次移动后16 ms读回非零力场；1.33 s连续轨迹期间采样约59.3 Hz、渲染456–472 FPS，力场从残留2.93M增至29.66M且167,424个反馈像素全部非零。画布截图确认脸部、头发与手部周围整张 Scene 均出现实时折射，因此保留当前60 Hz采样/高刷新合成方案。

### v0.7.0：默认全界面铺满、shape 光束与场景层级

- 最新用户反馈指出超宽 Video 仍按 contain 在 Codex 窗口上下留下黑框。直接检查运行中的 5102×2160 视频、1707×1066 窗口、舞台覆盖矩形与状态后，把 schema 3 的全局默认改为 cover，并迁移旧 v1/v2 的 contain/ambient 默认；显式 contain 仍保留。实测同一条视频由内容区上下黑边改为铺满窗口。
- 阅读 Wallpaper Engine 官方 [Light Shafts Effect](https://docs.wallpaperengine.io/en/scene/effects/effect/lightshafts.html) 与 [Shader Variables](https://docs.wallpaperengine.io/en/scene/shader/variables.html)，核对 Linear / Radial / Corner、DIRECTDRAW、颜色/渐变、噪声、速度与羽化语义；只读检查本机官方预览 scene 以确认 shape quad 在正交投影下没有显式 size，默认几何取投影尺寸。公开研究与本机预览只用于格式/数学求证，没有复制其 shader、贴图或运行时到 LiveWall。
- 两个目标包的差异都收敛到 `shape:"quad"`：3674480971 为 DIRECTDRAW 右上角射线并带渐变，3489495115 为线性射线并含 14 个 parent 子层。独立实现以投影尺寸生成真实四边形，沿 parent 链用弧度旋转/缩放/平移合成世界矩阵，图像、形状与粒子共用投影；颜色渐变和白噪声均由 Canvas/PRNG 原创生成。
- 首次真机编译暴露 HLSL `atan2` 在 GLSL ES 中需映射到 `atan`；随后读回确认默认 `.rrr` 会把渐变压成灰度，因此补上 RGBA formatcombo。白噪声角色依据公开反推的系统纹理格式说明修正为均匀独立 RGBA，使光束产生可见而稀疏的实时变化。最终两个目标及34-pass FBO 回归均在官方 Codex WebGL2 通过，详见兼容矩阵与任务证据。

## 质量结论

在不借用其他壁纸引擎运行时的前提下，Web 三类本地项目达到原始 HTML/视频/Canvas 的实时原生路径；Scene 基础栈与已验证效果族可在原生 GPU 上实时绘制并保持源纹理尺寸。v0.4.0 的读回像素与截图证明水波、植被、云层、光晕、FBO 卷积及后处理确实在工作；v0.6.0 的反馈 FBO、指针事件、点击脉冲与画布截图证明交互 cursorripple 在实时运行，v0.6.1 修正采样节奏，v0.7.0 再补齐 shape 光束、父子世界变换与全类型默认铺满。SceneScript、骨骼/绳带粒子、文字排版、音频反应、cursorripple 的未验证遮罩/着色变体及其余效果族仍未完成逐项质量对等。把它们用近似画面或低清视频冒充完成会违反质量要求，因此公开矩阵保留 38 项缺口，并把默认播放、预热和发布范围限制在真正达标的项目。
