// Checksum validators and checksum-preserving fake generators for Polish identifiers.

const digitsOf = (s) => String(s).replace(/[\s-]/g, '');
const weighted = (digits, weights) => weights.reduce((a, w, i) => a + w * Number(digits[i]), 0);
const letterValue = (c) => c.charCodeAt(0) - 55; // A=10 ... Z=35

export function isPesel(s) {
  const d = String(s);
  if (!/^\d{11}$/.test(d)) return false;
  const sum = weighted(d, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]);
  return (10 - (sum % 10)) % 10 === Number(d[10]);
}

const nipCheck = (d9) => weighted(d9, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11;

export function isNip(s) {
  const d = digitsOf(s);
  if (!/^\d{10}$/.test(d)) return false;
  const c = nipCheck(d);
  return c !== 10 && c === Number(d[9]);
}

const REGON9 = [8, 9, 2, 3, 4, 5, 6, 7];
const REGON14 = [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8];
const regonCheck = (d, w) => (weighted(d, w) % 11) % 10;

export function isRegon(s) {
  const d = String(s);
  if (/^\d{9}$/.test(d)) return regonCheck(d, REGON9) === Number(d[8]);
  if (/^\d{14}$/.test(d)) {
    return regonCheck(d, REGON9) === Number(d[8]) && regonCheck(d, REGON14) === Number(d[13]);
  }
  return false;
}

function mod97(numeric) {
  let r = 0;
  for (const ch of numeric) r = (r * 10 + Number(ch)) % 97;
  return r;
}

const ibanCheckDigits = (bban) => String(98 - mod97(bban + '252100')).padStart(2, '0');

export function isIban(s) {
  const d = String(s).replace(/\s/g, '').replace(/^PL/i, '');
  if (!/^\d{26}$/.test(d)) return false;
  return ibanCheckDigits(d.slice(2)) === d.slice(0, 2);
}

// ID card: 3 letters + 6 digits, check digit is the first digit.
export function isIdCard(s) {
  const d = String(s).replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{3}\d{6}$/.test(d)) return false;
  return idSum(d, [7, 3, 1, 9, 7, 3, 1, 7, 3]) % 10 === 0;
}

// Passport: 2 letters + 7 digits, check digit is the first digit.
export function isPassport(s) {
  const d = String(s).replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{7}$/.test(d)) return false;
  return idSum(d, [7, 3, 9, 1, 7, 3, 1, 7, 3]) % 10 === 0;
}

function idSum(d, weights) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    const v = /[A-Z]/.test(d[i]) ? letterValue(d[i]) : Number(d[i]);
    sum += weights[i] * v;
  }
  return sum;
}

export function isLuhn(s) {
  const d = digitsOf(s);
  if (!/^\d{13,19}$/.test(d)) return false;
  return luhnSum(d) % 10 === 0;
}

function luhnSum(d) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let v = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) { v *= 2; if (v > 9) v -= 9; }
    sum += v;
  }
  return sum;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const randInt = (rng, n) => Math.floor(rng() * n);
const randDigit = (rng) => String(randInt(rng, 10));
const randLetter = (rng) => String.fromCharCode(65 + randInt(rng, 26));

// Rewrites the digit characters of `s` (in order) with `digits`, keeping all other characters.
function pourDigits(s, digits) {
  let i = 0;
  return s.replace(/\d/g, () => digits[i++]);
}

// Same for letters, optionally skipping a fixed prefix.
function pourLetters(s, letters) {
  let i = 0;
  return s.replace(/[A-Za-z]/g, () => letters[i++]);
}

function fakePesel(digits, rng) {
  const d = digits.split('');
  const tens = d[2]; // keeps century encoding
  // odd tens digit means month 10-12 (ones 0-2), even means month 01-09 (ones 1-9), in every century
  const monthOnes = Number(tens) % 2 === 1 ? randInt(rng, 3) : 1 + randInt(rng, 9);
  const day = 1 + randInt(rng, 28);
  const out = [randDigit(rng), randDigit(rng), tens, String(monthOnes), String(Math.floor(day / 10)), String(day % 10)];
  for (let i = 6; i < 10; i++) out.push(randDigit(rng));
  const sum = weighted(out, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]);
  out.push(String((10 - (sum % 10)) % 10));
  return out.join('');
}

function fakeNip(rng) {
  for (;;) {
    let d = String(1 + randInt(rng, 9));
    for (let i = 1; i < 9; i++) d += randDigit(rng);
    const c = nipCheck(d);
    if (c !== 10) return d + c;
  }
}

function fakeRegon(len, rng) {
  let d = '';
  for (let i = 0; i < 8; i++) d += randDigit(rng);
  d += regonCheck(d, REGON9);
  if (len === 9) return d;
  for (let i = 0; i < 4; i++) d += randDigit(rng);
  return d + regonCheck(d, REGON14);
}

function fakeIbanDigits(rng) {
  let bban = '';
  for (let i = 0; i < 24; i++) bban += randDigit(rng);
  return ibanCheckDigits(bban) + bban;
}

function fakeCardDigits(first, len, rng) {
  let d = first;
  while (d.length < len - 1) d += randDigit(rng);
  const partial = luhnSum(d + '0');
  return d + String((10 - (partial % 10)) % 10);
}

function fakeDoc(nLetters, rng) {
  const letters = Array.from({ length: nLetters }, () => randLetter(rng));
  const weights = nLetters === 3 ? [7, 3, 1, 9, 7, 3, 1, 7, 3] : [7, 3, 9, 1, 7, 3, 1, 7, 3];
  const rest = Array.from({ length: 5 + (nLetters === 2 ? 1 : 0) }, () => randDigit(rng));
  const checkPos = nLetters; // check digit follows the letters
  const base = [...letters, '0', ...rest];
  const sum = idSum(base.join(''), weights);
  const w = weights[checkPos];
  let c = 0;
  while ((sum + w * c) % 10 !== 0) c++;
  return { letters, digits: [String(c), ...rest].join('') };
}

export function fakeLike(label, original, rng) {
  const src = String(original);
  const digits = src.replace(/\D/g, '');
  const letters = src.replace(/[^A-Za-z]/g, '');
  const fits = fitsShape(label, digits.length, letters.length);
  for (let attempt = 0; attempt < 20; attempt++) {
    const out = fits ? generate(label, src, digits, rng) : randomiseDigits(label, src, rng);
    if (out !== src) return out;
  }
  return fits ? generate(label, src, digits, rng) : randomiseDigits(label, src, rng);
}

// Does the original have the digit/letter counts the label's checksum generator expects?
function fitsShape(label, nDigits, nLetters) {
  switch (label) {
    case 'PESEL': return nDigits === 11;
    case 'NIP': return nDigits === 10;
    case 'REGON': return nDigits === 9 || nDigits === 14;
    case 'IBAN':
    case 'NR_RACHUNKU': return nDigits === 26;
    case 'NR_KARTY': return nDigits >= 13 && nDigits <= 19;
    case 'NR_DOWODU': return nLetters === 3 && nDigits === 6;
    case 'NR_PASZPORTU': return nLetters === 2 && nDigits === 7;
    default: return false; // labels without a checksum just get random digits
  }
}

function randomiseDigits(label, src, rng) {
  let keep = '';
  if (label === 'TELEFON') {
    const m = src.match(/^\(?(?:\+|00)48\)?[ -]?/); // country code stays, national digits change
    if (m) keep = m[0];
  }
  return keep + src.slice(keep.length).replace(/\d/g, () => randDigit(rng));
}

function generate(label, src, digits, rng) {
  switch (label) {
    case 'PESEL':
      return pourDigits(src, fakePesel(digits, rng));
    case 'NIP':
      return pourDigits(src, fakeNip(rng));
    case 'REGON':
      return pourDigits(src, fakeRegon(digits.length === 14 ? 14 : 9, rng));
    case 'IBAN':
    case 'NR_RACHUNKU':
      return pourDigits(src, fakeIbanDigits(rng));
    case 'NR_KARTY':
      return pourDigits(src, fakeCardDigits(digits[0], digits.length, rng));
    default: { // NR_DOWODU, NR_PASZPORTU
      const { letters, digits: dg } = fakeDoc(label === 'NR_DOWODU' ? 3 : 2, rng);
      return pourDigits(pourLetters(src, letters), dg);
    }
  }
}
