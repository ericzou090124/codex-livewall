# Changelog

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
