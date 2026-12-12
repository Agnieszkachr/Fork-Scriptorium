#!/usr/bin/env python3
"""
Scriptorium - słowniki wbudowane w bazę (tabele dicts + dict_entries).

Co robi:
  * tworzy tabele `dicts` (spis słowników) i `dict_entries` (hasła),
  * przenosi do nich to, co już jest w bazie (Strong ang., Abbott-Smith, BDB w skrócie),
  * dodaje słownik Dodsona (z pliku dodson.csv, CC0),
  * opcjonalnie wczytuje polskie hasła Stronga z Twojego pliku CSV (kolumny gloss_pl, definition_pl).

Można uruchamiać wielokrotnie - dane słowników są za każdym razem budowane od nowa.

Przykłady:
  python build_dicts.py --db D:\\projekty\\Biblia_data\\biblia.db --dodson D:\\projekty\\zrodla\\dodson.csv
  python build_dicts.py --db ... --dodson ... --strong-pl D:\\projekty\\strong_greek_do_tlumaczenia.csv
  python build_dicts.py --db ... --dodson ... --strong-pl-heb "D:\\projekty\\Słownik_Stronga_hebrajsko-polski_-_Słownik.csv"
  UWAGA: skrypt buduje słowniki od nowa, więc za każdym razem podawaj wszystkie pliki (--dodson, --strong-pl, --strong-pl-heb).
  python build_dicts.py --db ... --dodson ... --no-restricted      (baza do instalatora: bez BDB w skrócie)
"""
import argparse, csv, html, re, sqlite3, sys

DICTS = [
    # code, name, lang, scope, license, credit, url, restricted, note
    ("strong", "Słownik Stronga (ang.)", "en", "GH",
     "domena publiczna", "Strong's Exhaustive Concordance (1890), oprac. Open Scriptures",
     "https://github.com/openscriptures/strongs", 0, ""),
    ("strong_pl", "Słownik Stronga (pol.)", "pl", "GH",
     "własne tłumaczenie autora programu", "tłumaczenie: ks. Marcin Januszkiewicz (na podstawie Stronga, 1890)",
     "", 0, "Hasła są dodawane stopniowo."),
    ("dodson", "Słownik Dodsona", "en", "G",
     "CC0 / domena publiczna", "Dodson Greek Lexicon (John Jeffrey Dodson)",
     "https://github.com/biblicalhumanities/Dodson-Greek-Lexicon", 0, ""),
    ("abbott", "Abbott-Smith (1922)", "en", "G",
     "CC BY 4.0 (STEPBible / Tyndale House); tekst Abbott-Smitha: domena publiczna",
     "A Manual Greek Lexicon of the New Testament, G. Abbott-Smith; opracowanie TBESG: STEPBible.org, Tyndale House Cambridge",
     "https://github.com/STEPBible/STEPBible-Data", 0, ""),
    ("bdb", "BDB w skrócie", "en", "H",
     "CC BY 4.0 (STEPBible); treść wg Online Bible - wymaga zgody przy dystrybucji",
     "Brown-Driver-Briggs w skrócie (Online Bible), opracowanie TBESH: STEPBible.org, Tyndale House Cambridge",
     "https://github.com/STEPBible/STEPBible-Data", 1,
     "Tylko do użytku prywatnego, dopóki nie ma zgody Online Bible."),
]

def esc(s):
    return html.escape(s or "", quote=False)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--dodson", help="dodson.csv z repozytorium Dodson-Greek-Lexicon")
    ap.add_argument("--strong-pl", help="CSV z polskimi hasłami Stronga (średniki, kolumny strong;...;gloss_pl;definition_pl)")
    ap.add_argument("--strong-pl-heb", help="CSV z hebrajskim Strongiem po polsku (przecinki; kolumny: Nr Stronga, Hebrajski, Transliteracja, Część mowy, Pochodzenie, Znaczenie (PL), Przekład BT)")
    ap.add_argument("--strong-pl-gr", help="CSV z greckim Strongiem po polsku (przecinki; Nr Stronga, Grecki, Transliteracja, Pochodzenie, Znaczenie (PL), Uwagi, ...)")
    ap.add_argument("--no-restricted", action="store_true", help="pomiń słowniki o ograniczonej licencji (do instalatora)")
    a = ap.parse_args()

    db = sqlite3.connect(a.db)
    db.executescript("""
    DROP TABLE IF EXISTS dicts;
    DROP TABLE IF EXISTS dict_entries;
    CREATE TABLE dicts(code TEXT PRIMARY KEY, name TEXT, lang TEXT, scope TEXT, license TEXT,
                       credit TEXT, url TEXT, restricted INTEGER, note TEXT, ord INTEGER);
    CREATE TABLE dict_entries(dict TEXT, strong TEXT, html TEXT, PRIMARY KEY(dict, strong)) WITHOUT ROWID;
    """)

    # 1. Strong (angielski) z tabeli lexicon
    n = 0
    for strong, lemma, translit, gloss, definition in db.execute(
            "SELECT strong, lemma, translit, gloss_en, definition FROM lexicon").fetchall():
        parts = []
        head = " · ".join(x for x in (lemma, translit) if x)
        if head:
            parts.append(f'<div class="lx d0 head"><b>{esc(head)}</b></div>')
        if gloss:
            parts.append(f'<div class="lx d0">{esc(gloss)}</div>')
        if definition:
            parts.append(f'<div class="lx d0 small">{esc(definition)}</div>')
        if parts:
            db.execute("INSERT OR REPLACE INTO dict_entries VALUES('strong',?,?)", (strong, "".join(parts)))
            n += 1
    print(f"Strong (ang.): {n} haseł")

    # 2. Abbott-Smith i BDB z lexicon_full
    n_ab = n_bdb = 0
    try:
        for strong, source, body in db.execute("SELECT strong, source, html FROM lexicon_full").fetchall():
            if source.startswith("Abbott"):
                db.execute("INSERT OR REPLACE INTO dict_entries VALUES('abbott',?,?)", (strong, body)); n_ab += 1
            elif source.startswith("BDB"):
                db.execute("INSERT OR REPLACE INTO dict_entries VALUES('bdb',?,?)", (strong, body)); n_bdb += 1
    except sqlite3.OperationalError:
        print("Uwaga: brak tabeli lexicon_full - pomijam Abbott-Smith i BDB")
    print(f"Abbott-Smith: {n_ab} haseł, BDB w skrócie: {n_bdb} haseł")

    # 3. Dodson
    n_d = 0
    if a.dodson:
        with open(a.dodson, encoding="utf-8-sig", newline="") as f:
            rd = csv.reader(f, delimiter="\t", quotechar='"')
            next(rd)
            for row in rd:
                if len(row) < 5 or not row[0].strip().isdigit():
                    continue
                key = "G" + str(int(row[0]))
                brief, longer = row[3].strip(), row[4].strip()
                body = f'<div class="lx d0 head"><b>{esc(brief)}</b></div>'
                if longer and longer.lower() != brief.lower():
                    body += f'<div class="lx d0">{esc(longer)}</div>'
                db.execute("INSERT OR REPLACE INTO dict_entries VALUES('dodson',?,?)", (key, body)); n_d += 1
    print(f"Dodson: {n_d} haseł")

    # 4. Strong po polsku
    n_pl = 0
    if a.strong_pl:
        with open(a.strong_pl, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f, delimiter=";"):
                gl, df = (r.get("gloss_pl") or "").strip(), (r.get("definition_pl") or "").strip()
                if not gl and not df:
                    continue
                body = ""
                if gl:
                    body += f'<div class="lx d0 head"><b>{esc(gl)}</b></div>'
                if df:
                    body += f'<div class="lx d0">{esc(df)}</div>'
                db.execute("INSERT OR REPLACE INTO dict_entries VALUES('strong_pl',?,?)", (r["strong"].strip(), body)); n_pl += 1
    print(f"Strong (pol.): {n_pl} haseł")

    # 4b. Strong po polsku z plików z kolumnami polskimi (przecinki): hebrajski i/lub grecki
    n_h = 0
    for path in (a.strong_pl_heb, a.strong_pl_gr):
        if not path:
            continue
        with open(path, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                key = (r.get("Nr Stronga") or "").strip()
                meaning = (r.get("Znaczenie (PL)") or "").strip()
                if not key or not meaning:
                    continue
                body = f'<div class="lx d0 head"><b>{esc(meaning)}</b></div>'
                meta = " · ".join(x for x in ((r.get("Część mowy") or "").strip(), (r.get("Pochodzenie") or "").strip()) if x)
                if meta:
                    body += f'<div class="lx d0 small">{esc(meta)}</div>'
                note = (r.get("Uwagi") or "").strip()
                if note:
                    body += f'<div class="lx d0 small">{esc(note)}</div>'
                bt = (r.get("Przekład BT (do uzupełnienia)") or "").strip()
                if bt:
                    body += f'<div class="lx d0">Przekład BT: {esc(bt)}</div>'
                db.execute("INSERT OR REPLACE INTO dict_entries VALUES('strong_pl',?,?)", (key, body))
                db.execute("UPDATE lexicon SET gloss_pl=? WHERE strong=?", (meaning, key))
                n_h += 1
    print(f"Strong po polsku (hebrajski + grecki): {n_h} haseł")

    # 5. Spis słowników
    for i, (code, name, lang, scope, lic, credit, url, restricted, note) in enumerate(DICTS):
        if restricted and a.no_restricted:
            db.execute("DELETE FROM dict_entries WHERE dict=?", (code,))
            continue
        db.execute("INSERT INTO dicts VALUES(?,?,?,?,?,?,?,?,?,?)",
                   (code, name, lang, scope, lic, credit, url, restricted, note, i))
        # podpisy do okna "O programie"
        db.execute("DELETE FROM credits WHERE name=?", (name,))
        db.execute("INSERT INTO credits VALUES(?,?,?)", (f"Słownik: {name} - {credit}", lic, url))
    db.commit()
    db.execute("VACUUM")
    db.close()
    print("Gotowe.")

if __name__ == "__main__":
    main()
