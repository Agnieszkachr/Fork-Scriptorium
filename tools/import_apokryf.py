"""Import pojedynczego dzieła (np. apokryfu) z pliku RTF przygotowanego w Wordzie, do biblia.db.

Plik ma mieć numerację "rozdział. werset." w tekście, np.
    {\\b TYTUŁ ODCINKA.} 2.{\\super 15} 1. Treść wersetu ... 2. Treść kolejnego wersetu ...
    3. 1. Pierwszy werset trzeciego rozdziału ...
Przypisy dolne: w tekście jako {\\super N}, a na końcu pliku (po słowie "Przypisy") w osobnych akapitach
    {\\b N}\\tab treść przypisu
Akapity wyśrodkowane (tytuł na początku, kolofon na końcu) są pomijane. Wersety poetyckie w kilku akapitach
są łączone w jeden werset.

Przykład (Protoewangelia Jakuba):
    python import_apokryf.py --rtf D:\\projekty\\zrodla\\apokryfy\\protoewangelia.rtf --code PROTJK ^
        --name "Protoewangelia Jakuba (Starowieyski)" --lang pl --private ^
        --book PrJ --book-short ProtJk --book-name "Protoewangelia Jakuba"
Nowy kod księgi (--book) może być dowolny, byle krótki i niepowtarzalny (np. PrJ, Did, Bar).
Przed zapisem program wypisuje raport: liczbę rozdziałów i wersetów oraz wszystko, co wygląda podejrzanie.
Opcja --check tylko sprawdza plik, nic nie zapisuje do bazy.
"""
import argparse, re, sqlite3, unicodedata
from build_db import search_norm
from add_words import build_words

FN = "\x01"; FN_END = "\x02"; HEAD = "\x03"; HEAD_END = "\x04"
NUM = re.compile(r"(?<![\w,.])(\d{1,3})\.(?=[\s\x01\x03]|$)")

def decode_rtf(s, enc="cp1250"):
    s = re.sub(r"\\'([0-9a-fA-F]{2})", lambda m: bytes([int(m.group(1), 16)]).decode(enc, "replace"), s)
    s = re.sub(r"\\u(-?\d+)\??", lambda m: chr(int(m.group(1)) % 65536), s)
    return s

def to_plain(par):
    """Akapit RTF -> tekst ze znacznikami przypisów (\\x01N\\x02) i nagłówków (\\x03...\\x04)."""
    par = decode_rtf(par)
    par = re.sub(r"\{\\super\s+(\d+)\}", lambda m: FN + m.group(1) + FN_END, par)
    par = re.sub(r"\{\\b\s+([^{}]*)\}", lambda m: HEAD + m.group(1) + HEAD_END, par)
    par = par.replace("\\tab", " \t ")
    par = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", par)
    par = par.replace("{", "").replace("}", "")
    return par

def clean(t):
    t = re.sub(r"[\x01\x03]\d*[\x02\x04]|[\x01-\x04]", "", t)
    return re.sub(r"\s+", " ", t).strip()

def parse(path):
    raw = open(path, "rb").read().decode("latin-1")
    raw = raw.replace("\r", "")
    pars = re.split(r"\\par(?![a-z])", raw)
    main, notes_start = [], None
    for i, p in enumerate(pars):
        if re.search(r"\{\\b\s*\\?fs?\d*\s*Przypisy\}|\\b\\fs28 Przypisy|Przypisy\}", p):
            notes_start = i; break
    body = pars[:notes_start] if notes_start is not None else pars
    foot = pars[notes_start + 1:] if notes_start is not None else []

    verses = {}                 # (c, v) -> list of text pieces
    marks = []                  # (n, c, v)  przypisy w tekście
    heads = []                  # (c, v, text)
    problems = []
    c = v = 0
    open_v = None
    pending_fn, pending_heads = [], []

    def start_verse(cc, vv):
        nonlocal open_v
        open_v = (cc, vv)
        verses.setdefault(open_v, [])
        for n in pending_fn: marks.append((n, cc, vv))
        for h in pending_heads: heads.append((cc, vv, h))
        pending_fn.clear(); pending_heads.clear()

    for p in body:
        if "\\pard" not in p: continue
        centered = re.search(r"\\pard\\qc", p)
        t = to_plain(p.split("\\pard", 1)[1] if "\\pard" in p else p)
        if centered:
            open_v = None
            continue
        pos = 0
        if open_v is not None: verses[open_v].append(" ")          # nowy akapit = odstęp
        # tokeny: numery, przypisy, nagłówki
        for m in re.finditer(r"%s(\d+)%s|%s([^%s]*)%s|(?<![\w,.])(\d{1,3})\.(?=[\s%s%s]|$)" %
                             (FN, FN_END, HEAD, HEAD_END, HEAD_END, FN, HEAD), t):
            chunk = t[pos:m.start()]
            if open_v is not None and chunk.strip(): verses[open_v].append(chunk)
            pos = m.end()
            if m.group(1):                                    # przypis {\super N}
                n = int(m.group(1))
                if open_v is not None: marks.append((n, *open_v))
                else: pending_fn.append(n)
            elif m.group(2) is not None:                      # nagłówek
                open_v = None
                pending_heads.append(clean(m.group(2)))
            else:                                             # numer + kropka
                n = int(m.group(3))
                rest = t[m.end():]
                nxt = re.sub(r"^(?:\s|%s\d+%s)+" % (FN, FN_END), "", rest)
                chapter_like = bool(re.match(r"\d{1,3}\.(?=[\s%s]|$)" % FN, nxt)) or nxt.strip() == ""
                if chapter_like and n == c + 1:
                    c, v, open_v = n, 0, None
                elif n == v + 1 and c > 0:
                    v = n; start_verse(c, v)
                elif c == 0 and n == 1 and chapter_like:
                    c, v, open_v = 1, 0, None
                else:
                    problems.append(f"nierozpoznany numer „{n}.” po {c}:{v} — zostawiony w tekście")
                    if open_v is not None: verses[open_v].append(m.group(0))
                    continue
                # po numerze rozdziału nie ma jeszcze otwartego wersetu; przypisy z numerem rozdziału trafią do pierwszego wersetu
        chunk = t[pos:]
        if open_v is not None and chunk.strip(): verses[open_v].append(chunk)
        # ten sam werset może zaczynać się w następnym akapicie (np. wiersze): zostaje otwarty

    # przypisy
    notes = {}
    cur = None
    for p in foot:
        if "\\pard" not in p: continue
        t = to_plain(p.split("\\pard", 1)[1])
        t = re.sub(r"[\x01\x02\x03\x04]", "", t) if False else t
        m = re.match(r"\s*\x03(\d+)\x04\s*\t?\s*(.*)$", t, re.S)
        if m:
            cur = int(m.group(1)); notes[cur] = clean(m.group(2))
        elif cur is not None and clean(t) and not re.match(r"\s*\x03.*Przypisy", t):
            notes[cur] += "\n" + clean(t)
    out = {k: clean("".join(v_)) for k, v_ in verses.items()}
    return out, marks, heads, notes, problems

def report(verses, marks, heads, notes, problems):
    chs = sorted({c for c, _ in verses})
    print(f"Rozdziały: {len(chs)} ({chs[0]}–{chs[-1]})" if chs else "Brak rozdziałów!")
    print(f"Wersety: {len(verses)}; nagłówki: {len(heads)}; przypisy w tekście: {len(marks)}; treści przypisów: {len(notes)}")
    gaps = [c for c in range(1, (chs[-1] if chs else 0) + 1) if c not in chs]
    if gaps: print("[!] Brakujące rozdziały:", gaps)
    for c in chs:
        vs = sorted(v for cc, v in verses if cc == c)
        if vs != list(range(1, len(vs) + 1)): print(f"[!] Rozdział {c}: wersety {vs}")
    empty = [k for k, t in verses.items() if not t]
    if empty: print("[!] Puste wersety:", empty)
    nums = {n for n, *_ in marks}
    miss = sorted(set(notes) - nums)
    if miss: print(f"Przypisy bez odnośnika w tekście ({len(miss)}): {miss[:15]}{' ...' if len(miss) > 15 else ''}")
    nofn = sorted(nums - set(notes))
    if nofn: print("[!] Odnośniki bez treści przypisu:", nofn[:15])
    for p in problems[:15]: print("[!]", p)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtf", required=True)
    ap.add_argument("--code"); ap.add_argument("--name"); ap.add_argument("--lang", default="pl")
    ap.add_argument("--book", default="PrJ"); ap.add_argument("--book-short", default="ProtJk")
    ap.add_argument("--book-name", default="Protoewangelia Jakuba")
    ap.add_argument("--license", default="Tekst przygotowany z własnego egzemplarza - tylko użytek prywatny")
    ap.add_argument("--private", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()
    verses, marks, heads, notes, problems = parse(a.rtf)
    report(verses, marks, heads, notes, problems)
    if a.check: return
    if not (a.code and a.name): raise SystemExit("Podaj --code i --name (albo użyj --check).")

    db = sqlite3.connect(a.db)
    row = db.execute("SELECT id FROM books WHERE bw=?", (a.book,)).fetchone()
    if row: bid = row[0]
    else:
        bid = (db.execute("SELECT MAX(id) FROM books").fetchone()[0] or 0) + 1
        nord = (db.execute("SELECT MAX(ord) FROM books").fetchone()[0] or 0) + 1
        db.execute("INSERT INTO books(id,bw,osis,short_pl,name_pl,testament,ord) VALUES(?,?,?,?,?,?,?)",
                   (bid, a.book, "", a.book_short, a.book_name, "AP", nord))
    old = db.execute("SELECT id FROM translations WHERE code=?", (a.code,)).fetchone()
    if old:
        tid = old[0]
        db.execute("DELETE FROM verses WHERE translation_id=?", (tid,))
        db.execute("DELETE FROM tokens WHERE translation_id=?", (tid,))
        db.execute("UPDATE translations SET name=?, lang=?, license=?, private=?, has_tokens=0 WHERE id=?",
                   (a.name, a.lang, a.license, int(a.private), tid))
    else:
        tid = (db.execute("SELECT MAX(id) FROM translations").fetchone()[0] or 0) + 1
        db.execute("INSERT INTO translations(id,code,name,lang,rtl,has_tokens,license,private) VALUES(?,?,?,?,0,0,?,?)",
                   (tid, a.code, a.name, a.lang, a.license, int(a.private)))
    db.execute("""CREATE TABLE IF NOT EXISTS notes(translation_id INTEGER, book_id INTEGER, chapter INTEGER,
                  verse INTEGER, kind TEXT, n INTEGER, text TEXT)""")
    db.execute("CREATE INDEX IF NOT EXISTS ix_notes ON notes(translation_id, book_id, chapter, verse)")
    db.execute("DELETE FROM notes WHERE translation_id=?", (tid,))
    for (c, v), t in sorted(verses.items()):
        if t:
            db.execute("INSERT OR REPLACE INTO verses(translation_id,book_id,chapter,verse,text,search_text) VALUES(?,?,?,?,?,?)",
                       (tid, bid, c, v, t, search_norm(t)))
    for n, c, v in marks:
        if n in notes:
            db.execute("INSERT INTO notes(translation_id,book_id,chapter,verse,kind,n,text) VALUES(?,?,?,?,?,?,?)",
                       (tid, bid, c, v, "fn", n, notes[n]))
    for c, v, h in heads:
        db.execute("INSERT INTO notes(translation_id,book_id,chapter,verse,kind,n,text) VALUES(?,?,?,?,?,?,?)",
                   (tid, bid, c, v, "heading", 0, h))
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    print("Odbudowa listy słów do podpowiedzi:", build_words(db))
    db.commit(); db.close()
    print(f"Zaimportowano {a.code}: {len(verses)} wersetów w {len({c for c,_ in verses})} rozdziałach.")

if __name__ == "__main__":
    main()
