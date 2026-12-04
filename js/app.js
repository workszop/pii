// The screen: paste text, review detections, copy the safe version, restore the model's answer.
import { detectRules } from './rules.js';
import { detectNames, detectOrgs } from './name-rules.js';
import { mergeSpans } from './merge.js';
import { GROUPS, groupOf, defaultEnabled } from './categories.js';
import { Session } from './session.js';
import { SAMPLE } from './sample.js';

// ─── Constants ───
const ALL_GROUPS = new Set(GROUPS.map((g) => g.id));
const GROUP_NAME = new Map(GROUPS.map((g) => [g.id, g.name]));
const MODE_HINT = {
  remove: 'dane zamieniamy na znaczniki, np. [OSOBA_1]',
  replace: 'dane zamieniamy na wymyślone, np. inne imię i nazwisko',
};
const COPIED_MS = 1800;
const FAILED_MSG = 'Analiza nie powiodła się. Spróbuj ponownie.';
const IS_WORD = /[\p{L}\p{N}]/u;
// Polish plural: one, few (2-4 except 12-14), many.
const plural = (n, one, few, many) => {
  if (n === 1) return one;
  const t = n % 10;
  const h = n % 100;
  return t >= 2 && t <= 4 && !(h >= 12 && h <= 14) ? few : many;
};

// ─── State ───
const state = {
  view: 'edit',          // 'edit' | 'review'
  status: 'idle',        // 'idle' | 'analyzing' | 'done' | 'error'  (mirrored on <body data-status>)
  model: 'loading',      // 'loading' | 'ready' | 'error'
  mode: 'remove',
  enabled: defaultEnabled(),
  text: '',              // the analysed text
  rules: [],
  modelSpans: [],
  manual: [],
  removed: [],
  analysisId: 0,
  chunk: null,           // {done, total} of the running analysis
  analysisFailed: false,
  ack: false,
  answer: '',
  threads: 0,            // worker threads reported by the model
  startedAt: 0,          // performance.now() when the running analysis started
  lastMs: null,          // duration of the last finished analysis
  unmarked: new Set(),   // lowercased texts the user unmarked; never re-found from the session
};
let session = new Session();
let worker = null;
let selRange = null;     // {start, end} waiting for a label in the popover

// ─── DOM refs ───
const $ = (id) => document.getElementById(id);
const el = {
  body: document.body,
  paneInput: $('pane-input'),
  input: $('input'),
  review: $('review'),
  analyze: $('analyze'),
  sample: $('sample'),
  edit: $('edit'),
  safe: $('safe'),
  safeState: $('safe-state'),
  copySafe: $('copy-safe'),
  copiedSafe: $('copied-safe'),
  rulesOnly: $('rules-only'),
  warnTitle: $('warn-title'),
  warnText: $('warn-text'),
  retry: $('retry'),
  ack: $('ack'),
  cats: $('cats'),
  count: $('count'),
  answer: $('answer'),
  restored: $('restored'),
  leftovers: $('leftovers'),
  analysisTime: $('analysis-time'),
  copyRestored: $('copy-restored'),
  copiedRestored: $('copied-restored'),
  modelStatus: $('model-status'),
  msText: document.querySelector('#model-status .ms-text'),
  msFill: document.querySelector('#model-status .ms-fill'),
  newSession: $('new-session'),
  modeBtns: [...document.querySelectorAll('[data-mode]')],
  modeHint: $('mode-hint'),
  popover: $('popover'),
};

// ─── Helpers ───
function setStatus(s) {
  state.status = s;
  el.body.dataset.status = s;
}

function sources() {
  return { rules: state.rules, model: state.modelSpans, manual: state.manual, removed: state.removed };
}

const overlaps = (a, b) => a.start < b.end && b.start < a.end;

// Character offset of (node, off) inside root, counted over its text.
function offsetIn(root, node, off) {
  const r = document.createRange();
  r.setStart(root, 0);
  r.setEnd(node, off);
  return r.toString().length;
}

// Trim spaces and punctuation, then grow to whole words.
function snapToWords(text, start, end) {
  while (start < end && !IS_WORD.test(text[start])) start++;
  while (end > start && !IS_WORD.test(text[end - 1])) end--;
  if (start >= end) return null;
  while (start > 0 && IS_WORD.test(text[start - 1])) start--;
  while (end < text.length && IS_WORD.test(text[end])) end++;
  return { start, end };
}

function flash(target, msg) {
  target.textContent = msg;
  clearTimeout(target._t);
  target._t = setTimeout(() => { target.textContent = ''; }, COPIED_MS);
}

async function copyText(text, sourceEl, msgEl) {
  try {
    await navigator.clipboard.writeText(text);
    flash(msgEl, 'Skopiowano');
  } catch {
    // Fallback: select the text so Ctrl+C works, and try the legacy command.
    const r = document.createRange();
    r.selectNodeContents(sourceEl);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    flash(msgEl, ok ? 'Skopiowano' : 'Zaznaczono: naciśnij Ctrl+C');
  }
}

// ─── Render ───
function renderModel(loaded, total) {
  el.modelStatus.dataset.state = state.model;
  if (state.model === 'ready') {
    const n = state.threads;
    el.msText.textContent = n ? `Model gotowy · ${n} ${plural(n, 'wątek', 'wątki', 'wątków')}` : 'Model gotowy';
  }
  else if (state.model === 'error') el.msText.textContent = 'Nie udało się wczytać modelu';
  else if (total) {
    const pct = Math.min(100, Math.round((loaded / total) * 100));
    el.msText.textContent = `Ładowanie modelu... ${pct}%`;
    el.msFill.style.width = `${pct}%`;
  } else el.msText.textContent = 'Ładowanie modelu...';
}

function renderReview(spans) {
  const text = state.text;
  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const s of spans) {
    if (s.start > pos) frag.append(document.createTextNode(text.slice(pos, s.start)));
    const m = document.createElement('mark');
    const g = groupOf(s.label);
    m.dataset.label = s.label;
    m.dataset.group = g;
    m.dataset.start = String(s.start);
    m.dataset.end = String(s.end);
    m.title = `${GROUP_NAME.get(g)} (${s.label}). Kliknij albo naciśnij Enter, aby odznaczyć.`;
    m.tabIndex = 0;
    m.textContent = text.slice(s.start, s.end);
    frag.append(m);
    pos = s.end;
  }
  if (pos < text.length) frag.append(document.createTextNode(text.slice(pos)));
  el.review.replaceChildren(frag);
}

function renderSafe(parts) {
  const frag = document.createDocumentFragment();
  for (const p of parts) {
    if (!p.span) { frag.append(document.createTextNode(p.text)); continue; }
    const s = document.createElement('span');
    const g = groupOf(p.span.label);
    s.className = 'sur';
    s.dataset.group = g;
    s.dataset.label = p.span.label;
    s.title = GROUP_NAME.get(g);
    s.textContent = p.text;
    frag.append(s);
  }
  el.safe.replaceChildren(frag);
}

function renderCats(counts) {
  if (!el.cats.childElementCount) {
    for (const g of GROUPS) {
      const label = document.createElement('label');
      label.className = 'cat';
      label.dataset.group = g.id;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `cat-${g.id}`;
      box.dataset.group = g.id;
      const sw = document.createElement('span');
      sw.className = 'sw';
      sw.dataset.group = g.id;
      const name = document.createElement('span');
      name.textContent = g.name;
      const n = document.createElement('span');
      n.className = 'n';
      label.append(box, sw, name, n);
      el.cats.append(label);
    }
  }
  for (const label of el.cats.children) {
    const id = label.dataset.group;
    label.querySelector('input').checked = state.enabled.has(id);
    label.querySelector('.n').textContent = String(counts.get(id) || 0);
  }
}

// Pane 4: the restored answer, with surrogates the restore could not put back highlighted.
function renderRestored() {
  state.answer = el.answer.value;
  const out = state.answer ? session.restore(state.answer) : '';
  const left = out ? session.leftovers(out) : [];
  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const l of left) {
    if (l.start > pos) frag.append(document.createTextNode(out.slice(pos, l.start)));
    const m = document.createElement('mark');
    m.className = 'leftover';
    m.title = 'Niepodmieniony zastępnik';
    m.textContent = l.text;
    frag.append(m);
    pos = l.end;
  }
  if (pos < out.length) frag.append(document.createTextNode(out.slice(pos)));
  el.restored.replaceChildren(frag);
  el.restored.dataset.leftovers = String(left.length);
  el.leftovers.hidden = !left.length;
  if (left.length) {
    const n = left.length;
    el.leftovers.querySelector('.lo-text').textContent = `W odpowiedzi ${plural(n,
      `został ${n} niepodmieniony zastępnik`, `zostały ${n} niepodmienione zastępniki`, `zostało ${n} niepodmienionych zastępników`)}. Sprawdź zaznaczone miejsca.`;
  }
  el.copyRestored.disabled = !out;
}

function renderTime() {
  el.analysisTime.textContent = state.lastMs === null ? ''
    : `analiza: ${(state.lastMs / 1000).toFixed(1).replace('.', ',')} s`;
}

function render() {
  el.paneInput.dataset.view = state.view;
  el.body.dataset.mode = state.mode;
  for (const b of el.modeBtns) {
    const on = b.dataset.mode === state.mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  }
  el.modeHint.textContent = MODE_HINT[state.mode];

  const counts = new Map();
  let spans = [];
  if (state.text) {
    const all = mergeSpans(state.text, sources(), ALL_GROUPS);
    for (const s of all) counts.set(groupOf(s.label), (counts.get(groupOf(s.label)) || 0) + 1);
    spans = all.filter((s) => s.source === 'manual' || state.enabled.has(groupOf(s.label)));
    renderReview(spans);
    // A preview (model still running) goes through a throwaway session, so the real mapping
    // only ever sees final results and its placeholder numbers stay consecutive.
    const target = state.status === 'analyzing' ? new Session() : session;
    renderSafe(target.apply(state.text, spans, state.mode).parts);
  } else {
    el.review.replaceChildren();
    el.safe.replaceChildren();
  }
  renderCats(counts);
  el.count.textContent = String(spans.length);
  renderTime();
  renderStatus();
  renderRestored();
}

// Analysis state, warnings and the copy gate; cheap, so it also runs on every keystroke.
function renderStatus() {
  const analyzing = state.status === 'analyzing';
  const rulesOnly = Boolean(state.text) && (state.model === 'error' || state.analysisFailed);
  // Edit view with a textarea that no longer matches the analysed text: the safe version is stale.
  const stale = Boolean(state.text) && state.view === 'edit' && el.input.value !== state.text;
  el.safe.dataset.state = analyzing ? 'pending' : 'final';
  el.safe.dataset.stale = String(stale);
  el.rulesOnly.hidden = !rulesOnly;
  el.warnTitle.textContent = state.model === 'error' ? 'Nie udało się wczytać modelu' : FAILED_MSG;
  el.warnText.textContent = state.model === 'error'
    ? 'Działają tylko reguły: numery, e-maile, telefony i część imion z wbudowanej listy. Sprawdź tekst szczególnie uważnie.'
    : 'Na razie działają tylko reguły: numery, e-maile, telefony i część imion z wbudowanej listy.';
  el.retry.hidden = !(state.status === 'error' && state.model !== 'error');
  el.ack.checked = state.ack;

  el.safeState.dataset.state = stale ? 'stale' : state.status;
  if (stale) el.safeState.textContent = 'Tekst się zmienił. Kliknij Znajdź dane.';
  else if (analyzing) {
    const c = state.chunk;
    el.safeState.textContent = state.model === 'loading' ? 'Analiza w toku... czekam na model'
      : `Analiza w toku...${c && c.total > 1 ? ` ${c.done}/${c.total}` : ''}`;
  } else if (state.status === 'error') el.safeState.textContent = FAILED_MSG;
  else if (state.status === 'done') el.safeState.textContent = rulesOnly ? 'Gotowe, bez modelu' : 'Gotowe';
  else el.safeState.textContent = '';

  const finished = state.status === 'done' || state.status === 'error';
  el.copySafe.disabled = !(state.text && finished && !stale && (!rulesOnly || state.ack));
}

// ─── Analysis ───
function analyze() {
  const text = el.input.value;
  hidePopover();
  if (!text.trim()) { el.input.focus(); return; }
  if (text === state.text && state.status === 'error' && state.model !== 'error' && worker) {
    retry(); // unchanged text after a failed analysis: run the model again, keep the user's marks
    return;
  }
  if (text === state.text && state.status !== 'idle') { // unchanged: keep the result and the user's marks
    state.view = 'review';
    render();
    return;
  }
  const id = ++state.analysisId;
  state.text = text;
  // Entities already in the session (earlier texts, manual marks before an edit) are found again,
  // except what the user unmarked.
  const known = session.knownSpans(text).filter((k) => !state.unmarked.has(text.slice(k.start, k.end).toLowerCase()));
  state.rules = [...detectRules(text), ...detectNames(text), ...detectOrgs(text), ...known];
  state.startedAt = performance.now();
  state.lastMs = null;
  state.modelSpans = [];
  state.manual = [];
  state.removed = [];
  state.chunk = null;
  state.analysisFailed = false;
  state.view = 'review';
  if (state.model === 'error' || !worker) {
    state.lastMs = performance.now() - state.startedAt;
    setStatus('done');
  } else {
    setStatus('analyzing');
    worker.postMessage({ type: 'analyze', id, text });
  }
  render();
}

function retry() {
  const id = ++state.analysisId;
  state.startedAt = performance.now();
  state.lastMs = null;
  state.chunk = null;
  state.analysisFailed = false;
  state.view = 'review';
  setStatus('analyzing');
  worker.postMessage({ type: 'analyze', id, text: state.text });
  render();
}

function onWorkerMessage(ev) {
  const m = ev.data || {};
  if (m.type === 'progress') {
    if (state.model === 'loading') renderModel(m.loaded, m.total);
  } else if (m.type === 'ready') {
    state.model = 'ready';
    state.threads = Number(m.threads) || 0;
    renderModel();
  } else if (m.type === 'chunk') {
    if (m.id !== state.analysisId || state.status !== 'analyzing') return;
    state.chunk = { done: m.done, total: m.total };
    render();
  } else if (m.type === 'result') {
    if (m.id !== state.analysisId || state.status !== 'analyzing') return; // stale
    state.modelSpans = Array.isArray(m.spans) ? m.spans : [];
    state.lastMs = performance.now() - state.startedAt;
    setStatus('done');
    render();
  } else if (m.type === 'error') {
    if (m.id === undefined) { modelFailed(m.message); return; }
    if (m.id !== state.analysisId || state.status !== 'analyzing') return;
    console.warn('Analiza modelem nie powiodła się:', m.message);
    state.analysisFailed = true;
    setStatus('error');
    render();
  }
}

function modelFailed(message) {
  if (message) console.warn('Model niedostępny:', message);
  state.model = 'error';
  renderModel();
  if (state.status === 'analyzing') { // rules-only result stands
    state.lastMs = performance.now() - state.startedAt;
    setStatus('done');
  }
  render();
}

function startWorker() {
  try {
    worker = new Worker('js/worker.js' + (new URLSearchParams(location.search).has('remote') ? '?remote' : ''), { type: 'module' });
  } catch (e) {
    worker = null;
    modelFailed(String(e));
    return;
  }
  worker.onmessage = onWorkerMessage;
  worker.onerror = (e) => { e.preventDefault(); modelFailed(e.message || 'worker error'); };
  worker.postMessage({ type: 'load' });
}

// ─── Review interactions ───
function hidePopover() {
  el.popover.hidden = true;
  selRange = null;
}

function onReviewMouseUp() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return;
  const r = sel.getRangeAt(0);
  if (!el.review.contains(r.startContainer) || !el.review.contains(r.endContainer)) return;
  const snapped = snapToWords(state.text,
    offsetIn(el.review, r.startContainer, r.startOffset), offsetIn(el.review, r.endContainer, r.endOffset));
  if (!snapped) return;
  selRange = snapped;
  const rect = r.getBoundingClientRect();
  el.popover.hidden = false;
  const w = el.popover.offsetWidth;
  const left = Math.max(8, Math.min(rect.left + scrollX, scrollX + document.documentElement.clientWidth - w - 8));
  el.popover.style.left = `${left}px`;
  el.popover.style.top = `${rect.bottom + scrollY + 8}px`;
  el.popover.querySelector('button').focus({ preventScroll: true });
}

function addManual(label) {
  if (!selRange) return;
  const span = { ...selRange, label, source: 'manual', score: 1 };
  state.removed = state.removed.filter((r) => !overlaps(r, span));
  state.manual = state.manual.filter((m) => !overlaps(m, span));
  state.manual.push(span);
  state.unmarked.delete(state.text.slice(span.start, span.end).toLowerCase());
  getSelection().removeAllRanges();
  hidePopover();
  render();
}

function unmark(m) {
  const r = { start: Number(m.dataset.start), end: Number(m.dataset.end) };
  state.manual = state.manual.filter((s) => !overlaps(s, r));
  state.removed.push(r);
  state.unmarked.add(state.text.slice(r.start, r.end).toLowerCase());
  render();
}

function onReviewClick(ev) {
  const m = ev.target.closest('mark');
  if (!m || !getSelection().isCollapsed) return;
  unmark(m);
}

function onReviewKeyDown(ev) {
  const m = ev.target.closest && ev.target.closest('mark');
  if (!m || (ev.key !== 'Enter' && ev.key !== ' ')) return;
  ev.preventDefault();
  const idx = [...el.review.querySelectorAll('mark')].indexOf(m);
  unmark(m);
  const marks = el.review.querySelectorAll('mark'); // keep the keyboard user in place
  if (marks.length) marks[Math.min(idx, marks.length - 1)].focus();
  else el.review.focus();
}

function newSession() {
  state.analysisId++; // any running analysis becomes stale
  session = new Session();
  Object.assign(state, {
    view: 'edit', text: '', rules: [], modelSpans: [], manual: [], removed: [],
    chunk: null, analysisFailed: false, ack: false, answer: '', lastMs: null, unmarked: new Set(),
  });
  el.input.value = '';
  el.answer.value = '';
  setStatus('idle');
  hidePopover();
  render();
  el.input.focus();
}

// ─── Listeners ───
el.analyze.addEventListener('click', analyze);
el.sample.addEventListener('click', () => { el.input.value = SAMPLE; analyze(); });
el.edit.addEventListener('click', () => {
  hidePopover();
  state.view = 'edit';
  el.input.value = state.text;
  render();
  el.input.focus();
});
el.input.addEventListener('paste', () => {
  // Pasting into the empty box, or over all of its text, starts the analysis.
  const all = el.input.selectionStart === 0 && el.input.selectionEnd === el.input.value.length;
  if (el.input.value === '' || all) setTimeout(analyze, 0);
});
el.input.addEventListener('input', () => { if (state.text) renderStatus(); });
el.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); analyze(); }
});
el.review.addEventListener('mouseup', onReviewMouseUp);
el.review.addEventListener('click', onReviewClick);
el.review.addEventListener('keydown', onReviewKeyDown);
el.review.addEventListener('keyup', (e) => { if (e.shiftKey) onReviewMouseUp(); }); // keyboard selection
el.popover.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-label]');
  if (b) addManual(b.dataset.label);
});
document.addEventListener('mousedown', (e) => {
  if (!el.popover.hidden && !el.popover.contains(e.target)) hidePopover();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePopover(); });

el.cats.addEventListener('change', (e) => {
  const g = e.target.dataset.group;
  if (!g) return;
  if (e.target.checked) state.enabled.add(g); else state.enabled.delete(g);
  render();
});
for (const b of el.modeBtns) {
  b.addEventListener('click', () => {
    if (state.mode === b.dataset.mode) return;
    state.mode = b.dataset.mode;
    render();
  });
}
el.retry.addEventListener('click', retry);
el.ack.addEventListener('change', () => { state.ack = el.ack.checked; render(); });
el.answer.addEventListener('input', renderRestored);
el.copySafe.addEventListener('click', () => copyText(el.safe.textContent, el.safe, el.copiedSafe));
el.copyRestored.addEventListener('click', () => copyText(el.restored.textContent, el.restored, el.copiedRestored));
el.newSession.addEventListener('click', newSession);
window.addEventListener('beforeunload', (e) => {
  if (session.size > 0) { e.preventDefault(); e.returnValue = ''; }
});

// ─── Init ───
renderModel();
render();
startWorker();

// ─── Reveal ───
const FONT_WAIT_MS = 1500;
const BRAND_FONTS = ['400 1em Outfit', '700 1em Outfit', '400 1em "IBM Plex Sans"', '600 1em "IBM Plex Sans"', '400 1em "Roboto Mono"'];
Promise.race([
  Promise.all(BRAND_FONTS.map((f) => document.fonts.load(f).catch(() => null))),
  new Promise((r) => setTimeout(r, FONT_WAIT_MS)),
]).then(() => document.documentElement.classList.add('app-ready'));
