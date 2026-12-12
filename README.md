# Scriptorium

Program do czytania i analizy tekstu Biblii: przekłady, tekst grecki i hebrajski z analizą morfologiczną, słowniki i komentarze. Zbudowany w Tauri 2 (Rust) z interfejsem w React i TypeScript, dane trzyma w bazie SQLite.

## Wymagania

- Node.js 20 i npm.
- Rust (wersja stable).
- Biblioteki systemowe, których wymaga Tauri 2 na danym systemie (lista: https://v2.tauri.app/start/prerequisites/).
- Python 3, jeśli bazę podstawową budujemy samodzielnie.

## Baza podstawowa

Instalator zawiera plik `src-tauri/resources/biblia_base.db`. Tego pliku nie ma w repozytorium, bo jest duży, a część tekstów ma licencje, które nie pozwalają go publikować. Bez niego `npm run tauri build` kończy się błędem `resource path 'resources/biblia_base.db' doesn't exist`.

Plik można pobrać z wydania (Release) o tagu `data`, jeśli repozytorium takie wydanie ma, albo zbudować skryptami z folderu `tools/`. Kolejność jest taka: `build_db.py` (teksty i analiza), potem `build_dicts.py` (słowniki), opcjonalnie `build_comments.py` (komentarze) i na końcu `make_base_db.py`, który zostawia w bazie tylko wybrane przekłady. Skrypty mają domyślne ścieżki z dysku autora (`D:\projekty\...`), więc trzeba podawać własne przez `--src`, `--db` i `--out`. Opis źródeł i opcji jest na początku każdego skryptu.

```
python tools/build_db.py --src ZRODLA --out biblia.db
python tools/build_dicts.py --db biblia.db --dodson ZRODLA/dodson.csv
python tools/make_base_db.py --db biblia.db --out src-tauri/resources/biblia_base.db --keep OSHB,SBLGNT,LXX --no-restricted
```

Przekłady oznaczone w skryptach jako prywatne (np. eksporty z BibleWorks) trafiają do bazy podstawowej tylko wtedy, gdy wskaże się je w `--keep`. Taki instalator nadaje się wyłącznie do własnego użytku.

## Uruchamianie i budowanie

```
npm ci
npm run tauri dev
npm run tauri build
```

W trybie `dev` program używa bazy wskazanej w zmiennej środowiskowej `SCRIPTORIUM_DB`, jeśli jest ustawiona. W przeciwnym razie kopiuje bazę podstawową do folderu danych programu, tak samo jak wersja zainstalowana.

## GitHub Actions

Workflow „Build macOS” uruchamia się ręcznie (zakładka Actions). Pobiera `biblia_base.db` z wydania `data` w tym samym repozytorium. Jeśli plik jest w innym, publicznym repozytorium, można je wskazać zmienną repozytorium `BASE_DB_REPO` (Settings, Secrets and variables, Actions, Variables), np. `wlasciciel/Scriptorium`.

## Identyfikator programu w tym forku

Fork używa identyfikatora `io.github.agnieszkachr.scriptorium` zamiast `com.xmjwr.biblia-studio`. Od identyfikatora zależy folder danych programu, więc fork i oryginał zainstalowane na jednym komputerze nie korzystają już z tej samej bazy i ustawień. Tej zmiany nie należy przenosić do oryginalnego repozytorium.
