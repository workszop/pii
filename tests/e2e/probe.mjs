// Playwright is not a dependency of this repo: point PLAYWRIGHT at its index.mjs, or install it and leave the variable unset.
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');

const url = process.argv[2];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
const foreign = [];
const origin = new URL(url).host;
page.on('request', (r) => {
  const u = r.url();
  if (/^(data|blob):/.test(u)) return;
  if (new URL(u).host !== origin) foreign.push(u);
});
page.on('console', (m) => { if (m.type() === 'error') console.log('console.error:', m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('pageerror:', String(e).slice(0, 300)));
await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('#out:not([data-status="running"])', { timeout: 120000 });
const status = await page.getAttribute('#out', 'data-status');
const text = await page.textContent('#out');
console.log('status:', status);
console.log(text);
console.log('foreign requests:', JSON.stringify(foreign));
await browser.close();
if (foreign.length || status !== 'done') process.exit(1);
