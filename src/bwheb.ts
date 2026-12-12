// Dekoder hebrajskiego z czcionki BibleWorks (Bwhebb) do Unicode.
// Tekst jest zapisany łacińskimi znakami, w kolejności wyświetlania (od lewej do prawej), więc trzeba odwrócić
// kolejność liter w słowie i kolejność słów; samogłoski i akcenty stoją ZA literą, na której leżą.
// Tablicę znaków (TAB) wyprowadzono z porównania pliku WTT (Genesis) z Westminster Leningrad Codex (OSHB):
// w Księdze Rodzaju 1352 z 1533 wersetów wychodzi identycznie, pozostałe różnią się tylko akcentami lub zapisem ketiv/qere.
const TAB: Record<string, string> = {
  "!": "\u05df",
  "\u0022": "\u05b8",
  "#": "\u05e5",
  "%": "\u05da\u05b0",
  "&": "\u05da\u05bc",
  "'": "\u05b8",
  "(": "\u05bd",
  ")": "\u05bd",
  "*": "\u05bd",
  "+": "\u0591",
  ",": "\u05b6",
  "-": "\u05be",
  ".": "\u05b0",
  "/": "\u05b1",
  ":": "\u05b7",
  ";": "\u05b7",
  "<": "\u05b6",
  "<82>": "\u05d0\u05bc",
  "<83>": " ",
  "<85>": "\u059a",
  "<87>": "\u05a1",
  "<91>": "\u0599",
  "<92>": "\u05a8",
  "<93>": "\u05a8",
  "<94>": "\u05a9",
  "<95>": "\u05a9",
  "<9f>": "\u05c0",
  "<a2>": "\u05a6",
  "<a5>": "\u05bd",
  "<a6>": "\u0593",
  "<a7>": "\u0595",
  "<a8>": "\u0595",
  "<a9>": "\u0597",
  "<aa>": "\u0597",
  "<ab>": "\u0598",
  "<b0>": "\u059b",
  "<b1>": "\u059b",
  "<b2>": "\u059b",
  "<b3>": "\u05a1",
  "<bf>": "]",
  "<c0>": "[",
  "<ce>": ")",
  "<d0>": "(",
  "<db>": "\u05a4",
  "<dc>": "\u05a4",
  "<dd>": "\u05a4",
  "<de>": "\u0596",
  "<df>": "\u0596",
  "<e0>": "\u0596",
  "<e4>": "\u05a3",
  "<e5>": "\u05a3",
  "<e6>": "\u05a3",
  "<e8>": "\u0592",
  "<e9>": "\u05ae",
  "<ea>": "\u0594",
  "<eb>": "\u0594",
  "<ee>": "\u05a5",
  "<ef>": "\u05a5",
  "<f0>": "\u05a5",
  "<f3>": "\u05a7",
  "<f4>": "\u05a7",
  "<f5>": "\u05a7",
  "<f7>": "\u059c",
  "<f8>": "\u059c",
  "<f9>": "\u059e",
  "<fa>": "\u059e",
  "<fb>": "\u05a0",
  "=": "\u0591",
  ">": "\u05b0",
  "?": "\u05b1",
  "@": "\u05e3",
  "A": "\u05d5\u05b9",
  "B": "\u05d1\u05bc",
  "C": "\u05e6\u05bc",
  "D": "\u05d3\u05bc",
  "E": "\u05b5",
  "F": "\u05e9\u05bc\u05c2",
  "G": "\u05d2\u05bc",
  "H": "\u05d4\u05bc",
  "I": "\u05b4",
  "J": "\u05d8\u05bc",
  "K": "\u05db\u05bc",
  "L": "\u05dc\u05bc",
  "M": "\u05de\u05bc",
  "N": "\u05e0\u05bc",
  "O": "\u05b9",
  "P": "\u05e4\u05bc",
  "Q": "\u05e7\u05bc",
  "R": "\u05e8\u05bc",
  "S": "\u05e1\u05bc",
  "T": "\u05ea\u05bc",
  "U": "\u05bb",
  "V": "\u05e9\u05bc\u05c1",
  "W": "\u05d5\u05bc",
  "X": "\u05e9",
  "Y": "\u05d9\u05bc",
  "Z": "\u05d6\u05bc",
  "[": "\u05e2",
  "\u005c": "\u05b3",
  "]": "\u05b2",
  "^": "\u05da\u05b8",
  "_": "\u0591",
  "a": "\u05d0",
  "b": "\u05d1",
  "c": "\u05e6",
  "d": "\u05d3",
  "e": "\u05b5",
  "f": "\u05e9\u05c2",
  "g": "\u05d2",
  "h": "\u05d4",
  "i": "\u05b4",
  "j": "\u05d8",
  "k": "\u05db",
  "l": "\u05dc",
  "m": "\u05de",
  "n": "\u05e0",
  "o": "\u05b9",
  "p": "\u05e4",
  "q": "\u05e7",
  "r": "\u05e8",
  "s": "\u05e1",
  "t": "\u05ea",
  "u": "\u05bb",
  "v": "\u05e9\u05c1",
  "w": "\u05d5",
  "x": "\u05d7",
  "y": "\u05d9",
  "z": "\u05d6",
  "{": "\u05b9",
  "}": "\u05b2",
  "~": "\u05dd"
};

const TOK = /\\'([0-9a-fA-F]{2})|\\(\\|\{|\})|([\s\S])/g;
const isMark = (s: string) =>
  s.length > 0 && [...s].every((c) => { const n = c.charCodeAt(0); return n >= 0x591 && n <= 0x5c7 && !(n >= 0x5d0 && n <= 0x5ea) && n !== 0x5be && n !== 0x5c0 && n !== 0x5c3; });

function decodeWord(w: string): string {
  const clusters: string[] = [];
  for (const m of w.matchAll(TOK)) {
    const t = m[1] ? "<" + m[1].toLowerCase() + ">" : m[2] ?? m[3];
    const v = TAB[t] ?? t;
    if (isMark(v) && clusters.length) clusters[clusters.length - 1] += v;
    else clusters.push(v);
  }
  // litera na końcu słowa (tuż przed maqqefem też) jest w zapisie BibleWorks pod tym samym znakiem
  // co kaf w środku wyrazu – trzeba ją zamienić na kaf końcowy
  for (let i = 0; i < clusters.length; i++) {
    if ((i === 0 || clusters[i - 1] === "\u05be") && clusters[i].startsWith("\u05db")) clusters[i] = "\u05da" + clusters[i].slice(1);
  }
  return clusters.reverse().join("");
}

/** Jeden wiersz (werset) tekstu hebrajskiego z BibleWorks -> Unicode, z kropką kończącą werset (sof pasuk). */
export function decodeHebrewLine(line: string): string {
  const words = line.split(/\s+/).map(decodeWord).filter(Boolean).reverse();
  const last = words[words.length - 1];
  if (last && /^[\u05e4\u05e1]+$/.test(last)) words.splice(words.length - 1, 0, "\u05c3");
  else words.push("\u05c3");
  return words.join(" ").normalize("NFC");
}
