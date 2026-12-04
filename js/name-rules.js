// Dictionary-based safety net for person names the model may miss.
// detectNames(text) -> OSOBA spans from first names (pl-names) and titles.

import { analyzeFirstName, isTitle, isAbbreviationTitle, isJobTitle } from './pl-names.js';

const SPAN = { label: 'OSOBA', source: 'rule', score: 0.6 };

// First-name forms that are also ordinary words ("Marka Skoda", "Ani jednego",
// "Kuba" the country). At a sentence start they are not trusted on their own.
const COMMON_WORDS = new Set(`marka maja kuba kuby kubie kubę kubą ani wiktoria wiktorii wiktorię
wiktorią jagoda jagody jagodzie jagodę jagodą franka frankiem frankowi franku oskar oskara oskarem
oskarze`.split(/\s+/));

// Institutional nouns that follow a title without being a name ("Sędzia Sądu Rejonowego").
const INSTITUTIONS = new Set(`sąd sądu sądowi sądem sądzie sądy sądów urząd urzędu urzędowi urzędem urzędzie
urzędy urzędów szpital szpitala szpitalowi szpitalem szpitalu szpitale kancelaria kancelarii kancelarię
kancelarią kancelarie bank banku bankowi bankiem banki wydział wydziału wydziałowi wydziałem wydziale
wydziały zakład zakładu zakładowi zakładem zakładzie zakłady oddział oddziału oddziałowi oddziałem
oddziale oddziały`.split(/\s+/));

// Partnership words in company names ("Kubiak i Wspólnicy", "Nowak i Synowie"): never a person.
const PARTNERSHIP = new Set(`wspólnik wspólnika wspólnikowi wspólnikiem wspólniku wspólnicy wspólników wspólnikom
wspólnikami wspólnikach syn synowie synów synom synami synach spółka spółki spółce spółkę spółką spółek spółkom
spółkami spółkach partner partnerzy partnerów partnerom partnerami partnerach`.split(/\s+/));
export const isPartnershipWord = (w) => PARTNERSHIP.has((w || '').toLowerCase());

const WORD = /\p{L}+(?:-\p{L}+)*/gu;
// A second capitalised word joins a name only when it looks like a surname, so a
// city after a name ("Anna Nowak Poznań") stays out.
const SURNAME_LIKE = /(?:(sk|ck|dzk)(i|a|iego|iemu|im|iej|ą)|(?:[aeiyu]k|[iy]cz)(?:a|owi|iem|em|u)?)$/i;

const isCap = (w) => /^\p{Lu}/u.test(w);
const isAllCaps = (w) => w.length > 1 && w === w.toUpperCase();
const isRoman = (w) => /^[IVXLCDM]+$/.test(w);
const isFirstName = (w) => analyzeFirstName(w) !== null;

export function detectNames(text) {
  const tokens = [...(text || '').matchAll(WORD)].map((m) => ({ word: m[0], start: m.index, end: m.index + m[0].length }));
  const n = tokens.length;
  const gap = (i) => text.slice(i > 0 ? tokens[i - 1].end : 0, tokens[i].start);
  // "3 Maja": a lone name form right after a number is part of a date or street name.
  // A list number ("1. ", "2) ") does not count.
  const afterNumber = (i) => /\d[ \u00a0]*$/.test(gap(i));

  // A token starts a sentence when it is the first one or the text before it holds a
  // newline or . ! ? (a dot right after an abbreviated title or an initial does not count:
  // "dr. Marek", but "z panem. Kowalski" is a new sentence).
  const startsSentence = (i) => {
    if (i === 0) return true;
    const g = gap(i);
    if (g.includes('\n')) return true;
    if (!/[.!?…]/.test(g)) return false;
    const prev = tokens[i - 1].word;
    const abbreviation = isAbbreviationTitle(prev) || /^\p{Lu}$/u.test(prev);
    return !(abbreviation && /^\.\s*$/.test(g));
  };
  // Next word of the same name: capitalised, after a single space, and not a title,
  // institution or Roman numeral ("Jana Pawła II").
  const nameLike = (w) => isCap(w) && !isTitle(w) && !isRoman(w) && !INSTITUTIONS.has(w.toLowerCase()) && !isPartnershipWord(w);
  const joined = (i) => i < n && /^[ \u00a0]$/.test(gap(i)) && nameLike(tokens[i].word);

  const ranges = []; // [firstToken, lastToken]
  const covered = new Array(n).fill(false);
  const mark = (a, b) => {
    ranges.push([a, b]);
    for (let i = a; i <= b; i++) covered[i] = true;
  };

  // Rule 2: title followed by one or two capitalised words (the title itself is not part of the span).
  // A dot may follow only an abbreviated title. A first name after the title is left to Rule 1,
  // which handles middle names. A job title needs a surname-like next word.
  for (let i = 0; i < n - 1; i++) {
    const title = tokens[i].word;
    if (!isTitle(title)) continue;
    const k = i + 1;
    const w = tokens[k].word;
    const gapRe = isAbbreviationTitle(title) ? /^\.?[ \u00a0]$/ : /^[ \u00a0]$/;
    if (!gapRe.test(gap(k)) || !nameLike(w) || isAllCaps(w) || isFirstName(w)) continue;
    // After a job title an institution is more likely than a surname ("Prezes Zarządu").
    if (isJobTitle(title) && !SURNAME_LIKE.test(w)) continue;
    mark(k, joined(k + 1) && SURNAME_LIKE.test(tokens[k + 1].word) ? k + 1 : k);
  }

  // Rule 1: first name, optional middle names, then one or two capitalised words.
  for (let i = 0; i < n; i++) {
    const w = tokens[i].word;
    if (covered[i] || !isCap(w) || !isFirstName(w)) continue;
    const untrusted = startsSentence(i) && COMMON_WORDS.has(w.toLowerCase());
    let k = i + 1;
    for (let middles = 0; middles < 2 && joined(k) && isFirstName(tokens[k].word); middles++) k++;
    const surnameStart = k;
    if (joined(k)) k++;
    if (k > surnameStart && joined(k) && !isFirstName(tokens[k].word) && SURNAME_LIKE.test(tokens[k].word)) k++;
    if (k - 1 === i) continue; // lone first name: Rule 3
    if (untrusted && !(k > surnameStart && SURNAME_LIKE.test(tokens[surnameStart].word))) continue;
    mark(i, k - 1);
    i = k - 1;
  }

  // Rule 3: lone first name; at a sentence start only when it is not also an ordinary word.
  for (let i = 0; i < n; i++) {
    const w = tokens[i].word;
    if (covered[i] || !isCap(w) || !isFirstName(w) || afterNumber(i)) continue;
    if (startsSentence(i) && COMMON_WORDS.has(w.toLowerCase())) continue;
    mark(i, i);
  }

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const spans = [];
  for (const [a, b] of ranges) {
    const start = tokens[a].start;
    const end = tokens[b].end;
    const last = spans[spans.length - 1];
    if (last && start < last.end) last.end = Math.max(last.end, end);
    else spans.push({ start, end, ...SPAN });
  }
  return spans;
}

// ─── Organisations ───

const ORG = { label: 'PLACOWKA', source: 'rule', score: 0.8 };
// A capitalised word, or a camel-case brand ("mBank"); hyphens allowed ("Budimex-Serwis").
const ORG_WORD = '(?:\\p{Lu}|\\p{Ll}+\\p{Lu})[\\p{L}\\p{N}]*(?:-[\\p{L}\\p{N}]+)*';
const ORG_NAME = `${ORG_WORD}(?:[ \\u00a0]+(?:(?:&|i)[ \\u00a0]+)?${ORG_WORD}){0,3}`;
const LEGAL_FORM = '(?:[Ss]p\\.[ \\u00a0]?z[ \\u00a0]?o\\.[ \\u00a0]?o\\.|P\\.[ \\u00a0]?S\\.[ \\u00a0]?A\\.|S\\.[ \\u00a0]?A\\.|[Ss]p\\.[ \\u00a0]?[jkJK]\\.|[Ss]\\.[ \\u00a0]?[cC]\\.)';
const ORG_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${ORG_NAME})[ \\u00a0]+${LEGAL_FORM}(?![\\p{L}\\p{N}])`, 'gu');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ORG_WORD_RE = new RegExp(ORG_WORD, 'gu');
// Leading words that are never part of a company name (sentence starts, prepositions, "Firma", titles).
const ORG_LEAD_STOP = new Set(['Wczoraj', 'Dziś', 'Dzisiaj', 'Jutro', 'W', 'We', 'Z', 'Ze', 'Do', 'Od', 'Dla', 'Na',
  'Przez', 'Firma', 'Spółka', 'Pan', 'Pani']);

// Offset (inside the name) where the company name starts: leading stop words and a leading
// "first name + surname" are dropped, as long as a word remains (N3).
function orgNameStart(name) {
  const words = [...name.matchAll(ORG_WORD_RE)].map((m) => ({ word: m[0], start: m.index }));
  let i = 0;
  for (;;) {
    if (i < words.length - 1 && ORG_LEAD_STOP.has(words[i].word)) { i++; continue; }
    if (i < words.length - 2 && analyzeFirstName(words[i].word)) { i += 2; continue; }
    break;
  }
  return words[i].start;
}

// detectOrgs(text) -> PLACOWKA spans: one to four capitalised words directly followed by a legal
// form (Sp. z o.o., S.A., sp.j., sp.k., s.c., P.S.A.), plus every other whole-word occurrence
// of the bare name in the same text ("Logitrans").
export function detectOrgs(text) {
  if (!text) return [];
  const spans = [];
  const names = new Set();
  for (const m of text.matchAll(ORG_RE)) {
    const cut = orgNameStart(m[1]);
    spans.push({ start: m.index + cut, end: m.index + m[0].length, ...ORG });
    const name = m[1].slice(cut);
    if (name.length >= 3) names.add(name);
  }
  const free = (s, e) => !spans.some((x) => s < x.end && x.start < e);
  const bare = [];
  for (const name of names) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name).replace(/[ \u00a0]+/g, '[ \\u00a0]+')}(?![\\p{L}\\p{N}])`, 'gu');
    for (const m of text.matchAll(re)) {
      const e = m.index + m[0].length;
      if (free(m.index, e) && !bare.some((x) => m.index < x.end && x.start < e)) bare.push({ start: m.index, end: e, ...ORG });
    }
  }
  return [...spans, ...bare].sort((a, b) => a.start - b.start);
}
