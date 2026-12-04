// Rule-based PII detection: regex candidates, checksum scoring, overlap resolution.
import { isPesel, isNip, isRegon, isIban, isIdCard, isPassport, isLuhn } from './checksums.js';

const KEYWORD_WINDOW = 20;

// ─── Street addresses ───
// A capitalised word of a street name ("Jana", "Pawła", "II", "Skłodowskiej-Curie", "Św.").
const STREET_WORD = '\\p{Lu}\\p{L}*(?:-\\p{Lu}?\\p{L}+)*\\.?';
const STREET_NAME = `(?:\\d{1,2}[ \\u00a0]+${STREET_WORD}|${STREET_WORD}(?:[ \\u00a0]+${STREET_WORD}){0,2})`;
// House number: digits, optional letter, optional "/digits" or " m. digits".
const HOUSE_NO = '\\d{1,4}[A-Za-z]?(?![\\p{L}\\d])(?:[ \\u00a0]?\\/[ \\u00a0]?\\d{1,4}[A-Za-z]?|[ \\u00a0]+m\\.[ \\u00a0]?\\d{1,4})?(?![\\p{L}\\d])';
const STREET_PREFIX = '(?:[Uu]l\\.|[Uu]lic[aąęy]|[Aa]l\\.|[Aa]lej[aąę]|[Aa]lei|[Oo]s\\.|[Oo]siedl[ea]|[Pp]l\\.|[Pp]lac(?:u|em)?)';
const STREET_PREFIXED = new RegExp(`(?<![\\p{L}\\d])(${STREET_PREFIX}[ \\u00a0]*${STREET_NAME}[ \\u00a0]+${HOUSE_NO})`, 'gud');
const STREET_AFTER_PREP = new RegExp(`(?<![\\p{L}\\d])(?:[Pp]rzy|[Nn]a)[ \\u00a0]+(\\p{Lu}\\p{L}*(?:ej|ego)[ \\u00a0]+${HOUSE_NO})`, 'gud');

// ─── Keyword-gated values ───
const MONTHS = 'stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia';
const DATE = `\\d{1,2}[.\\-/]\\d{1,2}[.\\-/]\\d{4}|\\d{1,2}[ \\u00a0]+(?:${MONTHS})[ \\u00a0]+\\d{4}`;
const KEYWORD_VALUES = [
  [/(?<![\p{L}\d])(?:CVV2|CVV|CVC)[  ]*:?[  ]*(\d{3,4})(?!\d)/gud, 'CVV'],
  [/(?<![\p{L}\d])[Ww]ażn\p{L}*(?:[  ]+do)?[  ]*:?[  ]*((?:0[1-9]|1[0-2])[  ]?\/[  ]?(?:\d{4}|\d{2}))(?!\d)/gud, 'NR_KARTY'],
  [new RegExp(`(?<![\\p{L}\\d])(?:[Uu]r\\.|[Uu]rodzon\\p{L}*|[Dd]ata urodzenia)[ \\u00a0]*:?[ \\u00a0]*(?:dnia[ \\u00a0]+)?(${DATE})(?!\\d)`, 'gud'), 'DATA_URODZENIA'],
];

const keywordBefore = (text, start, re) =>
  re.test(text.slice(Math.max(0, start - KEYWORD_WINDOW), start));

const stripSeparators = (s) => s.replace(/[\s-]/g, '');

function* matches(re, text) {
  for (const m of text.matchAll(re)) yield { start: m.index, end: m.index + m[0].length, value: m[0] };
}

function detectCandidates(text) {
  const out = [];
  const add = (start, end, label, score) => out.push({ start, end, label, source: 'rule', score });

  for (const m of matches(/(?<!\d)\d{11}(?!\d)/g, text)) {
    if (m.value.startsWith('48')) {
      if (text[m.start - 1] === '+') continue; // "+48..." is a phone, matched below
      if (keywordBefore(text, m.start, /\b(?:tel|kom|phone|fax)/i)) {
        add(m.start, m.end, 'TELEFON', 1.0);
        continue;
      }
    }
    add(m.start, m.end, 'PESEL', isPesel(m.value) ? 1.0 : 0.6);
  }

  for (const m of matches(/(?<!\d)(?:\d{10}|\d{3}[ -]\d{3}[ -]\d{2}[ -]\d{2}|\d{3}[ -]\d{2}[ -]\d{2}[ -]\d{3})(?!\d)/g, text)) {
    const valid = isNip(m.value);
    if (valid) add(m.start, m.end, 'NIP', 1.0);
    else if (keywordBefore(text, m.start, /NIP/i)) add(m.start, m.end, 'NIP', 0.6);
  }

  for (const m of matches(/(?<!\d)(?:\d{9}|\d{14})(?!\d)/g, text)) {
    const keyword = keywordBefore(text, m.start, /REGON/i);
    if (m.value.length === 14) {
      if (isRegon(m.value)) add(m.start, m.end, 'REGON', 1.0);
      else if (keyword) add(m.start, m.end, 'REGON', 0.6);
    } else if (keyword) {
      add(m.start, m.end, 'REGON', isRegon(m.value) ? 1.0 : 0.6);
    } else {
      add(m.start, m.end, 'TELEFON', 1.0);
    }
  }

  // Phone with a country prefix, separators or a bracketed area code (bare 9-digit runs are handled above).
  const phone = new RegExp(
    '(?<![\\d+])(?:\\(?(?:\\+|00)48\\)?[ -]?)?(?:' +
      '\\d{3}[ -]\\d{3}[ -]\\d{3}|\\d{3}[ -]\\d{2}[ -]\\d{2}[ -]\\d{2}|\\d{2}[ -]\\d{3}[ -]\\d{2}[ -]\\d{2}|' +
      '\\d{2}[ -]\\d{7}|\\(\\d{2}\\)[ -]?(?:\\d{3}[ -]\\d{2}[ -]\\d{2}|\\d{7}|\\d{3}[ -]\\d{4})|\\d{9})' +
      '(?!\\d)(?![ -]\\d)',
    'g',
  );
  for (const m of matches(phone, text)) {
    if (/^\d{9}$/.test(m.value)) continue;
    add(m.start, m.end, 'TELEFON', 1.0);
  }

  const ibans = [];
  for (const m of matches(/(?<![A-Za-z\d])(?:[Pp][Ll] ?)?\d{2}(?: ?\d{4}){6}(?!\d)/g, text)) {
    add(m.start, m.end, 'IBAN', isIban(m.value) ? 1.0 : 0.6);
    ibans.push(m);
  }

  // Cards: 16 digits (4x4, contiguous) or 15-digit Amex (4-6-5). A failed Luhn is still flagged for 16 digits.
  // Candidates inside an IBAN are skipped so an invalid IBAN is not split into a "valid" card.
  const insideIban = (m) => ibans.some((i) => m.start < i.end && i.start < m.end);
  for (const m of matches(/(?<!\d)\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?!\d)/g, text)) {
    if (insideIban(m)) continue;
    add(m.start, m.end, 'NR_KARTY', isLuhn(stripSeparators(m.value)) ? 1.0 : 0.6);
  }
  for (const m of matches(/(?<!\d)\d{4}([ -]?)\d{6}\1\d{5}(?!\d)/g, text)) {
    if (!insideIban(m) && isLuhn(stripSeparators(m.value))) add(m.start, m.end, 'NR_KARTY', 1.0);
  }

  // Documents: letters in any case. A failed checksum is flagged (0.6) only after a keyword (dowod/dowód/
  // dowodu/dowodzie, legitymacja, paszport; any case), because 3 letters + 6 digits otherwise matches
  // ordinary text such as "USD 100000"; the tradeoff is that an unlabelled mistyped number is not found.
  for (const m of matches(/(?<![A-Za-z])[A-Za-z]{3} ?\d{6}(?!\d)/g, text)) {
    if (isIdCard(m.value)) add(m.start, m.end, 'NR_DOWODU', 1.0);
    else if (keywordBefore(text, m.start, /dow[oó]d|legitymacj/i)) add(m.start, m.end, 'NR_DOWODU', 0.6);
  }

  for (const m of matches(/(?<![A-Za-z])[A-Za-z]{2}\d{7}(?!\d)/g, text)) {
    if (isPassport(m.value)) add(m.start, m.end, 'NR_PASZPORTU', 1.0);
    else if (keywordBefore(text, m.start, /paszport/i)) add(m.start, m.end, 'NR_PASZPORTU', 0.6);
  }

  for (const m of matches(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, text)) {
    add(m.start, m.end, 'EMAIL', 1.0);
  }

  for (const m of matches(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, text)) {
    const trimmed = m.value.replace(/[.,;:!?)\]]+$/, '');
    if (trimmed.length > 4) add(m.start, m.start + trimmed.length, 'URL', 1.0);
  }

  for (const m of matches(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d]|\.\d)/g, text)) {
    if (m.value.split('.').every((o) => Number(o) <= 255)) add(m.start, m.end, 'IP', 1.0);
  }

  for (const m of matches(/(?<!\d)\d{2}-\d{3}(?!\d)/g, text)) {
    add(m.start, m.end, 'KOD_POCZTOWY', 1.0);
  }

  // Street addresses: "ul. Grunwaldzkiej 182", "al. Kościuszki 93 m. 12", "ul. 25 Czerwca 14/3",
  // and "przy Marszałkowskiej 140" (an adjective-form street name after przy/na).
  for (const re of [STREET_PREFIXED, STREET_AFTER_PREP]) {
    for (const m of text.matchAll(re)) {
      const [s, e] = m.indices[1];
      add(s, e, 'ADRES', 1.0);
    }
  }

  // Keyword-gated: only the value after the keyword is marked.
  for (const [re, label] of KEYWORD_VALUES) {
    for (const m of text.matchAll(re)) {
      const [s, e] = m.indices[1];
      add(s, e, label, 1.0);
    }
  }

  return out;
}

// Valid checksum (higher score) beats invalid, then longer beats shorter, then earlier wins.
function resolveOverlaps(candidates) {
  const ranked = [...candidates].sort(
    (a, b) => b.score - a.score || (b.end - b.start) - (a.end - a.start) || a.start - b.start,
  );
  const kept = [];
  for (const c of ranked) {
    if (!kept.some((k) => c.start < k.end && k.start < c.end)) kept.push(c);
  }
  return kept.sort((a, b) => a.start - b.start);
}

export function detectRules(text) {
  if (!text) return [];
  return resolveOverlaps(detectCandidates(text));
}
