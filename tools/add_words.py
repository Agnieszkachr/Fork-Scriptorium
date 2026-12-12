"""Dodaje do istniejącej bazy tabelę `words` (lista słów do podpowiedzi w wyszukiwarce).

Uruchomienie (bez przebudowy całej bazy):
    python add_words.py [--db D:\\projekty\\Biblia_data\\biblia.db]

Tabela words(translation_id, word, shown, n):
  word  - słowo w postaci znormalizowanej (jak w indeksie wyszukiwania: bez ogonków/akcentów, małe litery)
  shown - najczęstsza forma w tekście (z ogonkami/akcentami) - to widzi użytkownik na liście podpowiedzi
  n     - liczba wystąpień w przekładzie
"""
import argparse, re, sqlite3, unicodedata
from collections import Counter, defaultdict
from build_db import search_norm

_SPLIT = re.compile(r"[\s\u05BE]+")          # spacja i maqqef rozdzielają wyrazy

def _surface(tok, lang):
    if lang == "he":
        tok = re.sub("[\u0591-\u05AF]", "", tok)      # akcenty (teamim) pomijamy, samogłoski zostają
    # odetnij interpunkcję z brzegów
    while tok and unicodedata.category(tok[0])[0] in "PSZC": tok = tok[1:]
    while tok and unicodedata.category(tok[-1])[0] in "PSZC": tok = tok[:-1]
    return tok.lower()

def build_words(db):
    db.execute("DROP TABLE IF EXISTS words")
    db.execute("CREATE TABLE words(translation_id INTEGER, word TEXT, shown TEXT, n INTEGER)")
    langs = dict(db.execute("SELECT id, lang FROM translations"))
    forms = defaultdict(lambda: defaultdict(Counter))      # tid -> norm -> Counter(surface)
    for tid, text in db.execute("SELECT translation_id, text FROM verses"):
        lang = langs.get(tid)
        for tok in _SPLIT.split(text):
            sur = _surface(tok, lang)
            if not sur: continue
            norm = search_norm(sur)
            if not norm or " " in norm: continue
            forms[tid][norm][sur] += 1
    rows = []
    for tid, d in forms.items():
        for norm, c in d.items():
            rows.append((tid, norm, c.most_common(1)[0][0], sum(c.values())))
    db.executemany("INSERT INTO words VALUES(?,?,?,?)", rows)
    db.execute("CREATE INDEX ix_words ON words(translation_id, word)")
    return len(rows)

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=r"D:\projekty\Biblia_data\biblia.db")
    a = ap.parse_args()
    db = sqlite3.connect(a.db)
    n = build_words(db)
    db.commit(); db.close()
    print("Dodano słów:", n)
