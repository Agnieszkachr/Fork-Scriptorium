# -*- coding: utf-8 -*-
"""
Ustawia licencję i flagę prywatności przekładu w bazie roboczej (potem eksportuj paczki / bazę podstawową od nowa).

    python set_license.py --code BT --license "Biblia Tysiąclecia, wyd. IV © Pallottinum. Użyto za zgodą wydawcy." --public
    python set_license.py --code LXX --private
"""
import argparse, sqlite3

ap = argparse.ArgumentParser()
ap.add_argument("--code", required=True)
ap.add_argument("--license")
g = ap.add_mutually_exclusive_group()
g.add_argument("--public", action="store_true", help="przekład wolno rozpowszechniać z programem")
g.add_argument("--private", action="store_true", help="tylko do własnego użytku")
ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
a = ap.parse_args()
db = sqlite3.connect(a.db)
row = db.execute("SELECT id, license, private FROM translations WHERE code=?", (a.code,)).fetchone()
if not row: raise SystemExit("Brak przekładu " + a.code)
if a.license is not None: db.execute("UPDATE translations SET license=? WHERE id=?", (a.license, row[0]))
if a.public: db.execute("UPDATE translations SET private=0 WHERE id=?", (row[0],))
if a.private: db.execute("UPDATE translations SET private=1 WHERE id=?", (row[0],))
db.commit()
print(a.code, "->", db.execute("SELECT license, private FROM translations WHERE id=?", (row[0],)).fetchone())
