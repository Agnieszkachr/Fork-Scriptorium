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
    hebrewlex\\       Open Scriptures HebrewLexicon (git clone)
    strongs\\greek\\ Strong's Greek Dictionary (git clone)
    stepbible\\Lexicons\\  STEPBible-Data (git clone), pełne hasła
    sblgnt\\*.txt    MorphGNT SBLGNT (tekst: SBLGNT EULA, analiza: CC BY-SA)
"""
import argparse, glob, html, json, os, re, sqlite3, sys, unicodedata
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
CREATE TABLE credits(name TEXT, license TEXT, url TEXT);
CREATE TABLE lexicon_full(strong TEXT PRIMARY KEY, source TEXT, form TEXT, gloss TEXT, html TEXT);
CREATE VIRTUAL TABLE verses_fts USING fts5(search_text, content='verses', content_rowid='id',
                                           tokenize='unicode61');
"""

def strip_marks(s):
    """Usuwa znaki łączące (niqqud, akcenty greckie, polskie ogonki) i zwraca NFC."""
    d = unicodedata.normalize("NFD", s)
    return unicodedata.normalize("NFC", "".join(c for c in d if unicodedata.category(c) != "Mn"))

def search_norm(s):
    s = s.replace("æ", "ae").replace("Æ", "AE").replace("œ", "oe").replace("Œ", "OE")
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


# ---------- Słowniki (Strong) ----------
def xml_text(el):
    """Tekst elementu; odnośniki <w src="H24">24</w> zamieniamy na 'H24'."""
    out = el.text or ""
    for ch in el:
        out += ("H" + ch.get("src")[1:]) if (ch.tag == "w" and (ch.get("src") or "").startswith("H")) else xml_text(ch)
        out += ch.tail or ""
    return out

def clean(s):
    return re.sub(r"\s+", " ", s or "").strip()

def load_hebrew_lexicon(db, folder):
    strong_xml = os.path.join(folder, "HebrewStrong.xml")
    index_xml = os.path.join(folder, "LexicalIndex.xml")
    if not (os.path.exists(strong_xml) and os.path.exists(index_xml)):
        print("[!] brak słownika hebrajskiego (folder hebrewlex)"); return 0
    # krótkie glosy (BDB): klucz "1254a" (numer + litera) oraz "1254" (pierwsze hasło)
    gloss = {}
    for _id, body in re.findall(r'<entry id="(\w+)">(.*?)</entry>', open(index_xml, encoding="utf-8").read(), re.S):
        x = re.search(r'strong="(\d+)"(?: aug="([a-z])")?', body) or None
        d = re.search(r"<def>(.*?)</def>", body, re.S)
        if not (x and d): continue
        g = clean(re.sub(r"<[^>]+>", "", d.group(1)))
        if x.group(2) == "a": gloss[x.group(1)] = g          # bez litery: hasło "a" jest podstawowe
        else: gloss.setdefault(x.group(1), g)
        if x.group(2): gloss.setdefault(x.group(1) + x.group(2), g)
    n = 0
    root = ET.parse(strong_xml).getroot()
    for e in root.iter():
        if e.tag.split("}")[-1] != "entry" or not (e.get("id") or "").startswith("H"): continue
        num = e.get("id")[1:]
        w = next((c for c in e if c.tag.split("}")[-1] == "w"), None)
        if w is None: continue
        parts = []
        for tag in ("source", "meaning", "usage"):
            c = next((c for c in e if c.tag.split("}")[-1] == tag), None)
            if c is not None: parts.append(clean(xml_text(c)))
        definition = " ".join(p for p in parts if p)
        row = ("H" + num, clean("".join(w.itertext())), w.get("xlit"), None, None, definition)
        db.execute("INSERT OR REPLACE INTO lexicon VALUES(?,?,?,?,?,?)", (row[0], row[1], row[2], gloss.get(num), None, definition)); n += 1
        for letter in "abcdefghijklmnop":
            if (num + letter) in gloss:
                db.execute("INSERT OR REPLACE INTO lexicon VALUES(?,?,?,?,?,?)",
                           ("H" + num + letter, row[1], row[2], gloss[num + letter], None, definition))
    return n

def exact_key(lem):
    """Lemat z zachowaniem akcentów."""
    return unicodedata.normalize("NFC", lem)

# Lematy MorphGNT, których pisownia różni się od słownika Stronga (sprawdzone z definicjami Stronga)
GREEK_ALIAS = {
    "οἶδα": "εἴδω", "Μωϋσῆς": "Μωσεύς", "Δαυίδ": "Δαβίδ", "δείκνυμι": "δεικνύω",
    "ἐλεάω": "ἐλεέω", "ἐπικαλέω": "ἐπικαλέομαι", "Μαριάμ": "Μαρία", "ἕνεκεν": "ἕνεκα",
    "γρηγορέω": "γρηγορεύω", "τεσσεράκοντα": "τεσσαράκοντα", "κράβαττος": "κράββατος",
    "ἀφίσταμαι": "ἀφίστημι", "ἀμφότεροι": "ἀμφότερος", "συνίστημι": "συνιστάω",
    "δάκρυον": "δάκρυ", "χρυσοῦς": "χρύσεος", "πίμπλημι": "πλήθω",
}

def load_greek_lexicon(db, folder):
    f = os.path.join(folder, "greek", "strongs-greek-dictionary.js")
    if not os.path.exists(f):
        print("[!] brak słownika greckiego (folder strongs)"); return 0
    t = open(f, encoding="utf-8").read()
    d = json.loads(t[t.find("{"): t.rfind("}") + 1])
    by_lemma = {}
    by_exact = {}
    for k, v in d.items():
        by_exact.setdefault(exact_key(v.get("lemma", "")), []).append(k)
    for k, v in d.items():
        short = clean(v.get("strongs_def", "")).split(";")[0].strip(" :,")
        full = clean(" ".join([v.get("derivation", ""), v.get("strongs_def", ""), "KJV: " + v.get("kjv_def", "").lstrip("-")]))
        db.execute("INSERT OR REPLACE INTO lexicon VALUES(?,?,?,?,?,?)",
                   (k, v.get("lemma"), v.get("translit"), short[:120], None, full))
        by_lemma.setdefault(search_norm(v.get("lemma", "")), []).append(k)
    # numery Stronga dla słów greckich: dopasowanie po lemacie (bez akcentów)
    tid = db.execute("SELECT id FROM translations WHERE code='SBLGNT'").fetchone()
    if not tid: return len(d)
    tid = tid[0]
    lemmas = [r[0] for r in db.execute("SELECT DISTINCT lemma FROM tokens WHERE translation_id=?", (tid,))]
    unique = ambiguous = missing = 0
    amb_list, miss_list = [], []
    def candidates(lem):
        c = by_exact.get(exact_key(lem), [])           # 1) pisownia z akcentami (odróżnia εἰς od εἷς, οὐ od οὗ)
        if c: return c
        if lem in GREEK_ALIAS:                          # 2) ręcznie sprawdzone różnice pisowni
            c = by_exact.get(exact_key(GREEK_ALIAS[lem]), [])
            if c: return c
        """Różnice w pisowni lematów MorphGNT i słownika Stronga (formy med.-pas., końcówki w nawiasach)."""
        forms = [lem, re.sub(r"\(.*?\)", "", lem), lem.replace("(", "").replace(")", "")]
        for f in list(forms):
            n = search_norm(f)
            if n.endswith("ομαι"):
                forms += [n[:-4] + "ω", n[:-4] + "εω"]
        for f in forms:
            c = by_lemma.get(search_norm(f), [])
            if len(c) > 1 and exact_key(f) == strip_marks(f):   # lemat bez akcentu = forma enklityczna (gravis)
                g = [k for k in c if "\u0300" in unicodedata.normalize("NFD", d[k]["lemma"])]
                if len(g) == 1: return g
            if c: return c
        return []
    for lem in lemmas:
        c = candidates(lem)
        if len(c) == 1:
            db.execute("UPDATE tokens SET strong=? WHERE translation_id=? AND lemma=?", (c[0], tid, lem)); unique += 1
        elif len(c) > 1: ambiguous += 1; amb_list.append((lem, c))
        else: missing += 1; miss_list.append(lem)
    print(f"Grecki Strong (po lemacie): jednoznacznie {unique}, niejednoznacznie {ambiguous}, brak {missing} (z {len(lemmas)} lematów)")
    if amb_list or miss_list:
        with open(os.path.join(os.path.dirname(os.path.abspath(a_out[0])), "greek_strong_do_przejrzenia.txt"), "w", encoding="utf-8") as fh:
            fh.write("NIEJEDNOZNACZNE:\n" + "\n".join(f"{l}\t{','.join(c)}" for l, c in amb_list))
            fh.write("\n\nBRAK:\n" + "\n".join(miss_list))
    return len(d)

a_out = [""]

# ---------- Pełne hasła słownikowe (STEPBible, CC BY 4.0) ----------
# Kody ksiąg używane w odnośnikach STEPBible -> skróty BibleWorks używane w naszej bazie
STEP_BOOK = {
 "Gen":"Gen","Exo":"Exo","Lev":"Lev","Num":"Num","Deu":"Deu","Jos":"Jos","Jdg":"Jdg","Rut":"Rut",
 "1Sa":"1Sa","2Sa":"2Sa","1Ki":"1Ki","2Ki":"2Ki","1Ch":"1Ch","2Ch":"2Ch","Ezr":"Ezr","Neh":"Neh",
 "Est":"Est","Job":"Job","Psa":"Psa","Pss":"Psa","PSS":"Psa","Pro":"Pro","Ecc":"Ecc","Sng":"Sol",
 "Isa":"Isa","Jer":"Jer","Lam":"Lam","Ezk":"Eze","Dan":"Dan","Hos":"Hos","Jol":"Joe","Amo":"Amo",
 "Oba":"Oba","Jon":"Jon","Mic":"Mic","Nam":"Nah","Hab":"Hab","Zep":"Zep","Hag":"Hag","Zec":"Zec",
 "Mal":"Mal","Mat":"Mat","Matt":"Mat","Mrk":"Mar","Mark":"Mar","Luk":"Luk","Luke":"Luk","Jhn":"Joh",
 "John":"Joh","Act":"Act","Acts":"Act","Rom":"Rom","1Co":"1Co","1Cor":"1Co","2Co":"2Co","Gal":"Gal",
 "Eph":"Eph","Php":"Phi","Phil":"Phi","Col":"Col","1Th":"1Th","2Th":"2Th","1Ti":"1Ti","1Tim":"1Ti",
 "2Ti":"2Ti","2Tim":"2Ti","Tit":"Tit","Phm":"Phm","Heb":"Heb","Jas":"Jam","1Pe":"1Pe","1Pet":"1Pe",
 "2Pe":"2Pe","2Pet":"2Pe","1Jn":"1Jo","1Jo":"1Jo","2Jn":"2Jo","3Jn":"3Jo","Jud":"Jud","Jude":"Jud",
 "Rev":"Rev","Tob":"Tob","Jdt":"Jdt","1Ma":"1Ma","1Mac":"1Ma","2Ma":"2Ma","2Mac":"2Ma","Wis":"Wis",
 "Sir":"Sir","Bar":"Bar",
}

def step_inline(s):
    """Bezpieczny HTML z fragmentu hasła: zostają tylko <b>, <i> i odnośniki do wersetów."""
    out, stack = [], []
    for part in re.split(r"(<[^>]*>)", s):
        if not part: continue
        if part.startswith("<"):
            low = part.lower().strip()
            m = re.match(r"<ref='([^']*)'", part, re.I)
            if m:
                r = re.match(r"\s*([1-3]?[A-Za-z]+)\.(\d+)\.(\d+)", m.group(1))
                bw = STEP_BOOK.get(r.group(1)) if r else None
                if bw:
                    out.append(f'<a class="ref" data-ref="{bw}.{r.group(2)}.{r.group(3)}">'); stack.append("a")
                else:
                    out.append('<span class="ref off">'); stack.append("span")
            elif low == "</ref>":
                if stack and stack[-1] in ("a", "span"): out.append(f"</{stack.pop()}>")
            elif low in ("<b>", "<i>"):
                out.append(low); stack.append(low[1])
            elif low in ("</b>", "</i>"):
                if stack and stack[-1] == low[2]: out.append(low); stack.pop()
            continue
        out.append(html.escape(html.unescape(part), quote=False))
    while stack: out.append(f"</{stack.pop()}>")
    return "".join(out)

def plain(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s)).replace("_", " ").strip()

def greek_marker(t):
    if re.match(r"[IVX]+\.(\s|$)", t): return "R"
    if re.match(r"\d+\.(\s|$)", t): return "N"
    if re.match(r"\(?[a-z]\)", t) or re.match(r"[a-z]\.(\s|$)", t): return "L"
    if re.match(r"\(?[α-ω]\)", t): return "G"
    return None

def render_greek(raw):
    out, stack, first = [], [], True
    for line in re.split(r"<br\s*/?>", raw, flags=re.I):
        t = plain(line)
        if not t: continue
        m = greek_marker(t)
        if m:
            if m in stack:
                del stack[stack.index(m) + 1:]; d = stack.index(m)
            else:
                stack.append(m); d = len(stack) - 1
        else:
            d = 0
        out.append(f'<div class="lx d{min(d, 3)}{" head" if first else ""}">{step_inline(line.lstrip(" _"))}</div>')
        first = False
    return "".join(out)

def render_hebrew(raw):
    out = []
    for line in re.split(r"<br\s*/?>", raw, flags=re.I):
        t = plain(line)
        if not t: continue
        m = re.match(r"(\d+)([a-z]?)(\d*)([a-z]?)\)", t)
        d = 0
        if m: d = 1 * bool(m.group(2)) + 1 * bool(m.group(3)) + 1 * bool(m.group(4)) if m.group(2) else 0
        out.append(f'<div class="lx d{min(d, 3)}">{step_inline(line.strip())}</div>')
    return "".join(out)

def load_step_lexicons(db, folder):
    lex = os.path.join(folder, "Lexicons")
    n = 0
    for pat, render, source in [
        ("TBESG*", render_greek, "Abbott-Smith (Translators Brief Lexicon, STEPBible / Tyndale House, CC BY 4.0)"),
        ("TBESH*", render_hebrew, "BDB w skrócie (STEPBible / Tyndale House, CC BY 4.0; treść wg Online Bible © L. Pierce - tylko użytek prywatny)")]:
        files = glob.glob(os.path.join(lex, pat))
        if not files:
            print(f"[!] brak pliku {pat} w {lex} (git clone STEPBible-Data do folderu stepbible)"); continue
        count = 0
        for line in open(files[0], encoding="utf-8-sig"):
            p = line.rstrip("\n").split("\t")
            if len(p) < 8: continue
            m = re.match(r"^([GH])0*(\d+)([a-zA-Z]?)$", p[0])
            if not m: continue
            key = f"{m.group(1)}{int(m.group(2))}{m.group(3).lower()}"
            body = render(p[7])
            if not body: continue
            cur = db.execute("INSERT OR IGNORE INTO lexicon_full VALUES(?,?,?,?,?)", (key, source, p[3], p[6], body))
            count += cur.rowcount
        print(f"Pełne hasła ({pat[:5]}): {count}")
        n += count
    return n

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

    a_out[0] = a.out
    nh = load_hebrew_lexicon(db, os.path.join(a.src, "hebrewlex"))
    ng = load_greek_lexicon(db, os.path.join(a.src, "strongs"))
    print(f"Słownik: hasła hebrajskie {nh}, greckie {ng}")
    load_step_lexicons(db, os.path.join(a.src, "stepbible"))
    db.executemany("INSERT INTO credits VALUES(?,?,?)", [
        ("Open Scriptures Hebrew Bible (OSHB)", "CC BY 4.0", "https://github.com/openscriptures/morphhb"),
        ("MorphGNT SBLGNT", "tekst: SBLGNT EULA; analiza: CC BY-SA 3.0", "https://github.com/morphgnt/sblgnt"),
        ("Open Scriptures HebrewLexicon (Strong, BDB)", "domena publiczna / CC BY 4.0 (indeks leksykalny)", "https://github.com/openscriptures/HebrewLexicon"),
        ("Strong's Greek Dictionary (Open Scriptures)", "domena publiczna", "https://github.com/openscriptures/strongs"),
        ("STEPBible-Data: TBESG (Abbott-Smith), TBESH", "CC BY 4.0 (Tyndale House / STEPBible.org); TBESH wg Online Bible - wymaga zgody przy dystrybucji", "https://github.com/STEPBible/STEPBible-Data"),
    ])
    db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')")
    from add_words import build_words
    print("Słowa do podpowiedzi:", build_words(db))
    db.commit(); db.execute("VACUUM"); db.close()
    print("Gotowe:", a.out, f"({os.path.getsize(a.out)/1e6:.1f} MB)")

if __name__ == "__main__":
    main()
