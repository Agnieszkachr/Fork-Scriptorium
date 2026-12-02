#!/usr/bin/env python3
"""
Biblia Studio - budowa bazy SQLite z tekstów źródłowych.

Użycie (PowerShell):
    python build_db.py
    python build_db.py --src D:\\projekty\\zrodla --out D:\\projekty\\Biblia_data\\biblia.db

Źródła (domyślnie w D:\\projekty\\zrodla):
    btp\\*.rtf       Biblia Tysiąclecia (eksport z BibleWorks, PRYWATNY)
    bg\\*.rtf        Biblia Gdańska (eksport z BibleWorks, PRYWATNY)
    oshb\\wlc\\*.xml  Open Scriptures Hebrew Bible (CC BY 4.0)
    sblgnt\\*.txt    MorphGNT SBLGNT (tekst: SBLGNT EULA, analiza: CC BY-SA)
"""
import argparse, glob, os, re, sqlite3, sys, unicodedata
import xml.etree.ElementTree as ET

# (bw, osis, skrót PL, nazwa PL, testament) - kolejność jak w Biblii Tysiąclecia
BOOKS = [
 ("Gen","Gen","Rdz","Księga Rodzaju","OT"),("Exo","Exod","Wj","Księga Wyjścia","OT"),
 ("Lev","Lev","Kpł","Księga Kapłańska","OT"),("Num","Num","Lb","Księga Liczb","OT"),
 ("Deu","Deut","Pwt","Księga Powtórzonego Prawa","OT"),("Jos","Josh","Joz","Księga Jozuego","OT"),
 ("Jdg","Judg","Sdz","Księga Sędziów","OT"),("Rut","Ruth","Rt","Księga Rut","OT"),
 ("1Sa","1Sam","1 Sm","1 Księga Samuela","OT"),("2Sa","2Sam","2 Sm","2 Księga Samuela","OT"),
 ("1Ki","1Kgs","1 Krl","1 Księga Królewska","OT"),("2Ki","2Kgs","2 Krl","2 Księga Królewska","OT"),
 ("1Ch","1Chr","1 Krn","1 Księga Kronik","OT"),("2Ch","2Chr","2 Krn","2 Księga Kronik","OT"),
 ("Ezr","Ezra","Ezd","Księga Ezdrasza","OT"),("Neh","Neh","Ne","Księga Nehemiasza","OT"),
 ("Tob","","Tb","Księga Tobiasza","DC"),("Jdt","","Jdt","Księga Judyty","DC"),
 ("Est","Esth","Est","Księga Estery","OT"),
 ("1Ma","","1 Mch","1 Księga Machabejska","DC"),("2Ma","","2 Mch","2 Księga Machabejska","DC"),
 ("Job","Job","Hi","Księga Hioba","OT"),("Psa","Ps","Ps","Księga Psalmów","OT"),
 ("Pro","Prov","Prz","Księga Przysłów","OT"),("Ecc","Eccl","Koh","Księga Koheleta","OT"),
 ("Sol","Song","Pnp","Pieśń nad Pieśniami","OT"),
 ("Wis","","Mdr","Księga Mądrości","DC"),("Sir","","Syr","Mądrość Syracha","DC"),
 ("Isa","Isa","Iz","Księga Izajasza","OT"),("Jer","Jer","Jr","Księga Jeremiasza","OT"),
 ("Lam","Lam","Lm","Lamentacje","OT"),("Bar","","Ba","Księga Barucha","DC"),
 ("Eze","Ezek","Ez","Księga Ezechiela","OT"),("Dan","Dan","Dn","Księga Daniela","OT"),
 ("Hos","Hos","Oz","Księga Ozeasza","OT"),("Joe","Joel","Jl","Księga Joela","OT"),
 ("Amo","Amos","Am","Księga Amosa","OT"),("Oba","Obad","Ab","Księga Abdiasza","OT"),
 ("Jon","Jonah","Jon","Księga Jonasza","OT"),("Mic","Mic","Mi","Księga Micheasza","OT"),
 ("Nah","Nah","Na","Księga Nahuma","OT"),("Hab","Hab","Ha","Księga Habakuka","OT"),
 ("Zep","Zeph","So","Księga Sofoniasza","OT"),("Hag","Hag","Ag","Księga Aggeusza","OT"),
 ("Zec","Zech","Za","Księga Zachariasza","OT"),("Mal","Mal","Ml","Księga Malachiasza","OT"),
 ("Mat","","Mt","Ewangelia wg św. Mateusza","NT"),("Mar","","Mk","Ewangelia wg św. Marka","NT"),
 ("Luk","","Łk","Ewangelia wg św. Łukasza","NT"),("Joh","","J","Ewangelia wg św. Jana","NT"),
 ("Act","","Dz","Dzieje Apostolskie","NT"),("Rom","","Rz","List do Rzymian","NT"),
 ("1Co","","1 Kor","1 List do Koryntian","NT"),("2Co","","2 Kor","2 List do Koryntian","NT"),
 ("Gal","","Ga","List do Galatów","NT"),("Eph","","Ef","List do Efezjan","NT"),
 ("Phi","","Flp","List do Filipian","NT"),("Col","","Kol","List do Kolosan","NT"),
 ("1Th","","1 Tes","1 List do Tesaloniczan","NT"),("2Th","","2 Tes","2 List do Tesaloniczan","NT"),
 ("1Ti","","1 Tm","1 List do Tymoteusza","NT"),("2Ti","","2 Tm","2 List do Tymoteusza","NT"),
 ("Tit","","Tt","List do Tytusa","NT"),("Phm","","Flm","List do Filemona","NT"),
 ("Heb","","Hbr","List do Hebrajczyków","NT"),("Jam","","Jk","List św. Jakuba","NT"),
 ("1Pe","","1 P","1 List św. Piotra","NT"),("2Pe","","2 P","2 List św. Piotra","NT"),
 ("1Jo","","1 J","1 List św. Jana","NT"),("2Jo","","2 J","2 List św. Jana","NT"),
 ("3Jo","","3 J","3 List św. Jana","NT"),("Jud","","Jud","List św. Judy","NT"),
 ("Rev","","Ap","Apokalipsa św. Jana","NT"),
]
# pliki MorphGNT -> skrót BibleWorks
GNT = {"Mt":"Mat","Mk":"Mar","Lk":"Luk","Jn":"Joh","Ac":"Act","Ro":"Rom","1Co":"1Co","2Co":"2Co",
       "Ga":"Gal","Eph":"Eph","Php":"Phi","Col":"Col","1Th":"1Th","2Th":"2Th","1Ti":"1Ti","2Ti":"2Ti",
       "Tit":"Tit","Phm":"Phm","Heb":"Heb","Jas":"Jam","1Pe":"1Pe","2Pe":"2Pe","1Jn":"1Jo","2Jn":"2Jo",
       "3Jn":"3Jo","Jud":"Jud","Re":"Rev"}

SCHEMA = """
PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
CREATE TABLE books(id INTEGER PRIMARY KEY, bw TEXT UNIQUE, osis TEXT, short_pl TEXT,
                   name_pl TEXT, testament TEXT, ord INTEGER);
CREATE TABLE translations(id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, lang TEXT,
                          rtl INTEGER DEFAULT 0, has_tokens INTEGER DEFAULT 0,
                          license TEXT, private INTEGER DEFAULT 0);
CREATE TABLE verses(id INTEGER PRIMARY KEY, translation_id INTEGER, book_id INTEGER,
                    chapter INTEGER, verse INTEGER, text TEXT, search_text TEXT,
                    UNIQUE(translation_id, book_id, chapter, verse));
CREATE TABLE tokens(id INTEGER PRIMARY KEY, translation_id INTEGER, book_id INTEGER,
                    chapter INTEGER, verse INTEGER, pos INTEGER, text TEXT, norm TEXT,
                    lemma TEXT, strong TEXT, morph TEXT, gloss_pl TEXT);
CREATE INDEX ix_tokens_verse ON tokens(translation_id, book_id, chapter, verse, pos);
CREATE INDEX ix_tokens_strong ON tokens(strong);
CREATE INDEX ix_tokens_norm ON tokens(translation_id, norm);
CREATE TABLE lexicon(strong TEXT PRIMARY KEY, lemma TEXT, translit TEXT,
                     gloss_en TEXT, gloss_pl TEXT, definition TEXT);
CREATE VIRTUAL TABLE verses_fts USING fts5(search_text, content='verses', content_rowid='id',
                                           tokenize='unicode61');
"""

def strip_marks(s):
    """Usuwa znaki łączące (niqqud, akcenty greckie, polskie ogonki) i zwraca NFC."""
    d = unicodedata.normalize("NFD", s)
    return unicodedata.normalize("NFC", "".join(c for c in d if unicodedata.category(c) != "Mn"))

def search_norm(s):
    s = s.replace("ł", "l").replace("Ł", "L")
    s = strip_marks(s).lower().replace("ς", "σ")
    s = re.sub(r"[^\w\s]|_", " ", s)          # interpunkcja, maqqef, sof pasuk -> spacja
    return re.sub(r"\s+", " ", s).strip()

# ---------- Teksty polskie (RTF z BibleWorks) ----------
RTF_VERSE = re.compile(r"\{\\f0 \\fs24\\ltrch\\lang1033 ([^}]*?)\s*\}\{\\f6\\fs32 (.*?)\}\\par", re.S)
def read_rtf_bible(files):
    out = {}
    for f in files:
        raw = open(f, "rb").read().decode("latin-1")
        for m in RTF_VERSE.finditer(raw):
            ref, txt = m.group(1).strip(), m.group(2)
            # polskie znaki są zapisane w Windows-1250, choć plik deklaruje 1252
            txt = re.sub(r"\\'([0-9a-f]{2})", lambda x: bytes([int(x.group(1), 16)]).decode("cp1250"), txt)
            mm = re.match(r"(\w+)\s+(\d+):(\d+)$", ref)
            if mm:
                out[(mm.group(1), int(mm.group(2)), int(mm.group(3)))] = txt.strip()
    return out

# ---------- OSHB ----------
NS = "{http://www.bibletechnologies.net/2003/OSIS/namespace}"
def read_oshb(path, osis2bw):
    """Zwraca listę (bw, rozdział, werset, [tokeny], tekst_wersetu)."""
    res = []
    tree = ET.parse(path)
    for v in tree.iter(NS + "verse"):
        osis = v.get("osisID")
        if not osis: continue
        b, c, vs = osis.split()[0].split(".")
        bw = osis2bw.get(b)
        if not bw: continue
        toks, text, pos = [], "", 0
        for el in v:
            if el.tag == NS + "w":
                word = "".join(el.itertext()).replace("/", "")
                lemma = el.get("lemma", "")
                nums = re.findall(r"(\d+)(?:\s+([a-z]))?", lemma)
                strong = "H" + nums[-1][0] if nums else None   # słowo główne = ostatni numer
                pos += 1
                toks.append((pos, word, strip_marks(word).replace("־", ""), lemma, strong, el.get("morph")))
                text += (" " if text and not text.endswith("־") else "") + word
            elif el.tag == NS + "seg":
                text += "".join(el.itertext())     # maqqef lub sof pasuk dokleja się bez spacji
        res.append((bw, int(c), int(vs), toks, text.strip()))
    return res

# ---------- MorphGNT ----------
def read_morphgnt(path):
    verses = {}
    for line in open(path, encoding="utf-8"):
        p = line.rstrip("\n").split(" ")
        if len(p) < 7: continue
        ref, pos_, parse, text, word, norm, lemma = p[:7]
        ch, vs = int(ref[2:4]), int(ref[4:6])
        verses.setdefault((ch, vs), []).append((pos_, parse, text, word, norm, lemma))
    return verses

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=r"D:\projekty\zrodla")
    ap.add_argument("--out", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    if os.path.exists(a.out): os.remove(a.out)
    db = sqlite3.connect(a.out); db.executescript(SCHEMA)

    for i, (bw, osis, sh, nm, t) in enumerate(BOOKS, 1):
        db.execute("INSERT INTO books VALUES(?,?,?,?,?,?,?)", (i, bw, osis, sh, nm, t, i))
    bid = {bw: i for i, (bw, *_r) in enumerate(BOOKS, 1)}
    osis2bw = {o: bw for bw, o, *_r in BOOKS if o}

    def add_tr(code, name, lang, rtl, has_tokens, lic, priv):
        return db.execute("INSERT INTO translations(code,name,lang,rtl,has_tokens,license,private) VALUES(?,?,?,?,?,?,?)",
                          (code, name, lang, rtl, has_tokens, lic, priv)).lastrowid
    def add_verse(tid, bw, c, v, text):
        db.execute("INSERT OR REPLACE INTO verses(translation_id,book_id,chapter,verse,text,search_text) VALUES(?,?,?,?,?,?)",
                   (tid, bid[bw], c, v, text, search_norm(text)))

    # 1) polskie przekłady
    for code, name, folder, lic in [
        ("BT", "Biblia Tysiąclecia (wyd. 4)", "btp", "Prawa autorskie Pallottinum - tylko użytek prywatny"),
        ("BG", "Biblia Gdańska (1632)", "bg", "Moduł BibleWorks - tylko użytek prywatny")]:
        files = sorted(glob.glob(os.path.join(a.src, folder, "*.rtf")))
        if not files: print(f"[!] brak plików RTF w {folder}"); continue
        data = read_rtf_bible(files)
        tid = add_tr(code, name, "pl", 0, 0, lic, 1)
        unknown = set()
        for (bw, c, v), txt in data.items():
            if bw in bid: add_verse(tid, bw, c, v, txt)
            else: unknown.add(bw)
        print(f"{code}: {len(data)} wersetów" + (f"  [nieznane księgi: {unknown}]" if unknown else ""))

    # 2) hebrajski OSHB
    tid = add_tr("OSHB", "Open Scriptures Hebrew Bible (Kodeks Leningradzki)", "he", 1, 1,
                 "CC BY 4.0 - Open Scriptures / Westminster Leningrad Codex", 0)
    n_v = n_t = 0
    for f in sorted(glob.glob(os.path.join(a.src, "oshb", "wlc", "*.xml"))):
        if os.path.basename(f) == "VerseMap.xml": continue
        for bw, c, v, toks, text in read_oshb(f, osis2bw):
            add_verse(tid, bw, c, v, text); n_v += 1
            db.executemany("INSERT INTO tokens(translation_id,book_id,chapter,verse,pos,text,norm,lemma,strong,morph) VALUES(?,?,?,?,?,?,?,?,?,?)",
                           [(tid, bid[bw], c, v, *t) for t in toks]); n_t += len(toks)
    print(f"OSHB: {n_v} wersetów, {n_t} słów")

    # 3) grecki SBLGNT
    tid = add_tr("SBLGNT", "SBL Greek New Testament (MorphGNT)", "grc", 0, 1,
                 "Tekst: SBLGNT EULA; analiza morfologiczna: CC BY-SA 3.0 (MorphGNT)", 0)
    n_v = n_t = 0
    for f in sorted(glob.glob(os.path.join(a.src, "sblgnt", "*-morphgnt.txt"))):
        code = os.path.basename(f).split("-")[1]
        bw = GNT.get(code)
        if not bw: print("[!] nieznana księga", f); continue
        for (c, v), words in sorted(read_morphgnt(f).items()):
            add_verse(tid, bw, c, v, " ".join(w[2] for w in words)); n_v += 1
            db.executemany("INSERT INTO tokens(translation_id,book_id,chapter,verse,pos,text,norm,lemma,strong,morph) VALUES(?,?,?,?,?,?,?,?,?,?)",
                           [(tid, bid[bw], c, v, i, w[2], search_norm(w[3]), w[5], None, w[0] + " " + w[1])
                            for i, w in enumerate(words, 1)]); n_t += len(words)
    print(f"SBLGNT: {n_v} wersetów, {n_t} słów")

    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    db.commit(); db.execute("VACUUM"); db.close()
    print("Gotowe:", a.out, f"({os.path.getsize(a.out)/1e6:.1f} MB)")

if __name__ == "__main__":
    main()
