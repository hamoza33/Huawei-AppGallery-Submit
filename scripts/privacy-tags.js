// Configure the required Huawei AppGallery Privacy tags via the console UI.
//
// Required state:
//   Collect personal data: Yes
//   Service scenario: Analytics
//   Data items:
//     - Device information > Other hardware and software parameters/System settings
//     - App information > Basic app information
//
// The script is idempotent: it reuses existing selections, adds only missing
// items, saves only when needed, reloads the exact draft version, and verifies
// the persisted state before reporting success.
//
// Usage: node scripts/privacy-tags.js <appId> [cdpUrl] <versionId>
const { chromium } = require('playwright');
const { ensureLoggedIn } = require('./huawei-login-helper');

const APP_ID = process.argv[2];
const CDP_URL = process.argv[3] || process.env.CDP_URL || 'http://localhost:9222';
const VERSION_ID = (process.argv[4] || process.env.HUAWEI_VERSION_ID || '').replace(/^v/, '');
const TARGET_ITEMS = [
  { category: 'Device information', label: 'Other hardware and software parameters/System settings', value: 'D011005' },
  { category: 'App information', label: 'Basic app information', value: 'D010001' },
];

if (!APP_ID || !VERSION_ID) {
  console.error('Usage: node scripts/privacy-tags.js <appId> [cdpUrl] <versionId>');
  process.exit(1);
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function fail(message) { throw new Error(message); }

async function versionFrame(page) {
  let best = null;
  let bestLength = 0;
  for (const frame of page.frames()) {
    let text = '';
    try { text = await frame.locator('body').innerText(); } catch (_) {}
    const looksRight = frame.name() === 'mainIframeView' ||
      /appVersion|app-version|distribute\/appVersion/i.test(frame.url()) ||
      /Privacy tags|Collect personal data/i.test(text);
    if (looksRight && text.length > bestLength) {
      best = frame;
      bestLength = text.length;
    }
  }
  return bestLength > 300 ? best : null;
}

async function waitForVersionFrame(page) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const frame = await versionFrame(page);
    if (frame) {
      const ready = await frame.evaluate(() =>
        [...document.querySelectorAll('.el-form-item__label')]
          .some((element) => (element.textContent || '').trim() === 'Collect personal data:'),
      ).catch(() => false);
      if (ready) return frame;
    }
    await delay(1500);
  }
  fail('Huawei version iframe with Privacy tags did not load');
}

async function privacyState(frame) {
  return frame.evaluate((targets) => {
    const collectLabel = [...document.querySelectorAll('.el-form-item__label')]
      .find((element) => (element.textContent || '').trim() === 'Collect personal data:');
    const form = collectLabel?.parentElement?.parentElement;
    if (!collectLabel || !form) return { found: false };
    const collectRow = collectLabel.parentElement;
    const yes = [...collectRow.querySelectorAll('label.el-radio')]
      .find((label) => (label.textContent || '').trim() === 'Yes');
    const analytics = [...form.querySelectorAll('label.el-checkbox')]
      .find((label) => (label.textContent || '').trim() === 'Analytics');
    const rows = [...form.querySelectorAll('#pane-3 tbody tr')];
    const selectedRows = rows.map((row) =>
      [...row.querySelectorAll('input.el-input__inner')].map((input) => input.value).filter(Boolean),
    );
    return {
      found: true,
      yes: Boolean(yes?.classList.contains('is-checked')),
      analytics: Boolean(analytics?.classList.contains('is-checked')),
      itemCount: rows.length,
      items: Object.fromEntries(targets.map((target) => [target.label,
        selectedRows.some((values) => values.includes(target.category) && values.includes(target.label)),
      ])),
    };
  }, TARGET_ITEMS);
}

async function clickExactLabel(frame, selector, text, scopeSelector) {
  const clicked = await frame.evaluate(({ selector, text, scopeSelector }) => {
    const scope = scopeSelector ? document.querySelector(scopeSelector) : document;
    const label = [...(scope?.querySelectorAll(selector) || [])]
      .find((element) => (element.textContent || '').trim() === text);
    if (!label) return false;
    if (!label.classList.contains('is-checked')) label.click();
    return true;
  }, { selector, text, scopeSelector });
  if (!clicked) fail(`Huawei control not found: ${text}`);
}

async function selectDialogItem(frame, category, item) {
  const dialog = frame.locator('.el-dialog:visible').filter({ hasText: 'Add data items' });
  await dialog.waitFor({ state: 'visible', timeout: 15_000 });
  const tab = dialog.locator('[role="tab"]').filter({ hasText: new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
  if (await tab.count() !== 1) fail(`Privacy data category tab not found: ${category}`);
  await tab.click();
  await delay(400);
  const itemLabel = dialog.locator('label.el-checkbox').filter({ hasText: item });
  if (await itemLabel.count() !== 1) fail(`Privacy data item not found under ${category}: ${item}`);
  if (!(await itemLabel.evaluate((element) => element.classList.contains('is-checked')))) {
    await itemLabel.click();
    await delay(250);
  }
  if (!(await itemLabel.evaluate((element) => element.classList.contains('is-checked')))) {
    fail(`Privacy data item did not become checked under ${category}: ${item}`);
  }
  console.log(`Selected Privacy data item: ${category} > ${item}`);
}

async function dismissConfirmations(frame) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const button = frame.locator('.el-message-box:visible button, .el-dialog:visible button')
      .filter({ hasText: /^(OK|Confirm)$/ }).last();
    if (!(await button.count())) break;
    await button.click().catch(() => {});
    await delay(700);
  }
}

(async () => {
  console.log(`Connecting to Chrome CDP at ${CDP_URL}...`);
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  const page = await context.newPage();
  const versionUrl = `https://developer.huawei.com/consumer/en/service/josp/agc/index.html#/myApp/${APP_ID}/v${VERSION_ID}`;

  await ensureLoggedIn(page, versionUrl);
  let frame = await waitForVersionFrame(page);
  let before = await privacyState(frame);
  if (!before.found) fail('Collect personal data control was not found');
  console.log(`Privacy state before update: ${JSON.stringify(before)}`);

  let changed = false;
  if (!before.yes) {
    const yesClicked = await frame.evaluate(() => {
      const collectLabel = [...document.querySelectorAll('.el-form-item__label')]
        .find((element) => (element.textContent || '').trim() === 'Collect personal data:');
      const yes = [...(collectLabel?.parentElement?.querySelectorAll('label.el-radio') || [])]
        .find((label) => (label.textContent || '').trim() === 'Yes');
      if (!yes) return false;
      yes.click();
      return true;
    });
    if (!yesClicked) fail('Collect personal data: Yes control was not found');
    changed = true;
    await delay(700);
  }

  if (!before.analytics) {
    await clickExactLabel(frame, 'label.el-checkbox', 'Analytics');
    changed = true;
    await delay(700);
  }

  let current = await privacyState(frame);
  const missingItems = TARGET_ITEMS.filter((item) => !current.items?.[item.label]);
  if (missingItems.length) {
    const analyticsTab = frame.locator('[role="tab"]').filter({ hasText: /^Analytics$/ });
    if (await analyticsTab.count() !== 1) fail('Analytics privacy tab did not appear');
    await analyticsTab.click();
    await delay(500);

    const analyticsPane = frame.locator('.el-tab-pane:visible').filter({ hasText: /Add data items|Category/ });
    const add = analyticsPane.locator('a.el-link').filter({ hasText: /^Add$/ });
    if (await add.count() !== 1) fail('Analytics Add button was not found');
    await add.click();

    for (const item of missingItems) {
      await selectDialogItem(frame, item.category, item.label);
    }

    const ok = frame.locator('.el-dialog:visible button').filter({ hasText: /^OK$/ });
    if (await ok.count() !== 1) fail('Privacy data-item dialog OK button was not found');
    await ok.click();
    await delay(2500);
    const dialogStillVisible = await frame.locator('.el-dialog:visible').filter({ hasText: 'Add data items' }).count();
    if (dialogStillVisible) fail('Privacy data-item dialog did not close after OK');
    changed = true;
  }

  current = await privacyState(frame);
  if (process.env.PRIVACY_TAGS_DEBUG === "1") {
    console.log(`Privacy form after dialog OK: ${await frame.evaluate(() => {
      const label = [...document.querySelectorAll('.el-form-item__label')]
        .find((element) => (element.textContent || '').trim() === 'Collect personal data:');
      return label?.parentElement?.parentElement?.innerText || '';
    })}`);
  }
  const missingBeforeSave = TARGET_ITEMS.filter((item) => !current.items?.[item.label]);
  if (!current.yes || !current.analytics || missingBeforeSave.length) {
    fail(`Privacy tags are incomplete before Save: ${JSON.stringify(current)}`);
  }

  if (changed) {
    const save = frame.locator('button:visible').filter({ hasText: /^Save$/ });
    const enabledSave = save.filter({ hasNot: frame.locator('[disabled]') });
    const saveButton = (await enabledSave.count()) ? enabledSave.first() : save.first();
    if (!(await saveButton.count()) || await saveButton.isDisabled()) fail('Huawei Save button is unavailable for Privacy tags');
    await saveButton.click();
    await delay(2500);
    await dismissConfirmations(frame);
  } else {
    console.log('Required Privacy tags are already configured; skipping mutation');
  }

  await page.goto(versionUrl, { waitUntil: 'domcontentloaded', timeout: 40_000 });
  frame = await waitForVersionFrame(page);
  const after = await privacyState(frame);
  console.log(`Privacy state after save: ${JSON.stringify(after)}`);
  const missingAfterSave = TARGET_ITEMS.filter((item) => !after.items?.[item.label]);
  if (!after.yes || !after.analytics || missingAfterSave.length) {
    fail(`Privacy tags did not persist: ${JSON.stringify(after)}`);
  }

  console.log('PRIVACY_TAGS_SUCCESS');
  await page.close();
  process.exit(0);
})().catch((error) => {
  console.error(`PRIVACY_TAGS_FAILED: ${error.message}`);
  process.exit(1);
});
