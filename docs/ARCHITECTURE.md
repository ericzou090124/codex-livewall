# Codex LiveWall v0.3.0 架构

## 运行拓扑

- 官方 Codex 渲染器只负责显示与执行 LiveWall 注入的运行时代码；WindowsApps、app.asar、签名、API Key、Base URL 均未改写。
- controller（src/main.mjs）单实例运行，监听 127.0.0.1:47878，经回环 CDP 与官方 Codex 通信。调试端口属于本机可信边界，不对外网暴露。
- 三类壁纸共享一个调度器、一个 Native Glass 舞台与一套状态 API。

## Video 后端

MP4/WebM/MOV 原始字节按 256 KiB 经 CDP 送到渲染器 Blob 缓存；两个原生 video 元素承担切歌与循环交叉淡化。v0.2 的 13/13 预热、300 秒轮换、高透明 Native Glass 与停止恢复保持兼容。

## Scene 后端

controller 直接发送 scene.pkg 到 window.__CODEX_LIVEWALL_SCENE__，浏览器模块解析容器、纹理和场景图，创建覆盖整个舞台的 WebGL2 canvas。视频、Scene、Web 之间的切换使用 opacity 过渡；Scene 失去焦点或隐藏时保留待执行的 rAF，在恢复后继续粒子时钟。

src/scene-package.mjs 在 Node 侧只读检查包与对象能力，结果进入库 API、管理面板与 docs/COMPATIBILITY.md。native 才会 playable；experimental 不参与选择、手动播放或预热。

## Web 后端

controller 的 prepareWebPackage 只做本地宿主改写：原始 HTML、CSS、脚本保持在项目目录；样式内联，字体转 data URL，媒体与图片指向虚拟 HTTPS 资源地址。iframe 采用 sandbox="allow-scripts"，无 allow-same-origin，因此不拥有 Codex 页面 DOM、Cookie 或 Node 权限。

CDP Fetch 在隔离目标里截获 livewall.local 请求，由 controller 按项目根安全解析本地文件，支持 Content-Range 206；VRM/封面/视频不经过转码。脚本由回环 controller 注入，默认媒体静音；对作者可见的 Play 按钮发送一次 CDP 鼠标事件，使需要用户手势的初始幕开始播放。iframe 关闭时清空会话与已交付记录，下次播放重新创建。

## 统一状态与预加载

- library.counts：native / experimental / unsupported。
- runtime.backend：video-native、livewall-scene-gl、isolated-chromium-oopif。
- runtime.quality：native-video、native-realtime、native-web；实验性项目不会启动。
- warmAllVideos 保持全 Video 列表预算预热；原生 Scene 包也按预算预先解码到浏览器内存；Web 仅预先创建轮换下一条，避免同时运行多个复杂网页。控制台以“已就绪”统计实际预加载结果。

## 网页控制台

src/ui/app.js 提供 Video/Scene/Web 类型筛选、原生可播/实验性/已就绪筛选、后端/质量/分辨率/帧率读数、显式阻塞项与不可用按钮。静态资源由同一回环 server 提供，新增 polish.css 仅扩展可读性与类型徽章。
