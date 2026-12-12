"""Import przekładu w formacie USFM do istniejącej bazy biblia.db.

Przykład (Wulgata Klementyńska z ebible.org, po rozpakowaniu latVUC_usfm.zip do folderu):
    python import_usfm.py --src D:\\projekty\\zrodla\\wulgata --code VULC ^
        --name "Wulgata Klementyńska (1598)" --lang la ^
        --license "Domena publiczna (ebible.org)"

Skrypt: wczytuje pliki *.usfm / *.sfm, zapisuje wersety, odbudowuje indeks wyszukiwania i listę słów do podpowiedzi.
Powtórne uruchomienie z tym samym --code zastępuje przekład.
"""
import argparse, glob, os, re, sqlite3
from build_db import search_norm
from add_words import build_words

# kod księgi USFM -> kod BibleWorks używany w tabeli books
USFM = {
 "GEN":"Gen","EXO":"Exo","LEV":"Lev","NUM":"Num","DEU":"Deu","JOS":"Jos","JDG":"Jdg","RUT":"Rut","1SA":"1Sa","2SA":"2Sa",
 "1KI":"1Ki","2KI":"2Ki","1CH":"1Ch","2CH":"2Ch","EZR":"Ezr","NEH":"Neh","TOB":"Tob","JDT":"Jdt","EST":"Est","1MA":"1Ma",
 "2MA":"2Ma","JOB":"Job","PSA":"Psa","PRO":"Pro","ECC":"Ecc","SNG":"Sol","WIS":"Wis","SIR":"Sir","ISA":"Isa","JER":"Jer",
 "LAM":"Lam","BAR":"Bar","EZK":"Eze","DAN":"Dan","HOS":"Hos","JOL":"Joe","AMO":"Amo","OBA":"Oba","JON":"Jon","MIC":"Mic",
 "NAM":"Nah","HAB":"Hab","ZEP":"Zep","HAG":"Hag","ZEC":"Zec","MAL":"Mal","MAT":"Mat","MRK":"Mar","LUK":"Luk","JHN":"Joh",
 "ACT":"Act","ROM":"Rom","1CO":"1Co","2CO":"2Co","GAL":"Gal","EPH":"Eph","PHP":"Phi","COL":"Col","1TH":"1Th","2TH":"2Th",
 "1TI":"1Ti","2TI":"2Ti","TIT":"Tit","PHM":"Phm","HEB":"Heb","JAS":"Jam","1PE":"1Pe","2PE":"2Pe","1JO":"1Jo","2JO":"2Jo",
 "3JO":"3Jo","JUD":"Jud","REV":"Rev",
 "1JN":"1Jo","2JN":"2Jo","3JN":"3Jo",   # wariant zapisu używany np. przez ebible.org
}
SKIP_LINE = re.compile(r"^\\(id|ide|h|toc\d|mt\d?|mte\d?|ms\d?|mr|s\d?|sr|r|rem|sp|d|cl|cd|periph|usfm)\b")

def clean(t):
    t = re.sub(r"\\(f|fe|x)\b.*?\\\1\*", "", t)                 # przypisy i odsyłacze
    t = re.sub(r"\\w\s+([^|\\]*?)(\|[^\\]*)?\\w\*", r"\1", t)    # \w słowo|atrybuty\w*
    t = re.sub(r"\\\+?[a-z]+\d?\*?", "", t)                       # pozostałe znaczniki (\add, \nd, \q1, \p ...)
    t = t.replace("|", " ")
    return re.sub(r"\s+", " ", t).strip()

def read_usfm(path):
    book, ch, vs, out = None, None, None, {}
    txt = open(path, encoding="utf-8-sig", errors="replace").read()
    for line in txt.splitlines():
        line = line.strip()
        m = re.match(r"\\id\s+(\w+)", line)
        if m:
            book = USFM.get(m.group(1).upper())
            ch = vs = None
            continue
        if book is None: continue
        m = re.match(r"\\c\s+(\d+)", line)
        if m: ch, vs = int(m.group(1)), None; continue
        if SKIP_LINE.match(line): continue
        m = re.match(r"\\v\s+(\d+)\w?(?:[-–]\d+\w?)?\s*(.*)", line)
        if m and ch:
            vs = int(m.group(1)); line = m.group(2)
            out.setdefault((ch, vs), [])
        elif m is None and re.search(r"\\v\s", line) and ch:   # \v w środku linii (rzadkie)
            parts = re.split(r"\\v\s+", line)
            if parts[0].strip() and vs: out[(ch, vs)].append(clean(parts[0]))
            for p in parts[1:]:
                mm = re.match(r"(\d+)\w?(?:[-–]\d+\w?)?\s*(.*)", p)
                if mm:
                    vs = int(mm.group(1)); out.setdefault((ch, vs), []).append(clean(mm.group(2)))
            continue
        if ch and vs: out[(ch, vs)].append(clean(line))
    return book, {k: " ".join(x for x in v if x).strip() for k, v in out.items()}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="folder z plikami USFM")
    ap.add_argument("--code", required=True, help="skrót przekładu, np. VULC")
    ap.add_argument("--name", required=True)
    ap.add_argument("--lang", required=True, help="kod języka: la, en, pl, grc ...")
    ap.add_argument("--license", default="")
    ap.add_argument("--private", action="store_true", help="oznacz jako prywatny (nie do udostępniania)")
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()

    found = glob.glob(os.path.join(a.src, "*.usfm")) + glob.glob(os.path.join(a.src, "*.USFM")) \
        + glob.glob(os.path.join(a.src, "*.sfm")) + glob.glob(os.path.join(a.src, "*.SFM"))
    # w Windows wielkość liter w rozszerzeniu nie ma znaczenia, więc te same pliki mogłyby się powtórzyć
    files = sorted({os.path.normcase(f): f for f in found}.values())
    if not files: raise SystemExit("Nie znaleziono plików .usfm / .sfm w " + a.src)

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
        db.execute("INSERT INTO translations(id, code, name, lang, rtl, has_tokens, license, private) VALUES(?,?,?,?,?,?,?,?)",
                   (tid, a.code, a.name, a.lang, 1 if a.lang in ("he", "ar", "syr") else 0, 0, a.license, int(a.private)))
    books = n = 0
    skipped = []
    for f in files:
        bw, verses = read_usfm(f)
        if bw is None or bw not in bid:
            skipped.append(os.path.basename(f)); continue
        books += 1
        for (c, v), text in sorted(verses.items()):
            if not text: continue
            db.execute("INSERT OR REPLACE INTO verses(translation_id, book_id, chapter, verse, text, search_text) VALUES(?,?,?,?,?,?)",
                       (tid, bid[bw], c, v, text, search_norm(text)))
            n += 1
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    print("Odbudowa listy słów do podpowiedzi:", build_words(db))
    db.commit(); db.close()
    print(f"Zaimportowano {a.code}: {books} ksiąg, {n} wersetów.")
    if skipped: print("Pominięte pliki (nieznana księga):", ", ".join(skipped))

if __name__ == "__main__":
    main()
