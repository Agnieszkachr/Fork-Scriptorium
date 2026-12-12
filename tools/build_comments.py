#!/usr/bin/env python3
"""
Scriptorium - komentarze biblijne w bazie (tabele comm_sets + comments).

Źródło: repozytorium HistoricalChristianFaith/Commentaries-Database (zbiór wypowiedzi autorów
chrześcijańskich przypisanych do wersetów; kompilacja udostępniona jako domena publiczna).
Skrypt dzieli autorów na kilka zestawów, które użytkownik włącza w zakładce "Słowniki i komentarze":
  ojcowie       - Ojcowie Kościoła i pisarze starożytni
  sredniowiecze - autorzy średniowieczni (Beda, Glossa Ordinaria, Akwinata, Bonawentura...)
  nowozytni     - Kalwin, Luter, Wesley, Lightfoot, Zwingli, Erazm, Corn. a Lapide
Pomija autorów XX wieku (C.S. Lewis, Chesterton, Tolkien, D. Wilson) - ich teksty są chronione prawem.

Użycie:
  python build_comments.py --db D:\\projekty\\Biblia_data\\biblia.db --repo D:\\projekty\\zrodla\\Commentaries-Database
  (repozytorium: git clone --depth 1 https://github.com/HistoricalChristianFaith/Commentaries-Database)
"""
import argparse, os, re, sqlite3, tomllib

SETS = [
    ("ojcowie", "Ojcowie Kościoła i pisarze starożytni",
     "Wypowiedzi Ojców Kościoła i pisarzy do VIII w. (Augustyn, Hieronim, Chryzostom, Orygenes, Ambroży, Grzegorz Wielki i in.), przypisane do wersetów."),
    ("sredniowiecze", "Autorzy średniowieczni",
     "Beda, Glossa Ordinaria, Rabanus Maurus, Teofilakt, Tomasz z Akwinu, Bonawentura, Bernard z Clairvaux i inni."),
    ("nowozytni", "Reformacja i czasy nowożytne",
     "Kalwin, Luter, Zwingli, Erazm, Wesley, Lightfoot, Korneliusz a Lapide."),
]
MEDIEVAL = {
    "Bede", "Glossa Ordinaria", "Rabanus Maurus", "Theophylact of Ohrid", "Thomas Aquinas", "Bonaventure",
    "Bernard of Clairvaux", "Alcuin of York", "Remigius of Rheims", "Berengaudus", "Anselm of Canterbury",
    "Anselm of Laon", "Peter Olivi", "Paschasius Radbertus", "Robert of Tombelaine", "Haimo of Auxerre",
    "Haymo of Halberstadt", "Hugh of Saint-Cher", "Nicholas of Lyra", "Nicholas of Gorran", "Richard of Saint Victor",
    "Walafrid Strabo", "Thietland of Einsiedeln", "Lanfranc of Canterbury", "Petrus Alphonsi", "Gregory Palamas",
    "Photios I of Constantinople", "Symeon the New Theologian", "Arethas of Caesarea", "Nerses of Lambron",
    "Dionysius bar Salibi", "Ishodad of Merv", "John of the Cross", "John of Cressy", "Dhuoda of Septimania",
    "Adamnán of Iona", "Theophanes of Nicaea", "Timothy I of Baghdad", "Abu al-Khayr ibn al-Tayyib", "Abu al-Majdalus",
    "Paterius", "Julian of Toledo", "Ildefonsus of Toledo", "Eugippius",
}
MODERN = {"John Calvin", "Martin Luther", "John Wesley", "JB Lightfoot", "Cornelius a Lapide", "Ulrich Zwingli",
          "Erasmus of Rotterdam"}
EXCLUDE = {"CS Lewis", "GK Chesterton", "JRR Tolkien", "Douglas Wilson",
           # foldery nazwane od ksiąg biblijnych to cytaty z Nowego Testamentu, nie komentarze
           "1 Corinthians", "2 Corinthians", "1 Peter", "2 Peter", "1 Timothy", "Acts", "Ephesians", "Galatians",
           "Hebrews", "James", "John", "Jude", "Luke", "Mark", "Matthew", "Philippians", "Revelation", "Romans"}

BOOKS = {
    "Genesis": "Gen", "Exodus": "Exo", "Leviticus": "Lev", "Numbers": "Num", "Deuteronomy": "Deu", "Joshua": "Jos",
    "Judges": "Jdg", "Ruth": "Rut", "1 Samuel": "1Sa", "2 Samuel": "2Sa", "1 Kings": "1Ki", "2 Kings": "2Ki",
    "1 Chronicles": "1Ch", "2 Chronicles": "2Ch", "Ezra": "Ezr", "Nehemiah": "Neh", "Esther": "Est", "Job": "Job",
    "Psalms": "Psa", "Proverbs": "Pro", "Ecclesiastes": "Ecc", "Song of Solomon": "Sol", "Isaiah": "Isa",
    "Jeremiah": "Jer", "Lamentations": "Lam", "Ezekiel": "Eze", "Daniel": "Dan", "Hosea": "Hos", "Joel": "Joe",
    "Amos": "Amo", "Obadiah": "Oba", "Jonah": "Jon", "Micah": "Mic", "Nahum": "Nah", "Habakkuk": "Hab",
    "Zephaniah": "Zep", "Haggai": "Hag", "Zechariah": "Zec", "Malachi": "Mal", "Tobit": "Tob", "Judith": "Jdt",
    "Wisdom": "Wis", "Sirach": "Sir", "Baruch": "Bar", "1 Maccabees": "1Ma", "2 Maccabees": "2Ma",
    "Matthew": "Mat", "Mark": "Mar", "Luke": "Luk", "John": "Joh", "Acts": "Act", "Romans": "Rom",
    "1 Corinthians": "1Co", "2 Corinthians": "2Co", "Galatians": "Gal", "Ephesians": "Eph", "Philippians": "Phi",
    "Colossians": "Col", "1 Thessalonians": "1Th", "2 Thessalonians": "2Th", "1 Timothy": "1Ti", "2 Timothy": "2Ti",
    "Titus": "Tit", "Philemon": "Phm", "Hebrews": "Heb", "James": "Jam", "1 Peter": "1Pe", "2 Peter": "2Pe",
    "1 John": "1Jo", "2 John": "2Jo", "3 John": "3Jo", "Jude": "Jud", "Revelation": "Rev",
}
NAME = re.compile(r"^(.+?) (\d+)_(\d+)(?:-(?:(\d+)_)?(\d+))?$")

def set_of(author):
    if author in MODERN:
        return "nowozytni"
    if author in MEDIEVAL:
        return "sredniowiecze"
    return "ojcowie"

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--repo", required=True, help="folder z repozytorium Commentaries-Database")
    ap.add_argument("--sets", default="ojcowie,sredniowiecze,nowozytni",
                    help="które zestawy wczytać (domyślnie wszystkie; razem ok. 235 MB w bazie)")
    a = ap.parse_args()
    want = set(a.sets.split(","))

    db = sqlite3.connect(a.db)
    bid = {bw: i for i, bw in db.execute("SELECT id, bw FROM books")}
    db.executescript("""
    DROP TABLE IF EXISTS comm_sets;
    DROP TABLE IF EXISTS comments;
    CREATE TABLE comm_sets(code TEXT PRIMARY KEY, name TEXT, descr TEXT, license TEXT, credit TEXT, url TEXT, ord INTEGER);
    CREATE TABLE comments(id INTEGER PRIMARY KEY, cset TEXT, book_id INTEGER, k1 INTEGER, k2 INTEGER,
                          author TEXT, work TEXT, url TEXT, text TEXT);
    """)
    n = skipped = 0
    for author in sorted(os.listdir(a.repo)):
        p = os.path.join(a.repo, author)
        if not os.path.isdir(p) or author.startswith(".") or author in EXCLUDE:
            continue
        cset = set_of(author)
        if cset not in want:
            continue
        for fn in os.listdir(p):
            if not fn.endswith(".toml"):
                continue
            m = NAME.match(fn[:-5])
            if not m or m.group(1) not in BOOKS or BOOKS[m.group(1)] not in bid:
                skipped += 1
                continue
            book = bid[BOOKS[m.group(1)]]
            c1, v1 = int(m.group(2)), int(m.group(3))
            c2 = int(m.group(4)) if m.group(4) else c1
            v2 = int(m.group(5)) if m.group(5) else v1
            if (c2, v2) < (c1, v1):
                skipped += 1
                continue
            try:
                d = tomllib.load(open(os.path.join(p, fn), "rb"))
            except Exception:
                skipped += 1
                continue
            for c in d.get("commentary", []):
                text = (c.get("quote") or "").strip()
                if not text:
                    continue
                db.execute("INSERT INTO comments(cset,book_id,k1,k2,author,work,url,text) VALUES(?,?,?,?,?,?,?,?)",
                           (cset, book, c1 * 1000 + v1, c2 * 1000 + v2, author,
                            (c.get("source_title") or "").strip(), (c.get("source_url") or "").strip(), text))
                n += 1
    db.execute("CREATE INDEX idx_comments ON comments(book_id, k1)")
    lic = "domena publiczna (kompilacja HistoricalChristianFaith; teksty źródłowe: domena publiczna)"
    credit = "Commentaries-Database, HistoricalChristianFaith"
    url = "https://github.com/HistoricalChristianFaith/Commentaries-Database"
    for i, (code, name, descr) in enumerate(SETS):
        if code not in want:
            continue
        db.execute("INSERT INTO comm_sets VALUES(?,?,?,?,?,?,?)", (code, name, descr, lic, credit, url, i))
        db.execute("DELETE FROM credits WHERE name=?", (f"Komentarze: {name}",))
        db.execute("INSERT INTO credits VALUES(?,?,?)", (f"Komentarze: {name} - {credit}", lic, url))
    db.commit()
    for code, cnt in db.execute("SELECT cset, COUNT(*) FROM comments GROUP BY cset"):
        print(f"  {code}: {cnt}")
    db.execute("VACUUM")
    db.close()
    print(f"Razem {n} komentarzy (pominięto {skipped} plików o niezrozumiałej nazwie).")

if __name__ == "__main__":
    main()
