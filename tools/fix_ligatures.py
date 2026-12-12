#!/usr/bin/env python3
"""
Scriptorium - naprawa wyszukiwania ligatur (æ, œ) w istniejącej bazie.
Zamienia æ->ae i œ->oe w kolumnach używanych do wyszukiwania (tekst oryginalny zostaje bez zmian)
i odbudowuje indeks. Można uruchamiać wielokrotnie.

  python fix_ligatures.py --db D:\\projekty\\Biblia_data\\biblia.db
"""
import argparse, sqlite3

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()
    db = sqlite3.connect(a.db)
    def fix(col):
        return f"replace(replace(replace(replace({col},'æ','ae'),'Æ','ae'),'œ','oe'),'Œ','oe')"
    for table, col in (("verses", "search_text"), ("tokens", "norm"), ("words", "word")):
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (table,)).fetchone():
            continue
        cols = [r[1] for r in db.execute(f"PRAGMA table_info({table})")]
        if col not in cols:
            continue
        n = db.execute(f"UPDATE {table} SET {col} = {fix(col)} WHERE {col} LIKE '%æ%' OR {col} LIKE '%œ%' "
                       f"OR {col} LIKE '%Æ%' OR {col} LIKE '%Œ%'").rowcount
        print(f"{table}.{col}: poprawiono {n} wierszy")
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    db.commit()
    db.execute("VACUUM")
    db.close()
    print("Gotowe.")

if __name__ == "__main__":
    main()
