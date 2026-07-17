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
const ADS_APPS_URL = "https://developer.huawei.com/consumer/en/service/ads/publisher/html/index.html?lang=en#/navigat/appManagement";
const ADS_AD_UNIT_SELECT_URL = "https://developer.huawei.com/consumer/en/service/ads/publisher/html/index.html?lang=en#/navigat/adUnitSelect";
const ADS_AD_UNIT_LIST_URL = "https://developer.huawei.com/consumer/en/service/ads/publisher/html/index.html?lang=en#/navigat/adUnitList";
const CDP_URL = process.env.CDP_URL || "http://localhost:9222";
const AD_ID_RE = /^[a-z0-9]{6,32}$/;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type AppsAdsMode = "APP_ONLY" | "ADS_ONLY" | "BOTH";

interface VerifiedAgcApp {
  packageName: string;
  projectName: string;
  agcAppId: string;
  source: "existing" | "created";
}

interface VerifiedAdsApp {
  label: string;
  siteId: string | null;
}

async function updateResult(id: string, data: Parameters<typeof prisma.appsAdsResult.update>[0]["data"]) {
  await prisma.appsAdsResult.update({ where: { id }, data });
}

async function frameText(scope: Page | Frame) {
  return scope.evaluate(() => document.body?.innerText || "").catch(() => "");
}

async function bestFrame(page: Page, needles: string[]): Promise<Page | Frame> {
  for (let i = 0; i < 20; i++) {
    for (const frame of [page.mainFrame(), ...page.frames()]) {
      const text = await frameText(frame);
      if (needles.some((needle) => text.includes(needle))) return frame;
    }
    await delay(1000);
  }
  throw new Error(`Huawei page did not expose expected text: ${needles.join(" / ")}`);
}

function regexPayload(text: RegExp | string) {
  return typeof text === "string" ? { pattern: text, flags: "", exact: true } : { pattern: text.source, flags: text.flags, exact: false };
}

async function clickControl(scope: Page | Frame, text: RegExp | string) {
  const found = await scope.evaluate(({ pattern, flags, exact }) => {
    const re = exact ? null : new RegExp(pattern, flags);
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    const candidates = [...document.querySelectorAll("button,a,[role='button'],li[role='option'],.el-select-dropdown__item")];
    const matches = candidates.filter((node) => {
      if (!visible(node)) return false;
      const t = (node.textContent || "").trim().replace(/\s+/g, " ");
      return exact ? t === pattern : Boolean(re?.test(t));
    });
    if (matches.length !== 1) return { ok: false, count: matches.length };
    (matches[0] as HTMLElement).click();
    return { ok: true, count: 1 };
  }, regexPayload(text)).catch(() => ({ ok: false, count: 0 }));
  if (!found.ok) throw new Error(`Expected exactly one visible clickable control for ${text.toString()}, found ${found.count}.`);
  await delay(1200);
}

async function fillByLabel(scope: Page | Frame, label: RegExp | string, value: string) {
  const ok = await scope.evaluate(({ pattern, flags, exact, value }) => {
    const re = exact ? null : new RegExp(pattern, flags);
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    const match = (txt: string) => exact ? txt.trim() === pattern : Boolean(re?.test(txt));
    const inputs = [...document.querySelectorAll("input,textarea")].filter((el) => visible(el)) as Array<HTMLInputElement | HTMLTextAreaElement>;
    let input = inputs.find((el) => match(el.placeholder || "") || match(el.getAttribute("aria-label") || "") || match(el.name || ""));
    if (!input) {
      const labels = [...document.querySelectorAll("label,.el-form-item__label,.hwc-form-label")].filter((el) => visible(el) && match(el.textContent || ""));
      for (const lab of labels) {
        const root = lab.closest(".el-form-item,.form-item,.hwc-form-item") || lab.parentElement;
        const box = root?.querySelector("input,textarea") as HTMLInputElement | HTMLTextAreaElement | null;
        if (box && visible(box)) { input = box; break; }
      }
    }
    if (!input) return false;
    input.focus();
    input.value = value;
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, { ...regexPayload(label), value }).catch(() => false);
  if (!ok) throw new Error(`Could not fill visible field for label ${label.toString()}.`);
  await delay(500);
}

async function selectDropdown(scope: Page | Frame, label: RegExp | string, option: string) {
  const opened = await scope.evaluate(({ pattern, flags, exact }) => {
    const re = exact ? null : new RegExp(pattern, flags);
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    const match = (txt: string) => exact ? txt.trim() === pattern : Boolean(re?.test(txt));
    const labels = [...document.querySelectorAll("label,.el-form-item__label,.hwc-form-label")].filter((el) => visible(el) && match(el.textContent || ""));
    if (labels.length !== 1) return { ok: false, count: labels.length };
    const root = labels[0].closest(".el-form-item,.form-item,.hwc-form-item") || labels[0].parentElement;
    const trigger = root?.querySelector("input[readonly],input,.el-select,.hwc-select,select") as HTMLElement | null;
    if (!trigger || !visible(trigger)) return { ok: false, count: 0 };
    trigger.click();
    return { ok: true, count: 1 };
  }, regexPayload(label)).catch(() => ({ ok: false, count: 0 }));
  if (!opened.ok) throw new Error(`Could not open unique dropdown for ${label.toString()} (found ${opened.count}).`);
  await delay(800);
  await clickControl(scope, option).catch(async () => clickControl(scope, new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")));
}

async function findExistingProject(scope: Page | Frame, projectName: string): Promise<boolean> {
  const found = await scope.evaluate((name) => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    const matches = [...document.querySelectorAll("a,button,[role='button'],tr,.project-card,.project-item")].filter((el) => visible(el) && (el.textContent || "").trim().includes(name));
    if (matches.length === 0) return false;
    const clickable = matches.find((el) => ["A", "BUTTON"].includes(el.tagName) || el.getAttribute("role") === "button") || matches[0];
    (clickable as HTMLElement).click();
    return true;
  }, projectName).catch(() => false);
  if (found) await delay(3000);
  return found;
}

async function verifyAgcAppByPackage(resultId: string, packageName: string, projectName: string, source: VerifiedAgcApp["source"] = "existing"): Promise<VerifiedAgcApp> {
  await updateResult(resultId, { step: "Verifying AGC app by package" });
  const agcAppId = await resolveAppId(packageName);
  if (!agcAppId) throw new Error(`No verified Huawei AGC app found for package ${packageName}. Ads flow will not start.`);
  const evidence = { packageName, projectName, agcAppId, source };
  await updateResult(resultId, { agcAppId, step: `Verified AGC app ${agcAppId}` });
  return evidence;
}

async function createAgcProjectAndApp(page: Page, resultId: string, packageName: string, projectName: string): Promise<VerifiedAgcApp> {
  const existing = await resolveAppId(packageName);
  if (existing) {
    await updateResult(resultId, { agcAppId: existing, step: `Reusing existing AGC app ${existing}` });
    return { packageName, projectName, agcAppId: existing, source: "existing" };
  }

  await updateResult(resultId, { step: "Opening AGC projects" });
  await ensureLoggedIn(page, AGC_PROJECTS_URL);
  const projectsFrame = await bestFrame(page, ["Add Project", "My projects"]);

  await updateResult(resultId, { step: "Inspecting existing AGC projects" });
  const projectFound = await findExistingProject(projectsFrame, projectName);
  if (!projectFound) {
    await updateResult(resultId, { step: "Creating AGC project" });
    await clickControl(projectsFrame, /^Add Project$/i);
    const projectForm = await bestFrame(page, ["Project name", "Finish"]);
    await fillByLabel(projectForm, /Project name/i, projectName);
    await clickControl(projectForm, /^Finish$/i);
    await delay(5000);
  } else {
    await updateResult(resultId, { step: "Reusing exact existing AGC project" });
  }

  const duplicateCheck = await resolveAppId(packageName);
  if (duplicateCheck) {
    await updateResult(resultId, { agcAppId: duplicateCheck, step: `Reusing existing AGC app ${duplicateCheck}` });
    return { packageName, projectName, agcAppId: duplicateCheck, source: "existing" };
  }

  await updateResult(resultId, { step: "Creating AGC app" });
  const appEntry = await bestFrame(page, ["Add app", "Add App", "App name"]);
  await clickControl(appEntry, /^Add App$/i).catch(() => clickControl(appEntry, /^Add app$/i));
  const appForm = await bestFrame(page, ["App name", "Package name", "Default language"]);
  await fillByLabel(appForm, /App name/i, projectName);
  await fillByLabel(appForm, /Package name/i, packageName);
  await selectDropdown(appForm, /Category/i, "Game");
  await selectDropdown(appForm, /Language|Default language/i, "English (US)");
  await clickControl(appForm, /^OK$/i);
  await delay(6000);

  return verifyAgcAppByPackage(resultId, packageName, projectName, "created");
}

async function openAdsAppSelector(scope: Page | Frame) {
  const opened = await scope.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    const labels = [...document.querySelectorAll("label,.el-form-item__label,.hwc-form-label")].filter((el) => visible(el) && /App name/i.test(el.textContent || ""));
    if (labels.length < 1) return false;
    const root = labels[0].closest(".el-form-item,.form-item,.hwc-form-item") || labels[0].parentElement;
    const trigger = root?.querySelector("input[readonly],input,.el-select,.hwc-select") as HTMLElement | null;
    if (!trigger || !visible(trigger)) return false;
    trigger.click();
    return true;
  }).catch(() => false);
  if (!opened) throw new Error("Could not open Huawei Ads app selector.");
  await delay(1500);
}

async function chooseExactAdsAppFromOpenDropdown(page: Page, verified: VerifiedAgcApp): Promise<VerifiedAdsApp> {
  const chosen = await page.evaluate(({ projectName, agcAppId }) => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    const options = [...document.querySelectorAll(".el-select-dropdown__item,li[role='option'],div[role='option']")].filter(visible) as HTMLElement[];
    const option = options.find((el) => {
      const text = (el.textContent || "").trim();
      return text.includes(agcAppId) || text.toLowerCase().includes(projectName.toLowerCase());
    });
    if (!option) return null;
    const label = (option.textContent || "").trim().replace(/\s+/g, " ");
    const siteId = label.match(/\b([a-z0-9]{6,32}|\d{6,})\b/i)?.[1] || null;
    option.click();
    return { label, siteId };
  }, verified);

  if (!chosen) throw new Error(`Verified app ${verified.projectName}/${verified.agcAppId} was not found in Huawei Ads app selector.`);
  if (!chosen.label.includes(verified.agcAppId) && !chosen.label.toLowerCase().includes(verified.projectName.toLowerCase())) {
    throw new Error(`Huawei Ads selected the wrong app. Expected ${verified.projectName}/${verified.agcAppId}, got ${chosen.label}.`);
  }
  await delay(1000);
  return chosen;
}

async function selectExactAdsApp(page: Page, resultId: string, verified: VerifiedAgcApp): Promise<VerifiedAdsApp> {
  await updateResult(resultId, { step: "Opening Huawei Ads app management" });
  await ensureLoggedIn(page, ADS_APPS_URL);
  await delay(5000);
  await updateResult(resultId, { step: "Selecting exact verified app in Ads" });

  const frame = await bestFrame(page, ["App management", "App name", "Add app"]);
  await openAdsAppSelector(frame);

  const chosen = await chooseExactAdsAppFromOpenDropdown(page, verified);
  await updateResult(resultId, { adsAppId: chosen.siteId ?? undefined, step: `Selected Ads app: ${chosen.label}` });
  return chosen;
}

async function noteFingerprintUnsupported(resultId: string, settings: AppsAdsSettings) {
  await updateResult(resultId, {
    step: `Fingerprint setting preserved but not applied (${settings.fingerprint}). Huawei Ads fingerprint/test-device workflow is unsupported until exact selectors/API are verified.`,
  });
}

async function unknownRequiredFields(scope: Page | Frame): Promise<string[]> {
  return scope.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
    };
    const requiredItems = [...document.querySelectorAll(".is-required,.required,[aria-required='true']")].filter(visible);
    return requiredItems
      .map((item) => {
        const root = item.closest(".el-form-item,.form-item,.hwc-form-item") || item;
        const label = (root.querySelector("label,.el-form-item__label,.hwc-form-label")?.textContent || root.textContent || "Required field").trim().replace(/\s+/g, " ").slice(0, 120);
        const control = root.querySelector("input,textarea,select") as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
        const empty = control ? !control.value : !root.querySelector(".is-checked,.selected,.active");
        return empty ? label : null;
      })
      .filter((v): v is string => Boolean(v));
  }).catch(() => []);
}

function adTypeToQuery(type: AdUnitType) {
  return type.toLowerCase();
}

async function createAdUnit(page: Page, resultId: string, verified: VerifiedAgcApp, adsApp: VerifiedAdsApp, type: AdUnitType, text: string): Promise<string> {
  await updateResult(resultId, { step: `Creating ${type} ad unit` });
  await page.goto(ADS_AD_UNIT_SELECT_URL, { waitUntil: "domcontentloaded", timeout: 40000 });
  await delay(3000);

  const selectFrame = await bestFrame(page, ["Select ad format", "App name", "Next"]);
  await openAdsAppSelector(selectFrame);
  const selectedAdsApp = await chooseExactAdsAppFromOpenDropdown(page, verified);
  if (adsApp.siteId && selectedAdsApp.siteId && selectedAdsApp.siteId !== adsApp.siteId) {
    throw new Error(`Ad wizard selected wrong Ads app siteId. Expected ${adsApp.siteId}, got ${selectedAdsApp.siteId}.`);
  }
  await selectDropdown(selectFrame, /Ad format|Format/i, type).catch(async () => clickControl(selectFrame, new RegExp(`^${type}$`, "i")));
  await clickControl(selectFrame, /^Next$/i);
  await delay(2500);

  const form = await bestFrame(page, ["Set ad unit", "Ad unit name", "Save"]);
  await fillByLabel(form, /Ad unit name|Ad-unit name|Placement name|Name/i, `${verified.projectName} ${type}`);
  await fillByLabel(form, /Description|Text/i, text).catch(() => undefined);

  const unresolved = (await unknownRequiredFields(form)).filter((field) => !/ad unit name|ad-unit name|placement name|name|description|text/i.test(field));
  if (unresolved.length > 0) {
    throw new Error(`Cannot safely create ${type}: unknown required Huawei Ads fields remain: ${unresolved.join(", ")}`);
  }

  const saveResponse = page.waitForResponse((response) => response.url().includes("/slot/doSave") && response.request().method() === "POST", { timeout: 30000 });
  await clickControl(form, /^Save$/i);
  const response = await saveResponse;
  const payload = await response.json().catch(() => null) as { data?: unknown; ret?: { code?: string; msg?: string } } | null;
  const id = typeof payload?.data === "string" ? payload.data : (payload?.data && typeof payload.data === "object" && "adid" in payload.data ? String((payload.data as { adid?: unknown }).adid) : null);
  if (!id || !AD_ID_RE.test(id)) {
    throw new Error(`Huawei Ads did not return a valid ${type} ad ID from /slot/doSave. Response: ${JSON.stringify(payload)?.slice(0, 500)}`);
  }

  const finishedUrl = page.url();
  if (!finishedUrl.includes("adUnitFinished") && !(await frameText(page)).includes(id)) {
    throw new Error(`Created ${type} ad ID ${id}, but finished page did not verify it.`);
  }

  await page.goto(`${ADS_AD_UNIT_LIST_URL}&keyword=${encodeURIComponent(id)}&adType=${encodeURIComponent(adTypeToQuery(type))}`, { waitUntil: "domcontentloaded", timeout: 40000 }).catch(() => undefined);
  await delay(2500);
  const listed = (await frameText(page)).includes(id);
  if (!listed) throw new Error(`Created ${type} ad ID ${id}, but it was not found in the ad-unit list verification page.`);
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
    if (mode === "APP_ONLY" || mode === "BOTH") {
      verified = await createAgcProjectAndApp(page, resultId, packageName, projectName);
    } else if (mode === "ADS_ONLY") {
      verified = await verifyAgcAppByPackage(resultId, packageName, projectName, "existing");
    }

    if (!verified) throw new Error("Verified AGC app evidence missing; refusing to continue.");

    if (mode === "ADS_ONLY" || mode === "BOTH") {
      const adsApp = await selectExactAdsApp(page, resultId, verified);
      await noteFingerprintUnsupported(resultId, settings);
      const adUnitIds: Partial<Record<AdUnitType, string>> = {};
      for (const type of AD_UNIT_TYPES) adUnitIds[type] = await createAdUnit(page, resultId, verified, adsApp, type, settings.texts[type]);
      await updateResult(resultId, { adUnitIds });
    }

    await page.close().catch(() => undefined);
    await updateResult(resultId, { status: "SUCCEEDED", step: "Done", errorMessage: null });
  } catch (err) {
    await page?.close().catch(() => undefined);
    await updateResult(resultId, { status: "FAILED", errorMessage: err instanceof Error ? err.message : String(err) });
    throw err;
  } finally {
    // Keep the persistent Huawei browser/session alive; this worker only opened
    // a CDP attachment and page. Playwright does not expose a safe CDP
    // "disconnect" primitive here, so intentionally avoid browser.close().
  }
}
