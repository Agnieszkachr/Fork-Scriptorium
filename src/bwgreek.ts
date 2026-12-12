// Dekoder greki z czcionki BibleWorks (Bwgrkl) do Unicode – port tools/bwgreek.py.
// Litery greckie to zwykłe znaki łacińskie, a akcenty i przydechy to znaki interpunkcyjne za literą.
const LETTERS: Record<string, string> = {
  a: "α", b: "β", g: "γ", d: "δ", e: "ε", z: "ζ", h: "η", q: "θ", i: "ι", k: "κ", l: "λ", m: "μ", n: "ν",
  x: "ξ", o: "ο", p: "π", r: "ρ", s: "σ", j: "ς", t: "τ", u: "υ", f: "φ", c: "χ", y: "ψ", w: "ω",
};
const SMOOTH = "̓", ROUGH = "̔", ACUTE = "́", GRAVE = "̀", CIRC = "͂", YPO = "ͅ", DIAER = "̈";
const MARKS: Record<string, string> = {
  v: SMOOTH, "`": ROUGH, ",": ACUTE, ".": GRAVE, "/": CIRC,
  ";": SMOOTH + ACUTE, "'": SMOOTH + GRAVE, "=": SMOOTH + CIRC,
  "[": ROUGH + ACUTE, "]": ROUGH + GRAVE, "-": ROUGH + CIRC,
  "|": YPO, "?": DIAER, "<": DIAER + ACUTE, ">": DIAER + GRAVE,
};
const PREFIX: Record<string, string> = {
  "~": ROUGH, "{": ROUGH + ACUTE, "}": ROUGH + GRAVE, "(": ROUGH + CIRC,
  ":": SMOOTH + ACUTE, '"': SMOOTH + GRAVE, "+": SMOOTH + CIRC, _: ROUGH + CIRC,
};
const PREFIX_ONLY_BEFORE_UPPER = new Set(["(", ":", '"', "+", "_"]);
const HIGH: Record<string, string> = {
  c5: ".", c8: ";", e4: "[", e5: "]", bf: "[[", c0: "]]", ce: "⟨", d0: "⟩", de: "⸀", "91": "‘", "92": "’",
};
const COMMA = "";
const ANO = "·";
const OPENERS = new Set([" ", "!", "[", "⟨", "⸀"]);
const isAlpha = (c: string) => /\p{L}/u.test(c);
const isUpper = (c: string) => c !== c.toLowerCase() && c === c.toUpperCase();

export function decodeGreek(src: string): string {
  const s = src.replace(/\\(?:'([0-9a-fA-F]{2})|(\\)|(\{)|(\}))/g, (_m, hex, bs, lb, rb) => {
    if (hex) return "" + hex.toLowerCase() + "";
    if (bs) return COMMA;
    return lb || rb;
  });
  const out: string[] = [];
  let pending = "";
  const n = s.length;
  const last = () => out[out.length - 1] ?? "";
  for (let i = 0; i < n; i++) {
    const ch = s[i];
    if (ch === "") {
      const j = s.indexOf("", i);
      out.push(HIGH[s.slice(i + 1, j)] ?? "");
      i = j;
      continue;
    }
    if (ch === COMMA) { out.push(","); continue; }
    const nxt = i + 1 < n ? s[i + 1] : "";
    const wordStart = out.length === 0 || OPENERS.has(last().slice(-1)) || last().slice(-2) === "[[";
    const lower = ch.toLowerCase();
    if (ch in PREFIX && (!PREFIX_ONLY_BEFORE_UPPER.has(ch) || (nxt && isAlpha(nxt) && isUpper(nxt)))) {
      pending += PREFIX[ch];
    } else if (ch === "(") {
      out.push(ANO);
    } else if (ch === "V") {
      if (wordStart) pending += SMOOTH; else out.push("’");
    } else if (lower in LETTERS && isAlpha(ch)) {
      const g = LETTERS[lower];
      out.push((isUpper(ch) ? g.toUpperCase() : g) + pending);
      pending = "";
    } else if (ch === "v" && out.length) {
      out[out.length - 1] += SMOOTH;
    } else if (ch in MARKS && out.length) {
      out[out.length - 1] += MARKS[ch];
    } else out.push(ch);
  }
  return out.join("").normalize("NFC");
}
