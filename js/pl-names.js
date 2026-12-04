// Polish personal names: first-name dictionary, case/gender guessing, stemming,
// and fake people with full declension. Pure ES module, no dependencies.

export const CASES = ['nom', 'gen', 'dat', 'acc', 'ins', 'loc', 'voc'];

// ─── Declension ───

const VOWEL_END = /[aeiouyąęó]$/;

// Locative (= vocative) of a masculine consonant stem: Adamie, Piotrze, Pawle, Marku, Robercie.
function mascLoc(s) {
  if (/(k|g|ch|sz|cz|rz|ż|j|l|c|dz)$/.test(s)) return s + 'u';
  if (s.endsWith('ł')) return s.slice(0, -1) + 'le';
  if (s.endsWith('st')) return s.slice(0, -2) + 'ście';
  if (s.endsWith('r')) return s.slice(0, -1) + 'rze';
  if (s.endsWith('t')) return s.slice(0, -1) + 'cie';
  if (s.endsWith('d')) return s.slice(0, -1) + 'dzie';
  return s + 'ie';
}

// Masculine noun ending in a consonant. `obl` is the oblique stem when the
// nominative has a mobile e (Marek -> Mark-, Paweł -> Pawł-).
function declineMasc(nom, obl = nom) {
  const loc = mascLoc(obl);
  return {
    nom,
    gen: obl + 'a',
    dat: obl + 'owi',
    acc: obl + 'a',
    ins: obl + (/[kg]$/.test(obl) ? 'iem' : 'em'),
    loc,
    voc: loc,
  };
}

// Masculine names with adjectival endings: Antoni, Jerzy, Ignacy.
function declineMascAdj(nom) {
  const s = nom.endsWith('y') ? nom.slice(0, -1) : nom;
  return { nom, gen: s + 'ego', dat: s + 'emu', acc: s + 'ego', ins: nom + 'm', loc: nom + 'm', voc: nom };
}

// Dative/locative of a hard -a stem: Annie, Marcie, Wandzie, Barbarze, Bogumile.
function hardDatLoc(s) {
  if (s.endsWith('st')) return s.slice(0, -2) + 'ście';
  if (s.endsWith('t')) return s.slice(0, -1) + 'cie';
  if (s.endsWith('d')) return s.slice(0, -1) + 'dzie';
  if (s.endsWith('r')) return s.slice(0, -1) + 'rze';
  if (s.endsWith('ł')) return s.slice(0, -1) + 'le';
  if (s.endsWith('k')) return s.slice(0, -1) + 'ce';
  if (s.endsWith('g')) return s.slice(0, -1) + 'dze';
  return s + 'ie';
}

// Noun ending in -a (all feminine names here, plus masculine Kuba).
// Diminutives with a soft or -l stem take the vocative -u (Kasiu, Olu).
function declineA(nom, diminutive = false) {
  const s = nom.slice(0, -1);
  let gen, datLoc;
  if (/(?:[szcn]|dz)i$/.test(s)) {
    gen = datLoc = s; // Kasia -> Kasi, Jadzia -> Jadzi
  } else if (s.endsWith('i')) {
    gen = datLoc = s + 'i'; // Maria -> Marii
  } else if (s.endsWith('j')) {
    gen = datLoc = (VOWEL_END.test(s.slice(0, -1)) ? s.slice(0, -1) : s) + 'i'; // Maja -> Mai, Patrycja -> Patrycji
  } else if (s.endsWith('l')) {
    gen = datLoc = s + 'i'; // Izabela -> Izabeli
  } else if (/[kg]$/.test(s)) {
    gen = s + 'i';
    datLoc = hardDatLoc(s); // Agnieszce, Jadwidze
  } else {
    gen = s + 'y';
    datLoc = hardDatLoc(s);
  }
  const voc = diminutive && /[il]$/.test(s) ? s + 'u' : s + 'o';
  return { nom, gen, dat: datLoc, acc: s + 'ę', ins: s + 'ą', loc: datLoc, voc };
}

// Surname: adjectival -ski/-cki/-dzki (-ska/-cka/-dzka) or noun type.
// Feminine noun-type surnames ending in a consonant do not decline.
function declineSurname(nom, gender, obl) {
  if (/(sk|ck|dzk)i$/.test(nom)) {
    const s = nom.slice(0, -1);
    return { nom, gen: s + 'iego', dat: s + 'iemu', acc: s + 'iego', ins: s + 'im', loc: s + 'im', voc: nom };
  }
  if (/(sk|ck|dzk)a$/.test(nom)) {
    const s = nom.slice(0, -1);
    return { nom, gen: s + 'iej', dat: s + 'iej', acc: s + 'ą', ins: s + 'ą', loc: s + 'iej', voc: nom };
  }
  if (gender === 'm') return declineMasc(nom, obl);
  return Object.fromEntries(CASES.map((c) => [c, nom]));
}

// ─── First-name dictionary ───

// "Marek:Mark" gives the oblique stem of a mobile-e name.
const MASC = `Adam Adrian Albert Aleksander:Aleksandr Andrzej Antoni Arkadiusz Artur Bartłomiej
Bartosz Bogdan Bogusław Borys Bronisław Czesław Damian Daniel Dariusz Dawid Dominik Edward Emil
Ernest Eryk Eugeniusz Feliks Filip Franciszek:Franciszk Gabriel Grzegorz Henryk Hubert Igor Ignacy
Jacek:Jack Jakub Jan Janusz Jarosław Jerzy Józef Julian Kacper:Kacpr Kamil Karol Kazimierz Konrad
Krystian Krzysztof Kuba Leon Leszek:Leszk Lucjan Łukasz Maciej Marcin Marek:Mark Marian Mariusz
Mateusz Michał Mieczysław Mikołaj Miłosz Mirosław Norbert Oliwer Oskar Patryk Paweł:Pawł Piotr
Przemysław Radosław Rafał Robert Roman Ryszard Sebastian Stanisław Szymon Sławomir Tadeusz Tomasz
Tymon Waldemar Wiesław Wiktor Witold Wojciech Zbigniew Zdzisław Zenon`;

const FEM = `Agata Agnieszka Aleksandra Alicja Amelia Aneta Angelika Anita Anna Antonina Barbara Beata
Bogumiła Bożena Bronisława Celina Danuta Daria Daniela Dominika Dorota Edyta Elżbieta Emilia Ewa
Ewelina Franciszka Gabriela Grażyna Halina Hanna Helena Ilona Irena Iwona Izabela Jadwiga Jagoda
Janina Joanna Jolanta Julia Justyna Kamila Karolina Katarzyna Kinga Klara Klaudia Kornelia Krystyna
Laura Lena Lidia Lucyna Magdalena Maja Małgorzata Maria Marianna Mariola Marta Martyna Marzena
Milena Mirosława Monika Natalia Nikola Olga Oliwia Patrycja Paulina Renata Roksana Sandra
Stanisława Sylwia Teresa Urszula Wanda Weronika Wiesława Wiktoria Wioletta Zofia Zuzanna`;

// Common diminutives (kept as their own lemmas: Kasia does not share a key with Katarzyna).
const DIM_M = `Tomek:Tomk Bartek:Bartk Wojtek:Wojtk Krzysiek:Krzyśk Staszek:Staszk Janek:Jank
Piotrek:Piotrk Maciek:Maćk Zbyszek:Zbyszk Józek:Józk Franek:Frank Antek:Antk Jurek:Jurk Romek:Romk
Darek:Dark Mirek:Mirk Rysiek:Ryśk Wiesiek:Wieśk`;
const DIM_F = `Ania Kasia Ola Basia Gosia Asia Zosia Magda Ela Jola Ula Iza Marysia Jadzia Hania Tosia
Gabrysia`;

const DECLENSIONS = new Map(); // lemma -> {gender, forms}
for (const entry of MASC.split(/\s+/)) {
  const [lemma, obl] = entry.split(':');
  let forms;
  if (lemma.endsWith('a')) forms = declineA(lemma);
  else if (/[iy]$/.test(lemma)) forms = declineMascAdj(lemma);
  else forms = declineMasc(lemma, obl);
  DECLENSIONS.set(lemma, { gender: 'm', forms });
}
for (const lemma of FEM.split(/\s+/)) DECLENSIONS.set(lemma, { gender: 'f', forms: declineA(lemma) });
for (const entry of DIM_M.split(/\s+/)) {
  const [lemma, obl] = entry.split(':');
  DECLENSIONS.set(lemma, { gender: 'm', forms: declineMasc(lemma, obl) });
}
for (const lemma of DIM_F.split(/\s+/)) DECLENSIONS.set(lemma, { gender: 'f', forms: declineA(lemma, true) });

export const FIRST_NAMES = [...DECLENSIONS].map(([lemma, { gender }]) => ({ lemma, gender }));

// Lowercase form -> readings, feminine first (a feminine lemma in the dictionary
// beats a masculine oblique reading), then in CASES order.
const FORM_INDEX = new Map();
for (const [lemma, { gender, forms }] of DECLENSIONS) {
  for (const c of CASES) {
    const key = forms[c].toLowerCase();
    if (!FORM_INDEX.has(key)) FORM_INDEX.set(key, []);
    const list = FORM_INDEX.get(key);
    if (!list.some((r) => r.lemma === lemma && r.case === c)) list.push({ lemma, gender, case: c });
  }
}
for (const list of FORM_INDEX.values()) {
  list.sort((a, b) => (a.gender === b.gender ? CASES.indexOf(a.case) - CASES.indexOf(b.case) : a.gender === 'f' ? -1 : 1));
}

// Lemmas sharing any form (Daniel/Daniela, Franciszek/Franciszka) get one stem key,
// so every form of either maps to the same key.
const groupOf = new Map([...DECLENSIONS.keys()].map((l) => [l, l]));
const root = (l) => (groupOf.get(l) === l ? l : root(groupOf.get(l)));
for (const list of FORM_INDEX.values()) {
  for (const r of list.slice(1)) groupOf.set(root(r.lemma), root(list[0].lemma));
}
const NAME_KEY = new Map();
for (const [form, list] of FORM_INDEX) NAME_KEY.set(form, root(list[0].lemma).toLowerCase());

function firstNameReadings(word) {
  const w = (word || '').trim();
  if (!w || w[0] === w[0].toLowerCase()) return [];
  return FORM_INDEX.get(w.toLowerCase()) || [];
}

// Requires an initial capital: lowercase "marka" is a common noun, not Marek.
export function analyzeFirstName(word) {
  const r = firstNameReadings(word)[0];
  return r ? { ...r } : null;
}

// ─── Stemming ───

const ADJ = /^(.*(?:sk|ck|dzk))(iego|iemu|imi|iej|ich|im|ie|i|a|ą)$/;
const ADJ_PLURAL = /^(.*)(s|c|dz)cy$/;
// [ending, replacement], longest first; replacements undo consonant alternations.
const ENDINGS = [
  ['ście', 'st'], ['dzie', 'd'], ['cie', 't'], ['dze', 'g'], ['rze', 'r'], ['ce', 'k'], ['le', 'ł'],
  ['owi', ''], ['ami', ''], ['ach', ''], ['iem', ''], ['ego', ''], ['emu', ''], ['ymi', ''],
  ['ym', ''], ['ej', ''], ['em', ''], ['om', ''],
  ['ie', ''], ['ia', ''], ['ii', ''], ['ię', ''], ['ią', ''], ['io', ''], ['iu', ''],
  ['a', ''], ['ą', ''], ['ę', ''], ['y', ''], ['i', ''], ['o', ''], ['u', ''],
].sort((a, b) => b[0].length - a[0].length);

function stemPart(w) {
  if (NAME_KEY.has(w)) return NAME_KEY.get(w);
  let m = w.match(ADJ);
  if (m && m[1].length >= 4) return m[1];
  m = w.match(ADJ_PLURAL);
  if (m && m[1].length >= 2) return m[1] + m[2] + 'k';
  let s = w;
  for (const [end, rep] of ENDINGS) {
    if (w.endsWith(end) && w.length - end.length >= 2) {
      s = w.slice(0, -end.length) + rep;
      break;
    }
  }
  // Mobile e: Kaczmarek / Kaczmarka, Wróbel / Wróbla.
  return s.replace(/([^aeiouyąęó])i?e([kłlc])$/, '$1$2');
}

// Lowercase key shared by all case forms of a name (gender is not kept apart:
// Kowalski and Kowalska share a key).
export function stem(word) {
  return (word || '').trim().toLowerCase().split('-').map(stemPart).join('-');
}

// ─── Titles ───

export const TITLES = `pan pana panu panem panie pani panią państwo państwa państwu państwem panowie panów
panom panami dr doktor doktora doktorowi doktorem doktorze hab prof profesor profesora profesorowi
profesorem profesorze profesorka profesorki profesorce profesorkę profesorką mgr magister magistra
magistrowi magistrem magistrze inż inżynier inżyniera inżynierowi inżynierem inżynierze mec mecenas
mecenasa mecenasowi mecenasem mecenasie adw adwokat adwokata adwokatowi adwokatem adwokacie sędzia
sędziego sędziemu sędzię sędzią sędzi sędzio ks ksiądz księdza księdzu księdzem księże lek med
lekarz lekarza lekarzowi lekarzem lekarzu n`.split(/\s+/);

// Job titles: often followed by an institution ("Prezes Zarządu") rather than a name.
const JOB_TITLES = `prezes prezesa prezesowi prezesem prezesie prezeska prezeski prezesce prezeskę prezeską prezesko
dyrektor dyrektora dyrektorowi dyrektorem dyrektorze dyrektorka dyrektorki dyrektorce dyrektorkę
dyrektorką dyrektorko kierownik kierownika kierownikowi kierownikiem kierowniku kierowniczka
kierowniczki kierowniczce kierowniczkę kierowniczką kierowniczko minister ministra ministrowi
ministrem ministrze rektor rektora rektorowi rektorem rektorze dziekan dziekana dziekanowi dziekanem
dziekanie prezydent prezydenta prezydentowi prezydentem prezydencie burmistrz burmistrza
burmistrzowi burmistrzem burmistrzu wójt wójta wójtowi wójtem wójcie redaktor redaktora redaktorowi
redaktorem redaktorze komendant komendanta komendantowi komendantem komendancie przewodniczący
przewodniczącego przewodniczącemu przewodniczącym przewodnicząca przewodniczącej przewodniczącą
naczelnik naczelnika naczelnikowi naczelnikiem naczelniku ordynator ordynatora ordynatorowi
ordynatorem ordynatorze`.split(/\s+/);
TITLES.push(...JOB_TITLES);
const TITLE_SET = new Set(TITLES);
const JOB_TITLE_SET = new Set(JOB_TITLES);
// Abbreviated titles, the only ones a dot may follow without ending the sentence ("dr. Nowak").
const ABBREVIATION_TITLES = new Set(['dr', 'prof', 'hab', 'mgr', 'inż', 'mec', 'adw', 'ks', 'lek', 'med', 'n']);
const bareTitle = (word) => (word || '').toLowerCase().replace(/\.$/, '');

// Any letter case, optional trailing dot.
export const isTitle = (word) => TITLE_SET.has(bareTitle(word));
export const isAbbreviationTitle = (word) => ABBREVIATION_TITLES.has(bareTitle(word));
export const isJobTitle = (word) => JOB_TITLE_SET.has(bareTitle(word));

// Case readings implied by a form of pan/pani placed before a name.
const TITLE_HINTS = {
  pan: [{ gender: 'm', case: 'nom' }],
  pana: [{ gender: 'm', case: 'gen' }, { gender: 'm', case: 'acc' }],
  panu: [{ gender: 'm', case: 'dat' }, { gender: 'm', case: 'loc' }],
  panem: [{ gender: 'm', case: 'ins' }],
  panie: [{ gender: 'm', case: 'voc' }, { gender: 'm', case: 'loc' }],
  panią: [{ gender: 'f', case: 'acc' }, { gender: 'f', case: 'ins' }],
  pani: ['nom', 'gen', 'dat', 'loc', 'voc'].map((c) => ({ gender: 'f', case: c })),
};

// Words of a name with leading titles removed ("prof. dr hab. Jan Kowalski" -> Jan Kowalski),
// as long as a word remains; `hint` comes from the last removed pan/pani form.
function nameWords(str) {
  const words = (str || '').trim().split(/\s+/).filter(Boolean);
  let hint = null;
  while (words.length > 1 && isTitle(words[0])) hint = TITLE_HINTS[bareTitle(words.shift())] || hint;
  return { words, hint };
}

export function personKey(str) {
  return nameWords(str).words.map(stem).join(' ');
}

// ─── Case and gender guessing ───

const ALL_F = CASES.map((c) => ({ gender: 'f', case: c }));
const readingsOf = (gender, ...cases) => cases.map((c) => ({ gender, case: c }));

// Readings of a surname from its ending; `primary` is the guess when no first name helps.
function surnameReadings(word) {
  const w = word.toLowerCase();
  const adj = (end) => new RegExp(`(sk|ck|dzk)${end}$`).test(w);
  if (adj('iego')) return { readings: readingsOf('m', 'gen', 'acc'), primary: { gender: 'm', case: 'gen' } };
  if (adj('iemu')) return { readings: readingsOf('m', 'dat'), primary: { gender: 'm', case: 'dat' } };
  if (adj('im')) return { readings: readingsOf('m', 'ins', 'loc'), primary: { gender: 'm', case: 'ins' } };
  if (adj('iej')) return { readings: readingsOf('f', 'gen', 'dat', 'loc'), primary: { gender: 'f', case: 'gen' } };
  if (adj('ą')) return { readings: readingsOf('f', 'acc', 'ins'), primary: { gender: 'f', case: 'acc' } };
  if (adj('i')) return { readings: readingsOf('m', 'nom', 'voc'), primary: { gender: 'm', case: 'nom' } };
  if (adj('a')) return { readings: readingsOf('f', 'nom', 'voc'), primary: { gender: 'f', case: 'nom' } };
  if (/owi$/.test(w)) return { readings: readingsOf('m', 'dat'), primary: { gender: 'm', case: 'dat' } };
  if (/[^aeiouyąęó]i?em$/.test(w)) return { readings: readingsOf('m', 'ins'), primary: { gender: 'm', case: 'ins' } };
  if (/[^aeiouyąęó]u$/.test(w)) return { readings: readingsOf('m', 'loc', 'voc'), primary: { gender: 'm', case: 'loc' } };
  if (/[^aeiouyąęó]ę$/.test(w)) return { readings: readingsOf('f', 'acc'), primary: { gender: 'f', case: 'acc' } };
  if (/[^aeiouyąęó]ą$/.test(w)) return { readings: readingsOf('f', 'ins'), primary: { gender: 'f', case: 'ins' } };
  // Lisie, Mazurze, Kmicie: masculine locative/vocative or feminine dative/locative.
  if (/([^aeiouyąęó]ie|rze)$/.test(w)) {
    return { readings: [...readingsOf('m', 'loc', 'voc'), ...readingsOf('f', 'dat', 'loc')], primary: { gender: null, case: 'loc' } };
  }
  // Nowaka: masculine genitive, or a feminine/masculine -a surname in the nominative (Sikora).
  // A stem with a typical consonant-surname ending (-ak, -ek, -ik, -yk, -uk, -cz, -sz, -rz, -ż, -ł,
  // -l, -ur: Nowaka, Wróbla, Kozła, Kowala, Mazura) ranks the masculine genitive first.
  if (/[^aeiouyąęó]a$/.test(w)) {
    const gen = readingsOf('m', 'gen', 'acc');
    const nom = [...readingsOf('f', 'nom'), ...readingsOf('m', 'nom')];
    const typical = /([aeiyu]k|cz|sz|rz|ż|ł|[^aeiouyąęó]l|[aeo]l|ur)$/.test(w.slice(0, -1));
    return { readings: typical ? [...gen, ...nom] : [...nom, ...gen], primary: null };
  }
  // Nowak: masculine nominative, or an undeclined feminine surname in any case.
  if (!VOWEL_END.test(w)) return { readings: [...readingsOf('m', 'nom'), ...ALL_F], primary: null };
  return { readings: [], primary: null };
}

export function guessPerson(str) {
  const { words, hint } = nameWords(str);
  const first = words.length ? firstNameReadings(words[0]) : [];
  const hasFirst = words.length >= 2 || first.length > 0;
  const hasLast = words.length >= 2 || (words.length === 1 && first.length === 0);
  const last = hasLast ? surnameReadings(words[words.length - 1]) : { readings: [], primary: null };

  const same = (a) => (b) => a.gender === b.gender && a.case === b.case;
  const fitsHint = (r) => !hint || hint.some(same(r));
  let pick = null;
  if (first.length) {
    const surnameRank = (f) => last.readings.findIndex(same(f));
    const agreeing = first.filter((f) => surnameRank(f) >= 0);
    // A first-name form shared by a male and a female name (Kamila) is settled by the surname's ranking.
    if (new Set(first.map((f) => f.gender)).size > 1) agreeing.sort((a, b) => surnameRank(a) - surnameRank(b));
    pick = agreeing.find(fitsHint) || agreeing[0] || last.primary || first.find(fitsHint) || first[0];
  } else {
    pick = (hint && last.readings.find(fitsHint)) || last.primary || (hint && hint[0]);
  }
  return { gender: pick ? pick.gender : null, case: pick ? pick.case : 'nom', hasFirst, hasLast };
}

// ─── Fake people ───

// Surnames and first names that are not ordinary Polish words, so restoring never
// matches a bare form like "Lisa" or "Marka" in normal text.
const FAKE_SPEC = [
  ['m', 'Tomasz', 'Walczak'], ['m', 'Marcin', 'Urbaniak'], ['m', 'Paweł', 'Michalski'],
  ['m', 'Krzysztof', 'Stachowicz'], ['m', 'Grzegorz', 'Wójcicki'], ['m', 'Michał', 'Kaczmarek', 'Kaczmark'],
  ['m', 'Andrzej', 'Jankowiak'], ['m', 'Rafał', 'Jabłoński'], ['m', 'Hubert', 'Pawlak'],
  ['m', 'Łukasz', 'Kozłowski'], ['m', 'Jakub', 'Marciniak'], ['m', 'Adam', 'Wawrzyniak'],
  ['m', 'Robert', 'Zawadzki'], ['m', 'Dawid', 'Górecki'], ['m', 'Bartosz', 'Grzelak'], ['m', 'Szymon', 'Kubiak'],
  ['f', 'Ewa', 'Ratajczak'], ['f', 'Agnieszka', 'Wójtowicz'], ['f', 'Katarzyna', 'Sadowska'],
  ['f', 'Magdalena', 'Kaczmarczyk'], ['f', 'Joanna', 'Ostrowska'], ['f', 'Monika', 'Wysocka'],
  ['f', 'Barbara', 'Kwiatkowska'], ['f', 'Małgorzata', 'Malinowska'], ['f', 'Beata', 'Sobczak'],
  ['f', 'Iwona', 'Kalinowska'], ['f', 'Dorota', 'Jasińska'], ['f', 'Marta', 'Czarnecka'],
  ['f', 'Natalia', 'Adamczyk'], ['f', 'Paulina', 'Głowacka'], ['f', 'Justyna', 'Grabowska'],
  ['f', 'Karolina', 'Pietrzak'],
];

export const FAKE_PEOPLE = FAKE_SPEC.map(([gender, first, last, obl]) => ({
  gender,
  first: { ...DECLENSIONS.get(first).forms },
  last: declineSurname(last, gender, obl),
}));

export function renderFake(person, { case: c = 'nom', hasFirst = true, hasLast = true } = {}) {
  const both = !hasFirst && !hasLast;
  const parts = [];
  if (hasFirst || both) parts.push(person.first[c]);
  if (hasLast || both) parts.push(person.last[c]);
  return parts.join(' ');
}

export function fakeForms(person) {
  const seen = new Set();
  const out = [];
  const add = (text, part) => {
    if (!seen.has(text)) {
      seen.add(text);
      out.push({ text, part });
    }
  };
  for (const c of CASES) add(`${person.first[c]} ${person.last[c]}`, 'full');
  for (const c of CASES) add(person.first[c], 'first');
  for (const c of CASES) add(person.last[c], 'last');
  return out;
}
