# Changelog

## 0.13.1 — 2026-12-20

### Fixed

- Background warming now prepares eligible Video files before any Scene package. With the unchanged 512 MiB cache and 128 MiB per-file background limit, all nine Videos at or below 128 MiB are cached before remaining budget goes to Scenes. Previously six Videos were cached because smaller Scenes consumed budget first.

### Verification

- Fresh controller PID 126260 on the v0.13.1 working tree reached a stable 18/34 cached state at 536,342,659 bytes, below the 536,870,912-byte budget: Video 9/13, Scene 9/18, Web 0/3. Cache pressure stayed `normal`, with zero falls, circuit openings, admissions blocked or hard-budget trips; the active Scene held about 59–60 FPS without errors.
- The total retained item count is lower than v0.13.0's 22 because eligible Videos now outrank additional small Scenes. Four Videos larger than 128 MiB (236, 429.5, 319.2 and 320.7 MiB) still require on-demand buffering, so AC-V full-list prewarm remains incomplete and no memory limit was relaxed to hide that gap.
- Automated suite: **67/67** tests pass; a new ordering regression asserts eligible Videos precede smaller Scene packages.

## 0.13.0 — 2026-12-20

### Added

- Opt-in **Web 壁纸交互模式** (`webInteractive`, default `false`, available from the loopback management panel). While a native Web wallpaper is active, the explicit mode temporarily raises its isolated iframe above Codex and enables pointer input; closing the switch immediately returns to the default non-interactive Native Glass stage. Video and Scene never enter this mode.
- Silent Web Audio analysis routing: the Web prelude redirects connections to `AudioContext.destination` through a zero-gain sink and marks only media captured by `createMediaElementSource`. Those captured elements may be unmuted for analysis while speakers remain silent; ordinary media elements remain muted.

### Verification

- Official Codex OOPIF probe on `3683176053` with interaction enabled: the iframe became `pointer-events:auto`, the parent-stage hit test returned the isolated iframe, and a real parent-level pointer press/release reached the author's `btn-play` control (`clicks=1`). After disabling through the management API, the stage returned to `z-index:-1`, `pointer-events:none`, and the same parent click no longer reached the author control (`clicks` unchanged).
- Official OOPIF with silent routing: `AudioContext.state=running`, 128 analyser bins, the native `paper_plane.webm` was marked captured/routed, and the sink gain was `0`. The selected clip itself measured zero analyser energy; a temporary 440 Hz oscillator connected to the same author context proved the live patched graph reaches the analyser with energy `1347` and peak `255` while the sink remains at gain `0`. This verifies the silent analysis path rather than claiming that every source clip carries an audible track.
- Automated suite: **66/66** tests pass. The added regression executes the generated Web prelude against mocked Web Audio nodes and asserts the destination reroute, zero gain, captured-media marker and diagnostic API.

## 0.12.0 — 2026-12-19

### Added

- Native `blur` support for the verified quarter-resolution graph: 4× downsample, 3×3 separable Gaussian on two RGBA FBOs, and an Under composite with full-opacity white blur, unit color and zero offset. `common_composite.h` and its two helper contracts are implemented independently; other blur modes and constants remain `experimental`.
- `godrays` now admits the verified 13×13 Gaussian kernel and Overlay blend (`BLENDMODE=11`); non-direct linear `lightshafts` admits gradient rendering (`RENDERING=1`). Together with masked `shake` and the verified `ropetrail` subset this admits `3826867383` and `3780509609`.
- The particle-capacity admission budget is 4224 (previously 4096). `3780509609` uses 4200 across eight systems; the larger 6048- and 13568-capacity outliers remain `experimental`. The runtime's 60 FPS, CPU and GPU circuit limits are unchanged.

### Fixed

- Particle `alphafade` now follows Wallpaper Engine's lifetime-fraction semantics instead of treating values as seconds. Fade-in completes at `fadeintime × lifetime`; fade-out starts at `fadeouttime × lifetime` and reaches zero at death. Missing fields use the engine 50/50 defaults (corrected from the earlier 10/90 assumption).
- This fixes abrupt natural-light changes in `3625682624 / Frieren - Vertical Monitor`: its two light-shaft particle systems use lifetime 8–20 second particles with `fadeintime: 0.1` and omitted `fadeouttime`. Previously LiveWall used a 0.1 second fade-in and a zero-length fade-out, then removed each shaft while it was still fully bright. They now fade over 0.8–2 seconds at both ends.
- Runtime status exposes particle fade energy for diagnosis. Unit tests use a 5-second example (fade-in 0.2, fade-out start 0.7) plus 50/50 missing-field defaults, boundary/clamp cases and stock preset values.
- Particle `sizechange` and `colorchange` now use clamped lifetime ramps with engine defaults (`starttime 0`, `endtime 1`, size `1 → 0`, colour white `→ black`). Repeated `sizechange` operators multiply in order instead of the last one replacing earlier operators. Previously stock `magic_sparkle`, `torch` and `ember` presets grew additive sprites far beyond their authored size for most of their lifetime, then vanished abruptly; this was the common cause of the reported flashing/overbright bursts on 3752434971 and other particle-heavy native Scenes.
- Animated `TEXV0005` textures with `TEXB0003` atlases and a `TEXS0003` frame table are decoded by their authored per-frame rectangles and durations. The earlier parser uploaded only the first atlas as one static picture; `[VERTICAL SCREEN] Night city 2` (3223388556) therefore pasted all 6×5 cells of its 7200×8000 atlas into one background rectangle. The runtime now streams one original 1200×1600 frame at a time (100 frames at 0.05 s), prefetches upcoming atlases in bounded draw-call slices with wrap-ahead for the short last atlas, and recycles CPU atlas buffers. GPU memory for that Scene dropped from 231,351,228 bytes to 8,631,228 bytes in the isolated probe; large single-frame atlases no longer reach the GPU.

### Device verification

- Isolated headless Chromium sampled 64 points over 16 seconds: alpha energy rose smoothly from 4.000 to 5.000 and fell from 5.000 to 4.000 instead of jumping only at spawn/death; CPU 0.20 ms, `issues=[]`.
- Official Codex WebGL2 after live deployment: 55 samples over about 19.2 simulated seconds, 56.8–60.0 FPS, CPU maximum 0.31 ms, estimated GPU 8.41 MiB, zero errors. Smooth examples: 30.334 s `4.442/6` → 31.138 s `5.080/6`; 33.138 s `4.875/5` → 34.738 s `4.072/5`; 44.742 s `4.000/6` → 46.755 s `6.000/6`.
- 62 automated tests pass. The user-requested immediate deployment interrupted the in-progress v0.11.0 overnight run at 106 samples; partial evidence is preserved.
- Overnight r2 soak (18:06:23–02:06:23 +08, 480 minutes, 1919 samples, 0 sampling failures) recorded 661 positive-fps samples, 1258 zero-fps samples dominated by periods when the Codex window was minimized/occluded, 31 wallpapers across Scene/Video/Web, no runtime errors or over-budget rows, and no fallbacks. It also recorded 5 Web circuit openings while the page was hidden, a cache high-water mark of 517.12 MiB against the 512 MiB target (pressure normal), and isolated visibility/loop transition low-fps samples. The run is retained as partial-stability evidence rather than treated as a clean pass.
- Isolated Chromium before/after evidence: 3223388556 changed from six-column atlas tiles to one original-size animation frame; GPU accounting fell from 231,351,228 to 8,631,228 bytes and screenshots over time showed the neon/clock animation advancing. For 3752434971, disabling all particles removed the instability; correctly applying stock size/colour ramps reduced mean-luma peak-to-valley over an 8-second series from about 10.6 to 1.9 on the 0–255 scale and removed the central additive burst while keeping torches, petals and small fading sparkles. 1959836574 and 3591035967 also rendered with zero issues in isolated probes. 60 tests pass.
- Official Codex renderer after restarting the local controller: 3752434971 rendered at 54.3–55.1 fps, CPU 0.85–0.98 ms, max frame 5.6 ms, slowFrames 0, issues none. Manual switch to 3223388556 held about 58–59.7 fps; the raw renderer status showed 748 frames, 58.3 fps, GPU 8.23 MiB, 0 errors/issues, 10 atlas switches with only the expected initial synchronous decode and all nine later atlases prefetched, and no pending prefetch. It recorded isolated slow frames (2 in the first ~14 s, max 21.6 ms; later API sample 12 slow frames / max 32.7 ms after ~33 s, still no consecutive streak or over-budget state), so 60 FPS presentation is retained without hiding these spikes.
- Follow-up of the r2 cache high-water mark: `protectedCacheIds` implicitly pinned `plannedNextId` even during an unrelated manual fit/switch. With a 429.5 MiB outgoing Video, a stale 75.6 MiB planned Video and a new 21–29 MiB Scene, three entries could become temporarily non-evictable and exceed 512 MiB. The planned item is now protected only by callers that explicitly pass it (normal rotation/status planning); switch and fallback protection lists contain the outgoing and incoming media only. Live reproduction on the rebuilt controller reached 510.43 MiB before the switch and stayed below 512 MiB through eviction/handoff; the earlier run peaked at 526.40 MiB in the same scenario.
- Web prefetch/mount is now deferred without opening a media circuit while `document.hidden === true`; a visibility change after target discovery rethrows the same deferred marker. This prevents the r2 hidden-window `Isolated Web renderer did not start` failures from being counted as content failures. Unit coverage asserts no renderer target is created and no circuit opens while hidden. After the user restarted the official Codex app, all three native Web packages remounted in isolated Chromium targets on the official renderer: 3842894862 reached 104.6–240 FPS, 3683176053 148–152 FPS and 3828896000 240–285 FPS, with no errors; an official screenshot was retained.
- Official Codex WebGL2 probe for `3826867383`: 59.5–59.8 FPS, 13 effect passes across 3 layers, two direct-draw light shafts, 59.41 MiB estimated GPU, 0.54 ms CPU, zero slow frames/errors. Official framebuffer readback changed 89.2% of pixels over 1.2 seconds; isolated full-frame screenshot and visual inspection were also retained.
- Official Codex WebGL2 probe for `3780509609` over 180 seconds: 10,510 frames, about 58.4 FPS average, stable 345.4 MiB estimated GPU below the 384 MiB soft limit, 8.79 ms average CPU, 21 isolated slow frames with maximum 43.5 ms and no consecutive slow streak, zero errors and no over-budget state. Official framebuffer readback changed 47.7% of pixels over 1.2 seconds; isolated screenshot showed all image, particle and effect layers.
- Final automated suite for this pass: 65/65 tests pass, including bounded composite/overlay emission, exact blur graph admission, conditional shake-mask binding and particle-capacity boundaries. Public matrix: 34 native / 31 experimental / 0 unsupported (Scene 18 native).

## 0.11.0 — 2026-12-19

### Fixed

- Long-soak evidence on v0.9.0 found cache pressure stuck at `hard`: an active 292.4 MiB Scene plus its handed-off 429.5 MiB dormant Video were both protected, retaining 757,009,915 bytes against the 512 MiB budget. A dormant Video now stays protected only while no external Scene/Web owns the stage; once handed off it becomes an ordinary LRU victim and is re-buffered on return.
- Live replay showed the controller's eviction was still refused by the renderer because `active.id` matched the handed-off Video. `discard` now retires a non-visible handed-off video element, revokes its Blob URL, clears its cache entry and active pointer; visible/active Video remains pinned.
- Root cause of the still-visible dormant Video: `activateExternal` only called `suspendVideo` when the client reported no active Video, so a Scene mounted over a playing Video left the video visible and protected. External activation now suspends any cached active Video before accepting Scene/Web ownership.
- Live replay in v0.11.0: native Video 3732555385 held 429.5 MiB; switching to 292.4 MiB Scene 3774936812 retired the dormant Video, removed it from renderer `cacheIds`, and settled under budget (`normal`, no error). The replacement v0.11.0 long soak started at 08:58 UTC with the fixed controller.
- Added an integration regression proving a 300 MiB active Scene evicts its 250 MiB dormant Video and returns to normal pressure within budget. 51 automated tests pass.
- The failed v0.9.0 soak samples remain preserved as evidence; a fresh v0.11.0 long soak starts only after the fixed runtime is deployed.

## 0.10.0 — 2026-12-19

### Added

- Standalone authenticated relay (`src/relay.mjs`, `scripts/relay.mjs`) binds to loopback by default and exposes only `/health`, bearer-authenticated manifest pages, key identity and encrypted snapshots. Token comparison is constant-time over SHA-256 digests; token values are never logged or returned. Manifest responses keep native-Web-only filtering, ETag/304, paging, 120 requests/minute per key and explicit size limits.
- Management webpage subscription panel: loopback HTTP or HTTPS-only relay URL, in-memory pairing token input cleared after submission, authenticated paging, ETag reuse, three bounded retries, 429/5xx feedback, cancellation, 2 MiB download budget and native-Web capability cards. Tokens are not persisted to config, localStorage or disk by the page.
- Live local relay verification: unauthenticated manifest returned 401; authenticated page returned three native Web entries; ETag returned 304; AES-256-GCM snapshot transport contained no plaintext and decrypted to the same three IDs with the paired token. The relay is deployed locally on loopback, while public TLS reverse-proxy deployment remains an explicit deployment step.
- 50 automated tests pass, including relay authentication, scope separation from controller APIs, ETag, encrypted snapshots and rate limiting.

### Ongoing

- The v0.9.0 runtime is undergoing an eight-hour soak in parallel; publishing v0.10.0 does not retroactively convert that run into a v0.10.0 soak. S3 broader M7 effect coverage and completion of the overnight stability gate remain open.

## 0.9.0 — 2026-12-19

- Restricted M5 `ropetrail`: verified single-renderer definitions with 1–32 particles, 0.05–5 second trail length, simple lifetime/size/velocity/color initializers, movement/alpha-fade operators and box/sphere emitters render as a textured ribbon. Unsupported rope, spring, sprite-trail and complex operator graphs remain experimental. The two local candidates using this capability still have unrelated audio-reactive/model/shader blockers, so the native count does not change yet.
- S4 subscription foundation: loopback `/api/subscription/manifest` exposes only playable Web projects with paging, ETag, a 120-request/minute limiter and whitelisted capability metadata; the standalone client covers cancellation, retry backoff, 304 handling and download byte budgets; optional payload envelopes use HKDF-derived AES-256-GCM and resumable transfers validate `Content-Range` against quota. An authenticated remote relay and public deployment remain unimplemented.
- S5 soak tooling records 10-second controller samples, resource peaks, rotation coverage, fallbacks, circuit state and failures. The first 30-minute live run produced 180 samples with zero collection failures, covered seven wallpapers, peaked at 534,650,636 cache bytes and 214,461,424 estimated GPU bytes, and caught Scene 3546736089 exceeding its CPU frame budget and safely falling back to Video. A static 4096-particle-capacity admission budget now keeps that 13,568-capacity outlier experimental, moving the pool to 32 native / 33 experimental / 0 unsupported without hard-coding an asset ID.
- 47 automated tests pass. An authenticated remote relay and full overnight soak remain outside this release.

## 0.8.0 — 2026-12-19

### Added

- Unified stability governor: schema-4 512 MiB LRU cache with active/next protection, 60 FPS Scene presentation cap, CPU frame budget, estimated GPU soft 384 MiB / hard 512 MiB caps, circuit breaker and native-Video fallback. Background video prefetch is limited to 128 MiB per file so multi-hundred-MiB transfers cannot block quick switching.
- Restricted M2 text runtime with embedded `FontFace` loading, basic alignment/line layout, clock and calendar SceneScript profiles evaluated from `Date` without executing author code, and verified `blur_precise` text rendering. Unknown scripts, missing fonts and advanced layouts remain experimental.
- M3 compatibility: sound-only objects are ignored under the all-muted policy, and image effects can consume a composite of one to four statically verified base passes. Multi-pass FBO shaders and procedural particles stay behind the existing graph whitelist.
- Control-panel resource governance readouts and diagnostic scene-text probe.

### Device verification

- Schema-4 migration reduced the live cache from about 1.95 GiB to 461.9 MiB; Scene 3656628849 ran around 58–60 FPS with 0.24 ms average CPU draw time and 39.5 MiB estimated GPU memory. A 461.9 MiB warm set remained stable without eviction churn.
- Scene 3223388556 renders three native text layers with bundled fonts; Clock changed `-16:04-` to `-16:05-` across a real minute boundary and its canvas checksum changed from 1991876 to 1783452. Switching away released tracked GPU allocations to zero.
- Four newly admitted M3 scenes (3824537688, 3591035967, 3752434971, 3546736089) mounted in official Codex WebGL2 with `issues=[]`, no fallback/circuit, maximum observed estimated GPU 204.53 MiB and cache 511.1 MiB.
- 37 automated tests pass. The v0.8.0 local pool was 33 native / 32 experimental / 0 unsupported; v0.9 development applies the new particle-capacity budget below.

### Limits

- Audio playback and audio-reactive effects remain absent by design. Complex SceneScript, animated models, rope/trail particles, audio-reactive effects and unverified shader/effect graphs remain experimental. S3 extended effect families and remote subscription sync were not admitted without adequate stability evidence.

## 0.7.0 — 2026-12-19

### Added

- Full-window default for every wallpaper type: `fit: cover` is now the schema 3 default, and version 1–2 persisted contain/ambient defaults migrate once to cover. The live 5102×2160 ultrawide video now fills the 1707×1066 Codex window without black bars. Explicit `contain` remains available for complete portrait framing and ambient extension.
- Independent `shape:"quad"` rendering for verified direct-draw `lightshafts` configurations: linear edge-to-edge rays and the top-right corner fan. Geometry uses the orthogonal projection dimensions and the real Codex WebGL2 context; no screenshot, video transcode or external wallpaper runtime is involved.
- Full parent/child world transforms for images, shapes and sprite particles, with Wallpaper Engine angles interpreted in radians. Object and effect visibility resolve boolean values and `{user,value}` defaults, including project-provided overrides.
- Shader translation for HLSL `atan2`, RGBA texture-format combos and colored gradient sampling. The runtime paints an original 256×256 RGBA white-noise sheet and original iridescent, ice and fire gradient ramps for stock semantic roles.

### Device verification

- 3674480971: 2561×1599 real Codex WebGL2, one shape layer, no issues; rAF 240 FPS with 0 dropped. Independent shape contribution covered 4,366 pixels, 2,833 changed over time; 1280×720, 1600×900 and 1920×1080 output sizes all produced readback temporal differences.
- 3489495115: 2561×1599 real Codex WebGL2, one shape layer and 14 parented layers, no issues; rAF 240 FPS with 0 dropped. Shape contribution covered 661,545 pixels, 600,426 changed over time; 1280×720, 1600×900, 1920×1080, 960×720 and 720×1280 all produced readback temporal differences.
- Regression scene 3473549081 (34-pass FBO chain, three parented layers) remained at 240 FPS with no renderer errors. Local compatibility totals are 27 native, 38 experimental, 0 unsupported.
- 27 automated tests pass with system Node; the packaged runtime and public archive are checked during release.

### Compatibility

- Video original-file playback, Web isolated Chromium execution, Native Glass, five-minute rotation, custom lists, full warmup and launcher/guard/shortcut behavior remain in place. Existing v0.2.0–v0.6.2 tags and releases are preserved.

## 0.6.2 — 2026-12-19

### Added

- Smart complete-screen fit for strongly mismatched Scene orientations: the original portrait/landscape layer remains fully visible at its correct aspect ratio, while the same Scene texture supplies a cached, separable Gaussian ambient extension that fills the uncovered sides. A 5.5% UV edge feather blends the complete foreground into the extension without cropping or stretching.
- Projection now uses the final device-pixel canvas size before preparing layers, and layer vertices are recomputed on resize. This fixes the initial 300×150 projection bias; 3032020481 now renders at its true 2160×3840 aspect ratio on 1977×1262.
- Normal same-orientation desktop Scenes bypass the ambient layer and feather completely, use native full-screen projection and keep their Scene effects focused.

### Pointer scene verification

- On 3656628849, effective fit was `cover` with `ambientBackdrop=false`. A single pointer move produced a nonzero persistent force field within 16 ms readback latency.
- During a ~1.33 s continuous path, pointer ticks advanced 79 times (~59.3 Hz) while rendered callbacks stayed at 456–472 FPS. Force sum rose from a residual 2.93M to 29.66M and all 167,424 pixels of `_rt_EightBuffer2` became nonzero; canvas capture shows refraction across the face, hair and hands.
- 25 automated tests pass with system Node and the packaged Node.js 22.23.1. Public v0.6.2 archive is re-downloaded and checked against local, checksum and GitHub digest.

### Compatibility

- Video, Web, Native Glass, 300-second random/sequential rotation, custom playlists, full warmup, cursorripple's verified 60 Hz feedback cadence, launcher/guard and opt-in shortcut installation remain unchanged.
- Config schema remains 2 and existing v0.6.1 `contain`/`cover` choices are preserved. Public v0.2.0–v0.6.1 tags and releases remain unchanged.

## 0.6.1 — 2026-12-19

### Fixed

- Scene wallpapers now default to Wallpaper Engine-style complete-screen fit (`fit: contain`) instead of center-cropping with `cover`. The portrait 3032020481 sample (2160×3840) keeps its full head-to-hem composition on the 1977×1262 main window; the old mode showed only the torso.
- Config schema 2 migrates the implicit v1 `cover` default to `contain` while preserving rotation, playlist, fade and glass settings. Explicit `cover` remains available. The management panel now offers “适应屏幕 / 铺满裁剪”, and changing it remounts the active Scene without restarting the service.
- Native cursor feedback now samples pointer delta, click edges and persistent water simulation at 60 Hz, matching the installed Wallpaper Engine Scene rate, while rendering continues at 235–240 FPS. Rendering at 240 Hz no longer turns continuous mouse motion into tiny per-frame deltas with an excessive per-frame decay floor.

### Validation

- Identical 81-point / ~1.27 s continuous pointer trajectory: v0.6.0 peaked at 8,548,121 force units at 494 ms and collapsed to 697 by the end of motion; v0.6.1 rose to 18,714,516 during motion, 19,174,310 at 350 ms after stopping and 12,693,486 after 1.25 s. Measured pointer steps were 60.2 Hz (16.6 ms) while canvas callbacks remained about 239 FPS.
- `nezuko for vertical` contain screenshot preserves the whole character; the cover comparison crops the head as reported. Runtime option and vertex projection switched live between modes with `issues=[]`.
- 25 automated tests pass with system Node and the packaged Node.js 22.23.1. Public v0.6.1 archive is re-downloaded and hash-checked against local, checksum and GitHub digest.

### Compatibility

- Video, Web, Native Glass, 300-second random/sequential rotation, custom playlist, full-video warmup, Scene effect families, launcher/guard and explicit `Install.cmd` shortcut consent remain unchanged.
- Config schema advances from 1 to 2 only for the display-fit migration. Public v0.2.0–v0.6.0 tags and release assets remain unchanged.

## 0.6.0 — 2026-12-19

### Added

- Native interactive `cursorripple` support in the original WebGL2 Scene runtime: frame delta, normalized current/previous pointer coordinates, held/pressed pointer state, identity effect texture projection, persistent named RGBA8 feedback targets and sampler-index bindings. Pointer listeners are passive and live only for the active Scene player.
- Exact capability policy for the verified cursor-ripple pass graph and combos. 3656628849 “守岸人” is now eligible; masked, shaded, non-perspective, resized or rebound variants remain explicitly experimental.
- `Install.cmd`, a one-click opt-in wrapper around the existing user-level shortcut installer. It is never run automatically by downloading or extracting the release archive.

### Validation

- Real Codex WebGL2 compiled and ran 8 effect passes (3 cursorripple + 5 godrays) for 3656628849 at roughly 215–240 rAF callbacks per second with `issues=[]`.
- At rest both fit-512 feedback targets read back zero. An injected pointer path raised `_rt_EightBuffer2` to 111,011 nonzero bytes / 52,992 nonzero pixels with peak 234/255; 180 ms later it still held 144,116 nonzero bytes / 74,986 nonzero pixels. Canvas capture showed visible refraction around the face and eye, and a stationary click pulse produced a nonzero force field that decayed.
- The local matrix moves from 24 native / 41 experimental to 25 native / 40 experimental: Video 13, Scene 9, Web 3. 24 automated tests pass with system Node and the packaged runtime.

### Compatibility

- Video raw-file playback, Native Glass, 5-minute random/sequential rotation, custom playlists, whole-playlist video warmup, Scene/Web preloading, pause/resume and cleanup semantics are unchanged.
- Runtime and package versions are reported as 0.6.0. Public v0.2.0–v0.5.0 tags and release assets remain unchanged.

## 0.5.0 — 2026-12-19

### Added

- LiveWall-owned Codex launcher and session guard (`scripts/start.ps1`, `scripts/codex-guard.ps1`) for the official Microsoft Store Codex executable. The ordinary-looking Codex desktop shortcut can start the verified loopback debugging session without Codex++ or protected-app modification.
- Guard policy detects normal Codex instances launched without the LiveWall port. With no managed session it starts the official executable with LiveWall's persistent profile, waits for the loopback endpoint, closes only the plain duplicate, and focuses the managed window. If a managed session already exists it rejects duplicate plain windows and restores the managed window to foreground.
- Shortcut installer option `-TakeOverCodexIcon` backs up the existing desktop `ChatGPT.lnk`, reuses the official Codex icon, creates a user Start-menu Codex launcher, and updates LiveWall's own desktop/startup shortcuts. `-RestartService` applies the upgrade atomically.
- `Stop.cmd` now stops the guard before shutting down the controller, preventing a stopped LiveWall session from being relaunched by the monitor.
- Launcher policy tests cover idle, explicit launch, normal-entry takeover, duplicate takeover and focus-existing paths; independence checks assert that launcher scripts contain no Codex++ references.

### Compatibility

- `warmAllVideos=true`, 300-second random rotation and config schema remain unchanged. Runtime version is reported as 0.5.0 by controller, Scene, Web, client and UI.
- Existing v0.4.0 Scene/Web/Video capability matrix is unchanged: 24 native (Video 13, Scene 8, Web 3), 41 experimental Scene.
- 23 automated tests pass. Public v0.2.0, v0.3.0 and v0.4.0 tags/assets remain unchanged.

## 0.4.0 — 2026-12-19

### Added

- Original Scene shader compatibility compiler in `src/scene-shader.mjs`: metadata-driven combos, C-style conditional preprocessing, include whitelist, GLSL ES 3.00 stage translation, row-vector `mul`, implicit float promotion with integer array/loop preservation, perspective/blending/blur helpers, and a recursive-descent expression parser that does not use `eval` under Codex CSP.
- Local Scene effect chains backed by full-size RGBA8 ping-pong targets with time, resolution, constants, masks and stock-default procedural noise/cloud density. Validated families: `waterripple`, `foliagesway`, `clouds`, `opacity`, `waterwaves`, `pulse`, `tint`, `shake`, `iris`, `swing`, `twirl`.
- Multi-pass FBO support for named targets, `previous` and sampler-index bindings, half/quarter resolution RGBA targets, fixed R8 storage, cross-frame persistence and complete cleanup. Validated families: `godrays`, `shine`, `glitter`, `localcontrast`, `lightshafts`.
- Built-in `models/util/fullscreenlayer.json` post-processing via a flipped WebGL2 blit snapshot, so previous scene layers feed shine and local-contrast effects in the correct logical orientation.
- Renderer runtime build marker and controller hot-upgrade; Scene status now reports effect layer/pass counts. Compatibility matrix generator `scripts/report-compatibility.mjs`.

### Quality and coverage

- Local inventory remains 13 Video, 49 Scene, 3 Web. Native eligible rises from 20 to 24: Video 13, Scene 8, Web 3. Experimental Scene drops from 45 to 41.
- New native Scene projects: 3815666789 (2 passes), 3123908089 (2 layers / 4 passes plus particles), 3473549081 (9 effect layers / 34 passes incl. FBO post-processing), 3575419723 (18 passes incl. R8 glitter, godrays and local contrast). Both original and new native pools remain eligible.
- Real Codex WebGL2 checks: ~234–240 callback FPS across final runs, `issues=[]`; readback at multiple times showed 90.4%, 96.5%, 99.5% and 83.9% changed whole-frame pixels respectively. Screenshots were inspected; callback throughput is not presented as display refresh rate or pixel-identical output to the proprietary engine.
- `cursorripple` remains experimental until pointer projection and interaction are implemented and verified. Text/fonts, SceneScript, animated models, rope/trail particles, audio reaction and unverified effect families remain explicitly unsupported.
- 20 automated tests pass. The v0.3.0 public release assets remain unchanged.

### Compatibility

- Video, Native Glass, unified scheduling, media warmup and Web behavior from v0.3.0 are retained. Config schema remains version 1.
- No npm dependencies, third-party wallpaper engine runtime, copied shaders/assets, screenshots or downscaled fallback were added.

## 0.3.0 — 2026-12-19

### Added

- Independent browser-side WebGL2 Scene runtime for PKGV packages, TEX textures, generic image passes and animated CPU sprite particles, rendered directly in the official Codex renderer at native window pixel size.
- Isolated Chromium Web wallpaper backend using sandboxed blob iframes, local script injection, virtual HTTPS asset interception with local Range responses, silent autoplay through the author's Play control, and complete session cleanup.
- Unified Video / Scene / Web library, mixed sequential/random rotation, manual switching, cross-backend opacity handoff, pause/resume and preloading. Native Scene packages are retained in memory; Video keeps whole-playlist blob warmup; Web preloads only the next item.
- New management panel with type filters, native/experimental readiness, backend and quality readouts, blocker explanations, type-specific metadata and larger-resolution reporting.
- 16 automated tests, public compatibility matrix, research brief and architecture documentation.

### Quality and coverage

- Local inventory: 13 Video, 49 Scene, 3 Web. Native eligible: Video 13, Scene 4, Web 3. Experimental Scene: 45, disabled by default with explicit blockers.
- Live validation passed for all four native Scene projects (including three with real particle motion) and all three Web projects (Canvas2D particles, two-video handoff, and a full local-script music-video player). Video 4K regression remained around 54–60 FPS in the automated readout.
- No screenshots, pre-rendered clips, low-frame-rate transcodes or third-party wallpaper runtime are used as substitutes. Scene HLSL/FBO effects, SceneScript, text, animated models, rope/trail particles and audio-reactive effects remain explicitly unsupported.

### Compatibility

- Video 0.2.0 capabilities and Native Glass behavior are retained.
- Existing settings migrate without new required fields. The optional per-type filters are client-side; config schema remains version 1.

## 0.2.0

- Self-contained Native Glass, original direct Video playback with motion-preserving crossfades, whole-playlist prebuffering and portable Node 22.23.1 package.
