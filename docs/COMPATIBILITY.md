# Codex LiveWall v0.7.0 兼容性矩阵

> 由 `node scripts/report-compatibility.mjs` 从本机只读扫描生成；不会上传或修改工坊文件。原生项目才进入选择、轮换与预热。实验性项目保留在库中用于透明诊断，不执行近似回退。

## 汇总

- 扫描项目：65（Video 13、Scene 49、Web 3；非壁纸预设不进入库）
- 原生可播：27（Video 13、Scene 11、Web 3）
- 实验性：38，全部为仍有未实现能力的 Scene，默认禁用
- 不支持：0

Scene 原生判定 = 包内实际 shader 经无 `eval` 翻译器预处理 + 已实机验证的效果族/组合/资源 pass 图匹配 + 真实 Codex WebGL2 编译、绘制、读回像素和人工截图检查。名称不等于保证：结构或组合偏离已验证实现时仍为 experimental。

已验证效果族：`waterripple`、`foliagesway`、`clouds`、`opacity`、`waterwaves`、`pulse`、`shine`、`tint`、`shake`、`iris`、`swing`、`twirl`、`localcontrast`、`godrays`、`glitter`、`lightshafts`、`cursorripple`。其中 `godrays`、`shine`、`glitter`、`localcontrast` 使用多通道 FBO；`cursorripple` 使用一对跨帧保留的 fit 512 RGBA8 反馈目标；`fullscreenlayer` 支持对已绘制画面做后处理。

## Video

| Workshop ID | 标题 | 后端状态 | 质量路径 | 能力/缺口 |
| --- | --- | --- | --- | --- |
| 3446404770 | [紫罗兰永恒花园 火车旁的薇尔莉特] | native | 原始文件直通（native-video） | — |
| 3732555385 | 「MYGO/爱素/Anon/Soyo」海边的爱素 | native | 原始文件直通（native-video） | — |
| 3829428170 | 【明日方舟终末地】祀 栖樱 B站糯糯睦 | native | 原始文件直通（native-video） | — |
| 3400422354 | 库莉姆Cream 病弱人偶 | native | 原始文件直通（native-video） | — |
| 3272717573 | 山晚-三叶-三葉漫剪 | native | 原始文件直通（native-video） | — |
| 3314492008 | 世界很温柔 —《龙族》上杉绘梨衣【4K60帧修补版】（喜欢的话就点个赞呗~(◍•ᴗ•◍)❤） | native | 原始文件直通（native-video） | — |
| 3426636311 | 守岸人THE SHOREKEEPER | native | 原始文件直通（native-video） | — |
| 3824531709 | 祀 | native | 原始文件直通（native-video） | — |
| 3820285092 | 祀-似是故人归 《明日方舟：终末地》Si-Arknights Endfield【2K 120fps】 | native | 原始文件直通（native-video） | — |
| 3818527625 | 祀【明日方舟：终末地/Arknights:Endfiled】 | native | 原始文件直通（native-video） | — |
| 3716620662 | 雨衣守岸人 | native | 原始文件直通（native-video） | — |
| 3295016847 | Genshin 甘雨 | native | 原始文件直通（native-video） | — |
| 3051222171 | scene | native | 原始文件直通（native-video） | — |

## Scene

| Workshop ID | 标题 | 后端状态 | 质量路径 | 能力/缺口 |
| --- | --- | --- | --- | --- |
| 3479521040 | "日向の幽霊"/"HyugaのGhost" byCogecha | experimental | experimental，默认禁用 | effect reference effects/scroll/effect.json: scroll shader family is not yet verified；effect reference effects/blend/effect.json: blend shader family is not yet verified；effect reference effects/blendgradient/effect.json: blendgradient shader family is not yet verified；effect chain 1 reference(s) requires exactly one base material pass; found 0；effect chain 2 reference(s) requires exactly one base material pass; found 0；effect reference effects/workshop/2798319181/bokeh_blur/effect.json: bokeh_blur shader family is not yet verified；3 text layer(s)；5 layer(s) outside image/particle；1 animated model layer(s)；1 audio layer(s)；particle renderer spritetrail |
| 3578699777 | [流萤]黄昏时刻 - 崩坏:星穹铁道 | experimental | experimental，默认禁用 | effect chain 2 reference(s) requires exactly one base material pass; found 0；effect reference effects/shake/effect.json: shake uses an unverified shader configuration ({"AUDIOPROCESSING":3,"NOISE":0,"DIRECTION":1,"TIMEOFFSET":1,"MASK":0})；effect reference effects/shake/effect.json: shake uses an unverified shader configuration ({"AUDIOPROCESSING":0,"NOISE":0,"DIRECTION":2,"TIMEOFFSET":1,"MASK":0})；4 text layer(s)；1 layer(s) outside image/particle；5 animated model layer(s)；1 audio layer(s)；particle renderer ropetrail/rope |
| 3607661215 | [blacksouls]小红帽蕾克 （作者noiky） | experimental | experimental，默认禁用 | 3 text layer(s)；1 layer(s) outside image/particle；1 audio layer(s)；shader workshop/2652493753/tint |
| 3498185307 | [Moonlit Solitude] by tm0ji | experimental | experimental，默认禁用 | effect reference effects/workshop/2718465779/pulse_/effect.json: pulse_ shader family is not yet verified；effect reference effects/cloudmotion/effect.json: cloudmotion shader family is not yet verified；effect reference effects/scroll/effect.json: scroll shader family is not yet verified；effect chain 1 reference(s) requires exactly one base material pass; found 0；effect chain 4 reference(s) requires exactly one base material pass; found 0；7 text layer(s)；1 animated model layer(s)；particle renderer spritetrail |
| 3223388556 | [VERTICAL SCREEN] Night city 2 | experimental | experimental，默认禁用 | 3 text layer(s) |
| 3264251271 | 【4k 高度自定义】星 不眠之夜 大范围视差——夜莺Night【崩坏星穹铁道】 | experimental | experimental，默认禁用 | effect chain 2 reference(s) requires exactly one base material pass; found 0；effect reference effects/workshop/2098390419/scroll/effect.json: scroll shader family is not yet verified；effect chain 3 reference(s) requires exactly one base material pass; found 0；effect reference effects/pulse/effect.json: pulse uses an unverified shader configuration ({"AUDIOPROCESSING":3,"BLENDMODE":9,"PULSEALPHA":0,"PULSECOLOR":1,"MASK":1})；effect chain 4 reference(s) requires exactly one base material pass; found 0；effect reference effects/blurprecise/effect.json: blur_precise shader family is not yet verified；effect reference effects/workshop/2800594362/clipping_mask/effect.json: clipping_mask shader family is not yet verified；11 text layer(s)；7 layer(s) outside image/particle；1 audio layer(s)；particle renderer ropetrail/rope |
| 3302695207 | 【五种天气 景深视差 高度自定义】伊蕾娜 未尽之旅——夜莺Night【魔女之旅】 | experimental | experimental，默认禁用 | effect reference effects/waterflow/effect.json: waterflow shader family is not yet verified；effect reference effects/depthparallax/effect.json: iris uses an unverified shader configuration ({"QUALITY":1,"MASK":1})；effect reference effects/workshop/2098390419/scroll/effect.json: scroll shader family is not yet verified；effect reference effects/workshop/2795521260/color_grading/effect.json: color_grading shader family is not yet verified；effect chain 3 reference(s) requires exactly one base material pass; found 0；effect chain 2 reference(s) requires exactly one base material pass; found 0；effect chain 1 reference(s) requires exactly one base material pass; found 0；11 text layer(s)；21 layer(s) outside image/particle；1 audio layer(s) |
| 3448877775 | 【Time Variation 时间变化】Alone 孤独の少女——夜莺Night【原画：Rella] | experimental | experimental，默认禁用 | effect chain 1 reference(s) requires exactly one base material pass; found 0；effect reference effects/depthparallax/effect.json: iris uses an unverified shader configuration ({"QUALITY":1,"MASK":0})；effect reference effects/colorkey/effect.json: colorkey shader family is not yet verified；effect reference effects/waterwaves/effect.json: waterwaves uses an unverified shader configuration ({"PERSPECTIVE":0,"DUALWAVES":1,"MASK":1,"TIMEOFFSET":1})；effect chain 2 reference(s) requires exactly one base material pass; found 0；9 text layer(s)；23 layer(s) outside image/particle；1 animated model layer(s)；1 audio layer(s)；particle renderer ropetrail/spritetrail/rope |
| 3470764447 | 【Time Variation时间变化】Elaina 伊蕾娜：闲憩微息——夜莺Night【魔女之旅】Day Night Gradient | experimental | experimental，默认禁用 | effect chain 2 reference(s) requires exactly one base material pass; found 0；9 text layer(s)；10 layer(s) outside image/particle；1 audio layer(s)；particle renderer rope |
| 3801532994 | 爱弥斯窗外雨天【dy安静】 | experimental | experimental，默认禁用 | effect chain 2 reference(s) requires exactly one base material pass; found 0；effect chain 3 reference(s) requires exactly one base material pass; found 0；1 text layer(s) |
| 3774936812 | 法兰克福的最后一天 露尼西亚1.0 | experimental | experimental，默认禁用 | 3 text layer(s) |
| 3591035967 | 绝区零 席德 | experimental | experimental，默认禁用 | 1 layer(s) outside image/particle；1 audio layer(s) |
| 3664910014 | 绝区零 叶瞬光 Zenless Zone Zero Ye Shunguang | experimental | experimental，默认禁用 | effect chain 1 reference(s) requires exactly one base material pass; found 0；1 text layer(s) |
| 3366882745 | 鸣潮 椿 Wuthering Waves Camellya | experimental | experimental，默认禁用 | effect reference effects/xray/effect.json: xray shader family is not yet verified；1 layer(s) outside image/particle；1 audio layer(s)；shader workshop/2727665642/tint |
| 3347978935 | 鸣潮守岸人（繁星） | experimental | experimental，默认禁用 | effect chain 1 reference(s) requires exactly one base material pass; found 0；3 text layer(s)；particle renderer ropetrail |
| 3656628849 | 守岸人 | native | 实时效果链 8 pass / 4 FBO（native-realtime） | — |
| 3832314282 | 祀 | experimental | experimental，默认禁用 | effect chain 1 reference(s) requires exactly one base material pass; found 0；3 text layer(s) |
| 3854788377 | 祀 | experimental | experimental，默认禁用 | 3 text layer(s) |
| 3815666789 | 祀满潜 | native | 实时效果链 2 pass / 0 FBO（native-realtime） | — |
| 3233141951 | 熠烛 御剑驭龙-红鸾樱落 高度自定义Red Warbler-Sakura falls （Highly customizable） | experimental | experimental，默认禁用 | effect chain 1 reference(s) requires exactly one base material pass; found 0；effect chain 2 reference(s) requires exactly one base material pass; found 0；effect reference effects/pulse/effect.json: pulse uses an unverified shader configuration ({"AUDIOPROCESSING":3,"BLENDMODE":9,"PULSEALPHA":0,"PULSECOLOR":1,"MASK":1})；effect reference effects/twirl/effect.json: twirl uses an unverified shader configuration ({"ELLIPTICAL":0,"NOISE":0,"REPEAT":1,"INNER":0,"MASK":0})；effect reference effects/tint/effect.json: tint uses an unverified shader configuration ({"BLENDMODE":30,"MASK":0})；1 text layer(s)；4 layer(s) outside image/particle；6 animated model layer(s)；1 audio layer(s)；particle renderer rope/spritetrail |
| 3674480971 | 原神 哥伦比娅 桑多涅 | native | 实时效果链 5 pass / 1 FBO + 1 shape:quad DIRECTDRAW（native-realtime） | — |
| 3752434971 | 原神 哥伦比娅 桑多涅 | experimental | experimental，默认禁用 | 3 text layer(s)；2 layer(s) outside image/particle；2 audio layer(s) |
| 3489495115 | 葬送的芙莉莲 | native | 实时效果链 8 pass / 0 FBO + 1 shape:quad DIRECTDRAW（native-realtime） | — |
| 3338230709 | 葬送的芙莉莲 辛美尔 初次相遇-Frieren Beyond Journey's End Himmel First Encounter（试作365） | experimental | experimental，默认禁用 | effect reference effects/workshop/3079225466/spin/effect.json: unnamed shader family is not yet verified；effect reference effects/workshop/3079225466/opacity/effect.json: unnamed shader family is not yet verified；effect reference effects/workshop/3079225466/motionblur/effect.json: unnamed shader family is not yet verified；effect reference effects/workshop/3079225466/waterripple/effect.json: unnamed shader family is not yet verified；effect reference effects/waterflow/effect.json: waterflow shader family is not yet verified；effect reference effects/workshop/2848791919/____________/effect.json: ____________ shader family is not yet verified；effect reference effects/shake/effect.json: shake uses an unverified shader configuration ({"AUDIOPROCESSING":0,"NOISE":0,"DIRECTION":2,"TIMEOFFSET":1,"MASK":0})；effect reference effects/blur/effect.json: blur shader family is not yet verified；effect chain 1 reference(s) requires exactly one base material pass; found 0；1 layer(s) outside image/particle；1 animated model layer(s)；1 audio layer(s) |
| 3824537688 | 终末地 祀 | experimental | experimental，默认禁用 | 3 text layer(s)；1 layer(s) outside image/particle；1 audio layer(s) |
| 3826867383 | 终末地 祀 Arknights:Endfield | experimental | experimental，默认禁用 | effect reference effects/godrays/effect.json: godrays uses an unverified shader configuration ({"KERNEL":0})；effect reference effects/blur/effect.json: blur shader family is not yet verified；effect reference effects/lightshafts/effect.json: lightshafts uses an unverified shader configuration ({"BLENDMODE":31,"WRITEALPHA":0,"RAYMODE":0,"RENDERING":1,"RAYCORNER":0,"TEX2FORMAT":4,"MASK":0}) |
| 3570308528 | 最后的旅行 — 《龙族》上杉绘梨衣 【4K】（龙族卡塞尔之门官方原创，喜欢的话给个赞呗~） | experimental | experimental，默认禁用 | 1 text layer(s)；2 layer(s) outside image/particle；2 audio layer(s)；particle renderer spritetrail；shader workshop/2652493753/tint |
| 3510729512 | Blue Archive 小鸟游星野 窗畔弦歌——夜莺Night【总有些惊奇的际遇，比方说当我遇见你】 | experimental | experimental，默认禁用 | effect chain 2 reference(s) requires exactly one base material pass; found 0；effect chain 4 reference(s) requires exactly one base material pass; found 0；22 text layer(s)；16 layer(s) outside image/particle；1 audio layer(s)；particle renderer rope |
| 3461168300 | Blue Archive-Plana 普拉娜[4K] | experimental | experimental，默认禁用 | effect chain 1 reference(s) requires exactly one base material pass; found 0；effect reference effects/blurprecise/effect.json: blur_precise shader family is not yet verified；effect chain 3 reference(s) requires exactly one base material pass; found 0；effect reference effects/workshop/2718465779/pulse_/effect.json: pulse_ shader family is not yet verified；effect reference effects/workshop/2795521260/color_grading/effect.json: color_grading shader family is not yet verified；effect reference effects/workshop/2822917890/bloom/effect.json: bloom shader family is not yet verified；1 text layer(s)；3 layer(s) outside image/particle；2 animated model layer(s)；2 audio layer(s) |
| 3575419723 | Blue Glow Beach - Vertical | native | 实时效果链 18 pass / 6 FBO（native-realtime） | — |
| 3287654481 | Ellen Joe \\| Zenless Zone Zero | experimental | experimental，默认禁用 | effect reference effects/shake/effect.json: shake uses an unverified shader configuration ({"AUDIOPROCESSING":0,"NOISE":0,"DIRECTION":1,"TIMEOFFSET":1,"MASK":1})；1 text layer(s)；1 animated model layer(s)；shader workshop/2652493753/tint |
| 3625682624 | Frieren - Vertical Monitor | native | 基础图层 / CPU 精灵粒子（native-realtime） | — |
| 3473549081 | Frieren and the bright sky - 4k HDR Vertical (Upright/Portrait) | native | 实时效果链 34 pass / 4 FBO（native-realtime） | — |
| 3426865175 | Frieren-Pagoda of flowers 芙莉莲-花之塔[4K] | experimental | experimental，默认禁用 | effect reference effects/depthparallax/effect.json: iris uses an unverified shader configuration ({"QUALITY":1,"MASK":0})；effect reference effects/blurprecise/effect.json: blur_precise shader family is not yet verified；effect reference effects/spin/effect.json: spin shader family is not yet verified；effect reference effects/workshop/2718465779/pulse_/effect.json: pulse_ shader family is not yet verified；effect reference effects/filmgrain/effect.json: filmgrain shader family is not yet verified；1 text layer(s)；1 layer(s) outside image/particle；2 animated model layer(s)；1 audio layer(s)；particle renderer ropetrail/rope |
| 1959836574 | In The Early Morning Forest | native | 基础图层 / CPU 精灵粒子（native-realtime） | — |
| 3299228616 | Lonely Cat: Audio visualizer , Clock , Chill , Multi language | experimental | experimental，默认禁用 | effect reference effects/reflection/effect.json: reflection shader family is not yet verified；effect reference effects/cursorripple/effect.json: cursorripple uses an unverified shader configuration ({"PERSPECTIVE":0})；effect reference effects/workshop/3299091578/pulse/effect.json: pulse uses an unverified shader configuration ({"AUDIOPROCESSING":3,"BLENDMODE":31,"PULSEALPHA":0,"PULSECOLOR":1,"MASK":1})；effect reference effects/shake/effect.json: shake uses an unverified shader configuration ({"AUDIOPROCESSING":0,"NOISE":0,"DIRECTION":1,"TIMEOFFSET":1,"MASK":1})；effect reference effects/workshop/2655151285/pulse/effect.json: pulse uses an unverified shader configuration ({"AUDIOPROCESSING":3,"BLENDMODE":9,"PULSEALPHA":0,"PULSECOLOR":1,"MASK":0})；effect reference effects/workshop/2655151285/waterflow/effect.json: waterflow shader family is not yet verified；effect reference effects/workshop/2655151285/waterripple/effect.json: waterripple uses an unverified shader configuration ({"SPECULAR":0,"MASK":0})；effect reference effects/workshop/2655151285/perspective/effect.json: perspective shader family is not yet verified；effect chain 2 reference(s) requires exactly one base material pass; found 0；effect chain 1 reference(s) requires exactly one base material pass; found 0；15 text layer(s)；7 layer(s) outside image/particle；1 audio layer(s)；particle renderer ropetrail |
| 3382968509 | Lost Cat. 5 | experimental | experimental，默认禁用 | effect chain 1 reference(s) requires exactly one base material pass; found 0；effect chain 3 reference(s) requires exactly one base material pass; found 0；effect reference effects/workshop/2944127259/scroll/effect.json: scroll shader family is not yet verified；effect reference effects/workshop/2795521260/color_grading/effect.json: color_grading shader family is not yet verified；effect chain 2 reference(s) requires exactly one base material pass; found 0；effect chain 4 reference(s) requires exactly one base material pass; found 0；5 text layer(s)；1 layer(s) outside image/particle；1 audio layer(s)；particle renderer ropetrail |
| 3585875739 | Miku Monitoring | experimental | experimental，默认禁用 | effect reference effects/workshop/2423877731/chromatic_aberration/effect.json: chromatic_aberration shader family is not yet verified；effect reference effects/workshop/2718465779/pulse_/effect.json: pulse_ shader family is not yet verified；effect reference effects/workshop/2799421411/audio_responsive_oscilloscope/effect.json: audio_responsive_oscilloscope shader family is not yet verified；effect reference effects/shake/effect.json: shake uses an unverified shader configuration ({"AUDIOPROCESSING":3,"NOISE":0,"DIRECTION":0,"TIMEOFFSET":1,"MASK":0})；effect reference effects/workshop/2811235087/lens_distortion/effect.json: lens_distortion shader family is not yet verified；particle renderer spritetrail |
| 3439745927 | Miku-黄昏海 | experimental | experimental，默认禁用 | effect reference effects/waterflow/effect.json: waterflow shader family is not yet verified；effect reference effects/blur/effect.json: blur shader family is not yet verified；effect reference effects/depthparallax/effect.json: iris uses an unverified shader configuration ({"QUALITY":1,"MASK":0})；effect chain 2 reference(s) requires exactly one base material pass; found 0；effect chain 1 reference(s) requires exactly one base material pass; found 0；effect reference effects/blurprecise/effect.json: blur_precise shader family is not yet verified；effect reference effects/cloudmotion/effect.json: cloudmotion shader family is not yet verified；effect reference effects/filmgrain/effect.json: filmgrain shader family is not yet verified；1 text layer(s)；2 layer(s) outside image/particle；1 animated model layer(s)；2 audio layer(s) |
| 3032020481 | nezuko for vertical | native | 基础图层 / CPU 精灵粒子（native-realtime） | — |
| 3546736089 | Night city with beautiful moon and clouds | experimental | experimental，默认禁用 | 2 layer(s) outside image/particle；2 audio layer(s) |
| 3123908089 | Pink Alley Vertical | native | 实时效果链 4 pass / 0 FBO（native-realtime） | — |
| 3262885320 | Serene Japanese Town Backstreet | experimental | experimental，默认禁用 | effect reference effects/blend/effect.json: blend shader family is not yet verified；effect reference effects/waterflow/effect.json: waterflow shader family is not yet verified；effect chain 1 reference(s) requires exactly one base material pass; found 0；effect reference effects/workshop/2795521260/color_grading/effect.json: color_grading shader family is not yet verified；effect reference effects/workshop/2822917890/bloom/effect.json: bloom shader family is not yet verified；effect reference effects/filmgrain/effect.json: filmgrain shader family is not yet verified；1 text layer(s)；3 layer(s) outside image/particle；1 audio layer(s)；particle renderer ropetrail/spritetrail |
| 3373818743 | Sunset Cat [4K] | experimental | experimental，默认禁用 | effect reference effects/waterflow/effect.json: waterflow shader family is not yet verified；effect reference effects/godrays/effect.json: godrays uses an unverified shader configuration ({"BLENDMODE":8,"COPYBG":0})；effect reference effects/cursorripple/effect.json: cursorripple uses an unverified shader configuration ({"PERSPECTIVE":0})；effect reference effects/pulse/effect.json: pulse uses an unverified shader configuration ({"AUDIOPROCESSING":0,"BLENDMODE":25,"PULSEALPHA":0,"PULSECOLOR":1,"MASK":0})；3 text layer(s)；1 layer(s) outside image/particle；1 audio layer(s)；particle renderer ropetrail/rope |
| 2967775993 | Whale Cloud | experimental | experimental，默认禁用 | effect reference effects/depthparallax/effect.json: iris uses an unverified shader configuration ({"QUALITY":2,"MASK":0})；effect reference effects/waterflow/effect.json: waterflow shader family is not yet verified；effect reference effects/depthparallax/effect.json: iris uses an unverified shader configuration ({"QUALITY":1,"MASK":0})；1 text layer(s)；2 layer(s) outside image/particle；2 audio layer(s) |
| 3175288461 | Windows 98 Plus! | experimental | experimental，默认禁用 | effect reference effects/tint/effect.json: tint uses an unverified shader configuration ({"BLENDMODE":12,"MASK":0})；effect reference effects/workshop/2107481179/tint/effect.json: tint uses an unverified shader configuration ({"BLENDMODE":30,"MASK":1})；effect reference effects/workshop/2846660316/_________________________________/effect.json: _________________________________ shader family is not yet verified；effect chain 1 reference(s) requires exactly one base material pass; found 0；6 text layer(s) |
| 3818623811 | Ye Shunguang | native | 基础图层 / CPU 精灵粒子（native-realtime） | — |
| 3780858754 | Ye Shunguang-01 | experimental | experimental，默认禁用 | 1 animated model layer(s) |
| 3780509609 | Ye Shunguang-02 | experimental | experimental，默认禁用 | effect reference effects/shake/effect.json: shake uses an unverified shader configuration ({"AUDIOPROCESSING":0,"NOISE":0,"DIRECTION":1,"TIMEOFFSET":1,"MASK":1})；particle renderer ropetrail |

## Web

| Workshop ID | 标题 | 后端状态 | 质量路径 | 能力/缺口 |
| --- | --- | --- | --- | --- |
| 3842894862 | 恶龙咆哮——祀【抖音-洛雪星辰】 | native | 隔离 Chromium OOPIF 实时执行（native-web） | 原始资源实时运行；交互转发、系统音频输出与 ES module 导入桥仍是 W1 的边界 |
| 3828896000 | 祀 | native | 隔离 Chromium OOPIF 实时执行（native-web） | 原始资源实时运行；交互转发、系统音频输出与 ES module 导入桥仍是 W1 的边界 |
| 3683176053 | Aemeath - Wuthering Waves Player | native | 隔离 Chromium OOPIF 实时执行（native-web） | 原始资源实时运行；交互转发、系统音频输出与 ES module 导入桥仍是 W1 的边界 |

## v0.6.0 原生 Scene 交互证据摘要

| Workshop ID | 本轮验证路径 | 观察 |
| --- | --- | --- |
| 3656628849 | `cursorripple` 3 pass（apply force → simulate → combine，双 512×327 持久反馈目标）→ `godrays` 5 pass；官方 Codex 渲染器实时 WebGL2 | 约 215–240 回调 FPS，8 个效果 pass，`issues=[]`；静置时两个反馈目标全零；指针路径后 `_rt_EightBuffer2` 从零升到 111,011 个非零字节、52,992 个非零像素（峰值 234/255），180 ms 后仍有 144,116 个非零字节、74,986 个非零像素；静止点击脉冲也产生非零力场；画布截图可见脸部/眼睛周围的折射水波，释放后自然衰减 |

## v0.7.0 shape:quad / 父子变换实机证据

| Workshop ID | 本轮验证路径 | 观察 |
| --- | --- | --- |
| 3674480971 | `lightshafts` DIRECTDRAW + RAYCORNER=1 / RAYMODE=2 / RENDERING=1，独立 RGBA 渐变映射与白噪声 | 官方 Codex WebGL2：2561×1599 真实 rAF 240 FPS、0 dropped、`issues=[]`；独立光束贡献 4,366 像素、其中 2,833 像素随时间变化；1280×720 / 1600×900 / 1920×1080 三个输出均读回动态差分；截图核对 |
| 3489495115 | `lightshafts` DIRECTDRAW + RAYMODE=0 / RENDERING=1；9 图像层、5 粒子层、14 个 parent 子层经世界矩阵变换 | 官方 Codex WebGL2：2561×1599 真实 rAF 240 FPS、0 dropped、`issues=[]`；光束贡献 661,545 像素、600,426 像素随时间变化；1280×720、1600×900、1920×1080、960×720、720×1280 五种分辨率均读回动态差分；父子矩阵与截图核对 |

## v0.4.0 原生 Scene 证据摘要

| Workshop ID | 本轮验证路径 | 观察 |
| --- | --- | --- |
| 3815666789 | 单通道 waterripple → foliagesway | 真实 Codex WebGL2，2 pass；约 234–240 回调 FPS；T=0.2/2.2 s 读回约 90.4% 像素变化；截图核对 |
| 3123908089 | 2 层 4 pass：clouds ×2、foliagesway、opacity；已有粒子 | 约 234–240 回调 FPS；云层输出约 48.2% 像素变化，另一层约 96.2%；截图核对 |
| 3473549081 | 9 个效果层 34 pass；pulse、waterwaves、tint、opacity、swing、shake、iris、twirl、shine FBO、localcontrast FBO；fullscreenlayer 后处理 | 约 234–240 回调 FPS；整帧 T=0.2/5.2 s 约 99.5% 像素变化；截图核对；postprocess 经翻转 blit 保持方向 |
| 3575419723 | 18 pass 单层链；godrays FBO、waterripple ×3、foliagesway、glitter R8 FBO ×2、lightshafts、localcontrast FBO | 约 234–240 回调 FPS；整帧 T=0.2/2.2 s 约 83.9% 像素变化、平均 RGB 绝对差约 3.30/255；截图核对 |

读回像素只证明实时输出确实随时间变化及调用吞吐；不等于显示器刷新率，也不替代与 Wallpaper Engine 的逐像素视觉回归。当前矩阵只把已实机检查的效果组合计为 native；未知组合与其余缺口继续显式禁用。

## 仍未支持（38 项 experimental 的主要原因）

- 文字 / 字体原生排版、SceneScript、animationlayers / 骨骼动画、rope / ropetrail / spritetrail 与音频反应；依赖这些能力的 Scene 不会因为其他效果可运行而放行。
- `cursorripple` 只放行本机 3656628849 的重复验证配置：`PERSPECTIVE=1`、`REFLECTION=1`、`SHADING=0`、`MASK=0` 与精确双反馈图绑定；带碰撞遮罩、着色或其它透视参数的变体仍为 experimental。
- Web 的作者控件输入转发、系统音频输出、ES module 导入桥与外网 CORS 仍在 W1 评估中；默认保持静音与 Codex DOM 隔离。

