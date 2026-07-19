# VMOS Automation Investigation

## Findings

- The current code already uses the documented VMOS Cloud OpenAPI shape: signed JSON POST requests to `https://api.vmoscloud.com`, pad discovery, APK upload/install, app start/stop/uninstall, touch simulation, and screenshot capture.
- VMOS exposes task-oriented device operations rather than a browser-like automation session. Installation and screenshots require polling task status and handling partial failure, timeout, offline pad, and queued states.
- The screenshot flow must make the APK reachable from VMOS Cloud. This repo currently does that through a public app URL pointing to an ID-based APK route.
- The API surface seen in repo docs/code supports coarse device input (`tap`, `swipe`) plus fresh screenshot capture. I did not find evidence for an unsupported high-level UI selector API, DOM inspector, accessibility-tree API, OCR API, or Playwright/Appium-compatible protocol.
- Generated screenshots should therefore be treated as best-effort visual captures unless the app itself exposes deterministic deep links, test modes, or scripted navigation entry points.

## Recommended Architecture

1. Keep VMOS Cloud as a worker-driven adapter, not a synchronous dashboard request. Queue jobs with requested package, pad, frame count, and navigation recipe.
2. Store a per-job state machine in Postgres: `QUEUED`, `INSTALLING`, `LAUNCHING`, `NAVIGATING`, `CAPTURING`, `CLEANING_UP`, `SUCCEEDED`, `FAILED`.
3. Use stable file serving for APK input and screenshot output. Expose only unguessable ID routes, stream files with size/content-type checks, and keep cleanup separate from metadata retention.
4. Model navigation as recipes made from supported primitives: startup wait, tap coordinates, swipe coordinates, dwell time, screenshot capture, optional retry.
5. Add an optional app-side automation contract for higher reliability: special launch extras/deep links, seeded demo data, onboarding bypass, and deterministic screen routes.
6. Add visual quality gates after capture: dimensions, blank-screen detection, duplicate-frame detection, and optional AI/OCR review for marketing text and uniqueness.

## Implementation Notes

- Do not design around undocumented VMOS capabilities. If selector-level automation becomes necessary, add it through an app-side test harness or a separate Android automation stack only after verifying VMOS supports the required transport.
- Keep cleanup in the existing worker loop so failed runs still uninstall apps and stale binaries are removed without deleting durable job metadata.
- Prefer small pad pools with explicit locking if multiple screenshot jobs run concurrently; one pad should not receive overlapping install/navigation commands.
