// Ustawienia wyglądu: czcionki dla trzech grup pisma (łacińskie, greckie, hebrajskie)
// oraz osobne ustawienia czcionek dla eksportu. Zapamiętywane w localStorage.

export type Script = "lat" | "grc" | "he";

export type DisplayFont = { family: string; size: number; color: string };
export type ExportFont = { family: string; size: number };

export type PanelKey = "search" | "analysis";
export type PanelFont = { family: string; size: number };

export const PANEL_LABELS: Record<PanelKey, string> = {
  search: "Okno wyszukiwania",
  analysis: "Okno analizy morfologicznej",
};

export type Settings = {
  display: Record<Script, DisplayFont>;
  exportFonts: Record<Script, ExportFont>;
  panels: Record<PanelKey, PanelFont>; // czcionka okien wyszukiwania i analizy
  zoom: number; // mnożnik rozmiaru tekstu w oknie tekstu (przyciski A− / A+)
  theme: Theme; // motyw: jasny, ciemny albo zgodny z systemem
};

export type Theme = "light" | "dark" | "auto";
export const THEME_LABELS: Record<Theme, string> = {
  light: "Jasny",
  dark: "Ciemny",
  auto: "Automatyczny (jak w systemie)",
};

export const SCRIPT_LABELS: Record<Script, string> = {
  lat: "Pismo łacińskie (polski, angielski, włoski…)",
  grc: "Grecki",
  he: "Hebrajski",
};

export const DEFAULTS: Settings = {
  display: {
    lat: { family: "Source Serif 4, Georgia", size: 18, color: "#1d2330" },
    grc: { family: "SBL Greek, Gentium Plus", size: 20, color: "#1d2330" },
    he: { family: "SBL Hebrew, Ezra SIL, Noto Serif Hebrew", size: 28, color: "#1d2330" },
  },
  exportFonts: {
    lat: { family: "Times New Roman", size: 12 },
    grc: { family: "SBL Greek", size: 12 },
    he: { family: "SBL Hebrew", size: 14 },
  },
  panels: {
    search: { family: "Inter, Segoe UI", size: 13 },
    analysis: { family: "Inter, Segoe UI", size: 13 },
  },
  zoom: 1,
  theme: "light",
};

export const FONT_SUGGESTIONS: Record<Script, string[]> = {
  lat: ["Source Serif 4", "Georgia", "Times New Roman", "Cambria", "Palatino Linotype", "Garamond", "Segoe UI", "Calibri", "Arial", "Verdana"],
  grc: ["SBL Greek", "Gentium Plus", "Times New Roman", "Cambria", "Palatino Linotype", "Segoe UI"],
  he: ["SBL Hebrew", "Ezra SIL", "Noto Serif Hebrew", "David", "Times New Roman", "Arial"],
};

const KEY = "biblia.settings";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const s = JSON.parse(raw);
    // scalamy z domyślnymi, żeby brakujące pola (po aktualizacji programu) miały wartości
    const merge = <T extends object>(d: T, o: any): T => ({ ...d, ...(o ?? {}) });
    return {
      display: {
        lat: merge(DEFAULTS.display.lat, s.display?.lat),
        grc: merge(DEFAULTS.display.grc, s.display?.grc),
        he: merge(DEFAULTS.display.he, s.display?.he),
      },
      exportFonts: {
        lat: merge(DEFAULTS.exportFonts.lat, s.exportFonts?.lat),
        grc: merge(DEFAULTS.exportFonts.grc, s.exportFonts?.grc),
        he: merge(DEFAULTS.exportFonts.he, s.exportFonts?.he),
      },
      panels: {
        search: merge(DEFAULTS.panels.search, s.panels?.search),
        analysis: merge(DEFAULTS.panels.analysis, s.panels?.analysis),
      },
      zoom: typeof s.zoom === "number" ? s.zoom : 1,
      theme: s.theme === "dark" || s.theme === "auto" ? s.theme : "light",
    };
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* brak dostępu do pamięci – ustawienia działają do zamknięcia programu */
  }
}

/** "SBL Hebrew, Ezra SIL" -> `"SBL Hebrew", "Ezra SIL", serif` (każda nazwa w cudzysłowie) */
export function cssFamily(value: string, fallback: string): string {
  const names = value
    .split(",")
    .map((n) => n.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean)
    .map((n) => `"${n}"`);
  return [...names, fallback].join(", ");
}

export const ZOOM_MIN = 0.6;
export const ZOOM_MAX = 2.5;

// ---------- lista czcionek zainstalowanych w systemie ----------

// Kandydaci sprawdzani, gdy system nie pozwala odczytać pełnej listy
const CANDIDATES = [
  "SBL Greek", "SBL Hebrew", "Gentium Plus", "Gentium Book Plus", "Ezra SIL", "Ezra SIL SR", "Noto Serif Hebrew", "Noto Sans Hebrew",
  "Noto Serif", "Noto Sans", "Cardo", "Linux Libertine O", "Source Serif 4", "Inter",
  "Times New Roman", "Georgia", "Cambria", "Palatino Linotype", "Book Antiqua", "Garamond", "Bookman Old Style", "Century Schoolbook",
  "Constantia", "Sitka Text", "Sitka Heading", "Segoe UI", "Segoe UI Historic", "Calibri", "Candara", "Corbel", "Arial", "Arial Unicode MS",
  "Verdana", "Tahoma", "Trebuchet MS", "Lucida Sans Unicode", "Lucida Bright", "David", "David Libre", "Miriam", "Narkisim", "FrankRuehl",
  "Gisha", "Aharoni", "Levenim MT", "Rod", "Courier New", "Consolas", "Cascadia Code", "Microsoft Sans Serif", "Franklin Gothic Medium",
  "Gill Sans MT", "Tw Cen MT", "Century", "Rockwell", "Baskerville Old Face", "Perpetua", "Goudy Old Style", "Monotype Corsiva",
];

function installedByMeasuring(): string[] {
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return [];
  const sample = "mmmmmmmmmmlli ΑΒΓαβγ אבג 0123";
  const bases = ["monospace", "serif", "sans-serif"];
  const width = (font: string) => {
    c.font = `72px ${font}`;
    return c.measureText(sample).width;
  };
  const baseW = bases.map((b) => width(b));
  return CANDIDATES.filter((name) => bases.some((b, i) => width(`"${name}", ${b}`) !== baseW[i]));
}

let cache: Promise<string[]> | null = null;

/** Zwraca posortowaną listę rodzin czcionek. Najpierw próbuje API systemowego, a gdy się nie uda – wykrywa znane czcionki. */
export function listFonts(): Promise<string[]> {
  if (!cache) {
    cache = (async () => {
      try {
        const q = (window as any).queryLocalFonts;
        if (typeof q === "function") {
          const all: { family: string }[] = await q.call(window);
          const fam = Array.from(new Set(all.map((f) => f.family))).sort((a, b) => a.localeCompare(b));
          if (fam.length) return fam;
        }
      } catch {
        /* brak zgody lub brak API – używamy wykrywania */
      }
      return installedByMeasuring().sort((a, b) => a.localeCompare(b));
    })();
  }
  return cache;
}
