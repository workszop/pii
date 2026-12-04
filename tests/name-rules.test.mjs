import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectNames, detectOrgs } from '../js/name-rules.js';

const texts = (text) => detectNames(text).map((s) => text.slice(s.start, s.end));

test('span shape', () => {
  const text = 'Rozmawiałem z Anną Nowak po zdarzeniu.';
  assert.deepEqual(detectNames(text), [
    { start: 14, end: 24, label: 'OSOBA', source: 'rule', score: 0.6 },
  ]);
  assert.deepEqual(detectNames(''), []);
});

test('brief examples', () => {
  assert.deepEqual(
    texts('W razie pytań proszę o kontakt z moim pełnomocnikiem, mecenas Katarzyną Lewandowską z kancelarii.'),
    ['Katarzyną Lewandowską'],
  );
  assert.deepEqual(texts('Rozmawiałem z Anną Nowak po zdarzeniu.'), ['Anną Nowak']);
  assert.deepEqual(texts('pan Kowalski zadzwonił'), ['Kowalski']);
  assert.deepEqual(texts('dr. Marek Zieliński stwierdził'), ['Marek Zieliński']);
  assert.deepEqual(texts('Spotkanie z Piotrem. Jutro wyjeżdżam.'), ['Piotrem']);
  assert.deepEqual(texts('Marka Skoda jest popularna.'), []);
  assert.deepEqual(texts('Szanowni Państwo, w nawiązaniu do rozmowy'), []);
  assert.deepEqual(texts('Anna Maria Nowak-Kowalska'), ['Anna Maria Nowak-Kowalska']);
});

test('titles: chains, capitalised titles, second word', () => {
  assert.deepEqual(texts('Opinię wydał prof. dr hab. Jan Kowalski wczoraj.'), ['Jan Kowalski']);
  assert.deepEqual(texts('Szanowna Pani Anno, dziękuję.'), ['Anno']);
  assert.deepEqual(texts('Wezwano PANA Nowaka na rozprawę.'), ['Nowaka']);
  assert.deepEqual(texts('Pan Doktor Wiśniewski przyjmuje.'), ['Wiśniewski']);
});

test('different people are not joined', () => {
  assert.deepEqual(texts('Przyszli Anna, Piotr i Marek.'), ['Anna', 'Piotr', 'Marek']);
  assert.deepEqual(texts('Anna Nowak oraz Piotr Zieliński podpisali umowę.'), ['Anna Nowak', 'Piotr Zieliński']);
  assert.deepEqual(texts('Jan Kowalski\nAnna Nowak'), ['Jan Kowalski', 'Anna Nowak']);
});

test('a following city or common capitalised word is not swallowed', () => {
  assert.deepEqual(texts('Anna Nowak Poznań, ul. Długa 5'), ['Anna Nowak']);
  assert.deepEqual(texts('Umowa z dnia 5 maja. Jan Kowalski Warszawa'), ['Jan Kowalski']);
  assert.deepEqual(texts('Podpisali: Jan Nowak Kowalski i inni.'), ['Jan Nowak Kowalski']);
  assert.deepEqual(texts('pan Piotr Mazur dzwonił'), ['Piotr Mazur']);
  assert.deepEqual(texts('pan Mazur Warszawa'), ['Mazur']);
});

test('sentence starts', () => {
  assert.deepEqual(texts('Maja przyszła wczoraj.'), []);
  assert.deepEqual(texts('Wczoraj przyszła Maja.'), ['Maja']);
  assert.deepEqual(texts('Ani jednego słowa.'), []);
  assert.deepEqual(texts('Maja Nowak przyszła.'), ['Maja Nowak']);
  assert.deepEqual(texts('Piotr przyszedł.'), ['Piotr']);
  assert.deepEqual(texts('To był Jan. Kowalski przyszedł później.'), ['Jan']);
  assert.deepEqual(texts('Maja Kowalska przyszła.'), ['Maja Kowalska']);
});

test('a dot after a full-word title ends the sentence', () => {
  assert.deepEqual(texts('Przekażę to pani. Jutro zadzwonię.'), []);
  assert.deepEqual(texts('Byłem wczoraj u lekarza. Proszę o zwolnienie.'), []);
  assert.deepEqual(texts('Rozmawiałem z panem. Kowalski nic nie wiedział.'), []);
  assert.deepEqual(texts('Rozmawiałem z panem. Piotr nic nie wiedział.'), ['Piotr']);
  assert.deepEqual(texts('Wynik ocenił dr n. med. Adam Nowak.'), ['Adam Nowak']);
});

test('title followed by first names leaves the name to rule 1', () => {
  assert.deepEqual(texts('Pan Jan Maria Rokita złożył wniosek.'), ['Jan Maria Rokita']);
  assert.deepEqual(texts('pani Anna Maria Nowak'), ['Anna Maria Nowak']);
});

test('job titles, all-caps words and institutions after a title', () => {
  assert.deepEqual(texts('Szanowny Panie Prezesie'), []);
  assert.deepEqual(texts('Pani Dyrektor Anna Nowak'), ['Anna Nowak']);
  assert.deepEqual(texts('Sędzia Sądu Rejonowego'), []);
  assert.deepEqual(texts('Skierowanie od lekarza POZ w przychodni.'), []);
  assert.deepEqual(texts('Wyrok wydał sędzia Wydziału Cywilnego.'), []);
  assert.deepEqual(texts('Pismo do kierownika Zakładu Ubezpieczeń.'), []);
  assert.deepEqual(texts('Spotkałem ministra Zawadzkiego.'), ['Zawadzkiego']);
});

test('numbers and Roman numerals', () => {
  assert.deepEqual(texts('Mieszkam przy ul. 3 Maja 5.'), []);
  assert.deepEqual(texts('3 Maja'), []);
  assert.deepEqual(texts('ul. Jana Pawła II 12'), ['Jana Pawła']);
  assert.deepEqual(texts('Spotkanie z Henrykiem VIII nie doszło do skutku.'), ['Henrykiem']);
});

test('spans are sorted and non-overlapping', () => {
  const text = 'Dzwonił pan Jan Kowalski, potem dr Anna Nowak, a na końcu Kasia.';
  const spans = detectNames(text);
  assert.deepEqual(spans.map((s) => text.slice(s.start, s.end)), ['Jan Kowalski', 'Anna Nowak', 'Kasia']);
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i].start >= spans[i - 1].end);
});

test('numbered lists and numbers before a full name', () => {
  assert.deepEqual(texts('Lista obecności:\n1. Jan Kowalski\n2. Anna Nowak\n3. Piotr Wiśniewski'),
    ['Jan Kowalski', 'Anna Nowak', 'Piotr Wiśniewski']);
  assert.deepEqual(texts('Obecni: 1. Jan Kowalski, 2. Anna Nowak.'), ['Jan Kowalski', 'Anna Nowak']);
  assert.deepEqual(texts('Pokój 12 Anna Nowak, pokój 14 Piotr Lis.'), ['Anna Nowak', 'Piotr Lis']);
  assert.deepEqual(texts('Obecni:\n1) Piotrek\n2) Kasia'), ['Piotrek', 'Kasia']);
  assert.deepEqual(texts('3 Maja'), []);
  assert.deepEqual(texts('ul. 3 Maja 5'), []);
});

test('job title followed by an institution is not a name', () => {
  for (const t of ['Prezes Zarządu', 'Ministra Zdrowia', 'Kierownik Działu Kadr', 'Przewodniczący Rady',
    'Prezydent Miasta', 'Komendant Policji', 'Rektor Uniwersytetu Warszawskiego']) {
    assert.deepEqual(texts(t), [], t);
  }
  assert.deepEqual(texts('Dyrektor Anna Nowak'), ['Anna Nowak']);
  assert.deepEqual(texts('Pan Minister Jan Kowalski'), ['Jan Kowalski']);
  assert.deepEqual(texts('pan Kowalski zadzwonił'), ['Kowalski']);
  assert.deepEqual(texts('Prezes Nowak zwołał zebranie.'), ['Nowak']);
});

// ─── Final fix wave: organisations, partnership words ───
const orgs = (text) => detectOrgs(text).map((s) => text.slice(s.start, s.end));

test('detectOrgs: name + legal form, then bare repeats of the name', () => {
  const t = 'Specjalista ds. kadr, Logitrans Sp. z o.o.\nNapisz do Logitrans jutro.';
  assert.deepEqual(orgs(t), ['Logitrans Sp. z o.o.', 'Logitrans']);
  const s = detectOrgs(t)[0];
  assert.deepEqual({ label: s.label, source: s.source, score: s.score }, { label: 'PLACOWKA', source: 'rule', score: 0.8 });
  assert.deepEqual(orgs('Notatka zarządu Budimex-Serwis Sp. z o.o., 2 grudnia'), ['Budimex-Serwis Sp. z o.o.']);
  assert.deepEqual(orgs('Do: mBank S.A., Biuro Reklamacji'), ['mBank S.A.']);
  assert.deepEqual(orgs('umowa z Kowalski i Syn sp.j. oraz Nowak & Partnerzy sp.k.'), ['Kowalski i Syn sp.j.', 'Nowak & Partnerzy sp.k.']);
  assert.deepEqual(orgs('firma Bud-Mar s.c. i Alfa Beta Gamma P.S.A.'), ['Bud-Mar s.c.', 'Alfa Beta Gamma P.S.A.']);
  assert.deepEqual(orgs('spółka Omega sp. z o. o. oraz Delta Sp. k.'), ['Omega sp. z o. o.', 'Delta Sp. k.']);
  assert.deepEqual(orgs('Brak spółek w tym zdaniu.'), []);
  assert.deepEqual(orgs(''), []);
});

test('"i Wspólnicy", "i Synowie", "Spółka" are not people', () => {
  assert.deepEqual(texts('kancelaria Kubiak i Wspólnicy, mec. Radosław Kubiak'), ['Radosław Kubiak']);
  assert.deepEqual(texts('Pan Wspólnicy i Pan Synowie oraz Pani Spółka'), []);
});

test('N3 detectOrgs leaves out sentence-start words, prepositions and a preceding person', () => {
  assert.deepEqual(orgs('Wczoraj Logitrans Sp. z o.o. zapłacił, a Logitrans potwierdził.'), ['Logitrans Sp. z o.o.', 'Logitrans']);
  assert.deepEqual(orgs('W Santander Bank Polska S.A. założyłem konto.'), ['Santander Bank Polska S.A.']);
  assert.deepEqual(orgs('Pan Jan Kowalski Auto-Serwis s.c. naprawił auto.'), ['Auto-Serwis s.c.']);
  assert.deepEqual(texts('Pan Jan Kowalski Auto-Serwis s.c. naprawił auto.').includes('Jan Kowalski'), true);
  assert.deepEqual(orgs('Firma Jan Kowalski s.c. działa.'), ['Jan Kowalski s.c.']);
});
