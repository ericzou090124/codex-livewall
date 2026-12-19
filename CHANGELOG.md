# Changelog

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
