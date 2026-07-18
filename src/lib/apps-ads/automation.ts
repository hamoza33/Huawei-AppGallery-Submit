import fs from "fs/promises";
import path from "path";
import { createRequire } from "module";
import { chromium, type Browser, type BrowserContext, type Frame, type Page } from "playwright";
import { prisma } from "@/lib/db";
import { resolveAppId } from "@/lib/fastlane";
import { AD_UNIT_TYPES, type AdUnitType, type AppsAdsSettings } from "./settings";
import { deriveProjectName } from "./package";

const require = createRequire(import.meta.url);
const { ensureLoggedIn } = require(path.join(process.cwd(), "scripts/huawei-login-helper.js")) as {
  ensureLoggedIn(page: Page, targetUrl?: string): Promise<void>;
};

const AGC_PROJECTS_URL = "https://developer.huawei.com/consumer/en/service/josp/agc/index.html#/myProject";
const ADS_BASE_URL = "https://developer.huawei.com/consumer/en/service/ads/publisher/html/index.html?lang=en";
const ADS_APPS_URL = `${ADS_BASE_URL}#/navigat/appManagement`;
const ADS_ADD_APP_URL = `${ADS_BASE_URL}#/navigat/appManagementAdd`;
const ADS_AD_UNIT_SELECT_URL = `${ADS_BASE_URL}#/navigat/adUnitSelect`;
const ADS_AD_UNIT_LIST_URL = `${ADS_BASE_URL}#/navigat/adUnitList`;
const ADS_API_BASE = "https://svc-dra.developer.huawei.com/svc/ads-ssp/ssp";
const CDP_URL = process.env.CDP_URL || "http://localhost:9222";
const AD_ID_RE = /^[a-z0-9]{6,32}$/;
const HUAWEI_RENDER_SETTLE_MS = Math.max(1000, Number(process.env.HUAWEI_RENDER_SETTLE_MS || 5000));
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Huawei's AGC and Publisher Center are SPAs: domcontentloaded often fires
 * while only the outer shell is visible. Keep a deliberate render timer,
 * opportunistically wait for network quiet, and do not continue while a
 * visible loading overlay remains. Element-specific waits still follow this.
 */
async function waitForHuaweiPageReady(page: Page, settleMs = HUAWEI_RENDER_SETTLE_MS) {
  await Promise.all([
    delay(settleMs),
    page.waitForLoadState("networkidle", { timeout: settleMs + 10_000 }).catch(() => undefined),
  ]);

  const loading = page.locator([
    ".el-loading-mask:visible",
    ".loading-mask:visible",
    ".loading-overlay:visible",
    "[aria-busy='true']:visible",
  ].join(","));
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && await loading.count().catch(() => 0)) await delay(500);
  await delay(500);
}

type AppsAdsMode = "APP_ONLY" | "ADS_ONLY" | "BOTH";
type JsonObject = Record<string, unknown>;

interface VerifiedAgcApp {
  packageName: string;
  projectName: string;
  agcAppId: string;
  projectId?: string;
  source: "existing" | "created";
}

interface VerifiedAdsApp {
  label: string;
  siteId: string;
  media: JsonObject;
  source: "existing" | "imported";
}

function safeJson(value: unknown) {
  try { return JSON.stringify(value); } catch { return String(value); }
}

async function updateResult(id: string, data: Parameters<typeof prisma.appsAdsResult.update>[0]["data"]) {
  await prisma.appsAdsResult.update({ where: { id }, data });
}

async function readExistingAdIds(resultId: string): Promise<Partial<Record<AdUnitType, string>>> {
  const row = await prisma.appsAdsResult.findUnique({ where: { id: resultId }, select: { adUnitIds: true } });
  const json = row?.adUnitIds;
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  const out: Partial<Record<AdUnitType, string>> = {};
  for (const type of AD_UNIT_TYPES) {
    const value = (json as Record<string, unknown>)[type];
    if (typeof value === "string" && AD_ID_RE.test(value)) out[type] = value;
  }
  return out;
}

async function persistAdId(resultId: string, type: AdUnitType, id: string) {
  const ids = await readExistingAdIds(resultId);
  ids[type] = id;
  await updateResult(resultId, { adUnitIds: ids });
}

async function frameText(scope: Page | Frame) {
  return scope.evaluate(() => document.body?.innerText || "").catch(() => "");
}

async function bestFrame(page: Page, needles: string[], timeoutMs = 45_000): Promise<Page | Frame> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const frame of [page.mainFrame(), ...page.frames()]) {
      const text = await frameText(frame);
      if (needles.some((needle) => text.includes(needle))) return frame;
    }
    await delay(750);
  }
  throw new Error(`Huawei page did not expose expected text: ${needles.join(" / ")}; url=${page.url()}`);
}

async function screenshot(page: Page, resultId: string, label: string) {
  const dir = path.join(process.cwd(), "tmp", "apps-ads-diagnostics");
  await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
  const safe = label.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 80);
  const file = path.join(dir, `${resultId}-${Date.now()}-${safe}.png`);
  await page.screenshot({ path: file, fullPage: true, timeout: 8000 }).catch(() => undefined);
  await updateResult(resultId, { step: `Diagnostic screenshot: ${file}` }).catch(() => undefined);
}

async function fillFirst(scope: Page | Frame, selectors: string[], value: string) {
  for (const selector of selectors) {
    const candidates = scope.locator(selector);
    const count = await candidates.count().catch(() => 0);
    for (let i = 0; i < count; i++) {
      const locator = candidates.nth(i);
      if (!(await locator.isVisible().catch(() => false))) continue;
      const filled = await locator.fill(value).then(() => true).catch(() => false);
      if (!filled) continue;
      await delay(400);
      return true;
    }
  }
  return false;
}

async function clickUniqueText(scope: Page | Frame, text: string | RegExp, role: "button" | "option" | "any" = "any") {
  const source = typeof text === "string" ? `^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$` : text.source;
  const flags = typeof text === "string" ? "i" : text.flags.includes("i") ? text.flags : `${text.flags}i`;
  const re = new RegExp(source, flags);
  const selector = role === "button"
    ? "button,a,[role=button]"
    : role === "option"
      ? ".el-select-dropdown__item,li[role=option],div[role=option]"
      : "button,a,[role=button],.el-select-dropdown__item,li[role=option],div[role=option],label";
  const candidates = scope.locator(selector);
  const labels: string[] = [];
  const matches: Array<ReturnType<typeof candidates.nth>> = [];
  const count = await candidates.count();
  for (let i = 0; i < count; i++) {
    const candidate = candidates.nth(i);
    if (!(await candidate.isVisible().catch(() => false))) continue;
    const label = (await candidate.innerText().catch(() => "")).trim().replace(/\s+/g, " ");
    // RegExp.test with a global expression is stateful; reset before each test.
    re.lastIndex = 0;
    if (!re.test(label)) continue;
    labels.push(label);
    matches.push(candidate);
  }
  if (matches.length !== 1) throw new Error(`Expected one ${role} ${text.toString()}, found ${matches.length}: ${labels.slice(0, 20).join(" | ")}`);
  await matches[0].click();
  await delay(800);
}

async function clickExactVisibleTextAcrossFrames(page: Page, text: string) {
  const matches: Array<{ locator: ReturnType<Page["getByText"]>; frameUrl: string }> = [];
  for (const frame of page.frames()) {
    const candidates = frame.getByText(text, { exact: true });
    const count = await candidates.count();
    for (let i = 0; i < count; i++) {
      const locator = candidates.nth(i);
      if (await locator.isVisible().catch(() => false)) matches.push({ locator, frameUrl: frame.url() });
    }
  }
  if (matches.length !== 1) throw new Error(`Expected one visible exact text ${text}, found ${matches.length}: ${matches.map((m) => m.frameUrl).join(" | ")}`);
  await matches[0].locator.click();
  await delay(800);
}

async function selectElementOption(scope: Page | Frame, triggerSelector: string, optionText: string | RegExp, filter?: string, waitAfterFilterMs = 800) {
  const trigger = scope.locator(triggerSelector).first();
  await trigger.waitFor({ state: "visible", timeout: 20_000 });
  await trigger.click();
  if (filter !== undefined) {
    await trigger.fill(filter).catch(() => undefined);
    await delay(waitAfterFilterMs);
  } else {
    await delay(600);
  }
  await clickUniqueText(scope, optionText, "option");
}

function normalizeRows(json: unknown): JsonObject[] {
  if (!json || typeof json !== "object") return [];
  const root = json as JsonObject;
  const data = root.data;
  const candidates = [
    data,
    data && typeof data === "object" ? (data as JsonObject).list : undefined,
    data && typeof data === "object" ? (data as JsonObject).records : undefined,
    data && typeof data === "object" ? (data as JsonObject).data : undefined,
  ];
  for (const item of candidates) if (Array.isArray(item)) return item.filter((x): x is JsonObject => x && typeof x === "object" && !Array.isArray(x));
  return [];
}

async function agcApi(page: Page, url: string, init?: JsonObject) {
  return page.evaluate(async ({ url, init }) => {
    const res = await fetch(url, { credentials: "include", ...(init as RequestInit | undefined) });
    const text = await res.text().catch(() => "");
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  }, { url, init });
}

async function verifyAgcAppRemote(page: Page, packageName: string, projectName: string, projectId?: string) {
  const url = `https://agc-drcn.developer.huawei.com/agc/edge/cds/app-distirbution/v2/all/app/list?nameFuzzyQuery=${encodeURIComponent(packageName)}&fromRecCount=1&maxReqCount=10&orderBy=1&packageType=1,2,3,4`;
  const res = await agcApi(page, url);
  const rows = normalizeRows(res.json);
  const matches = rows.filter((row) => rowString(row).includes(packageName.toLowerCase()) && rowString(row).includes(projectName.toLowerCase()));
  if (matches.length > 1) throw new Error(`AGC app list has ${matches.length} exact package matches for ${packageName}; refusing ambiguous verification.`);
  const appId = matches.length === 1 ? String(matches[0].appId || matches[0].id || matches[0].clientId || "") : "";
  const resolved = appId || await resolveAppId(packageName);
  if (!resolved) throw new Error(`No verified Huawei AGC app found for package ${packageName}. App-list status=${res.status}; body=${safeJson(res.json).slice(0, 800)}`);
  return { agcAppId: resolved, projectId };
}

async function adsApi(page: Page, route: string, body: JsonObject) {
  return page.evaluate(async ({ url, body }) => {
    const res = await fetch(url, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  }, { url: `${ADS_API_BASE}${route}`, body });
}

function rowString(row: JsonObject) {
  return safeJson(row).toLowerCase();
}

function getSiteId(row: JsonObject): string | null {
  for (const key of ["siteId", "mediaId", "id", "appId"]) {
    const value = row[key];
    if (typeof value === "string" && value) return value;
    if (typeof value === "number") return String(value);
  }
  return null;
}

function getAdId(row: JsonObject): string | null {
  for (const key of ["adid", "adId", "slotId", "id"]) {
    const value = row[key];
    if (typeof value === "string" && AD_ID_RE.test(value)) return value;
  }
  return null;
}

function getAdName(row: JsonObject): string {
  for (const key of ["slotName", "name", "adName"]) {
    const value = row[key];
    if (typeof value === "string") return value;
  }
  return "";
}

function getAdType(row: JsonObject): string {
  for (const key of ["adType", "adtype", "slotType"]) {
    const value = row[key];
    if (typeof value === "string" || typeof value === "number") return String(value);
  }
  return "";
}

const AD_TYPE_CODES: Record<AdUnitType, string> = { Splash: "1", Banner: "8", Native: "3", Interstitial: "12", Rewarded: "7", Roll: "60" };

function rowMatchesAdType(row: JsonObject, type: AdUnitType) {
  const value = getAdType(row).toLowerCase();
  return value === type.toLowerCase() || value === AD_TYPE_CODES[type];
}

async function openExistingProjectByExactName(scope: Page | Frame, projectName: string): Promise<boolean> {
  // Keep this DOM work in Playwright locators. Passing nested TS functions to
  // page.evaluate through tsx/esbuild can inject its private `__name` helper,
  // which does not exist inside Chromium's page context.
  const candidates = scope.locator("a,button,[role=button],tr,.project-card,.project-item").filter({ hasText: projectName });
  const count = await candidates.count();
  for (let i = 0; i < count; i++) {
    const candidate = candidates.nth(i);
    if (!(await candidate.isVisible().catch(() => false))) continue;
    const text = (await candidate.innerText().catch(() => "")).trim().replace(/\s+/g, " ");
    if (text !== projectName && !text.split(/\s+/).includes(projectName) && !text.includes(`${projectName} `)) continue;
    await candidate.click();
    await delay(3500);
    return true;
  }
  return false;
}

async function verifyAgcAppByPackage(resultId: string, page: Page, packageName: string, projectName: string, source: VerifiedAgcApp["source"] = "existing", projectId?: string): Promise<VerifiedAgcApp> {
  await updateResult(resultId, { step: "Verifying AGC app by exact package" });
  const verified = await verifyAgcAppRemote(page, packageName, projectName, projectId);
  await updateResult(resultId, { agcAppId: verified.agcAppId, agcProjectId: verified.projectId, step: `Verified AGC app ${verified.agcAppId}` });
  return { packageName, projectName, agcAppId: verified.agcAppId, projectId: verified.projectId, source };
}

async function createAgcProjectAndApp(page: Page, resultId: string, packageName: string, projectName: string): Promise<VerifiedAgcApp> {
  const existing = await resolveAppId(packageName);
  if (existing) {
    await updateResult(resultId, { agcAppId: existing, step: `Reusing existing AGC app ${existing}` });
    return { packageName, projectName, agcAppId: existing, source: "existing" };
  }

  await updateResult(resultId, { step: "Opening exact AGC My projects route" });
  await ensureLoggedIn(page, AGC_PROJECTS_URL);
  await page.waitForLoadState("domcontentloaded", { timeout: 40_000 }).catch(() => undefined);
  await waitForHuaweiPageReady(page);

  let projectId: string | undefined;
  // Huawei currently renders the card as “Add project” (lowercase p).
  // Include another stable page marker so frame discovery is not coupled to capitalization.
  const projectFrame = await bestFrame(page, ["Add project", "Add Project", "About projects", "My projects", "My Projects"], 60_000);
  const reusedProject = await openExistingProjectByExactName(projectFrame, projectName);

  if (reusedProject) {
    projectId = page.url().match(/myProject\/(\d+)/)?.[1] || undefined;
    await updateResult(resultId, { agcProjectId: projectId, step: projectId ? `Reusing exact AGC project ${projectId}` : "Reusing exact AGC project" });
  } else {
    await updateResult(resultId, { step: "Creating AGC project from exact myProject route" });
    await clickUniqueText(projectFrame, /^Add Project$/i, "button").catch(async () => {
      await page.goto("https://developer.huawei.com/consumer/en/service/josp/agc/index.html#/addProject", { waitUntil: "domcontentloaded", timeout: 40_000 });
    });
    const formFrame = await bestFrame(page, ["New project", "Finish"], 45_000);
    const nameFilled = await fillFirst(formFrame, ['input[placeholder="Enter a project name."]', "input"], projectName);
    if (!nameFilled) throw new Error("Could not fill exact AGC New project Name field.");
    const projectCreateResponse = page.waitForResponse((res) => res.url().includes("/project-management-service/v1/projects") && res.request().method() === "POST", { timeout: 45_000 }).catch(() => null);
    await clickUniqueText(formFrame, /^Finish$/i, "button");
    const projectResp = await projectCreateResponse;
    const projectJson = await projectResp?.json().catch(() => null);
    await delay(5000);

    projectId = page.url().match(/myProject\/(\d+)/)?.[1]
      || (projectJson && typeof projectJson === "object" ? String((projectJson as JsonObject).projectId || (projectJson as JsonObject).id || "") : "")
      || undefined;
    await updateResult(resultId, { agcProjectId: projectId, step: projectId ? `Created AGC project ${projectId}` : "Created AGC project" });
  }

  await updateResult(resultId, { step: "Opening in-project Add app form" });
  const addAppFrame = await bestFrame(page, ["Add app", "Add App", "Project settings"], 45_000);
  await clickUniqueText(addAppFrame, /^Add app$/i, "button").catch(async () => {
    // Current AGC renders the blue Add app action without an accessible button role.
    await clickExactVisibleTextAcrossFrames(page, "Add app");
  });
  const appForm = await bestFrame(page, ["Package name", "Default language", "App name"], 45_000);

  const appName = appForm.locator('input[placeholder^="Select a name"]:visible');
  if (await appName.count() !== 1) throw new Error(`Expected one visible AGC app-name input, found ${await appName.count()}.`);
  await appName.click();
  await appName.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await appName.pressSequentially(projectName, { delay: 25 });
  await delay(400);
  if (await appName.inputValue() !== projectName) throw new Error("AGC app-name field did not retain the exact project-derived name.");

  const packageField = appForm.locator('input[placeholder="Enter 4 to 64 characters."]:visible');
  if (await packageField.count() !== 1) throw new Error(`Expected one visible AGC package-name field, found ${await packageField.count()}.`);
  await packageField.fill(packageName);
  if (await packageField.inputValue() !== packageName) throw new Error("AGC package-name field did not retain the exact package.");

  const category = appForm.locator("#PubProAppSortCombo");
  if (await category.count() !== 1) throw new Error(`Expected exact #PubProAppSortCombo, found ${await category.count()}.`);
  await category.click({ force: true });
  await delay(500);
  await clickExactVisibleTextAcrossFrames(page, "Game");

  const language = appForm.locator("#PubProDefaultLanguagetCombo");
  if (await language.count() !== 1) throw new Error(`Expected exact #PubProDefaultLanguagetCombo, found ${await language.count()}.`);
  await language.click({ force: true });
  await delay(500);
  await clickExactVisibleTextAcrossFrames(page, "English (US)");
  await clickUniqueText(appForm, /^OK$/i, "button").catch(async () => appForm.locator("button#PubProDetermine").click());
  await delay(8000);

  const verified = await verifyAgcAppByPackage(resultId, page, packageName, projectName, "created", projectId || page.url().match(/myProject\/(\d+)/)?.[1] || undefined);
  if (!verified.projectId) await updateResult(resultId, { agcProjectId: page.url().match(/myProject\/(\d+)/)?.[1] || undefined });
  return verified;
}

async function findAdsMedia(page: Page, verified: VerifiedAgcApp): Promise<VerifiedAdsApp | null> {
  const media = await adsApi(page, "/media/getMediaList", { curpage: 1, number: 100, keyword: "", orderBy: "UPDATED_TIME_DESC" });
  const rows = normalizeRows(media.json);
  const matches = rows.filter((row) => {
    const haystack = rowString(row);
    return haystack.includes(verified.agcAppId.toLowerCase()) || haystack.includes(verified.packageName.toLowerCase()) || haystack.includes(verified.projectName.toLowerCase());
  });
  if (matches.length > 1) throw new Error(`Publisher Center has ${matches.length} possible media matches for ${verified.projectName}/${verified.agcAppId}; refusing ambiguous selection.`);
  if (matches.length === 0) return null;
  const siteId = getSiteId(matches[0]);
  if (!siteId) throw new Error(`Exact Publisher Center media match lacks site/media ID: ${safeJson(matches[0]).slice(0, 800)}`);
  return { label: `${verified.projectName}(APK)${verified.agcAppId}`, siteId, media: matches[0], source: "existing" };
}

async function findAdsMediaInUi(page: Page, verified: VerifiedAgcApp): Promise<VerifiedAdsApp | null> {
  await page.goto(ADS_APPS_URL, { waitUntil: "domcontentloaded", timeout: 40_000 });
  await waitForHuaweiPageReady(page);
  const search = page.locator('input[placeholder="Search by app name, app ID, or ad unit ID"]');
  if (await search.count() !== 1) return null;
  await search.fill(verified.projectName);
  await search.press("Enter");
  await delay(1800);
  const body = await page.locator("body").innerText().catch(() => "");
  if (!body.includes(verified.projectName) || !body.includes(verified.agcAppId)) return null;
  const add = page.getByRole("button", { name: "Add ad unit", exact: true });
  if (await add.count() !== 1) return null;
  await add.click();
  await delay(1000);
  const siteId = new URL(page.url()).hash.match(/[?&]siteId=(\d+)/)?.[1];
  if (!siteId) return null;
  return { label: `${verified.projectName}(APK)${verified.agcAppId}`, siteId, media: { siteId, appId: verified.agcAppId, appName: verified.projectName }, source: "existing" };
}

async function importAdsApp(page: Page, resultId: string, verified: VerifiedAgcApp, settings: AppsAdsSettings): Promise<VerifiedAdsApp> {
  await updateResult(resultId, { step: "Importing exact app into Publisher Center" });
  await page.goto(ADS_ADD_APP_URL, { waitUntil: "domcontentloaded", timeout: 40_000 });
  await waitForHuaweiPageReady(page);

  const appInput = page.locator("input.el-select__input:not([readonly]):visible");
  const inputCount = await appInput.count();
  if (inputCount !== 1) throw new Error(`Publisher Add app expected one filterable App name input, found ${inputCount}.`);
  await appInput.click();
  // Element Plus remote search listens to real keyboard input; fill() alone
  // updates the value but does not consistently dispatch its debounced query.
  await appInput.pressSequentially(verified.projectName, { delay: 80 });
  await delay(5500);
  // The import form labels options as exact app-name(package), unlike the
  // ad-unit wizard which labels them app-name(APK)App-ID.
  const expectedLabel = `${verified.projectName}(${verified.packageName})`;
  const exactOption = page.locator(".el-select-dropdown__item:visible").filter({ hasText: new RegExp(`^${expectedLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) });
  const optionCount = await exactOption.count();
  if (optionCount !== 1) {
    await screenshot(page, resultId, "ads-import-exact-option-missing");
    const options = await page.locator(".el-select-dropdown__item:visible").allTextContents().catch(() => []);
    throw new Error(`Publisher Center Add app exact selector did not expose ${expectedLabel} after 5.5s; count=${optionCount}; options=${options.slice(0, 20).join(" | ")}`);
  }
  await exactOption.click();
  await delay(800);
  const selectedBody = await page.locator("body").innerText();
  if (!selectedBody.includes(verified.packageName) || !selectedBody.includes(verified.agcAppId)) {
    throw new Error(`Publisher Add app selection did not independently show package ${verified.packageName} and App ID ${verified.agcAppId}.`);
  }

  const fingerprintSelectors = [
    "input[placeholder*='SHA-256' i]",
    "input[placeholder*='fingerprint' i]",
    "input[placeholder*='certificate' i]",
  ];
  const filled = await fillFirst(page, fingerprintSelectors, settings.fingerprint);
  if (!filled) {
    const inputs = page.locator("input:visible");
    const count = await inputs.count();
    if (count < 4) throw new Error("Could not locate SHA-256 certificate fingerprint input in Publisher Center import form.");
    await inputs.nth(count - 1).fill(settings.fingerprint);
  }

  const submitResponse = page.waitForResponse((res) => res.url().includes("/media/") && res.request().method() === "POST", { timeout: 45_000 }).catch(() => null);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await submitResponse;
  await delay(6000);

  const imported = await findAdsMedia(page, verified) || await findAdsMediaInUi(page, verified);
  if (!imported) {
    await screenshot(page, resultId, "ads-import-not-verified");
    throw new Error(`Submitted Publisher Center import for ${verified.projectName}, but exact media could not be verified afterwards.`);
  }
  await updateResult(resultId, { adsAppId: imported.siteId, step: `Imported Publisher media ${imported.siteId}` });
  return { ...imported, source: "imported" };
}

async function ensureAdsApp(page: Page, resultId: string, verified: VerifiedAgcApp, settings: AppsAdsSettings): Promise<VerifiedAdsApp> {
  await updateResult(resultId, { step: "Opening Publisher Center app management" });
  await ensureLoggedIn(page, ADS_APPS_URL);
  await waitForHuaweiPageReady(page);
  const existing = await findAdsMedia(page, verified) || await findAdsMediaInUi(page, verified);
  if (existing) {
    await updateResult(resultId, { adsAppId: existing.siteId, step: `Reusing Publisher media ${existing.siteId}` });
    return existing;
  }
  return importAdsApp(page, resultId, verified, settings);
}

async function existingAdUnits(page: Page, adsApp: VerifiedAdsApp, projectName: string): Promise<Partial<Record<AdUnitType, string>>> {
  const ids: Partial<Record<AdUnitType, string>> = {};
  const listResponse = await adsApi(page, "/slot/getSlotList", { curpage: 1, number: 100, keyword: "", mediaKeyword: "", orderBy: "UPDATED_TIME_DESC", siteId: adsApp.siteId });
  const rows = normalizeRows(listResponse.json);
  if (!rows.length) {
    await page.goto(ADS_AD_UNIT_LIST_URL, { waitUntil: "domcontentloaded", timeout: 40_000 }).catch(() => undefined);
    await waitForHuaweiPageReady(page);
    const body = await page.locator("body").innerText().catch(() => "");
    for (const type of AD_UNIT_TYPES) {
      const name = `${projectName} ${type}`;
      const match = body.match(new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]{0,500}?\\b([a-z0-9]{6,32})\\b`, "i"));
      if (match?.[1] && AD_ID_RE.test(match[1])) ids[type] = match[1];
    }
    return ids;
  }
  for (const type of AD_UNIT_TYPES) {
    const name = `${projectName} ${type}`;
    const matches = rows.filter((row) => getAdName(row) === name && rowMatchesAdType(row, type));
    if (matches.length > 1) throw new Error(`Duplicate existing ${type} ad units named ${name}; refusing ambiguous reuse.`);
    if (matches.length === 1) {
      const id = getAdId(matches[0]);
      if (id) ids[type] = id;
    }
  }
  return ids;
}

async function pickAdsAppInWizard(page: Page, verified: VerifiedAgcApp) {
  const appInput = page.locator("input.el-select__input").first();
  await appInput.waitFor({ state: "visible", timeout: 20_000 });
  await appInput.click();
  await appInput.pressSequentially(verified.projectName, { delay: 80 });
  await delay(5500);
  const exactOption = page.locator(".el-select-dropdown__item").filter({ hasText: new RegExp(`^${verified.projectName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\(APK\\)${verified.agcAppId}$`) });
  const count = await exactOption.count();
  if (count !== 1) throw new Error(`Ad-unit wizard exact app option count for ${verified.projectName}(APK)${verified.agcAppId}: ${count}`);
  await exactOption.click();
  await delay(700);
}

async function ensureCheckboxAssetTypes(page: Page, required: readonly string[]) {
  for (const asset of required) {
    const option = page.locator(".material-type-checkbox label.el-checkbox-button:visible").filter({ hasText: new RegExp(`^${asset.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) });
    if (await option.count() !== 1) throw new Error(`Expected one Asset type option ${asset}, found ${await option.count()}.`);
    const selected = await option.evaluate((element) => element.classList.contains("is-checked") || Boolean(element.querySelector("input")?.checked));
    if (!selected) await option.click();
  }
}

async function chooseExactLabel(page: Page, label: string) {
  const option = page.locator("label:visible").filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
  if (await option.count() !== 1) throw new Error(`Expected one selectable option ${label}, found ${await option.count()}.`);
  const selected = await option.evaluate((element) => element.classList.contains("is-checked") || Boolean(element.querySelector("input")?.checked));
  if (!selected) await option.click();
}

async function fillAdUnitForm(page: Page, type: AdUnitType, name: string, settings: AppsAdsSettings) {
  await page.locator('input[placeholder="Enter an ad unit name."]').fill(name);

  const requiredAssets: Partial<Record<AdUnitType, readonly string[]>> = {
    Interstitial: ["Single image", "Video"],
    Splash: ["Single image", "Video"],
    Native: ["Single image", "Three images", "Video", "Text", "Multiple images"],
    Roll: ["Single image", "Video"],
  };
  if (requiredAssets[type]) await ensureCheckboxAssetTypes(page, requiredAssets[type]!);

  if (type === "Rewarded") {
    await chooseExactLabel(page, settings.rewardOrientation);
    await chooseExactLabel(page, settings.rewardBonusDisplay);
  }

  const descChoice = page.getByText("By text description", { exact: true });
  if ((await descChoice.count()) === 1) {
    await descChoice.click();
    await delay(300);
    const pos = page.locator('input[placeholder="Describe how to find an ad unit."]');
    if ((await pos.count()) === 1) await pos.fill(settings.texts[type]);
  }

  for (const [placeholder, value] of [
    ["Enter a description.", settings.texts[type]],
    ["Enter description.", settings.texts[type]],
    ["Describe how to find an ad unit.", settings.texts[type]],
    ["Enter a reward item.", settings.rewardItem],
    ["Enter the reward quantity.", settings.rewardQuantity],
  ] as const) {
    const field = page.locator(`input[placeholder="${placeholder}"]`);
    if ((await field.count()) === 1) await field.fill(value);
  }
}

async function verifyAdInListOrUi(page: Page, id: string, name: string, type: AdUnitType, adsApp: VerifiedAdsApp) {
  const verify = await adsApi(page, "/slot/getSlotList", { curpage: 1, number: 100, keyword: id, mediaKeyword: "", orderBy: "UPDATED_TIME_DESC", siteId: adsApp.siteId });
  const rows = normalizeRows(verify.json);
  const exact = rows.filter((row) => getAdId(row) === id && getAdName(row) === name && rowMatchesAdType(row, type));
  if (exact.length === 1) return;

  await page.goto(ADS_AD_UNIT_LIST_URL, { waitUntil: "domcontentloaded", timeout: 40_000 });
  await waitForHuaweiPageReady(page);
  const body = await page.locator("body").innerText().catch(() => "");
  if (!body.includes(id) || !body.includes(name)) throw new Error(`${type} ad ID ${id} not found in API or Ad units UI verification.`);
}

async function createAdUnit(page: Page, resultId: string, verified: VerifiedAgcApp, adsApp: VerifiedAdsApp, type: AdUnitType, settings: AppsAdsSettings): Promise<string> {
  const stableName = `${verified.projectName} ${type}`;
  await updateResult(resultId, { step: `Creating ${type} ad unit` });
  await page.goto(`${ADS_AD_UNIT_SELECT_URL}?siteId=${encodeURIComponent(adsApp.siteId)}&mediaType=1`, { waitUntil: "domcontentloaded", timeout: 40_000 });
  await waitForHuaweiPageReady(page);
  const selectedLabel = `${verified.projectName}(APK)${verified.agcAppId}`;
  const body = await page.locator("body").innerText().catch(() => "");
  if (!body.includes(selectedLabel)) await pickAdsAppInWizard(page, verified);

  const card = page.locator(".ad-type-title").filter({ hasText: new RegExp(`^${type}$`) });
  await card.waitFor({ state: "visible", timeout: 20_000 });
  const cardCount = await card.count();
  if (cardCount !== 1) throw new Error(`Expected one ${type} ad-format card, found ${cardCount}.`);
  await card.click();
  await page.getByRole("button", { name: /^(Save|Next)$/ }).click();
  await delay(1800);

  await page.locator('input[placeholder="Enter an ad unit name."]').waitFor({ state: "visible", timeout: 20_000 });
  await screenshot(page, resultId, `${type.toLowerCase()}-form`);
  await fillAdUnitForm(page, type, stableName, settings);

  const savePromise = page.waitForResponse((response) => response.url().includes("/slot/doSave") && response.request().method() === "POST", { timeout: 15_000 }).catch(() => null);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const saveResponse = await savePromise;
  if (!saveResponse) {
    await screenshot(page, resultId, `${type.toLowerCase()}-save-blocker`);
    const body = await page.locator("body").innerText().catch(() => "");
    throw new Error(`${type} Save did not issue /slot/doSave; visible UI: ${body.slice(-2500)}`);
  }
  const save = { request: saveResponse.request().postData(), response: await saveResponse.json().catch(() => null) as JsonObject | null };

  const parsedRequest = save.request ? JSON.parse(save.request) as JsonObject : {};
  if (String(parsedRequest.siteId) !== adsApp.siteId || String(parsedRequest.name) !== stableName || String(parsedRequest.adType || "") !== AD_TYPE_CODES[type]) {
    throw new Error(`${type} /slot/doSave request mismatch: ${safeJson(parsedRequest).slice(0, 800)}`);
  }
  const data = save.response?.data;
  const id = typeof data === "string" ? data : data && typeof data === "object" ? String((data as JsonObject).adid || (data as JsonObject).adId || "") : "";
  if (!AD_ID_RE.test(id)) throw new Error(`${type} /slot/doSave did not return a valid ad ID: ${safeJson(save.response).slice(0, 800)}`);

  await delay(900);
  const finishedBody = await page.locator("body").innerText().catch(() => "");
  if (!page.url().includes("adUnitFinished") && !finishedBody.includes(id)) throw new Error(`${type} created ID ${id}, but Finished page did not verify it.`);
  await verifyAdInListOrUi(page, id, stableName, type, adsApp);
  await persistAdId(resultId, type, id);
  await updateResult(resultId, { step: `Verified ${type} ad unit ${id}` });
  return id;
}

export async function runAppsAdsResult(resultId: string, mode: AppsAdsMode, settings: AppsAdsSettings) {
  const result = await prisma.appsAdsResult.findUniqueOrThrow({ where: { id: resultId } });
  const packageName = result.packageName;
  const projectName = result.projectName || deriveProjectName(packageName);
  let browser: Browser | null = null;
  let page: Page | null = null;
  try {
    await updateResult(resultId, { status: "RUNNING", step: "Connecting to Huawei browser", errorMessage: null });
    browser = await chromium.connectOverCDP(CDP_URL);
    const context: BrowserContext = browser.contexts()[0] || await browser.newContext();
    page = await context.newPage();

    let verified: VerifiedAgcApp | null = null;
    if (mode === "APP_ONLY" || mode === "BOTH") verified = await createAgcProjectAndApp(page, resultId, packageName, projectName);
    else verified = await verifyAgcAppByPackage(resultId, page, packageName, projectName, "existing");
    if (!verified) throw new Error("Verified AGC app evidence missing; refusing to continue.");

    if (mode === "ADS_ONLY" || mode === "BOTH") {
      const adsApp = await ensureAdsApp(page, resultId, verified, settings);
      const fromDb = await readExistingAdIds(resultId);
      const fromRemote = await existingAdUnits(page, adsApp, projectName).catch(() => ({} as Partial<Record<AdUnitType, string>>));
      const adUnitIds: Partial<Record<AdUnitType, string>> = { ...fromRemote, ...fromDb };
      await updateResult(resultId, { adUnitIds });
      for (const type of AD_UNIT_TYPES) {
        if (adUnitIds[type]) {
          await updateResult(resultId, { step: `Reusing ${type} ad unit ${adUnitIds[type]}` });
          continue;
        }
        adUnitIds[type] = await createAdUnit(page, resultId, verified, adsApp, type, settings);
        await updateResult(resultId, { adUnitIds });
      }
    }

    await page.close().catch(() => undefined);
    await updateResult(resultId, { status: "SUCCEEDED", step: "Done", errorMessage: null });
  } catch (err) {
    if (page) await screenshot(page, resultId, "failure").catch(() => undefined);
    await page?.close().catch(() => undefined);
    await updateResult(resultId, { status: "FAILED", errorMessage: err instanceof Error ? err.message : String(err) });
    throw err;
  } finally {
    // Keep the persistent Huawei browser/session alive; only close the temporary page above.
  }
}
