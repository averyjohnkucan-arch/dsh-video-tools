# DSH compatibility

## 0.5.8

All 50 tests passed on Linux x64 with Node 24.22.3 and DSH 0.2.2-rc.5. They cover empty and saved model settings, tool registration, request routing, cancellation, and FFmpeg encoding and playback validation. Rendering tests use controlled workers and do not qualify a specific checkpoint's image quality.

## 0.5.1

Reviewed on November 14, 2026 against DSH **0.2.2-rc.1**, Cordis **4.1.0** and Schemastery **3.19.0**. Dependency declarations and lockfiles target the current host instead of pulling in the older DSH/Cordis API generation.

Updated host constraints and made the scheduler test dependency resolve from an explicit root, sibling checkout or installed package instead of a fixed home-directory path. Real FFmpeg output, fallback and scheduler tests pass.

DSH 0.2.2 declares Node 24.9 or newer. Compatibility checks cover the existing Node 22.22 installation as well as an isolated Node 24 runtime; the user’s system runtime was not changed. CI uses Node 24. Model servers, CUDA kernels and optional large model downloads are outside this source/API compatibility check; request serialization and scheduler tests use controlled local fixtures where appropriate.

The GitHub update does not replace an already-installed plugin automatically. Update the plugin through DSH to use this release, preserving its saved settings and model profiles.
