# -*- coding: utf-8 -*-
"""
Import Septuaginty (Rahlfs 1935, opracowanie CBLC / Andrews University na bazie danych CATSS) do biblia.db.

Źródło:  https://github.com/CenterBLC/LXX   (format Text-Fabric)
Licencja: CC BY-NC 4.0 (tylko użytek niekomercyjny, z podaniem źródła; dane pochodzą z CATSS/CCAT,
          University of Pennsylvania - przy rozpowszechnianiu zachowaj informację o tym źródle).

Przygotowanie (raz; Text-Fabric masz już po imporcie Qumran):
    git clone --depth 1 https://github.com/CenterBLC/LXX.git D:\\projekty\\zrodla\\lxx_blc

Użycie:
    python import_lxx_tf.py --check
    python import_lxx_tf.py --code LXXR --name "Septuaginta (Rahlfs 1935, CBLC)"

Słowa dostają formę podstawową, numer Stronga i analizę morfologiczną (kody CATSS zamieniane na format
MorphGNT, żeby działały dymki i panel analizy tak jak w SBLGNT).
"""
import argparse, glob, os, re, sqlite3
from build_db import search_norm
from add_words import build_words
from extra_books import ensure_book

BOOKS = {  # kod TF -> kod BibleWorks
 "Gen":"Gen","Exod":"Exo","Lev":"Lev","Num":"Num","Deut":"Deu","Josh":"Jos","Judg":"Jdg","Ruth":"Rut",
 "1Sam":"1Sa","2Sam":"2Sa","1Kgs":"1Ki","2Kgs":"2Ki","1Chr":"1Ch","2Chr":"2Ch","1Esdr":"1Es",
 "Esth":"Est","Jdt":"Jdt","TobBA":"Tob","TobS":"Tbs","1Mac":"1Ma","2Mac":"2Ma","3Mac":"3Ma","4Mac":"4Ma",
 "Ps":"Psa","Od":"Ode","Prov":"Pro","Qoh":"Ecc","Cant":"Sol","Job":"Job","Wis":"Wis","Sir":"Sir","PsSol":"Pss",
 "Hos":"Hos","Amos":"Amo","Mic":"Mic","Joel":"Joe","Obad":"Oba","Jonah":"Jon","Nah":"Nah","Hab":"Hab",
 "Zeph":"Zep","Hag":"Hag","Zech":"Zec","Mal":"Mal","Isa":"Isa","Jer":"Jer","Bar":"Bar","Lam":"Lam",
 "EpJer":"Epj","Ezek":"Eze","Dan":"Dan","Sus":"Sus","Bel":"Bel",
}
# 2Esdr = Ezdrasz (rozdz. 1-10) + Nehemiasz (rozdz. 11-23 -> 1-13); wersje Teodocjona (DanTh, BelTh, SusTh) pomijamy

POS = {"N":"N-","V":"V-","RA":"RA","C":"C-","P":"P-","RD":"RD","A":"A-","RP":"RP","D":"D-","X":"X-","RR":"RR",
       "M":"A-","RI":"RI","I":"I-","RX":"RP"}

def catss_to_morphgnt(m):
    """Kod CATSS (np. V.AAI3S, N.DSF, RA.NSM) -> "V- 3AAI-S--" (jak w MorphGNT). None, gdy nie umiemy."""
    if not m: return None
    head, _, rest = m.partition(".")
    pos = POS.get(head.split("+")[-1])
    if not pos: return None
    p = ["-"] * 8      # osoba, czas, strona, tryb, przypadek, liczba, rodzaj, stopień
    if pos == "V-":
        if len(rest) < 3: return None
        p[1], p[2], p[3] = rest[0], rest[1], rest[2]
        tail = rest[3:]
        if p[3] == "P" and len(tail) >= 2:          # imiesłów: przypadek, liczba, rodzaj
            p[4], p[5] = tail[0], tail[1]
            if len(tail) > 2: p[6] = tail[2]
        elif tail:                                   # osoba, liczba
            p[0] = tail[0]
            if len(tail) > 1: p[5] = tail[1]
    elif rest:
        r = rest
        if len(r) >= 1: p[4] = r[0]
        if len(r) >= 2: p[5] = r[1]
        if len(r) >= 3: p[6] = r[2]
        if len(r) >= 4: p[7] = r[3]
    return pos + " " + "".join(p)

def strong_of(F, w):
    """Numer Stronga słowa z danych CBLC (cecha nazywa się 'strong'); zapis jako G1234, bez Stronga -> None."""
    f = getattr(F, "strong", None) or getattr(F, "strongs", None)
    if f is None: return None
    v = f.v(w)
    if v in (None, "", 0, "0"): return None
    v = str(v).strip()
    return "G" + v if v.isdigit() else v

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lxx", default=r"D:\projekty\zrodla\lxx_blc")
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    ap.add_argument("--code", default="LXXR")
    ap.add_argument("--name", default="Septuaginta (Rahlfs 1935, CBLC)")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    from tf.fabric import Fabric
    tf = sorted(glob.glob(os.path.join(a.lxx, "tf", "*")))
    if not tf: raise SystemExit("Nie znaleziono katalogu tf w " + a.lxx)
    TF = Fabric(locations=tf[-1], silent="deep")
    api = TF.loadAll(silent="deep")
    F, L = api.F, api.L

    rows = []      # (bw, chapter, verse, [słowa])
    skipped = {}
    for b in F.otype.s("book"):
        tfb = F.book.v(b)
        for ch in L.d(b, "chapter"):
            c = F.chapter.v(ch)
            for v in L.d(ch, "verse"):
                vs = F.verse.v(v)
                if tfb == "2Esdr":
                    bw, cc = ("Ezr", c) if c <= 10 else ("Neh", c - 10)
                elif tfb == "Sir" and c == 0:
                    bw, cc = "Sip", 1            # prolog Syracha jako osobne dzieło
                else:
                    bw, cc = BOOKS.get(tfb), c
                if not bw: skipped[tfb] = skipped.get(tfb, 0) + 1; continue
                try: cc, vv = int(cc), int(vs)
                except (TypeError, ValueError): skipped[f"{tfb} {c}:{vs}"] = 1; continue
                rows.append((bw, cc, vv, L.d(v, "word")))
    print(f"Wersetów: {len(rows)}, pominięte: {skipped or 'brak'}")
    if a.check: return

    db = sqlite3.connect(a.db)
    bid = {bw: i for i, bw in db.execute("SELECT id, bw FROM books")}
    old = db.execute("SELECT id FROM translations WHERE code=?", (a.code,)).fetchone()
    lic = "CC BY-NC 4.0 - Rahlfs 1935; CBLC (Andrews University) na podstawie danych CATSS/CCAT (University of Pennsylvania); tylko użytek niekomercyjny"
    if old:
        tid = old[0]
        db.execute("DELETE FROM verses WHERE translation_id=?", (tid,))
        db.execute("DELETE FROM tokens WHERE translation_id=?", (tid,))
        db.execute("UPDATE translations SET name=?, lang='grc', rtl=0, has_tokens=1, license=?, private=0 WHERE id=?", (a.name, lic, tid))
    else:
        tid = (db.execute("SELECT MAX(id) FROM translations").fetchone()[0] or 0) + 1
        db.execute("INSERT INTO translations(id,code,name,lang,rtl,has_tokens,license,private) VALUES(?,?,?,?,0,1,?,0)",
                   (tid, a.code, a.name, "grc", lic))
    n_v = n_t = 0
    for bw, c, v, words in rows:
        if bw not in bid and ensure_book(db, bw, bid) is None:
            raise SystemExit("Brak księgi w bazie: " + bw)
        text = " ".join(F.word.v(w) for w in words)
        db.execute("INSERT OR REPLACE INTO verses(translation_id,book_id,chapter,verse,text,search_text) VALUES(?,?,?,?,?,?)",
                   (tid, bid[bw], c, v, text, search_norm(text))); n_v += 1
        db.executemany("INSERT INTO tokens(translation_id,book_id,chapter,verse,pos,text,norm,lemma,strong,morph) VALUES(?,?,?,?,?,?,?,?,?,?)",
                       [(tid, bid[bw], c, v, i, F.word.v(w), search_norm(F.word.v(w)), F.lex_utf8.v(w), strong_of(F, w),
                         catss_to_morphgnt(F.morphology.v(w))) for i, w in enumerate(words, 1)])
        n_t += len(words)
    db.execute("CREATE TABLE IF NOT EXISTS credits(name TEXT, license TEXT, url TEXT)")
    if not db.execute("SELECT 1 FROM credits WHERE name LIKE 'Septuaginta (Rahlfs%'").fetchone():
        db.execute("INSERT INTO credits VALUES(?,?,?)", ("Septuaginta (Rahlfs 1935) - CBLC / CATSS", "CC BY-NC 4.0", "https://github.com/CenterBLC/LXX"))
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    print("Odbudowa listy słów do podpowiedzi:", build_words(db))
    db.commit(); db.close()
    print(f"Zaimportowano {a.code}: {n_v} wersetów, {n_t} słów.")

if __name__ == "__main__":
    main()
