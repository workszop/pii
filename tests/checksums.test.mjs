import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPesel, isNip, isRegon, isIban, isIdCard, isPassport, isLuhn, fakeLike, mulberry32,
} from '../js/checksums.js';

test('valid values pass', () => {
  assert.ok(isPesel('44051401359'));
  assert.ok(isNip('5260250274'));
  assert.ok(isNip('526-025-02-74'));
  assert.ok(isRegon('123456785'));
  assert.ok(isIban('PL61 1090 1014 0000 0712 1981 2874'));
  assert.ok(isIban('61 1090 1014 0000 0712 1981 2874'));
  assert.ok(isIban('61109010140000071219812874'));
  assert.ok(isIdCard('ABA300000'));
  assert.ok(isIdCard('ABA 300000'));
  assert.ok(isPassport('AB3000000'));
  assert.ok(isLuhn('4111 1111 1111 1111'));
});

test('invalid values fail', () => {
  assert.ok(!isPesel('85051412345'));
  assert.ok(!isPesel('4405140135'));
  // NIP 7811234567: checksum computed here, not assumed
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const d = '7811234567'.split('').map(Number);
  const sum = w.reduce((a, x, i) => a + x * d[i], 0);
  assert.notEqual(sum % 11, d[9]);
  assert.ok(!isNip('7811234567'));
  assert.ok(!isRegon('123456780'));
  assert.ok(!isIban('PL61 1090 1014 0000 0712 1981 2875'));
  assert.ok(!isIdCard('ABA400000'));
  assert.ok(!isPassport('AB4000000'));
  assert.ok(!isLuhn('4111 1111 1111 1112'));
});

test('14-digit REGON', () => {
  const rng = mulberry32(3);
  const f = fakeLike('REGON', '12345678512347', rng);
  assert.equal(f.length, 14);
  assert.ok(isRegon(f));
  assert.ok(isRegon('12345678512347'));
  assert.ok(!isRegon('12345678512340'));
});

test('mulberry32 is deterministic and in [0,1)', () => {
  const a = mulberry32(7), b = mulberry32(7);
  for (let i = 0; i < 20; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test('fakeLike keeps layout and yields valid checksums', () => {
  const rng = mulberry32(42);
  for (let i = 0; i < 30; i++) {
    const p = fakeLike('PESEL', '44051401359', rng);
    assert.match(p, /^\d{11}$/);
    assert.notEqual(p, '44051401359');
    assert.ok(isPesel(p));

    const iban = fakeLike('IBAN', 'PL61 1090 1014 0000 0712 1981 2874', rng);
    assert.match(iban, /^PL\d\d( \d{4}){6}$/);
    assert.notEqual(iban, 'PL61 1090 1014 0000 0712 1981 2874');
    assert.ok(isIban(iban));

    const acc = fakeLike('NR_RACHUNKU', '61 1090 1014 0000 0712 1981 2874', rng);
    assert.match(acc, /^\d\d( \d{4}){6}$/);
    assert.ok(isIban(acc));

    const nip = fakeLike('NIP', '526-025-02-74', rng);
    assert.match(nip, /^\d{3}-\d{3}-\d{2}-\d{2}$/);
    assert.notEqual(nip, '526-025-02-74');
    assert.ok(isNip(nip));

    const regon = fakeLike('REGON', '123456785', rng);
    assert.match(regon, /^\d{9}$/);
    assert.notEqual(regon, '123456785');
    assert.ok(isRegon(regon));

    const id = fakeLike('NR_DOWODU', 'ABA 300000', rng);
    assert.match(id, /^[A-Z]{3} \d{6}$/);
    assert.notEqual(id, 'ABA 300000');
    assert.ok(isIdCard(id));

    const pass = fakeLike('NR_PASZPORTU', 'AB3000000', rng);
    assert.match(pass, /^[A-Z]{2}\d{7}$/);
    assert.ok(isPassport(pass));

    const card = fakeLike('NR_KARTY', '4111 1111 1111 1111', rng);
    assert.match(card, /^\d{4} \d{4} \d{4} \d{4}$/);
    assert.notEqual(card, '4111 1111 1111 1111');
    assert.ok(isLuhn(card));
  }
});

test('fakeLike for other labels only randomises digits', () => {
  const rng = mulberry32(5);
  const f = fakeLike('TELEFON', '+48 601 234 567', rng);
  assert.match(f, /^\+\d\d \d{3} \d{3} \d{3}$/);
  const g = fakeLike('EMAIL', 'ab@x.pl', rng);
  assert.equal(g, 'ab@x.pl');
});

test('fakeLike falls back when the shape does not fit the label', () => {
  const rng = mulberry32(9);
  for (const [label, src] of [['PESEL', '440514013590'], ['NIP', '526025027'], ['REGON', '12345'],
    ['IBAN', '61 1090 1014'], ['NR_DOWODU', 'AB 300000'], ['NR_PASZPORTU', 'ABA300000'], ['NR_KARTY', '1234']]) {
    const f = fakeLike(label, src, rng);
    assert.equal(f.length, src.length, label);
    assert.ok(!f.includes('undefined'), label);
    assert.equal(f.replace(/\d/g, '#').replace(/[A-Z]/g, 'L'), src.replace(/\d/g, '#').replace(/[A-Z]/g, 'L'), label);
  }
});

test('fakeLike TELEFON keeps the country code', () => {
  const rng = mulberry32(11);
  for (const src of ['+48 601 234 567', '0048 601 234 567', '(+48) 601 234 567', '+48601234567']) {
    const f = fakeLike('TELEFON', src, rng);
    assert.equal(f.slice(0, src.search(/6/)), src.slice(0, src.search(/6/)));
    assert.equal(f.length, src.length);
  }
  const g = fakeLike('TELEFON', '(61) 855 12 34', rng);
  assert.match(g, /^\(\d\d\) \d{3} \d\d \d\d$/);
});

test('fakePesel always encodes a valid date', () => {
  const rng = mulberry32(21);
  for (const orig of ['44051401359', '44251401359', '44451401359', '44651401359', '44851401359', '44151401359', '44351401359', '44551401359', '44751401359', '44951401359']) {
    for (let i = 0; i < 50; i++) {
      const p = fakeLike('PESEL', orig, rng);
      assert.ok(isPesel(p));
      const tens = Number(p[2]), month = (tens % 2) * 10 + Number(p[3]), day = Number(p.slice(4, 6));
      assert.ok(month >= 1 && month <= 12, p);
      assert.ok(day >= 1 && day <= 28, p);
    }
  }
});

test('lowercase document letters validate', () => {
  assert.ok(isIdCard('aba300000'));
  assert.ok(isPassport('ab3000000'));
});
