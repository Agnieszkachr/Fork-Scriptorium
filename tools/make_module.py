# -*- coding: utf-8 -*-
"""
Tworzy paczki przekładów (.scrmod) z bazy roboczej biblia.db.

Paczka = plik skompresowany (gzip) z JSON-em: opis przekładu, księgi (z kodami BibleWorks),
wersety (z gotowym tekstem do wyszukiwania), słowa z analizą (jeśli są), przypisy
i listę słów do podpowiedzi. Program (okno "Zainstaluj paczkę") wczytuje taki plik do bazy użytkownika.

    python make_module.py --list
    python make_module.py --codes CYL,WHT,BWA --out D:\\projekty\\paczki
    python make_module.py --all --out D:\\projekty\\paczki          (osobna paczka dla każdego przekładu)
"""
import argparse, gzip, json, os, sqlite3, sys

FORMAT = 1

def export_module(db, code):
    tr = db.execute("SELECT id, code, name, lang, rtl, has_tokens, license, private FROM translations WHERE code=?", (code,)).fetchone()
    if not tr: raise SystemExit(f"Brak przekładu {code} w bazie.")
    tid = tr[0]
    bw = {i: r for i, *r in db.execute("SELECT id, bw, osis, short_pl, name_pl, testament, ord FROM books")}
    used = [r[0] for r in db.execute("SELECT DISTINCT book_id FROM verses WHERE translation_id=?", (tid,))]
    books = [{"bw": bw[i][0], "osis": bw[i][1], "short": bw[i][2], "name": bw[i][3], "group": bw[i][4], "ord": bw[i][5]} for i in sorted(used, key=lambda x: bw[x][5])]
    verses = [[bw[b][0], c, v, t, s] for b, c, v, t, s in db.execute(
        "SELECT book_id, chapter, verse, text, search_text FROM verses WHERE translation_id=? ORDER BY book_id, chapter, verse", (tid,))]
    tokens = [[bw[b][0], c, v, p, t, n, l, st, m, g] for b, c, v, p, t, n, l, st, m, g in db.execute(
        "SELECT book_id, chapter, verse, pos, text, norm, lemma, strong, morph, gloss_pl FROM tokens WHERE translation_id=? ORDER BY book_id, chapter, verse, pos", (tid,))]
    notes = []
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='notes'").fetchone():
        notes = [[bw[b][0], c, v, k, n, t] for b, c, v, k, n, t in db.execute(
            "SELECT book_id, chapter, verse, kind, n, text FROM notes WHERE translation_id=?", (tid,)) if b in bw]
    words = []
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='words'").fetchone():
        words = [list(r) for r in db.execute("SELECT word, shown, n FROM words WHERE translation_id=?", (tid,))]
    return {
        "format": FORMAT,
        "translation": {"code": tr[1], "name": tr[2], "lang": tr[3], "rtl": tr[4], "has_tokens": tr[5], "license": tr[6], "private": tr[7]},
        "books": books, "verses": verses, "tokens": tokens, "notes": notes, "words": words,
    }

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    ap.add_argument("--out", default=r"D:\projekty\paczki")
    ap.add_argument("--codes", default="")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()
    db = sqlite3.connect(a.db)
    allc = db.execute("""SELECT t.code, t.name, t.lang, t.private, (SELECT COUNT(*) FROM verses v WHERE v.translation_id=t.id)
                         FROM translations t ORDER BY t.id""").fetchall()
    if a.list or not (a.codes or a.all):
        print("Przekłady w bazie (kod, język, wersetów, prywatny?, nazwa):")
        for c, n, l, p, k in allc: print(f"  {c:8s} {l:4s} {k:6d} {'PRYWATNY' if p else '        '} {n}")
        print("\nPrzykład: python make_module.py --codes CYL,BWA --out D:\\projekty\\paczki")
        return
    codes = [c for c, *_ in allc] if a.all else [c.strip() for c in a.codes.split(",") if c.strip()]
    os.makedirs(a.out, exist_ok=True)
    for code in codes:
        m = export_module(db, code)
        path = os.path.join(a.out, code + ".scrmod")
        raw = json.dumps(m, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        with gzip.open(path, "wb", compresslevel=9) as f: f.write(raw)
        print(f"{code}: {len(m['verses'])} wersetów, {len(m['tokens'])} słów -> {path} ({os.path.getsize(path)/1e6:.1f} MB)")

if __name__ == "__main__":
    main()
