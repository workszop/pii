// ─── Category groups ───
export const GROUPS = [
  { id: 'osoby', name: 'Osoby', labels: ['OSOBA'], defaultOn: true },
  { id: 'adresy', name: 'Adresy', labels: ['ADRES', 'MIEJSCOWOSC', 'KOD_POCZTOWY', 'GEO'], defaultOn: true },
  { id: 'kontakt', name: 'Kontakt', labels: ['EMAIL', 'TELEFON', 'URL', 'IP'], defaultOn: true },
  { id: 'identyfikatory', name: 'Identyfikatory', labels: ['PESEL', 'NIP', 'REGON', 'NR_DOWODU', 'NR_PASZPORTU', 'NR_PRAWA_JAZDY', 'NPWZ'], defaultOn: true },
  { id: 'finanse', name: 'Rachunki i karty', labels: ['IBAN', 'NR_RACHUNKU', 'NR_KARTY', 'CVV'], defaultOn: true },
  { id: 'dokumenty', name: 'Numery dokumentów', labels: ['NR_POLISY', 'NR_SZKODY', 'NR_UMOWY', 'NR_KW', 'NR_DOKUMENTACJI'], defaultOn: true },
  { id: 'pojazdy', name: 'Pojazdy', labels: ['NR_REJESTRACYJNY', 'VIN'], defaultOn: true },
  { id: 'urodzenie', name: 'Data urodzenia', labels: ['DATA_URODZENIA'], defaultOn: true },
  { id: 'organizacje', name: 'Placówki', labels: ['PLACOWKA'], defaultOn: true },
  { id: 'zdrowie', name: 'Dane zdrowotne', labels: ['DANE_ZDROWOTNE'], defaultOn: true },
  { id: 'inne', name: 'Inne', labels: ['INNE'], defaultOn: true },
  { id: 'kontekst', name: 'Kwoty, wiek, leki, rozpoznania', labels: ['KWOTA', 'DOCHOD', 'WIEK', 'PLEC', 'LEK', 'ICD10', 'ROZPOZNANIE'], defaultOn: false },
];

const LABEL_TO_GROUP = new Map(GROUPS.flatMap((g) => g.labels.map((l) => [l, g.id])));

export function groupOf(label) {
  return LABEL_TO_GROUP.get(label) || 'inne';
}

export function defaultEnabled() {
  return new Set(GROUPS.filter((g) => g.defaultOn).map((g) => g.id));
}
