import { stem, analyzeFirstName } from './pl-names.js';
import { groupOf } from './categories.js';
import { isPartnershipWord } from './name-rules.js';

// ─── Helpers ───
const WORD_RE = /[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu;
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const isCapital = (w) => /^\p{Lu}/u.test(w);

function wordsOf(text, from = 0, to = text.length) {
  const out = [];
  for (const m of text.slice(from, to).matchAll(WORD_RE)) {
    out.push({ start: from + m.index, end: from + m.index + m[0].length, word: m[0] });
  }
  return out;
}

// ─── Step 1: extend a lone first name over the following capitalised word ───
function extendPersons(text, spans, removed) {
  return spans.map((s) => {
    if (s.label !== 'OSOBA' || s.source === 'manual') return s;
    const ws = wordsOf(text, s.start, s.end);
    if (ws.length !== 1) return s;
    if (!analyzeFirstName(ws[0].word)) return s;
    if (text[s.end] !== ' ') return s;
    const next = wordsOf(text, s.end + 1, text.length)[0];
    if (!next || next.start !== s.end + 1 || !isCapital(next.word)) return s;
    const ext = { ...s, end: next.end };
    if (spans.some((o) => o !== s && overlaps(o, ext))) return s;
    // Unmarking only the added word keeps the first name alone; unmarking the whole person
    // still extends so the surname propagates to its twins (the span itself is removed later).
    if (removed.some((r) => overlaps(r, ext) && !overlaps(r, s))) return s;
    return ext;
  });
}

// ─── Step 2: propagate person names to other occurrences ───
function propagateNames(text, spans) {
  const keys = new Set();
  for (const s of spans) {
    if (s.label !== 'OSOBA') continue;
    const ws = wordsOf(text, s.start, s.end);
    for (const w of ws) {
      if (w.word.length < 4) continue;
      if (ws.length > 1 && analyzeFirstName(w.word)) continue;
      keys.add(stem(w.word));
    }
  }
  if (!keys.size) return spans;
  const added = [];
  for (const w of wordsOf(text)) {
    if (!isCapital(w.word) || !keys.has(stem(w.word))) continue;
    if (spans.some((s) => overlaps(s, w))) continue;
    const prev = added[added.length - 1];
    if (prev && /^\s+$/.test(text.slice(prev.end, w.start))) prev.end = w.end;
    else added.push({ start: w.start, end: w.end, label: 'OSOBA', source: 'model', score: 0.5 });
  }
  return [...spans, ...added];
}

// ─── Step 3: overlap resolution ───
// A rule score of 0.6 or less marks a weak, low-confidence rule hit (the brief's "score 0.6"):
// it only beats models scoring 0.9 or less.
function rank(s) {
  if (s.source === 'manual') return 4;
  if (s.source === 'rule') return s.score <= 0.6 ? 2 : 3;
  return s.score > 0.9 ? 2.5 : 1;
}

// Same group: all overlapped spans merge with the new one into a single union span (label and score
// of the longest, source of the highest-priority one), so no gap is left in clear. Manual spans never
// grow: an overlapping non-manual span is trimmed to the parts outside them. A hit of another
// group means the loser is dropped whole.
const byPriority = (a, b) =>
  rank(b) - rank(a) || b.score - a.score || (b.end - b.start) - (a.end - a.start) || a.start - b.start;

function resolveOverlaps(spans) {
  const queue = [...spans].sort(byPriority);
  const kept = [];
  while (queue.length) {
    let s = queue.shift();
    const hits = kept.filter((k) => overlaps(k, s));
    if (!hits.length) { kept.push(s); continue; }
    if (hits.some((k) => groupOf(k.label) !== groupOf(s.label))) continue;
    const manualHits = hits.filter((k) => k.source === 'manual').sort((x, y) => x.start - y.start);
    if (manualHits.length) {
      let pos = s.start;
      const pieces = [];
      for (const m of manualHits) {
        if (m.start > pos) pieces.push({ ...s, start: pos, end: m.start });
        pos = Math.max(pos, m.end);
      }
      if (pos < s.end) pieces.push({ ...s, start: pos, end: s.end });
      queue.unshift(...pieces);
      continue;
    }
    // Label and score come from the longest constituent (ties: higher priority), so a short
    // rule hit (a postcode) cannot relabel the long address it sits in; source from the best.
    const parts = [...hits, s];
    const longest = [...parts].sort((a, b) => (b.end - b.start) - (a.end - a.start) || byPriority(a, b))[0];
    const best = [...parts].sort(byPriority)[0];
    const union = { ...longest, source: best.source, start: Math.min(...parts.map((k) => k.start)), end: Math.max(...parts.map((k) => k.end)) };
    for (const k of hits) kept.splice(kept.indexOf(k), 1);
    kept.push(union);
  }
  return kept.sort((a, b) => a.start - b.start || a.end - b.end);
}

// ─── Step 4: bridge address and birth-date fragments ───
// "ul" + "182" around "Grunwaldzkiej", "14" + "1985" around "maja": two neighbouring spans of
// the same label, on one line, at most two words apart, nothing marked or unmarked in between,
// no sentence punctuation in between, and at least one of them only a fragment (N1).
const BRIDGE_LABELS = new Set(['ADRES', 'DATA_URODZENIA']);
const BRIDGE_WORDS = 2;
// Abbreviations whose dot belongs to the span before the gap ("ul" + ". Grunwaldzkiej 182").
const ABBREV_DOT = new Set(['ul', 'al', 'os', 'pl', 'm', 'nr']);
const COMPLETE_DATE = /\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}|\d{1,2}\s+\p{L}{3,}\s+\d{4}/u;

// A fragment is a piece of an address or date, not a whole one: an address without a word of
// 3+ letters or without a digit; a date that is neither d.m.y nor "d month yyyy".
function isFragment(label, str) {
  if (label === 'DATA_URODZENIA') return !COMPLETE_DATE.test(str);
  return !/\p{L}{3}/u.test(str) || !/\d/.test(str);
}

// The gap between two spans may be bridged: one line, no sentence punctuation (a dot right after
// an abbreviation at the end of the first span does not count).
function bridgeableGap(text, prevStart, from, to) {
  let gap = text.slice(from, to);
  const lastWord = (text.slice(prevStart, from).match(/\p{L}+$/u) || [''])[0].toLowerCase();
  if (gap.startsWith('.') && ABBREV_DOT.has(lastWord)) gap = gap.slice(1);
  return !/[\n.;:!?]/.test(gap);
}

function bridgeFragments(text, spans, removed) {
  const out = [];
  for (const s of spans) {
    const prev = out[out.length - 1];
    if (prev && prev.label === s.label && BRIDGE_LABELS.has(s.label) && prev.source !== 'manual' && s.source !== 'manual') {
      const gap = { start: prev.end, end: s.start };
      const words = wordsOf(text, gap.start, gap.end).length;
      const fragment = isFragment(s.label, text.slice(prev.start, prev.end)) || isFragment(s.label, text.slice(s.start, s.end));
      if (fragment && bridgeableGap(text, prev.start, gap.start, gap.end) && words <= BRIDGE_WORDS
        && !removed.some((r) => overlaps(r, gap))) {
        out[out.length - 1] = { ...prev, end: s.end, score: Math.max(prev.score, s.score) };
        continue;
      }
    }
    out.push(s);
  }
  return out;
}

// ─── Public ───
export function mergeSpans(text, { rules = [], model = [], manual = [], removed = [] } = {}, enabled = new Set()) {
  const valid = (s) => s.end > s.start && s.start >= 0 && s.end <= text.length;
  const partnership = (s) => s.label === 'OSOBA' && s.source !== 'manual'
    && wordsOf(text, s.start, s.end).every((w) => isPartnershipWord(w.word));
  let spans = [...rules, ...model, ...manual].filter((s) => valid(s) && !partnership(s));
  spans = extendPersons(text, spans, removed);
  spans = propagateNames(text, spans);
  spans = spans.filter((s) => !removed.some((r) => overlaps(s, r)));
  spans = resolveOverlaps(spans);
  spans = bridgeFragments(text, spans, removed);
  return spans.filter((s) => s.source === 'manual' || enabled.has(groupOf(s.label)));
}
