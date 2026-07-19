import { promises as fs, createWriteStream } from "fs";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { prisma } from "./db";
import { analyzeApk, type ApkAnalysis as ApkAnalysisResult } from "./apk-analyzer";
import { parseAppGalleryUrl } from "./appgallery";

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads");
const MAX_ANALYSIS_APK_BYTES = Number(process.env.ANALYZER_MAX_APK_BYTES || 1024 * 1024 * 1024);
const DOWNLOAD_TIMEOUT_MS = Number(process.env.ANALYZER_DOWNLOAD_TIMEOUT_MS || 5 * 60 * 1000);
const MAX_REDIRECTS = 5;

const HUAWEI_HOST_ALLOWLIST = new Set([
  "appgallery.huawei.com",
  "appgallery.cloud.huawei.com",
  "web-drcn.hispace.dbankcloud.cn",
  "appdlc-drcn.dbankcdn.com",
  "appdlc-dre.dbankcdn.com",
  "appdlc-dra.dbankcdn.com",
  "appdlc-drru.dbankcdn.com",
]);

const HUAWEI_HOST_SUFFIXES = [".dbankcloud.cn", ".dbankcloud.com", ".dbankcdn.com"];
const BROWSER_UA =
  "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36";

function isAllowedHuaweiHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return HUAWEI_HOST_ALLOWLIST.has(host) || HUAWEI_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function validateHuaweiPublicAppUrl(input: string): { sourceUrl: string; appStoreId: string } {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Enter a Huawei AppGallery public link.");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Enter a full Huawei AppGallery URL, not a raw C-id.");
  }
  if (url.protocol !== "https:") throw new Error("Only HTTPS AppGallery links are accepted.");
  if (!isAllowedHuaweiHost(url.hostname)) throw new Error("Only Huawei AppGallery public links are accepted.");
  const { appStoreId } = parseAppGalleryUrl(url.toString());
  if (!appStoreId) throw new Error("Could not find an AppGallery C-id in the link.");
  return { sourceUrl: url.toString(), appStoreId };
}

function safeFileName(name: string): string {
  const base = path.basename(name).replace(/[^a-z0-9._-]+/gi, "-");
  return base.toLowerCase().endsWith(".apk") ? base : `${base || "app"}.apk`;
}

async function fetchWithConstrainedRedirects(url: string, init: RequestInit, remaining = MAX_REDIRECTS): Promise<Response> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !isAllowedHuaweiHost(parsed.hostname)) {
    throw new Error("Blocked unsafe AppGallery redirect target.");
  }
  const res = await fetch(parsed, { ...init, redirect: "manual" });
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    if (remaining <= 0) throw new Error("Too many AppGallery redirects.");
    const location = res.headers.get("location");
    if (!location) throw new Error("AppGallery redirect did not include a location.");
    await res.body?.cancel().catch(() => {});
    return fetchWithConstrainedRedirects(new URL(location, parsed).toString(), init, remaining - 1);
  }
  return res;
}

export async function downloadHuaweiApk(appStoreId: string, destDir: string): Promise<{ apkPath: string; size: number; finalUrl: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  let tmpPath: string | null = null;
  try {
    const res = await fetchWithConstrainedRedirects(`https://appgallery.cloud.huawei.com/appdl/${encodeURIComponent(appStoreId)}`, {
      headers: { "User-Agent": BROWSER_UA, Accept: "application/vnd.android.package-archive,application/octet-stream,*/*" },
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw new Error(`AppGallery download failed: HTTP ${res.status}`);
    const contentLength = Number(res.headers.get("content-length") || 0);
    if (contentLength > MAX_ANALYSIS_APK_BYTES) throw new Error("APK is larger than the analyzer size limit.");
    const finalUrl = res.url;
    const final = new URL(finalUrl);
    if (!isAllowedHuaweiHost(final.hostname)) throw new Error("Blocked unsafe AppGallery final URL.");
    const fileName = safeFileName(decodeURIComponent(final.pathname.split("/").pop() || `${appStoreId}.apk`));
    await fs.mkdir(destDir, { recursive: true });
    tmpPath = path.join(destDir, `${fileName}.part`);
    const apkPath = path.join(destDir, fileName);
    let written = 0;
    const limiter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        written += chunk.byteLength;
        if (written > MAX_ANALYSIS_APK_BYTES) throw new Error("APK is larger than the analyzer size limit.");
        controller.enqueue(chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body.pipeThrough(limiter) as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(tmpPath));
    await fs.rename(tmpPath, apkPath);
    tmpPath = null;
    return { apkPath, size: written, finalUrl };
  } catch (err) {
    if ((err as Error).name === "AbortError") throw new Error("AppGallery download timed out.");
    throw err;
  } finally {
    clearTimeout(timeout);
    if (tmpPath) await fs.rm(tmpPath, { force: true }).catch(() => {});
  }
}

export function formatAnalysisResponse(row: {
  id: string;
  source: string;
  sourceUrl: string | null;
  appStoreId: string | null;
  filename: string;
  apkPath: string | null;
  apkSize: bigint | null;
  apkDeletedAt: Date | null;
  status: string;
  errorMessage: string | null;
  packageName: string | null;
  versionName: string | null;
  versionCode: number | null;
  minSdkVersion: number | null;
  targetSdkVersion: number | null;
  label: string | null;
  permissions: string[];
  sdks: unknown;
  details: unknown;
  createdAt: Date;
}) {
  const details = (row.details && typeof row.details === "object" ? row.details : {}) as Record<string, unknown>;
  return {
    id: row.id,
    source: row.source,
    sourceUrl: row.sourceUrl,
    appStoreId: row.appStoreId,
    filename: row.filename,
    apkSize: row.apkSize ? row.apkSize.toString() : null,
    apkDeletedAt: row.apkDeletedAt?.toISOString() ?? null,
    status: row.status,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    apk: {
      packageName: row.packageName,
      versionName: row.versionName,
      versionCode: row.versionCode,
      minSdkVersion: row.minSdkVersion,
      targetSdkVersion: row.targetSdkVersion,
      label: row.label,
      permissions: row.permissions,
    },
    sdks: Array.isArray(row.sdks) ? row.sdks : [],
    fileCount: typeof details.fileCount === "number" ? details.fileCount : null,
    dexCount: typeof details.dexCount === "number" ? details.dexCount : null,
    nativeAbis: Array.isArray(details.nativeAbis) ? details.nativeAbis : [],
    totalUncompressed: typeof details.totalUncompressed === "number" ? details.totalUncompressed : null,
  };
}

export async function saveAnalysisResult(rowId: string, apkPath: string, result: ApkAnalysisResult, size: number) {
  return prisma.apkAnalysis.update({
    where: { id: rowId },
    data: {
      status: "COMPLETED",
      apkPath,
      apkSize: BigInt(size),
      packageName: result.apk.packageName,
      versionName: result.apk.versionName,
      versionCode: result.apk.versionCode,
      minSdkVersion: result.apk.minSdkVersion,
      targetSdkVersion: result.apk.targetSdkVersion,
      label: result.apk.label,
      iconPath: result.apk.iconPngPath ?? null,
      permissions: result.apk.permissions,
      sdks: result.sdks as never,
      details: {
        fileCount: result.fileCount,
        dexCount: result.dexCount,
        nativeAbis: result.nativeAbis,
        totalUncompressed: result.totalUncompressed,
      } as never,
    },
  });
}

export async function createUploadAnalysis(file: File) {
  if (!file.name.toLowerCase().endsWith(".apk")) throw new Error("Only .apk files are accepted");
  if (file.size > MAX_ANALYSIS_APK_BYTES) throw new Error("APK is larger than the analyzer size limit.");
  const row = await prisma.apkAnalysis.create({
    data: { source: "upload", filename: safeFileName(file.name), apkSize: BigInt(file.size), status: "PENDING" },
  });
  const dir = path.join(UPLOAD_DIR, "analysis", row.id);
  await fs.mkdir(dir, { recursive: true });
  const apkPath = path.join(dir, safeFileName(file.name));
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.byteLength > MAX_ANALYSIS_APK_BYTES) throw new Error("APK is larger than the analyzer size limit.");
    await fs.writeFile(apkPath, buf);
    const result = await analyzeApk(apkPath, dir);
    return saveAnalysisResult(row.id, apkPath, result, buf.byteLength);
  } catch (err) {
    await fs.rm(apkPath, { force: true }).catch(() => {});
    await prisma.apkAnalysis.update({ where: { id: row.id }, data: { status: "FAILED", errorMessage: (err as Error).message } });
    throw err;
  }
}

export async function createAppGalleryAnalysis(publicUrl: string) {
  const { sourceUrl, appStoreId } = validateHuaweiPublicAppUrl(publicUrl);
  const row = await prisma.apkAnalysis.create({
    data: { source: "appgallery", sourceUrl, appStoreId, filename: `${appStoreId}.apk`, status: "PENDING" },
  });
  const dir = path.join(UPLOAD_DIR, "analysis", row.id);
  try {
    const dl = await downloadHuaweiApk(appStoreId, dir);
    const result = await analyzeApk(dl.apkPath, dir);
    return saveAnalysisResult(row.id, dl.apkPath, result, dl.size);
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    await prisma.apkAnalysis.update({ where: { id: row.id }, data: { status: "FAILED", errorMessage: (err as Error).message } });
    throw err;
  }
}
