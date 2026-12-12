// Tworzenie paczek przekładów z plików RTF w samym programie (wersje z tools/*.py przeniesione do TypeScript).
// Obsługiwane rodzaje: tekst z BibleWorks (alfabet łaciński/cyrylica), księgi RTF ("Rozdział N" + pogrubione wersety), apokryf.
// Grecki tekst z BibleWorks (Bwgrkl) i pliki morfologii obsługuje nadal narzędzie tools/make_package.py.
import type { Pkg } from "./modules";
import { decodeGreek } from "./bwgreek";
import { decodeHebrewLine } from "./bwheb";

export type Kind = "bw" | "greek" | "hebrew" | "morph" | "ksiega" | "apokryf";
export const KIND_LABELS: Record<string, string> = {
  bw: "Tekst z odnośnikiem przy każdym wersecie („Gen 1:1”) – alfabet łaciński lub cyrylica",
  greek: "Tekst grecki z odnośnikiem przy każdym wersecie („Mat 1:1”)",
  hebrew: "Tekst hebrajski z odnośnikiem przy każdym wersecie („Gen 1:1”)",
  ksiega: "Wiele ksiąg w jednym pliku – tytuły ksiąg, „Rozdział N”, numery wersetów",
  apokryf: "Jedno pismo z przypisami – numeracja „1.”, „2.” i sekcja „Przypisy”",
};
export const KIND_HINTS: Record<string, string> = {
  bw: "Każdy werset zaczyna się od odnośnika w rodzaju „Gen 1:1”, po którym następuje tekst (tak wygląda m.in. eksport z BibleWorks). Dla przekładów polskich, angielskich, łacińskich i podobnych.",
  greek: "Taki sam układ jak wyżej, ale tekst jest zapisany greckim kodowaniem znaków (czcionka Bwgrkl) i program zamienia go na zwykłą grekę. Morfologii nie obsługuje.",
  hebrew: "Tekst hebrajski zapisany starą czcionką (Bwhebb) w kolejności od lewej do prawej, z samogłoskami i akcentami (np. WTT). Program zamienia go na zwykły hebrajski (Unicode); język ustawia się na „he”.",
  ksiega: "Np. Biblia Hebrajska Cylkowa: cały Tanach w jednym pliku, każda księga zaczyna się od nowej strony z tytułem, potem „Rozdział N” i wersety z pogrubionymi numerami. Dla pliku z jedną księgą podaj jej kod.",
  apokryf: "Jedno dzieło (np. Protoewangelia Jakuba): rozdziały i wersety numerowane „1.”, „2.”…, przypisy zebrane w sekcji „Przypisy” na końcu pliku.",
};
export type DbBook = { id: number; bw: string; name_pl: string };
export type Parsed = {
  verses: [string, number, number, string][];
  notes: [string, number, number, string, number, string][];
  newBooks: Pkg["books"];
  info: string[];       // podsumowanie dla użytkownika
  problems: string[];
};

// Księgi spoza podstawowej listy (jak w tools/extra_books.py)
const EXTRA: Record<string, [string, string, string]> = {
  "1Es": ["1Ezd", "1 Księga Ezdrasza (grecka)", "OT"], "3Ma": ["3Mch", "3 Księga Machabejska", "OT"],
  "4Ma": ["4Mch", "4 Księga Machabejska", "OT"], Ode: ["Ody", "Ody", "OT"], Pss: ["PsSal", "Psalmy Salomona", "OT"],
  Jda: ["Sdz (A)", "Księga Sędziów (druga recenzja, kodeks A)", "DC"], Jsa: ["Joz (A)", "Księga Jozuego (tekst równoległy, kodeks A)", "DC"],
  Tbs: ["Tb (S)", "Księga Tobiasza (wersja dłuższa, Sinaiticus)", "DC"], Sip: ["Prolog Syr", "Prolog do Mądrości Syracha", "DC"],
  Epj: ["Lst Jr", "List Jeremiasza", "DC"], Sus: ["Zuz", "Zuzanna", "DC"], Bel: ["Bel", "Bel i Smok", "DC"],
};

/** Bajty pliku RTF -> tekst, w którym każdy bajt to jeden znak (kodowania dobieramy później). */
export function bytesToLatin1(b: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < b.length; i += 32768) parts.push(String.fromCharCode(...b.subarray(i, i + 32768)));
  return parts.join("");
}

const decoders = new Map<string, string[]>();
function byteChar(enc: string, n: number): string {
  let t = decoders.get(enc);
  if (!t) {
    const d = new TextDecoder(enc);
    t = Array.from({ length: 256 }, (_, i) => d.decode(new Uint8Array([i])));
    decoders.set(enc, t);
  }
  return t[n];
}
function decodeRtf(s: string, enc: string): string {
  return s
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, h) => byteChar(enc, parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(((Number(n) % 65536) + 65536) % 65536));
}
function headerEnc(raw: string): string {
  const m = raw.slice(0, 400).match(/\\ansicpg(\d+)/);
  return m ? `windows-${m[1]}` : "windows-1250";
}

const HEB_VERSE = /\{\\f(\d+) \\fs\d+ \\qr (.*?)\{\\f0 \\fs24 ([^}]*?)\}\}\\par/gs;
function fontTable(raw: string): Map<number, string> {
  const fonts = new Map<number, string>();
  for (const m of raw.matchAll(/\{\\f(\d+)\\f(?:nil|charset\d+)\s*([^;]+);\}/g)) fonts.set(Number(m[1]), m[2].trim());
  return fonts;
}
export function sniff(raw: string): Kind | null {
  const head = raw.slice(0, 600000);
  const fonts = fontTable(head);
  const hm = /\{\\f(\d+) \\fs\d+ \\qr /.exec(head);
  if (hm && (fonts.get(Number(hm[1])) ?? "").toLowerCase().includes("bwheb")) return "hebrew";
  const m = head.match(/\{\\f0 \\fs24\\ltrch\\lang1033 [^}]*?\}\{\\(f\d+)\\fs\d+/);
  if (m) {
    if (m[1] === "f1") return (head.match(/@/g)?.length ?? 0) > 200 ? "morph" : "greek";
    return "bw";
  }
  if (head.includes("\\super") && /Przypisy/.test(head)) return "apokryf";
  if (/Rozdzia\\u322\?/.test(head) && /\{\\b \d+\}/.test(head)) return "ksiega";
  return null;
}

// ---------- wyszukiwanie i lista słów ----------
export function searchNorm(s: string): string {
  return s.replace(/æ/g, "ae").replace(/Æ/g, "AE").replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFD").replace(/\p{Mn}/gu, "").normalize("NFC")
    .toLowerCase().replace(/ς/g, "σ").replace(/[^\p{L}\p{N}\s]|_/gu, " ").replace(/\s+/g, " ").trim();
}
function surface(tok: string, lang: string): string {
  if (lang === "he") tok = tok.replace(/[֑-֯]/g, "");
  tok = tok.replace(/^[\p{P}\p{S}\p{Z}\p{C}]+/u, "").replace(/[\p{P}\p{S}\p{Z}\p{C}]+$/u, "");
  return tok.toLowerCase();
}
export function buildWords(verses: { 3: string }[], lang: string): Pkg["words"] {
  const forms = new Map<string, Map<string, number>>();
  for (const v of verses) {
    for (const tok of v[3].split(/[\s־]+/)) {
      const sur = surface(tok, lang);
      if (!sur) continue;
      const norm = searchNorm(sur);
      if (!norm || norm.includes(" ")) continue;
      let m = forms.get(norm);
      if (!m) forms.set(norm, (m = new Map()));
      m.set(sur, (m.get(sur) ?? 0) + 1);
    }
  }
  const out: Pkg["words"] = [];
  for (const [norm, m] of forms) {
    let best = "", bn = -1, total = 0;
    for (const [sur, n] of m) { total += n; if (n > bn) { best = sur; bn = n; } }
    out.push([norm, best, total]);
  }
  return out;
}

// ---------- tekst z BibleWorks ----------
function guessEncoding(font: string): string | null {
  const n = font.toLowerCase();
  if (n.includes("cyr")) return "windows-1251";
  if (n.includes(" ce") || n.endsWith("ce")) return "windows-1250";
  if (n.includes("bwgrk") || n.includes("bwheb") || n.includes("bwtrans")) return null;
  return "windows-1252";
}
function cleanBw(txt: string, enc: string): string {
  return decodeRtf(txt, enc).replace(/\\[a-zA-Z]+-?\d* ?/g, "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}
export function parseBw(raw: string, dbBooks: DbBook[], forcedEnc?: string): Parsed {
  const fonts = new Map<number, string>();
  for (const m of raw.matchAll(/\{\\f(\d+)\\f(?:nil|charset\d+)\s*([^;]+);\}/g)) fonts.set(Number(m[1]), m[2].trim());
  const known = new Set(dbBooks.map((b) => b.bw));
  const verses: Parsed["verses"] = [];
  const unknown: Record<string, number> = {};
  const unsupported = new Set<string>();
  const newBooks: Parsed["newBooks"] = [];
  for (const m of raw.matchAll(/\{\\f0 \\fs24\\ltrch\\lang1033 ([^}]*?)\s*\}\{\\f(\d+)\\fs\d+ (.*?)\}\\par/gs)) {
    const r = m[1].trim().match(/^(\w+)\s+(\d+):(\d+)$/);
    if (!r) continue;
    const fname = fonts.get(Number(m[2])) ?? "";
    const enc = forcedEnc ?? guessEncoding(fname);
    let text: string;
    if (enc === null && fname.toLowerCase().includes("bwgrk")) {
      text = decodeGreek(m[3]).replace(/&/g, "\u2014").trim();
    } else if (enc === null) { unsupported.add(fname); continue; }
    else text = cleanBw(m[3], enc);
    if (!text) continue;
    const bw = r[1];
    if (!known.has(bw)) {
      const ex = EXTRA[bw];
      if (!ex) { unknown[bw] = (unknown[bw] ?? 0) + 1; continue; }
      newBooks.push({ bw, osis: "", short: ex[0], name: ex[1], group: ex[2], ord: 0 });
      known.add(bw);
    }
    verses.push([bw, Number(r[2]), Number(r[3]), text]);
  }
  const info = [`Wersetów: ${verses.length}`, `Ksiąg: ${new Set(verses.map((v) => v[0])).size}`];
  const problems: string[] = [];
  if (Object.keys(unknown).length) problems.push("Pominięte (nieznane kody ksiąg): " + JSON.stringify(unknown));
  if (unsupported.size) problems.push("Pominięte wersety w czcionce, której program jeszcze nie odczytuje (np. hebrajska Bwheb): " + [...unsupported].join(", "));
  return { verses, notes: [], newBooks, info, problems };
}

// ---------- hebrajski (czcionka Bwhebb) ----------
export function parseHebrew(raw: string, dbBooks: DbBook[]): Parsed {
  const fonts = fontTable(raw);
  const known = new Set(dbBooks.map((b) => b.bw));
  const verses: Parsed["verses"] = [];
  const unknown: Record<string, number> = {};
  const newBooks: Parsed["newBooks"] = [];
  for (const m of raw.matchAll(HEB_VERSE)) {
    if (!(fonts.get(Number(m[1])) ?? "").toLowerCase().includes("bwheb")) continue;
    const r = m[3].trim().match(/^(\w+)\s+(\d+):(\d+)$/);
    if (!r) continue;
    const bw = r[1];
    if (!known.has(bw)) {
      const ex = EXTRA[bw];
      if (!ex) { unknown[bw] = (unknown[bw] ?? 0) + 1; continue; }
      newBooks.push({ bw, osis: "", short: ex[0], name: ex[1], group: ex[2], ord: 0 });
      known.add(bw);
    }
    verses.push([bw, Number(r[2]), Number(r[3]), decodeHebrewLine(m[2])]);
  }
  const info = [`Wersetów: ${verses.length}`, `Ksiąg: ${new Set(verses.map((v) => v[0])).size}`];
  const problems: string[] = [];
  if (Object.keys(unknown).length) problems.push("Pominięte (nieznane kody ksiąg): " + JSON.stringify(unknown));
  return { verses, notes: [], newBooks, info, problems };
}

// ---------- księgi RTF (Cylkow) ----------
function paragraphsKsiega(raw: string): { newpage: boolean; text: string }[] {
  const enc = headerEnc(raw);
  const s = decodeRtf(raw, enc);
  const out: { newpage: boolean; text: string }[] = [];
  for (const p0 of s.split(/\\par(?![a-z])/)) {
    const newpage = p0.includes("\\pagebb");
    const p = p0.replace(/\\\{/g, "\x01").replace(/\\\}/g, "\x02").replace(/\\[a-zA-Z]+-?\d* ?/g, "")
      .replace(/[{}]/g, "").replace(/\x01/g, "{").replace(/\x02/g, "}").replace(/\s+/g, " ").trim();
    if (p) out.push({ newpage, text: p });
  }
  return out;
}
export function parseKsiega(raw: string, dbBooks: DbBook[], single?: string): Parsed {
  const titles = new Map(dbBooks.map((b) => [b.name_pl.replace(/\s+/g, " ").trim().toLowerCase(), b.bw]));
  const books = new Map<string, Map<string, string>>();
  const problems: string[] = [];
  let cur: string | undefined = single, chap = 0, last = 0;
  if (single) books.set(single, new Map());
  for (const { newpage, text: p } of paragraphsKsiega(raw)) {
    if (newpage && !single) {
      const bw = titles.get(p.toLowerCase());
      if (bw) { cur = bw; chap = 0; last = 0; if (!books.has(bw)) books.set(bw, new Map()); continue; }
      if (!/^\d+$/.test(p)) problems.push(`Nieznany tytuł księgi: "${p}"`);
      continue;
    }
    if (!cur) continue;
    let m = p.match(/^(?:Rozdział|Psalm)\s+(\d+)$/);
    if (m) { chap = Number(m[1]); last = 0; continue; }
    m = p.match(/^(\d+)\s+(.+)$/);
    const bk = books.get(cur)!;
    if (m && chap) {
      const v = Number(m[1]);
      if (v !== last + 1) problems.push(`${cur} ${chap}:${v} (poprzedni ${last})`);
      bk.set(`${chap}:${v}`, m[2].trim()); last = v;
    } else if (chap && bk.size) problems.push(`${cur}: akapit bez numeru po ${chap}:${last}: "${p.slice(0, 40)}"`);
  }
  const verses: Parsed["verses"] = [];
  for (const b of dbBooks.map((x) => x.bw)) {
    const m = books.get(b);
    if (!m) continue;
    const arr = [...m].map(([k, t]) => { const [c, v] = k.split(":").map(Number); return [b, c, v, t] as Parsed["verses"][number]; });
    arr.sort((x, y) => x[1] - y[1] || x[2] - y[2]);
    verses.push(...arr);
  }
  const names = dbBooks.filter((b) => books.has(b.bw)).map((b) => b.bw);
  const info = [`Wersetów: ${verses.length}`, `Ksiąg: ${names.length}`];
  return { verses, notes: [], newBooks: [], info, problems: problems.slice(0, 40) };
}

// ---------- apokryf ----------
const FN = "\x01", FN_END = "\x02", HEAD = "\x03", HEAD_END = "\x04";
function toPlain(par: string, enc: string): string {
  let s = decodeRtf(par, enc);
  s = s.replace(/\{\\super\s+(\d+)\}/g, (_, n) => FN + n + FN_END);
  s = s.replace(/\{\\b\s+([^{}]*)\}/g, (_, t) => HEAD + t + HEAD_END);
  s = s.replace(/\\tab/g, " \t ");
  s = s.replace(/\\[a-zA-Z]+-?\d* ?/g, "");
  return s.replace(/[{}]/g, "");
}
function cleanAp(t: string): string {
  return t.replace(/[\x01-\x04]/g, "").replace(/\s+/g, " ").trim();
}
export function parseApokryf(raw: string, bw: string): Parsed {
  const enc = headerEnc(raw);
  raw = raw.replace(/\r/g, "");
  const pars = raw.split(/\\par(?![a-z])/);
  let notesStart = -1;
  for (let i = 0; i < pars.length; i++) if (/Przypisy\}/.test(pars[i]) || /\\b\\fs28 Przypisy/.test(pars[i])) { notesStart = i; break; }
  const body = notesStart >= 0 ? pars.slice(0, notesStart) : pars;
  const foot = notesStart >= 0 ? pars.slice(notesStart + 1) : [];
  const verses = new Map<string, string[]>();
  const marks: [number, number, number][] = [];
  const heads: [number, number, string][] = [];
  const problems: string[] = [];
  let c = 0, v = 0;
  let openV: [number, number] | null = null;
  const pendingFn: number[] = [], pendingHeads: string[] = [];
  const key = (a: [number, number]) => `${a[0]}:${a[1]}`;
  const startVerse = (cc: number, vv: number) => {
    openV = [cc, vv];
    if (!verses.has(key(openV))) verses.set(key(openV), []);
    for (const n of pendingFn) marks.push([n, cc, vv]);
    for (const h of pendingHeads) heads.push([cc, vv, h]);
    pendingFn.length = 0; pendingHeads.length = 0;
  };
  const tokRe = new RegExp(`${FN}(\\d+)${FN_END}|${HEAD}([^${HEAD_END}]*)${HEAD_END}|(?<![\\p{L}\\p{N}_,.])(\\d{1,3})\\.(?=[\\s${FN}${HEAD}]|$)`, "gu");
  for (const p of body) {
    if (!p.includes("\\pard")) continue;
    const centered = /\\pard\\qc/.test(p);
    const t = toPlain(p.split("\\pard").slice(1).join("\\pard"), enc);
    if (centered) { openV = null; continue; }
    let pos = 0;
    if (openV) verses.get(key(openV))!.push(" ");
    for (const m of t.matchAll(tokRe)) {
      const chunk = t.slice(pos, m.index);
      if (openV && chunk.trim()) verses.get(key(openV))!.push(chunk);
      pos = m.index! + m[0].length;
      if (m[1]) {
        const n = Number(m[1]);
        if (openV) marks.push([n, openV[0], openV[1]]); else pendingFn.push(n);
      } else if (m[2] !== undefined) {
        openV = null;
        pendingHeads.push(cleanAp(m[2]));
      } else {
        const n = Number(m[3]);
        const rest = t.slice(pos);
        const nxt = rest.replace(new RegExp(`^(?:\\s|${FN}\\d+${FN_END})+`), "");
        const chapterLike = new RegExp(`^\\d{1,3}\\.(?=[\\s${FN}]|$)`).test(nxt) || nxt.trim() === "";
        if (chapterLike && n === c + 1) { c = n; v = 0; openV = null; }
        else if (n === v + 1 && c > 0) { v = n; startVerse(c, v); }
        else if (c === 0 && n === 1 && chapterLike) { c = 1; v = 0; openV = null; }
        else {
          problems.push(`nierozpoznany numer "${n}." po ${c}:${v} (zostawiony w tekście)`);
          if (openV) verses.get(key(openV))!.push(m[0]);
        }
      }
    }
    const chunk = t.slice(pos);
    if (openV && chunk.trim()) verses.get(key(openV))!.push(chunk);
  }
  const notes = new Map<number, string>();
  let cur: number | null = null;
  for (const p of foot) {
    if (!p.includes("\\pard")) continue;
    const t = toPlain(p.split("\\pard").slice(1).join("\\pard"), enc);
    const m = t.match(new RegExp(`^\\s*${HEAD}(\\d+)${HEAD_END}\\s*\\t?\\s*([\\s\\S]*)$`));
    if (m) { cur = Number(m[1]); notes.set(cur, cleanAp(m[2])); }
    else if (cur !== null && cleanAp(t) && !new RegExp(`^\\s*${HEAD}.*Przypisy`).test(t)) notes.set(cur, notes.get(cur) + "\n" + cleanAp(t));
  }
  const vout: Parsed["verses"] = [];
  for (const [k, parts] of verses) {
    const [cc, vv] = k.split(":").map(Number);
    const text = cleanAp(parts.join(""));
    if (text) vout.push([bw, cc, vv, text]);
  }
  vout.sort((a, b) => a[1] - b[1] || a[2] - b[2]);
  const nout: Parsed["notes"] = [];
  for (const [n, cc, vv] of marks) if (notes.has(n)) nout.push([bw, cc, vv, "fn", n, notes.get(n)!]);
  for (const [cc, vv, h] of heads) nout.push([bw, cc, vv, "heading", 0, h]);
  const chs = new Set(vout.map((x) => x[1]));
  return { verses: vout, notes: nout, newBooks: [], info: [`Wersetów: ${vout.length}`, `Rozdziałów: ${chs.size}`, `Przypisów: ${notes.size}`], problems };
}

// ---------- składanie paczki ----------
export type Meta = {
  code: string; name: string; lang: string; license: string; privateText: boolean;
  bookShort?: string; bookName?: string; bookBw?: string;
};
export function buildPackage(kind: Kind, parsed: Parsed, meta: Meta): Pkg {
  const used = new Set(parsed.verses.map((v) => v[0]));
  const newBooks = [...parsed.newBooks];
  if (kind === "apokryf" && meta.bookBw) {
    newBooks.push({ bw: meta.bookBw, osis: "", short: meta.bookShort || meta.bookBw, name: meta.bookName || meta.name, group: "AP", ord: 0 });
  }
  const books = newBooks.filter((b) => used.has(b.bw));
  return {
    format: 1,
    translation: {
      code: meta.code, name: meta.name, lang: meta.lang, rtl: meta.lang === "he" ? 1 : 0, has_tokens: 0,
      license: meta.license || null, private: meta.privateText ? 1 : 0,
    },
    books,
    verses: parsed.verses.map(([b, c, v, t]) => [b, c, v, t, searchNorm(t)]),
    tokens: [],
    notes: parsed.notes,
    words: buildWords(parsed.verses, meta.lang),
  };
}
