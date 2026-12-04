// Session: an append-only mapping between real PII and its surrogates.
// `apply` turns text + detected spans into safe text (placeholders or realistic fakes),
// `restore` puts the originals back into a model's answer, `knownSpans` finds entities already
// in the session in a new text, `leftovers` finds surrogates a restore could not put back.
// Pure ES module, in memory only.

import { fakeLike, mulberry32 } from './checksums.js';
import {
  personKey, guessPerson, isTitle, CASES, FAKE_PEOPLE, renderFake, fakeForms, stem, analyzeFirstName,
} from './pl-names.js';

// ─── Constants ───

// Labels whose identity is their digits and letters only (spacing and hyphens do not matter).
const NUMBER_LABELS = new Set([
  'PESEL', 'NIP', 'REGON', 'NR_DOWODU', 'NR_PASZPORTU', 'NR_PRAWA_JAZDY', 'NPWZ', 'IBAN', 'NR_RACHUNKU',
  'NR_KARTY', 'CVV', 'NR_POLISY', 'NR_SZKODY', 'NR_UMOWY', 'NR_KW', 'NR_DOKUMENTACJI', 'NR_REJESTRACYJNY',
  'VIN', 'TELEFON', 'KOD_POCZTOWY',
]);

// Proper-noun labels: their restored value starts with a capital when the surrogate did.
const PROPER_LABELS = new Set(['OSOBA', 'MIEJSCOWOSC', 'ADRES', 'PLACOWKA']);

// Fake cities that decline regularly: -ów (masculine), -owo (neuter), -ice (plural).
// No form of one equals a form of another or a fake street name.
const FAKE_CITY_NAMES = [
  'Wierzbinów', 'Jarzębinów', 'Jesionów', 'Dębinów', 'Olszynowo', 'Brzezinowo', 'Grabinowo', 'Topolinowo',
  'Jaworowo', 'Cisowice', 'Jodłowice', 'Wiązowice', 'Klonowice', 'Bukowice',
];

function declineCity(nom) {
  if (nom.endsWith('ów')) {
    const s = nom.slice(0, -2) + 'ow';
    return { nom, gen: s + 'a', dat: s + 'owi', acc: nom, ins: s + 'em', loc: s + 'ie', voc: s + 'ie' };
  }
  if (nom.endsWith('owo')) {
    const s = nom.slice(0, -1);
    return { nom, gen: s + 'a', dat: s + 'u', acc: nom, ins: s + 'em', loc: s + 'ie', voc: nom };
  }
  const s = nom.slice(0, -1); // -ice
  return { nom, gen: s, dat: s + 'om', acc: nom, ins: s + 'ami', loc: s + 'ach', voc: nom };
}

export const FAKE_CITIES = FAKE_CITY_NAMES.map((nom) => ({ forms: declineCity(nom) }));

// Fake streets: adjective-style names, nominative after "ul." and genitive/locative after
// "przy"/"ulicy" ("ul. Kalinowa 7", "przy ul. Kalinowej 7").
const FAKE_STREET_SPEC = [
  ['Kalinowa', '7'], ['Wrzosowa', '21'], ['Akacjowa', '3'], ['Bursztynowa', '18'], ['Konwaliowa', '9'],
  ['Słonecznikowa', '4'], ['Tatarakowa', '15'], ['Rumiankowa', '11'], ['Paprociowa', '6'], ['Szafirowa', '23'],
  ['Mirtowa', '8'], ['Lawendowa', '2'], ['Wiśniowa', '17'], ['Jaśminowa', '12'],
];
export const FAKE_STREETS = FAKE_STREET_SPEC.map(([nom, num]) => ({ nom, gen: nom.slice(0, -1) + 'ej', num }));

// Street prefixes kept outside the fake so they are never doubled ("ul. ul. Kalinowa").
const STREET_PREFIX = /^(?:(?:ul|al|os|pl)\.|ulic[aąęy]|alej[aąę]|alei|osiedl[ea]|plac(?:u|em)?)[ \t ]*/i;
const GENITIVE_PREFIX = /^(?:ulicy|alei)/i;

// Prepositions that set the case of a following city name.
const PREP_CASE = new Map([
  ...['w', 'we', 'na', 'o', 'przy', 'po'].map((p) => [p, 'loc']),
  ...['do', 'z', 'ze', 'od', 'spod', 'koło', 'obok', 'około', 'dla', 'u', 'niedaleko', 'sprzed', 'znad', 'zza', 'wokół', 'blisko'].map((p) => [p, 'gen']),
  ...['pod', 'nad', 'przed', 'za', 'między', 'pomiędzy'].map((p) => [p, 'ins']),
  ...['ku', 'dzięki'].map((p) => [p, 'dat']),
]);
// Endings a city name in that case can have.
const CASE_ENDING = {
  loc: /(?:ie|u|i|y|em|ach|ym|ej)$/,
  gen: /(?:a|y|i|u|ic|ów|ego|ej)$/,
  ins: /(?:em|ą|ami|ym|im)$/,
  dat: /(?:owi|u|ie|om|i|emu)$/,
};

const MAX_TRIES = 8;
const KNOWN_MIN = 3;        // shortest literal / stem knownSpans looks for
const KNOWN_KEY_MIN = 5;    // shortest identifier key knownSpans looks for
const STREET_STEM_MIN = 5;  // shortest street name knownSpans looks for alone

// Shape an original must have before `fakeLike` may touch it; anything else (an address
// mislabelled as a postal code, a name inside a phone span) gets the placeholder.
const FAKE_LIKE_SHAPES = {
  KOD_POCZTOWY: /^\d{2}[- ]?\d{3}$/,
  TELEFON: /^(?=.*\d)[\d\s()+-]+$/,
  PESEL: /^(?=.*\d)[\d\s.-]+$/,
  NIP: /^(?:PL\s?)?(?=.*\d)[\d\s.-]+$/i,
  REGON: /^(?=.*\d)[\d\s.-]+$/,
  NR_KARTY: /^(?=.*\d)[\d\s.-]+$/,
  IBAN: /^(?:[A-Za-z]{2}\s?)?[\d\s]+$/,
  NR_RACHUNKU: /^(?:[A-Za-z]{2}\s?)?[\d\s]+$/,
  NR_DOWODU: /^[A-Za-z]{3}\s?\d{6}$/,
  NR_PASZPORTU: /^[A-Za-z]{2}\s?\d{7}$/,
};

// Placeholder-shaped strings in user text ("[OSOBA_1]", "osoba_4", "OSOBA\_2").
const PLACEHOLDER_SHAPE = /(?<![\p{L}\p{N}_])([A-Za-z]+(?:\\?_[A-Za-z]+)*)\\?_(\d+)(?![\p{L}\p{N}_])/gu;
// The same, with optional (escaped) brackets around it, for leftovers.
const PLACEHOLDER_BRACKETED = /(?:\\?\[)?(?<![\p{L}\p{N}_])([A-Za-z]+(?:\\?_[A-Za-z]+)*)\\?_(\d+)(?![\p{L}\p{N}_])(?:\\?\])?/gu;
const CAP_WORD = /\p{Lu}\p{L}*(?:-\p{L}+)*/gu;
const LEGAL_FORM_END = /[  ]+(?:[Ss]p\.[  ]?z[  ]?o\.[  ]?o\.|P\.[  ]?S\.[  ]?A\.|S\.[  ]?A\.|[Ss]p\.[  ]?[jkJK]\.|[Ss]\.[  ]?[cC]\.)$/;

// ─── Helpers ───

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alnumKey = (s) => s.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
const wordRe = (body, flags) => new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, flags);
const flexSpaces = (s) => escapeRe(s).replace(/\s+/g, '\\s+');
const lastWord = (s) => (s.match(/\p{L}+/gu) || ['']).pop();
const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Splits a person mention into leading title words and the name ("dr Jan Kowalski" -> "dr ", "Jan Kowalski").
function splitTitles(text) {
  let prefix = text.match(/^\s*/)[0];
  let rest = text.slice(prefix.length);
  for (;;) {
    const w = rest.match(/^(\S+)(\s+)(?=\S)/);
    if (!w || !isTitle(w[1])) break;
    prefix += w[0];
    rest = rest.slice(w[0].length);
  }
  return { prefix, name: rest.trimEnd(), suffix: rest.slice(rest.trimEnd().length) };
}

function asciiLower(s) {
  return s.replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const hasWord = (haystack, word) => wordRe(escapeRe(word), 'u').test(haystack);

// Every run of 4 letters inside the words of `s`, lowercased.
function letterGrams(s) {
  const out = new Set();
  for (const w of s.toLowerCase().match(/\p{L}+/gu) || []) {
    for (let i = 0; i + 4 <= w.length; i++) out.add(w.slice(i, i + 4));
  }
  return out;
}

// Does a run of 4+ letters of the original survive in the fake?
function leaks(original, fake) {
  const f = fake.toLowerCase();
  for (const g of letterGrams(original)) if (f.includes(g)) return true;
  return false;
}

// Every string a fake can appear as (cities and streets have several forms).
function fakeTexts(fake) {
  if (typeof fake === 'string') return [fake];
  if (fake.forms) return [...new Set(Object.values(fake.forms))];
  return [`${fake.nom} ${fake.num}`, `${fake.gen} ${fake.num}`];
}

// Name parts of one person mention: {full, first, last} as far as the mention shows them.
function mentionParts(name, g) {
  const words = name.split(/\s+/);
  if (words.length >= 2) return { full: name, first: words[0], last: words[words.length - 1] };
  return g.hasFirst && !g.hasLast ? { first: name } : { last: name };
}

// Regex body for a phone number fake: country code optional (dropped, added, or written as 48/0048/(+48)).
function phoneBody(fake) {
  let digits = fake.replace(/\D/g, '');
  if (/^0048\d{9}$/.test(digits)) digits = digits.slice(4);
  else if (/^48\d{9}$/.test(digits) && /^\D*(?:\+|00)?48/.test(fake)) digits = digits.slice(2);
  return `(?:\\(?(?:\\+|00)?48\\)?[\\s-]*)?${digits.split('').join('[\\s-]*')}`;
}

// Regex body matching the same letters and digits with any spaces/hyphens between; other punctuation optional.
function regroupedBody(fake) {
  const toks = [];
  for (const ch of fake) {
    if (/[\p{L}\p{N}]/u.test(ch)) toks.push(escapeRe(ch));
    else if (!/[\s-]/.test(ch)) toks.push(`(?:${escapeRe(ch)})?`);
  }
  return toks.join('[\\s-]*');
}

// Would any form of a fake person reveal part of a real name? Besides 4-letter runs, a
// whole word equal to a word of the original counts (short names such as Ewa or Jan).
function personLeaks(original, person) {
  const words = new Set((original.toLowerCase().match(/\p{L}+/gu) || []));
  return fakeForms(person).some(({ text }) => leaks(original, text)
    || text.toLowerCase().split(' ').some((w) => words.has(w)));
}

// Case of a city mention from the preposition before it and the word's ending.
function cityCase(original, before) {
  const prep = (before.match(/(\p{L}+)[ \t ]*$/u) || [])[1];
  const c = prep && PREP_CASE.get(prep.toLowerCase());
  if (!c) return 'nom';
  return CASE_ENDING[c].test(lastWord(original).toLowerCase()) ? c : 'nom';
}

// Splits an address into the street prefix kept in clear and the rest.
function splitStreet(original) {
  const prefix = (original.match(STREET_PREFIX) || [''])[0];
  return { prefix, rest: original.slice(prefix.length) };
}

// 'gen' when the street name is in the genitive/locative ("Grunwaldzkiej 182", "ulicy Długiej"), else 'nom'.
function streetForm(prefix, rest) {
  if (GENITIVE_PREFIX.test(prefix)) return 'gen';
  const name = (rest.match(/^\D*/)[0].match(/\p{L}+/gu) || []).pop() || '';
  return /ej$/.test(name) ? 'gen' : 'nom';
}

// The other form of a street rest, by the adjective ending of the word before the number.
function otherStreetForm(rest, to) {
  const m = rest.match(/^(\D*?)(\p{L}+)(?=\D*\d)/u);
  if (!m) return null;
  const w = m[2];
  let out = null;
  if (to === 'nom' && /[kg]iej$/.test(w)) out = w.slice(0, -3) + 'a';
  else if (to === 'nom' && /ej$/.test(w)) out = w.slice(0, -2) + 'a';
  else if (to === 'gen' && /[kg]a$/.test(w)) out = w.slice(0, -1) + 'iej';
  else if (to === 'gen' && /a$/.test(w)) out = w.slice(0, -1) + 'ej';
  return out ? m[1] + out + rest.slice(m[0].length) : null;
}

// Identity key of an address: stems of its words and its digits, without the prefix.
function streetKey(original) {
  const { rest } = splitStreet(original);
  return (rest.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).map((w) => (/\d/.test(w) ? w : stem(w))).join(' ');
}

// Nominative of a surname when it can be derived safely, else null.
function nominativeSurname(word, gender) {
  if (word.includes('-')) {
    const parts = word.split('-').map((p) => nominativeSurname(p, gender));
    return parts.every(Boolean) ? parts.join('-') : null;
  }
  const w = word;
  const adj = w.match(/^(.*(?:sk|ck|dzk))(iego|iemu|im|iej|ą|i|a)$/u);
  if (adj) {
    if (['iego', 'iemu'].includes(adj[2]) || (adj[2] === 'im' && gender !== 'f')) return adj[1] + 'i';
    if (['iej', 'ą'].includes(adj[2])) return adj[1] + 'a';
    return w; // already -ski / -ska
  }
  const consonantEnd = /[^aeiouyąęó]$/i;
  if (gender === 'm') {
    // Case endings first ("Nowakiem" ends in a consonant too), then a bare consonant stem.
    for (const end of ['iem', 'owi', 'em', 'ie', 'u', 'a']) {
      if (!w.endsWith(end)) continue;
      const cand = w.slice(0, -end.length);
      // A mobile e (Kaczmarek -> Kaczmarka, Dudek -> Dudkiem) cannot be undone safely.
      if (cand.length < 3 || !consonantEnd.test(cand) || /[^aeiouyąęó][kłlc]$/i.test(cand)) return null;
      return stem(cand) === stem(w) ? cand : null;
    }
    return consonantEnd.test(w) ? w : null;
  }
  if (gender === 'f' && /a$/.test(w)) return w;
  // A woman's -a noun surname in the accusative/instrumental: Zarębę, Zarębą -> Zaręba.
  if (gender === 'f' && /[^aeiouyąęó][ąę]$/i.test(w)) {
    const cand = w.slice(0, -1) + 'a';
    return stem(cand) === stem(w) ? cand : null;
  }
  return consonantEnd.test(w) ? w : null;
}

// Dictionary lemma of a first-name form, when it agrees with the known gender.
function firstLemma(word, gender) {
  const r = analyzeFirstName(word);
  if (!r) return null;
  return !gender || r.gender === gender ? r.lemma : null;
}

// ─── Session ───

export class Session {
  constructor(seed = Date.now()) {
    this.rng = mulberry32(seed);
    this.clear();
  }

  clear() {
    this.entities = [];          // in order of first appearance
    this.byKey = new Map();      // label + '\u0000' + key -> entity (multi-word people and every other label)
    this.counters = new Map();   // label -> highest n issued or seen in user text
    this.tick = 0;               // mention counter, for "most recently mentioned"
    this.texts = [];             // every text passed to apply (to avoid issuing fakes that occur in it)
    this.capStems = new Set();   // stems of every capitalised word in those texts
    this.originals = new Set();  // lowercased mention texts
    this.issued = new Set();     // lowercased string fakes issued (people are tracked by usedPeople)
    this.usedPeople = new Set(); // FAKE_PEOPLE indices used for OSOBA or EMAIL
    this.usedCities = new Set();
    this.usedStreets = new Set();
  }

  get size() {
    return this.entities.length;
  }

  apply(text, spans, mode) {
    if (typeof text !== 'string') throw new TypeError('text must be a string');
    if (mode !== 'remove' && mode !== 'replace') throw new TypeError(`unknown mode: ${mode}`);
    if (!Array.isArray(spans)) throw new TypeError('spans must be an array');
    let prevEnd = 0;
    for (const sp of spans) {
      const ok = sp && Number.isInteger(sp.start) && Number.isInteger(sp.end) && typeof sp.label === 'string'
        && sp.start >= prevEnd && sp.start < sp.end && sp.end <= text.length;
      if (!ok) throw new TypeError(`invalid, overlapping or unsorted span: ${JSON.stringify(sp)}`);
      prevEnd = sp.end;
    }

    this.texts.push(text);
    for (const m of text.matchAll(CAP_WORD)) this.capStems.add(stem(m[0]));
    // Numbers typed by the user in placeholder shape are never issued for a new entity.
    for (const m of text.matchAll(PLACEHOLDER_SHAPE)) {
      if (Number(m[2]) > 9999) continue; // a ticket or order number, not one of ours
      const label = m[1].replace(/\\/g, '').toUpperCase();
      this.counters.set(label, Math.max(this.counters.get(label) || 0, Number(m[2])));
    }
    const mentions = spans.map((sp) => {
      const original = text.slice(sp.start, sp.end);
      this.originals.add(original.toLowerCase());
      const ctx = { before: text.slice(Math.max(0, sp.start - 24), sp.start) };
      if (sp.label === 'OSOBA') {
        const { entity, info } = this._personFor(original);
        return { sp, original, entity, ctx: { ...ctx, person: info } };
      }
      return { sp, original, entity: this._entityFor(sp.label, original, ctx), ctx };
    });

    const parts = [];
    let pos = 0;
    for (const { sp, original, entity, ctx } of mentions) {
      if (sp.start > pos) parts.push({ text: text.slice(pos, sp.start), span: null, original: null });
      parts.push({ text: this._surrogate(entity, original, mode, ctx), span: sp, original });
      pos = sp.end;
    }
    if (pos < text.length) parts.push({ text: text.slice(pos), span: null, original: null });
    return { safe: parts.map((p) => p.text).join(''), parts };
  }

  restore(answer) {
    if (typeof answer !== 'string' || !answer || !this.entities.length) return answer;
    const cands = []; // {len, re, value: string | (match) => string, proper}
    for (const e of this.entities) {
      const ph = `${e.label}_${e.n}`;
      const phBody = ph.split('_').map(escapeRe).join('\\\\?_'); // Markdown may escape underscores
      cands.push({
        len: ph.length + 2,
        re: new RegExp(`(?:\\\\?\\[|(?<![\\p{L}\\p{N}_]))${phBody}(?:\\\\?\\]|(?![\\p{L}\\p{N}_]))`, 'giu'),
        value: e.label === 'OSOBA' ? (m) => this._placeholderPerson(e, answer, m.index) : e.original,
        proper: PROPER_LABELS.has(e.label),
        ph: true,
      });
      if (!e.fake) continue;
      if (e.label === 'OSOBA') {
        // A lone first name followed by another capitalised word ("Adama Mickiewicza") is a
        // different proper noun, unless that word is a form of the fake's surname.
        const surnames = [...new Set(Object.values(e.fake.last))].map(escapeRe).join('|');
        const notBeforeName = `(?![ \\t]+(?!(?:${surnames})(?![\\p{L}\\p{N}]))\\p{Lu})`;
        for (const { text, part, cases } of this._personForms(e.fake)) {
          const value = this._personValue(e, part, cases);
          const body = text.split(' ').map(escapeRe).join('\\s+');
          const re = part === 'first' ? new RegExp(wordRe(body, 'gu').source + notBeforeName, 'gu') : wordRe(body, 'gu');
          cands.push({ len: text.length, re, value, proper: true });
          if (part === 'first') {
            // "Adam W." : first name plus the fake surname's initial and a dot.
            const initial = escapeRe(e.fake.last.nom[0]);
            const reInit = wordRe(`${body}[ \\t]+${initial}\\.`, 'gu');
            const words = e.name.split(/\s+/);
            const v = words.length >= 2 ? `${value} ${words[words.length - 1][0]}.` : value;
            cands.push({ len: text.length + 3, re: reInit, value: v, proper: true });
          }
          if (part === 'full') {
            const upper = text.toUpperCase().split(' ').map(escapeRe).join('\\s+');
            cands.push({ len: text.length, re: wordRe(upper, 'gu'), value, proper: false });
          }
        }
        continue;
      }
      if (e.label === 'MIEJSCOWOSC' && e.fake.forms) {
        for (const form of fakeTexts(e.fake)) {
          cands.push({ len: form.length, re: wordRe(flexSpaces(form), 'gu'), value: e.original, proper: true });
        }
        continue;
      }
      if (e.label === 'ADRES' && e.fake.num) {
        for (const form of ['nom', 'gen']) {
          const text = `${e.fake[form]} ${e.fake.num}`;
          cands.push({ len: text.length, re: wordRe(flexSpaces(text), 'gu'), value: this._streetValue(e, form), proper: true });
        }
        continue;
      }
      cands.push({ len: e.fake.length, re: wordRe(escapeRe(e.fake), e.label === 'EMAIL' ? 'giu' : 'gu'), value: e.original, proper: PROPER_LABELS.has(e.label) });
      if (NUMBER_LABELS.has(e.label) && /\d/.test(e.fake)) {
        const body = e.label === 'TELEFON' ? phoneBody(e.fake) : regroupedBody(e.fake);
        cands.push({ len: e.fake.length - 0.5, re: wordRe(body, 'giu'), value: e.original, proper: false });
      }
    }
    cands.sort((a, b) => b.len - a.len);

    // One pass: longer surrogates claim their ranges first; a claimed range is never rescanned.
    const taken = [];
    const overlaps = (s, t) => taken.some((r) => s < r.end && t > r.start);
    for (const c of cands) {
      for (const m of answer.matchAll(c.re)) {
        const s = m.index;
        const t = s + m[0].length;
        if (t <= s || overlaps(s, t)) continue;
        let value = typeof c.value === 'function' ? c.value(m) : c.value;
        // A capitalised surrogate of a proper noun never comes back all lower-case (R2, N4): each
        // word of an all-lower-case original is capitalised (not abbreviations such as "ul.");
        // an original seen with any capital is returned exactly as seen.
        if (c.proper && /^\p{Lu}/u.test(m[0].replace(/^\\?\[/, '')) && value === value.toLowerCase()) {
          value = value.replace(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}-]+(?![\p{L}.])/gu, capitalise);
        }
        taken.push({ start: s, end: t, value });
      }
    }
    taken.sort((a, b) => a.start - b.start);
    let out = '';
    let pos = 0;
    for (const r of taken) {
      out += answer.slice(pos, r.start) + r.value;
      pos = r.end;
    }
    return out + answer.slice(pos);
  }

  // Every occurrence in `text` of an entity already in the session (I1): people by surname
  // stem (or the stem of a one-word person), identifiers by their letters and digits, the rest literally.
  knownSpans(text) {
    if (typeof text !== 'string' || !text || !this.entities.length) return [];
    const out = [];
    const add = (start, end, label) => out.push({ start, end, label, source: 'rule', score: 1.0 });
    const personStems = new Map(); // stem -> true
    const streetStems = new Set();
    for (const e of this.entities) {
      if (e.label === 'OSOBA') {
        const words = e.name.split(/\s+/).filter(Boolean);
        const pick = words.length >= 2 ? [words[words.length - 1]] : words;
        for (const w of pick) {
          for (const p of [w, ...(w.includes('-') ? w.split('-') : [])]) {
            const k = stem(p);
            if (k.length >= KNOWN_MIN) personStems.set(k, true);
          }
        }
        continue;
      }
      if (NUMBER_LABELS.has(e.label)) {
        if (e.key.length < KNOWN_KEY_MIN) continue;
        const chars = [...e.key].map(escapeRe);
        const lead = /\p{N}/u.test(e.key[0]) ? '(?<!\\p{N})' : '(?<![\\p{L}\\p{N}])';
        const tail = /\p{N}/u.test(e.key[e.key.length - 1]) ? '(?!\\p{N})' : '(?![\\p{L}\\p{N}])';
        const re = new RegExp(`${lead}${chars.join('[\\s./-]*')}${tail}`, 'giu');
        for (const m of text.matchAll(re)) add(m.index, m.index + m[0].length, e.label);
        continue;
      }
      if (e.label === 'ADRES') {
        // The street name alone, in any form ("ul. Grunwaldzkiej 182" -> "Grunwaldzka", "przy Grunwaldzkiej").
        const name = (splitStreet(e.original).rest.match(/^\D*/)[0].match(CAP_WORD) || []).pop();
        if (name && name.length >= STREET_STEM_MIN) streetStems.add(stem(name));
      }
      const literals = [e.original.trim()];
      if (e.label === 'PLACOWKA' && LEGAL_FORM_END.test(literals[0])) literals.push(literals[0].replace(LEGAL_FORM_END, ''));
      for (const lit of literals) {
        if (lit.length < KNOWN_MIN) continue;
        for (const m of text.matchAll(wordRe(flexSpaces(lit), 'giu'))) add(m.index, m.index + m[0].length, e.label);
      }
    }
    if (personStems.size) {
      for (const m of text.matchAll(CAP_WORD)) {
        const parts = [m[0], ...(m[0].includes('-') ? m[0].split('-') : [])];
        if (parts.some((p) => personStems.has(stem(p)))) add(m.index, m.index + m[0].length, 'OSOBA');
      }
    }
    if (streetStems.size) {
      for (const m of text.matchAll(CAP_WORD)) if (streetStems.has(stem(m[0]))) add(m.index, m.index + m[0].length, 'ADRES');
    }
    // Sorted; an occurrence inside a longer one is dropped.
    out.sort((a, b) => a.start - b.start || b.end - a.end);
    const kept = [];
    for (const s of out) {
      const last = kept[kept.length - 1];
      if (last && s.start < last.end) continue;
      kept.push(s);
    }
    return kept;
  }

  // Surrogates of this session that are still in a restored text (I2c): placeholders with one
  // of the session's labels, any form of an issued fake city, street or person, other fakes literally.
  leftovers(restored) {
    if (typeof restored !== 'string' || !restored || !this.entities.length) return [];
    const labels = new Set(this.entities.map((e) => e.label));
    const found = [];
    for (const m of restored.matchAll(PLACEHOLDER_BRACKETED)) {
      if (labels.has(m[1].replace(/\\/g, '').toUpperCase())) found.push({ start: m.index, end: m.index + m[0].length });
    }
    const stems = new Set();
    const literals = new Set();
    for (const e of this.entities) {
      if (!e.fake) continue;
      if (e.label === 'OSOBA') {
        stems.add(stem(e.fake.last.nom));
        stems.add(stem(e.fake.first.nom));
      } else if (e.fake.forms) {
        for (const f of Object.values(e.fake.forms)) stems.add(stem(f));
      } else if (e.fake.num) {
        stems.add(stem(e.fake.nom));
        stems.add(stem(e.fake.gen));
      } else literals.add(e.fake);
    }
    for (const m of restored.matchAll(CAP_WORD)) {
      if (stems.has(stem(m[0]))) found.push({ start: m.index, end: m.index + m[0].length });
    }
    const low = restored.toLowerCase();
    for (const lit of literals) {
      const l = lit.toLowerCase();
      for (let i = low.indexOf(l); i >= 0; i = low.indexOf(l, i + 1)) found.push({ start: i, end: i + l.length });
    }
    found.sort((a, b) => a.start - b.start || b.end - a.end);
    const out = [];
    for (const f of found) {
      const last = out[out.length - 1];
      if (last && f.start < last.end) continue;
      out.push({ ...f, text: restored.slice(f.start, f.end) });
    }
    return out;
  }

  // ─── Entities ───

  _newEntity(label, key, original) {
    const n = (this.counters.get(label) || 0) + 1;
    this.counters.set(label, n);
    const e = { label, n, key, original, gender: null, fake: null, fakeTried: false, lastSeen: 0 };
    if (label === 'OSOBA') {
      e.name = splitTitles(original).name;
      e.byCase = new Map(); // case -> {full?, first?, last?} first seen in that case
    }
    if (label === 'ADRES') e.streetSeen = new Map(); // 'nom' | 'gen' -> rest first seen in that form
    this.entities.push(e);
    return e;
  }

  _entityFor(label, original) {
    let key;
    if (NUMBER_LABELS.has(label)) key = alnumKey(original);
    else if (label === 'ADRES') key = streetKey(original);
    else key = original.trim().toLowerCase();
    const id = `${label}\u0000${key}`;
    let e = this.byKey.get(id);
    if (!e) {
      e = this._newEntity(label, key, original);
      this.byKey.set(id, e);
    }
    if (label === 'ADRES') {
      const { prefix, rest } = splitStreet(original);
      const form = streetForm(prefix, rest);
      if (!e.streetSeen.has(form)) e.streetSeen.set(form, rest);
    }
    return e;
  }

  // -> {entity, info: {case, hasFirst, hasLast}} for one person mention.
  _personFor(original) {
    const key = personKey(original);
    const g = guessPerson(original);
    const info = { case: g.case, hasFirst: g.hasFirst, hasLast: g.hasLast };
    let e;
    if (!key.includes(' ')) {
      // A bare (one-word) mention is joined afresh every time, never cached.
      const joined = this._joinBare(key, g.gender, splitTitles(original).name);
      e = joined ? joined.e : this._newEntity('OSOBA', key, original);
      if (joined && joined.by === 'first' && !g.hasFirst) {
        // A first name outside the dictionary ("Oksana") is still the first-name part.
        info.hasFirst = true;
        info.hasLast = false;
      }
      // A bare masculine surname in -a whose nominative is known (seen, or safely derived) and
      // different is a genitive ("Barana" of Jerzy Baran, "Wójcika" of Tomasz Wójcik).
      const word = splitTitles(original).name;
      if (joined && info.hasLast && !info.hasFirst && info.case === 'nom' && (e.gender || g.gender) === 'm'
        && /[^aeiouyąęó]a$/.test(word)) {
        const seenNom = (e.byCase.get('nom') || {}).last;
        const nomLast = seenNom || nominativeSurname(e.name.split(/\s+/).pop(), 'm');
        if (nomLast && nomLast !== word && stem(nomLast) === stem(word)) info.case = 'gen';
      }
    } else {
      const id = `OSOBA\u0000${key}`;
      e = this.byKey.get(id);
      if (!e) {
        e = this._adoptBare(key, g.gender, original) || this._newEntity('OSOBA', key, original);
        this.byKey.set(id, e);
      }
    }
    if (g.gender && !e.gender) e.gender = g.gender;
    e.lastSeen = ++this.tick;
    const name = splitTitles(original).name;
    const known = e.byCase.get(info.case) || {};
    e.byCase.set(info.case, { ...mentionParts(name, info), ...known });
    return { entity: e, info };
  }

  // Among candidates: same gender first, then unknown gender; most recent wins.
  // A known opposite gender never joins (it is another person).
  _pickByGender(list, gender) {
    const recent = (l) => (l.length ? l.reduce((a, b) => (b.lastSeen > a.lastSeen ? b : a)) : null);
    if (!gender) return recent(list);
    return recent(list.filter((e) => e.gender === gender)) || recent(list.filter((e) => !e.gender));
  }

  // A one-word mention joins a person by surname stem, else by first-name stem. -> {e, by} | null
  _joinBare(word, gender, form = '') {
    // A woman's noun-type surname does not decline: "Wójcika" is never Agnieszka Wójcik.
    const undeclinedMismatch = (e) => {
      if (e.gender !== 'f') return false;
      const last = e.name.split(/\s+/).pop();
      return !/(sk|ck|dzk)a$/i.test(last) && /[^aeiouyąęó]$/i.test(last) && last.toLowerCase() !== form.toLowerCase();
    };
    const people = this.entities.filter((e) => e.label === 'OSOBA' && !undeclinedMismatch(e));
    const lastOf = (e) => e.key.split(' ').pop();
    const bySurname = this._pickByGender(people.filter((e) => lastOf(e) === word), gender);
    if (bySurname) return { e: bySurname, by: 'last' };
    const byFirst = this._pickByGender(people.filter((e) => e.key.includes(' ') && e.key.split(' ')[0] === word), gender);
    return byFirst ? { e: byFirst, by: 'first' } : null;
  }

  // A new full name adopts an earlier one-word entity with its surname stem and no conflicting gender.
  _adoptBare(key, gender, original) {
    const surname = key.split(' ').pop();
    const list = this.entities.filter((e) => e.label === 'OSOBA' && e.key === surname
      && (!gender || ((!e.gender || e.gender === gender) && (!e.fake || e.fake.gender === gender)))
      // The adopted original replaces e.original, so an issued fake must not leak against it.
      && !(e.fake && personLeaks(original, e.fake)));
    if (!list.length) return null;
    const e = list.reduce((a, b) => (b.lastSeen > a.lastSeen ? b : a));
    e.key = key;
    e.original = original;
    e.name = splitTitles(original).name;
    return e;
  }

  // ─── People on restore ───

  // Every form of a fake person with its part and the cases it can stand for.
  _personForms(person) {
    const byText = new Map();
    for (const { text, part } of fakeForms(person)) byText.set(text, { text, part, cases: [] });
    for (const c of CASES) {
      byText.get(`${person.first[c]} ${person.last[c]}`)?.cases.push(c);
      const f = byText.get(person.first[c]);
      if (f && f.part === 'first') f.cases.push(c);
      const l = byText.get(person.last[c]);
      if (l && l.part === 'last') l.cases.push(c);
    }
    return [...byText.values()];
  }

  // The original seen in the fake form's case if any; else the nominative (seen or safely
  // derived); else the first-seen name (or its first/last word).
  _personValue(e, part, cases) {
    for (const c of cases) {
      const seen = e.byCase.get(c);
      if (seen && seen[part]) return seen[part];
    }
    // Not seen in this case: the nominative (seen or safely derived) rather than another case (R1).
    const nom = this._nominative(e);
    if (nom[part]) return nom[part];
    const words = e.name.split(/\s+/);
    if (words.length >= 2 && part === 'first') return words[0];
    if (words.length >= 2 && part === 'last') return words[words.length - 1];
    return e.name;
  }

  // Nominative {full, first?, last?} of a person: as seen in the nominative, else derived
  // when the endings allow it safely, else the first-seen form.
  _nominative(e) {
    const seen = e.byCase.get('nom') || {};
    const words = e.name.split(/\s+/).filter(Boolean);
    if (seen.full) {
      const w = seen.full.split(/\s+/);
      return { full: seen.full, first: w[0], last: w[w.length - 1] };
    }
    const g = e.gender;
    if (words.length === 1) {
      const w = words[0];
      if (seen.first || seen.last) return { full: seen.first || seen.last, first: seen.first, last: seen.last };
      const lemma = firstLemma(w, g);
      if (lemma) return { full: lemma, first: lemma };
      const last = nominativeSurname(w, g);
      return last ? { full: last, last } : { full: w };
    }
    // Every word derived (or seen in the nominative), else the whole first-seen form (N2).
    const first = seen.first || firstLemma(words[0], g);
    const last = seen.last || nominativeSurname(words[words.length - 1], g);
    const middles = words.slice(1, -1).map((w) => firstLemma(w, g));
    if (!first || !last || middles.some((m) => !m)) return { full: e.name, first: words[0], last: words[words.length - 1] };
    return { full: [first, ...middles, last].join(' '), first, last };
  }

  // Value of a person placeholder at `at` in the answer (R1, I5): the nominative full name;
  // after a title or Pan/Pani the name without its own title, surname only when the person
  // was also mentioned by surname alone.
  _placeholderPerson(e, answer, at) {
    const nom = this._nominative(e);
    const tw = answer.slice(Math.max(0, at - 40), at).match(/(\p{L}+)\.?[ \t ]+$/u);
    if (tw && isTitle(tw[1])) {
      const surnameOnly = [...e.byCase.values()].some((p) => p.last && !p.full);
      return surnameOnly && nom.last ? nom.last : nom.full;
    }
    return splitTitles(e.original).prefix + nom.full;
  }

  // ─── Streets on restore ───

  // The original street (without its prefix) for a fake in `form`: seen in that form, else
  // derived from the other form by the adjective ending, else the first seen.
  _streetValue(e, form) {
    if (e.streetSeen.has(form)) return e.streetSeen.get(form);
    const other = e.streetSeen.get(form === 'nom' ? 'gen' : 'nom');
    if (other !== undefined) return otherStreetForm(other, form) || other;
    return splitStreet(e.original).rest;
  }

  // ─── Surrogates ───

  _placeholder(e) {
    return `[${e.label}_${e.n}]`;
  }

  _surrogate(e, original, mode, ctx = {}) {
    if (mode === 'remove') return this._placeholder(e);
    if (!e.fakeTried) {
      e.fakeTried = true;
      e.fake = this._makeFake(e);
      // Last line of defence: no run of 4+ letters of the original may survive in a fake.
      if (e.fake && e.label !== 'OSOBA' && fakeTexts(e.fake).some((f) => leaks(e.original, f))) e.fake = null;
      if (e.fake && e.label !== 'OSOBA') for (const f of fakeTexts(e.fake)) this.issued.add(f.toLowerCase());
    }
    if (!e.fake) return this._placeholder(e);
    if (e.label === 'OSOBA') {
      const { prefix, suffix } = splitTitles(original);
      const info = ctx.person || guessPerson(original);
      return prefix + renderFake(e.fake, { case: info.case, hasFirst: info.hasFirst, hasLast: info.hasLast }) + suffix;
    }
    if (e.label === 'MIEJSCOWOSC' && e.fake.forms) return e.fake.forms[cityCase(original, ctx.before || '')];
    if (e.label === 'ADRES' && e.fake.num) {
      const { prefix, rest } = splitStreet(original);
      const form = streetForm(prefix, rest);
      return `${prefix}${e.fake[form]} ${e.fake.num}`;
    }
    return e.fake;
  }

  _makeFake(e) {
    switch (e.label) {
      case 'OSOBA': {
        // Unknown gender: a first word outside the dictionary ending in -a ("Oksana") reads as feminine.
        const words = e.name.split(/\s+/);
        const guess = words.length >= 2 && !analyzeFirstName(words[0]) && /a$/.test(words[0]) ? 'f' : 'm';
        return this._fakePerson(e.gender || guess, e.original);
      }
      case 'MIEJSCOWOSC': return this._fromList(FAKE_CITIES, this.usedCities, e.original);
      case 'ADRES': {
        // Only something that looks like a street with a number gets a street fake.
        const { rest } = splitStreet(e.original);
        if (!/\p{L}{3}/u.test(rest) || !/\d/.test(rest)) return null;
        return this._fromList(FAKE_STREETS, this.usedStreets, e.original);
      }
      case 'EMAIL': return this._fakeEmail(e.original);
      default: {
        const shape = FAKE_LIKE_SHAPES[e.label];
        if (!shape || !shape.test(e.original.trim())) return null;
        for (let i = 0; i < MAX_TRIES; i++) {
          const f = fakeLike(e.label, e.original, this.rng);
          if (this._fresh(f) && alnumKey(f) !== alnumKey(e.original)) return f;
        }
        return null;
      }
    }
  }

  // Not an original, not an issued fake, and not present in any text seen.
  _fresh(f) {
    const low = f.toLowerCase();
    if (!f || this.originals.has(low) || this.issued.has(low)) return false;
    return !this.texts.some((t) => t.toLowerCase().includes(low));
  }

  // A city or street fake is usable when none of its forms (names alone too) occurs in the texts.
  _fromList(list, used, original) {
    const words = (x) => (x.forms ? Object.values(x.forms) : [x.nom, x.gen]);
    const free = list.map((_, i) => i).filter((i) => !used.has(i)
      && fakeTexts(list[i]).every((f) => this._fresh(f) && !leaks(original, f))
      && words(list[i]).every((w) => !this.texts.some((t) => hasWord(t, w))));
    if (!free.length) return null;
    const i = free[Math.floor(this.rng() * free.length)];
    used.add(i);
    return list[i];
  }

  // A fake person is usable when none of its forms occurs as a word in any text seen, and
  // its surname does not share a stem with any capitalised word seen (m3).
  _personFree(i, original) {
    if (this.usedPeople.has(i)) return false;
    const p = FAKE_PEOPLE[i];
    if (this.capStems.has(stem(p.last.nom))) return false;
    const forms = fakeForms(p).map((f) => f.text);
    if (personLeaks(original, p)) return false;
    return !this.texts.some((t) => forms.some((f) => hasWord(t, f)));
  }

  _fakePerson(gender, original) {
    const free = FAKE_PEOPLE.map((_, i) => i).filter((i) => FAKE_PEOPLE[i].gender === gender && this._personFree(i, original));
    if (!free.length) return null;
    const i = free[Math.floor(this.rng() * free.length)];
    this.usedPeople.add(i);
    return FAKE_PEOPLE[i];
  }

  _fakeEmail(original) {
    const free = FAKE_PEOPLE.map((_, i) => i).filter((i) => this._personFree(i, original));
    while (free.length) {
      const i = free.splice(Math.floor(this.rng() * free.length), 1)[0];
      const p = FAKE_PEOPLE[i];
      const f = `${asciiLower(p.first.nom)}.${asciiLower(p.last.nom)}@example.com`;
      if (this._fresh(f) && !leaks(original, f)) {
        this.usedPeople.add(i);
        return f;
      }
    }
    if (leaks(original, 'osoba@example.com')) return null;
    for (let n = 1; ; n++) {
      const f = `osoba${n}@example.com`;
      if (this._fresh(f)) return f;
    }
  }
}
