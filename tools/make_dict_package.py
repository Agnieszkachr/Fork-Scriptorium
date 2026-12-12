#!/usr/bin/env python3
"""
Scriptorium - tworzy paczkę słownika (.scrdict), którą użytkownik dodaje w programie:
zakładka "Słowniki i komentarze" -> "Dodaj słownik z pliku…".

Dwa sposoby:

1) Wyciągnięcie słownika, który już jest w bazie roboczej (np. BDB w skrócie, wycięty z instalatora):
   python make_dict_package.py --db D:\\projekty\\Biblia_data\\biblia.db --code bdb --out D:\\projekty\\paczki

2) Z pliku CSV. Rozpoznawany jest też polski Strong (przecinki, kolumny "Nr Stronga", "Znaczenie (PL)"...).
   Inny CSV (średniki; pierwsza kolumna "strong", potem "html" albo "gloss" i "definition"):
   python make_dict_package.py --csv moj_slownik.csv --code moj --name "Mój słownik" --lang pl --scope G ^
        --license "CC BY 4.0" --credit "Autor" --url https://... --out D:\\projekty\\paczki

   scope: G (grecki), H (hebrajski), GH (oba). Numery Stronga w postaci G26, H1254 (albo samo 26 - wtedy
   dopisywana jest litera z --scope).
   --restricted oznacza słownik o ograniczonej licencji (w programie dostanie ostrzeżenie).
"""
import argparse, csv, gzip, html, json, os, sqlite3


def esc(s):
    return html.escape(s or "", quote=False)


def from_db(a):
    db = sqlite3.connect(a.db)
    r = db.execute("SELECT code,name,lang,scope,license,credit,url,restricted,note FROM dicts WHERE code=?", (a.code,)).fetchone()
    if not r:
        raise SystemExit("Brak słownika '%s' w bazie (sprawdź: SELECT code FROM dicts)." % a.code)
    d = dict(zip("code name lang scope license credit url restricted note".split(), r))
    entries = [[s, h] for s, h in db.execute("SELECT strong, html FROM dict_entries WHERE dict=? ORDER BY strong", (a.code,))]
    return d, entries


def polish_body(row):
    """Hasło z polskiego CSV (hebrajski albo grecki Strong)."""
    meaning = (row.get("Znaczenie (PL)") or "").strip()
    if not meaning:
        return None
    body = f'<div class="lx d0 head"><b>{esc(meaning)}</b></div>'
    meta = " · ".join(x for x in ((row.get("Część mowy") or "").strip(), (row.get("Pochodzenie") or "").strip()) if x)
    if meta:
        body += f'<div class="lx d0 small">{esc(meta)}</div>'
    note = (row.get("Uwagi") or "").strip()
    if note:
        body += f'<div class="lx d0 small">{esc(note)}</div>'
    bt = (row.get("Przekład BT (do uzupełnienia)") or "").strip()
    if bt:
        body += f'<div class="lx d0">Przekład BT: {esc(bt)}</div>'
    return body


def from_csv(a):
    if not (a.name and a.scope):
        raise SystemExit("Dla CSV podaj --name i --scope.")
    entries = []
    for path in a.csv:
        with open(path, encoding="utf-8-sig", newline="") as f:
            head = f.readline()
            f.seek(0)
            if "Nr Stronga" in head:          # polski Strong: przecinki, kolumny po polsku (hebrajski lub grecki)
                n0 = len(entries)
                for row in csv.DictReader(f):
                    key = (row.get("Nr Stronga") or "").strip()
                    body = polish_body(row) if key else None
                    if body:
                        entries.append([key, body])
                print(f"  {os.path.basename(path)}: {len(entries) - n0} haseł")
                continue
            for row in csv.DictReader(f, delimiter=";"):
                key = (row.get("strong") or "").strip()
                if not key:
                    continue
                if key.isdigit():
                    key = (a.scope[0]) + str(int(key))
                if row.get("html"):
                    body = row["html"]
                else:
                    gl, df = (row.get("gloss") or "").strip(), (row.get("definition") or "").strip()
                    if not gl and not df:
                        continue
                    body = (f'<div class="lx d0 head"><b>{esc(gl)}</b></div>' if gl else "") + \
                           (f'<div class="lx d0">{esc(df)}</div>' if df else "")
                entries.append([key, body])
    d = dict(code=a.code, name=a.name, lang=a.lang, scope=a.scope, license=a.license or "", credit=a.credit or "",
             url=a.url or "", restricted=1 if a.restricted else 0, note=a.note or "")
    return d, entries


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db")
    ap.add_argument("--csv", nargs="+", help="jeden lub kilka plików CSV (np. hebrajski i grecki Strong razem)")
    ap.add_argument("--code", required=True)
    ap.add_argument("--name")
    ap.add_argument("--lang", default="en")
    ap.add_argument("--scope")
    ap.add_argument("--license")
    ap.add_argument("--credit")
    ap.add_argument("--url")
    ap.add_argument("--note")
    ap.add_argument("--restricted", action="store_true")
    ap.add_argument("--out", default=".")
    a = ap.parse_args()
    if bool(a.db) == bool(a.csv):
        raise SystemExit("Podaj dokładnie jedno: --db albo --csv.")
    d, entries = from_db(a) if a.db else from_csv(a)
    if not entries:
        raise SystemExit("Brak haseł do zapisania.")
    pkg = {"format": 1, "dict": d, "entries": entries}
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, a.code + ".scrdict")
    with gzip.open(path, "wb", compresslevel=9) as f:
        f.write(json.dumps(pkg, ensure_ascii=False).encode("utf-8"))
    print(f"{path}  ({os.path.getsize(path)/1e6:.1f} MB, {len(entries)} haseł)")


if __name__ == "__main__":
    main()
