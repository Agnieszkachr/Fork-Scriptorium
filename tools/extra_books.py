"""Dodatkowe księgi spoza naszego kanonu 73 ksiąg, które występują w Septuagincie (BibleWorks)."""

EXTRA = {
    # kod BibleWorks: (skrót, nazwa)
    "1Es": ("1Ezd", "1 Księga Ezdrasza (grecka)"),
    "3Ma": ("3Mch", "3 Księga Machabejska"),
    "4Ma": ("4Mch", "4 Księga Machabejska"),
    "Ode": ("Ody", "Ody"),
    "Pss": ("PsSal", "Psalmy Salomona"),
    # drugie recenzje i dodatki w tekstach z BibleWorks (grupa DC)
    "Jda": ("Sdz (A)", "Księga Sędziów (druga recenzja, kodeks A)", "DC"),
    "Jsa": ("Joz (A)", "Księga Jozuego (tekst równoległy, kodeks A)", "DC"),
    "Tbs": ("Tb (S)", "Księga Tobiasza (wersja dłuższa, Sinaiticus)", "DC"),
    "Sip": ("Prolog Syr", "Prolog do Mądrości Syracha", "DC"),
    "Epj": ("Lst Jr", "List Jeremiasza", "DC"),
    "Sus": ("Zuz", "Zuzanna", "DC"),
    "Bel": ("Bel", "Bel i Smok", "DC"),
    # apokryfy (trzeci element = grupa)
    "PrJ": ("ProtJk", "Protoewangelia Jakuba", "AP"),
}

def ensure_book(db, bw, cache):
    """Zwraca id księgi; znane księgi dodatkowe dopisuje do tabeli books. Nieznane: None."""
    if bw in cache: return cache[bw]
    if bw not in EXTRA: return None
    short, name, *rest = EXTRA[bw]
    group = rest[0] if rest else "OT"
    nid = (db.execute("SELECT MAX(id) FROM books").fetchone()[0] or 0) + 1
    nord = (db.execute("SELECT MAX(ord) FROM books").fetchone()[0] or 0) + 1
    db.execute("INSERT INTO books(id, bw, osis, short_pl, name_pl, testament, ord) VALUES(?,?,?,?,?,?,?)",
               (nid, bw, "", short, name, group, nord))
    cache[bw] = nid
    return nid
