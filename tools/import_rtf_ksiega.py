# -*- coding: utf-8 -*-
"""
Import przekładu z RTF w układzie (np. Cylkow):
    [tytuł księgi - akapit centrowany z nową stroną]   albo plik jednej księgi (wtedy --book)
    Rozdział 1      (w Psalmach: "Psalm 1")
    **1** tekst wersetu
Rozpoznaje wiele ksiąg w jednym pliku (po tytułach zgodnych z nazwami ksiąg w bazie).
Ponowny import księgi zastępuje tę księgę w przekładzie; pozostałe księgi zostają.

KROK 1 - raport (nic nie zapisuje):
    python import_rtf_ksiega.py --rtf D:\\projekty\\zrodla\\cylkow\\Biblia_Hebrajska_Cylkow.rtf --check
KROK 2 - import:
    python import_rtf_ksiega.py --rtf D:\\projekty\\zrodla\\cylkow\\Biblia_Hebrajska_Cylkow.rtf ^
        --code CYL --name "Cylkow (Tanach, 1841-1910)" --lang pl
Plik jednej księgi:  ... --rtf Ksiega_Rodzaju.rtf --book Gen --code CYL --name "Cylkow ..."

POPRAWKI (opcjonalnie, --fixes plik.txt, kodowanie UTF-8, linie; # = komentarz):
    SPLIT Jos 15:45 -> 46 | po stronie Aszdodu     (od tej frazy tekst wersetu 15:45 przechodzi do wersetu 46)
    SET   Jer 27:15 | pełny tekst brakującego wersetu

Raport porównuje też liczbę wersetów w każdym rozdziale z przekładem hebrajskim z bazy
(--ref KOD, domyślnie pierwszy przekład hebrajski) i zapisuje różnice numeracji do pliku
<code>_numeracja.txt.
"""
import argparse, re, sqlite3
from build_db import search_norm
from add_words import build_words

def paragraphs(path):
    """Zwraca (czy_nowa_strona, tekst); pogrubiony numer wersetu zostaje jako zwykły tekst."""
    raw = open(path, "rb").read().decode("latin-1")
    raw = re.sub(r"\\u(-?\d+)\??", lambda m: chr(int(m.group(1)) % 65536), raw)
    raw = re.sub(r"\\'([0-9a-fA-F]{2})", lambda m: bytes([int(m.group(1), 16)]).decode("cp1250", "replace"), raw)
    for p in re.split(r"\\par(?![a-z])", raw):
        newpage = "\\pagebb" in p
        p = p.replace("\\{", "\x01").replace("\\}", "\x02")
        p = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", p)
        p = p.replace("{", "").replace("}", "").replace("\x01", "{").replace("\x02", "}")
        p = re.sub(r"\s+", " ", p).strip()
        if p: yield newpage, p

def norm_title(t):
    return re.sub(r"\s+", " ", t).strip().lower()

def parse(path, single=None, titles=None):
    """-> {bw: {(rozdz, werset): tekst}}, problemy"""
    out, problems = {}, []
    cur, chap, last = single, 0, 0
    if single: out[single] = {}
    for newpage, p in paragraphs(path):
        if newpage and titles is not None:
            bw = titles.get(norm_title(p))
            if bw:
                cur, chap, last = bw, 0, 0; out.setdefault(bw, {}); continue
            if not re.fullmatch(r"\d+", p): problems.append(f"Nieznany tytuł księgi: {p!r}")
            continue
        if cur is None: continue
        m = re.fullmatch(r"(?:Rozdzia\u0142|Psalm)\s+(\d+)", p)
        if m: chap, last = int(m.group(1)), 0; continue
        m = re.match(r"^(\d+)\s+(.+)$", p)
        if m and chap:
            v = int(m.group(1))
            if v != last + 1: problems.append(f"{cur} {chap}:{v} (poprzedni {last})")
            out[cur][(chap, v)] = m.group(2).strip(); last = v
        elif chap and out[cur]:
            problems.append(f"{cur}: akapit bez numeru po {chap}:{last}: {p[:40]!r}")
    return out, problems

def counts(d):
    c = {}
    for (ch, v) in d: c[ch] = c.get(ch, 0) + 1
    return c

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtf", required=True); ap.add_argument("--book")
    ap.add_argument("--code"); ap.add_argument("--name"); ap.add_argument("--lang", default="pl")
    ap.add_argument("--license", default="Domena publiczna (Cylkow, 1841-1910)")
    ap.add_argument("--private", action="store_true"); ap.add_argument("--check", action="store_true")
    ap.add_argument("--ref", help="kod przekładu odniesienia do porównania numeracji (domyślnie hebrajski)")
    ap.add_argument("--fixes", help="plik poprawek (patrz opis na górze skryptu)")
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()

    db = sqlite3.connect(a.db)
    brow = db.execute("SELECT id, bw, name_pl FROM books").fetchall()
    ids = {bw: i for i, bw, _ in brow}
    titles = {norm_title(n): bw for _, bw, n in brow}
    if a.book and a.book not in ids: raise SystemExit("Nieznana księga: " + a.book)
    books, problems = parse(a.rtf, a.book, None if a.book else titles)
    order = [b for _, b, _ in brow if b in books]
    if a.fixes:
        for ln in open(a.fixes, encoding="utf-8-sig"):
            ln = ln.strip()
            if not ln or ln.startswith("#"): continue
            m = re.match(r"SPLIT\s+(\w+)\s+(\d+):(\d+)\s*->\s*(\d+)\s*\|\s*(.+)$", ln)
            m2 = re.match(r"SET\s+(\w+)\s+(\d+):(\d+)\s*\|\s*(.+)$", ln)
            if m:
                bw, c, v, nv, ph = m.group(1), int(m.group(2)), int(m.group(3)), int(m.group(4)), m.group(5).strip()
                t = books.get(bw, {}).get((c, v), "")
                i = t.find(ph)
                if i <= 0: print("POPRAWKA nie pasuje:", ln); continue
                books[bw][(c, v)] = t[:i].strip()
                books[bw][(c, nv)] = t[i:].strip()
                problems = [x for x in problems if f"{bw} {c}:{nv+1} " not in x]
                print(f"Poprawka: {bw} {c}:{v} podzielony, tekst od {ph!r} -> {c}:{nv}")
            elif m2:
                bw, c, v, t = m2.group(1), int(m2.group(2)), int(m2.group(3)), m2.group(4).strip()
                books.setdefault(bw, {})[(c, v)] = t
                problems = [x for x in problems if f"{bw} {c}:{v+1} " not in x]
                print(f"Poprawka: ustawiono {bw} {c}:{v}")
            else: print("Nieczytelna linia poprawek:", ln)

    ref = None
    r = db.execute("SELECT id, code FROM translations WHERE code=?", (a.ref,)).fetchone() if a.ref else \
        db.execute("SELECT id, code FROM translations WHERE lang='he' AND private=0 ORDER BY id LIMIT 1").fetchone()
    if r: ref = r
    print(f"Księgi w pliku: {len(books)}   wersetów razem: {sum(len(v) for v in books.values())}")
    if ref: print("Przekład odniesienia do numeracji:", ref[1])
    diffs = []
    for bw in order:
        d = books[bw]; c = counts(d)
        line = f"  {bw:4s} rozdz. {len(c):3d}  wersetów {len(d):5d}"
        if ref:
            rc = dict(db.execute("SELECT chapter, COUNT(*) FROM verses WHERE translation_id=? AND book_id=? GROUP BY chapter",
                                 (ref[0], ids[bw])).fetchall())
            bad = [(ch, c.get(ch, 0), rc.get(ch, 0)) for ch in sorted(set(c) | set(rc)) if c.get(ch, 0) != rc.get(ch, 0)]
            if not rc: line += "   (brak księgi w przekładzie odniesienia)"
            elif bad:
                line += f"   różnic numeracji: {len(bad)}"
                diffs += [f"{bw} {ch}: Cylkow {x}, odniesienie {y}" for ch, x, y in bad]
        print(line)
    missing = [n for _, bw, n in brow if bw not in books and any(b == bw for _, b, _ in brow)]
    ot_missing = [n for _, bw, n in db.execute("SELECT id,bw,name_pl FROM books WHERE testament='OT'").fetchall() if bw not in books]
    if not a.book: print("Brakuje w pliku (księgi Starego Testamentu):", ", ".join(ot_missing) or "nic")
    for x in problems[:40]: print("Uwaga:", x)
    if len(problems) > 40: print(f"... i {len(problems)-40} kolejnych uwag")
    if diffs and a.code or (diffs and a.check):
        fn = (a.code or "cylkow").lower() + "_numeracja.txt"
        open(fn, "w", encoding="utf-8").write("\n".join(diffs))
        print(f"Różnice numeracji ({len(diffs)}) zapisano do {fn}")
    if a.check: return
    if not (a.code and a.name): raise SystemExit("Podaj --code i --name (albo --check).")

    old = db.execute("SELECT id FROM translations WHERE code=?", (a.code,)).fetchone()
    if old: tid = old[0]
    else:
        tid = (db.execute("SELECT MAX(id) FROM translations").fetchone()[0] or 0) + 1
        db.execute("INSERT INTO translations(id,code,name,lang,rtl,has_tokens,license,private) VALUES(?,?,?,?,0,0,?,?)",
                   (tid, a.code, a.name, a.lang, a.license, int(a.private)))
    for bw in order:
        bid = ids[bw]
        db.execute("DELETE FROM verses WHERE translation_id=? AND book_id=?", (tid, bid))
        db.execute("DELETE FROM tokens WHERE translation_id=? AND book_id=?", (tid, bid))
        for (c, v), t in sorted(books[bw].items()):
            db.execute("INSERT OR REPLACE INTO verses(translation_id,book_id,chapter,verse,text,search_text) VALUES(?,?,?,?,?,?)",
                       (tid, bid, c, v, t, search_norm(t)))
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    print("Odbudowa listy słów do podpowiedzi:", build_words(db))
    db.commit(); db.close()
    print(f"Zaimportowano {a.code}: {sum(len(v) for v in books.values())} wersetów w {len(books)} księgach.")

if __name__ == "__main__":
    main()
