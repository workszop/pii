import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSpans } from '../js/merge.js';
import { detectRules } from '../js/rules.js';
import { GROUPS, groupOf, defaultEnabled } from '../js/categories.js';

const T = 'Jan Kowalski mieszka w Poznaniu. Pan Kowalski zadzwonił do Anny Nowak.';
const sp = (text, sub, label, source, score, from = 0) => {
  const start = text.indexOf(sub, from);
  return { start, end: start + sub.length, label, source, score };
};
const texts = (text, spans) => spans.map((s) => `${s.label}:${text.slice(s.start, s.end)}`);

test('categories: groups, groupOf, defaults', () => {
  assert.equal(GROUPS.length, 12);
  assert.equal(groupOf('PESEL'), 'identyfikatory');
  assert.equal(groupOf('NIEZNANY'), 'inne');
  const d = defaultEnabled();
  assert.ok(d.has('osoby') && !d.has('kontekst'));
});

test('extends a lone first name and propagates surnames', () => {
  const model = [sp(T, 'Jan', 'OSOBA', 'model', 0.9), sp(T, 'Anny Nowak', 'OSOBA', 'model', 0.9)];
  const r = mergeSpans(T, { rules: [], model, manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(texts(T, r), ['OSOBA:Jan Kowalski', 'OSOBA:Kowalski', 'OSOBA:Anny Nowak']);
  assert.equal(r[1].source, 'model');
  assert.equal(r[1].score, 0.5);
});

test('rule beats model; weak rule loses to confident model', () => {
  const t = 'numer 44051401359 koniec';
  const a = sp(t, '44051401359', 'PESEL', 'rule', 1.0);
  const b = { ...a, label: 'TELEFON', source: 'model', score: 0.8 };
  const r = mergeSpans(t, { rules: [a], model: [b], manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(r.map((s) => s.label), ['PESEL']);
  const r2 = mergeSpans(t, { rules: [{ ...a, score: 0.6 }], model: [{ ...b, label: 'NR_RACHUNKU', score: 0.95 }], manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(r2.map((s) => s.label), ['NR_RACHUNKU']);
});

test('removed drops only the overlapping propagated span', () => {
  const model = [sp(T, 'Jan', 'OSOBA', 'model', 0.9), sp(T, 'Anny Nowak', 'OSOBA', 'model', 0.9)];
  const second = T.indexOf('Kowalski', 20);
  const r = mergeSpans(T, { rules: [], model, manual: [], removed: [{ start: second, end: second + 8 }] }, defaultEnabled());
  assert.deepEqual(texts(T, r), ['OSOBA:Jan Kowalski', 'OSOBA:Anny Nowak']);
});

test('removed applies to a rule span', () => {
  const t = 'numer 44051401359 koniec';
  const a = sp(t, '44051401359', 'PESEL', 'rule', 1.0);
  const r = mergeSpans(t, { rules: [a], model: [], manual: [], removed: [{ start: a.start + 2, end: a.start + 3 }] }, defaultEnabled());
  assert.deepEqual(r, []);
});

test('category filter: KWOTA needs kontekst; manual survives empty enabled', () => {
  const t = 'kwota 500 zł';
  const k = sp(t, '500 zł', 'KWOTA', 'model', 0.9);
  const run = (en, manual = []) => mergeSpans(t, { rules: [], model: [k], manual, removed: [] }, en);
  assert.deepEqual(run(defaultEnabled()), []);
  assert.equal(run(new Set([...defaultEnabled(), 'kontekst'])).length, 1);
  const m = sp(t, 'kwota', 'INNE', 'manual', 1);
  assert.deepEqual(run(new Set(), [m]), [m]);
});

test('empty inputs', () => {
  assert.deepEqual(mergeSpans('', { rules: [], model: [], manual: [], removed: [] }, new Set()), []);
  assert.deepEqual(mergeSpans('abc', {}, defaultEnabled()), []);
});

test('touching model spans of different labels are both kept', () => {
  const t = 'ul. Długa 5 00-001 Warszawa';
  const a = { start: 0, end: 11, label: 'ADRES', source: 'model', score: 0.9 };
  const b = { start: 11, end: 17, label: 'KOD_POCZTOWY', source: 'model', score: 0.9 };
  const r = mergeSpans(t, { rules: [], model: [a, b], manual: [], removed: [] }, defaultEnabled());
  assert.equal(r.length, 2);
});

test('manual inside a rule span wins and the rule span is dropped whole', () => {
  const t = 'numer 44051401359 koniec';
  const a = sp(t, '44051401359', 'PESEL', 'rule', 1.0);
  const m = { start: a.start + 2, end: a.start + 5, label: 'INNE', source: 'manual', score: 1 };
  const r = mergeSpans(t, { rules: [a], model: [], manual: [m], removed: [] }, defaultEnabled());
  assert.deepEqual(r, [m]);
});

test('propagation uses whole-word stems, skips first names of full persons', () => {
  const t = 'Jan Kowalski był. Janusz Kowalskiego nie znał. Jana nie ma. Kowalskim.';
  const model = [sp(t, 'Jan Kowalski', 'OSOBA', 'model', 0.9)];
  const r = mergeSpans(t, { rules: [], model, manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(texts(t, r), ['OSOBA:Jan Kowalski', 'OSOBA:Kowalskiego', 'OSOBA:Kowalskim']);
});

test('adjacent propagated words merge; lone first name propagates when not extended', () => {
  const t = 'Pisze Kowalski Nowak. Potem Kowalskiego Nowaka. Ania.';
  const model = [sp(t, 'Kowalski Nowak', 'OSOBA', 'model', 0.9)];
  const r = mergeSpans(t, { rules: [], model, manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(texts(t, r), ['OSOBA:Kowalski Nowak', 'OSOBA:Kowalskiego Nowaka']);
  const t2 = 'Ania poszła. Potem Anią się zajęto.';
  const r2 = mergeSpans(t2, { rules: [], model: [sp(t2, 'Ania', 'OSOBA', 'model', 0.9)], manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(texts(t2, r2), ['OSOBA:Ania', 'OSOBA:Anią']);
});

test('removing one occurrence does not unmask its propagated twins', () => {
  const model = [sp(T, 'Jan', 'OSOBA', 'model', 0.9), sp(T, 'Anny Nowak', 'OSOBA', 'model', 0.9)];
  const r = mergeSpans(T, { rules: [], model, manual: [], removed: [{ start: 0, end: 12 }] }, defaultEnabled());
  assert.deepEqual(texts(T, r), ['OSOBA:Kowalski', 'OSOBA:Anny Nowak']);
});

test('extendPersons does not extend over a removed range', () => {
  const k = T.indexOf('Kowalski');
  const r = mergeSpans(T, { rules: [], model: [sp(T, 'Jan', 'OSOBA', 'model', 0.9)], manual: [], removed: [{ start: k, end: k + 8 }] }, defaultEnabled());
  assert.deepEqual(texts(T, r.filter((s) => s.start < 20)), ['OSOBA:Jan']);
});

test('same-label overlap becomes a union; different groups drop the loser whole', () => {
  const t = 'Anny Nowak Piotr';
  const a = { start: 0, end: 10, label: 'OSOBA', source: 'model', score: 0.9 };
  const b = { start: 5, end: 16, label: 'OSOBA', source: 'model', score: 0.8 };
  const r = mergeSpans(t, { rules: [], model: [a, b], manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(texts(t, r), ['OSOBA:Anny Nowak Piotr']);
  const c = { start: 5, end: 16, label: 'ADRES', source: 'model', score: 0.8 };
  const r2 = mergeSpans(t, { rules: [], model: [a, c], manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(r2.map((s) => s.label), ['OSOBA']);
  assert.equal(r2[0].end, 10);
});

test('unticking a category does not reveal a losing label underneath', () => {
  const t = 'numer 44051401359 koniec';
  const a = sp(t, '44051401359', 'PESEL', 'rule', 1.0);
  const b = { ...a, label: 'KWOTA', source: 'model', score: 0.8 };
  const r = mergeSpans(t, { rules: [a], model: [b], manual: [], removed: [] }, new Set(['kontekst']));
  assert.deepEqual(r, []);
});

test('a span bridging two same-group spans merges them into one union', () => {
  const t = 'aaaaabbbbbccccc';
  const mk = (start, end, score) => ({ start, end, label: 'OSOBA', source: 'model', score });
  const r = mergeSpans(t, { rules: [], model: [mk(0, 5, 0.9), mk(10, 15, 0.9), mk(3, 12, 0.7)], manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(r.map((s) => [s.start, s.end]), [[0, 15]]);
});

test('manual spans never grow; overlapping same-group model span is trimmed', () => {
  const t = 'aaaaabbbbbccccc';
  const m = { start: 5, end: 10, label: 'INNE', source: 'manual', score: 1 };
  const x = { start: 0, end: 15, label: 'INNE', source: 'model', score: 0.9 };
  const r = mergeSpans(t, { rules: [], model: [x], manual: [m], removed: [] }, defaultEnabled());
  assert.deepEqual(r.map((s) => [s.start, s.end, s.source]), [[0, 5, 'model'], [5, 10, 'manual'], [10, 15, 'model']]);
  const y = { ...x, start: 5, end: 8 };
  assert.deepEqual(mergeSpans(t, { rules: [], model: [y], manual: [m], removed: [] }, defaultEnabled()), [m]);
});

test('union takes the label of the longest span (postcode inside address)', () => {
  const t = 'Mieszka: Słowackiego 17 m. 4, 60-822 Poznań.';
  const addr = sp(t, 'Słowackiego 17 m. 4, 60-822 Poznań', 'ADRES', 'model', 0.9);
  const code = sp(t, '60-822', 'KOD_POCZTOWY', 'rule', 1.0);
  const r = mergeSpans(t, { rules: [code], model: [addr], manual: [], removed: [] }, defaultEnabled());
  assert.equal(r.length, 1);
  assert.equal(r[0].label, 'ADRES');
  assert.equal(r[0].source, 'rule');
  assert.deepEqual([r[0].start, r[0].end], [addr.start, addr.end]);
});

test('rule PESEL containing or equal to a model TELEFON stays PESEL; rule TELEFON stays', () => {
  const t = 'nr 44051401359 oraz 601 234 567 koniec';
  const p = sp(t, '44051401359', 'PESEL', 'rule', 1.0);
  const inner = { start: p.start + 1, end: p.end, label: 'TELEFON', source: 'model', score: 0.8 };
  for (const m of [inner, { ...p, label: 'TELEFON', source: 'model', score: 0.8 }]) {
    const r = mergeSpans(t, { rules: [p], model: [m], manual: [], removed: [] }, defaultEnabled());
    assert.deepEqual(r.map((s) => s.label), ['PESEL']);
  }
  const tel = sp(t, '601 234 567', 'TELEFON', 'rule', 1.0);
  const r = mergeSpans(t, { rules: [tel], model: [], manual: [], removed: [] }, defaultEnabled());
  assert.deepEqual(r.map((s) => s.label), ['TELEFON']);
});

// ─── Final fix wave ───
test('bridges two ADRES or DATA_URODZENIA spans separated by at most two words on one line', () => {
  const t = 'przy ul. Grunwaldzkiej 182 w Poznaniu';
  const r = mergeSpans(t, { model: [sp(t, 'ul', 'ADRES', 'model', 0.9), sp(t, '182', 'ADRES', 'model', 0.9)] }, defaultEnabled());
  assert.deepEqual(texts(t, r), ['ADRES:ul. Grunwaldzkiej 182']);
  const d = 'urodzona 14 maja 1985 w Radomiu';
  const r2 = mergeSpans(d, { model: [sp(d, '14', 'DATA_URODZENIA', 'model', 0.9), sp(d, '1985', 'DATA_URODZENIA', 'model', 0.9)] }, defaultEnabled());
  assert.deepEqual(texts(d, r2), ['DATA_URODZENIA:14 maja 1985']);
  // not over three words, a line break, or another group's span
  const u = 'ul. Jedna dwie trzy 5';
  assert.equal(mergeSpans(u, { model: [sp(u, 'ul', 'ADRES', 'model', 0.9), sp(u, '5', 'ADRES', 'model', 0.9)] }, defaultEnabled()).length, 2);
  const v = 'ul.\nGrunwaldzka 5';
  assert.equal(mergeSpans(v, { model: [sp(v, 'ul', 'ADRES', 'model', 0.9), sp(v, '5', 'ADRES', 'model', 0.9)] }, defaultEnabled()).length, 2);
  const w = 'ul. Jan Nowak 5';
  const r3 = mergeSpans(w, { model: [sp(w, 'ul', 'ADRES', 'model', 0.9), sp(w, 'Jan Nowak', 'OSOBA', 'model', 0.9), sp(w, '5', 'ADRES', 'model', 0.9)] }, defaultEnabled());
  assert.equal(r3.length, 3);
  // a removed range in the gap stops the bridge
  const r4 = mergeSpans(t, { model: [sp(t, 'ul', 'ADRES', 'model', 0.9), sp(t, '182', 'ADRES', 'model', 0.9)], removed: [sp(t, 'Grunwaldzkiej', 'X')] }, defaultEnabled());
  assert.deepEqual(texts(t, r4), ['ADRES:ul', 'ADRES:182']);
});

test('partnership words are never a person', () => {
  const t = 'kancelaria Kubiak i Wspólnicy';
  const r = mergeSpans(t, { model: [sp(t, 'Kubiak', 'OSOBA', 'model', 0.9), sp(t, 'Wspólnicy', 'OSOBA', 'model', 0.9)] }, defaultEnabled());
  assert.deepEqual(texts(t, r), ['OSOBA:Kubiak']);
});

// ─── Re-review N1 ───
test('N1 complete addresses are never bridged; fragments still are', () => {
  const t = 'przeprowadził się z ul. Długiej 5 na ul. Krótką 7 w Radomiu. Lokale do wyboru: ul. Polna 3 lub ul. Leśna 9.';
  const r = mergeSpans(t, { rules: detectRules(t) }, defaultEnabled());
  assert.deepEqual(texts(t, r.filter((s) => s.label === 'ADRES')),
    ['ADRES:ul. Długiej 5', 'ADRES:ul. Krótką 7', 'ADRES:ul. Polna 3', 'ADRES:ul. Leśna 9']);
  // fragments, also when the model gives the complete addresses as two pieces each
  const m = mergeSpans(t, { model: [sp(t, 'ul. Długiej 5', 'ADRES', 'model', 0.9), sp(t, 'ul. Krótką 7', 'ADRES', 'model', 0.9),
    sp(t, 'ul. Polna 3', 'ADRES', 'model', 0.9), sp(t, 'ul. Leśna 9', 'ADRES', 'model', 0.9)] }, defaultEnabled());
  assert.equal(m.length, 4);
  // never across sentence punctuation, even for fragments
  const u = 'Mieszka przy ul. Długiej: 5 pokoi.';
  assert.equal(mergeSpans(u, { model: [sp(u, 'ul. Długiej', 'ADRES', 'model', 0.9), sp(u, '5', 'ADRES', 'model', 0.9)] }, defaultEnabled()).length, 2);
  const g = 'przy ul. Grunwaldzkiej 182 w Poznaniu';
  assert.deepEqual(texts(g, mergeSpans(g, { model: [sp(g, 'ul', 'ADRES', 'model', 0.9), sp(g, '182', 'ADRES', 'model', 0.9)] }, defaultEnabled())),
    ['ADRES:ul. Grunwaldzkiej 182']);
  const d = 'urodzona 14 maja 1985 w Radomiu';
  assert.deepEqual(texts(d, mergeSpans(d, { model: [sp(d, '14', 'DATA_URODZENIA', 'model', 0.9), sp(d, '1985', 'DATA_URODZENIA', 'model', 0.9)] }, defaultEnabled())),
    ['DATA_URODZENIA:14 maja 1985']);
  const three = 'Dzieci ur. 14.03.2019, 01.02.2018 i 5 czerwca 2017 r.';
  const dates = [sp(three, '14.03.2019', 'DATA_URODZENIA', 'model', 0.9), sp(three, '01.02.2018', 'DATA_URODZENIA', 'model', 0.9),
    sp(three, '5 czerwca 2017', 'DATA_URODZENIA', 'model', 0.9)];
  assert.equal(mergeSpans(three, { model: dates }, defaultEnabled()).length, 3);
});
