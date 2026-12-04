# Filtr danych osobowych

Aplikacja w przeglądarce, która przed wysłaniem tekstu do ChatGPT lub Claude ukrywa dane osobowe, a potem wstawia je z powrotem do odpowiedzi modelu.

1. Wklejasz tekst. Dane osobowe wykrywają reguły z sumami kontrolnymi (PESEL, NIP, REGON, IBAN, dowód, karta), lista imion i model PIItier działający lokalnie w przeglądarce.
2. Dostajesz wersję bezpieczną: dane zastąpione znacznikami (przełącznik „Znaczniki”, np. `[OSOBA_1]`) albo wymyślonymi, ale realistycznymi danymi (przełącznik „Fikcyjne dane”).
3. Odpowiedź modelu wklejasz z powrotem, a aplikacja przywraca w niej prawdziwe dane.

Tekst nie opuszcza karty przeglądarki: nie jest nigdzie wysyłany ani zapisywany.

## Dwa sposoby uruchomienia

- **Lokalnie** (`python3 serve.py`): model leży na dysku w `models/`, strona nie wykonuje żadnych zapytań poza `127.0.0.1`.
- **Z hostingu statycznego** (GitHub Pages): przy pierwszej wizycie przeglądarka pobiera model (ok. 310 MB) z `huggingface.co` (repozytorium `emgiezet/piitier`, przypięta wersja) i zapisuje go w swojej pamięci podręcznej; kolejne wizyty startują w kilka sekund. To jedyny ruch sieciowy poza samą stroną, wyłącznie pobieranie. Plik `coi-serviceworker.js` (MIT) włącza izolację cross-origin, dzięki której model liczy na kilku wątkach.

## Uruchomienie

```bash
bash scripts/setup.sh      # pobiera model (ok. 300 MB) i bibliotekę transformers.js
python3 serve.py           # serwer lokalny na porcie 8930
```

Potem otwórz http://127.0.0.1:8930/

Jeśli masz już pliki modelu na dysku, wskaż katalog zmienną `PII_MODEL_CACHE` (bez niej skrypt pobiera model z Hugging Face).

### Dlaczego nie działa z `file://`

Model działa w wątkach WebAssembly, a te wymagają nagłówków izolacji (`Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy`), które wysyła `serve.py`. Przeglądarka nie ładuje też modułów ES ani workera z `file://`. Dlatego aplikację trzeba otwierać przez lokalny serwer.

## Testy

```bash
node --test tests/*.test.mjs                        # testy jednostkowe
python3 serve.py 8930 &                             # serwer dla testu w przeglądarce
node tests/e2e/app-probe.mjs http://127.0.0.1:8930/ # test całego ekranu w Chrome bez okna
```

Uwaga: `node --test tests/` (sam katalog) nie znajduje plików `.mjs`, podaj wzorzec jak wyżej.

## Znane ograniczenia

- Wykrywanie nie jest doskonałe. Zawsze przejrzyj zaznaczenia, zanim skopiujesz tekst.
- Nazwy firm i placówek bez formy prawnej (np. „Medicover” zamiast „Medicover Sp. z o.o.”) oraz nietypowe imiona i nazwiska obcojęzyczne mogą zostać pominięte. Zaznacz je ręcznie: aplikacja zapamięta je i znajdzie w kolejnych tekstach tej sesji.
- Kategoria „Kwoty, wiek, leki, rozpoznania” jest domyślnie wyłączona: kwoty, wiek i rozpoznania zostają w tekście, dopóki jej nie włączysz.
- Przywrócona odpowiedź wymaga przeczytania: znacznik nie niesie przypadka, więc imię i nazwisko wraca zwykle w mianowniku („przekaż Tomasz Wójcik”). Miejsca, których nie udało się przywrócić, są zaznaczone na czerwono.
- Mapowanie prawdziwych danych na zastępniki istnieje tylko w otwartej karcie. Po jej zamknięciu albo kliknięciu „Nowa sesja” odpowiedzi nie da się już przywrócić.
- Pule danych zastępczych są skończone: 32 osoby (16 mężczyzn, 16 kobiet), 14 miejscowości i 14 ulic. Gdy się wyczerpią, aplikacja wstawia znacznik, np. `[OSOBA_17]`.
