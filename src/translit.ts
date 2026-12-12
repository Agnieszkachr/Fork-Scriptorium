// Wpisywanie greki i hebrajskiego literami łacińskimi (dla osób bez zainstalowanej klawiatury greckiej/hebrajskiej).
// Zamiana jest jeden do jednego, więc kursor w polu nie "skacze".

export const GREEK_MAP: Record<string, string> = {
  a: "α", b: "β", g: "γ", d: "δ", e: "ε", z: "ζ", h: "η", q: "θ", i: "ι", k: "κ", l: "λ", m: "μ",
  n: "ν", c: "ξ", o: "ο", p: "π", r: "ρ", s: "σ", j: "ς", t: "τ", u: "υ", f: "φ", x: "χ", y: "ψ", w: "ω",
};

export const HEBREW_MAP: Record<string, string> = {
  a: "א", b: "ב", g: "ג", d: "ד", h: "ה", w: "ו", z: "ז", x: "ח", j: "ט", y: "י", k: "כ", l: "ל",
  m: "מ", n: "נ", s: "ס", e: "ע", p: "פ", c: "צ", q: "ק", r: "ר", v: "ש", t: "ת",
};

const FINAL_TO_BASE: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };
const BASE_TO_FINAL: Record<string, string> = { "כ": "ך", "מ": "ם", "נ": "ן", "פ": "ף", "צ": "ץ" };

export function toScript(lang: string | undefined, input: string): string {
  if (lang === "grc") {
    return Array.from(input).map((ch) => GREEK_MAP[ch.toLowerCase()] ?? ch).join("");
  }
  if (lang === "he") {
    // najpierw wszystko do form podstawowych, potem litery na końcu wyrazu zamieniamy na końcowe (ך ם ן ף ץ)
    const base = Array.from(input)
      .map((ch) => HEBREW_MAP[ch.toLowerCase()] ?? FINAL_TO_BASE[ch] ?? ch)
      .join("");
    return base.replace(/[כמנפצ](?![֐-׿])/g, (c) => BASE_TO_FINAL[c]);
  }
  return input;
}
