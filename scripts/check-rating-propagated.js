// Rating propagation check via Huawei console + Connect API.
//
// Huawei's app-info `contentRate` can remain empty even after the console has
// persisted a visible "Your current rating" record. The console is therefore
// checked first; the API is retained as a secondary signal.
//
// Output: the LAST line of stdout is
//   RATING_PROPAGATED: {"propagated": bool, "contentRate": "...", "summary": "..."}
// Load .env manually (dotenv not installed in worker scripts)
(() => {
  try {
    const fs = require('fs');
    const env = fs.readFileSync(require('path').join(__dirname, '..', '.env'), 'utf8');
    for (const line of env.split('\n')) {
      const m = line.match(/^([^#=]+)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch (_) {}
})();
const fetch = require('node-fetch');
const { chromium } = require('playwright');
const { ensureLoggedIn } = require('./huawei-login-helper');

const APP_ID = process.argv[2];
const CDP_URL = process.argv[3] || process.env.CDP_URL || 'http://localhost:9222';
const VERSION_ID = (process.argv[4] || process.env.HUAWEI_VERSION_ID || '').replace(/^v/, '');

if (!APP_ID) {
  console.error('Usage: node scripts/check-rating-propagated.js <appId>');
  process.exit(1);
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function getApiToken() {
  const { HUAWEI_AGC_CLIENT_ID, HUAWEI_AGC_CLIENT_SECRET } = process.env;
  if (!HUAWEI_AGC_CLIENT_ID || !HUAWEI_AGC_CLIENT_SECRET) {
    throw new Error('HUAWEI_AGC_CLIENT_ID / HUAWEI_AGC_CLIENT_SECRET not set');
  }
  const r = await fetch('https://connect-api.cloud.huawei.com/api/oauth2/v1/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: HUAWEI_AGC_CLIENT_ID, client_secret: HUAWEI_AGC_CLIENT_SECRET, grant_type: 'client_credentials' }),
  });
  const d = await r.json();
  if (!d.access_token) throw new Error('Failed to get API token: ' + JSON.stringify(d));
  return d.access_token;
}

async function checkApi(appId) {
  const token = await getApiToken();
  const { HUAWEI_AGC_CLIENT_ID } = process.env;
  const r = await fetch(`https://connect-api.cloud.huawei.com/api/publish/v2/app-info?appId=${appId}&releaseType=1`, {
    headers: { 'Authorization': `Bearer ${token}`, 'client_id': HUAWEI_AGC_CLIENT_ID },
  });
  const d = await r.json();
  return d.appInfo?.contentRate || '';
}

async function checkConsole(appId, versionId) {
  if (!versionId) return { propagated: false, summary: 'versionId unavailable for console check' };
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  const page = await context.newPage();
  const target = `https://developer.huawei.com/consumer/en/service/josp/agc/index.html#/myApp/${appId}/v${versionId}`;
  await ensureLoggedIn(page, target);
  let frame = null;
  for (let i = 0; i < 15; i++) {
    await delay(1500);
    for (const candidate of page.frames()) {
      let text = '';
      try { text = await candidate.evaluate(() => document.body?.innerText || ''); } catch (_) {}
      if (/Content rating|Rate by age/i.test(text)) { frame = candidate; break; }
    }
    if (frame) break;
  }
  if (!frame) { await page.close(); return { propagated: false, summary: 'version frame unavailable' }; }
  await frame.evaluate(() => {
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
  const panel = await frame.evaluate(() => {
    const dlg = [...document.querySelectorAll('.el-dialog')].find((x) => x.offsetParent !== null && /Complete age rating/i.test(x.textContent || ''));
    return dlg ? (dlg.textContent || '').replace(/\s+/g, ' ') : '';
  });
  await page.close();
  const propagated = /Your current rating.*Submitted.*(?:3\+|7\+|12\+|16\+|18\+|BrazilAL)/i.test(panel);
  return { propagated, summary: propagated ? `console rating persisted: ${panel.slice(0, 180)}` : `console rating not visible: ${panel.slice(0, 180)}` };
}

(async () => {
  let result;
  try {
    const consoleState = await checkConsole(APP_ID, VERSION_ID);
    if (consoleState.propagated) {
      console.log(`[check-rating-propagated] ${consoleState.summary}`);
      console.log('RATING_PROPAGATED: ' + JSON.stringify({ propagated: true, contentRate: '', summary: consoleState.summary }));
      process.exit(0);
    }
    const contentRate = await checkApi(APP_ID);
    const propagated = !!(contentRate && contentRate.length > 0);
    const summary = propagated
      ? `contentRate="${contentRate}"`
      : 'contentRate is still empty';
    console.log(`[check-rating-propagated] ${summary}`);
    console.log('RATING_PROPAGATED: ' + JSON.stringify({ propagated, contentRate, summary }));
    process.exit(0);
  } catch (err) {
    const msg = (err && err.message) || String(err);
    console.error('[check-rating-propagated] ERROR: ' + msg);
    console.log('RATING_PROPAGATED: ' + JSON.stringify({ propagated: false, contentRate: '', summary: 'error: ' + msg }));
    process.exit(0);
  }
})();
