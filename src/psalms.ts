// Numeracja Psalmów. Program pokazuje i zestawia wszystko według numeracji hebrajskiej (BT, BG, OSHB…).
// Przekłady oparte na Septuagincie i Wulgacie (LXX, Wujek, Wulgata) numerują inaczej; tu są przeliczenia
// między obiema numeracjami (rozdział i werset).
export const PSA_BW = "Psa";
const BIG = 999;

/** Fragment tekstu „greckiego”: rozdział gch, wersety gfrom..gto; numer hebrajski wersetu = numer grecki + d. */
export type Seg = { gch: number; gfrom: number; gto: number; d: number };

/** Które fragmenty numeracji greckiej odpowiadają rozdziałowi hebrajskiemu c. */
export function mtSegments(c: number): Seg[] {
  if (c === 9) return [{ gch: 9, gfrom: 1, gto: 21, d: 0 }];
  if (c === 10) return [{ gch: 9, gfrom: 22, gto: BIG, d: -21 }];
  if (c === 114) return [{ gch: 113, gfrom: 1, gto: 8, d: 0 }];
  if (c === 115) return [{ gch: 113, gfrom: 9, gto: BIG, d: -8 }];
  if (c === 116) return [{ gch: 114, gfrom: 1, gto: BIG, d: 0 }, { gch: 115, gfrom: 1, gto: BIG, d: 9 }];
  if (c === 147) return [{ gch: 146, gfrom: 1, gto: BIG, d: 0 }, { gch: 147, gfrom: 1, gto: BIG, d: 11 }];
  if (c <= 8 || (c >= 148 && c <= 151)) return [{ gch: c, gfrom: 1, gto: BIG, d: 0 }];
  return [{ gch: c - 1, gfrom: 1, gto: BIG, d: 0 }];   // 11–113 i 117–146
}

/** Warunek SQL wybierający te wersety grecko-wulgatowe. */
export const segWhere = (segs: Seg[]) =>
  segs.map((s) => `(chapter = ${s.gch} AND verse BETWEEN ${s.gfrom} AND ${s.gto})`).join(" OR ");

/** Numer grecki/wulgatowy (rozdział, werset) → numer hebrajski. */
export function gToMt(ch: number, v: number): [number, number] {
  if (ch <= 8) return [ch, v];
  if (ch === 9) return v <= 21 ? [9, v] : [10, v - 21];
  if (ch <= 112) return [ch + 1, v];
  if (ch === 113) return v <= 8 ? [114, v] : [115, v - 8];
  if (ch === 114) return [116, v];
  if (ch === 115) return [116, v + 9];
  if (ch <= 145) return [ch + 1, v];
  if (ch === 146) return [147, v];
  if (ch === 147) return [147, v + 11];
  return [ch, v];   // 148–150 i 151 (tylko w tekstach greckich)
}
