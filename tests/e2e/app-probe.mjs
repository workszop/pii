// End-to-end probe of the screen. Usage: node tests/e2e/app-probe.mjs http://127.0.0.1:8930/
// Playwright is not a dependency of this repo: point PLAYWRIGHT at its index.mjs, or install it and leave the variable unset.
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] || 'http://127.0.0.1:8930/';
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(10000);

const foreign = [];
const errors = [];
function watch(pg, tag = '') {
  pg.on('request', (r) => {
    const u = r.url();
    if (/^(data|blob):/.test(u)) return;
    if (new URL(u).hostname !== '127.0.0.1') foreign.push(u);
  });
  pg.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}console.error: ` + m.text().slice(0, 300)); });
  pg.on('pageerror', (e) => errors.push(`${tag}pageerror: ` + String(e).slice(0, 300)));
}
watch(page);

let failed = 0;
function check(cond, msg) {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed++;
}
const text = (sel) => page.$eval(sel, (el) => el.textContent);
const value = (sel) => page.$eval(sel, (el) => el.value);
const PLACEHOLDER = /\[[A-Z_]+_\d+\]/;

// Bounding boxes of the step 1-2 buttons are inside the viewport without scrolling (I4).
async function buttonsAboveFold(label) {
  await page.evaluate(() => scrollTo(0, 0));
  const r = await page.evaluate(() => ['#analyze', '#sample', '#copy-safe'].map((sel) => {
    const b = document.querySelector(sel).getBoundingClientRect();
    return { sel, top: Math.round(b.top), bottom: Math.round(b.bottom), ok: b.top >= 0 && b.bottom <= innerHeight && b.height > 0 };
  }));
  for (const b of r) check(b.ok, `${label}: ${b.sel} visible without scrolling (${b.top}-${b.bottom})`);
}
// Selects `word` (nth occurrence) inside #review and labels it through the popover.
async function markInReview(word, label, nth = 0) {
  await page.evaluate(([w, k]) => {
    const review = document.getElementById('review');
    const walker = document.createTreeWalker(review, NodeFilter.SHOW_TEXT);
    let n; let seen = 0;
    while ((n = walker.nextNode())) {
      let i = n.data.indexOf(w);
      while (i >= 0) {
        if (seen++ === k) {
          const r = document.createRange();
          r.setStart(n, i); r.setEnd(n, i + w.length);
          const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
          review.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          return;
        }
        i = n.data.indexOf(w, i + 1);
      }
    }
    throw new Error('not found in review: ' + w);
  }, [word, nth]);
  await page.waitForSelector('#popover:not([hidden])');
  await page.click(`#popover button[data-label="${label}"]`);
}
async function analyzeText(t) {
  if (await page.getAttribute('#pane-input', 'data-view') !== 'edit') await page.click('#edit');
  await page.fill('#input', t);
  await page.click('#analyze');
  await page.waitForSelector('body[data-status="done"]', { timeout: 60000 });
}

async function noOverflow(label) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(over <= 0, `${label}: no horizontal overflow (${over}px)`);
}
async function noOverlap(label) {
  // The four panes and the category card must not intersect each other.
  const boxes = await page.$$eval('[data-pane]', (els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { id: e.dataset.pane, x: r.left, y: r.top + scrollY, w: r.width, h: r.height };
  }));
  const hits = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) hits.push(`${a.id}/${b.id}`);
    }
  }
  check(hits.length === 0, `${label}: panes do not overlap ${hits.join(' ')}`);
  return boxes;
}
async function shots(name) {
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: join(OUT, `${name}-1440-view.png`) });
  await page.screenshot({ path: join(OUT, `${name}-1440.png`), fullPage: true });
  await noOverflow(`${name} 1440`);
  await noOverlap(`${name} 1440`);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(150);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: join(OUT, `${name}-1024-view.png`) });
  await page.screenshot({ path: join(OUT, `${name}-1024.png`), fullPage: true });
  await noOverflow(`${name} 1024`);
  await noOverlap(`${name} 1024`);
  const hint = await page.$eval('#mode-hint', (h) => { const r = h.getBoundingClientRect(); return { w: r.width, h: r.height, vis: getComputedStyle(h).display !== 'none' }; });
  check(hint.vis && hint.w > 40 && hint.h > 0, `${name} 1024: mode explanation shown (${Math.round(hint.w)}x${Math.round(hint.h)})`);
  await page.setViewportSize({ width: 820, height: 1000 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(OUT, `${name}-820.png`), fullPage: true });
  await noOverflow(`${name} 820`);
  const b = await noOverlap(`${name} 820`);
  const p1 = b.find((x) => x.id === 'input'); const p2 = b.find((x) => x.id === 'safe');
  check(p2.y >= p1.y + p1.h - 1, `${name} 820: panes stacked`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);
}

try {
  console.log('1. load, wait for model');
  await page.goto(url, { waitUntil: 'load' });
  check(await page.getAttribute('body', 'data-status') === 'idle', 'body data-status is idle');
  await page.waitForSelector('#model-status[data-state="ready"]', { timeout: 180000 });
  check(/Model gotowy/.test(await text('#model-status')), 'model status says "Model gotowy"');
  const chip = await text('#model-status .ms-text');
  check(/^Model gotowy · \d+ (wątek|wątki|wątków)$/.test(chip), `model chip shows the thread count: "${chip}"`);
  await buttonsAboveFold('first load 1440x900');
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(150);
  await buttonsAboveFold('first load 1024x768');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);

  console.log('2. sample text');
  await page.click('#sample');
  const st = await page.getAttribute('body', 'data-status');
  if (st === 'analyzing') check(await page.$eval('#copy-safe', (b) => b.disabled), 'copy disabled while analyzing');
  else console.log('  (analysis already finished; copy-while-analyzing not observed)');
  await page.waitForSelector('body[data-status="done"]', { timeout: 60000 });
  check(await page.$eval('#copy-safe', (b) => !b.disabled), 'copy enabled when done');
  check((await page.$$('#review mark')).length > 0, 'review shows marks');
  const took = await text('#analysis-time');
  check(/^analiza: \d+,\d s$/.test(took), `analysis time shown: "${took}"`);
  await shots('step2');

  console.log('3. safe text (remove mode)');
  let safe = await text('#safe');
  for (const s of ['Kowalski', 'Nowak', 'Wiśniewski', 'Zieliński', 'Lewandowsk', '85051412345', '601 234 567',
    'jan.kowalski@example.com', '7811234567', '1090 1014']) check(!safe.includes(s), `safe lacks ${s}`);
  check(safe.includes('[OSOBA_1]'), 'safe has [OSOBA_1]');
  check(safe.includes('14 350 zł'), 'safe keeps 14 350 zł');
  const nums = [...new Set([...safe.matchAll(/\[OSOBA_(\d+)\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  check(nums.length > 0 && nums.every((n, i) => n === i + 1), `person placeholders consecutive from 1: ${nums.join(',')}`);

  console.log('4. restore (remove mode)');
  await page.fill('#answer', safe);
  let restored = await text('#restored');
  check(!PLACEHOLDER.test(restored), `restored has no [LABEL_n] placeholder ${(restored.match(PLACEHOLDER) || [''])[0]}`);
  for (const s of ['Jan Kowalski', '85051412345', 'Piotr Wiśniewski', 'jan.kowalski@example.com', 'PL61 1090 1014 0000 0712 1981 2874']) {
    check(restored.includes(s), `restored has ${s}`);
  }

  console.log('4b. leftover placeholders are flagged in pane 4');
  check(await page.isHidden('#leftovers'), 'no leftover warning for a clean restore');
  await page.fill('#answer', safe + '\nDopisek: [OSOBA_98] oraz [OSOBA_99].');
  check(await page.isVisible('#leftovers'), 'leftover warning shown');
  const lo = await text('#leftovers');
  check(lo === 'W odpowiedzi zostały 2 niepodmienione zastępniki. Sprawdź zaznaczone miejsca.', `leftover text: "${lo}"`);
  const loMarks = await page.$$eval('#restored mark.leftover', (ms) => ms.map((m) => m.textContent));
  check(loMarks.join('|') === '[OSOBA_98]|[OSOBA_99]', `leftovers highlighted: ${loMarks.join('|')}`);
  await page.fill('#answer', safe);
  check(await page.isHidden('#leftovers'), 'warning hidden again');

  console.log('5. replace mode');
  await page.click('#mode-replace');
  safe = await text('#safe');
  check(!safe.includes('[OSOBA_'), 'safe has no [OSOBA_');
  for (const s of ['Kowalski', 'Nowak', 'Wiśniewski', 'Zieliński', 'Lewandowsk', '85051412345', '601 234 567',
    'jan.kowalski@example.com', '7811234567', '1090 1014']) check(!safe.includes(s), `safe lacks ${s}`);
  for (const s of ['Słowackiego', 'Poznań', 'Poznaniu', 'Sobieskiego', 'Luboniu', '60-822']) {
    const ok = !safe.includes(s);
    check(ok, `replace: safe lacks ${s}`);
    if (!ok) {
      const cover = await page.$$eval('#review mark', (ms, w) => ms.filter((m) => m.textContent.includes(w))
        .map((m) => `${m.dataset.label}[${m.dataset.start},${m.dataset.end}]="${m.textContent}"`), s);
      const sur = await page.$$eval('#safe .sur', (ss, w) => ss.filter((x) => x.textContent.includes(w))
        .map((x) => `${x.dataset.label}->"${x.textContent}"`), s);
      console.log(`    diag ${s}: review marks ${JSON.stringify(cover)}; surrogates ${JSON.stringify(sur)}`);
    }
  }
  await page.fill('#answer', safe);
  restored = await text('#restored');
  for (const s of ['Kowalski', '85051412345', 'jan.kowalski@example.com']) check(restored.includes(s), `restored has ${s}`);
  await shots('step5');

  console.log('6. unmark first person');
  const before = Number(await text('#count'));
  const first = await page.$('#review mark[data-group="osoby"]');
  const name = await first.textContent();
  await first.click();
  const after = Number(await text('#count'));
  check(after < before, `count dropped ${before} -> ${after}`);
  check((await text('#safe')).includes(name), `safe shows "${name}" again`);

  console.log('6b. unmark with the keyboard');
  const k0 = Number(await text('#count'));
  await page.focus('#review mark[data-group="osoby"]');
  await page.keyboard.press('Shift'); // a keyboard event, so :focus-visible applies
  const ring = await page.evaluate(() => {
    const m = document.activeElement;
    return { tag: m.tagName, tab: m.tabIndex, shadow: getComputedStyle(m).boxShadow, text: m.textContent };
  });
  check(ring.tag === 'MARK' && ring.tab === 0, 'mark is focusable (tabindex 0)');
  check(ring.shadow && ring.shadow !== 'none', `focused mark shows a focus ring (${ring.shadow.slice(0, 40)})`);
  await page.keyboard.press('Enter');
  const k1 = Number(await text('#count'));
  check(k1 === k0 - 1, `Enter unmarks: ${k0} -> ${k1}`);
  check((await text('#safe')).includes(ring.text), `safe shows "${ring.text}" after Enter`);
  check(await page.evaluate(() => document.activeElement.tagName) === 'MARK', 'focus stays on a mark');
  await page.keyboard.press(' ');
  check(Number(await text('#count')) === k1 - 1, 'Space unmarks');

  console.log('7. untick Osoby');
  await page.uncheck('#cat-osoby');
  check((await text('#safe')).includes('Kowalski'), 'safe contains Kowalski with Osoby off');
  await page.check('#cat-osoby');
  check(!(await text('#safe')).includes('Wiśniewski'), 'Osoby back on hides Wiśniewski');

  console.log('7b. manual mark by selection');
  const c0 = Number(await text('#count'));
  await page.evaluate(() => {
    const review = document.getElementById('review');
    const walker = document.createTreeWalker(review, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.data.indexOf('Octavia');
      if (i >= 0) {
        const r = document.createRange();
        r.setStart(n, i + 1); r.setEnd(n, i + 4); // "cta": must snap to "Octavia"
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        review.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        return;
      }
    }
  });
  await page.waitForSelector('#popover:not([hidden])');
  check(/Oznacz jako:/.test(await text('#popover')), 'popover "Oznacz jako:" shown');
  await page.click('#popover button[data-label="INNE"]');
  check(Number(await text('#count')) === c0 + 1, 'count +1 after manual mark');
  check(!(await text('#safe')).includes('Octavia'), 'safe lacks Octavia');
  check(await page.$eval('#review mark[data-label="INNE"]', (m) => m.textContent) === 'Octavia', 'manual mark snapped to "Octavia"');

  console.log('7c. edited text makes the safe version stale');
  await page.click('#edit');
  const analysed = await value('#input');
  await page.focus('#input');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Dopisek.');
  check(await page.$eval('#copy-safe', (b) => b.disabled), 'copy disabled when text changed');
  check(await page.getAttribute('#safe', 'data-stale') === 'true', '#safe dimmed (data-stale)');
  check((await text('#safe-state')) === 'Tekst się zmienił. Kliknij Znajdź dane.', 'stale hint shown');
  await page.fill('#input', analysed);
  check(await page.$eval('#copy-safe', (b) => !b.disabled), 'copy enabled again when text restored');
  await page.click('#analyze');
  check(await page.getAttribute('#pane-input', 'data-view') === 'review', 'unchanged text goes back to review');
  check(Number(await text('#count')) > 0 && (await page.$$('#review mark[data-label="INNE"]')).length === 1, 'marks kept for unchanged text');

  console.log('8. plain sentence');
  await page.click('#edit');
  await page.fill('#input', '');
  const plain = 'Brak danych osobowych w tym zdaniu.';
  await page.locator('#input').pressSequentially(plain);
  await page.click('#analyze');
  await page.waitForFunction((p) => document.body.dataset.status === 'done' && document.getElementById('safe').textContent === p, plain, { timeout: 60000 });
  check(await text('#safe') === plain, '#safe equals input');
  check(await text('#count') === '0', '#count is 0');
  check(errors.length === 0, 'no console errors so far');

  console.log('8b. paste over existing text starts analysis');
  await page.click('#edit');
  const pasted = 'Wczoraj dzwonił do mnie Jan Kowalski w sprawie umowy.';
  await page.evaluate((t) => {
    const i = document.getElementById('input');
    i.focus(); i.select();
    i.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
    i.value = t; // what the browser's default paste action does
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }, pasted);
  await page.waitForFunction(() => document.getElementById('pane-input').dataset.view === 'review'
    && document.body.dataset.status === 'done' && !document.getElementById('safe').textContent.includes('Brak'), null, { timeout: 60000 });
  check(!(await text('#safe')).includes('Kowalski'), 'pasted text analysed (Kowalski hidden)');

  console.log('8c. entities of earlier turns and manual marks are found again (I1)');
  await page.click('#new-session');
  await page.click('#mode-remove');
  const turn1 = 'Tomasz Wójcik ma wizytę w Medicover, gabinet przy Grunwaldzkiej.';
  await analyzeText(turn1);
  await markInReview('Medicover', 'PLACOWKA');
  await markInReview('Grunwaldzkiej', 'ADRES');
  let s8 = await text('#safe');
  check(!/Medicover|Grunwaldzk|Wójcik/.test(s8), `turn 1 hides all three: "${s8}"`);
  // a one-character edit keeps the manual marks
  await analyzeText(turn1 + '!');
  const kept = await page.$$eval('#review mark', (ms) => ms.map((m) => m.textContent));
  check(kept.includes('Medicover') && kept.includes('Grunwaldzkiej'), `manual marks survive an edit: ${kept.join('|')}`);
  const turn2 = 'Marto, dzwonili z Medicover w sprawie Wójcika: gabinet przy Grunwaldzkiej jest zamknięty do środy.';
  await analyzeText(turn2);
  s8 = await text('#safe');
  check(!/Medicover|Grunwaldzk|Wójcik/.test(s8), `turn 2 hides Medicover, Wójcika, Grunwaldzkiej: "${s8}"`);

  console.log('9. new session');
  await page.click('#new-session');
  check(await value('#input') === '', '#input empty');
  check(await text('#review') === '', '#review empty');
  check(await text('#safe') === '', '#safe empty');
  check(await value('#answer') === '', '#answer empty');
  check(await text('#restored') === '', '#restored empty');
  check(await page.getAttribute('body', 'data-status') === 'idle', 'body data-status idle');

  console.log('11. abandoned preview does not touch the session');
  await page.click('#mode-remove');
  const SAMPLE = await page.evaluate(() => import('/js/sample.js').then((m) => m.SAMPLE));
  await page.fill('#input', Array(10).fill(SAMPLE).join('\n\n'));
  await page.click('#analyze');
  check(await page.getAttribute('body', 'data-status') === 'analyzing', '10x sample is analyzing');
  check((await text('#safe')).includes('[OSOBA_'), 'rules-only preview shown while analyzing');
  await page.click('#edit');
  const one = 'Wczoraj dzwonił do mnie Jan Kowalski w sprawie umowy.';
  await page.fill('#input', one);
  await page.click('#analyze');
  await page.waitForFunction(() => document.body.dataset.status === 'done'
    && document.getElementById('safe').textContent.startsWith('Wczoraj'), null, { timeout: 120000 });
  const s11 = await text('#safe');
  check(s11.includes('[OSOBA_1]') && !/\[OSOBA_[2-9]/.test(s11), `one person is [OSOBA_1]: "${s11}"`);
} catch (e) {
  console.log('  FAIL exception:', String(e).slice(0, 500));
  failed++;
}

console.log('12. failed analysis and retry (stub worker)');
try {
  // Context-level route: it also covers the worker's own script request. The page is cross-origin
  // isolated, so the stub needs the same COEP header the real server sends.
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  p2.setDefaultTimeout(10000);
  watch(p2, '[stub] ');
  await ctx2.route('**/js/worker.js', (r) => r.fulfill({
    contentType: 'text/javascript',
    headers: { 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Opener-Policy': 'same-origin' },
    body: `let n = 0;
      self.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'load') self.postMessage({ type: 'ready', threads: 1 });
        else if (m.type === 'analyze') {
          n++;
          if (n === 1) self.postMessage({ type: 'error', id: m.id, message: 'stub failure' });
          else self.postMessage({ type: 'result', id: m.id, spans: [], ms: 1 });
        }
      };`,
  }));
  await p2.goto(url, { waitUntil: 'load' });
  await p2.waitForSelector('#model-status[data-state="ready"]');
  await p2.click('#sample');
  await p2.waitForSelector('body[data-status="error"]');
  const fail = 'Analiza nie powiodła się. Spróbuj ponownie.';
  check(await p2.textContent('#safe-state') === fail, 'failed analysis: state text');
  check(await p2.textContent('#warn-title') === fail, 'failed analysis: warning title differs from model-load failure');
  check(/Model gotowy/.test(await p2.textContent('#model-status')), 'model status still ready');
  await p2.click('#edit');
  await p2.click('#analyze'); // unchanged text: must retry, not keep the error
  await p2.waitForSelector('body[data-status="done"]');
  check(await p2.isHidden('#rules-only'), 'retry succeeded, warning gone');
  check(await p2.$eval('#copy-safe', (b) => !b.disabled), 'copy enabled after retry');
  await ctx2.close();
} catch (e) {
  console.log('  FAIL exception:', String(e).slice(0, 500));
  failed++;
}

console.log('13. model fails to load (rules only)');
try {
  const p3 = await browser.newPage({ viewport: { width: 1440, height: 1500 } });
  p3.setDefaultTimeout(15000);
  watch(p3, '[no-model] ');
  await p3.route('**/models/**', (r) => r.abort());
  await p3.goto(url, { waitUntil: 'load' });
  await p3.waitForSelector('#model-status[data-state="error"]');
  check(await p3.textContent('#model-status .ms-text') === 'Nie udało się wczytać modelu', 'load failure text');
  await p3.click('#sample');
  await p3.waitForSelector('body[data-status="done"]');
  check(await p3.textContent('#warn-title') === 'Nie udało się wczytać modelu', 'warning title: model-load failure');
  check(await p3.isHidden('#retry'), 'no retry button for a load failure');
  check(await p3.$eval('#copy-safe', (b) => b.disabled), 'copy disabled before ack');
  await p3.check('#ack');
  check(await p3.$eval('#copy-safe', (b) => !b.disabled), 'copy enabled after ack');
  const s13 = await p3.textContent('#safe');
  check(!s13.includes('Kowalski') && !s13.includes('85051412345'), 'rules-only hides Kowalski and PESEL');
  await p3.evaluate(() => scrollTo(0, 0));
  await p3.locator('#pane-safe').screenshot({ path: join(OUT, 'rules-only-safe-pane.png') });
  await p3.close();
} catch (e) {
  console.log('  FAIL exception:', String(e).slice(0, 500));
  failed++;
}

console.log('10. errors and requests');
check(errors.length === 0, `no console/page errors ${JSON.stringify(errors)}`);
check(foreign.length === 0, `all requests on 127.0.0.1 ${JSON.stringify(foreign)}`);
await browser.close();
console.log(failed ? `FAILED: ${failed}` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
