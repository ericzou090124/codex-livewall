# Codex LiveWall

原生高帧率视频壁纸引擎，为 Windows 版 Codex Desktop 提供动态背景。它直接播放 Wallpaper Engine 工坊中的原始视频，不转成 GIF，不重编码成低帧率 WebP，也不修改官方 Codex 安装包。

> 当前版本 `0.2.0` 聚焦 Video，并首次提供完全自包含的 **LiveWall Native Glass** 界面底座。Scene / Web 的原生渲染路线会复用同一套调度与过渡层，但尚未在本版本启用。

## 它解决什么

现有的 Codex 动态背景工具多数停留在三种方案之一：把视频转成静态帧、把低帧率 GIF/WebP 当作动态壁纸，或者用截图叠层牺牲清晰度。Codex LiveWall 把视频解码交给 Codex 自带的 Chromium：

- **保留源画质与源帧率**：工坊 MP4/WebM 原文件以不可变 Blob 交给原生 `<video>`，支持硬件解码。
- **循环无瞬移**：每个视频结束前，第二播放器从开头起播；两个画面都保持运动并交叉淡化，旧画面淡出后才释放。
- **切歌保持运动**：新旧壁纸同时播放，新壁纸先完成缓冲和首帧解码，再开始约 1.2 秒的平滑过渡。
- **自动发现**：读取 Steam 多库的 `libraryfolders.vdf`，只读扫描 `steamapps/workshop/content/431960` 中 `type: video` 的项目。
- **可调的轮换**：默认每 300 秒切换；顺序／随机；自动纳入全部视频或使用自己的勾选列表。
- **全列表后台预热、前台不卡**：先缓冲当前壁纸和下一条，再按文件体积从小到大依次预热其余播放列表；被缓存的壁纸点击后直接切换，不再临时传输。默认预算 `2048 MiB`，可完整容纳开发机的 13 条 Video；面板显示 `已缓冲 x / y` 与当前缓存体积。
- **静默**：切换只改变背景，不弹出“正在切换”或“已切换”覆盖提示。
- **可恢复**：停止服务会暂停播放器、撤销 Blob URL 并移除注入的层和样式。
- **自包含原生玻璃**：`v0.2.0` 自带深色磨砂界面、可调背景压暗、文字对比度与恢复逻辑。运行时不加载其他换肤工具的 CSS，也不要求安装其他主题引擎。

## 工作方式

```text
Steam/WE Workshop 原始视频
          │ 只读扫描 project.json
          ▼
Node.js 控制器（仅 127.0.0.1）
          │ CDP Runtime.evaluate，256 KiB Base64 分块
          ▼
Codex Chromium Renderer
          │ 组装 Blob URL
          ├── 当前 <video> ────────┐
          └── 新/循环 <video> ─────┤ 均可继续运动
                                   ▼
                          requestAnimationFrame 交叉淡化
```

播放器不使用 `file://` 或直接媒体 HTTP 地址。Chromium 会拒绝不可信页面中的媒体 URL；Blob 是渲染器自己创建的，因此无需关闭 Codex 的 URL 安全检查，也无需放宽 CSP。

默认视觉模式是 **livewall（LiveWall Native Glass）**。它把视频放在 Codex 原生界面之下的独立合成层，并用自己的玻璃规则处理侧栏、主内容区、消息卡片、输入框、设置页和弹窗。背景经磨砂模糊后仍保留动态色彩与运动，文字和交互控件保持清晰。

如果检测到其他工具曾经注入的换肤标记，LiveWall 只在播放期间临时停用该标记，避免两套样式叠加；它不读取、不调用也不修改对方的脚本、文件或主题。停止 LiveWall 后会恢复原来的 DOM 标记。即便机器上从未安装任何其他换肤项目，Native Glass 仍可独立工作。

`standalone` 仅作为诊断用点击穿透顶层模式，生产使用应选择默认的 `livewall`。

## 环境

- Windows 10/11 x64
- Node.js 22 或更高；发布 ZIP 内置官方 Node 运行时，普通用户无需另装
- 官方 Microsoft Store `OpenAI.Codex`
- 一个只绑定 `127.0.0.1` 的 Codex 调试会话
- 可选：Wallpaper Engine 与本地工坊视频

## 开始使用

普通用户直接下载 `dist/CodexLiveWall-0.2.0-win-x64.zip`，解压后双击 `Start.cmd` 即可。压缩包内置 Node.js `22.23.1`，不需要 npm、管理员权限或其他换肤工具。`Stop.cmd` 会停止播放并恢复界面。

```powershell
git clone <your-repo-url> codex-livewall
cd codex-livewall
npm test
```

新会话默认连接 `127.0.0.1:9337`。如果 Codex 普通运行且没有调试端口：

```powershell
# 保存 Codex 中未发送的输入。此命令会请求关闭旧窗口并用独立 profile 重新打开。
powershell -ExecutionPolicy Bypass -File .\scripts\start-codex.ps1 -RestartCodex

# 启动后台服务并打开管理面板
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1 -Open
```

LiveWall 自己启动并管理调试会话，默认端口 `9337`。若你已经有其他受信任工具启动的回环会话，也可以在配置中仅修改端口来连接已有 Codex；这不会加载或调用那个工具的代码：

```json
{ "cdpPort": 9335 }
```

管理面板默认在 `http://127.0.0.1:47878/`。创建桌面和登录启动入口：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-shortcuts.ps1
```

停止并从 Codex 移除播放器：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

## 管理面板

- 当前壁纸、预览、实测 FPS、原始分辨率、过渡状态和已缓冲条目。
- 暂停／继续、下一条、重新扫描。
- 间隔 `5–86400` 秒，默认 `300` 秒。
- `random` 随机并避开当前项；`sequential` 按列表顺序循环。
- 关闭“自定义列表”时自动纳入所有现有及以后新增的视频；开启后按勾选列表播放。
- 过渡时长 `250–5000 ms`，循环淡化 `0.4–4 s`。
- Native Glass 背景压暗程度可调；默认 24%。主聊天区不再叠加整块模糊，输入框仅保留约 3px 的低强度磨砂，让后面的动态画面轮廓和颜色明显可见；设置页保留较强的磨砂以保证表单清晰。

配置位置：`%LOCALAPPDATA%\CodexLiveWall\config.json`。轮换历史和状态在同一目录的 `state.json`，日志为 `livewall.log`。

## Video 支持边界

- 当前扫描器接受本地工坊 `type: video` 且文件为 MP4、M4V、WebM 或 MOV。
- 是否可播放取决于 Codex Chromium 的编解码器；Window 官方构建对 H.264 MP4 支持最好。
- 默认单文件上限 512 MiB。更大的视频保留在库中但标记为不可播放，可提高 `maxVideoMB`。
- 当前所有视频静音播放，不修改循环点处的原文件内容。再编码为真正周期闭环需要逐文件内容分析；本版本通过两个真实运动的播放器交叉淡化解决观感问题。
- 只读取文件，不修改 Steam/WE 文件，不上传任何内容。
- 页面隐藏或最小化时暂停；重新可见时从当前播放器恢复。

## Scene / Web 路线

本版本不把 Scene 截图冒充动态背景。后续会先实现单独的实验后端，再进入稳定通道：

1. 评估 WebWallGL 的 Scene/Web 兼容层，提供 GPU 实时场景、作者属性、音频响应与失败回退。
2. 验证 Wallpaper Engine `playInWindow` 原生窗口、捕获与窗口叠层方案，覆盖 WebWallGL 不兼容的项目。
3. 复用本版本的预加载、切换队列、交叉淡化、恢复与控制面板。

## 验证记录（开发机，2026-12-18）

- Wallpaper Engine 工坊识别：`13` 个 Video、`49` 个 Scene、`3` 个 Web、`4` 个无类型记录；只有 Video 进入播放库。
- 《守岸人》原始 `2340×1080 / 60 fps`：Chromium 实测 `60.2 fps`，一次采样 `257` 帧，`0` 丢帧。
- 《库莉姆 Cream》原始 `3840×2558 / 30 fps`：实测约 `30 fps`。
- 一条原始 `5102×2160 / 120 fps` 视频：实测 `120.5 fps`，采样期间 `917` 帧仅 `3` 帧丢弃。
- 19.78 秒《紫罗兰永恒花园》完成自动循环过渡，`58–60 fps`；自循环后 `lastReason=seamless-loop`。
- 手动“下一条”：旧片继续播放，新片加载完成后 `1200 ms` 淡化；默认模式下实测切换不显示任何状态覆盖层。
- 8 秒压力测试连续完成多次随机轮换；随后还原因默认 300 秒。
- 大文件节流：预热完成前临时切换一条 `429.5 MiB` 视频耗时 `33.5 s`；整个传输期间旧视频保持约 `115–120 fps` 继续播放，没有冻结；加载完成后新视频 `3184×1792 / 60 fps`，一次采样 `1252` 帧、`0` 丢帧。预热完成后该文件已在 Blob 缓存中，再次选择无需重复传输。
- 全列表预热实测：13 条 Video 全部缓存用时约 `2 分 10 秒`，缓存 `1723 MiB / 2048 MiB`。预热完成后点击最大的 `429.5 MiB` 视频，从请求到完成 `1200 ms` 交叉淡化并切换为当前壁纸耗时约 `1.33–1.64 秒`（包含过渡本身），不再等待 33.5 秒传输；切换后约 `60 FPS`、丢帧 `0`。
- 恢复验证：`scripts/stop.ps1` 后控制端口关闭，渲染器中 `window.__CODEX_LIVEWALL__`、注入节点和 `data-codex-livewall` 样式标记均被移除；再次 `scripts/start.ps1` 可自动重建播放器。
- 独立化验证：运行期间 Codex DOM 的第三方换肤标记被置为 `disabled-by-livewall`，LiveWall 的玻璃效果仍正常显示；聊天页、设置页、侧栏、用户消息和输入框均采用 LiveWall 自己的样式。
- `npm test`：10 项单元测试覆盖配置校验/持久化、Steam 多库解析、Video 筛选/路径穿越防护、顺序/随机调度、单项列表、零第三方依赖与 Native Glass 独立性。
- 便携发布包：内置官方 Node.js `22.23.1`，解压后的 `Start.cmd` 已用包内运行时实际启动，状态确认 `mode=livewall`、独立玻璃生效、原视频约 `60 FPS`。发布 ZIP 的 SHA-256 记录在同目录 `.sha256` 文件。

## 安全边界

- 控制与 CDP 都只使用 `127.0.0.1`。
- 不读取聊天正文、API Key 或 Base URL。
- 不改 WindowsApps、`app.asar`、官方签名或 Codex 配置。
- 不绕过 CSP 或 Chromium URL 安全检查；媒体经受控 CDP 分块成为渲染器自有 Blob。
- 运行中的本机调试端口没有身份认证；只应在可信的本机会话中使用。停止 LiveWall 会撤销其层；完全退出调试版 Codex 才会关闭端口。
- 预览图路径和工坊视频路径在加入库前验证为项目目录内的普通文件。

## 开发

```text
src/
  main.mjs             单实例后台服务
  app.mjs              CDP、分块传输、缓冲、调度与状态
  client-runtime.js    注入到 Codex 的双播放器运行时
  cdp.mjs              Node 22 内置 WebSocket 的极简 CDP 客户端
  library.mjs          Steam 多库与 Video 项目扫描
  config.mjs           校验、默认值与原子持久化
  server.mjs           仅回环的管理 API 与静态面板
  ui/                  零构建步骤的管理面板
scripts/               Windows 启动、恢复、Codex 调试会话与快捷方式
test/                  Node 内置测试运行器
```

## 许可

MIT。项目中不包含任何 Wallpaper Engine 壁纸、官方 Codex 二进制或第三方用户内容。各壁纸受原作者许可约束。

## 独立实现说明

LiveWall 的学习对象包括公开的 Codex CDP 注入、原生视频 Blob、纯二进制分块与壁纸调度思路，但本项目没有复制任何其他项目的 CSS、JavaScript、C#、构建产物或美术资产，也不把它们列为运行时依赖。视频播放、双播放器过渡、循环接续、分块传输、限速预取、媒体库、调度器、管理面板、Native Glass、启动恢复和测试均为独立实现。运行依赖只有 Windows、官方 Codex，以及可选作为素材来源的 Wallpaper Engine。
