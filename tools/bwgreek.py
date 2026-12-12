"""Dekoder greki z czcionki BibleWorks (Bwgrkl) do Unicode.

W tej czcionce litery greckie to zwykłe znaki łacińskie, a akcenty i przydechy to znaki interpunkcyjne
stojące zaraz za literą, której dotyczą (np. "ouvrano.n" = οὐρανὸν).
"""
import re, unicodedata

LETTERS = {
 "a":"α","b":"β","g":"γ","d":"δ","e":"ε","z":"ζ","h":"η","q":"θ","i":"ι","k":"κ","l":"λ","m":"μ","n":"ν",
 "x":"ξ","o":"ο","p":"π","r":"ρ","s":"σ","j":"ς","t":"τ","u":"υ","f":"φ","c":"χ","y":"ψ","w":"ω",
}
SMOOTH, ROUGH, ACUTE, GRAVE, CIRC, YPO, DIAER = "̓", "̔", "́", "̀", "͂", "ͅ", "̈"
MARKS = {
 "v": SMOOTH,            # ψιλή
 "`": ROUGH,             # δασεία
 ",": ACUTE, ".": GRAVE, "/": CIRC,
 ";": SMOOTH + ACUTE, "'": SMOOTH + GRAVE, "=": SMOOTH + CIRC,
 "[": ROUGH + ACUTE, "]": ROUGH + GRAVE, "-": ROUGH + CIRC,
 "|": YPO,
 "?": DIAER, "<": DIAER + ACUTE, ">": DIAER + GRAVE,
}
# znaki stojące PRZED wielką literą (przydech/akcent na wielkiej literze)
PREFIX = {"~": ROUGH, "{": ROUGH + ACUTE, "}": ROUGH + GRAVE, "(": ROUGH + CIRC,
          ":": SMOOTH + ACUTE, '"': SMOOTH + GRAVE, "+": SMOOTH + CIRC, "_": ROUGH + CIRC}
# Z tych znaków część bywa też zwykłą interpunkcją; traktujemy je jako przydech tylko tuż przed wielką literą
PREFIX_ONLY_BEFORE_UPPER = set("(:\"+_")

# Znaki zapisane w RTF jako \'hh (bajty > 127 w czcionce Bwgrkl) i znak \\ (przecinek).
# UWAGA: bracketing/znaczniki krytyczne (e4,e5,ce,d0,bf,c0,de,91) są odczytane na podstawie tekstu, nie dokumentacji;
# w razie potrzeby zmień je tutaj.
HIGH = {
    "c5": ".",        # kropka
    "c8": ";",        # znak zapytania
    "e4": "[",  "e5": "]",        # nawiasy kwadratowe (w Bwgrkl [ ] są akcentami, więc to osobne bajty)
    "bf": "[[", "c0": "]]",       # podwójne nawiasy
    "ce": "\u27e8", "d0": "\u27e9",  # drugi rodzaj nawiasów (wyrazy z alternatywnym odczytem)
    "de": "\u2e00",              # znacznik miejsca wariantu
    "91": "\u2018", "92": "\u2019",
}
COMMA = "\ue000"      # \\ w RTF = zwykły przecinek (sam przecinek w Bwgrkl oznacza akcent ostry)
ANO = "·"        # ano teleia: "(" stojący po wyrazie
OPENERS = set(" !") | {"[", "\u27e8", "\u2e00"}
ESC = re.compile(r"\\(?:'([0-9a-fA-F]{2})|(\\)|(\{)|(\}))")

def _esc(m):
    if m.group(1):
        h = m.group(1).lower()
        return "\ue100" + h + "\ue101"          # bajt specjalny; zamieniany w pętli niżej
    if m.group(2): return COMMA
    return m.group(3) or m.group(4)           # \{ -> {  oraz \} -> }

def decode(s):
    s = ESC.sub(_esc, s)
    out = []
    pending = ""        # przydech/akcent stojący przed wielką literą
    i, n = 0, len(s)
    while i < n:
        ch = s[i]
        if ch == "\ue100":
            j = s.index("\ue101", i)
            lit = HIGH.get(s[i + 1:j], "")
            out.append(lit)
            i = j + 1; continue
        if ch == COMMA:
            out.append(","); i += 1; continue
        nxt = s[i + 1] if i + 1 < n else ""
        word_start = not out or (out[-1][-1:] in OPENERS) or out[-1][-2:] == "[["
        if ch in PREFIX and (ch not in PREFIX_ONLY_BEFORE_UPPER or (nxt.isalpha() and nxt.isupper())):
            pending += PREFIX[ch]
        elif ch == "(" :                       # ano teleia po wyrazie
            out.append(ANO)
        elif ch == "V":
            if word_start:                        # początek wyrazu: ψιλή na wielkiej literze (VIakw,b = Ἰακώβ)
                pending += SMOOTH
            else:                                 # w środku/na końcu: apostrof (elizja), np. meqV umwn
                out.append("\u2019")
        elif ch.lower() in LETTERS and ch.isalpha():
            g = LETTERS[ch.lower()]
            out.append((g.upper() if ch.isupper() else g) + pending)
            pending = ""
        elif ch == "v" and out:              # ψιλή za literą
            out[-1] += SMOOTH
        elif ch in MARKS and out:
            out[-1] += MARKS[ch]
        else:
            out.append(ch)
        i += 1
    return unicodedata.normalize("NFC", "".join(out))
