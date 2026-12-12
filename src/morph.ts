// Rozbiór morfologiczny po polsku.
// Hebrajski: kody OSHB (np. "HC/Td/Ncbsa"). Grecki: kody MorphGNT (np. "V- 3IAI-S--").

export type Analysis = { short: string; rows: [string, string][] };

type M = Record<string, string>;

// Zwraca polską nazwę dla znaku kodu; "(?)" oznacza kod, którego jeszcze nie opisaliśmy
function pick(m: M, ch: string | undefined): string {
  if (!ch || ch === "x" || ch === "-") return "";
  return m[ch] ?? `(${ch}?)`;
}
const join = (parts: string[]) => parts.filter(Boolean).join(", ");

// ---------------- Hebrajski / aramejski (OSHB) ----------------
const H_GENDER: M = { b: "r. obojga", c: "r. wspólny", f: "r.ż.", m: "r.m." };
const H_NUMBER: M = { d: "l. podwójna", p: "l.mn.", s: "l.poj." };
const H_STATE: M = { a: "stan absolutny", c: "stan konstruktywny", d: "stan określony" };
const H_PERSON: M = { "1": "1 os.", "2": "2 os.", "3": "3 os." };
const H_NOUN: M = { c: "rzeczownik pospolity", g: "rzeczownik etniczny", p: "nazwa własna" };
const H_ADJ: M = { a: "przymiotnik", c: "liczebnik główny", g: "przymiotnik etniczny", o: "liczebnik porządkowy" };
const H_PRON: M = { d: "wskazujący", f: "nieokreślony", i: "pytający", p: "osobowy", r: "względny" };
const H_SUFFIX: M = { d: "kierunkowe he", h: "paragogiczne he", n: "paragogiczne nun", p: "zaimkowy" };
const H_PART: M = {
  a: "partykuła potwierdzająca", d: "rodzajnik określony", e: "partykuła zachęcająca",
  i: "partykuła pytająca", j: "wykrzyknik", m: "partykuła wskazująca",
  n: "przeczenie", o: "znacznik dopełnienia", r: "partykuła względna",
};
const H_CONJ: M = { c: "współrzędny", s: "podrzędny" };
const H_STEM: M = {
  q: "Qal", N: "Nifal", p: "Piel", P: "Pual", h: "Hifil", H: "Hofal", t: "Hitpael",
  o: "Polel", O: "Polal", r: "Hitpolel", m: "Poel", M: "Poal", k: "Palel", K: "Pulal",
  Q: "Qal bierny", l: "Pilpel", L: "Polpal", f: "Hitpalpel", D: "Nitpael", j: "Pealal",
  i: "Pilel", u: "Hotpaal", c: "Tifil", v: "Hisztafel", w: "Nitpalel", y: "Nitpoel", z: "Hitpoel",
};
const A_STEM: M = {
  q: "Peal", Q: "Peil", u: "Hitpeel", p: "Pael", P: "Itpaal", M: "Hitpaal", a: "Afel",
  h: "Hafel", s: "Safel", e: "Szafel", H: "Hofal", i: "Itpeel", t: "Hisztafel",
  v: "Isztafel", w: "Hitafel", o: "Polel", z: "Itpoel", r: "Hitpolel", f: "Hitpalpel",
  b: "Hefal", c: "Tifel", m: "Poel", l: "Palpel", L: "Itpalpel", O: "Itpolel", G: "Ittafal",
};
const H_VTYPE: M = {
  p: "dokonany", q: "dokonany sekwencyjny", i: "niedokonany", w: "niedokonany sekwencyjny (wayyiqtol)",
  h: "kohortatyw", j: "jussyw", v: "rozkaźnik", r: "imiesłów czynny", s: "imiesłów bierny",
  a: "bezokolicznik absolutny", c: "bezokolicznik konstrukcyjny",
};

function hebSegment(seg: string, aramaic: boolean): { pos: string; text: string } {
  const pos = seg[0];
  const c = seg.slice(1).split("");
  const pgn = (p?: string, g?: string, n?: string) =>
    join([pick(H_PERSON, p), pick(H_GENDER, g), pick(H_NUMBER, n)]);
  switch (pos) {
    case "N":
      return { pos, text: join([pick(H_NOUN, c[0]) || "rzeczownik", pick(H_GENDER, c[1]), pick(H_NUMBER, c[2]), pick(H_STATE, c[3])]) };
    case "A":
      return { pos, text: join([pick(H_ADJ, c[0]) || "przymiotnik", pick(H_GENDER, c[1]), pick(H_NUMBER, c[2]), pick(H_STATE, c[3])]) };
    case "P":
      return { pos, text: join(["zaimek " + (pick(H_PRON, c[0]) || ""), pick(H_PERSON, c[1]), pick(H_GENDER, c[2]), pick(H_NUMBER, c[3])]).replace("zaimek ,", "zaimek,") };
    case "R":
      return { pos, text: c[0] === "d" ? "przyimek z rodzajnikiem" : "przyimek" };
    case "S":
      return { pos, text: join(["sufiks " + pick(H_SUFFIX, c[0]), pick(H_PERSON, c[1]), pick(H_GENDER, c[2]), pick(H_NUMBER, c[3])]) };
    case "T":
      return { pos, text: pick(H_PART, c[0]) || "partykuła" };
    case "C":
      return { pos, text: c[0] ? "spójnik " + pick(H_CONJ, c[0]) : "spójnik" };
    case "D":
      return { pos, text: "przysłówek" };
    case "V": {
      const stem = pick(aramaic ? A_STEM : H_STEM, c[0]);
      const type = c[1];
      const tname = pick(H_VTYPE, type);
      let rest = "";
      if (type && "pqiwhjv".includes(type)) rest = pgn(c[2], c[3], c[4]);
      else if (type && "rs".includes(type)) rest = join([pick(H_GENDER, c[2]), pick(H_NUMBER, c[3]), pick(H_STATE, c[4])]);
      return { pos, text: join(["czasownik", stem, tname, rest]) };
    }
    default:
      return { pos, text: `(${seg}?)` };
  }
}

function describeHebrew(morph: string): Analysis {
  const aramaic = morph[0] === "A";
  const segs = morph.slice(1).split("/");
  const decoded = segs.map((s) => hebSegment(s, aramaic));
  let mainIdx = -1;
  decoded.forEach((d, i) => { if (d.pos !== "S") mainIdx = i; });
  const rows: [string, string][] = decoded.map((d, i) => [
    d.pos === "S" ? "Sufiks" : i === mainIdx ? "Słowo" : "Przedrostek",
    d.text,
  ]);
  if (aramaic) rows.unshift(["Język", "aramejski"]);
  return { short: decoded.map((d) => d.text).join(" + "), rows };
}

// ---------------- Grecki (MorphGNT) ----------------
const G_POS: M = {
  "A-": "przymiotnik", "C-": "spójnik", "D-": "przysłówek", "I-": "wykrzyknik",
  "N-": "rzeczownik", "P-": "przyimek", RA: "rodzajnik", RD: "zaimek wskazujący",
  RI: "zaimek pytający lub nieokreślony", RP: "zaimek osobowy", RR: "zaimek względny",
  "V-": "czasownik", "X-": "partykuła",
};
const G_PERSON: M = { "1": "1 os.", "2": "2 os.", "3": "3 os." };
const G_TENSE: M = { P: "czas teraźniejszy", I: "imperfectum", F: "futurum", A: "aoryst", X: "perfectum", Y: "plusquamperfectum" };
const G_VOICE: M = { A: "strona czynna", M: "strona średnia", P: "strona bierna" };
const G_MOOD: M = { I: "tryb oznajmujący", D: "tryb rozkazujący", S: "tryb łączący", O: "tryb życzący", N: "bezokolicznik", P: "imiesłów" };
const G_CASE: M = { N: "mianownik", G: "dopełniacz", D: "celownik", A: "biernik", V: "wołacz" };
const G_NUMBER: M = { S: "l.poj.", P: "l.mn." };
const G_GENDER: M = { M: "r.m.", F: "r.ż.", N: "r.n." };
const G_DEGREE: M = { C: "stopień wyższy", S: "stopień najwyższy" };

function describeGreek(morph: string): Analysis {
  const [posCode, parse = "--------"] = morph.split(" ");
  const f = parse.split("");
  const pos = G_POS[posCode] ?? `(${posCode}?)`;
  const fields: [string, string][] = [
    ["Część mowy", pos],
    ["Czas", pick(G_TENSE, f[1])],
    ["Strona", pick(G_VOICE, f[2])],
    ["Tryb", pick(G_MOOD, f[3])],
    ["Osoba", pick(G_PERSON, f[0])],
    ["Przypadek", pick(G_CASE, f[4])],
    ["Liczba", pick(G_NUMBER, f[5])],
    ["Rodzaj", pick(G_GENDER, f[6])],
    ["Stopień", pick(G_DEGREE, f[7])],
  ];
  const rows = fields.filter(([, v]) => v !== "");
  return { short: join(rows.map(([, v]) => v)), rows };
}

// ---------------- Grecki (BibleWorks LXX/BNT Morphology, kody zaczynające się od "@") ----------------
// Kody są pisane małymi literami, np. "viaa3s" (czasownik, tryb oznajmujący, aoryst, strona czynna, 3 os., l.poj.),
// "nnmsc" (rzeczownik, mianownik, r.m., l.poj., pospolity), "dnms" (rodzajnik).
const B_CASE: M = { n: "mianownik", g: "dopełniacz", d: "celownik", a: "biernik", v: "wołacz" };
const B_GENDER: M = { m: "r.m.", f: "r.ż.", n: "r.n." };
const B_NUMBER: M = { s: "l.poj.", p: "l.mn." };
const B_PERSON: M = { "1": "1 os.", "2": "2 os.", "3": "3 os." };
const B_MOOD: M = { i: "tryb oznajmujący", d: "tryb rozkazujący", s: "tryb łączący", o: "tryb życzący", n: "bezokolicznik", p: "imiesłów" };
const B_TENSE: M = { p: "czas teraźniejszy", i: "imperfectum", f: "futurum", a: "aoryst", x: "perfectum", y: "plusquamperfectum" };
const B_VOICE: M = { a: "strona czynna", m: "strona średnia", p: "strona bierna" };
const B_NOUN: M = { c: "pospolity", p: "własny" };
const B_ADJ: M = {
  n: "przymiotnik", i: "przymiotnik nieokreślony", c: "liczebnik główny", o: "liczebnik porządkowy",
  d: "przymiotnik wskazujący", q: "przymiotnik pytający", r: "przymiotnik względny", s: "przymiotnik dzierżawczy",
};
const B_DEGREE: M = { n: "", c: "stopień wyższy", s: "stopień najwyższy" };
const B_PRON: M = {
  p: "zaimek osobowy", d: "zaimek wskazujący", r: "zaimek względny", q: "zaimek pytający",
  i: "zaimek nieokreślony", x: "zaimek zwrotny", t: "zaimek wzmacniający", e: "zaimek wzajemny",
};
const B_CONJ: M = { c: "spójnik współrzędny", s: "spójnik podrzędny" };
const B_PREP_CASE: M = { a: "z biernikiem", g: "z dopełniaczem", d: "z celownikiem" };

// w kodach BibleWorks "x" jest zwykłą wartością (np. czas perfectum), więc nie wolno go pomijać jak w pick()
function bp(m: M, ch: string | undefined): string {
  if (!ch || ch === "-") return "";
  return m[ch] ?? `(${ch}?)`;
}

function bwOne(code: string): [string, string][] {
  const c = code.split("");
  const row = (label: string, v: string): [string, string] => [label, v];
  let rows: [string, string][] = [];
  switch (c[0]) {
    case "n":
      rows = [row("Część mowy", join(["rzeczownik", bp(B_NOUN, c[4])])), row("Przypadek", bp(B_CASE, c[1])),
              row("Liczba", bp(B_NUMBER, c[3])), row("Rodzaj", bp(B_GENDER, c[2]))];
      break;
    case "d":
      rows = [row("Część mowy", "rodzajnik"), row("Przypadek", bp(B_CASE, c[1])),
              row("Liczba", bp(B_NUMBER, c[3])), row("Rodzaj", bp(B_GENDER, c[2]))];
      break;
    case "a":
      rows = [row("Część mowy", bp(B_ADJ, c[1]) || "przymiotnik"), row("Przypadek", bp(B_CASE, c[2])),
              row("Liczba", bp(B_NUMBER, c[4])), row("Rodzaj", bp(B_GENDER, c[3])),
              row("Stopień", bp(B_DEGREE, c[5]))];
      break;
    case "r":
      rows = [row("Część mowy", bp(B_PRON, c[1]) || "zaimek"), row("Przypadek", bp(B_CASE, c[2])),
              row("Liczba", bp(B_NUMBER, c[4])), row("Rodzaj", bp(B_GENDER, c[3]))];
      break;
    case "v": {
      const mood = c[1];
      rows = [row("Część mowy", "czasownik"), row("Czas", bp(B_TENSE, c[2])), row("Strona", bp(B_VOICE, c[3])),
              row("Tryb", bp(B_MOOD, mood))];
      if (mood === "p") {
        rows.push(row("Przypadek", bp(B_CASE, c[4])), row("Liczba", bp(B_NUMBER, c[6])), row("Rodzaj", bp(B_GENDER, c[5])));
      } else if (mood !== "n") {
        rows.push(row("Osoba", bp(B_PERSON, c[4])), row("Liczba", bp(B_NUMBER, c[5])));
      }
      break;
    }
    case "p":
      rows = [row("Część mowy", join(["przyimek", B_PREP_CASE[c[1]] ?? ""]))];
      break;
    case "c":
      rows = [row("Część mowy", B_CONJ[c[1]] ?? "spójnik")];
      break;
    case "b": rows = [row("Część mowy", "przysłówek")]; break;
    case "x": rows = [row("Część mowy", "partykuła")]; break;
    case "i": rows = [row("Część mowy", "wykrzyknik")]; break;
    case "t": rows = [row("Część mowy", "wyraz obcy (transliteracja)")]; break;
    default: rows = [row("Kod", `(${code}?)`)];
  }
  return rows.filter(([, v]) => v !== "");
}

function describeBibleWorks(full: string): Analysis {
  // "b&rpnms" = dwa słowa zrośnięte (krasis), "a/b" = dwie możliwe interpretacje
  const alts = full.split("/");
  if (alts.length === 1 && !full.includes("&")) {
    const rows = bwOne(full);
    return { short: join(rows.map(([, v]) => v)), rows };
  }
  const texts = alts.map((alt) =>
    alt.split("&").map((p) => join(bwOne(p).map(([, v]) => v))).join(" + ")
  );
  const joined = texts.join(" lub ");
  return { short: joined, rows: [["Rozbiór", joined]] };
}

export function describeMorph(lang: string, morph: string | null): Analysis | null {
  if (!morph) return null;
  if (morph.startsWith("@")) return describeBibleWorks(morph.slice(1));
  if (lang === "he") return describeHebrew(morph);
  if (lang === "grc") return describeGreek(morph);
  return null;
}
