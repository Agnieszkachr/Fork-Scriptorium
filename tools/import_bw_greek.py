"""Import greckiego przekładu wyeksportowanego z BibleWorks (RTF, czcionka Bwgrkl) do biblia.db.

Przykład (Septuaginta):
    python import_bw_greek.py --rtf D:\\projekty\\zrodla\\lxx\\lxx_1.rtf --code LXX ^
        --name "Septuaginta (Rahlfs 1935, BibleWorks)" --lang grc --private ^
        --license "Eksport z BibleWorks - tylko użytek prywatny"

Można podać kilka plików (--rtf a.rtf b.rtf ...). Powtórny import z tym samym --code zastępuje przekład.
"""
import argparse, re, sqlite3
from bwgreek import decode
from build_db import search_norm
from add_words import build_words
from extra_books import ensure_book

FONT = re.compile(r"\{\\f(\d+)\\fnil ([^;]+);\}")
VERSE = re.compile(r"\{\\f0 \\fs24\\ltrch\\lang1033 ([^}]*?)\s*\}\{\\f(\d+)\\fs\d+ (.*?)\}\\par", re.S)
REF = re.compile(r"^(\w+)\s+(\d+):(\d+)$")

def read(path):
    raw = open(path, "rb").read().decode("latin-1")
    fonts = {int(n): name.strip() for n, name in FONT.findall(raw)}
    out, bad = [], set()
    for ref, fnum, text in VERSE.findall(raw):
        m = REF.match(ref.strip())
        if not m: continue
        font = fonts.get(int(fnum), "")
        if font.lower() != "bwgrkl":
            bad.add(font or fnum); continue
        out.append((m.group(1), int(m.group(2)), int(m.group(3)), decode(text).replace("&", "\u2014").strip()))
    return out, bad

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtf", nargs="+", required=True)
    ap.add_argument("--code", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--lang", default="grc")
    ap.add_argument("--license", default="")
    ap.add_argument("--private", action="store_true")
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()

    db = sqlite3.connect(a.db)
    bid = {bw: i for i, bw in db.execute("SELECT id, bw FROM books")}
    old = db.execute("SELECT id FROM translations WHERE code=?", (a.code,)).fetchone()
    if old:
        tid = old[0]
        db.execute("DELETE FROM verses WHERE translation_id=?", (tid,))
        db.execute("UPDATE translations SET name=?, lang=?, license=?, private=? WHERE id=?",
                   (a.name, a.lang, a.license, int(a.private), tid))
    else:
        tid = (db.execute("SELECT MAX(id) FROM translations").fetchone()[0] or 0) + 1
        db.execute("INSERT INTO translations(id, code, name, lang, rtl, has_tokens, license, private) VALUES(?,?,?,?,0,0,?,?)",
                   (tid, a.code, a.name, a.lang, a.license, int(a.private)))
    n, unknown, badfonts = 0, {}, set()
    for f in a.rtf:
        rows, bad = read(f)
        badfonts |= bad
        for bw, c, v, text in rows:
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
    if badfonts: print("Pominięte wersety w nieobsługiwanej czcionce:", badfonts)

if __name__ == "__main__":
    main()
