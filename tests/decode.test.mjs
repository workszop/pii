import test from 'node:test';
import assert from 'node:assert/strict';
import { alignTokens, splitSentences, packChunks, decodeSpans } from '../js/decode.js';

const sub = (text, ranges) => ranges.map(r => text.slice(r.start, r.end));

test('alignTokens maps sub-word pieces to ranges', () => {
  const text = 'Szanowni Państwo, w';
  const pieces = ['', ' S', 'zan', 'ow', 'ni', ' Pa', 'ństwo', ',', ' w'];
  assert.deepEqual(sub(text, alignTokens(text, pieces)),
    ['', 'S', 'zan', 'ow', 'ni', 'Pa', 'ństwo', ',', 'w']);
});

test('alignTokens gives a zero-length range to an unmatched piece', () => {
  const r = alignTokens('abc', ['ab', 'zzz', 'c']);
  assert.equal(r[1].start, r[1].end);
  assert.equal(r[1].start, 2);
  assert.deepEqual(r[2], { start: 2, end: 3 });
});

test('alignTokens finds a piece within 24 characters ahead', () => {
  const text = 'ab   ###   cd';
  assert.deepEqual(sub(text, alignTokens(text, ['ab', 'cd'])), ['ab', 'cd']);
});

test('splitSentences handles abbreviations and blank lines', () => {
  const text = 'Mieszkam przy ul. Słowackiego 17 m. 4. Dzwonię jutro.\n\nPozdrawiam';
  const s = splitSentences(text);
  assert.equal(s.length, 3);
  assert.equal(text.slice(0, s[0].end), 'Mieszkam przy ul. Słowackiego 17 m. 4.');
  assert.equal(s[0].start, 0);
  assert.equal(s[0].end, s[1].start);
  assert.equal(s[1].end, s[2].start);
  assert.equal(s[2].end, text.length);
  assert.equal(text.slice(s[2].start).trim(), 'Pozdrawiam');
});

test('splitSentences splits on ! and ? before an uppercase letter only', () => {
  const s = splitSentences('Co to? Nie wiem! tak dalej. Dobrze');
  assert.deepEqual(sub('Co to? Nie wiem! tak dalej. Dobrze', s).map(x => x.trim()),
    ['Co to?', 'Nie wiem! tak dalej.', 'Dobrze']);
});

test('splitSentences of empty text is empty', () => {
  assert.deepEqual(splitSentences(''), []);
});

test('packChunks packs sentences greedily', () => {
  const sents = [{ start: 0, end: 200 }, { start: 200, end: 400 }, { start: 400, end: 600 }];
  const chunks = packChunks(sents, (a, b) => b - a, 480, '');
  assert.deepEqual(chunks, [{ start: 0, end: 400 }, { start: 400, end: 600 }]);
});

test('packChunks hard-splits an oversize sentence at whitespace', () => {
  const text = Array.from({ length: 100 }, () => 'abcdefghi').join(' ');
  assert.equal(text.length, 999);
  const chunks = packChunks([{ start: 0, end: text.length }], (a, b) => b - a, 480, text);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].start, 0);
  assert.equal(chunks[2].end, text.length);
  chunks.forEach((c, i) => {
    assert.ok(c.end - c.start < 480);
    if (i) assert.equal(c.start, chunks[i - 1].end);
    if (i < chunks.length - 1) assert.equal(text[c.end], ' ');
  });
});

const TEXT = 'Rozmawiał z Katarzyną Lewandowską w Luboniu.';
const tok = (needle, label, score, from = 0) => {
  const start = TEXT.indexOf(needle, from);
  return { start, end: start + needle.length, label, score };
};

test('decodeSpans merges person family and expands to words', () => {
  const preds = [
    tok('Katar', 'OSOBA', 0.68),
    tok('zyną', 'LEKARZ', 0.48),
    tok('Lewandowską', 'LEKARZ', 0.48),
    tok('Luboni', 'MIEJSCOWOSC', 0.99),
    tok('u', 'O', 0.9, TEXT.indexOf('Luboniu') + 6),
  ];
  const spans = decodeSpans(TEXT, preds);
  assert.deepEqual(spans.map(s => [s.label, TEXT.slice(s.start, s.end), s.source]), [
    ['OSOBA', 'Katarzyną Lewandowską', 'model'],
    ['MIEJSCOWOSC', 'Luboniu', 'model'],
  ]);
});

test('decodeSpans applies label thresholds', () => {
  const t = 'Kowalski 12345678901';
  const run = (label, score, needle) => {
    const start = t.indexOf(needle);
    return decodeSpans(t, [{ start, end: start + needle.length, label, score }]);
  };
  assert.deepEqual(run('NAZWISKO', 0.44, 'Kowalski'), []);
  assert.equal(run('NAZWISKO', 0.45, 'Kowalski')[0].label, 'OSOBA');
  assert.deepEqual(run('PESEL', 0.70, '12345678901'), []);
  assert.equal(run('PESEL', 0.80, '12345678901')[0].label, 'PESEL');
});

test('decodeSpans returns [] for empty text or preds', () => {
  assert.deepEqual(decodeSpans('', []), []);
  assert.deepEqual(decodeSpans('abc', []), []);
  assert.deepEqual(decodeSpans('', [{ start: 0, end: 0, label: 'PESEL', score: 1 }]), []);
});

test('decodeSpans expands a run ending mid-word on both sides', () => {
  const t = 'Pan Kowalskiego tu';
  const spans = decodeSpans(t, [{ start: 6, end: 10, label: 'OSOBA', score: 0.9 }]);
  assert.equal(spans.length, 1);
  assert.equal(t.slice(spans[0].start, spans[0].end), 'Kowalskiego');
});

test('decodeSpans keeps inner hyphens inside a word', () => {
  const t = 'Anna Nowak-Kowalska poszła';
  const spans = decodeSpans(t, [{ start: 5, end: 9, label: 'NAZWISKO', score: 0.9 }]);
  assert.equal(t.slice(spans[0].start, spans[0].end), 'Nowak-Kowalska');
});

test('decodeSpans ignores zero-length tokens', () => {
  const t = 'Jan Nowak';
  const spans = decodeSpans(t, [
    { start: 0, end: 0, label: 'PESEL', score: 0.99 },
    { start: 4, end: 9, label: 'OSOBA', score: 0.9 },
  ]);
  assert.equal(spans.length, 1);
  assert.equal(spans[0].label, 'OSOBA');
});

test('decodeSpans resolves overlap in favour of the higher score', () => {
  const t = 'abcdefgh ijkl mnop';
  const spans = decodeSpans(t, [
    { start: 4, end: 11, label: 'ADRES', score: 0.8 },
    { start: 12, end: 16, label: 'NIP', score: 0.95 },
  ]);
  assert.deepEqual(spans.map(s => [s.label, t.slice(s.start, s.end)]), [
    ['ADRES', 'abcdefgh'],
    ['NIP', 'ijkl mnop'],
  ]);
});

test('packChunks requires the source text', () => {
  assert.throws(() => packChunks([{ start: 0, end: 1 }], () => 1, 480), TypeError);
});

test('packChunks splits a whitespace-free word by characters', () => {
  const text = 'x'.repeat(1000);
  const chunks = packChunks([{ start: 0, end: 1000 }], (a, b) => b - a, 480, text);
  assert.equal(chunks[0].start, 0);
  assert.equal(chunks.at(-1).end, 1000);
  chunks.forEach((c, i) => {
    assert.ok(c.end > c.start && c.end - c.start < 480);
    if (i) assert.equal(c.start, chunks[i - 1].end);
  });
});

test('decodeSpans keeps head and tail of a lower run split by a higher one', () => {
  const t = 'Jan Kowalski Nowak x';
  const spans = decodeSpans(t, [
    { start: 0, end: 7, label: 'OSOBA', score: 0.6 },
    { start: 7, end: 9, label: 'ADRES', score: 0.95 },
    { start: 9, end: 18, label: 'OSOBA', score: 0.6 },
  ]);
  assert.deepEqual(spans.map(s => [s.label, t.slice(s.start, s.end)]),
    [['OSOBA', 'Jan'], ['ADRES', 'Kowalski'], ['OSOBA', 'Nowak']]);
});

test('decodeSpans never returns spans with edge whitespace', () => {
  const t = 'ab cd ef';
  for (const s of decodeSpans(t, [{ start: 0, end: 8, label: 'OSOBA', score: 0.9 }])) {
    assert.equal(t.slice(s.start, s.end), t.slice(s.start, s.end).trim());
  }
});

test('decodeSpans treats U+2019 as an inner apostrophe', () => {
  const t = 'O\u2019Brien tu';
  const spans = decodeSpans(t, [{ start: 0, end: 3, label: 'OSOBA', score: 0.9 }]);
  assert.equal(t.slice(spans[0].start, spans[0].end), 'O\u2019Brien');
});

test('splitSentences splits at a blank line after an abbreviation', () => {
  assert.equal(splitSentences('tel.\n\nJan').length, 2);
});

test('alignTokens does not search beyond the lookahead window', () => {
  const text = 'ab' + ' '.repeat(30) + '#' + ' '.repeat(30) + 'cd';
  const r = alignTokens(text, ['ab', 'cd']);
  assert.equal(r[1].start, r[1].end);
});

// ─── Final fix wave: bridging and number tokens ───
// Token preds from [substring, label, score, alt label, alt score] (each substring found after the previous one).
function predsOf(text, items) {
  let from = 0;
  return items.map(([sub, label, score, altLabel, altScore]) => {
    const start = text.indexOf(sub, from);
    if (start < 0) throw new Error(`${sub} not found`);
    from = start + sub.length;
    const p = { start, end: start + sub.length, label, score };
    if (altLabel) p.alt = { label: altLabel, score: altScore };
    return p;
  });
}
const decoded = (text, preds) => decodeSpans(text, preds).map((s) => `${s.label}:${text.slice(s.start, s.end)}`);

test('decodeSpans bridges two same-label runs over words whose top-2 has the label', () => {
  const t = 'z przychodni przy ul. Grunwaldzkiej 182 w Poznaniu';
  const preds = predsOf(t, [['ul', 'ADRES', 0.9], ['.', 'O', 0.6, 'ADRES', 0.35], ['Grunwaldzkiej', 'O', 0.55, 'ADRES', 0.4], ['182', 'ADRES', 0.85]]);
  assert.deepEqual(decoded(t, preds), ['ADRES:ul. Grunwaldzkiej 182']);
  // too weak a second choice: no bridge
  const weak = predsOf(t, [['ul', 'ADRES', 0.9], ['Grunwaldzkiej', 'O', 0.9, 'ADRES', 0.1], ['182', 'ADRES', 0.85]]);
  assert.deepEqual(decoded(t, weak), ['ADRES:ul', 'ADRES:182']);
  // birth date: "maja" between "14" and "1985"
  const d = 'urodzony 14 maja 1985 w Radomiu';
  assert.deepEqual(decoded(d, predsOf(d, [['14', 'DATA_URODZENIA', 0.9], ['maja', 'O', 0.5, 'DATA_URODZENIA', 0.45], ['1985', 'DATA_URODZENIA', 0.9]])),
    ['DATA_URODZENIA:14 maja 1985']);
});

test('decodeSpans does not bridge over a line break or more than two words', () => {
  const t = 'ul.\nGrunwaldzkiej 182';
  assert.deepEqual(decoded(t, predsOf(t, [['ul', 'ADRES', 0.9], ['Grunwaldzkiej', 'O', 0.5, 'ADRES', 0.45], ['182', 'ADRES', 0.9]])), ['ADRES:ul', 'ADRES:182']);
  const u = 'ul pierwsze drugie trzecie 182';
  const p = predsOf(u, [['ul', 'ADRES', 0.9], ['pierwsze', 'O', 0.5, 'ADRES', 0.4], ['drugie', 'O', 0.5, 'ADRES', 0.4], ['trzecie', 'O', 0.5, 'ADRES', 0.4], ['182', 'ADRES', 0.9]]);
  assert.deepEqual(decoded(u, p), ['ADRES:ul', 'ADRES:182']);
  // two people separated by a comma only are never joined
  const v = 'Anna, Piotr';
  assert.deepEqual(decoded(v, predsOf(v, [['Anna', 'OSOBA', 0.9], [',', 'O', 0.9], ['Piotr', 'OSOBA', 0.9]])), ['OSOBA:Anna', 'OSOBA:Piotr']);
});

test('decodeSpans expands number-type labels to the whole token', () => {
  const t = 'nr zgłoszenia RK/2026/118834). Dalej';
  assert.deepEqual(decoded(t, predsOf(t, [['2026', 'NR_SZKODY', 0.9]])), ['NR_SZKODY:RK/2026/118834']);
  const d = 'ur. 14.03.2019.';
  assert.deepEqual(decoded(d, predsOf(d, [['03', 'DATA_URODZENIA', 0.9]])), ['DATA_URODZENIA:14.03.2019']);
  const n = 'umowa UM/2025/0417, zawarta';
  assert.deepEqual(decoded(n, predsOf(n, [['UM', 'NR_UMOWY', 0.9], ['0417', 'NR_UMOWY', 0.9]])), ['NR_UMOWY:UM/2025/0417']);
  // other labels are not expanded past punctuation
  const o = 'Jan/Anna';
  assert.deepEqual(decoded(o, predsOf(o, [['Jan', 'OSOBA', 0.9]])), ['OSOBA:Jan']);
});

test('N1 decodeSpans never bridges two complete addresses or across sentence punctuation', () => {
  const t = 'z ul. Długiej 5 na ul. Krótką 7';
  const p = predsOf(t, [['ul', 'ADRES', 0.9], ['.', 'ADRES', 0.9], ['Długiej', 'ADRES', 0.9], ['5', 'ADRES', 0.9], ['na', 'O', 0.5, 'ADRES', 0.45],
    ['ul', 'ADRES', 0.9], ['.', 'ADRES', 0.9], ['Krótką', 'ADRES', 0.9], ['7', 'ADRES', 0.9]]);
  assert.deepEqual(decoded(t, p), ['ADRES:ul. Długiej 5', 'ADRES:ul. Krótką 7']);
  const u = 'Jan; Kowalski';
  assert.deepEqual(decoded(u, predsOf(u, [['Jan', 'OSOBA', 0.9], [';', 'O', 0.9], ['Kowalski', 'OSOBA', 0.9]])), ['OSOBA:Jan', 'OSOBA:Kowalski']);
  const v = 'ur. 14.03.2019 oraz 01.02.2018';
  assert.deepEqual(decoded(v, predsOf(v, [['14.03.2019', 'DATA_URODZENIA', 0.9], ['oraz', 'O', 0.5, 'DATA_URODZENIA', 0.4], ['01.02.2018', 'DATA_URODZENIA', 0.9]])),
    ['DATA_URODZENIA:14.03.2019', 'DATA_URODZENIA:01.02.2018']);
});
