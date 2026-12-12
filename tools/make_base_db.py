# -*- coding: utf-8 -*-
"""
Buduje bazę podstawową do instalatora: kopia biblia.db tylko z wybranymi przekładami
(słowniki, księgi i lista autorów zostają). Pozostałe przekłady dodaje się później paczkami (.scrmod).

    python make_base_db.py --list
    python make_base_db.py --keep BT,OSHB,SBLGNT,LXX --out D:\\projekty\\Biblia_data\\biblia_base.db

Uwaga licencyjna: przekłady oznaczone jako PRYWATNY (np. BT, teksty z BibleWorks) są w bazie
podstawowej tylko wtedy, gdy je wskażesz w --keep. Taki instalator jest wyłącznie do Twojego użytku.
"""
import argparse, os, shutil, sqlite3

BASE_VERSION = 2   # zwiększaj, gdy zmieniasz strukturę bazy podstawowej

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    ap.add_argument("--out", default=r"D:\projekty\Biblia_data\biblia_base.db")
    ap.add_argument("--keep", default="BT,OSHB,SBLGNT,LXX")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--no-restricted", action="store_true", help="usuń słowniki o ograniczonej licencji (BDB w skrócie)")
    ap.add_argument("--comm", default=None, help="zestawy komentarzy do zachowania, np. ojcowie,sredniowiecze (domyślnie wszystkie; pusty napis = żadne)")
    a = ap.parse_args()
    src = sqlite3.connect(a.db)
    allc = src.execute("SELECT code, lang, private, name FROM translations ORDER BY id").fetchall()
    src.close()
    if a.list:
        for c, l, p, n in allc: print(f"  {c:8s} {l:4s} {'PRYWATNY' if p else '        '} {n}")
        return
    keep = [c.strip() for c in a.keep.split(",") if c.strip()]
    codes = {c for c, *_ in allc}
    missing = [c for c in keep if c not in codes]
    if missing: raise SystemExit("Brak w bazie: " + ", ".join(missing) + "  (użyj --list)")
    if os.path.exists(a.out): os.remove(a.out)
    shutil.copyfile(a.db, a.out)
    db = sqlite3.connect(a.out)
    ids = [r[0] for r in db.execute("SELECT id FROM translations")]
    keep_ids = [r[0] for r in db.execute(f"SELECT id FROM translations WHERE code IN ({','.join('?'*len(keep))})", keep)]
    drop = [i for i in ids if i not in keep_ids]
    for tb in ("verses", "tokens", "notes", "words"):
        if db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (tb,)).fetchone():
            db.execute(f"DELETE FROM {tb} WHERE translation_id IN ({','.join('?'*len(drop)) or 'NULL'})", drop)
    db.execute(f"DELETE FROM translations WHERE id IN ({','.join('?'*len(drop)) or 'NULL'})", drop)
    def has(t): return db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (t,)).fetchone()
    if a.no_restricted and has("dicts"):
        bad = [r[0] for r in db.execute("SELECT code FROM dicts WHERE restricted=1")]
        for c in bad:
            db.execute("DELETE FROM dict_entries WHERE dict=?", (c,))
            db.execute("DELETE FROM credits WHERE name LIKE ?", (f"Słownik: " + db.execute("SELECT name FROM dicts WHERE code=?", (c,)).fetchone()[0] + "%",))
        db.execute("DELETE FROM dicts WHERE restricted=1")
        if has("lexicon_full"):   # stara tabela też zawiera BDB w skrócie - usuń, żeby nie został w instalatorze
            db.execute("DELETE FROM lexicon_full WHERE source LIKE 'BDB%'")
        print("Usunięto słowniki ograniczone licencją:", ", ".join(bad) or "(brak)")
    if a.comm is not None and has("comments"):
        kc = [c for c in a.comm.split(",") if c.strip()]
        q = ",".join("?" * len(kc)) or "NULL"
        db.execute(f"DELETE FROM comments WHERE cset NOT IN ({q})", kc)
        db.execute(f"DELETE FROM comm_sets WHERE code NOT IN ({q})", kc)
        print("Zestawy komentarzy w bazie:", ", ".join(kc) or "(żadne)")
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    db.execute(f"PRAGMA user_version = {BASE_VERSION}")
    db.commit(); db.execute("VACUUM"); db.close()
    print(f"Baza podstawowa: {a.out}  ({os.path.getsize(a.out)/1e6:.0f} MB), przekłady: {', '.join(keep)}")
    priv = [c for c, l, p, n in allc if p and c in keep]
    if priv: print("UWAGA - w bazie są przekłady prywatne:", ", ".join(priv), "(instalator tylko do własnego użytku)")

if __name__ == "__main__":
    main()
