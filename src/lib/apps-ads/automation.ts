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
const CDP_URL = process.env.CDP_URL || "http://localhost:9222";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function updateResult(id: string, data: Parameters<typeof prisma.appsAdsResult.update>[0]["data"]) {
  await prisma.appsAdsResult.update({ where: { id }, data });
}

async function bestFrame(page: Page, needles: string[]): Promise<Page | Frame> {
  for (let i = 0; i < 20; i++) {
    for (const frame of [page.mainFrame(), ...page.frames()]) {
      const text = await frame.evaluate(() => document.body?.innerText || "").catch(() => "");
      if (needles.some((needle) => text.includes(needle))) return frame;
    }
    await delay(1000);
  }
  return page;
}

async function clickText(scope: Page | Frame, text: RegExp | string) {
  const found = await scope.evaluate(({ pattern, exact }) => {
    const re = exact ? null : new RegExp(pattern, "i");
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden"; };
    const candidates = [...document.querySelectorAll("button,a,span,div,label,li")];
    const el = candidates.find((node) => {
      if (!visible(node)) return false;
      const t = (node.textContent || "").trim().replace(/\s+/g, " ");
      return exact ? t === pattern : Boolean(re?.test(t));
    });
    if (!el) return false;
    (el as HTMLElement).click();
    return true;
  }, typeof text === "string" ? { pattern: text, exact: true } : { pattern: text.source, exact: false }).catch(() => false);
  if (!found) throw new Error(`Could not click visible text: ${text.toString()}`);
  await delay(1200);
}

async function fillByLabel(scope: Page | Frame, label: RegExp | string, value: string) {
  const ok = await scope.evaluate(({ source, exact, value }) => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden"; };
    const match = (txt: string) => exact ? txt.trim() === source : new RegExp(source, "i").test(txt);
    const inputs = [...document.querySelectorAll("input,textarea")].filter((el) => visible(el));
    let input = inputs.find((el) => match(el.getAttribute("placeholder") || "") || match(el.getAttribute("aria-label") || "") || match(el.getAttribute("name") || ""));
    if (!input) {
      const labels = [...document.querySelectorAll("label,div,span")].filter((el) => visible(el) && match(el.textContent || ""));
      for (const lab of labels) {
        const box = lab.closest(".el-form-item,.form-item,.hwc-form-item,div")?.querySelector("input,textarea") as HTMLInputElement | HTMLTextAreaElement | null;
        if (box && visible(box)) { input = box; break; }
      }
    }
    if (!input) return false;
    (input as HTMLInputElement | HTMLTextAreaElement).focus();
    (input as HTMLInputElement | HTMLTextAreaElement).value = value;
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, typeof label === "string" ? { source: label, exact: true, value } : { source: label.source, exact: false, value }).catch(() => false);
  if (!ok) throw new Error(`Could not fill field: ${label.toString()}`);
  await delay(500);
}

async function selectDropdown(scope: Page | Frame, label: RegExp | string, option: string) {
  await scope.evaluate(({ source, exact }) => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden"; };
    const match = (txt: string) => exact ? txt.trim() === source : new RegExp(source, "i").test(txt);
    const labels = [...document.querySelectorAll("label,div,span")].filter((el) => visible(el) && match(el.textContent || ""));
    const root = labels[0]?.closest(".el-form-item,.form-item,.hwc-form-item,div") || document.body;
    const trigger = root.querySelector("input,.el-select,.select,.hwc-select") as HTMLElement | null;
    (trigger || labels[0] as HTMLElement | undefined)?.click();
  }, typeof label === "string" ? { source: label, exact: true } : { source: label.source, exact: false }).catch(() => undefined);
  await delay(800);
  await clickText(scope, option).catch(async () => clickText((scope as Page).mainFrame ? (scope as Page).mainFrame() : scope, new RegExp(option.replace(/[()]/g, "\\$&"), "i")));
}

async function chooseAdsApp(page: Page, target: { projectName: string; agcAppId: string; preferLast: boolean }) {
  const frame = await bestFrame(page, ["App management", "App name", "Add app"]);
  await frame.evaluate(() => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    const dropdown = [...document.querySelectorAll("input,.el-select,.hwc-select,button")].find((el) => visible(el) && /app/i.test((el.getAttribute("placeholder") || el.textContent || el.getAttribute("aria-label") || "")));
    (dropdown as HTMLElement | undefined)?.click();
  }).catch(() => undefined);
  await delay(1500);
  const selected = await page.evaluate(({ projectName, agcAppId, preferLast }) => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    const options = [...document.querySelectorAll(".el-select-dropdown__item,li,div[role=option]")].filter(visible) as HTMLElement[];
    const chosen = preferLast
      ? options.at(-1)
      : options.find((el) => {
          const text = (el.textContent || "").trim();
          return text.includes(agcAppId) || text.toLowerCase().includes(projectName.toLowerCase());
        });
    if (!chosen) return null;
    const text = (chosen.textContent || "").trim();
    chosen.click();
    return text;
  }, target);
  if (!selected) throw new Error(target.preferLast ? "Could not select the last app in Huawei Ads dropdown." : `Could not select verified app ${target.projectName} / ${target.agcAppId} in Huawei Ads dropdown.`);
  if (!selected.includes(target.agcAppId) && !selected.toLowerCase().includes(target.projectName.toLowerCase())) {
    throw new Error(`Huawei Ads dropdown selected the wrong app. Expected ${target.projectName} / ${target.agcAppId}, got: ${selected}`);
  }
  await delay(1500);
}

async function verifyAgcAppByPackage(resultId: string, packageName: string): Promise<string> {
  await updateResult(resultId, { step: "Verifying AGC app by package" });
  const agcAppId = await resolveAppId(packageName);
  if (!agcAppId) throw new Error(`No verified Huawei AGC app found for package ${packageName}. Ads flow will not start.`);
  await updateResult(resultId, { agcAppId });
  return agcAppId;
}

async function createAgcProjectAndApp(page: Page, resultId: string, packageName: string, projectName: string) {
  await updateResult(resultId, { step: "Opening AGC projects" });
  await ensureLoggedIn(page, AGC_PROJECTS_URL);
  let frame = await bestFrame(page, ["Add Project", "My projects"]);
  await updateResult(resultId, { step: "Creating AGC project" });
  await clickText(frame, /Add Project/i);
  frame = await bestFrame(page, ["Project name", "Finish"]);
  await fillByLabel(frame, /Project name/i, projectName);
  await clickText(frame, /^Finish$/i);
  await delay(5000);

  await updateResult(resultId, { step: "Creating AGC app" });
  frame = await bestFrame(page, ["Add app", "Add App", "App name"]);
  await clickText(frame, /Add App/i).catch(() => clickText(frame, /Add app/i));
  frame = await bestFrame(page, ["App name", "Package name", "Default language"]);
  await fillByLabel(frame, /App name/i, projectName);
  await fillByLabel(frame, /Package name/i, packageName);
  await selectDropdown(frame, /Category/i, "Game");
  await selectDropdown(frame, /Language|Default language/i, "English (US)");
  await clickText(frame, /^OK$/i);
  await delay(6000);

  const agcAppId = await page.evaluate(() => {
    const text = document.body.innerText || "";
    return text.match(/App ID\s*[:：]?\s*(\d{8,})/i)?.[1] || location.href.match(/myApp\/(\d+)/)?.[1] || null;
  }).catch(() => null);
  await updateResult(resultId, { agcAppId: agcAppId || undefined });
}

async function configureAdsApp(page: Page, resultId: string, settings: AppsAdsSettings, target: { projectName: string; agcAppId: string; preferLast: boolean }) {
  await updateResult(resultId, { step: "Opening Huawei Ads app management" });
  await ensureLoggedIn(page, ADS_APPS_URL);
  await delay(5000);
  await updateResult(resultId, { step: target.preferLast ? "Selecting newest app in Ads" : "Selecting verified existing app in Ads" });
  await chooseAdsApp(page, target);
  const frame = await bestFrame(page, ["SHA-256", "fingerprint", "Ad unit", "Add ad unit"]);

  await updateResult(resultId, { step: "Saving SHA-256 fingerprint" });
  const maybeSettings = await clickText(frame, /Setting|Settings|Configure/i).then(() => true).catch(() => false);
  await delay(maybeSettings ? 1200 : 0);
  await fillByLabel(await bestFrame(page, ["SHA-256", "fingerprint"]), /SHA-?256|fingerprint/i, settings.fingerprint);
  await clickText(await bestFrame(page, ["Save", "OK"]), /^(Save|OK)$/i).catch(() => undefined);
  await delay(2500);
}

async function createAdUnit(page: Page, resultId: string, type: AdUnitType, text: string): Promise<string> {
  await updateResult(resultId, { step: `Creating ${type} ad unit` });
  const frame = await bestFrame(page, ["Ad unit", "Add ad unit", "Placement name"]);
  await clickText(frame, /Add ad unit|Create ad unit|New ad unit/i);
  const form = await bestFrame(page, ["Ad format", "Ad type", "Placement name"]);
  await selectDropdown(form, /Ad format|Ad type|Type/i, type);
  await fillByLabel(form, /Ad unit name|Placement name|Name/i, `${type} Ad`);
  await fillByLabel(form, /Description|Text/i, text).catch(() => undefined);
  await clickText(form, /^(OK|Submit|Create|Save)$/i);
  await delay(4000);
  const id = await page.evaluate((typeName) => {
    const text = document.body.innerText || "";
    const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const near = lines.find((line, idx) => line.includes(typeName) && /\d{8,}/.test(lines.slice(idx, idx + 5).join(" ")));
    return (near || text).match(/\b\d{8,}\b/)?.[0] || null;
  }, type).catch(() => null);
  if (!id) throw new Error(`Could not read ${type} ad unit ID after creation.`);
  return id;
}

export async function runAppsAdsResult(resultId: string, mode: "APP_ONLY" | "ADS_ONLY" | "BOTH", settings: AppsAdsSettings) {
  const result = await prisma.appsAdsResult.findUniqueOrThrow({ where: { id: resultId } });
  const packageName = result.packageName;
  const projectName = result.projectName || deriveProjectName(packageName);
  let browser: Browser | null = null;
  try {
    await updateResult(resultId, { status: "RUNNING", step: "Connecting to Huawei browser", errorMessage: null });
    browser = await chromium.connectOverCDP(CDP_URL);
    const context: BrowserContext = browser.contexts()[0] || await browser.newContext();
    const page = await context.newPage();

    let verifiedAgcAppId: string | null = null;
    if (mode === "APP_ONLY" || mode === "BOTH") {
      await createAgcProjectAndApp(page, resultId, packageName, projectName);
      verifiedAgcAppId = await verifyAgcAppByPackage(resultId, packageName);
    } else if (mode === "ADS_ONLY") {
      verifiedAgcAppId = await verifyAgcAppByPackage(resultId, packageName);
    }

    if (mode === "ADS_ONLY" || mode === "BOTH") {
      if (!verifiedAgcAppId) throw new Error("Verified AGC app ID missing; refusing to start Ads flow.");
      await configureAdsApp(page, resultId, settings, { projectName, agcAppId: verifiedAgcAppId, preferLast: mode === "BOTH" });
      const adUnitIds: Partial<Record<AdUnitType, string>> = {};
      for (const type of AD_UNIT_TYPES) adUnitIds[type] = await createAdUnit(page, resultId, type, settings.texts[type]);
      await updateResult(resultId, { adUnitIds });
    }

    await page.close().catch(() => undefined);
    await updateResult(resultId, { status: "SUCCEEDED", step: "Done", errorMessage: null });
  } catch (err) {
    await updateResult(resultId, { status: "FAILED", errorMessage: err instanceof Error ? err.message : String(err) });
    throw err;
  } finally {
    // Keep the persistent Huawei browser/session alive; this worker only opened
    // a CDP attachment and page. Playwright does not expose a safe CDP
    // "disconnect" primitive here, so intentionally avoid browser.close().
  }
}
