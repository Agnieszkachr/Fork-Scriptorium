"""Dodaje analizę morfologiczną (lemat + kod gramatyczny) do przekładu LXX z eksportu BibleWorks "BGM".

Eksport BGM (BibleWorks LXX/BNT Morphology) zawiera dla każdego słowa lemat i kod, np. "poie,w" + "@viaa3s",
ale nie zawiera odmienionej formy. Formy bierzemy z tekstu LXX, który już jest w bazie (import_bw_greek.py),
łącząc słowa po kolei w obrębie wersetu.

Przykład:
    python import_bgm.py --rtf D:\\projekty\\zrodla\\LXX\\BGM.rtf --code LXX
Można podać kilka plików (--rtf a.rtf b.rtf).
Ten sam skrypt działa dla każdego tekstu greckiego z morfologią w takim formacie, np. Westcott-Hort (WHM):
    python import_bgm.py --rtf D:\\projekty\\zrodla\\WH\\whm.rtf --code WH
"""
import argparse, re, sqlite3, unicodedata
from bwgreek import decode
from build_db import search_norm, exact_key, GREEK_ALIAS
from extra_books import ensure_book
import os

PAIR = re.compile(r"\{\\f1\\fs36 (.*?)\}\{\\f0\\fs32 @(\S*) ?\}")
REF = re.compile(r"\\lang1033 ([^}]*?)\s*\}")
BWREF = re.compile(r"^(\w+)\s+(\d+):(\d+)$")

def read_bgm(path):
    raw = open(path, "rb").read().decode("latin-1")
    out = {}
    for line in raw.split("\\par"):
        m = REF.search(line)
        if not m or "ltrch" not in line: continue
        r = BWREF.match(m.group(1).strip())
        if not r: continue
        words = [(decode(a).replace("!", " ").strip(), c) for a, c in PAIR.findall(line)]
        out[(r.group(1), int(r.group(2)), int(r.group(3)))] = words
    return out

def strong_index(db):
    by_exact, by_norm = {}, {}
    for k, lem in db.execute("SELECT strong, lemma FROM lexicon WHERE strong LIKE 'G%'"):
        if not lem: continue
        by_exact.setdefault(exact_key(lem), []).append(k)
        by_norm.setdefault(search_norm(lem), []).append(k)
    def find(lem):
        lem = lem.split(" ")[0]                       # krasis "καί ἐγώ": bierzemy pierwszy człon
        for key in (lem, GREEK_ALIAS.get(lem)):
            if key:
                c = by_exact.get(exact_key(key), [])
                if len(c) == 1: return c[0]
        c = by_norm.get(search_norm(lem), [])
        if len(c) == 1: return c[0]
        stripped = re.sub(r"\(.*?\)", "", lem)
        n = search_norm(stripped)
        if n.endswith("ομαι"):
            for alt in (n[:-4] + "ω", n[:-4] + "εω"):
                c = by_norm.get(alt, [])
                if len(c) == 1: return c[0]
        return None
    return find

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rtf", nargs="+", required=True)
    ap.add_argument("--code", default="LXX")
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()

    db = sqlite3.connect(a.db)
    row = db.execute("SELECT id FROM translations WHERE code=?", (a.code,)).fetchone()
    if not row: raise SystemExit(f"W bazie nie ma przekładu {a.code}. Najpierw uruchom import_bw_greek.py.")
    tid = row[0]
    bid = {bw: i for i, bw in db.execute("SELECT id, bw FROM books")}
    find_strong = strong_index(db)
    cache = {}

    db.execute("DELETE FROM tokens WHERE translation_id=?", (tid,))
    verses = n_v = n_t = n_s = 0
    mismatch, unknown = [], set()
    for f in a.rtf:
        for (bw, c, v), words in read_bgm(f).items():
            if bw not in bid and ensure_book(db, bw, bid) is None:
                unknown.add(bw); continue
            r = db.execute("SELECT text FROM verses WHERE translation_id=? AND book_id=? AND chapter=? AND verse=?",
                           (tid, bid[bw], c, v)).fetchone()
            verses += 1
            if not r: continue
            forms = r[0].split()
            if len(forms) != len(words):
                mismatch.append(f"{bw} {c}:{v} (tekst {len(forms)} słów, BGM {len(words)})"); continue
            rows = []
            for i, (form, (lem, code)) in enumerate(zip(forms, words), 1):
                if lem not in cache: cache[lem] = find_strong(lem)
                st = cache[lem]
                n_s += st is not None
                rows.append((tid, bid[bw], c, v, i, form, search_norm(form), lem, st, "@" + code))
            db.executemany("INSERT INTO tokens(translation_id,book_id,chapter,verse,pos,text,norm,lemma,strong,morph) VALUES(?,?,?,?,?,?,?,?,?,?)", rows)
            n_v += 1; n_t += len(rows)
    db.execute("UPDATE translations SET has_tokens=1 WHERE id=?", (tid,))
    db.commit(); db.close()
    print(f"Dodano analizę: {n_v} wersetów, {n_t} słów; numer Stronga przypisano {n_s} słowom ({100*n_s//max(n_t,1)}%).")
    if mismatch:
        path = os.path.join(os.path.dirname(os.path.abspath(a.db)), f"{a.code.lower()}_niezgodne_wersety.txt")
        with open(path, "w", encoding="utf-8") as fh: fh.write("\n".join(mismatch))
        print(f"[!] {len(mismatch)} wersetów pominięto, bo liczba słów w tekście i w BGM się nie zgadza (zostaną bez analizy).")
        print("    Pełna lista:", path)
        for m in mismatch[:8]: print("   ", m)
    if unknown: print("Pominięte kody ksiąg:", ", ".join(sorted(unknown)))

if __name__ == "__main__":
    main()
