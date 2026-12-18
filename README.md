# Codex LiveWall

原生高帧率视频壁纸引擎，为 Windows 版 Codex Desktop 提供动态背景。它直接播放 Wallpaper Engine 工坊中的原始视频，不转成 GIF，不重编码成低帧率 WebP，也不修改官方 Codex 安装包。

> 当前版本 `0.1.0` 聚焦 Video。Scene / Web 的原生渲染路线会复用同一套调度与过渡层，但尚未在本版本启用。

## 它解决什么

现有的 Codex 动态背景工具多数停留在三种方案之一：把视频转成静态帧、把低帧率 GIF/WebP 当作动态壁纸，或者用截图叠层牺牲清晰度。Codex LiveWall 把视频解码交给 Codex 自带的 Chromium：

- **保留源画质与源帧率**：工坊 MP4/WebM 原文件以不可变 Blob 交给原生 `<video>`，支持硬件解码。
- **循环无瞬移**：每个视频结束前，第二播放器从开头起播；两个画面都保持运动并交叉淡化，旧画面淡出后才释放。
- **切歌保持运动**：新旧壁纸同时播放，新壁纸先完成缓冲和首帧解码，再开始约 1.2 秒的平滑过渡。
- **自动发现**：读取 Steam 多库的 `libraryfolders.vdf`，只读扫描 `steamapps/workshop/content/431960` 中 `type: video` 的项目。
- **可调的轮换**：默认每 300 秒切换；顺序／随机；自动纳入全部视频或使用自己的勾选列表。
- **后台预取、前台不卡**：下一条小中型视频提前通过 CDP 送入渲染器；大视频按节流分块加载，不阻塞当前播放器。
- **静默**：切换只改变背景，不弹出“正在切换”或“已切换”覆盖提示。
- **可恢复**：停止服务会暂停播放器、撤销 Blob URL 并移除注入的层和样式。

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

最佳视觉模式是 **glass**：当 Codex 已由 Dream Skin 激活玻璃主题底座时，LiveWall 接管 `--dream-skin-art`，把静态/WebP 背景替换成真实视频，并叠加一层可调的可读性遮蔽。未启用 Dream Skin 时自动进入 **standalone** 模式，以点击穿透的低透明度顶层渲染；它不依赖 Dream Skin 的 CSS，但文字对比度不如 glass 模式。

## 环境

- Windows 10/11 x64
- Node.js 22 或更高（使用内置 WebSocket，无 npm 运行时依赖）
- 官方 Microsoft Store `OpenAI.Codex`
- 一个只绑定 `127.0.0.1` 的 Codex 调试会话
- 可选：Wallpaper Engine 与本地工坊视频
- 推荐但非必需：已激活的 Dream Skin 玻璃主题；否则自动使用 standalone 叠加模式

## 开始使用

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

若已有工具（例如 Dream Skin，端口 `9335`）启动了受信任的回环会话，把 `%LOCALAPPDATA%\CodexLiveWall\config.json` 中的 `cdpPort` 改成对应端口即可复用：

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
- glass 模式背景压暗程度可调。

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
- 大文件节流：临时切换一条 `429.5 MiB` 视频耗时 `33.5 s`；整个传输期间旧视频保持约 `115–120 fps` 继续播放，没有冻结；加载完成后新视频 `3184×1792 / 60 fps`，一次采样 `1252` 帧、`0` 丢帧。超过 `prefetchMaxMB=128` 的候选项不提前占用渲染线程。
- 恢复验证：`scripts/stop.ps1` 后控制端口关闭，渲染器中 `window.__CODEX_LIVEWALL__` 与注入节点均不存在，Dream Skin 原背景变量恢复；再次 `scripts/start.ps1` 可自动重建播放器。
- `npm test`：8 项单元测试覆盖配置校验/持久化、Steam 多库解析、Video 筛选/路径穿越防护、顺序/随机调度与单项列表。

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
