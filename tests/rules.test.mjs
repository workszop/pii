import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRules } from '../js/rules.js';

const pick = (text, label) => detectRules(text).filter((s) => s.label === label);

test('empty string gives no spans', () => {
  assert.deepEqual(detectRules(''), []);
});

test('one span per item in a mixed sentence', () => {
  const text = 'PESEL 44051401359, tel. 601 234 567, +48 61 855 12 34, jan.kowalski@example.com, 60-822 Poznań, https://example.com/a?b=1, 192.168.1.10';
  const spans = detectRules(text);
  const got = spans.map((s) => [s.label, text.slice(s.start, s.end)]);
  assert.deepEqual(got, [
    ['PESEL', '44051401359'],
    ['TELEFON', '601 234 567'],
    ['TELEFON', '+48 61 855 12 34'],
    ['EMAIL', 'jan.kowalski@example.com'],
    ['KOD_POCZTOWY', '60-822'],
    ['URL', 'https://example.com/a?b=1'],
    ['IP', '192.168.1.10'],
  ]);
  for (const s of spans) {
    assert.equal(s.source, 'rule');
    assert.equal(s.score, 1.0);
  }
});

test('invalid PESEL is flagged with score 0.6', () => {
  const s = detectRules('PESEL 85051412345');
  assert.equal(s.length, 1);
  assert.equal(s[0].label, 'PESEL');
  assert.equal(s[0].score, 0.6);
});

test('26-digit account is one IBAN span', () => {
  for (const t of ['61109010140000071219812874', '61 1090 1014 0000 0712 1981 2874', 'PL61 1090 1014 0000 0712 1981 2874']) {
    const s = detectRules('konto ' + t + ' koniec');
    assert.equal(s.length, 1, t);
    assert.equal(s[0].label, 'IBAN');
    assert.equal(('konto ' + t).slice(s[0].start, s[0].end), t);
    assert.equal(s[0].score, 1.0);
  }
  const bad = detectRules('PL61 1090 1014 0000 0712 1981 2875');
  assert.equal(bad.length, 1);
  assert.equal(bad[0].score, 0.6);
});

test('numbers in prose are ignored', () => {
  assert.deepEqual(detectRules('w 2025 roku zapłacił 14 350 zł'), []);
});

test('NIP: valid checksum or keyword', () => {
  assert.equal(pick('NIP 5260250274', 'NIP')[0].score, 1.0);
  assert.equal(pick('firma 526-025-02-74', 'NIP')[0].score, 1.0);
  assert.deepEqual(detectRules('numer 7811234567'), []);
  const s = pick('NIP: 7811234567', 'NIP');
  assert.equal(s.length, 1);
  assert.equal(s[0].score, 0.6);
});

test('9 digits: REGON only after the keyword, else phone', () => {
  const r = detectRules('REGON 123456785');
  assert.equal(r[0].label, 'REGON');
  assert.equal(r[0].score, 1.0);
  assert.equal(detectRules('regon: 123456780')[0].score, 0.6);
  assert.equal(detectRules('zadzwoń 601234567')[0].label, 'TELEFON');
  assert.equal(detectRules('0048 601 234 567')[0].label, 'TELEFON');
});

test('14 digits with valid REGON checksum is REGON', () => {
  const s = detectRules('numer 12345678512347 ok');
  assert.equal(s.length, 1);
  assert.equal(s[0].label, 'REGON');
});

test('phone is never taken from inside a longer digit run', () => {
  assert.deepEqual(pick('1234567890123', 'TELEFON'), []);
});

test('documents and card', () => {
  assert.equal(pick('dowód ABA300000', 'NR_DOWODU')[0].score, 1.0);
  assert.equal(pick('ABA 300000', 'NR_DOWODU').length, 1);
  assert.equal(pick('dowód ABA400000', 'NR_DOWODU')[0].score, 0.6);
  assert.deepEqual(pick('USD 100000', 'NR_DOWODU'), []);
  assert.equal(pick('paszport AB3000000', 'NR_PASZPORTU')[0].score, 1.0);
  const t = 'karta 4111 1111 1111 1111.';
  const c = pick(t, 'NR_KARTY');
  assert.equal(t.slice(c[0].start, c[0].end), '4111 1111 1111 1111');
});

test('URL excludes trailing punctuation; IP octets are bounded', () => {
  const t = 'zob. https://example.com/x.';
  const u = pick(t, 'URL')[0];
  assert.equal(t.slice(u.start, u.end), 'https://example.com/x');
  assert.deepEqual(pick('300.1.1.1', 'IP'), []);
});

test('result is sorted and non-overlapping', () => {
  const spans = detectRules('a@b.pl 601 234 567 PESEL 44051401359 NIP 526-025-02-74 60-822');
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i].start >= spans[i - 1].end);
});

const only = (text, label, value, score) => {
  const s = detectRules(text);
  assert.equal(s.length, 1, text + ' -> ' + JSON.stringify(s));
  assert.equal(s[0].label, label, text);
  assert.equal(text.slice(s[0].start, s[0].end), value, text);
  if (score !== undefined) assert.equal(s[0].score, score, text);
};

test('card: failed Luhn is 0.6, expiry/CVV after the card is allowed, Amex', () => {
  only('karta 4111 1111 1111 1112', 'NR_KARTY', '4111 1111 1111 1112', 0.6);
  only('karta 4111111111111112', 'NR_KARTY', '4111111111111112', 0.6);
  only('karta 4111 1111 1111 1111 12/26', 'NR_KARTY', '4111 1111 1111 1111', 1.0);
  // m1: the CVV after its keyword is now its own span.
  assert.deepEqual(detectRules('karta 4111-1111-1111-1111 CVV 123').map((s) => [s.label, s.score]), [['NR_KARTY', 1.0], ['CVV', 1.0]]);
  only('amex 3782 822463 10005', 'NR_KARTY', '3782 822463 10005', 1.0);
});

test('an invalid IBAN is not split into a card', () => {
  only('PL61 1090 1014 0000 0712 1981 2875', 'IBAN', 'PL61 1090 1014 0000 0712 1981 2875', 0.6);
  only('pl61 1090 1014 0000 0712 1981 2874', 'IBAN', 'pl61 1090 1014 0000 0712 1981 2874', 1.0);
});

test('documents match case-insensitively; keyword gate is case-insensitive', () => {
  only('aba300000', 'NR_DOWODU', 'aba300000', 1.0);
  only('aba 300000', 'NR_DOWODU', 'aba 300000', 1.0);
  only('ab3000000', 'NR_PASZPORTU', 'ab3000000', 1.0);
  only('DOWÓD aba400000', 'NR_DOWODU', 'aba400000', 0.6);
  only('w dowodzie ABA400000', 'NR_DOWODU', 'ABA400000', 0.6);
  only('Dowodu: ABA400000', 'NR_DOWODU', 'ABA400000', 0.6);
  only('PASZPORT ab4000000', 'NR_PASZPORTU', 'ab4000000', 0.6);
  only('paszportu AB4000000', 'NR_PASZPORTU', 'AB4000000', 0.6);
  assert.deepEqual(detectRules('ABA400000'), []);
});

test('NIP with spaces', () => {
  only('NIP 526 025 02 74', 'NIP', '526 025 02 74', 1.0);
  only('firma 526 025 02 74', 'NIP', '526 025 02 74', 1.0);
  only('NIP 781 123 45 67', 'NIP', '781 123 45 67', 0.6);
  assert.deepEqual(detectRules('numer 781 123 45 67'), []);
});

test('phone formats', () => {
  only('tel. (61) 855 12 34', 'TELEFON', '(61) 855 12 34');
  only('tel. 61 8551234', 'TELEFON', '61 8551234');
  only('tel. (+48) 601 234 567', 'TELEFON', '(+48) 601 234 567');
  only('tel. +48601234567', 'TELEFON', '+48601234567');
  only('tel. 48601234567', 'TELEFON', '48601234567');
  only('44051401359', 'PESEL', '44051401359', 1.0);
  only('48601234567', 'PESEL', '48601234567');
});

// ─── Final fix wave: addresses and keyword-gated rules ───
const labelled = (text) => detectRules(text).map((s) => [s.label, text.slice(s.start, s.end)]);

test('ADRES: street prefix + capitalised words + house number', () => {
  assert.deepEqual(pick('z przychodni przy ul. Grunwaldzkiej 182 w Poznaniu.', 'ADRES').map((s) => s.score), [1.0]);
  const cases = [
    ['przy ul. Grunwaldzkiej 182 w Poznaniu', 'ul. Grunwaldzkiej 182'],
    ['adres: ul. 25 Czerwca 14/3, Radom', 'ul. 25 Czerwca 14/3'],
    ['zam. w Łodzi przy al. Kościuszki 93 m. 12, 90-436 Łódź', 'al. Kościuszki 93 m. 12'],
    ['Gdynia, ul. Świętojańska 45/7, 81-391 Gdynia', 'ul. Świętojańska 45/7'],
    ['mieszka przy ulicy Jana Pawła II 5a.', 'ulicy Jana Pawła II 5a'],
    ['os. Kosmonautów 12', 'os. Kosmonautów 12'],
    ['pl. Wolności 1', 'pl. Wolności 1'],
    ['na adres Barana: ul. Długa 5, 05-800 Pruszków', 'ul. Długa 5'],
  ];
  for (const [text, want] of cases) {
    assert.deepEqual(pick(text, 'ADRES').map((s) => text.slice(s.start, s.end)), [want], text);
  }
});

test('ADRES: przy/na + adjective street name + number', () => {
  const t = 'na budowie przy Marszałkowskiej 140 skradziono auto';
  assert.deepEqual(pick(t, 'ADRES').map((s) => t.slice(s.start, s.end)), ['Marszałkowskiej 140']);
  const t2 = 'spotkanie na Piotrkowskiej 3a/2';
  assert.deepEqual(pick(t2, 'ADRES').map((s) => t2.slice(s.start, s.end)), ['Piotrkowskiej 3a/2']);
  assert.deepEqual(pick('ul. Słoneczna bez numeru', 'ADRES'), []);
  assert.deepEqual(pick('przy Kowalskim 5 razy', 'ADRES'), []);
  assert.deepEqual(pick('na sali 3', 'ADRES'), []);
});

test('CVV, card expiry and birth date after a keyword', () => {
  assert.deepEqual(labelled('karta (ważna do 08/28, CVV 471)'), [['NR_KARTY', '08/28'], ['CVV', '471']]);
  assert.deepEqual(labelled('kod CVC: 1234.'), [['CVV', '1234']]);
  assert.deepEqual(labelled('córka Zuzia (ur. 14.03.2019)'), [['DATA_URODZENIA', '14.03.2019']]);
  assert.deepEqual(labelled('urodzony 14 maja 1985 r. w Radomiu'), [['DATA_URODZENIA', '14 maja 1985']]);
  assert.deepEqual(labelled('Data urodzenia: 1.02.1990'), [['DATA_URODZENIA', '1.02.1990']]);
  assert.deepEqual(labelled('wizyta 14.03.2019 oraz 471 sztuk'), []);
});
