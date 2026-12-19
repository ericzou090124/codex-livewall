#!/usr/bin/env node
/** Regenerate docs/COMPATIBILITY.md from the read-only Workshop scan. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanWallpaperLibrary } from '../src/library.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const library = scanWallpaperLibrary();
const byType = (type) => library.items.filter((item) => item.type === type);
const clean = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const row = (cells) => `| ${cells.map((cell) => String(cell).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ')} |`;
const header = (labels) => [row(labels), row(labels.map(() => '---'))];

const lines = [
  '# Codex LiveWall v0.13.0 兼容性矩阵',
  '',
  '> 由 `node scripts/report-compatibility.mjs` 从本机只读扫描生成；不会上传或修改工坊文件。原生项目才进入选择、轮换与预热。实验性项目保留在库中用于透明诊断，不执行近似回退。',
  '',
  '## 汇总',
  '',
  `- 扫描项目：${library.items.length}（Video ${byType('video').length}、Scene ${byType('scene').length}、Web ${byType('web').length}；非壁纸预设不进入库）`,
  `- 原生可播：${library.counts.native}（Video ${byType('video').filter((item) => item.playable).length}、Scene ${byType('scene').filter((item) => item.playable).length}、Web ${byType('web').filter((item) => item.playable).length}）`,
  `- 实验性：${library.counts.experimental}，全部为仍有未实现能力的 Scene，默认禁用`,
  `- 不支持：${library.counts.unsupported}`,
  '',
  'Scene 原生判定 = 包内实际 shader 经无 `eval` 翻译器预处理 + 已实机验证的效果族/组合/资源 pass 图匹配 + 真实 Codex WebGL2 编译、绘制、读回像素和人工截图检查。名称不等于保证：结构或组合偏离已验证实现时仍为 experimental。',
  '',
  '已验证效果族：`waterripple`、`foliagesway`、`clouds`、`opacity`、`waterwaves`、`pulse`、`shine`、`tint`、`shake`、`iris`、`swing`、`twirl`、`localcontrast`、`godrays`、`glitter`、`lightshafts`、`cursorripple`、`blur`。其中 `godrays`、`shine`、`glitter`、`localcontrast`、`blur` 使用多通道 FBO；`cursorripple` 使用一对跨帧保留的 fit 512 RGBA8 反馈目标；`fullscreenlayer` 支持对已绘制画面做后处理。',
  '',
  '## Video',
  '',
  ...header(['Workshop ID', '标题', '后端状态', '质量路径', '能力/缺口']),
  ...byType('video').map((item) => row([item.id, clean(item.title), item.support, item.playable ? '原始文件直通（native-video）' : '不可播', item.playable ? '—' : clean((item.blockers || []).join('; '))])),
  '',
  '## Scene',
  '',
  ...header(['Workshop ID', '标题', '后端状态', '质量路径', '能力/缺口']),
  ...byType('scene').map((item) => {
    if (item.support === 'native') {
      const features = item.features || {}; const effectPath = `${features.effects ? `实时效果链 ${features.verifiedEffectPasses} pass / ${features.verifiedFramebuffers || 0} FBO` : '基础图层 / CPU 精灵粒子'}${features.shapes ? ` + ${features.shapes} shape:quad DIRECTDRAW` : ''}`;
      return row([item.id, clean(item.title), 'native', `${effectPath}（native-realtime）`, '—']);
    }
    const blockers = (item.blockers || []).map(clean).join('；'); return row([item.id, clean(item.title), item.support, item.support === 'experimental' ? 'experimental，默认禁用' : 'none', blockers]);
  }),
  '',
  '## Web',
  '',
  ...header(['Workshop ID', '标题', '后端状态', '质量路径', '能力/缺口']),
  ...byType('web').map((item) => row([item.id, clean(item.title), item.support, item.playable ? '隔离 Chromium OOPIF 实时执行（native-web）' : '不可播', item.playable ? '原始资源实时运行；可在管理页显式开启交互模式；Web Audio 分析走零增益静音汇；ES module 导入桥与可听输出未放行' : clean((item.blockers || []).join('; '))])),
  '',
  '## v0.6.0 原生 Scene 交互证据摘要',
  '',
  '| Workshop ID | 本轮验证路径 | 观察 |',
  '| --- | --- | --- |',
  '| 3656628849 | `cursorripple` 3 pass（apply force → simulate → combine，双 512×327 持久反馈目标）→ `godrays` 5 pass；官方 Codex 渲染器实时 WebGL2 | 约 215–240 回调 FPS，8 个效果 pass，`issues=[]`；静置时两个反馈目标全零；指针路径后 `_rt_EightBuffer2` 从零升到 111,011 个非零字节、52,992 个非零像素（峰值 234/255），180 ms 后仍有 144,116 个非零字节、74,986 个非零像素；静止点击脉冲也产生非零力场；画布截图可见脸部/眼睛周围的折射水波，释放后自然衰减 |',
  '',
  '## v0.12.0 新增准入证据',
  '',
  '## v0.13.0 Web 交互与静音分析证据摘要',
  '',
  '| Workshop ID | 本轮验证路径 | 观察 |',
  '| --- | --- | --- |',
  '| 3683176053 | 官方 Codex 隔离 OOPIF；显式 `webInteractive` 开关；父页面真实 pointer press/release；Web Audio 零增益汇 | 开启时 iframe `pointer-events:auto`，父级命中返回隔离 iframe，作者 `btn-play` 收到一次真实点击；关闭后恢复 `pointer-events:none`/`z-index:-1`，同样点击不再到达作者界面。`AudioContext=running`、128 bins、被捕获媒体解除静音、静音箱 gain=0；同上下文 440 Hz 实测使分析器能量 1347/峰值 255，静音输出路径不变 |',
  '',
  '| Workshop ID | 本轮验证路径 | 观察 |',
  '| --- | --- | --- |',
  '| 3826867383 | `godrays` 13×13 overlay、`blur` 四分之一分辨率 4-pass Under、`lightshafts` 非直绘线性渐变、`foliagesway`、精灵粒子与两条直绘光束 | 官方 Codex WebGL2：59.5–59.8 FPS，3 个效果层共 13 pass、2 条光束，GPU 59.41 MiB、CPU 0.54 ms、零慢帧/错误；官方 framebuffer 在 1.2 秒间隔有 89.2% 像素变化，隔离截图核对 |',
  '| 3780509609 | 16 图像层、8 粒子层（容量 4200，含受限 `ropetrail`）、16 个效果层共 29 pass，带方向与透明度遮罩的 `shake` | 官方 Codex WebGL2 连续 180 秒：10,510 帧，平均约 58.4 FPS，GPU 稳定 345.4 MiB（<384 MiB 软线），CPU 平均 8.79 ms，21 个非连续慢帧/最大 43.5 ms，零错误、零越界；官方 framebuffer 1.2 秒间隔 47.7% 像素变化，隔离截图核对 |',
  '',
  '## v0.7.0 shape:quad / 父子变换实机证据（历史）',
  '',
  '| Workshop ID | 本轮验证路径 | 观察 |',
  '| --- | --- | --- |',
  '| 3674480971 | `lightshafts` DIRECTDRAW + RAYCORNER=1 / RAYMODE=2 / RENDERING=1，独立 RGBA 渐变映射与白噪声 | 官方 Codex WebGL2：2561×1599 真实 rAF 240 FPS、0 dropped、`issues=[]`；独立光束贡献 4,366 像素、其中 2,833 像素随时间变化；1280×720 / 1600×900 / 1920×1080 三个输出均读回动态差分；截图核对 |',
  '| 3489495115 | `lightshafts` DIRECTDRAW + RAYMODE=0 / RENDERING=1；9 图像层、5 粒子层、14 个 parent 子层经世界矩阵变换 | 官方 Codex WebGL2：2561×1599 真实 rAF 240 FPS、0 dropped、`issues=[]`；光束贡献 661,545 像素、600,426 像素随时间变化；1280×720、1600×900、1920×1080、960×720、720×1280 五种分辨率均读回动态差分；父子矩阵与截图核对 |',
  '',
  '## v0.4.0 原生 Scene 证据摘要',
  '',
  '| Workshop ID | 本轮验证路径 | 观察 |',
  '| --- | --- | --- |',
  '| 3815666789 | 单通道 waterripple → foliagesway | 真实 Codex WebGL2，2 pass；约 234–240 回调 FPS；T=0.2/2.2 s 读回约 90.4% 像素变化；截图核对 |',
  '| 3123908089 | 2 层 4 pass：clouds ×2、foliagesway、opacity；已有粒子 | 约 234–240 回调 FPS；云层输出约 48.2% 像素变化，另一层约 96.2%；截图核对 |',
  '| 3473549081 | 9 个效果层 34 pass；pulse、waterwaves、tint、opacity、swing、shake、iris、twirl、shine FBO、localcontrast FBO；fullscreenlayer 后处理 | 约 234–240 回调 FPS；整帧 T=0.2/5.2 s 约 99.5% 像素变化；截图核对；postprocess 经翻转 blit 保持方向 |',
  '| 3575419723 | 18 pass 单层链；godrays FBO、waterripple ×3、foliagesway、glitter R8 FBO ×2、lightshafts、localcontrast FBO | 约 234–240 回调 FPS；整帧 T=0.2/2.2 s 约 83.9% 像素变化、平均 RGB 绝对差约 3.30/255；截图核对 |',
  '',
  '读回像素只证明实时输出确实随时间变化及调用吞吐；不等于显示器刷新率，也不替代与 Wallpaper Engine 的逐像素视觉回归。当前矩阵只把已实机检查的效果组合计为 native；未知组合与其余缺口继续显式禁用。',
  '',
  `## 仍未支持（${library.counts.experimental} 项 experimental 的主要原因）`,
  '',
  '- 文字 / 字体原生排版、SceneScript、animationlayers / 骨骼动画、受限子集之外的 rope / ropetrail / spritetrail 与音频反应；依赖这些能力的 Scene 不会因为其他效果可运行而放行。',
  '- `cursorripple` 只放行本机 3656628849 的重复验证配置：`PERSPECTIVE=1`、`REFLECTION=1`、`SHADING=0`、`MASK=0` 与精确双反馈图绑定；带碰撞遮罩、着色或其它透视参数的变体仍为 experimental。',
  '- Web 的可听音频输出、ES module 导入桥与外网 CORS 仍未放行；默认保持静音与 Codex DOM 隔离，作者界面输入仅在管理页显式开启 Web 交互模式时接收。',
  ''
];

const output = path.join(root, 'docs', 'COMPATIBILITY.md');
fs.writeFileSync(output, `${lines.join('\n')}\n`, 'utf8');
console.log(`Wrote ${output}: ${library.counts.native} native, ${library.counts.experimental} experimental, ${library.counts.unsupported} unsupported`);
