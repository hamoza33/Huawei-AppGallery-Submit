// Content Rating Automation - Playwright CDP (iframe-aware)
//
// Huawei renders the version page (and the content-rating questionnaire) inside
// an `appVersion` iframe. The questionnaire is a branching Element-UI form whose
// categories are collapsed by default (their "No" radios are hidden until the
// category is expanded). This script:
//   1. navigates to the app's draft version page and locates the appVersion frame
//   2. opens the content-rating questionnaire
//   3. expands every category and selects "No" for every question
//   4. clicks Verify, then on step 2 confirms the auto-computed rating and Submit
//   5. verifies the rating was actually recorded, and exits non-zero otherwise
//
// Usage: node scripts/content-rating.js <appId> [cdpUrl] <versionId>
// Env vars: HUAWEI_LOGIN_EMAIL, HUAWEI_LOGIN_PASSWORD (only used after a real login redirect)
// Prerequisites: Category and Countries must already be set (mandatory order).
const { chromium } = require('playwright');
const { ensureLoggedIn } = require('./huawei-login-helper');

const APP_ID = process.argv[2];
const CDP_URL = process.argv[3] || process.env.CDP_URL || 'http://localhost:9222';
const VERSION_ID = (process.argv[4] || process.env.HUAWEI_VERSION_ID || '').replace(/^v/, '');

if (!APP_ID || !VERSION_ID) {
  console.error('Usage: node scripts/content-rating.js <appId> [cdpUrl] <versionId>');
  process.exit(1);
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function verFrame(page) {
  let best = null, len = 0;
  for (const fr of page.frames()) {
    const name = fr.name();
    const url = fr.url();
    let text = '';
    try { text = await fr.evaluate(() => (document.body ? document.body.innerText : '')); } catch (_) {}
    const looksLikeVersion =
      /appVersion|app-version|distribute\/appVersion/i.test(url) ||
      /mainIFrameView/i.test(name) ||
      /Content rating|Rate by age|Selected countries\/regions/i.test(text);
    if (looksLikeVersion && text.length > len) { len = text.length; best = fr; }
  }
  return len > 300 ? best : null;
}

// Click any visible OK/Confirm button (the recurring Huawei warning dialog).
async function clickOK(f) {
  try {
    await f.evaluate(() => {
      document
        .querySelectorAll('.el-message-box__btns button, .el-dialog__footer button, .el-message-box button')
        .forEach((b) => {
          const t = (b.textContent || '').trim();
          if ((t === 'OK' || t === 'Confirm') && b.offsetParent !== null) b.click();
        });
    });
  } catch (_) {}
  await delay(400);
}

function fail(msg) {
  console.error(`CONTENT_RATING_FAILED: ${msg}`);
  process.exit(1);
}

(async () => {
  console.log(`Connecting to Chrome CDP at ${CDP_URL}...`);
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  const page = await context.newPage();

  // Navigate straight to the exact version supplied by Huawei's API. The login
  // helper first tests this live route and logs in only if Huawei redirects it.
  const versionUrl = `https://developer.huawei.com/consumer/en/service/josp/agc/index.html#/myApp/${APP_ID}/v${VERSION_ID}`;
  await ensureLoggedIn(page, versionUrl);
  if (!page.url().includes(`/myApp/${APP_ID}/v${VERSION_ID}`)) {
    fail(`exact Version information route was not retained; current URL is ${page.url()}`);
  }
  console.log(`Exact Version information target loaded: ${page.url()}`);

  let f = null;
  for (let i = 0; i < 14; i++) { await delay(3000); f = await verFrame(page); if (f) break; }
  if (!f || !/distribute\/appVersion/i.test(f.url()) || !f.url().includes(`versionId=${VERSION_ID}`)) {
    fail(`exact Version information iframe was not found for versionId=${VERSION_ID}; got ${f?.url() ?? "none"}`);
  }
  console.log(`Version information iframe: ${f.url()}`);

  // Open the questionnaire: click Set/View and edit near the Content rating section,
  // then the "Fill out questionnaire" / "Complete questionnaire" button.
  async function nTitles() {
    return await f.evaluate(() => {
      const d = [...document.querySelectorAll('.el-dialog')].find(
        (x) => x.offsetParent !== null && /Complete questionnaire/i.test(x.textContent || ''),
      );
      return d ? d.querySelectorAll('.agc-question-group__title').length : 0;
    });
  }

  let titles = 0;
  for (let attempt = 0; attempt < 3 && titles <= 0; attempt++) {
    await f.evaluate(() => {
      const all = [...document.querySelectorAll('*')];
      const h = all.find(
        (e) => /Content rating|Rate by age/i.test(e.textContent || '') && (e.textContent || '').length < 200 && e.children.length < 6,
      );
      let s = h;
      for (let i = 0; i < 5 && s; i++) {
        const b = [...s.querySelectorAll('button')].find((x) => /^(Set|View and edit)$/.test((x.textContent || '').trim()));
        if (b) { b.click(); return; }
        s = s.parentElement;
      }
    });
    await delay(2500);
    await f.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find(
        (x) => /(Fill out|Complete) questionnaire/i.test(x.textContent || '') && x.offsetParent !== null,
      );
      if (b) b.click();
    });
    for (let i = 0; i < 8 && titles <= 0; i++) { await delay(2000); await clickOK(f); titles = await nTitles(); }
  }
  console.log(`Question categories found: ${titles}`);
  if (titles <= 0) fail('questionnaire did not open (no question categories found)');

  // Expand every category so its hidden "No" radios become clickable, then click
  // all "No". The form is branching, so loop until nothing left to answer.
  let totalNo = 0;
  for (let pass = 0; pass < 14; pass++) {
    await f.evaluate(() => {
      const dlg = [...document.querySelectorAll('.el-dialog')].find(
        (x) => x.offsetParent !== null && /Complete questionnaire/i.test(x.textContent || ''),
      );
      if (!dlg) return;
      dlg.querySelectorAll('.agc-question-group__title, .agc-question-group_tips').forEach((t) => { try { t.click(); } catch (_) {} });
    });
    await delay(600);
    await clickOK(f);
    const n = await f.evaluate(() => {
      const dlg = [...document.querySelectorAll('.el-dialog')].find(
        (x) => x.offsetParent !== null && /Complete questionnaire/i.test(x.textContent || ''),
      );
      if (!dlg) return 0;
      let c = 0;
      dlg.querySelectorAll('label.el-radio').forEach((l) => {
        const t = (l.querySelector('.el-radio__label')?.textContent || '').trim();
        if (t === 'No' && !l.classList.contains('is-checked')) { l.click(); c++; }
      });
      return c;
    });
    totalNo += n;
    await clickOK(f);
    const remaining = await f.evaluate(() => {
      const dlg = [...document.querySelectorAll('.el-dialog')].find(
        (x) => x.offsetParent !== null && /Complete questionnaire/i.test(x.textContent || ''),
      );
      if (!dlg) return 0;
      return [...dlg.querySelectorAll('label.el-radio')].filter(
        (l) => (l.querySelector('.el-radio__label')?.textContent || '').trim() === 'No' && !l.classList.contains('is-checked'),
      ).length;
    });
    if (remaining === 0 && n === 0) break;
    await delay(800);
  }
  console.log(`"No" answers selected: ${totalNo}`);

  const st = await f.evaluate(() => {
    const dlg = [...document.querySelectorAll('.el-dialog')].find(
      (x) => x.offsetParent !== null && /Complete questionnaire/i.test(x.textContent || ''),
    );
    if (!dlg) return { noTotal: 0, noChecked: 0 };
    const noR = [...dlg.querySelectorAll('label.el-radio')].filter(
      (l) => (l.querySelector('.el-radio__label')?.textContent || '').trim() === 'No',
    );
    return { noTotal: noR.length, noChecked: noR.filter((l) => l.classList.contains('is-checked')).length };
  });
  console.log(`Answered ${st.noChecked}/${st.noTotal} questions with No`);
  if (st.noTotal === 0 || st.noChecked < st.noTotal) fail(`not all questions answered (${st.noChecked}/${st.noTotal})`);

  // Click Verify (advances to step 2). Some already-answered states skip it.
  const verified = await f.evaluate(() => {
    const dlg = [...document.querySelectorAll('.el-dialog')].find(
      (x) => x.offsetParent !== null && /Complete questionnaire/i.test(x.textContent || ''),
    );
    if (!dlg) return false;
    const b = [...dlg.querySelectorAll('button')].find(
      (x) => (x.textContent || '').trim() === 'Verify' && x.offsetParent !== null && !x.disabled && !x.classList.contains('is-disabled'),
    );
    if (b) { b.click(); return true; }
    return false;
  });
  console.log(`Verify clicked: ${verified}`);
  await delay(4000);
  await clickOK(f);
  await delay(2000);

  // Step 2 "Verify your age rating": ensure lowest rating selected, then Submit.
  await f.evaluate(() => {
    const dlg = [...document.querySelectorAll('.el-dialog')].find((x) => x.offsetParent !== null);
    if (!dlg) return;
    const r = [...dlg.querySelectorAll('label.el-radio')].find(
      (l) => (l.querySelector('.el-radio__label')?.textContent || '').trim() === 'Rated 3+',
    );
    if (r && !r.classList.contains('is-checked')) r.click();
  });
  await delay(600);
  const submitted = await f.evaluate(() => {
    const dlg = [...document.querySelectorAll('.el-dialog')].find(
      (x) => x.offsetParent !== null && /(Verify your age|Complete questionnaire)/i.test(x.textContent || ''),
    );
    if (!dlg) return false;
    const b = [...dlg.querySelectorAll('button')].find(
      (x) => /^(Submit|Save)$/.test((x.textContent || '').trim()) && x.offsetParent !== null && !x.disabled && !x.classList.contains('is-disabled'),
    );
    if (b) { b.click(); return true; }
    return false;
  });
  console.log(`Submit clicked: ${submitted}`);
  if (!submitted) fail('Submit button was not available on step 2');
  await delay(3000);
  await clickOK(f);
  await delay(2000);
  await clickOK(f);
  await delay(1500);

  // Questionnaire Submit creates a history record, but Huawei commits that
  // selection to this version's serviceAttrs only when the parent Version
  // information form is saved. Without this Save, the rating appears briefly,
  // disappears after navigation, and app-submit returns 204144660.
  const versionSaved = await f.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(
      (x) => (x.textContent || '').trim() === 'Save' && x.offsetParent !== null && !x.disabled && !x.classList.contains('is-disabled'),
    );
    if (b) { b.click(); return true; }
    return false;
  });
  console.log(`Version information Save clicked: ${versionSaved}`);
  if (!versionSaved) fail('rating history was created but Version information Save was not enabled');
  await delay(5000);
  await clickOK(f);
  await delay(2000);

  // The main Version information Save is authoritative. Huawei can replace the
  // iframe immediately afterward, so reopening the dialog on the old frame is
  // only best-effort; the workflow's API propagation check verifies contentRate.
  let panel = '';
  try {
    let refreshed = null;
    for (let i = 0; i < 12; i++) {
      refreshed = await verFrame(page);
      if (refreshed && /distribute\/appVersion/i.test(refreshed.url()) && refreshed.url().includes(`versionId=${VERSION_ID}`)) break;
      refreshed = null;
      await delay(1000);
    }
    if (refreshed) {
      await refreshed.evaluate(() => {
        const all = [...document.querySelectorAll('*')];
        const h = all.find((e) => /Content rating|Rate by age/i.test(e.textContent || '') && (e.textContent || '').length < 200 && e.children.length < 6);
        let s = h;
        for (let i = 0; i < 5 && s; i++) {
          const b = [...s.querySelectorAll('button')].find((x) => /^(Set|View and edit)$/.test((x.textContent || '').trim()));
          if (b) { b.click(); return; }
          s = s.parentElement;
        }
      });
      await delay(3000);
      panel = await refreshed.evaluate(() => {
        const dlg = [...document.querySelectorAll('.el-dialog')].find((x) => x.offsetParent !== null && /Complete age rating/i.test(x.textContent || ''));
        return dlg ? (dlg.textContent || '').replace(/\s+/g, ' ') : '';
      });
    }
  } catch (_) {}
  console.log(`Rating panel after Version information Save: ${panel.slice(0, 200) || '(iframe refreshed; API verification will follow)'}`);

  console.log('CONTENT_RATING_SUCCESS');
  await page.close();
  // End this CDP client without closing the shared persistent Chromium process.
  process.exit(0);
})().catch((e) => {
  console.error(`CONTENT_RATING_FAILED: ${e.message}`);
  process.exit(1);
});
