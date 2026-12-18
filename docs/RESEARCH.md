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
- 原生池只有 4 个经静态分类和逐项实机核对的无效果基础项目；其余 45 个含未实现能力，显式标为 experimental，默认不进入轮换。

## 质量结论

在不借用其他壁纸引擎运行时的前提下，Web 三类本地项目达到原始 HTML/视频/Canvas 的实时原生路径；Scene 基础栈可用原生 GPU 实时绘制并保持源纹理尺寸，但今晚没有把 HLSL/FBO 后处理、SceneScript、骨骼/绳带粒子和文字排版的全部语义安全复刻出来。把它们用近似画面或低清视频冒充完成会违反质量要求，因此公开矩阵保留缺口，并把默认播放、预加载和发布范围限制在真正达标的项目。
