// VMOS Cloud screenshot orchestration:
//   1. Install the APK on the user's pre-provisioned VMOS pad
//      (padCode from env, or auto-detected from userPadList)
//   2. Launch the main activity
//   3. Capture N preview frames (with swipes between to walk the UI)
//   4. Stop + uninstall the APK so we leave the device clean
//
// The APK must be reachable from VMOS Cloud's network. We expose it from
// this app at /api/uploads/[id]/apk and pass the public URL through
// APP_PUBLIC_URL (or NEXT_PUBLIC_APP_URL).
import { promises as fs } from "fs";
import path from "path";
import sharp from "sharp";
import { createWorker, PSM, type Worker } from "tesseract.js";
import { vmosClientFromEnv, VmosCloudClient, VmosCloudError } from "./vmoscloud";
import type { GeneratedScreenshot } from "./screenshots";
import { getRuntimeCredentials } from "./credentials";
import { createExternalApkToken } from "./external-apk-token";

const W = 1080;
const H = 1920;

function getPublicAppUrl(): string | null {
  return process.env.APP_PUBLIC_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? null;
}

async function getPadCodeFromEnv(): Promise<string | null> {
  return (await getRuntimeCredentials()).vmosPadCode;
}

async function resolvePadCode(client: VmosCloudClient): Promise<string> {
  const fromEnv = await getPadCodeFromEnv();
  if (fromEnv) return fromEnv;
  const pads = await client.listUserPads();
  if (pads.length === 0) {
    throw new VmosCloudError(
      "No VMOS pads found on this account. Provision a pad in the VMOS console or set VMOSCLOUD_PAD_CODE.",
    );
  }
  // Prefer an online, non-trial pad
  const preferred = pads.find((p) => p.status === 1) ?? pads[0];
  return preferred.padCode;
}

async function waitForInstalledPackage(
  client: VmosCloudClient,
  padCode: string,
  packageName: string,
  timeoutMs = 90_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const results = await client.listInstalledApp([padCode]);
    const installed = results.some((result) =>
      result.apps?.some((app) => app.packageName === packageName && (app.appState === undefined || app.appState === 0)),
    );
    if (installed) return;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new VmosCloudError(`VMOS did not install the requested package ${packageName}`);
}

function normalizedPixelDelta(a: Buffer, b: Buffer): number {
  const length = Math.min(a.length, b.length);
  if (length === 0) return 1;
  let total = 0;
  for (let i = 0; i < length; i++) total += Math.abs(a[i] - b[i]);
  return total / (length * 255);
}

async function areNearDuplicates(firstPath: string, secondPath: string): Promise<boolean> {
  const [first, second] = await Promise.all([
    sharp(firstPath).resize(180, 320, { fit: "fill" }).greyscale().raw().toBuffer(),
    sharp(secondPath).resize(180, 320, { fit: "fill" }).greyscale().raw().toBuffer(),
  ]);
  return normalizedPixelDelta(first, second) < 0.012;
}

const ACTION_WORDS = /^(play|start|continue|next|skip|allow|accept|ok|yes|enter|begin|go|level|select|close|later|no thanks)$/i;

async function detectActionPoint(worker: Worker, imagePath: string): Promise<[number, number] | null> {
  const recognized = await worker.recognize(
    imagePath,
    {},
    { blocks: true, text: true, tsv: true },
  );
  const words = recognized.data.blocks
    ?.flatMap((block) => block.paragraphs)
    .flatMap((paragraph) => paragraph.lines)
    .flatMap((line) => line.words) ?? [];
  const candidate = words
    .filter((word) => word.confidence >= 40 && ACTION_WORDS.test(word.text.trim()))
    .sort((a, b) => b.confidence - a.confidence)[0];
  if (!candidate) return null;
  return [
    Math.round((candidate.bbox.x0 + candidate.bbox.x1) / 2),
    Math.round((candidate.bbox.y0 + candidate.bbox.y1) / 2),
  ];
}

async function fetchAndNormalize(
  url: string,
  outPath: string,
): Promise<GeneratedScreenshot | null> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  try {
    const resized = await sharp(buf)
      .resize(W, H, { fit: "cover", position: "centre" })
      .png()
      .toBuffer();
    await fs.writeFile(outPath, resized);
    return { path: outPath, width: W, height: H, source: "emulator" };
  } catch {
    return null;
  }
}

export interface VmosScreenshotsOpts {
  uploadId: string;
  packageName: string;
  outDir: string;
  count?: number;
  startupDelayMs?: number;
  betweenFramesMs?: number;
}

export async function runVmosCloudScreenshots(
  opts: VmosScreenshotsOpts,
): Promise<GeneratedScreenshot[]> {
  const client = await vmosClientFromEnv();
  if (!client) throw new VmosCloudError("VMOS credentials not set");

  const padCode = await resolvePadCode(client);
  const baseUrl = getPublicAppUrl();
  if (!baseUrl) {
    throw new VmosCloudError(
      "APP_PUBLIC_URL not set; cannot expose APK to VMOS Cloud",
    );
  }

  const signed = createExternalApkToken(opts.uploadId);
  const apkUrl = `${baseUrl.replace(/\/+$/, "")}/api/uploads/${opts.uploadId}/apk?expires=${signed.expires}&token=${encodeURIComponent(signed.token)}`;
  await fs.mkdir(opts.outDir, { recursive: true });

  // 1. Install (uploadFileV3 with autoInstall=1)
  const installResults = await client.installApp([padCode], apkUrl, {
    packageName: opts.packageName,
    fileName: `${opts.packageName}.apk`,
    autoInstall: 1,
    isAuthorization: false,
  });
  const installTaskId = installResults[0]?.taskId;
  if (!installTaskId) {
    throw new VmosCloudError("VMOS did not return an install task ID");
  }
  // VMOS file-task status can remain EXECUTING after auto-install has already
  // completed. The authoritative readiness check is the installed-app list.
  // Verify the exact requested package before launching or capturing anything.
  await waitForInstalledPackage(client, padCode, opts.packageName, 8 * 60 * 1000);

  try {
    // 2. Launch. Do not capture anything unless VMOS accepts the launch request.
    const launchResults = await client.startApp([padCode], opts.packageName);
    const launchTaskId = launchResults[0]?.taskId;
    if (launchTaskId) await client.waitForPadTask(launchTaskId, { timeoutMs: 90_000 });
    await new Promise((r) => setTimeout(r, opts.startupDelayMs ?? 45_000));
    // Some Cocos games draw their title scene before enabling the graphical
    // Play control. Give that scene a full 20 seconds before first interaction.
    await new Promise((r) => setTimeout(r, 20_000));

    // 3. Capture frames. CRITICAL: take a FRESH /screenshot each frame so every
    //    capture reflects the *current* on-screen state. (The long-preview URL is
    //    a live stream endpoint that returns the same opening frame when fetched
    //    repeatedly — that was the "all screenshots look the same" bug.)
    //    Between captures we navigate the UI with varied gestures + dwell time so
    //    successive frames show different stages of the app.
    const count = opts.count ?? 5;
    const results: GeneratedScreenshot[] = [];
    const dwell = opts.betweenFramesMs ?? 20_000;
    const ocrWorker = await createWorker("eng");
    await ocrWorker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });

    // Start with conservative taps and then try a small grid of likely primary
    // controls. The grid is app-agnostic but remains inside the content area.
    const navigationPoints: Array<[number, number]> = [
      [W / 2, 1430],
      [W / 2, 1130],
      [W / 2, H / 2],
      [W / 2, H - 360],
      [W / 2, 760],
      [W - 240, H / 2],
      [240, H / 2],
      [W / 2, 520],
    ];

    for (let i = 0; i < count; i++) {
      let frameUrl: string | null = null;
      try {
        const shots = await client.screenshot([padCode], {
          rotation: 0,
          resolutionWidth: W,
          resolutionHeight: H,
          definition: 90,
        });
        frameUrl = shots[0]?.accessUrl ?? shots[0]?.url ?? null;
      } catch (err) {
        console.warn(`VMOS screenshot ${i + 1} failed:`, err);
      }
      if (frameUrl) {
        const outPath = path.join(opts.outDir, `vmos-${i + 1}.png`);
        const shot = await fetchAndNormalize(frameUrl, outPath);
        if (shot) results.push(shot);
      }
      // Navigate to a different stage before the next capture.
      if (i < count - 1) {
        try {
          const foregroundResults = await client.startApp([padCode], opts.packageName);
          const foregroundTaskId = foregroundResults[0]?.taskId;
          if (foregroundTaskId) await client.waitForPadTask(foregroundTaskId, { timeoutMs: 60_000 });

          // If the last two captures are effectively unchanged, advance through
          // additional likely controls rather than repeatedly tapping one spot.
          const repeated = results.length >= 2 && await areNearDuplicates(
            results[results.length - 1].path,
            results[results.length - 2].path,
          );
          const currentFrame = results[results.length - 1]?.path;
          const ocrPoint = currentFrame ? await detectActionPoint(ocrWorker, currentFrame).catch(() => null) : null;
          const pointIndex = repeated ? Math.min(i + 1, navigationPoints.length - 1) : i;
          const [x, y] = ocrPoint ?? navigationPoints[pointIndex % navigationPoints.length];
          // VMOS simulateTouch reports success on this pad without delivering
          // the event to full-screen Cocos games. Its shell channel is more
          // reliable and still requires no SDK inside the APK.
          const touchResults = await client.asyncCmd([padCode], `input tap ${Math.round(x)} ${Math.round(y)}`);
          const touchTaskId = touchResults[0]?.taskId;
          if (touchTaskId) await client.waitForPadTask(touchTaskId, { timeoutMs: 60_000 });
        } catch {
          /* non-fatal — best-effort navigation */
        }
        await new Promise((r) => setTimeout(r, dwell));
      }
    }
    await ocrWorker.terminate();
    return results;
  } finally {
    // 4. Cleanup
    try {
      await client.stopApp([padCode], opts.packageName);
    } catch {
      /* ignore */
    }
    try {
      await client.uninstallApp([padCode], opts.packageName);
    } catch {
      /* ignore */
    }
  }
}
