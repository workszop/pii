import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASES, FIRST_NAMES, TITLES, isTitle, isAbbreviationTitle, isJobTitle, analyzeFirstName, stem, personKey, guessPerson,
  FAKE_PEOPLE, renderFake, fakeForms,
} from '../js/pl-names.js';

const EM_DASH = String.fromCharCode(0x2014);

test('CASES lists the seven Polish cases in order', () => {
  assert.deepEqual(CASES, ['nom', 'gen', 'dat', 'acc', 'ins', 'loc', 'voc']);
});

test('dictionary has at least 120 first names of both genders', () => {
  assert.ok(FIRST_NAMES.length >= 120, `only ${FIRST_NAMES.length}`);
  assert.ok(FIRST_NAMES.filter((n) => n.gender === 'm').length >= 50);
  assert.ok(FIRST_NAMES.filter((n) => n.gender === 'f').length >= 50);
  assert.ok(!FIRST_NAMES.some((n) => n.lemma === 'Jana'), 'Jana must stay out so Jana -> Jan');
});

test('analyzeFirstName recognises case forms', () => {
  assert.deepEqual(analyzeFirstName('Jana'), { lemma: 'Jan', gender: 'm', case: 'gen' });
  assert.deepEqual(analyzeFirstName('Jan'), { lemma: 'Jan', gender: 'm', case: 'nom' });
  assert.deepEqual(analyzeFirstName('Annę'), { lemma: 'Anna', gender: 'f', case: 'acc' });
  assert.deepEqual(analyzeFirstName('Anny'), { lemma: 'Anna', gender: 'f', case: 'gen' });
  assert.deepEqual(analyzeFirstName('Pawła'), { lemma: 'Paweł', gender: 'm', case: 'gen' });
  assert.deepEqual(analyzeFirstName('Marku'), { lemma: 'Marek', gender: 'm', case: 'loc' });
  assert.deepEqual(analyzeFirstName('Agnieszce'), { lemma: 'Agnieszka', gender: 'f', case: 'dat' });
  assert.deepEqual(analyzeFirstName('Katarzyną'), { lemma: 'Katarzyna', gender: 'f', case: 'ins' });
  assert.deepEqual(analyzeFirstName('Antoniego'), { lemma: 'Antoni', gender: 'm', case: 'gen' });
  assert.deepEqual(analyzeFirstName('JANA'), { lemma: 'Jan', gender: 'm', case: 'gen' });
});

test('analyzeFirstName prefers the feminine lemma when it is in the dictionary', () => {
  assert.deepEqual(analyzeFirstName('Daniela'), { lemma: 'Daniela', gender: 'f', case: 'nom' });
  assert.deepEqual(analyzeFirstName('Kamila'), { lemma: 'Kamila', gender: 'f', case: 'nom' });
});

test('analyzeFirstName rejects non-names and lowercase words', () => {
  assert.equal(analyzeFirstName('Kowalski'), null);
  assert.equal(analyzeFirstName('John'), null);
  assert.equal(analyzeFirstName('marka'), null);
  assert.equal(analyzeFirstName(''), null);
});

test('first-name declension tables are correct Polish', () => {
  // Each expected form must map back to its lemma, and to the first case in CASES that has it.
  const table = {
    'Paweł/m': ['Paweł', 'Pawła', 'Pawłowi', 'Pawła', 'Pawłem', 'Pawle', 'Pawle'],
    'Marek/m': ['Marek', 'Marka', 'Markowi', 'Marka', 'Markiem', 'Marku', 'Marku'],
    'Piotr/m': ['Piotr', 'Piotra', 'Piotrowi', 'Piotra', 'Piotrem', 'Piotrze', 'Piotrze'],
    'Kacper/m': ['Kacper', 'Kacpra', 'Kacprowi', 'Kacpra', 'Kacprem', 'Kacprze', 'Kacprze'],
    'Robert/m': ['Robert', 'Roberta', 'Robertowi', 'Roberta', 'Robertem', 'Robercie', 'Robercie'],
    'Dawid/m': ['Dawid', 'Dawida', 'Dawidowi', 'Dawida', 'Dawidem', 'Dawidzie', 'Dawidzie'],
    'Tomasz/m': ['Tomasz', 'Tomasza', 'Tomaszowi', 'Tomasza', 'Tomaszem', 'Tomaszu', 'Tomaszu'],
    'Jerzy/m': ['Jerzy', 'Jerzego', 'Jerzemu', 'Jerzego', 'Jerzym', 'Jerzym', 'Jerzy'],
    'Agnieszka/f': ['Agnieszka', 'Agnieszki', 'Agnieszce', 'Agnieszkę', 'Agnieszką', 'Agnieszce', 'Agnieszko'],
    'Jadwiga/f': ['Jadwiga', 'Jadwigi', 'Jadwidze', 'Jadwigę', 'Jadwigą', 'Jadwidze', 'Jadwigo'],
    'Maria/f': ['Maria', 'Marii', 'Marii', 'Marię', 'Marią', 'Marii', 'Mario'],
    'Patrycja/f': ['Patrycja', 'Patrycji', 'Patrycji', 'Patrycję', 'Patrycją', 'Patrycji', 'Patrycjo'],
    'Maja/f': ['Maja', 'Mai', 'Mai', 'Maję', 'Mają', 'Mai', 'Majo'],
    'Izabela/f': ['Izabela', 'Izabeli', 'Izabeli', 'Izabelę', 'Izabelą', 'Izabeli', 'Izabelo'],
    'Marta/f': ['Marta', 'Marty', 'Marcie', 'Martę', 'Martą', 'Marcie', 'Marto'],
    'Barbara/f': ['Barbara', 'Barbary', 'Barbarze', 'Barbarę', 'Barbarą', 'Barbarze', 'Barbaro'],
  };
  for (const [key, expected] of Object.entries(table)) {
    const [lemma, gender] = key.split('/');
    for (const form of expected) {
      const r = analyzeFirstName(form);
      assert.ok(r, `${form} not recognised`);
      assert.deepEqual(r, { lemma, gender, case: CASES[expected.indexOf(form)] }, form);
    }
  }
});

test('stem groups case forms of one name', () => {
  const same = (words) => {
    const k = stem(words[0]);
    for (const w of words) assert.equal(stem(w), k, `${w} vs ${words[0]}`);
  };
  same(['Kowalski', 'Kowalskiego', 'Kowalskiemu', 'Kowalskim', 'Kowalska', 'Kowalską', 'Kowalskiej', 'Kowalscy']);
  same(['Nowak', 'Nowaka', 'Nowakowi', 'Nowakiem', 'Nowaku']);
  same(['Anna', 'Annę', 'Anny', 'Annie', 'Anną', 'Anno']);
  same(['Mazur', 'Mazura', 'Mazurem', 'Mazurze']);
  same(['Kaczmarek', 'Kaczmarka', 'Kaczmarkiem', 'Kaczmarku']);
  same(['Wróbel', 'Wróbla', 'Wróblem', 'Wróblowi', 'Wróblu']);
  same(['Sikora', 'Sikory', 'Sikorze', 'Sikorę', 'Sikorą']);
  same(['Zawadzki', 'Zawadzkiego', 'Zawadzka', 'Zawadzkiej']);
  same(['Lis', 'Lisa', 'Lisem', 'Lisie']);
  same(['Franciszek', 'Franciszka', 'Franciszkiem', 'Franciszki']);
  same(['Nowak-Kowalska', 'Nowak-Kowalskiej']);
  assert.equal(stem('Kowalskim'), stem('Kowalski'));
});

test('stem keeps different surnames apart', () => {
  const pairs = [
    ['Kowalski', 'Kowalczyk'], ['Nowak', 'Nowacki'], ['Lis', 'Lisowski'],
    ['Anna', 'Anita'], ['Jan', 'Janina'], ['Marek', 'Marta'], ['Kowal', 'Kowalski'],
    ['Nowak', 'Nowakowski'], ['Adam', 'Adamczyk'],
  ];
  for (const [a, b] of pairs) assert.notEqual(stem(a), stem(b), `${a} vs ${b}`);
});

test('personKey matches inflected full names', () => {
  assert.equal(personKey('Jana Kowalskiego'), personKey('Jan Kowalski'));
  assert.equal(personKey('Annę Nowak'), personKey('Anna Nowak'));
  assert.equal(personKey('Katarzyną Lewandowską'), personKey('Katarzyna Lewandowska'));
  assert.equal(personKey('  Piotrowi   Nowakowi '), personKey('Piotr Nowak'));
  assert.notEqual(personKey('Jan Kowalski'), personKey('Jan Kowalczyk'));
});

test('guessPerson: brief examples', () => {
  assert.deepEqual(guessPerson('Jana Kowalskiego'), { gender: 'm', case: 'gen', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Annę Nowak'), { gender: 'f', case: 'acc', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Katarzyną Lewandowską'), { gender: 'f', case: 'ins', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Piotr Wiśniewski'), { gender: 'm', case: 'nom', hasFirst: true, hasLast: true });
  const k = guessPerson('Kowalskim');
  assert.equal(k.case, 'ins');
  assert.equal(k.hasFirst, false);
  assert.equal(k.hasLast, true);
});

test('guessPerson: more real-world inputs', () => {
  assert.deepEqual(guessPerson('Piotrowi Nowakowi'), { gender: 'm', case: 'dat', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Annie Kowalskiej'), { gender: 'f', case: 'dat', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Janie Kowalskim'), { gender: 'm', case: 'loc', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Jana Nowaka'), { gender: 'm', case: 'gen', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Anna'), { gender: 'f', case: 'nom', hasFirst: true, hasLast: false });
  assert.deepEqual(guessPerson('Pawłem'), { gender: 'm', case: 'ins', hasFirst: true, hasLast: false });
  assert.deepEqual(guessPerson('John Smith'), { gender: null, case: 'nom', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Nowak'), { gender: null, case: 'nom', hasFirst: false, hasLast: true });
  assert.deepEqual(guessPerson('Kowalskiej'), { gender: 'f', case: 'gen', hasFirst: false, hasLast: true });
  assert.deepEqual(guessPerson('Nowakiem'), { gender: 'm', case: 'ins', hasFirst: false, hasLast: true });
  // The surname disambiguates a form shared by a masculine and a feminine name.
  assert.deepEqual(guessPerson('Daniela Kowalskiego'), { gender: 'm', case: 'gen', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Daniela Kowalska'), { gender: 'f', case: 'nom', hasFirst: true, hasLast: true });
});

test('FAKE_PEOPLE: complete, clean tables', () => {
  for (const g of ['m', 'f']) {
    assert.ok(FAKE_PEOPLE.filter((p) => p.gender === g).length >= 16, g);
  }
  const banned = ['kowalski', 'nowak', 'wiśniewski', 'zieliński', 'lewandowska'].map(stem);
  for (const p of FAKE_PEOPLE) {
    for (const part of ['first', 'last']) {
      assert.deepEqual(Object.keys(p[part]).sort(), [...CASES].sort(), `${p.first.nom} ${part}`);
      for (const c of CASES) {
        const v = p[part][c];
        assert.equal(typeof v, 'string');
        assert.ok(v.trim().length > 0, `${p.first.nom} ${part}.${c}`);
        assert.ok(!v.includes(EM_DASH));
      }
    }
    assert.ok(!banned.includes(stem(p.last.nom)), p.last.nom);
    assert.deepEqual(analyzeFirstName(p.first.nom), { lemma: p.first.nom, gender: p.gender, case: 'nom' });
    assert.equal(renderFake(p, { case: 'gen', hasFirst: true, hasLast: true }), `${p.first.gen} ${p.last.gen}`);
    // Every form of the fake maps back to one person key.
    for (const c of CASES) assert.equal(personKey(`${p.first[c]} ${p.last[c]}`), personKey(`${p.first.nom} ${p.last.nom}`));
  }
});

test('FAKE_PEOPLE: no two fakes share a first name, surname stem or any form', () => {
  const firstKeys = FAKE_PEOPLE.map((p) => stem(p.first.nom));
  const lastKeys = FAKE_PEOPLE.map((p) => stem(p.last.nom));
  assert.equal(new Set(firstKeys).size, FAKE_PEOPLE.length);
  assert.equal(new Set(lastKeys).size, FAKE_PEOPLE.length);
  const owner = new Map();
  FAKE_PEOPLE.forEach((p, i) => {
    for (const { text } of fakeForms(p)) {
      if (owner.has(text)) assert.equal(owner.get(text), i, `${text} shared`);
      owner.set(text, i);
    }
  });
});

test('fake surname declension samples', () => {
  const byLast = (nom) => FAKE_PEOPLE.find((p) => p.last.nom === nom);
  const row = (nom) => CASES.map((c) => byLast(nom).last[c]);
  assert.deepEqual(row('Walczak'), ['Walczak', 'Walczaka', 'Walczakowi', 'Walczaka', 'Walczakiem', 'Walczaku', 'Walczaku']);
  assert.deepEqual(row('Stachowicz'), ['Stachowicz', 'Stachowicza', 'Stachowiczowi', 'Stachowicza', 'Stachowiczem', 'Stachowiczu', 'Stachowiczu']);
  assert.deepEqual(row('Marciniak'), ['Marciniak', 'Marciniaka', 'Marciniakowi', 'Marciniaka', 'Marciniakiem', 'Marciniaku', 'Marciniaku']);
  assert.deepEqual(row('Kaczmarek'), ['Kaczmarek', 'Kaczmarka', 'Kaczmarkowi', 'Kaczmarka', 'Kaczmarkiem', 'Kaczmarku', 'Kaczmarku']);
  assert.deepEqual(row('Zawadzki'), ['Zawadzki', 'Zawadzkiego', 'Zawadzkiemu', 'Zawadzkiego', 'Zawadzkim', 'Zawadzkim', 'Zawadzki']);
  assert.deepEqual(row('Sadowska'), ['Sadowska', 'Sadowskiej', 'Sadowskiej', 'Sadowską', 'Sadowską', 'Sadowskiej', 'Sadowska']);
  assert.deepEqual(row('Wysocka'), ['Wysocka', 'Wysockiej', 'Wysockiej', 'Wysocką', 'Wysocką', 'Wysockiej', 'Wysocka']);
  assert.deepEqual(row('Ratajczak'), Array(7).fill('Ratajczak'));
});

test('renderFake picks parts and case', () => {
  const p = FAKE_PEOPLE.find((x) => x.first.nom === 'Tomasz');
  assert.equal(renderFake(p, { case: 'ins', hasFirst: true, hasLast: true }), 'Tomaszem Walczakiem');
  assert.equal(renderFake(p, { case: 'loc', hasFirst: false, hasLast: true }), 'Walczaku');
  assert.equal(renderFake(p, { case: 'dat', hasFirst: true, hasLast: false }), 'Tomaszowi');
  const e = FAKE_PEOPLE.find((x) => x.first.nom === 'Ewa');
  assert.equal(renderFake(e, { case: 'dat', hasFirst: true, hasLast: true }), 'Ewie Ratajczak');
  assert.equal(renderFake(e, { case: 'voc', hasFirst: true, hasLast: true }), 'Ewo Ratajczak');
});

test('fakeForms lists every deduplicated form with its part', () => {
  const e = FAKE_PEOPLE.find((x) => x.first.nom === 'Ewa');
  const forms = fakeForms(e);
  const texts = forms.map((f) => f.text);
  assert.equal(new Set(texts).size, texts.length);
  assert.ok(forms.some((f) => f.text === 'Ewę Ratajczak' && f.part === 'full'));
  assert.ok(forms.some((f) => f.text === 'Ewie' && f.part === 'first'));
  assert.deepEqual(forms.filter((f) => f.part === 'last'), [{ text: 'Ratajczak', part: 'last' }]);
  const t = fakeForms(FAKE_PEOPLE.find((x) => x.first.nom === 'Tomasz'));
  // gen=acc and loc=voc for both parts, so 5 distinct forms each.
  assert.equal(t.filter((f) => f.part === 'full').length, 5);
  assert.equal(t.filter((f) => f.part === 'first').length, 5);
  assert.equal(t.filter((f) => f.part === 'last').length, 5);
  for (const f of t) assert.ok(['full', 'first', 'last'].includes(f.part));
});

test('fakes avoid surnames and first names that are common Polish words', () => {
  const commonNouns = ['Lis', 'Wilk', 'Król', 'Baran', 'Wróbel', 'Zając', 'Mazur', 'Wieczorek', 'Kowal', 'Sowa', 'Kot'];
  const commonFirst = ['Marek', 'Róża', 'Wiktoria', 'Bogdan'];
  for (const p of FAKE_PEOPLE) {
    assert.ok(!commonNouns.includes(p.last.nom), p.last.nom);
    assert.ok(!commonFirst.includes(p.first.nom), p.first.nom);
  }
});

test('guessPerson: masculine genitive first name shared with a female name', () => {
  for (const s of ['Kamila Nowaka', 'Dominika Wójcika', 'Daniela Mazura', 'Aleksandra Wróbla',
    'Stanisława Pawlaka', 'Gabriela Krawczyka']) {
    assert.deepEqual(guessPerson(s), { gender: 'm', case: 'gen', hasFirst: true, hasLast: true }, s);
  }
  assert.deepEqual(guessPerson('Kamila Nowak'), { gender: 'f', case: 'nom', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Kamila Sikora'), { gender: 'f', case: 'nom', hasFirst: true, hasLast: true });
});

test('guessPerson: surname wins when no first-name reading agrees', () => {
  assert.deepEqual(guessPerson('Kamila Nowakiem'), { gender: 'm', case: 'ins', hasFirst: true, hasLast: true });
});

test('guessPerson: lone surname in the locative', () => {
  for (const s of ['Lisie', 'Mazurze', 'Baranie', 'Sikorze', 'Kmicie']) {
    const g = guessPerson(s);
    assert.equal(g.case, 'loc', s);
    assert.equal(g.hasLast, true, s);
    assert.equal(g.hasFirst, false, s);
  }
});

test('diminutives decline correctly', () => {
  const table = {
    'Kasia/f': ['Kasia', 'Kasi', 'Kasi', 'Kasię', 'Kasią', 'Kasi', 'Kasiu'],
    'Ania/f': ['Ania', 'Ani', 'Ani', 'Anię', 'Anią', 'Ani', 'Aniu'],
    'Ola/f': ['Ola', 'Oli', 'Oli', 'Olę', 'Olą', 'Oli', 'Olu'],
    'Magda/f': ['Magda', 'Magdy', 'Magdzie', 'Magdę', 'Magdą', 'Magdzie', 'Magdo'],
    'Tomek/m': ['Tomek', 'Tomka', 'Tomkowi', 'Tomka', 'Tomkiem', 'Tomku', 'Tomku'],
    'Krzysiek/m': ['Krzysiek', 'Krzyśka', 'Krzyśkowi', 'Krzyśka', 'Krzyśkiem', 'Krzyśku', 'Krzyśku'],
    'Maciek/m': ['Maciek', 'Maćka', 'Maćkowi', 'Maćka', 'Maćkiem', 'Maćku', 'Maćku'],
    'Staszek/m': ['Staszek', 'Staszka', 'Staszkowi', 'Staszka', 'Staszkiem', 'Staszku', 'Staszku'],
  };
  for (const [key, expected] of Object.entries(table)) {
    const [lemma, gender] = key.split('/');
    for (const form of expected) {
      assert.deepEqual(analyzeFirstName(form), { lemma, gender, case: CASES[expected.indexOf(form)] }, form);
      assert.equal(stem(form), stem(lemma), form);
    }
  }
  for (const d of ['Basia', 'Gosia', 'Asia', 'Zosia', 'Bartek', 'Wojtek', 'Janek', 'Piotrek']) {
    assert.ok(analyzeFirstName(d), d);
  }
});

test('TITLES and leading titles', () => {
  for (const t of ['pan', 'pani', 'pana', 'panu', 'panem', 'panią', 'państwo', 'dr', 'doktor', 'doktora',
    'prof', 'profesor', 'mgr', 'inż', 'mec', 'mecenas', 'mecenasa', 'sędzia', 'ks', 'ksiądz', 'lek']) {
    assert.ok(TITLES.includes(t), t);
  }
  for (const t of TITLES) assert.equal(t, t.toLowerCase());
  assert.deepEqual(guessPerson('Pan Kowalski'), { gender: 'm', case: 'nom', hasFirst: false, hasLast: true });
  assert.equal(personKey('Pana Kowalskiego'), personKey('Kowalski'));
  assert.equal(personKey('prof. dr hab. Jan Kowalski'), personKey('Jan Kowalski'));
  assert.deepEqual(guessPerson('mecenas Katarzyną Lewandowską'), { gender: 'f', case: 'ins', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('dr. Anna Nowak'), { gender: 'f', case: 'nom', hasFirst: true, hasLast: true });
});

test('isTitle, isAbbreviationTitle and job titles', () => {
  for (const t of ['pan', 'Pani', 'dr.', 'PROF', 'prezes', 'Prezesie', 'dyrektor', 'dyrektorką', 'kierownika',
    'ministrem', 'rektora', 'dziekanie', 'prezydenta', 'burmistrzu', 'wójtowi', 'redaktor', 'komendanta',
    'przewodniczący', 'przewodniczącej', 'naczelnika', 'ordynatorze']) {
    assert.ok(isTitle(t), t);
  }
  assert.ok(!isTitle('Kowalski'));
  for (const t of ['dr', 'prof', 'hab', 'mgr', 'inż', 'mec', 'adw', 'ks', 'lek', 'med', 'n', 'Dr.']) assert.ok(isAbbreviationTitle(t), t);
  for (const t of ['pan', 'pani', 'lekarza', 'doktor', 'mecenas']) assert.ok(!isAbbreviationTitle(t), t);
});

test('guessPerson: -ł and -al/-el/-ol stems rank the masculine genitive first', () => {
  assert.deepEqual(guessPerson('Kamila Kozła'), { gender: 'm', case: 'gen', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Gabriela Kowala'), { gender: 'm', case: 'gen', hasFirst: true, hasLast: true });
});

test('guessPerson: a leading pan/pani form is a case hint', () => {
  assert.deepEqual(guessPerson('Pana Nowaka'), { gender: 'm', case: 'gen', hasFirst: false, hasLast: true });
  assert.deepEqual(guessPerson('panu Nowakowi'), { gender: 'm', case: 'dat', hasFirst: false, hasLast: true });
  assert.deepEqual(guessPerson('panem Nowakiem'), { gender: 'm', case: 'ins', hasFirst: false, hasLast: true });
  assert.deepEqual(guessPerson('panią Nowak'), { gender: 'f', case: 'acc', hasFirst: false, hasLast: true });
  assert.deepEqual(guessPerson('pani Nowak'), { gender: 'f', case: 'nom', hasFirst: false, hasLast: true });
  assert.deepEqual(guessPerson('panu Kamili Nowak').gender, 'f'); // first name beats an implausible hint
  assert.deepEqual(guessPerson('pana Kamila Nowaka'), { gender: 'm', case: 'gen', hasFirst: true, hasLast: true });
  assert.deepEqual(guessPerson('Pani Dyrektor Anna Nowak'), { gender: 'f', case: 'nom', hasFirst: true, hasLast: true });
});

test('isJobTitle separates job titles from honorifics', () => {
  for (const t of ['Prezes', 'ministra', 'kierownik', 'przewodniczący', 'Prezydent', 'komendant', 'rektor', 'dyrektorka']) {
    assert.ok(isJobTitle(t), t);
    assert.ok(isTitle(t), t);
  }
  for (const t of ['pan', 'pani', 'dr', 'mecenas', 'sędzia', 'Kowalski']) assert.ok(!isJobTitle(t), t);
});
