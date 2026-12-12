# -*- coding: utf-8 -*-
"""
Instaluje paczki .scrmod do bazy (to samo, co zrobi okno "Zainstaluj paczkę" w programie).
Przydatne do testów i do pracy bez uruchamiania programu.

    python install_module.py D:\\projekty\\paczki\\CYL.scrmod [--db D:\\projekty\\Biblia_data\\biblia.db]
"""
import argparse, gzip, json, sqlite3, sys

def install(db, m):
    if m.get("format") != 1: raise SystemExit("Nieobsługiwany format paczki.")
    t = m["translation"]
    bid = {bw: i for i, bw in db.execute("SELECT id, bw FROM books")}
    for b in m["books"]:
        if b["bw"] not in bid:
            nid = (db.execute("SELECT MAX(id) FROM books").fetchone()[0] or 0) + 1
            nord = (db.execute("SELECT MAX(ord) FROM books").fetchone()[0] or 0) + 1
            db.execute("INSERT INTO books(id,bw,osis,short_pl,name_pl,testament,ord) VALUES(?,?,?,?,?,?,?)",
                       (nid, b["bw"], b["osis"], b["short"], b["name"], b["group"], nord))
            bid[b["bw"]] = nid
    row = db.execute("SELECT id FROM translations WHERE code=?", (t["code"],)).fetchone()
    if row:
        tid = row[0]
        for tb in ("verses", "tokens", "notes", "words"):
            if db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (tb,)).fetchone():
                db.execute(f"DELETE FROM {tb} WHERE translation_id=?", (tid,))
        db.execute("UPDATE translations SET name=?, lang=?, rtl=?, has_tokens=?, license=?, private=? WHERE id=?",
                   (t["name"], t["lang"], t["rtl"], t["has_tokens"], t["license"], t["private"], tid))
    else:
        tid = (db.execute("SELECT MAX(id) FROM translations").fetchone()[0] or 0) + 1
        db.execute("INSERT INTO translations(id,code,name,lang,rtl,has_tokens,license,private) VALUES(?,?,?,?,?,?,?,?)",
                   (tid, t["code"], t["name"], t["lang"], t["rtl"], t["has_tokens"], t["license"], t["private"]))
    db.executemany("INSERT INTO verses(translation_id,book_id,chapter,verse,text,search_text) VALUES(?,?,?,?,?,?)",
                   [(tid, bid[b], c, v, tx, s) for b, c, v, tx, s in m["verses"]])
    db.executemany("INSERT INTO tokens(translation_id,book_id,chapter,verse,pos,text,norm,lemma,strong,morph,gloss_pl) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                   [(tid, bid[b], c, v, p, tx, n, l, st, mo, g) for b, c, v, p, tx, n, l, st, mo, g in m["tokens"]])
    db.execute("CREATE TABLE IF NOT EXISTS notes(translation_id INTEGER, book_id INTEGER, chapter INTEGER, verse INTEGER, kind TEXT, n INTEGER, text TEXT)")
    db.execute("CREATE INDEX IF NOT EXISTS ix_notes ON notes(translation_id, book_id, chapter, verse)")
    db.executemany("INSERT INTO notes VALUES(?,?,?,?,?,?,?)", [(tid, bid[b], c, v, k, n, tx) for b, c, v, k, n, tx in m["notes"]])
    db.execute("CREATE TABLE IF NOT EXISTS words(translation_id INTEGER, word TEXT, shown TEXT, n INTEGER)")
    db.execute("CREATE INDEX IF NOT EXISTS ix_words ON words(translation_id, word)")
    db.executemany("INSERT INTO words VALUES(?,?,?,?)", [(tid, w, s, n) for w, s, n in m["words"]])
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    return t["code"], len(m["verses"])

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()
    db = sqlite3.connect(a.db)
    for f in a.files:
        with gzip.open(f, "rb") as fh: m = json.loads(fh.read().decode("utf-8"))
        code, n = install(db, m)
        print(f"Zainstalowano {code}: {n} wersetów")
    db.commit(); db.close()
