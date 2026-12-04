import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../js/session.js';
import { isPesel, isNip } from '../js/checksums.js';
import { FAKE_PEOPLE } from '../js/pl-names.js';

// Spans by indexOf: [[substring, label, nth occurrence (0-based)]...], returned sorted.
function spansOf(text, items) {
  const out = [];
  for (const [sub, label, nth = 0] of items) {
    let i = -1;
    for (let k = 0; k <= nth; k++) {
      i = text.indexOf(sub, i + 1);
      if (i < 0) throw new Error(`"${sub}" not found in "${text}"`);
    }
    out.push({ start: i, end: i + sub.length, label, source: 'rule', score: 1 });
  }
  return out.sort((a, b) => a.start - b.start);
}

const T1 = 'Jan Kowalski, PESEL 44051401359. Pan Jana Kowalskiego zna Anna Nowak.';
const S1 = (t = T1) => spansOf(t, [
  ['Jan Kowalski', 'OSOBA'], ['44051401359', 'PESEL'], ['Jana Kowalskiego', 'OSOBA'], ['Anna Nowak', 'OSOBA'],
]);

// The fake person whose nominative full name or any genitive appears in `safe`.
function fakeIn(safe) {
  return FAKE_PEOPLE.find((p) => safe.includes(`${p.first.gen} ${p.last.gen}`));
}

test('remove mode replaces spans with numbered placeholders, same person same number', () => {
  const s = new Session(1);
  const { safe } = s.apply(T1, S1(), 'remove');
  assert.equal(safe, '[OSOBA_1], PESEL [PESEL_1]. Pan [OSOBA_1] zna [OSOBA_2].');
  assert.equal(s.size, 3);
});

test('restore brings originals back, placeholders tolerate case and missing brackets', () => {
  const s = new Session(1);
  const { safe } = s.apply(T1, S1(), 'remove');
  const back = s.restore(safe);
  assert.ok(back.includes('Jan Kowalski, PESEL 44051401359'), back);
  assert.ok(back.includes('Anna Nowak'), back);
  assert.equal(s.restore('Napisz do OSOBA_1 oraz [osoba_2].'), 'Napisz do Jan Kowalski oraz Anna Nowak.');
});

test('restore tolerates Markdown-escaped brackets', () => {
  const s = new Session(1);
  s.apply(T1, S1(), 'remove');
  assert.equal(s.restore('Do \\[OSOBA_2\\] i \\[PESEL_1\\].'), 'Do Anna Nowak i 44051401359.');
});

test('OSOBA_1 does not match inside OSOBA_10', () => {
  const names = ['Jan Kowalski', 'Anna Nowak', 'Piotr Zieliński', 'Ewa Lis', 'Adam Mazur', 'Olga Kruk',
    'Marek Sowa', 'Zofia Wilk', 'Roman Bąk', 'Teresa Dudek', 'Igor Kos'];
  const text = names.join('; ') + '.';
  const s = new Session(1);
  s.apply(text, spansOf(text, names.map((n) => [n, 'OSOBA'])), 'remove');
  assert.equal(s.size, 11);
  assert.equal(s.restore('[OSOBA_10] i [OSOBA_1]'), 'Teresa Dudek i Jan Kowalski');
  assert.equal(s.restore('OSOBA_10 i OSOBA_1'), 'Teresa Dudek i Jan Kowalski');
  assert.equal(s.restore('[OSOBA_11]'), 'Igor Kos');
});

test('numbering is stable across apply calls and restarts after clear', () => {
  const s = new Session(1);
  s.apply(T1, S1(), 'remove');
  const t2 = 'Przekaż Kowalskiemu, że dzwoniła Maria Wójcik.';
  const { safe } = s.apply(t2, spansOf(t2, [['Kowalskiemu', 'OSOBA'], ['Maria Wójcik', 'OSOBA']]), 'remove');
  assert.equal(safe, 'Przekaż [OSOBA_1], że dzwoniła [OSOBA_3].');
  assert.equal(s.size, 4);
  s.clear();
  assert.equal(s.size, 0);
  const again = s.apply(t2, spansOf(t2, [['Kowalskiemu', 'OSOBA'], ['Maria Wójcik', 'OSOBA']]), 'remove');
  assert.equal(again.safe, 'Przekaż [OSOBA_1], że dzwoniła [OSOBA_2].');
  assert.equal(s.restore('[OSOBA_3]'), '[OSOBA_3]');
});

test('replace mode: realistic fakes, declined per occurrence, restorable', () => {
  const s = new Session(1);
  const spans = S1();
  const { safe } = s.apply(T1, spans, 'replace');
  for (const sp of spans) {
    const orig = T1.slice(sp.start, sp.end);
    assert.ok(!safe.includes(orig), `original "${orig}" leaked: ${safe}`);
  }
  const pesel = safe.match(/\d{11}/)[0];
  assert.ok(isPesel(pesel), pesel);
  assert.notEqual(pesel, '44051401359');
  const fake = fakeIn(safe);
  assert.ok(fake, safe);
  assert.ok(safe.startsWith(`${fake.first.nom} ${fake.last.nom}, PESEL`), safe);
  assert.ok(safe.includes(`Pan ${fake.first.gen} ${fake.last.gen} zna`), safe);
  // same person, same fake on a second apply
  const again = s.apply(T1, spans, 'replace').safe;
  assert.equal(again, safe);
  const back = s.restore(safe);
  assert.ok(back.includes('44051401359'), back);
  assert.ok(back.includes('Kowalski'), back);
  assert.ok(back.includes('Anna Nowak'), back);
  assert.ok(s.restore('Odpowiedz ' + fake.last.dat + '.').includes('Kowalski'));
  assert.equal(s.restore('Napisz do ' + fake.first.gen + '.'), 'Napisz do Jana.'); // genitive seen as "Jana Kowalskiego"
});

test('replace mode: fakes for other labels never equal originals or each other', () => {
  const text = 'Mieszka w Krakowie, ul. Lipowa 5, 30-001 Kraków, tel. +48 600 100 200, jan@firma.pl, IBAN PL61109010140000071219812874, NIP 5260250274, PlacMed sp. z o.o.';
  const spans = spansOf(text, [
    ['Krakowie', 'MIEJSCOWOSC'], ['ul. Lipowa 5', 'ADRES'], ['30-001', 'KOD_POCZTOWY'], ['Kraków', 'MIEJSCOWOSC'],
    ['+48 600 100 200', 'TELEFON'], ['jan@firma.pl', 'EMAIL'], ['PL61109010140000071219812874', 'IBAN'],
    ['5260250274', 'NIP'], ['PlacMed sp. z o.o.', 'PLACOWKA'],
  ]);
  const s = new Session(1);
  const { safe, parts } = s.apply(text, spans, 'replace');
  const surrogates = parts.filter((p) => p.span).map((p) => p.text);
  for (const p of parts.filter((q) => q.span)) {
    assert.notEqual(p.text, p.original);
    assert.ok(!safe.includes(p.original), `leak ${p.original}`);
  }
  assert.ok(safe.includes('[PLACOWKA_1]'), safe);
  const phone = parts.find((p) => p.span && p.span.label === 'TELEFON').text;
  assert.ok(phone.startsWith('+48'), phone);
  const email = parts.find((p) => p.span && p.span.label === 'EMAIL').text;
  assert.match(email, /^([a-z]+\.[a-z]+|osoba\d+)@example\.com$/);
  // Krakowie and Kraków are distinct entities (text key) and must get distinct fakes
  const cities = parts.filter((p) => p.span && p.span.label === 'MIEJSCOWOSC').map((p) => p.text);
  assert.notEqual(cities[0], cities[1]);
  assert.ok(!cities.some((c) => text.includes(c)));
  assert.equal(new Set(surrogates).size, surrogates.length);
  assert.equal(s.restore(safe), text);
});

test('PLACOWKA in replace mode uses its placeholder', () => {
  const t = 'Leczony w Szpitalu Miejskim.';
  const s = new Session(1);
  const { safe } = s.apply(t, spansOf(t, [['Szpitalu Miejskim', 'PLACOWKA']]), 'replace');
  assert.equal(safe, 'Leczony w [PLACOWKA_1].');
});

test('INNE uses [INNE_n]', () => {
  const t = 'Kod: XYZ-77.';
  const s = new Session(1);
  assert.equal(s.apply(t, spansOf(t, [['XYZ-77', 'INNE']]), 'replace').safe, 'Kod: [INNE_1].');
});

test('empty inputs and fresh session', () => {
  const s = new Session(1);
  assert.equal(s.restore('Cokolwiek [OSOBA_1].'), 'Cokolwiek [OSOBA_1].');
  assert.equal(s.apply('', [], 'remove').safe, '');
  assert.equal(s.apply('Brak danych.', [], 'replace').safe, 'Brak danych.');
  assert.equal(s.restore(''), '');
  assert.equal(s.size, 0);
});

test('switching mode in one session; restore handles placeholder and fake together', () => {
  const s = new Session(1);
  const spans = S1();
  const removed = s.apply(T1, spans, 'remove').safe;
  const replaced = s.apply(T1, spans, 'replace').safe;
  assert.notEqual(removed, replaced);
  const fake = fakeIn(replaced);
  const back = s.restore(`[OSOBA_2] i ${fake.first.nom} ${fake.last.nom}`);
  assert.equal(back, 'Anna Nowak i Jan Kowalski');
});

test('restore matches regrouped digits but not inside a longer digit run', () => {
  const t = 'PESEL 44051401359, tel. 600 100 200.';
  const s = new Session(1);
  const { parts } = s.apply(t, spansOf(t, [['44051401359', 'PESEL'], ['600 100 200', 'TELEFON']]), 'replace');
  const pesel = parts.find((p) => p.span && p.span.label === 'PESEL').text;
  const phone = parts.find((p) => p.span && p.span.label === 'TELEFON').text;
  const pd = phone.replace(/\D/g, '');
  const grouped = `${pesel.slice(0, 3)} ${pesel.slice(3, 7)}-${pesel.slice(7)}`;
  assert.equal(s.restore(`Nr ${grouped}, tel ${pd}.`), 'Nr 44051401359, tel 600 100 200.');
  assert.equal(s.restore(`x 9${pesel}9`), `x 9${pesel}9`);
});

test('person fake forms are matched only as whole words, case-sensitively', () => {
  const s = new Session(1);
  const { safe } = s.apply(T1, S1(), 'replace');
  const fake = fakeIn(safe);
  const lastNom = fake.last.nom;
  assert.equal(s.restore(`${lastNom}owo`), `${lastNom}owo`);
  assert.equal(s.restore(lastNom.toLowerCase()), lastNom.toLowerCase());
  assert.equal(s.restore(lastNom), 'Kowalski');
});

test('gender null falls back to the other mentions, else masculine', () => {
  // "Kmicie" alone: guessPerson gives gender null.
  const t = 'Spotkanie z Kmicie.';
  const s = new Session(1);
  const { safe } = s.apply(t, spansOf(t, [['Kmicie', 'OSOBA']]), 'replace');
  const fake = FAKE_PEOPLE.find((p) => Object.values(p.last).some((f) => safe.includes(f)));
  assert.ok(fake, safe);
  assert.equal(fake.gender, 'm');
  // Known gender from another mention wins: Annie Lisie (dat, f) first, then Lisie alone.
  const t2 = 'Daj to Annie Lisie. Potem Lisie.';
  const s2 = new Session(1);
  s2.apply(t2, spansOf(t2, [['Annie Lisie', 'OSOBA'], ['Lisie', 'OSOBA', 1]]), 'remove');
  const r = s2.apply(t2, spansOf(t2, [['Annie Lisie', 'OSOBA'], ['Lisie', 'OSOBA', 1]]), 'replace').safe;
  const f2 = FAKE_PEOPLE.find((p) => r.includes(p.first.dat));
  assert.ok(f2, r);
  assert.equal(f2.gender, 'f');
  assert.equal(s2.size, 1);
});

test('parts concatenate to safe and carry span and original', () => {
  const s = new Session(1);
  for (const mode of ['remove', 'replace']) {
    const { safe, parts } = s.apply(T1, S1(), mode);
    assert.equal(parts.map((p) => p.text).join(''), safe);
    const spanParts = parts.filter((p) => p.span);
    assert.equal(spanParts.length, 4);
    assert.equal(spanParts[0].original, 'Jan Kowalski');
    assert.ok(parts.filter((p) => !p.span).every((p) => p.original === null && p.text.length > 0));
  }
});

test('overlapping, unsorted or out-of-range spans throw TypeError', () => {
  const s = new Session(1);
  const sp = (start, end) => ({ start, end, label: 'OSOBA', source: 'rule', score: 1 });
  assert.throws(() => s.apply('abcdefgh', [sp(0, 4), sp(3, 6)], 'remove'), TypeError);
  assert.throws(() => s.apply('abcdefgh', [sp(4, 6), sp(0, 2)], 'remove'), TypeError);
  assert.throws(() => s.apply('abc', [sp(1, 9)], 'remove'), TypeError);
  assert.throws(() => s.apply('abc', [sp(-1, 2)], 'remove'), TypeError);
  assert.throws(() => s.apply('abc', [sp(2, 2)], 'remove'), TypeError);
  assert.throws(() => s.apply('abc', [], 'mask'), TypeError);
  assert.equal(s.size, 0);
});

test('a fake never equals an original seen in the session', () => {
  // The text mentions a real person with the first fake surnames; they must not be issued.
  const names = FAKE_PEOPLE.slice(0, 3).map((p) => `${p.first.nom} ${p.last.nom}`);
  const text = names.join(', ') + '.';
  const s = new Session(1);
  const { parts } = s.apply(text, spansOf(text, names.map((n) => [n, 'OSOBA'])), 'replace');
  for (const p of parts.filter((q) => q.span)) {
    assert.notEqual(p.text, p.original);
    assert.ok(!names.includes(p.text), p.text);
  }
});

test('all fake people used: falls back to the placeholder', () => {
  const first = ['Jan', 'Piotr', 'Adam', 'Marek', 'Roman', 'Igor', 'Leon', 'Emil', 'Karol', 'Filip', 'Borys',
    'Oskar', 'Tymon', 'Wiktor', 'Zenon', 'Konrad', 'Damian', 'Kamil'];
  const names = first.map((f, i) => `${f} Testowy${'abcdefghijklmnopqrstu'[i]}`);
  const text = names.join(', ') + '.';
  const s = new Session(1);
  const { parts } = s.apply(text, spansOf(text, names.map((n) => [n, 'OSOBA'])), 'replace');
  const sp = parts.filter((p) => p.span);
  assert.ok(sp.some((p) => /^\[OSOBA_\d+\]$/.test(p.text)), 'expected a placeholder fallback');
  assert.equal(s.restore(parts.map((p) => p.text).join('')), text);
});

// ─── Review round 1 ───

const fakeByForm = (safe) => FAKE_PEOPLE.filter((p) => Object.values(p.last).some((f) => new RegExp(`(?<![\\p{L}])${f}(?![\\p{L}])`, 'u').test(safe)));

test('two people sharing a surname: bare forms follow gender, in both modes', () => {
  const t = 'Jan Kowalski i Anna Kowalska. Kowalski wyszedł. Kowalska zadzwoniła. Dokumenty Kowalskiej. Pani Kowalska wróciła.';
  const items = [['Jan Kowalski', 'OSOBA'], ['Anna Kowalska', 'OSOBA'], ['Kowalski', 'OSOBA', 1], ['Kowalska', 'OSOBA', 1],
    ['Kowalskiej', 'OSOBA'], ['Pani Kowalska', 'OSOBA']];
  const s = new Session(1);
  const removed = s.apply(t, spansOf(t, items), 'remove').safe;
  assert.equal(removed, '[OSOBA_1] i [OSOBA_2]. [OSOBA_1] wyszedł. [OSOBA_2] zadzwoniła. Dokumenty [OSOBA_2]. [OSOBA_2] wróciła.');
  assert.equal(s.size, 2);
  const { parts } = s.apply(t, spansOf(t, items), 'replace');
  const sp = parts.filter((p) => p.span).map((p) => p.text);
  const jan = FAKE_PEOPLE.find((p) => sp[0] === `${p.first.nom} ${p.last.nom}`);
  const anna = FAKE_PEOPLE.find((p) => sp[1] === `${p.first.nom} ${p.last.nom}`);
  assert.ok(jan && anna && jan !== anna, sp.join(' | '));
  assert.equal(sp[2], jan.last.nom);
  assert.equal(sp[3], anna.last.nom);
  assert.equal(sp[4], anna.last.gen);
  assert.equal(sp[5], `Pani ${anna.last.nom}`);
});

test('undeclined shared surname: pani/pan pick the right person', () => {
  const t = 'Jan Nowak i Anna Nowak. Pani Nowak przyszła. Pan Nowak też.';
  const s = new Session(1);
  const items = [['Jan Nowak', 'OSOBA'], ['Anna Nowak', 'OSOBA'], ['Pani Nowak', 'OSOBA'], ['Pan Nowak', 'OSOBA']];
  assert.equal(s.apply(t, spansOf(t, items), 'remove').safe, '[OSOBA_1] i [OSOBA_2]. [OSOBA_2] przyszła. [OSOBA_1] też.');
});

test('bare mention of unknown gender joins the most recently mentioned person', () => {
  const t = 'Jan Nowak i Anna Nowak. Pani Nowak przyszła. Potem Nowak wyszła.';
  const s = new Session(1);
  const items = [['Jan Nowak', 'OSOBA'], ['Anna Nowak', 'OSOBA'], ['Pani Nowak', 'OSOBA'], ['Nowak', 'OSOBA', 3]];
  assert.equal(s.apply(t, spansOf(t, items), 'remove').safe, '[OSOBA_1] i [OSOBA_2]. [OSOBA_2] przyszła. Potem [OSOBA_2] wyszła.');
});

test('surname first, full name later: one entity keeping its number', () => {
  const t = 'Kowalski przyszedł. Potem Jan Kowalski wyszedł. Zadzwoniła Ewa Lis.';
  const s = new Session(1);
  const items = [['Kowalski', 'OSOBA'], ['Jan Kowalski', 'OSOBA'], ['Ewa Lis', 'OSOBA']];
  assert.equal(s.apply(t, spansOf(t, items), 'remove').safe, '[OSOBA_1] przyszedł. Potem [OSOBA_1] wyszedł. Zadzwoniła [OSOBA_2].');
  assert.equal(s.size, 2);
  const { safe } = s.apply(t, spansOf(t, items), 'replace');
  const [fake] = fakeByForm(safe).filter((p) => p.gender === 'm');
  assert.ok(safe.startsWith(`${fake.last.nom} przyszedł. Potem ${fake.first.nom} ${fake.last.nom} wyszedł.`), safe);
  // a one-word entity created before a fake is issued keeps that fake once adopted
  const s2 = new Session(1);
  const a = 'Kowalski przyszedł.';
  const first = s2.apply(a, spansOf(a, [['Kowalski', 'OSOBA']]), 'replace').safe;
  const b = 'Jan Kowalski wyszedł.';
  const second = s2.apply(b, spansOf(b, [['Jan Kowalski', 'OSOBA']]), 'replace').safe;
  const f = fakeByForm(first)[0];
  assert.equal(second, `${f.first.nom} ${f.last.nom} wyszedł.`);
  assert.equal(s2.size, 1);
});

test('surname adoption does not cross a known gender conflict', () => {
  const t = 'Kowalska przyszła. Potem Jan Kowalski wyszedł.';
  const s = new Session(1);
  assert.equal(s.apply(t, spansOf(t, [['Kowalska', 'OSOBA'], ['Jan Kowalski', 'OSOBA']]), 'remove').safe,
    '[OSOBA_1] przyszła. Potem [OSOBA_2] wyszedł.');
});

test('TELEFON fake restores with the country code dropped or added', () => {
  const t = 'Tel. +48 600 100 200 i 501 222 333.';
  const s = new Session(1);
  const { parts } = s.apply(t, spansOf(t, [['+48 600 100 200', 'TELEFON'], ['501 222 333', 'TELEFON']]), 'replace');
  const [p1, p2] = parts.filter((p) => p.span).map((p) => p.text);
  const n1 = p1.replace(/\D/g, '').slice(2);
  const n2 = p2.replace(/\D/g, '');
  assert.equal(s.restore(`a ${n1} b`), 'a +48 600 100 200 b');
  assert.equal(s.restore(`a 0048 ${n1} b`), 'a +48 600 100 200 b');
  assert.equal(s.restore(`a +48 ${n2} b`), 'a 501 222 333 b');
  assert.equal(s.restore(`a 48${n2} b`), 'a 501 222 333 b');
  assert.equal(s.restore(`a (+48) ${n2.slice(0, 3)}-${n2.slice(3)} b`), 'a 501 222 333 b');
});

test('Markdown-escaped underscores and upper-case fake names restore', () => {
  const s = new Session(1);
  const { safe } = s.apply(T1, S1(), 'replace');
  const fake = fakeIn(safe);
  assert.equal(s.restore('OSOBA\\_2 i [OSOBA\\_2] i \\[PESEL\\_1\\]'), 'Anna Nowak i Anna Nowak i 44051401359');
  assert.equal(s.restore(`${fake.first.nom} ${fake.last.nom}`.toUpperCase() + '!'), 'Jan Kowalski!');
});

test('placeholder-shaped text typed by the user does not collide with new numbers', () => {
  const t = 'Wzór [OSOBA_1] i osoba_4, potem Jan Kowalski.';
  const s = new Session(1);
  assert.equal(s.apply(t, spansOf(t, [['Jan Kowalski', 'OSOBA']]), 'remove').safe, 'Wzór [OSOBA_1] i osoba_4, potem [OSOBA_5].');
  const t2 = 'Oraz [PESEL_2] i Anna Nowak, PESEL 44051401359.';
  assert.equal(s.apply(t2, spansOf(t2, [['Anna Nowak', 'OSOBA'], ['44051401359', 'PESEL']]), 'remove').safe,
    'Oraz [PESEL_2] i [OSOBA_6], PESEL [PESEL_3].');
});

test('case-aware restore for people', () => {
  const t = 'Jan Kowalski pisze. Daj to Janowi Kowalskiemu.';
  const s = new Session(1);
  const { safe } = s.apply(t, spansOf(t, [['Jan Kowalski', 'OSOBA'], ['Janowi Kowalskiemu', 'OSOBA']]), 'replace');
  const fake = FAKE_PEOPLE.find((p) => safe.includes(`${p.first.dat} ${p.last.dat}`));
  assert.ok(fake, safe);
  assert.equal(s.restore(`Daj ${fake.first.dat} ${fake.last.dat}.`), 'Daj Janowi Kowalskiemu.');
  assert.equal(s.restore(`Z ${fake.first.ins} ${fake.last.ins}.`), 'Z Jan Kowalski.');
  assert.equal(s.restore(`Odpisz ${fake.last.dat}.`), 'Odpisz Kowalskiemu.');
  assert.equal(s.restore(`Odpisz ${fake.first.dat}.`), 'Odpisz Janowi.');
  assert.equal(s.restore(`Bez ${fake.last.gen}.`), 'Bez Kowalski.');
});

test('no literal combining marks in session.js', () => {
  // Read our own source and check for U+0300..U+036F characters.
  return import('node:fs').then(({ readFileSync }) => {
    const src = readFileSync(new URL('../js/session.js', import.meta.url), 'utf8');
    assert.ok(!/\p{M}/u.test(src));
  });
});

// ─── Review round 2 ───

test('a bare mention never joins a person of the known opposite gender', () => {
  const t = 'Kowalski przyszedł. Kowalska wyszła. Kowalskiemu dziękujemy.';
  const s = new Session(1);
  assert.equal(s.apply(t, spansOf(t, [['Kowalski', 'OSOBA'], ['Kowalska', 'OSOBA'], ['Kowalskiemu', 'OSOBA']]), 'remove').safe,
    '[OSOBA_1] przyszedł. [OSOBA_2] wyszła. [OSOBA_1] dziękujemy.');
  const t2 = 'Jan Kowalski był. Dokumenty Kowalskiej zginęły.';
  const s2 = new Session(1);
  assert.equal(s2.apply(t2, spansOf(t2, [['Jan Kowalski', 'OSOBA'], ['Kowalskiej', 'OSOBA']]), 'remove').safe,
    '[OSOBA_1] był. Dokumenty [OSOBA_2] zginęły.');
  assert.equal(s2.size, 2);
});

test('unknown gender on either side still joins', () => {
  const t = 'Kmicie dzwonił. Potem Kowalski. Spotkanie z Kmicie.';
  const s = new Session(1);
  // "Kmicie" has unknown gender; both bare mentions are one person
  assert.equal(s.apply(t, spansOf(t, [['Kmicie', 'OSOBA'], ['Kowalski', 'OSOBA'], ['Kmicie', 'OSOBA', 1]]), 'remove').safe,
    '[OSOBA_1] dzwonił. Potem [OSOBA_2]. Spotkanie z [OSOBA_1].');
  const t2 = 'Jan Nowak i Kowalski. Potem Nowak.';
  const s2 = new Session(1);
  assert.equal(s2.apply(t2, spansOf(t2, [['Jan Nowak', 'OSOBA'], ['Kowalski', 'OSOBA'], ['Nowak', 'OSOBA', 1]]), 'remove').safe,
    '[OSOBA_1] i [OSOBA_2]. Potem [OSOBA_1].');
});

// ─── Re-review follow-ups ───

test('fakeLike labels whose original has the wrong shape fall back to the placeholder', () => {
  const t = 'Adres: Słowackiego 17 m. 4, 60-822 Poznań. Telefon: tel. Kowalski 601 234 567. Kod 60-822.';
  const s = new Session(1);
  const { parts, safe } = s.apply(t, spansOf(t, [
    ['Słowackiego 17 m. 4, 60-822 Poznań', 'KOD_POCZTOWY'], ['tel. Kowalski 601 234 567', 'TELEFON'], ['60-822', 'KOD_POCZTOWY', 1],
  ]), 'replace');
  const sp = parts.filter((p) => p.span).map((p) => p.text);
  assert.equal(sp[0], '[KOD_POCZTOWY_1]');
  assert.equal(sp[1], '[TELEFON_1]');
  assert.match(sp[2], /^\d{2}-\d{3}$/);
  assert.notEqual(sp[2], '60-822');
  for (const w of ['Słowackiego', 'Poznań', 'Kowalski']) assert.ok(!safe.includes(w), safe);
});

test('identifier shapes: PESEL with letters, ID card and IBAN prefixes', () => {
  const t = 'A: PESEL 44051401359 Nowak. B: ABA300000. C: PL61109010140000071219812874.';
  const s = new Session(1);
  const { parts } = s.apply(t, spansOf(t, [
    ['PESEL 44051401359 Nowak', 'PESEL'], ['ABA300000', 'NR_DOWODU'], ['PL61109010140000071219812874', 'IBAN'],
  ]), 'replace');
  const sp = parts.filter((p) => p.span).map((p) => p.text);
  assert.equal(sp[0], '[PESEL_1]');
  assert.match(sp[1], /^[A-Z]{3}\d{6}$/);
  assert.match(sp[2], /^PL\d{26}$/);
});

test('no run of 4+ letters from the original survives in a fake', () => {
  const t = 'Mieszka w Nowe Miasto, ul. Wiśniowa 3, mail kubiak@firma.pl, opiekun Jan Michalski.';
  for (let seed = 1; seed <= 60; seed++) {
    const s = new Session(seed);
    const { parts } = s.apply(t, spansOf(t, [
      ['Nowe Miasto', 'MIEJSCOWOSC'], ['ul. Wiśniowa 3', 'ADRES'], ['kubiak@firma.pl', 'EMAIL'], ['Jan Michalski', 'OSOBA'],
    ]), 'replace');
    for (const p of parts.filter((q) => q.span)) {
      const o = p.original.toLowerCase().replace(/[^\p{L}]+/gu, ' ');
      const f = p.text.toLowerCase();
      for (const word of o.split(' ')) {
        for (let i = 0; i + 4 <= word.length; i++) {
          assert.ok(!f.includes(word.slice(i, i + 4)), `seed ${seed}: "${word.slice(i, i + 4)}" of ${p.original} in ${p.text}`);
        }
      }
    }
  }
});

test('adoption is skipped when the bare entity already has a fake of the other gender', () => {
  const s = new Session(1);
  const a = 'Nowak dzwonił.';
  s.apply(a, spansOf(a, [['Nowak', 'OSOBA']]), 'replace');
  const b = 'Anna Nowak wyszła.';
  const { safe } = s.apply(b, spansOf(b, [['Anna Nowak', 'OSOBA']]), 'replace');
  assert.equal(s.size, 2);
  const f = FAKE_PEOPLE.find((p) => safe.startsWith(`${p.first.nom} ${p.last.nom}`));
  assert.ok(f && f.gender === 'f', safe);
  // without an issued fake (remove mode) the full name still adopts it
  const s2 = new Session(1);
  s2.apply(a, spansOf(a, [['Nowak', 'OSOBA']]), 'remove');
  assert.equal(s2.apply(b, spansOf(b, [['Anna Nowak', 'OSOBA']]), 'remove').safe, '[OSOBA_1] wyszła.');
});

test('a lone fake first name before another capitalised word is left alone', () => {
  const adam = FAKE_PEOPLE.find((p) => p.first.nom === 'Adam');
  const s = new Session(1);
  // force the fake: occupy every other masculine fake person
  for (const [i, p] of FAKE_PEOPLE.entries()) if (p.gender === 'm' && p !== adam) s.usedPeople.add(i);
  const t = 'Jan Kowalski dzwonił.';
  s.apply(t, spansOf(t, [['Jan Kowalski', 'OSOBA']]), 'replace');
  assert.equal(s.restore(`Ulica ${adam.first.gen} Mickiewicza.`), `Ulica ${adam.first.gen} Mickiewicza.`);
  assert.equal(s.restore(`${adam.first.nom} napisał.`), 'Jan napisał.');
  assert.equal(s.restore(`${adam.first.gen} ${adam.last.gen} nie ma.`), 'Jan Kowalski nie ma.');
  assert.equal(s.restore(`${adam.first.nom}\n${adam.last.nom}`), 'Jan Kowalski');
  assert.equal(s.restore(`${adam.first.nom}. Potem`), 'Jan. Potem');
  // upper case only for full names
  assert.equal(s.restore(`${adam.first.nom} ${adam.last.nom}`.toUpperCase()), 'Jan Kowalski');
  assert.equal(s.restore(adam.first.nom.toUpperCase()), adam.first.nom.toUpperCase());
  assert.equal(s.restore(adam.last.nom.toUpperCase()), adam.last.nom.toUpperCase());
});

test('placeholder numbers above 9999 in user text are ignored', () => {
  const t = 'Ticket OSOBA_123456 i Jan Kowalski.';
  const s = new Session(1);
  assert.equal(s.apply(t, spansOf(t, [['Jan Kowalski', 'OSOBA']]), 'remove').safe, 'Ticket OSOBA_123456 i [OSOBA_1].');
});

// ─── Round 3 re-review ───

test('cross-turn adoption never puts the real first name into safe', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = new Session(seed);
    const a = 'Kowalski przyszedł.';
    const first = s.apply(a, spansOf(a, [['Kowalski', 'OSOBA']]), 'replace').safe;
    const fake = FAKE_PEOPLE.find((p) => first.startsWith(p.last.nom + ' '));
    assert.ok(fake, first);
    const b = `${fake.first.nom} Kowalski wyszedł.`;
    const { safe } = s.apply(b, spansOf(b, [[`${fake.first.nom} Kowalski`, 'OSOBA']]), 'replace');
    assert.ok(!new RegExp(`(?<!\\p{L})${fake.first.nom}(?!\\p{L})`, 'u').test(safe), `seed ${seed}: ${safe}`);
    assert.equal(s.size, 2);
  }
});

test('a fake person never shares a short first name with the original', () => {
  const ewa = FAKE_PEOPLE.find((p) => p.first.nom === 'Ewa');
  for (let seed = 1; seed <= 40; seed++) {
    const s = new Session(seed);
    const t = 'Ewa Lis dzwoniła.';
    const { safe } = s.apply(t, spansOf(t, [['Ewa Lis', 'OSOBA']]), 'replace');
    assert.ok(!safe.startsWith('Ewa '), `seed ${seed}: ${safe}`);
    assert.ok(ewa);
  }
});

test('lone fake first name: line break and surname initial', () => {
  const adam = FAKE_PEOPLE.find((p) => p.first.nom === 'Adam');
  const s = new Session(1);
  for (const [i, p] of FAKE_PEOPLE.entries()) if (p.gender === 'm' && p !== adam) s.usedPeople.add(i);
  const t = 'Jan Kowalski dzwonił.';
  s.apply(t, spansOf(t, [['Jan Kowalski', 'OSOBA']]), 'replace');
  assert.equal(s.restore(`${adam.first.nom}\nKolejny akapit`), 'Jan\nKolejny akapit');
  assert.equal(s.restore(`${adam.first.nom} ${adam.last.nom[0]}. napisał`), 'Jan K. napisał');
  assert.equal(s.restore(`${adam.first.nom} Mickiewicz`), `${adam.first.nom} Mickiewicz`);
});

test('postal code with a space and NIP with a PL prefix get fakes', () => {
  const t = 'Kod 60 822, NIP PL5260250274.';
  const s = new Session(1);
  const { parts } = s.apply(t, spansOf(t, [['60 822', 'KOD_POCZTOWY'], ['PL5260250274', 'NIP']]), 'replace');
  const [kod, nip] = parts.filter((p) => p.span).map((p) => p.text);
  assert.match(kod, /^\d{2} \d{3}$/);
  assert.notEqual(kod, '60 822');
  assert.match(nip, /^PL\d{10}$/);
  assert.ok(isNip(nip.slice(2)), nip);
  assert.equal(s.restore(`${kod} ${nip}`), '60 822 PL5260250274');
});

// ─── Final fix wave ───
const spanTexts = (text, spans) => spans.map((s) => `${s.label}:${text.slice(s.start, s.end)}`);

test('I1 knownSpans: people by stem, other labels literally, identifiers by key', () => {
  const t1 = 'Tomasz Wójcik leczy się w Medicover przy Grunwaldzkiej. PESEL 44051401359, Marto.';
  const s = new Session(1);
  s.apply(t1, spansOf(t1, [['Tomasz Wójcik', 'OSOBA'], ['Medicover', 'PLACOWKA'], ['Grunwaldzkiej', 'ADRES'], ['44051401359', 'PESEL'], ['Marto', 'OSOBA']]), 'remove');
  const t2 = 'Marto, dzwonili z Medicover w sprawie Wójcika: gabinet przy Grunwaldzkiej jest zamknięty. PESEL 440-514-013-59, wójcik nie.';
  const ks = s.knownSpans(t2);
  assert.deepEqual(spanTexts(t2, ks), ['OSOBA:Marto', 'PLACOWKA:Medicover', 'OSOBA:Wójcika', 'ADRES:Grunwaldzkiej', 'PESEL:440-514-013-59']);
  for (const k of ks) assert.deepEqual([k.source, k.score], ['rule', 1]);
  // single-word person: its stem matches other forms; digits are bounded
  const t3 = 'Marta i Marcie, 144051401359 oraz medicoverowi';
  assert.deepEqual(spanTexts(t3, s.knownSpans(t3)), ['OSOBA:Marta', 'OSOBA:Marcie']);
  assert.deepEqual(new Session(1).knownSpans('Cokolwiek'), []);
  // short literals are skipped
  const s2 = new Session(1);
  const t4 = 'Kod AB i AB.';
  s2.apply(t4, spansOf(t4, [['AB', 'INNE']]), 'remove');
  assert.deepEqual(s2.knownSpans(t4), []);
});

test('I1 knownSpans: a street seen with a number is found by name alone in any form', () => {
  const t = 'Mieszka przy ul. Grunwaldzkiej 182.';
  const s = new Session(1);
  s.apply(t, spansOf(t, [['ul. Grunwaldzkiej 182', 'ADRES']]), 'remove');
  const t2 = 'Gabinet przy Grunwaldzkiej, a nie Grunwaldzka 5 ani ul. Grunwaldzkiej 182.';
  assert.deepEqual(spanTexts(t2, s.knownSpans(t2)), ['ADRES:Grunwaldzkiej', 'ADRES:Grunwaldzka', 'ADRES:ul. Grunwaldzkiej 182']);
});

test('I1 knownSpans: a company with a legal form also finds its bare name', () => {
  const t = 'Logitrans Sp. z o.o. i dalej.';
  const s = new Session(1);
  s.apply(t, spansOf(t, [['Logitrans Sp. z o.o.', 'PLACOWKA']]), 'remove');
  const t2 = 'Pracuje w Logitrans od lat.';
  assert.deepEqual(spanTexts(t2, s.knownSpans(t2)), ['PLACOWKA:Logitrans']);
});

test('I2a fake cities decline into the case of the original and restore from any case', () => {
  const t = 'Mieszka w Poznaniu, jedzie do Gdyni, zam. Gdynia.';
  const s = new Session(1);
  const { safe, parts } = s.apply(t, spansOf(t, [['Poznaniu', 'MIEJSCOWOSC'], ['Gdyni', 'MIEJSCOWOSC'], ['Gdynia', 'MIEJSCOWOSC']]), 'replace');
  const [loc, gen, nom] = parts.filter((p) => p.span).map((p) => p.text);
  assert.match(loc, /(owie|icach)$/, safe);
  assert.match(gen, /(owa|ic)$/, safe);
  assert.ok(!/(owie|icach|owa)$/.test(nom) || /ów$|owo$|ice$/.test(nom), safe);
  assert.equal(s.restore(safe), t);
  // another case form of the Poznaniu fake comes back as the original
  const e = s.entities.find((x) => x.original === 'Poznaniu');
  assert.equal(s.restore(`Z ${e.fake.forms.gen} i ${e.fake.forms.ins}.`), 'Z Poznaniu i Poznaniu.');
});

test('I2b fake streets: prefix kept outside, form follows the original, both forms restore', () => {
  const t = 'Przychodnia przy ul. Grunwaldzkiej 182, a magazyn: ul. Długa 5.';
  const s = new Session(1);
  const { safe, parts } = s.apply(t, spansOf(t, [['ul. Grunwaldzkiej 182', 'ADRES'], ['ul. Długa 5', 'ADRES']]), 'replace');
  const [a, b] = parts.filter((p) => p.span).map((p) => p.text);
  assert.match(a, /^ul\. \p{Lu}\p{L}+owej \d+$/u, safe);
  assert.match(b, /^ul\. \p{Lu}\p{L}+owa \d+$/u, safe);
  assert.ok(!safe.includes('ul. ul.'), safe);
  assert.equal(s.restore(safe), t);
  const ea = s.entities.find((x) => x.label === 'ADRES' && /Grunwaldzk/.test(x.original));
  const nomA = `${ea.fake.nom} ${ea.fake.num}`;
  assert.equal(s.restore(`Adres: ul. ${nomA}.`), 'Adres: ul. Grunwaldzka 182.');
  // no prefix in the span, adjective form after "przy"
  const t2 = 'na budowie przy Marszałkowskiej 140 zginął samochód';
  const { safe: s2 } = new Session(2).apply(t2, spansOf(t2, [['Marszałkowskiej 140', 'ADRES']]), 'replace');
  assert.match(s2, /przy \p{Lu}\p{L}+owej \d+ zginął/u, s2);
});

test('I3.4 ADRES without a 3-letter word and a digit gets the placeholder', () => {
  const t = 'przy ul 182 oraz ul. Kwiatowa bez numeru';
  const s = new Session(1);
  const { safe } = s.apply(t, spansOf(t, [['ul', 'ADRES'], ['182', 'ADRES'], ['ul. Kwiatowa', 'ADRES']]), 'replace');
  assert.equal(safe, 'przy [ADRES_1] [ADRES_2] oraz [ADRES_3] bez numeru');
});

test('I2c leftovers: unrestored placeholders and fake stems are reported', () => {
  const t = 'Jan Kowalski mieszka w Poznaniu, ul. Długa 5.';
  const s = new Session(1);
  const { parts } = s.apply(t, spansOf(t, [['Jan Kowalski', 'OSOBA'], ['Poznaniu', 'MIEJSCOWOSC'], ['ul. Długa 5', 'ADRES']]), 'replace');
  const [person, city, street] = parts.filter((p) => p.span).map((p) => p.text);
  const fakeLast = person.split(' ')[1];
  const e = s.entities.find((x) => x.label === 'MIEJSCOWOSC');
  const ea = s.entities.find((x) => x.label === 'ADRES');
  const restored = s.restore(`Panie ${fakeLast}owski, [OSOBA_7] i [ADRES_1] w ${e.fake.forms.dat}, ${ea.fake.gen} róg.`);
  const left = s.leftovers(restored).map((l) => l.text);
  assert.ok(left.includes('[OSOBA_7]'), left.join('|'));
  assert.ok(!left.includes(e.fake.forms.dat), 'every case form of a fake city is restored');
  assert.ok(restored.includes('w Poznaniu'), restored);
  assert.ok(left.includes(ea.fake.gen), left.join('|'));
  assert.ok(!left.includes('ul. Długa 5'));
  for (const l of s.leftovers(restored)) assert.equal(restored.slice(l.start, l.end), l.text);
  assert.deepEqual(s.leftovers(s.restore(parts.map((p) => p.text).join(''))), []);
  assert.deepEqual(s.leftovers('[EMAIL_3] nie jest etykietą tej sesji'), []);
  assert.ok(city && street);
});

test('I5 a title before a placeholder is not doubled; R1 placeholders restore the nominative', () => {
  const t = 'L4 wystawił dr. Pawła Szymańskiego. Przekaż Wójcikowi, że Tomasza Wójcika szukamy. mec. Radosław Kubiak i Kubiak.';
  const s = new Session(1);
  s.apply(t, spansOf(t, [['dr. Pawła Szymańskiego', 'OSOBA'], ['Wójcikowi', 'OSOBA'], ['Tomasza Wójcika', 'OSOBA'],
    ['mec. Radosław Kubiak', 'OSOBA'], ['Kubiak', 'OSOBA', 1]]), 'remove');
  assert.equal(s.restore('dr [OSOBA_1] wystawił'), 'dr Paweł Szymański wystawił');
  assert.equal(s.restore('[OSOBA_1] wystawił'), 'dr. Paweł Szymański wystawił');
  assert.equal(s.restore('Pan [OSOBA_2] dzwonił, [OSOBA_2] też.'), 'Pan Wójcik dzwonił, Tomasz Wójcik też.');
  assert.equal(s.restore('Mec. [OSOBA_3] napisał.'), 'Mec. Radosław Kubiak napisał.');
});

test('R1 nominative derivation for placeholders: safe endings only', () => {
  const t = 'Dzwoniłem do Anny Kowalskiej i Piotra Nowaka, potem do Marka Kaczmarka.';
  const s = new Session(1);
  s.apply(t, spansOf(t, [['Anny Kowalskiej', 'OSOBA'], ['Piotra Nowaka', 'OSOBA'], ['Marka Kaczmarka', 'OSOBA']]), 'remove');
  assert.equal(s.restore('[OSOBA_1], [OSOBA_2], [OSOBA_3]'), 'Anna Kowalska, Piotr Nowak, Marka Kaczmarka');
});

test('R2 restore keeps the capital of the answer', () => {
  const t = 'od firmy medicover';
  const s = new Session(1);
  s.apply(t, spansOf(t, [['medicover', 'PLACOWKA']]), 'remove');
  assert.equal(s.restore('[PLACOWKA_1] odpisało.'), 'Medicover odpisało.');
});

test('m2 a lone non-dictionary first name joined by first-name key renders and restores as the first name', () => {
  const t = 'Oksana Shevchenko - księgowa. Oksana prześle faktury. Jerzy Baran zalega; adres Barana znamy.';
  const s = new Session(3);
  const { parts } = s.apply(t, spansOf(t, [['Oksana Shevchenko', 'OSOBA'], ['Oksana', 'OSOBA', 1], ['Jerzy Baran', 'OSOBA'], ['Barana', 'OSOBA']]), 'replace');
  const [full, lone, jb, barana] = parts.filter((p) => p.span).map((p) => p.text);
  const f = FAKE_PEOPLE.find((p) => full === `${p.first.nom} ${p.last.nom}`);
  assert.ok(f, full);
  assert.equal(f.gender, 'f', 'a non-dictionary first name in -a reads as feminine');
  assert.equal(lone, f.first.nom);
  const m = FAKE_PEOPLE.find((p) => jb === `${p.first.nom} ${p.last.nom}`);
  assert.equal(barana, m.last.gen);
  assert.equal(s.restore(`${f.first.nom} pisze. Dom ${m.last.gen}.`), 'Oksana pisze. Dom Barana.');
});

test('m3 no fake surname shares a stem with a capitalised word of the texts', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const s = new Session(seed);
    const t = 'Kancelaria Kubiak, Walczaka i Pawlakowi. Sprawę prowadzi Jan Nowak.';
    const { safe } = s.apply(t, spansOf(t, [['Jan Nowak', 'OSOBA']]), 'replace');
    assert.ok(!/Kubiak|Walczak|Pawlak/.test(safe.slice(safe.indexOf('prowadzi'))), `seed ${seed}: ${safe}`);
  }
});

test('a declined bare surname never joins a woman with the undeclined form of it', () => {
  const t = 'Tomasz Wójcik i jego żona Agnieszka Wójcik. Dzwonili w sprawie Wójcika. Pani Wójcik też.';
  const s = new Session(1);
  const { safe } = s.apply(t, spansOf(t, [['Tomasz Wójcik', 'OSOBA'], ['Agnieszka Wójcik', 'OSOBA'], ['Wójcika', 'OSOBA'], ['Pani Wójcik', 'OSOBA']]), 'remove');
  assert.equal(safe, '[OSOBA_1] i jego żona [OSOBA_2]. Dzwonili w sprawie [OSOBA_1]. [OSOBA_2] też.');
});

test('a bare genitive surname after only oblique mentions is still a genitive', () => {
  const t = 'Zwolnienie Tomasza Wójcika. Przekaż Wójcikowi. Żona Agnieszka Wójcik.';
  const s = new Session(1);
  s.apply(t, spansOf(t, [['Tomasza Wójcika', 'OSOBA'], ['Wójcikowi', 'OSOBA'], ['Agnieszka Wójcik', 'OSOBA']]), 'remove');
  const t2 = 'Dzwonili w sprawie Wójcika.';
  const { parts } = s.apply(t2, spansOf(t2, [['Wójcika', 'OSOBA']]), 'replace');
  const sur = parts.find((p) => p.span).text;
  const e = s.entities[0];
  assert.equal(sur, e.fake.last.gen);
  assert.equal(s.restore('[OSOBA_1] i Pan [OSOBA_1]'), 'Tomasz Wójcik i Pan Wójcik');
  assert.equal(s.restore(`Bez ${e.fake.last.gen}.`), 'Bez Wójcika.');
});

test('R1 a fake form in a case never seen restores the nominative, not another case', () => {
  const t = 'Zwolnienie Tomasza Wójcika.';
  const s = new Session(1);
  const { safe } = s.apply(t, spansOf(t, [['Tomasza Wójcika', 'OSOBA']]), 'replace');
  const f = FAKE_PEOPLE.find((p) => safe.includes(`${p.first.gen} ${p.last.gen}`));
  assert.equal(s.restore(`Rozmawiałem z ${f.first.ins} ${f.last.ins}.`), 'Rozmawiałem z Tomasz Wójcik.');
  assert.equal(s.restore(`Bez ${f.first.gen} ${f.last.gen}.`), 'Bez Tomasza Wójcika.');
});

// ─── Re-review N2, N4 ───
test('N2 derived nominative from the instrumental; never a derived first name with an underived surname', () => {
  const t = 'Rozmawiałem z Janem Nowakiem i z Anną Zarębą. Potem z Andrzejem Mazurem i Karolem Dudkiem.';
  const s = new Session(1);
  s.apply(t, spansOf(t, [['Janem Nowakiem', 'OSOBA'], ['Anną Zarębą', 'OSOBA'], ['Andrzejem Mazurem', 'OSOBA'], ['Karolem Dudkiem', 'OSOBA']]), 'remove');
  assert.equal(s.restore('[OSOBA_1] zadzwoni. Pani [OSOBA_2] też.'), 'Jan Nowak zadzwoni. Pani Anna Zaręba też.');
  assert.equal(s.restore('[OSOBA_3]'), 'Andrzej Mazur');
  assert.equal(s.restore('[OSOBA_4]'), 'Karolem Dudkiem'); // mobile e: not derivable safely, whole first-seen form
  const t2 = 'Spotkanie z Oksaną Shevchenko.';
  const s2 = new Session(1);
  s2.apply(t2, spansOf(t2, [['Oksaną Shevchenko', 'OSOBA']]), 'remove');
  assert.equal(s2.restore('[OSOBA_1]'), 'Oksaną Shevchenko');
});

test('N4 capitalisation on restore is per word and only for an all-lower-case original', () => {
  const t = 'Mariusz Kowalczyk i jan nowak.';
  const s = new Session(1);
  const { safe, parts } = s.apply(t, spansOf(t, [['Mariusz Kowalczyk', 'OSOBA'], ['jan nowak', 'OSOBA']]), 'replace');
  assert.equal(s.restore(safe), 'Mariusz Kowalczyk i Jan Nowak.');
  const [, second] = parts.filter((p) => p.span).map((p) => p.text);
  assert.equal(s.restore(`${second}.`), 'Jan Nowak.');
  assert.equal(s.restore('[OSOBA_1] i [OSOBA_2]'), 'Mariusz Kowalczyk i Jan Nowak');
  const a = 'adres: ul. długa 5';
  const s2 = new Session(1);
  s2.apply(a, spansOf(a, [['ul. długa 5', 'ADRES']]), 'remove');
  assert.equal(s2.restore('[ADRES_1]'), 'ul. Długa 5');
  assert.equal(s2.restore('[adres_1]'), 'ul. długa 5');
});
