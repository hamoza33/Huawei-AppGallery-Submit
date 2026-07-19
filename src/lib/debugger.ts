import { promises as fs } from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import AdmZip from "adm-zip";
import { prisma } from "./db";
import { parseApk } from "./apk-parser";
import { downloadHuaweiApk, validateHuaweiPublicAppUrl } from "./analysis-service";
import { createExternalApkToken } from "./external-apk-token";
import { getRuntimeCredentials } from "./credentials";
import { vmosClientFromEnv, type VmosCloudClient } from "./vmoscloud";

const DEBUG_DIR = process.env.DEBUG_STORE_DIR || path.join(process.cwd(), "uploads", "debugger");
const MAX_BYTES = 1024 * 1024 * 1024;
const CANDIDATE_RE = /"[a-z][0-9][a-z0-9]{8}"/g;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const execFileAsync = promisify(execFile);
const DEX_SCANNER_PYTHON = process.env.DEX_SCANNER_PYTHON || path.join(process.cwd(), ".venv", "dex-scanner", "bin", "python");
const DEX_SCANNER_SCRIPT = path.join(process.cwd(), "scripts", "scan-dex-ad-units.py");
const APKTOOL_JAR = process.env.APKTOOL_JAR || path.join(process.cwd(), ".tools", "apktool", "apktool.jar");
const APKTOOL_JAVA = process.env.APKTOOL_JAVA || path.join(process.cwd(), ".tools", "java21", "bin", "java");
const APKTOOL_QUOTED_RE = /"[a-z][0-9][a-z0-9]{8}"/g;

type AdUnits = Record<string, string>;

function candidates(text: string): string[] {
  return [...new Set(text.match(CANDIDATE_RE) ?? [])].slice(0, 500);
}

export function serializeDebugRun(row: { id: string; source: string; sourceUrl: string | null; filename: string; apkSize: bigint; packageName: string | null; status: string; mode: string; step: string | null; candidateIds: string[]; adUnits: unknown; logExcerpt: string | null; errorMessage: string | null; startedAt: Date | null; finishedAt: Date | null; createdAt: Date; updatedAt: Date }) {
  return { ...row, apkSize: row.apkSize.toString(), startedAt: row.startedAt?.toISOString() ?? null, finishedAt: row.finishedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

export async function createDebugRunFromFile(file: File, requestId: string, mode = "VMOS") {
  if (!file.name.toLowerCase().endsWith(".apk")) throw new Error("Only APK files are accepted.");
  if (file.size > MAX_BYTES) throw new Error("APK exceeds the 1 GB debugger limit.");
  const existing = await prisma.debugRun.findUnique({ where: { requestId } });
  if (existing) return existing;
  const id = `dbg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  const dir = path.join(DEBUG_DIR, id);
  await fs.mkdir(dir, { recursive: true });
  const apkPath = path.join(dir, "app.apk");
  const buf = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(apkPath, buf);
  return prisma.debugRun.create({ data: { id, requestId, source: "upload", mode, filename: path.basename(file.name), apkPath, apkSize: BigInt(buf.length) } });
}

export async function createDebugRunFromUrl(sourceUrl: string, requestId: string, mode = "VMOS") {
  const existing = await prisma.debugRun.findUnique({ where: { requestId } });
  if (existing) return existing;
  const parsed = validateHuaweiPublicAppUrl(sourceUrl);
  const id = `dbg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  const dir = path.join(DEBUG_DIR, id);
  const dl = await downloadHuaweiApk(parsed.appStoreId, dir);
  return prisma.debugRun.create({ data: { id, requestId, source: "appgallery", mode, sourceUrl: parsed.sourceUrl, filename: path.basename(dl.apkPath), apkPath: dl.apkPath, apkSize: BigInt(dl.size) } });
}

async function waitTask(client: VmosCloudClient, taskId: string | number | undefined, timeoutMs = 90_000) {
  if (taskId) await client.waitForPadTask(taskId, { timeoutMs });
}

async function resolvePad(client: VmosCloudClient) {
  const configured = (await getRuntimeCredentials()).vmosPadCode;
  if (configured) return configured;
  const pads = await client.listUserPads();
  if (!pads[0]) throw new Error("No VMOS Cloud pad is available.");
  return pads.find((pad) => pad.status === 1)?.padCode ?? pads[0].padCode;
}

async function waitInstalled(client: VmosCloudClient, padCode: string, packageName: string) {
  const until = Date.now() + 8 * 60_000;
  while (Date.now() < until) {
    const rows = await client.listInstalledApp([padCode]);
    if (rows.some((row) => row.apps?.some((app) => app.packageName === packageName))) return;
    await sleep(5000);
  }
  throw new Error(`VMOS did not install ${packageName}.`);
}

async function shell(client: VmosCloudClient, padCode: string, command: string): Promise<string> {
  const task = (await client.asyncCmd([padCode], command))[0];
  if (!task?.taskId) return "";
  await waitTask(client, task.taskId, 90_000);
  const detail = (await client.getPadTaskDetail([task.taskId]))[0];
  return detail?.taskResult ?? detail?.errorMsg ?? "";
}

function staticCandidateText(apkPath: string): string {
  const zip = new AdmZip(apkPath);
  return zip.getEntries().filter((entry) => !entry.isDirectory && /\.(dex|xml|json|txt|properties|js|so)$/i.test(entry.entryName) && entry.header.size <= 40 * 1024 * 1024).map((entry) => {
    try { return entry.getData().toString("latin1"); } catch { return ""; }
  }).join("\n");
}

async function scanDexAdUnits(apkPath: string): Promise<{ adUnits: AdUnits; evidence: unknown[] }> {
  const { stdout } = await execFileAsync(DEX_SCANNER_PYTHON, [DEX_SCANNER_SCRIPT, apkPath], {
    timeout: 10 * 60_000,
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, PYTHONUNBUFFERED: "1" },
  });
  const line = stdout.trim().split("\n").filter(Boolean).at(-1);
  if (!line) throw new Error("DEX scanner returned no result.");
  return JSON.parse(line) as { adUnits: AdUnits; evidence: unknown[] };
}

async function scanApktool(apkPath: string, runDir: string): Promise<{ matches: string[]; evidence: string }> {
  const outputDir = path.join(runDir, "apktool-decoded");
  await fs.rm(outputDir, { recursive: true, force: true });
  await execFileAsync(APKTOOL_JAVA, ["-jar", APKTOOL_JAR, "d", "--force", "--output", outputDir, apkPath], {
    timeout: 15 * 60_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  const found = new Set<string>();
  const evidence: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      const stat = await fs.stat(full);
      if (stat.size > 20 * 1024 * 1024) continue;
      let text: string;
      try { text = await fs.readFile(full, "utf8"); } catch { continue; }
      const lines = text.split(/\r?\n/);
      for (let index = 0; index < lines.length; index++) {
        const matches = lines[index].match(APKTOOL_QUOTED_RE);
        if (!matches) continue;
        for (const quoted of matches) found.add(quoted);
        if (evidence.length < 500) evidence.push(`${path.relative(outputDir, full)}:${index + 1}: ${lines[index].trim()}`);
      }
    }
  }
  await walk(outputDir);
  return { matches: [...found].sort(), evidence: evidence.join("\n") };
}

export async function processNextDebugRun(): Promise<boolean> {
  const queued = await prisma.debugRun.findFirst({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" } });
  if (!queued) return false;
  const claimed = await prisma.debugRun.updateMany({ where: { id: queued.id, status: "QUEUED" }, data: { status: "RUNNING", step: "parse-apk", startedAt: new Date(), errorMessage: null } });
  if (!claimed.count) return true;
  let packageName: string | null = null;
  let client: VmosCloudClient | null = null;
  let padCode: string | null = null;
  try {
    const parsed = await parseApk(queued.apkPath, path.dirname(queued.apkPath));
    packageName = parsed.packageName;
    if (queued.mode === "APKTOOL") {
      await prisma.debugRun.update({ where: { id: queued.id }, data: { packageName, step: "apktool-decompile" } });
      const result = await scanApktool(queued.apkPath, path.dirname(queued.apkPath));
      await prisma.debugRun.update({ where: { id: queued.id }, data: { status: "SUCCEEDED", step: "completed", candidateIds: result.matches, logExcerpt: result.evidence.slice(0, 50_000), finishedAt: new Date() } });
      return true;
    }
    if (queued.mode === "DEX") {
      await prisma.debugRun.update({ where: { id: queued.id }, data: { packageName, step: "scan-dex-files" } });
      const result = await scanDexAdUnits(queued.apkPath);
      const formatted = Object.entries(result.adUnits).map(([label, id]) => `${label}: ${id}`).join("\n");
      await prisma.debugRun.update({ where: { id: queued.id }, data: { status: "SUCCEEDED", step: "completed", adUnits: result.adUnits, candidateIds: Object.values(result.adUnits), logExcerpt: formatted, finishedAt: new Date() } });
      return true;
    }
    await prisma.debugRun.update({ where: { id: queued.id }, data: { packageName, step: "install-vmos" } });
    client = await vmosClientFromEnv();
    if (!client) throw new Error("VMOS credentials are not configured.");
    padCode = await resolvePad(client);
    const baseUrl = process.env.APP_PUBLIC_URL ?? process.env.NEXT_PUBLIC_APP_URL;
    if (!baseUrl) throw new Error("APP_PUBLIC_URL is not configured.");
    const token = createExternalApkToken(`debug:${queued.id}`, 30 * 60);
    const apkUrl = `${baseUrl.replace(/\/+$/, "")}/api/debugger/${queued.id}/apk?expires=${token.expires}&token=${encodeURIComponent(token.token)}`;
    const install = await client.installApp([padCode], apkUrl, { packageName, fileName: `${packageName}.apk`, autoInstall: 1, isAuthorization: false });
    if (!install[0]?.taskId) throw new Error("VMOS did not accept the install request.");
    await waitInstalled(client, padCode, packageName);
    await prisma.debugRun.update({ where: { id: queued.id }, data: { step: "launch-and-interact" } });
    await shell(client, padCode, "logcat -c");
    await waitTask(client, (await client.startApp([padCode], packageName))[0]?.taskId);
    await sleep(20_000);
    // Try the lower-center graphical Play control first, followed by common
    // native/canvas action positions while the app runs for at least one minute.
    const points = [[540,1430],[540,1130],[540,960],[540,1560],[820,960],[260,960],[540,760]];
    const started = Date.now();
    let cursor = 0;
    while (Date.now() - started < 60_000) {
      const [x, y] = points[cursor++ % points.length];
      await shell(client, padCode, `input tap ${x} ${y}`);
      await sleep(10_000);
    }
    await prisma.debugRun.update({ where: { id: queued.id }, data: { step: "scan-ids" } });
    const runtime = await shell(client, padCode, "logcat -d -v threadtime -t 12000");
    const staticText = staticCandidateText(queued.apkPath);
    const found = [...new Set([...candidates(runtime), ...candidates(staticText)])].slice(0, 500);
    const relevant = runtime.split("\n").filter((line) => /ad|slot|unit|placement|reward|interstitial|banner|openalliance|pps/i.test(line)).slice(-200).join("\n");
    await prisma.debugRun.update({ where: { id: queued.id }, data: { status: "SUCCEEDED", step: "completed", candidateIds: found, logExcerpt: relevant.slice(0, 50_000), finishedAt: new Date() } });
  } catch (error) {
    await prisma.debugRun.update({ where: { id: queued.id }, data: { status: "FAILED", step: "failed", errorMessage: error instanceof Error ? error.message : "Debugger failed", finishedAt: new Date() } });
  } finally {
    if (client && padCode && packageName) {
      await client.stopApp([padCode], packageName).catch(() => {});
      await client.uninstallApp([padCode], packageName).catch(() => {});
    }
    if (queued.mode === "APKTOOL") {
      // Apktool runs are intentionally ephemeral: retain DB history/results,
      // but remove both the source APK and all decompiled output on success or failure.
      await fs.rm(path.dirname(queued.apkPath), { recursive: true, force: true }).catch(() => {});
    }
  }
  return true;
}
