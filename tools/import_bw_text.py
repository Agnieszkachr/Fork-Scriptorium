"""Import zwykłego tekstu (pismo łacińskie / cyrylica) wyeksportowanego z BibleWorks jako RTF.

Dla przekładów polskich, angielskich, włoskich, niemieckich, łacińskich itp. (NIE dla greki i hebrajskiego -
do greki jest import_bw_greek.py).

Przykłady:
    python import_bw_text.py --rtf D:\\projekty\\zrodla\\kjv\\kjv.rtf --code KJV --name "King James Version" --lang en --private
    python import_bw_text.py --rtf a.rtf b.rtf --code NBG --name "Nowa Biblia Gdańska" --lang pl --private

Opcje:
  --code      krótki unikalny skrót przekładu (np. KJV, NBG) - tak będzie widoczny w programie
  --name      pełna nazwa
  --lang      kod języka: pl, en, it, de, la, es, fr, pt, ru, cs ...
  --private   oznacza przekład jako prywatny (zawsze dla modułów BibleWorks z prawami autorskimi)
  --encoding  tylko gdy polskie/obce znaki wyjdą źle (domyślnie dobierane z czcionki pliku: cp1250, cp1251 lub cp1252)
Powtórny import z tym samym --code zastępuje przekład.
"""
import argparse, re, sqlite3
from build_db import search_norm
from add_words import build_words
from extra_books import ensure_book

FONT = re.compile(r"\{\\f(\d+)\\f(?:nil|charset\d+)\s*([^;]+);\}")
VERSE = re.compile(r"\{\\f0 \\fs24\\ltrch\\lang1033 ([^}]*?)\s*\}\{\\f(\d+)\\fs\d+ (.*?)\}\\par", re.S)
REF = re.compile(r"^(\w+)\s+(\d+):(\d+)$")

def guess_encoding(font_name):
    n = font_name.lower()
    if "cyr" in n: return "cp1251"
    if " ce" in n or n.endswith("ce"): return "cp1250"
    if "bwgrk" in n or "bwheb" in n or "bwtrans" in n: return None     # grecka/hebrajska czcionka BibleWorks
    return "cp1252"

def clean(txt, enc):
    txt = re.sub(r"\\'([0-9a-fA-F]{2})", lambda x: bytes([int(x.group(1), 16)]).decode(enc, "replace"), txt)
    txt = re.sub(r"\\u(-?\d+)\??", lambda x: chr(int(x.group(1)) % 65536), txt)
    txt = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", txt)        # pozostałe polecenia RTF (\i, \b, \cf1 ...)
    txt = txt.replace("{", "").replace("}", "")
    return re.sub(r"\s+", " ", txt).strip()

def read(path, forced_enc):
    raw = open(path, "rb").read().decode("latin-1")
    fonts = {int(n): name.strip() for n, name in FONT.findall(raw)}
    out, unsupported = [], set()
    for ref, fnum, text in VERSE.findall(raw):
        m = REF.match(ref.strip())
        if not m: continue
        fname = fonts.get(int(fnum), "")
        enc = forced_enc or guess_encoding(fname)
        if enc is None:
            unsupported.add(fname); continue
        out.append((m.group(1), int(m.group(2)), int(m.group(3)), clean(text, enc)))
    return out, unsupported

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtf", nargs="+", required=True)
    ap.add_argument("--code", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--lang", required=True)
    ap.add_argument("--license", default="Eksport z BibleWorks - tylko użytek prywatny")
    ap.add_argument("--private", action="store_true")
    ap.add_argument("--encoding", default=None)
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()

    db = sqlite3.connect(a.db)
    bid = {bw: i for i, bw in db.execute("SELECT id, bw FROM books")}
    old = db.execute("SELECT id FROM translations WHERE code=?", (a.code,)).fetchone()
    if old:
        tid = old[0]
        db.execute("DELETE FROM verses WHERE translation_id=?", (tid,))
        db.execute("DELETE FROM tokens WHERE translation_id=?", (tid,))
        db.execute("UPDATE translations SET name=?, lang=?, license=?, private=?, has_tokens=0 WHERE id=?",
                   (a.name, a.lang, a.license, int(a.private), tid))
    else:
        tid = (db.execute("SELECT MAX(id) FROM translations").fetchone()[0] or 0) + 1
        db.execute("INSERT INTO translations(id, code, name, lang, rtl, has_tokens, license, private) VALUES(?,?,?,?,0,0,?,?)",
                   (tid, a.code, a.name, a.lang, a.license, int(a.private)))
    n, unknown, bad = 0, {}, set()
    for f in a.rtf:
        rows, unsupported = read(f, a.encoding)
        bad |= unsupported
        for bw, c, v, text in rows:
            if not text: continue
            if bw not in bid and ensure_book(db, bw, bid) is None:
                unknown[bw] = unknown.get(bw, 0) + 1; continue
            db.execute("INSERT OR REPLACE INTO verses(translation_id, book_id, chapter, verse, text, search_text) VALUES(?,?,?,?,?,?)",
                       (tid, bid[bw], c, v, text, search_norm(text)))
            n += 1
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    print("Odbudowa listy słów do podpowiedzi:", build_words(db))
    db.commit(); db.close()
    print(f"Zaimportowano {a.code}: {n} wersetów.")
    if unknown: print("Pominięte (nieznane kody ksiąg):", unknown)
    if bad: print("Pominięte wersety w nieobsługiwanej czcionce:", bad, "(dla greki użyj import_bw_greek.py)")

if __name__ == "__main__":
    main()
