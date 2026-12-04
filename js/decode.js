// Token alignment, sentence splitting, chunk packing and span decoding.
// Pure functions, no dependencies: runs in Node and in the browser.

const WS = /\s/;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const PERSON = new Set(['IMIE', 'NAZWISKO', 'OSOBA', 'LEKARZ']);
const ABBREVIATIONS = new Set(['ul', 'im', 'r', 'm', 'tel', 'nr', 'dr', 'np', 'al', 'pl', 'os', 'św']);
const LOOKAHEAD = 24;
// Labels whose value is one token of digits/letters with "/", ".", "-" inside ("RK/2026/118834", "14.03.2019").
const NUMBER_TYPE = new Set(['PESEL', 'NIP', 'REGON', 'IBAN', 'VIN', 'KOD_POCZTOWY', 'TELEFON', 'DATA_URODZENIA']);
const isNumberType = (label) => NUMBER_TYPE.has(label) || label.startsWith('NR_');
const BRIDGE_MIN = 0.3;    // a gap word bridges when one of its tokens has the label as top-1 or top-2 at this score
const BRIDGE_WORDS = 2;    // at most this many words between two runs
const LEAD_PUNCT = /[("'\[{«„“]/;
const TRAIL_PUNCT = /[.,;:!?)"'\]}»”]/;

export function alignTokens(text, pieces) {
  const out = [];
  let cursor = 0;
  for (const raw of pieces) {
    const piece = raw.replace(/^\s+/, '');
    if (!piece) {
      out.push({ start: cursor, end: cursor });
      continue;
    }
    while (cursor < text.length && WS.test(text[cursor])) cursor++;
    let at = -1;
    if (text.startsWith(piece, cursor)) at = cursor;
    else {
      const found = text.slice(cursor, cursor + LOOKAHEAD + piece.length).indexOf(piece);
      if (found !== -1) at = cursor + found;
    }
    if (at === -1) {
      out.push({ start: cursor, end: cursor });
    } else {
      out.push({ start: at, end: at + piece.length });
      cursor = at + piece.length;
    }
  }
  return out;
}

function isAbbreviation(text, dotIndex) {
  let i = dotIndex;
  while (i > 0 && /\p{L}/u.test(text[i - 1])) i--;
  return ABBREVIATIONS.has(text.slice(i, dotIndex).toLowerCase());
}

export function splitSentences(text) {
  if (!text) return [];
  const cuts = [];
  const re = /([.!?])(\s+)(?=\p{Lu})|(\n[ \t]*\n\s*)/gu;
  let m;
  while ((m = re.exec(text))) {
    if (m[3] !== undefined) {
      cuts.push(m.index);
    } else if (m[1] !== '.' || !isAbbreviation(text, m.index) || /\n[ \t]*\n/.test(m[2])) {
      cuts.push(m.index + 1);
    }
  }
  const out = [];
  let start = 0;
  for (const cut of cuts) {
    if (cut > start) {
      out.push({ start, end: cut });
      start = cut;
    }
  }
  out.push({ start, end: text.length });
  return out;
}

// Splits one oversize range at whitespace into consecutive pieces under
// `max` tokens. A single word of `max` tokens or more is split by characters.
function hardSplit(text, range, countTokens, max) {
  const pieces = [];
  let start = range.start;
  let end = start;
  const re = /\S+/g;
  re.lastIndex = range.start;
  let m;
  while ((m = re.exec(text)) && m.index < range.end) {
    const wordEnd = Math.min(m.index + m[0].length, range.end);
    if (end > start && countTokens(start, wordEnd) >= max) {
      pieces.push({ start, end });
      start = end;
    }
    while (start < wordEnd && countTokens(start, wordEnd) >= max) {
      let lo = start + 1;
      let hi = wordEnd - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (countTokens(start, mid) < max) lo = mid;
        else hi = mid - 1;
      }
      pieces.push({ start, end: lo });
      start = lo;
    }
    end = wordEnd;
  }
  if (range.end > start) pieces.push({ start, end: range.end });
  return pieces;
}

export function packChunks(sentences, countTokens, max, text) {
  if (typeof text !== 'string') throw new TypeError('packChunks needs the source text as 4th argument');
  max = max ?? 480;
  const chunks = [];
  let cur = null;
  const flush = () => {
    if (cur) chunks.push(cur);
    cur = null;
  };
  for (const s of sentences) {
    if (countTokens(s.start, s.end) > max) {
      flush();
      chunks.push(...hardSplit(text, s, countTokens, max));
    } else if (cur && countTokens(cur.start, s.end) <= max) {
      cur = { start: cur.start, end: s.end };
    } else {
      flush();
      cur = { start: s.start, end: s.end };
    }
  }
  flush();
  return chunks;
}

const isWordChar = (text, i) => i >= 0 && i < text.length && WORD_CHAR.test(text[i]);
const isInner = (text, i) => (text[i] === '-' || text[i] === "'" || text[i] === '\u2019') && isWordChar(text, i - 1) && isWordChar(text, i + 1);

function expandToWord(text, start, end) {
  // only a boundary that cuts through a word moves; an inner - or ' is crossed with its neighbour
  const inWord = (i) => isWordChar(text, i) || isInner(text, i);
  while (start > 0 && inWord(start) && inWord(start - 1)) start--;
  while (end < text.length && inWord(end - 1) && inWord(end)) end++;
  return { start, end };
}

const isBlank = (str) => !/\S/.test(str);

// Grows a number-type span to its whole whitespace-delimited token, without the
// surrounding brackets/quotes or trailing sentence punctuation.
function expandToToken(text, start, end) {
  let s = start;
  let e = end;
  while (s > 0 && !WS.test(text[s - 1])) s--;
  while (e < text.length && !WS.test(text[e])) e++;
  while (s < start && LEAD_PUNCT.test(text[s])) s++;
  while (e > end && TRAIL_PUNCT.test(text[e - 1])) e--;
  return { start: s, end: e };
}

const mapLabel = (label) => (PERSON.has(label) ? 'OSOBA' : label);

// Can the gap between two same-label spans be bridged? One line, one or two words, and each
// word carries a token whose top-1 or top-2 label is `label` at BRIDGE_MIN or more.
// Two complete addresses or dates are never joined: at least one side must be a fragment
// (an address without a 3+ letter word or a digit, a date that is not d.m.y / "d month yyyy").
// No line break or sentence punctuation in the gap, except the dot of "ul." and the like.
const ABBREV_DOT = new Set(['ul', 'al', 'os', 'pl', 'm', 'nr']);
const COMPLETE_DATE = /\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}|\d{1,2}\s+\p{L}{3,}\s+\d{4}/u;
function isFragment(label, str) {
  if (label === 'DATA_URODZENIA') return !COMPLETE_DATE.test(str);
  if (label === 'ADRES') return !/\p{L}{3}/u.test(str) || !/\d/.test(str);
  return true;
}

function canBridge(text, preds, label, prevStart, from, to, nextEnd) {
  let gap = text.slice(from, to);
  const lastWord = (text.slice(prevStart, from).match(/\p{L}+$/u) || [''])[0].toLowerCase();
  if (gap.startsWith('.') && ABBREV_DOT.has(lastWord)) gap = gap.slice(1);
  if (/[\n.;:!?]/.test(gap)) return false;
  if (!isFragment(label, text.slice(prevStart, from)) && !isFragment(label, text.slice(to, nextEnd))) return false;
  const words = [...gap.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ start: from + m.index, end: from + m.index + m[0].length }));
  if (!words.length || words.length > BRIDGE_WORDS) return false;
  const supports = (p) => (mapLabel(p.label) === label && p.score >= BRIDGE_MIN)
    || (p.alt && mapLabel(p.alt.label) === label && p.alt.score >= BRIDGE_MIN);
  return words.every((w) => preds.some((p) => p.end > w.start && p.start < w.end && supports(p)));
}

export function decodeSpans(text, preds, opts = {}) {
  const personThreshold = opts.personThreshold ?? 0.45;
  const threshold = opts.threshold ?? 0.78;

  // (1)-(3) map labels, threshold, group consecutive tokens into runs
  const runs = [];
  let open = null;
  for (const p of preds) {
    if (p.end <= p.start) continue;
    const label = PERSON.has(p.label) ? 'OSOBA' : p.label;
    const min = label === 'OSOBA' ? personThreshold : threshold;
    if (label === 'O' || p.score < min) {
      open = null;
      continue;
    }
    if (open && open.label === label) {
      open.end = p.end;
      open.score = Math.max(open.score, p.score);
    } else {
      open = { start: p.start, end: p.end, label, score: p.score };
      runs.push(open);
    }
  }

  // (4) expand to word boundaries; number-type labels to the whole token
  let spans = runs.map((r) => {
    const w = expandToWord(text, r.start, r.end);
    return { ...r, ...(isNumberType(r.label) ? expandToToken(text, w.start, w.end) : w) };
  });
  spans.sort((a, b) => a.start - b.start || a.end - b.end);

  // (5) merge same-label runs separated only by whitespace
  const merged = [];
  for (const s of spans) {
    const prev = merged.findLast((m) => m.label === s.label);
    if (prev && (s.start <= prev.end || isBlank(text.slice(prev.end, s.start)))) {
      prev.end = Math.max(prev.end, s.end);
      prev.score = Math.max(prev.score, s.score);
    } else {
      merged.push({ ...s });
    }
  }
  merged.sort((a, b) => a.start - b.start || a.end - b.end);

  // (5b) bridge two same-label spans over at most two words the model half-saw ("ul. Grunwaldzkiej 182")
  const bridged = [];
  for (const s of merged) {
    const prev = bridged.findLast((m) => m.label === s.label);
    if (prev && s.start >= prev.end && canBridge(text, preds, s.label, prev.start, prev.end, s.start, s.end)) {
      prev.end = Math.max(prev.end, s.end);
      prev.score = Math.max(prev.score, s.score);
    } else {
      bridged.push({ ...s });
    }
  }
  merged.length = 0;
  merged.push(...bridged);

  // (6) resolve overlaps: the higher score keeps the shared word; a lower run
  // keeps whatever remains on either side. Fragments are trimmed of whitespace.
  const byScore = [...merged].sort((x, y) => y.score - x.score || x.start - y.start);
  const out = [];
  for (const s of byScore) {
    let frags = [[s.start, s.end]];
    for (const a of out) {
      frags = frags.flatMap(([f0, f1]) => {
        if (a.end <= f0 || a.start >= f1) return [[f0, f1]];
        const rest = [];
        if (f0 < a.start) rest.push([f0, a.start]);
        if (a.end < f1) rest.push([a.end, f1]);
        return rest;
      });
    }
    for (let [f0, f1] of frags) {
      while (f0 < f1 && WS.test(text[f0])) f0++;
      while (f1 > f0 && WS.test(text[f1 - 1])) f1--;
      if (f1 > f0) out.push({ start: f0, end: f1, label: s.label, score: s.score });
    }
  }
  out.sort((x, y) => x.start - y.start);

  return out.map((s) => ({ start: s.start, end: s.end, label: s.label, source: 'model', score: s.score }));
}
