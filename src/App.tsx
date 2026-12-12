import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactElement } from "react";
import Database from "@tauri-apps/plugin-sql";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import type { ImperativePanelHandle } from "react-resizable-panels";
import { describeMorph } from "./morph";
import SettingsDialog from "./SettingsDialog";
import PackageMaker from "./PackageMaker";
import AboutDialog from "./AboutDialog";
import { sanitizeHtml } from "./sanitize";
import { PSA_BW, gToMt, mtSegments, segWhere } from "./psalms";
import Splash from "./Splash";
import { cleanupInterrupted, finishMigration, getDbPath, installDictPackage, installPackage, migrateUserData, pendingMigration, pickDictPackage, pickPackage, rebuildSearchIndex, removeTranslation, searchIndexStale, type Installed } from "./modules";
import { GREEK_MAP, HEBREW_MAP, toScript } from "./translit";
import { cssFamily, loadSettings, saveSettings, ZOOM_MAX, ZOOM_MIN, type Script, type Settings } from "./settings";
import "./App.css";

const MAX_HITS = 500;

// "$3,$4,$5" dla n = 3 i from = 2: znaczniki parametrów zapytania (wartości nigdy nie są wklejane w tekst SQL)
const marks = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `$${from + i + 1}`).join(",");

type Book = { id: number; bw: string; short_pl: string; name_pl: string; testament?: string };
type ApoNote = { chapter: number; verse: number; kind: string; n: number; text: string };
type Translation = { id: number; code: string; name: string; lang: string; has_tokens: number };
type Row = { translation_id: number; chapter: number; verse: number; text: string };
type Token = {
  translation_id: number; chapter: number; verse: number; pos: number;
  text: string; lemma: string | null; strong: string | null; morph: string | null;
};
type LexEntry = {
  strong: string; lemma: string | null; translit: string | null;
  gloss_en: string | null; definition: string | null;
};
type DictInfo = { code: string; name: string; lang: string; scope: string; license: string; restricted: number; note: string | null };
type CommSet = { code: string; name: string; descr: string | null };
type CommEntry = { id: number; cset: string; k1: number; k2: number; author: string; work: string; url: string; text: string };
const DICT_KEY = "biblia.dicts";
const COMM_KEY = "biblia.comm";
function loadList(key: string): string[] | null {
  try { const v = JSON.parse(localStorage.getItem(key) ?? "null"); return Array.isArray(v) ? v : null; } catch { return null; }
}
function saveList(key: string, v: string[]) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* brak dostępu do pamięci */ }
}
type Hit = { book_id: number; chapter: number; verse: number; text: string };
type Mode = "verse" | "chapter" | "parallel" | "continuous";

// Zapamiętanie stanu między uruchomieniami: wybrane przekłady, miejsce w tekście i tryb widoku
type Session = {
  active?: string[];      // kody wybranych przekładów
  primary?: string | null; // kod przekładu w widoku "Cały rozdział"
  bookId?: number;
  chapter?: number;
  verse?: number;
  mode?: Mode;
  apo?: string | null;     // kod otwartego apokryfu (jeśli czytasz apokryf)
};
const SESSION_KEY = "biblia.session";
function loadSession(): Session {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) ?? "{}") as Session;
  } catch {
    return {};
  }
}
function saveSession(s: Session) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* brak dostępu do pamięci - trudno, zostaną ustawienia domyślne */
  }
}
const SESSION = loadSession();
type Selected = { tr: Translation; tok: Token; bookId: number };
type Tip = { x: number; y: number; tr: Translation; tok: Token };

// Proste ikony (piktogramy) wstążki
const ICONS: Record<string, string> = {
  home: "M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10",
  book: "M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h13v-4",
  scroll: "M7 4h11a2 2 0 0 1 2 2v1H9v11a2 2 0 0 1-4 0V6a2 2 0 0 1 2-2zM9 7v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1-2-4-2 1a7 7 0 0 0-2-1l-.5-2h-4L10 7a7 7 0 0 0-2 1L6 7l-2 4 2 1a7 7 0 0 0 0 2l-2 1 2 4 2-1a7 7 0 0 0 2 1l.5 2h4l.5-2a7 7 0 0 0 2-1l2 1 2-4-2-1a7 7 0 0 0 0-2z",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  check: "M5 12l5 5 9-10",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  back: "M10 6l-6 6 6 6M4 12h16",
  package: "M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  dict: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6",
};
function Ico({ n, size = 16 }: { n: string; size?: number }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[n] ?? ""} /></svg>
  );
}
// Znak w kółku przy przyciskach języków
const LANG_GLYPH: Record<string, string> = {
  pl: "Ą", en: "A", grc: "Α", he: "א", la: "L", it: "I", de: "D", fr: "F", es: "E", pt: "P", ru: "Я", uk: "Ї",
  cs: "Č", sk: "Ž", nl: "N", cu: "Ѣ", syr: "ܐ", arc: "א", cop: "Ⲁ",
};
const USAGE_KEY = "biblia.usage";
function loadUsage(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(USAGE_KEY) ?? "{}") || {}; } catch { return {}; }
}

// Nazwy języków w drzewku przekładów (kody jak w tabeli translations.lang)
const LANG_NAMES: Record<string, string> = {
  pl: "polski", en: "angielski", grc: "grecki", he: "hebrajski", la: "łaciński",
  it: "włoski", de: "niemiecki", fr: "francuski", es: "hiszpański", pt: "portugalski",
  ru: "rosyjski", uk: "ukraiński", cs: "czeski", sk: "słowacki", nl: "niderlandzki",
  cu: "starocerkiewnosłowiański", syr: "syryjski", arc: "aramejski", cop: "koptyjski",
};
const LANG_ORDER = ["pl", "en", "grc", "he", "la", "it", "de", "fr", "es", "pt", "ru", "uk", "cs", "sk", "nl"];

function togglePanel(ref: React.RefObject<ImperativePanelHandle | null>) {
  const p = ref.current;
  if (!p) return;
  if (p.isCollapsed()) p.expand();
  else p.collapse();
}

// Ta sama normalizacja co w build_db.py (bez ogonków, akcentów, samogłosek hebrajskich,
// małe litery, bez interpunkcji). Dzięki temu "swiatlosc" znajdzie "światłość".
function searchNorm(s: string): string {
  return s
    .replace(/æ/g, "ae").replace(/Æ/g, "AE").replace(/œ/g, "oe").replace(/Œ/g, "OE")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/ς/g, "σ")
    .replace(/[^\p{L}\p{N}\s]|_/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Podświetla szukane słowa w tekście wersetu
function highlight(text: string, terms: string[], prefix: boolean) {
  return text.split(/(\s+)/).map((tok, i) => {
    const words = searchNorm(tok).split(" ").filter(Boolean);
    const hit = words.some((w) => terms.some((t) => (prefix ? w.startsWith(t) : w === t)));
    return hit ? <mark key={i}>{tok}</mark> : tok;
  });
}

// Klucze hasła słownikowego dla słowa: hebrajski "H1254a" (numer + litera z OSHB) i "H1254"; grecki "G3056"
function lexKeys(tr: Translation, t: Token): string[] {
  if (tr.lang === "he" && t.lemma) {
    const all = [...t.lemma.matchAll(/(\d+)(?:\s+([a-z]))?/g)];
    const last = all[all.length - 1];
    if (!last) return [];
    return last[2] ? [`H${last[1]}${last[2]}`, `H${last[1]}`] : [`H${last[1]}`];
  }
  return t.strong ? [t.strong] : [];
}

const tokId = (t: Token) => `${t.translation_id}:${t.chapter}:${t.verse}:${t.pos}`;

// Dla każdego słowa wyznacza to, co po nim następuje w tekście wersetu
// (spację, maqqef "־", znak końca wersetu "׃"), żeby zachować oryginalny zapis.
function afterTokens(text: string, toks: Token[]): string[] {
  const starts: number[] = [];
  let from = 0;
  for (const t of toks) {
    const i = text.indexOf(t.text, from);
    if (i < 0) return toks.map(() => " ");
    starts.push(i);
    from = i + t.text.length;
  }
  return toks.map((t, i) => {
    const end = starts[i] + t.text.length;
    return text.slice(end, i + 1 < toks.length ? starts[i + 1] : undefined);
  });
}

type TokensProps = {
  tr: Translation;
  text: string;
  toks: Token[];
  selId: string | null;
  onHover: (e: MouseEvent<HTMLSpanElement>, tr: Translation, t: Token) => void;
  onLeave: () => void;
  onPick: (tr: Translation, t: Token) => void;
};

// Werset złożony z klikalnych słów
function Tokens({ tr, text, toks, selId, onHover, onLeave, onPick }: TokensProps) {
  const after = afterTokens(text, toks);
  return (
    <>
      {toks.map((t, i) => (
        <span key={t.pos}>
          <span
            className={`w ${selId === tokId(t) ? "sel" : ""}`}
            onMouseEnter={(e) => onHover(e, tr, t)}
            onMouseLeave={onLeave}
            onClick={() => onPick(tr, t)}
          >
            {t.text}
          </span>
          {after[i]}
        </span>
      ))}
    </>
  );
}

export default function App() {
  const searchRef = useRef<ImperativePanelHandle>(null);
  const analysisRef = useRef<ImperativePanelHandle>(null);
  const dbRef = useRef<Database | null>(null);

  const [ready, setReady] = useState(false);
  // okienko powitalne: widoczne co najmniej SPLASH_MIN_MS, potem znika (kliknięcie też je zamyka)
  const SPLASH_MIN_MS = 2200;
  const splashStart = useRef(Date.now());
  const [splashFade, setSplashFade] = useState(false);
  const [mig, setMig] = useState<{ msg: string; frac: number; info?: string } | null>(null);
  const [migError, setMigError] = useState<string | null>(null);
  const [splashDone, setSplashDone] = useState(false);
  const [books, setBooks] = useState<Book[]>([]);
  const [translations, setTranslations] = useState<Translation[]>([]);
  const [active, setActive] = useState<number[]>([]);
  // Apokryfy: osobne dzieła (przekłady z księgami grupy AP), czytane bez porównań z tekstem biblijnym
  const [apoTrIds, setApoTrIds] = useState<number[]>([]);
  const [apoTrBooks, setApoTrBooks] = useState<Record<number, number[]>>({});
  const [apoId, setApoId] = useState<number | null>(null);
  const prevPos = useRef<{ bookId: number; chapter: number; verse: number } | null>(null);
  const [apoNotes, setApoNotes] = useState<ApoNote[]>([]);
  const [showNotes, setShowNotes] = useState(true);
  const [bookId, setBookId] = useState(SESSION.bookId ?? 1);
  const [chapter, setChapter] = useState(SESSION.chapter ?? 1);
  const [verse, setVerse] = useState(SESSION.verse ?? 1);
  const [chapterCount, setChapterCount] = useState(1);
  const [psaNoteOff, setPsaNoteOff] = useState(() => { try { return localStorage.getItem("biblia.psanote") === "off"; } catch { return false; } });
  const [gIds, setGIds] = useState<number[]>([]);   // przekłady z numeracją psalmów grecko-wulgatową (LXX, Wujek, Wulgata)
  const [verseCount, setVerseCount] = useState(1);
  const [mode, setMode] = useState<Mode>(SESSION.mode ?? "verse");
  const [rows, setRows] = useState<Row[]>([]);
  const [tokens, setTokens] = useState<Token[]>([]);
  const lexCache = useRef<Record<string, LexEntry | null>>({});
  const [lexVer, setLexVer] = useState(0);
  // Słowniki (wbudowane w bazę) i komentarze
  const [dicts, setDicts] = useState<DictInfo[]>([]);
  const [commSets, setCommSets] = useState<CommSet[]>([]);
  const [dictOn, setDictOn] = useState<string[]>(() => loadList(DICT_KEY) ?? ["strong", "strong_pl", "dodson", "abbott"]);
  const [commOn, setCommOn] = useState<string[]>(() => loadList(COMM_KEY) ?? ["ojcowie"]);
  const [dictEntries, setDictEntries] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<CommEntry[]>([]);
  const [commAuthor, setCommAuthor] = useState("");
  const [commOpen, setCommOpen] = useState(true);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [aboutDict, setAboutDict] = useState<string | null>(null);
  const [dictBusy, setDictBusy] = useState(false);
  const [dictMsg, setDictMsg] = useState("");

  // Menu przekładów (drzewko według języków)

  // Przekład wyświetlany w widoku "Cały rozdział" (osobny wybór, nie zmienia zestawu przekładów)
  const [primaryId, setPrimaryId] = useState<number | null>(null);
  const [ribbonTab, setRibbonTab] = useState<"home" | "tr" | "apo" | "pkg" | "dict">("home");
  const [pkgBusy, setPkgBusy] = useState(false);
  const [makerOpen, setMakerOpen] = useState(false);
  const [pkgMsg, setPkgMsg] = useState("");
  const [pkgFrac, setPkgFrac] = useState(0);
  const [delId, setDelId] = useState<number | null>(null); // przekład czekający na potwierdzenie usunięcia
  const [ribbonOpen, setRibbonOpen] = useState(true);
  const [contUpto, setContUpto] = useState(3); // do którego rozdziału wyświetlono tekst ciągły
  const bodyRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const trackedCh = useRef<number | null>(null); // rozdział ustawiony przewijaniem (nie przez użytkownika)
  const [trLang, setTrLang] = useState<string | null>(null); // język otwarty w drugiej belce
  const [usage, setUsage] = useState<Record<string, number>>(loadUsage); // ile razy włączono dany przekład
  const [sysDark, setSysDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  const [pickMenu, setPickMenu] = useState(false);
  const pickRef = useRef<HTMLDivElement>(null);

  // Menu "Widok" (przełączniki paneli bocznych)
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => saveSettings(settings), [settings]);
  const fallbackOf = (sc: Script) => (sc === "lat" ? "serif" : sc === "grc" ? "serif" : "serif");
  const cssFont = (sc: Script, family: string) => cssFamily(family, fallbackOf(sc));
  const changeZoom = (d: number) =>
    setSettings((st) => ({ ...st, zoom: Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, st.zoom + d)) * 10) / 10 }));
  useEffect(() => {
    try { localStorage.setItem(USAGE_KEY, JSON.stringify(usage)); } catch { /* bez pamięci: tylko do zamknięcia */ }
  }, [usage]);
  // Motyw: jasny / ciemny / automatyczny (wg systemu)
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const dark = settings.theme === "dark" || (settings.theme === "auto" && sysDark);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  // Domyślny ciemny kolor tekstu zamieniamy w ciemnym motywie na jasny (kolory wybrane przez użytkownika zostają)
  const txtColor = (c: string) => (dark && c.toLowerCase() === "#1d2330" ? "#e3e7ee" : c);
  // Po starcie odczytaj, które panele boczne są widoczne
  useEffect(() => {
    if (!ready) return;
    setSearchOpen(!(searchRef.current?.isCollapsed() ?? false));
    setAnalysisOpen(!(analysisRef.current?.isCollapsed() ?? false));
  }, [ready]);
  const appStyle = {
    "--lat-fam": cssFont("lat", settings.display.lat.family),
    "--lat-size": settings.display.lat.size,
    "--lat-color": txtColor(settings.display.lat.color),
    "--grc-fam": cssFont("grc", settings.display.grc.family),
    "--grc-size": settings.display.grc.size,
    "--grc-color": txtColor(settings.display.grc.color),
    "--he-fam": cssFont("he", settings.display.he.family),
    "--he-size": settings.display.he.size,
    "--he-color": txtColor(settings.display.he.color),
    "--search-fam": cssFont("lat", settings.panels.search.family),
    "--search-size": settings.panels.search.size,
    "--an-fam": cssFont("lat", settings.panels.analysis.family),
    "--an-size": settings.panels.analysis.size,
  } as React.CSSProperties;
  const [searchOpen, setSearchOpen] = useState(true);
  const [analysisOpen, setAnalysisOpen] = useState(true);
  const [error, setError] = useState("");

  // Dymek i analiza
  const [tip, setTip] = useState<Tip | null>(null);
  const [sel, setSel] = useState<Selected | null>(null);

  // Wyszukiwarka
  const [query, setQuery] = useState("");
  const [searchTr, setSearchTr] = useState<number | null>(null);
  const [prefix, setPrefix] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [hitTotal, setHitTotal] = useState<number | null>(null);
  const [terms, setTerms] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [hitPrefix, setHitPrefix] = useState(false); // czy ostatnie wyszukiwanie było "po początku słowa"
  const [sugg, setSugg] = useState<{ word: string; shown: string; n: number }[]>([]);
  const [suggOpen, setSuggOpen] = useState(false);
  const [suggIdx, setSuggIdx] = useState(-1);
  const suggReq = useRef(0);

  // Księgi i przekłady z bazy (przy starcie i po zainstalowaniu/usunięciu paczki)
  async function loadCatalog(db: Database) {
    setBooks(await db.select<Book[]>("SELECT id, bw, short_pl, name_pl, testament FROM books ORDER BY ord"));
    const tr = await db.select<Translation[]>(
      "SELECT id, code, name, lang, has_tokens FROM translations ORDER BY id"
    );
    setTranslations(tr);
    // które przekłady to apokryfy (mają księgi grupy AP)
    const apoMap: Record<number, number[]> = {};
    try {
      const ap = await db.select<{ translation_id: number; book_id: number }[]>(
        "SELECT DISTINCT translation_id, book_id FROM verses WHERE book_id IN (SELECT id FROM books WHERE testament = 'AP')"
      );
      for (const r of ap) (apoMap[r.translation_id] = apoMap[r.translation_id] ?? []).push(r.book_id);
    } catch {
      /* brak apokryfów */
    }
    const apoIds = Object.keys(apoMap).map(Number);
    setApoTrBooks(apoMap);
    setApoTrIds(apoIds);
    return { tr, apoIds };
  }

  // 1. Po otwarciu okna: połącz z bazą i wczytaj księgi oraz przekłady
  useEffect(() => {
    async function init() {
      try {
        const path = (await getDbPath()).replace(/\\/g, "/");
        const db = await Database.load("sqlite:" + path);
        dbRef.current = db;
        // instalacja przerwana np. zamknięciem programu: usuń dane zapisane "na boku" (poprzednia wersja zostaje)
        try {
          await cleanupInterrupted(db);
        } catch {
          /* baza tylko do odczytu albo uszkodzona: błąd pokaże się przy pierwszym zapisie */
        }
        // po aktualizacji programu: przenieś przekłady i słowniki doinstalowane przez użytkownika do nowej bazy
        try {
          const pend = await pendingMigration();
          if (pend) {
            const info = "Program zawiera nowszą bazę tekstów i słowników. Przenoszę Twoje własne przekłady i słowniki — to dzieje się jednorazowo, nie zamykaj programu.";
            setMig({ msg: "Przygotowuję aktualizację…", frac: 0, info });
            await migrateUserData(db, pend, (msg, frac) => setMig({ msg, frac, info }));
            await finishMigration();
          }
        } catch (e) {
          // stara baza zostaje na dysku - przenoszenie zostanie ponowione przy następnym uruchomieniu
          setMigError("Nie udało się przenieść Twoich przekładów i słowników ze starej bazy: " + String(e) + " Dane nie zostały usunięte; program spróbuje ponownie przy następnym uruchomieniu.");
        }
        // indeks wyszukiwania po przeniesieniu danych albo po przerwanej wcześniej przebudowie
        try {
          if (await searchIndexStale(db)) {
            setMig({ msg: "Buduję indeks wyszukiwania…", frac: 0.5, info: "Poprzednia zmiana przekładów nie została dokończona. Kończę ją teraz, to potrwa chwilę." });
            await rebuildSearchIndex(db);
          }
        } catch (e) {
          setMigError("Nie udało się zbudować indeksu wyszukiwania: " + String(e) + " Program spróbuje ponownie przy następnym uruchomieniu.");
        }
        setMig(null);
        const { tr, apoIds } = await loadCatalog(db);
        const apoSaved = tr.find((t) => t.code === SESSION.apo && apoIds.includes(t.id));
        if (apoSaved) setApoId(apoSaved.id);
        // przekłady z poprzedniego uruchomienia (po kodach); gdy ich nie ma, domyślne
        const saved = (SESSION.active ?? [])
          .map((code) => tr.find((t) => t.code === code)?.id)
          .filter((id): id is number => id != null && !apoIds.includes(id));
        const defaults = tr.filter((t) => ["BT", "BG", "OSHB"].includes(t.code)).map((t) => t.id);
        setActive(saved.length ? saved : defaults.length ? defaults : tr.filter((t) => !apoIds.includes(t.id)).map((t) => t.id));
        const prim = tr.find((t) => t.code === SESSION.primary);
        if (prim) setPrimaryId(prim.id);
        setSearchTr(tr.find((t) => t.code === "BT")?.id ?? tr[0]?.id ?? null);
        try {
          setDicts(await db.select<DictInfo[]>("SELECT code, name, lang, scope, license, restricted, note FROM dicts ORDER BY ord"));
        } catch { setDicts([]); }
        try {
          setCommSets(await db.select<CommSet[]>("SELECT code, name, descr FROM comm_sets ORDER BY ord"));
        } catch { setCommSets([]); }
        setReady(true);
      } catch (e) {
        setError(String(e));
      }
    }
    init();
  }, []);

  useEffect(() => {
    if (!ready && !error) return;
    const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - splashStart.current));
    const a = setTimeout(() => setSplashFade(true), wait);
    return () => clearTimeout(a);
  }, [ready, error]);
  useEffect(() => {
    if (!splashFade) return;
    const b = setTimeout(() => setSplashDone(true), 700);
    return () => clearTimeout(b);
  }, [splashFade]);

  // Zapis stanu przy każdej zmianie (żeby po ponownym otwarciu wszystko było jak przy zamknięciu)
  useEffect(() => {
    if (!ready) return;
    const code = (id: number) => translations.find((t) => t.id === id)?.code;
    saveSession({
      active: active.map(code).filter((c): c is string => !!c),
      primary: primaryId != null ? code(primaryId) ?? null : null,
      bookId,
      chapter,
      verse,
      mode,
      apo: apoId != null ? code(apoId) ?? null : null,
    });
  }, [ready, translations, active, primaryId, bookId, chapter, verse, mode, apoId]);

  const psaId = books.find((b) => b.bw === PSA_BW)?.id ?? null;

  // Które przekłady numerują Psalmy po grecku/wulgatowemu: w nich Ps 9 ma ok. 39 wersetów (w hebrajskim 21)
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db || psaId == null) return;
    db.select<{ translation_id: number; n: number }[]>(
      "SELECT translation_id, COUNT(*) AS n FROM verses WHERE book_id = $1 AND chapter = 9 GROUP BY translation_id", [psaId])
      .then((r) => setGIds(r.filter((x) => x.n > 30).map((x) => x.translation_id)))
      .catch(() => setGIds([]));
  }, [ready, translations, psaId]);

  // Przekłady, według których liczymy rozdziały i wersety (wybrane; w trybie apokryfu wszystkie)
  const navIds = (() => {
    const ids = [...new Set([...active, ...(primaryId != null ? [primaryId] : [])])].filter((id) => !apoTrIds.includes(id));
    return apoId != null || ids.length === 0 ? null : ids;
  })();
  const navKey = navIds ? navIds.join(",") : "";

  // 2. Zmiana księgi: ile ma rozdziałów (według wybranych przekładów; Psalmy: 150, a 151 tylko gdy ma go któryś z nich)
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db) return;
    const inList = navIds ? `AND translation_id IN (${navKey})` : "";
    if (bookId === psaId) {
      db.select<{ x: number }[]>(`SELECT 1 AS x FROM verses WHERE book_id = $1 AND chapter = 151 ${inList} LIMIT 1`, [bookId])
        .then((r) => setChapterCount(r.length ? 151 : 150))
        .catch((e) => setError(String(e)));
      return;
    }
    db.select<{ m: number }[]>(`SELECT MAX(chapter) AS m FROM verses WHERE book_id = $1 ${inList}`, [bookId])
      .then((r) => setChapterCount(r[0]?.m ?? 1))
      .catch((e) => setError(String(e)));
  }, [ready, bookId, navKey, psaId]);

  // 3. Zmiana rozdziału: ile ma wersetów
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db) return;
    const gset = new Set(gIds);
    const psa = bookId === psaId;
    const idsN = navIds && psa ? navIds.filter((id) => !gset.has(id)) : navIds;
    const idsG = navIds && psa ? navIds.filter((id) => gset.has(id)) : [];
    const jobs: Promise<number>[] = [];
    if (!(psa && navIds && idsN && idsN.length === 0)) {
      const inList = idsN ? `AND translation_id IN (${idsN.join(",")})` : "";
      jobs.push(db.select<{ m: number | null }[]>(
        `SELECT MAX(verse) AS m FROM verses WHERE book_id = $1 AND chapter = $2 ${inList}`, [bookId, chapter]).then((r) => r[0]?.m ?? 0));
    }
    if (psa && idsG.length) {
      const segs = mtSegments(chapter);
      jobs.push(db.select<{ chapter: number; m: number }[]>(
        `SELECT chapter, MAX(verse) AS m FROM verses WHERE book_id = $1 AND translation_id IN (${idsG.join(",")})
         AND (${segWhere(segs)}) GROUP BY chapter`, [bookId])
        .then((r) => Math.max(0, ...r.map((x) => gToMt(x.chapter, x.m)[1]))));
    }
    Promise.all(jobs)
      .then((v) => setVerseCount(Math.max(1, ...v)))
      .catch((e) => setError(String(e)));
  }, [ready, bookId, chapter, navKey, psaId, gIds]);

  // 4. Pobranie tekstu (i słów z analizą) do wyświetlenia
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db) return;
    // wybrane przekłady oraz przekład do widoku całego rozdziału (liczby z bazy, więc bezpieczne)
    const whole = apoId != null;     // apokryf: cały tekst dzieła naraz
    const wanted = whole ? [apoId as number] : primaryId != null ? [...new Set([...active, primaryId])] : active;
    const tokIds = translations
      .filter((t) => wanted.includes(t.id) && t.has_tokens)
      .map((t) => t.id)
      .join(",");
    const cont = mode === "continuous" && !whole;   // tekst ciągły: cała księga naraz
    const onlyVerse = mode === "verse" && !whole;
    // Psalmy: przekłady z numeracją grecko-wulgatową czytamy osobno i przeliczamy na numerację hebrajską
    const isPsa = bookId === psaId && !whole;
    const gset = new Set(isPsa ? gIds : []);
    const wantedG = wanted.filter((id) => gset.has(id));
    const idsG = wantedG.join(",");
    const idsN = wanted.filter((id) => !gset.has(id)).join(",") || "0";
    const tokIdsAll = tokIds ? tokIds.split(",").map(Number) : [];
    const tokG = tokIdsAll.filter((id) => gset.has(id)).join(",");
    const tokN = tokIdsAll.filter((id) => !gset.has(id)).join(",");
    const params = whole || cont ? [bookId] : onlyVerse ? [bookId, chapter, verse] : [bookId, chapter];
    const verseFilter = onlyVerse ? "AND verse = $3" : "";

    const rowsSql = whole || cont
      ? `SELECT translation_id, chapter, verse, text FROM verses
         WHERE book_id = $1 AND translation_id IN (${idsN}) ORDER BY chapter, verse`
      : `SELECT translation_id, chapter, verse, text FROM verses
         WHERE book_id = $1 AND chapter = $2 ${verseFilter}
         AND translation_id IN (${idsN}) ORDER BY verse`;
    const tokSql = cont
      ? `SELECT translation_id, chapter, verse, pos, text, lemma, strong, morph FROM tokens
         WHERE book_id = $1 AND translation_id IN (${gset.has(primaryId ?? 0) ? 0 : primaryId ?? 0}) ORDER BY chapter, verse, pos`
      : `SELECT translation_id, chapter, verse, pos, text, lemma, strong, morph FROM tokens
         WHERE book_id = $1 AND chapter = $2 ${verseFilter}
         AND translation_id IN (${tokN || 0}) ORDER BY translation_id, verse, pos`;

    // przekłady grecko-wulgatowe: wybór fragmentów odpowiadających rozdziałowi hebrajskiemu i przeliczenie numerów
    const segCond = cont ? "1=1" : segWhere(mtSegments(chapter));
    const gRowsSql = `SELECT translation_id, chapter, verse, text FROM verses
         WHERE book_id = $1 AND translation_id IN (${idsG || 0}) AND (${segCond})`;
    const gTokIds = cont ? (gset.has(primaryId ?? 0) ? String(primaryId) : "") : tokG;
    const gTokSql = `SELECT translation_id, chapter, verse, pos, text, lemma, strong, morph FROM tokens
         WHERE book_id = $1 AND translation_id IN (${gTokIds || 0}) AND (${segCond})`;
    const remap = <T extends { chapter: number; verse: number }>(list: T[]): T[] =>
      list.map((x) => { const [c, v] = gToMt(x.chapter, x.verse); return { ...x, chapter: c, verse: v }; })
        .filter((x) => cont || (x.chapter === chapter && (!onlyVerse || x.verse === verse)));

    Promise.all([
      db.select<Row[]>(rowsSql, params),
      tokN && !whole && !(cont && gset.has(primaryId ?? 0)) ? db.select<Token[]>(tokSql, params) : Promise.resolve([] as Token[]),
      idsG ? db.select<Row[]>(gRowsSql, [bookId]).then(remap) : Promise.resolve([] as Row[]),
      gTokIds && !whole ? db.select<Token[]>(gTokSql, [bookId]).then(remap) : Promise.resolve([] as Token[]),
    ])
      .then(async ([r0, t0, rg, tg]) => {
        const r = rg.length ? [...r0, ...rg.sort((a, b) => a.chapter - b.chapter || a.verse - b.verse)] : r0;
        const t = tg.length
          ? [...t0, ...tg.sort((a, b) => a.translation_id - b.translation_id || a.chapter - b.chapter || a.verse - b.verse || a.pos - b.pos)]
          : t0;
        // hasła słownikowe dla wyświetlanych słów (tylko te, których jeszcze nie mamy)
        const need = new Set<string>();
        for (const tok of t) {
          const tr = translations.find((x) => x.id === tok.translation_id);
          if (!tr) continue;
          for (const k of lexKeys(tr, tok)) {
            if (/^[HG]\d+[a-z]?$/.test(k) && !(k in lexCache.current)) need.add(k);
          }
        }
        if (need.size > 0) {
          const keys = [...need];
          const got = await db.select<LexEntry[]>(
            `SELECT strong, lemma, translit, gloss_en, definition FROM lexicon WHERE strong IN (${marks(keys.length)})`,
            keys
          );
          for (const k of keys) lexCache.current[k] = null;
          for (const e of got) lexCache.current[e.strong] = e;
          setLexVer((v) => v + 1);
        }
        setRows(r);
        setTokens(t);
        setError("");
      })
      .catch((e) => setError(String(e)));
  }, [ready, bookId, mode === "continuous" ? 0 : chapter, mode === "verse" ? verse : 0, mode, active, translations, primaryId, apoId, gIds, psaId]);

  // 4b. Hasła klikniętego słowa we wszystkich włączonych słownikach (ładowane na żądanie)
  useEffect(() => {
    const db = dbRef.current;
    if (!sel || !db || dicts.length === 0) {
      setDictEntries({});
      return;
    }
    const keys = lexKeys(sel.tr, sel.tok).filter((k) => /^[HG]\d+[a-z]?$/.test(k));
    const on = dicts.filter((d) => dictOn.includes(d.code)).map((d) => d.code);
    if (keys.length === 0 || on.length === 0) {
      setDictEntries({});
      return;
    }
    let cancelled = false;
    db.select<{ dict: string; strong: string; html: string }[]>(
      `SELECT dict, strong, html FROM dict_entries WHERE strong IN (${marks(keys.length)})
       AND dict IN (${marks(on.length, keys.length)})`,
      [...keys, ...on]
    )
      .then((r) => {
        if (cancelled) return;
        const out: Record<string, string> = {};
        for (const code of on) {
          for (const k of keys) {
            const hit = r.find((x) => x.dict === code && x.strong === k);
            if (hit) { out[code] = hit.html; break; }
          }
        }
        setDictEntries(out);
      })
      .catch(() => !cancelled && setDictEntries({}));
    return () => {
      cancelled = true;
    };
  }, [sel, dicts, dictOn]);

  // 4c. Komentarze do bieżącego wersetu
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db || apoId != null || commOn.length === 0 || commSets.length === 0) {
      setComments([]);
      return;
    }
    const sets = commOn.filter((c) => commSets.some((x) => x.code === c));
    if (sets.length === 0) {
      setComments([]);
      return;
    }
    const k = chapter * 1000 + verse;
    let cancelled = false;
    db.select<CommEntry[]>(
      `SELECT id, cset, k1, k2, author, work, url, text FROM comments
       WHERE book_id = $1 AND k1 <= $2 AND k2 >= $2 AND cset IN (${marks(sets.length, 2)})
       ORDER BY cset, author, (k2 - k1), id LIMIT 400`,
      [bookId, k, ...sets]
    )
      .then((r) => !cancelled && setComments(r))
      .catch(() => !cancelled && setComments([]));
    return () => {
      cancelled = true;
    };
  }, [ready, bookId, chapter, verse, commOn, commSets, apoId]);

  // Przypisy i śródtytuły czytanego apokryfu
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db || apoId == null) {
      setApoNotes([]);
      return;
    }
    let cancelled = false;
    db.select<ApoNote[]>(
      "SELECT chapter, verse, kind, n, text FROM notes WHERE translation_id = $1 AND book_id = $2 ORDER BY chapter, verse, n",
      [apoId, bookId]
    )
      .then((r) => !cancelled && setApoNotes(r))
      .catch(() => !cancelled && setApoNotes([]));
    return () => {
      cancelled = true;
    };
  }, [ready, apoId, bookId]);

  // W apokryfie wybór rozdziału lub wersetu przewija tekst do tego miejsca
  useEffect(() => {
    if (apoId == null) return;
    const el = document.getElementById(verse > 1 ? `av-${chapter}-${verse}` : `ch-${chapter}`) ?? document.getElementById(`ch-${chapter}`);
    el?.scrollIntoView({ block: "start" });
  }, [apoId, chapter, verse, rows]);

  // Zamknięcie menu wyboru przekładu do rozdziału: kliknięcie poza nim albo Esc
  useEffect(() => {
    if (!pickMenu) return;
    const onDown = (e: globalThis.MouseEvent) => {
      if (pickRef.current && !pickRef.current.contains(e.target as Node)) setPickMenu(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPickMenu(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pickMenu]);

  // 5. W układzie równoległym przewiń do wybranego wersetu
  useEffect(() => {
    if (mode === "parallel") {
      document.getElementById(`v-${verse}`)?.scrollIntoView({ block: "center" });
    }
  }, [rows, mode, verse]);

  // Słowa pogrupowane: "przekład:werset" -> lista słów
  const tokMap = useMemo(() => {
    const m = new Map<string, Token[]>();
    for (const t of tokens) {
      const k = `${t.translation_id}:${t.chapter}:${t.verse}`;
      const arr = m.get(k);
      if (arr) arr.push(t);
      else m.set(k, [t]);
    }
    return m;
  }, [tokens]);

  async function runSearch(q: string = query, trId: number | null = searchTr, usePrefix: boolean = prefix) {
    const db = dbRef.current;
    const t = searchNorm(q).split(" ").filter(Boolean);
    if (!db || trId == null || t.length === 0) return;
    setSuggOpen(false);
    setBusy(true);
    setError("");
    try {
      // Każde słowo w cudzysłowie; gwiazdka = dowolne zakończenie
      const match = t.map((w) => `"${w}"${usePrefix ? "*" : ""}`).join(" ");
      const from = `FROM verses_fts f
                    JOIN verses v ON v.id = f.rowid
                    JOIN books b ON b.id = v.book_id
                    WHERE verses_fts MATCH $1 AND v.translation_id = $2`;
      const count = await db.select<{ n: number }[]>(`SELECT COUNT(*) AS n ${from}`, [match, trId]);
      const list = await db.select<Hit[]>(
        `SELECT v.book_id, v.chapter, v.verse, v.text ${from}
         ORDER BY b.ord, v.chapter, v.verse LIMIT ${MAX_HITS}`,
        [match, trId]
      );
      setHitPrefix(usePrefix);
      setTerms(t);
      setHitTotal(count[0]?.n ?? 0);
      setHits(list);
    } catch (e) {
      setError("Błąd wyszukiwania: " + String(e));
    } finally {
      setBusy(false);
    }
  }

  // Podpowiedzi: słowa przekładu zaczynające się od wpisanego początku (najczęstsze najpierw)
  useEffect(() => {
    const db = dbRef.current;
    const last = query.endsWith(" ") ? "" : searchNorm(query).split(" ").pop() ?? "";
    if (!db || searchTr == null || last.length < 2) {
      setSugg([]);
      return;
    }
    const id = ++suggReq.current;
    db.select<{ word: string; shown: string; n: number }[]>(
      `SELECT word, shown, n FROM words
       WHERE translation_id = $1 AND word >= $2 AND word < $3
       ORDER BY n DESC, word LIMIT 15`,
      [searchTr, last, last + "\uffff"]
    )
      .then((r) => {
        if (id === suggReq.current) {
          setSugg(r);
          setSuggIdx(-1);
        }
      })
      .catch(() => id === suggReq.current && setSugg([])); // brak tabeli words: bez podpowiedzi
  }, [query, searchTr, ready]);

  function pickSuggestion(shown: string) {
    const q = query.replace(/\S+$/, shown);
    setQuery(q);
    setSuggOpen(false);
    runSearch(q, searchTr, false);
  }

  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" && sugg.length) {
      e.preventDefault();
      setSuggOpen(true);
      setSuggIdx((i) => Math.min(i + 1, sugg.length - 1));
    } else if (e.key === "ArrowUp" && sugg.length) {
      e.preventDefault();
      setSuggIdx((i) => Math.max(i - 1, -1));
    } else if (e.key === "Escape") {
      setSuggOpen(false);
    } else if (e.key === "Enter") {
      if (suggOpen && suggIdx >= 0 && sugg[suggIdx]) pickSuggestion(sugg[suggIdx].shown);
      else runSearch();
    }
  }

  // Dwukrotne kliknięcie słowa w tekście: wstaw je do wyszukiwarki (w przekładzie, z którego pochodzi) i szukaj
  function onTextDblClick() {
    const selection = window.getSelection();
    const raw = selection?.toString() ?? "";
    const word = raw.split(/[\s\u05BE]+/).map((w) => w.replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "")).find(Boolean);
    if (!word) return;
    const node = selection?.anchorNode;
    const el = node instanceof Element ? node : node?.parentElement;
    const holder = el?.closest("[data-tr]") as HTMLElement | null;
    const trId = holder ? Number(holder.dataset.tr) : primary?.id ?? searchTr;
    if (trId == null) return;
    searchRef.current?.expand();
    setSearchOpen(true);
    setQuery(word);
    setSearchTr(trId);
    runSearch(word, trId, false);
  }

  function openHit(h: Hit) {
    if (searchTr != null && apoTrIds.includes(searchTr)) {
      enterApo(searchTr, h.chapter, h.verse);
      return;
    }
    if (apoId != null) setApoId(null);
    // trafienie w przekładzie z numeracją grecko-wulgatową: przelicz Psalm na numerację hebrajską
    const [hc, hv] = h.book_id === psaId && searchTr != null && gIds.includes(searchTr) ? gToMt(h.chapter, h.verse) : [h.chapter, h.verse];
    setBookId(h.book_id);
    setChapter(hc);
    setVerse(hv);
    if (mode === "chapter") setMode("verse");
  }

  // Kliknięcie zielonego odnośnika w haśle słownika otwiera werset w oknie głównym
  function onLexClick(e: MouseEvent<HTMLDivElement>) {
    const a = (e.target as HTMLElement).closest("a.ref") as HTMLElement | null;
    const m = a?.dataset.ref?.match(/^(\w+)\.(\d+)\.(\d+)$/);
    if (!m) return;
    const b = books.find((x) => x.bw === m[1]);
    if (!b) return;
    if (apoId != null) setApoId(null);
    setBookId(b.id);
    setChapter(Number(m[2]));
    setVerse(Number(m[3]));
    if (mode === "chapter") setMode("verse");
  }

  function hoverToken(e: MouseEvent<HTMLSpanElement>, tr: Translation, tok: Token) {
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ x: r.left + r.width / 2, y: r.bottom + 6, tr, tok });
  }

  function pickToken(tr: Translation, tok: Token) {
    setSel({ tr, tok, bookId });
    if (analysisRef.current?.isCollapsed()) analysisRef.current.expand();
  }

  // W trybie apokryfu pokazujemy tylko ten jeden tekst; wybór przekładów biblijnych czeka i wraca po wyjściu
  const apoMode = apoId != null;
  const viewActive = apoId != null ? [apoId] : active;
  // Kolejność jak w tablicy "active" (użytkownik może ją zmieniać w menu Przekłady)
  const activeTr = viewActive
    .map((id) => translations.find((t) => t.id === id))
    .filter((t): t is Translation => !!t);
  const bibleActive = active.map((id) => translations.find((t) => t.id === id)).filter((t): t is Translation => !!t && !apoTrIds.includes(t.id));
  // "Popularne": najczęściej włączane przekłady (a na początku używania – kolejność z bazy)
  const popular = translations
    .filter((t) => !apoTrIds.includes(t.id))
    .map((t, i) => ({ t, n: usage[t.code] ?? 0, i }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, 3)
    .map((x) => x.t);
  async function reloadDicts() {
    const db = dbRef.current;
    if (!db) return;
    try {
      setDicts(await db.select<DictInfo[]>("SELECT code, name, lang, scope, license, restricted, note FROM dicts ORDER BY ord"));
    } catch { setDicts([]); }
  }
  // Dodanie słownika z pliku .scrdict (np. BDB w skrócie dla własnego użytku); potem otwiera się okno O programie,
  // żeby od razu uzupełnić licencję i autorów
  async function addDictFlow() {
    const db = dbRef.current;
    if (!db || dictBusy) return;
    const path = await pickDictPackage();
    if (!path) return;
    setDictBusy(true);
    setDictMsg("Dodaję słownik…");
    try {
      const r = await installDictPackage(db, path, () => {});
      await reloadDicts();
      setDictOn((cur) => {
        const nx = cur.includes(r.code) ? cur : [...cur, r.code];
        saveList(DICT_KEY, nx);
        return nx;
      });
      setDictMsg(`Dodano słownik „${r.name}” (${r.entries} haseł).`);
      setAboutDict(r.code);
      setAboutOpen(true);
    } catch (e) {
      setDictMsg("Nie udało się dodać słownika: " + String(e));
    } finally {
      setDictBusy(false);
    }
  }
  function toggleDict(code: string) {
    setDictOn((cur) => {
      const nx = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code];
      saveList(DICT_KEY, nx);
      return nx;
    });
  }
  function toggleComm(code: string) {
    setCommOn((cur) => {
      const nx = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code];
      saveList(COMM_KEY, nx);
      return nx;
    });
    setCommOpen(true);
  }
  function pickRibbonTab(t: "home" | "tr" | "apo" | "pkg" | "dict") {
    if (ribbonTab === t) setRibbonOpen((o) => !o);
    else { setRibbonTab(t); setRibbonOpen(true); }
  }
  const bibleCount = translations.filter((t) => active.includes(t.id) && !apoTrIds.includes(t.id)).length;
  const apoList = apoTrIds.map((id) => translations.find((t) => t.id === id)).filter((t): t is Translation => !!t);

  function enterApo(id: number, ch = 1, vs = 1) {
    if (apoId == null) prevPos.current = { bookId, chapter, verse };
    setApoId(id);
    const b = apoTrBooks[id]?.[0];
    if (b != null) setBookId(b);
    setChapter(ch);
    setVerse(vs);
  }
  function exitApo() {
    setApoId(null);
    const p = prevPos.current;
    if (p) {
      setBookId(p.bookId);
      setChapter(p.chapter);
      setVerse(p.verse);
    }
  }
  const searchTrObj = translations.find((t) => t.id === searchTr);
  const find = (trId: number, v: number, ch: number = chapter) =>
    rows.find((r) => r.translation_id === trId && r.chapter === ch && r.verse === v)?.text;

  // Hasło słownikowe dla słowa (lexVer wymusza odświeżenie po dociągnięciu danych)
  const lexOf = (tr: Translation, tok: Token): LexEntry | undefined => {
    void lexVer;
    for (const k of lexKeys(tr, tok)) {
      const e = lexCache.current[k];
      if (e) return e;
    }
    return undefined;
  };

  // Tekst wersetu: z klikalnymi słowami (hebrajski, grecki) albo zwykły
  function renderVerse(tr: Translation, v: number, ch: number = chapter) {
    const text = find(tr.id, v, ch);
    if (text === undefined) return null;
    const toks = tokMap.get(`${tr.id}:${ch}:${v}`);
    const dir = tr.lang === "he" ? "rtl" : "ltr";
    return (
      <span dir={dir} data-tr={tr.id} className={`txt txt-${tr.lang}`}>
        {toks && toks.length > 0 ? (
          <Tokens
            tr={tr}
            text={text}
            toks={toks}
            selId={sel ? tokId(sel.tok) : null}
            onHover={hoverToken}
            onLeave={() => setTip(null)}
            onPick={pickToken}
          />
        ) : (
          text
        )}
      </span>
    );
  }

  async function installPackageFlow() {
    const db = dbRef.current;
    if (!db || pkgBusy) return;
    try {
      const path = await pickPackage();
      if (!path) return;
      setPkgBusy(true);
      setPkgFrac(0.01);
      setPkgMsg("Wczytuję paczkę…");
      const res = await installPackage(db, path, (m, f) => { setPkgMsg(m); setPkgFrac(f); });
      await afterInstall(db, res);
    } catch (e) {
      setPkgMsg("Błąd instalacji: " + String(e));
    } finally {
      setPkgBusy(false);
      setPkgFrac(0);
    }
  }

  async function packageMade(res: Installed) {
    const db = dbRef.current;
    if (!db) return;
    await afterInstall(db, res);
  }

  // Po instalacji: odśwież listę i włącz przekład. Zastąpiony przekład ma nowy numer, więc wybory
  // użytkownika (zestaw przekładów, przekład wiodący, wyszukiwanie, otwarty apokryf) przechodzą na nowy.
  async function afterInstall(db: Database, res: Installed) {
    const old = res.replacedId;
    if (old != null && old !== res.id) {
      const swap = (x: number) => (x === old ? res.id : x);
      setActive((a) => a.map(swap));
      setPrimaryId((p) => (p === old ? res.id : p));
      setSearchTr((s) => (s === old ? res.id : s));
      setApoId((p) => (p === old ? res.id : p));
      setSel((s) => (s && s.tr.id === old ? null : s));
      setTip(null);
    }
    const { apoIds } = await loadCatalog(db);
    if (!apoIds.includes(res.id)) setActive((a) => (a.includes(res.id) ? a : [...a, res.id]));
    setPkgMsg(`Zainstalowano: ${res.name} (${res.verses} wersetów).`);
  }

  async function removePackageFlow(id: number) {
    const db = dbRef.current;
    if (!db) return;
    setDelId(null);
    try {
      if (apoId === id) exitApo();
      await removeTranslation(db, id);
      if (primaryId === id) setPrimaryId(null);
      setActive((a) => (a.filter((x) => x !== id).length ? a.filter((x) => x !== id) : a));
      const { tr } = await loadCatalog(db);
      setSearchTr((cur) => (cur === id ? tr[0]?.id ?? null : cur));
      setPkgMsg("Przekład został usunięty.");
    } catch (e) {
      setPkgMsg("Błąd usuwania: " + String(e));
    }
  }

  function bumpUsage(id: number) {
    const code = translations.find((t) => t.id === id)?.code;
    if (code) setUsage((u) => ({ ...u, [code]: (u[code] ?? 0) + 1 }));
  }

  function toggleTranslation(id: number) {
    if (apoId != null) exitApo();
    if (!active.includes(id)) bumpUsage(id);
    setActive((cur) =>
      cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : [...cur, id]
    );
  }

  // Przekłady pogrupowane według języka
  const langGroups = useMemo(() => {
    const m = new Map<string, Translation[]>();
    for (const t of translations.filter((x) => !apoTrIds.includes(x.id))) {
      const arr = m.get(t.lang);
      if (arr) arr.push(t);
      else m.set(t.lang, [t]);
    }
    const rank = (l: string) => (LANG_ORDER.includes(l) ? LANG_ORDER.indexOf(l) : 999);
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  }, [translations, apoTrIds]);

  // Zaznacz lub odznacz cały język (zawsze zostaje co najmniej jeden przekład)
  function toggleGroup(ids: number[]) {
    if (apoId != null) exitApo();
    setActive((cur) => {
      const allOn = ids.every((id) => cur.includes(id));
      if (allOn) {
        const next = cur.filter((id) => !ids.includes(id));
        return next.length > 0 ? next : cur;
      }
      return [...cur, ...ids.filter((id) => !cur.includes(id))];
    });
  }

  function selectBook(id: number) {
    setBookId(id);
    setChapter(1);
    setVerse(1);
  }

  async function prevChapter() {
    if (chapter > 1) {
      setChapter(chapter - 1);
      setVerse(1);
    } else if (dbRef.current) {
      // poprzednia księga z listy księg dostępnych w wybranym przekładzie
      const i = shownBooks.findIndex((b) => b.id === bookId);
      if (i > 0) {
        const pb = shownBooks[i - 1];
        const r = await dbRef.current.select<{ m: number }[]>(
          "SELECT MAX(chapter) AS m FROM verses WHERE book_id = $1",
          [pb.id]
        );
        setBookId(pb.id);
        setChapter(pb.id === psaId ? 150 : r[0]?.m ?? 1);
        setVerse(1);
      }
    }
  }

  function nextChapter() {
    if (chapter < chapterCount) {
      setChapter(chapter + 1);
      setVerse(1);
    } else {
      const i = shownBooks.findIndex((b) => b.id === bookId);
      if (i >= 0 && i < shownBooks.length - 1) selectBook(shownBooks[i + 1].id);
    }
  }

  const book = books.find((b) => b.id === bookId);
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  const verseNumbers = [...new Set(rows.map((r) => r.verse))].sort((a, b) => a - b);
  const primary = apoMode ? translations.find((t) => t.id === apoId) : translations.find((t) => t.id === primaryId) ?? activeTr[0];
  // W widoku wersetu i równoległym przekłady idą w kolejności ustawionej przez użytkownika;
  // przekład wiodący (pasek dolny) dotyczy widoku "Cały rozdział"
  const shownTr = activeTr;

  // Tekst ciągły: początek wyświetlania, przewijanie do wybranego miejsca i śledzenie rozdziału
  const continuous = mode === "continuous" && !apoMode;
  useEffect(() => {
    trackedCh.current = null;
    setContUpto(chapter + 2);
  }, [continuous, bookId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!continuous || trackedCh.current === chapter) return;
    if (chapter > contUpto) { setContUpto(chapter + 2); return; }
    const el = document.getElementById(verse > 1 ? `cv-${chapter}-${verse}` : `cc-${chapter}`) ?? document.getElementById(`cc-${chapter}`);
    el?.scrollIntoView({ block: "start" });
  }, [continuous, chapter, verse, rows, contUpto]);
  // Który rozdział jest u góry okna: ustawiamy go w polu wyboru
  useEffect(() => {
    const root = bodyRef.current;
    if (!continuous || !root) return;
    const seen = new Set<number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const ch = Number((e.target as HTMLElement).dataset.ch);
          if (e.isIntersecting) seen.add(ch); else seen.delete(ch);
        }
        if (seen.size === 0) return;
        const top = Math.min(...seen);
        if (top !== chapter) { trackedCh.current = top; setChapter(top); setVerse(1); }
      },
      { root, rootMargin: "0px 0px -65% 0px" }
    );
    root.querySelectorAll("[data-ch]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [continuous, rows, contUpto]); // eslint-disable-line react-hooks/exhaustive-deps
  // Dociąganie kolejnych rozdziałów przy przewijaniu w dół
  useEffect(() => {
    const root = bodyRef.current, el = sentinelRef.current;
    if (!continuous || !root || !el) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) setContUpto((u) => Math.min(u + 3, chapterCount)); },
      { root, rootMargin: "0px 0px 600px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [continuous, rows, contUpto, chapterCount]);
  const contRows = useMemo(() => {
    const m = new Map<number, Row[]>();
    if (!primary) return m;
    for (const r of rows) {
      if (r.translation_id !== primary.id) continue;
      const a = m.get(r.chapter);
      if (a) a.push(r); else m.set(r.chapter, [r]);
    }
    return m;
  }, [rows, primary?.id]); // eslint-disable-line react-hooks/exhaustive-deps


  // Dane do dymka i panelu analizy
  // Wyszukiwanie domyślnie dotyczy przekładu wybranego na dolnym pasku (można to zmienić listą w oknie wyszukiwania)
  useEffect(() => {
    if (primary) setSearchTr(primary.id);
  }, [primary?.id]);

  // Księgi dostępne w przekładzie wiodącym. Gdy ma tylko jedno dzieło (np. apokryf), nie pokazujemy wyboru księgi.
  const [primaryBooks, setPrimaryBooks] = useState<number[] | null>(null);
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db || !primary) return;
    let cancelled = false;
    db.select<{ book_id: number }[]>("SELECT DISTINCT book_id FROM verses WHERE translation_id = $1", [primary.id])
      .then((r) => {
        if (cancelled) return;
        const ids = r.map((x) => x.book_id);
        setPrimaryBooks(ids);
        if (ids.length > 0 && !ids.includes(bookId)) {
          setBookId(books.find((b) => ids.includes(b.id))?.id ?? ids[0]);
          setChapter(1);
          setVerse(1);
        }
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [ready, primary?.id]);
  const shownBooks = primaryBooks ? books.filter((b) => primaryBooks.includes(b.id) || b.id === bookId) : books;
  const singleWork = primaryBooks != null && primaryBooks.length === 1 && primaryBooks[0] === bookId;

  const tipInfo = tip ? describeMorph(tip.tr.lang, tip.tok.morph) : null;
  const selInfo = sel ? describeMorph(sel.tr.lang, sel.tok.morph) : null;
  const tipLex = tip ? lexOf(tip.tr, tip.tok) : undefined;
  const selLex = sel ? lexOf(sel.tr, sel.tok) : undefined;
  const selScript = sel ? (sel.tr.lang === "he" ? "H" : "G") : "G";
  // Forma podstawowa: grecki z SBLGNT, hebrajski ze słownika
  const lemmaOf = (tr: Translation, tok: Token, lex?: LexEntry) =>
    tr.lang === "grc" ? tok.lemma : lex?.lemma ?? null;
  const showComm = commOpen && commOn.length > 0 && commSets.length > 0 && !apoMode;
  const commAuthors = [...new Set(comments.map((c) => c.author))];
  const commShown = commAuthor && commAuthors.includes(commAuthor) ? comments.filter((c) => c.author === commAuthor) : comments;
  const selBook = sel ? books.find((b) => b.id === sel.bookId) : undefined;
  const tipLeft = tip ? Math.min(Math.max(tip.x, 150), window.innerWidth - 150) : 0;

  // Błąd przy starcie (np. brak miejsca na dysku przy kopiowaniu bazy): wyraźny komunikat zamiast pustego okna
  if (mig && !ready) {
    return (
      <div className="fatal">
        <h2>Aktualizacja bazy danych</h2>
        <p>{mig.msg}</p>
        <progress value={mig.frac} max={1} style={{ width: "100%" }} />
        {mig.info && <p className="muted small">{mig.info}</p>}
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div className="fatal">
        <h2>Nie można uruchomić programu</h2>
        <p>{error}</p>
        <p className="muted small">Po usunięciu przyczyny uruchom Scriptorium ponownie.</p>
      </div>
    );
  }

  return (
    <div className="app" style={appStyle}>
      {!psaNoteOff && bookId === psaId && apoId == null && gIds.some((id) => active.includes(id) || id === primaryId) && (
        <div className="psanote">
          Psalmy: numeracja według tekstu hebrajskiego (jak w BT). Przekłady oparte na Septuagincie i Wulgacie
          ({translations.filter((t) => gIds.includes(t.id) && (active.includes(t.id) || t.id === primaryId)).map((t) => t.code).join(", ")})
          są przeliczone automatycznie, np. LXX Ps 22 = Ps 23.
          <button
            className="psaclose"
            title="Zamknij i nie pokazuj więcej"
            aria-label="Zamknij"
            onClick={() => { setPsaNoteOff(true); try { localStorage.setItem("biblia.psanote", "off"); } catch { /* ignoruj */ } }}
          >×</button>
        </div>
      )}
      {migError && (
        <div className="migbanner">
          {migError} <button className="linkbtn" onClick={() => setMigError(null)}>Zamknij</button>
        </div>
      )}

      <div className="ribbon">
        <div className="ribbon-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={ribbonTab === "home" && ribbonOpen}
            className={`tab ${ribbonTab === "home" && ribbonOpen ? "on" : ""}`}
            onClick={() => pickRibbonTab("home")}
          >
            <Ico n="home" /> Narzędzia główne
          </button>
          <button
            role="tab"
            aria-selected={ribbonTab === "tr" && ribbonOpen}
            className={`tab ${ribbonTab === "tr" && ribbonOpen ? "on" : ""}`}
            onClick={() => pickRibbonTab("tr")}
            title={bibleActive.map((t) => t.name).join("\n")}
          >
            <Ico n="book" /> Przekłady ({bibleCount})
          </button>
          {apoList.length > 0 && (
            <button
              role="tab"
              aria-selected={ribbonTab === "apo" && ribbonOpen}
              className={`tab ${(ribbonTab === "apo" && ribbonOpen) || apoMode ? "on" : ""}`}
              onClick={() => pickRibbonTab("apo")}
            >
              <Ico n="scroll" /> Apokryfy
            </button>
          )}
          <button
            role="tab"
            aria-selected={ribbonTab === "pkg" && ribbonOpen}
            className={`tab ${ribbonTab === "pkg" && ribbonOpen ? "on" : ""}`}
            onClick={() => pickRibbonTab("pkg")}
          >
            <Ico n="package" /> Paczki
          </button>
          <button
            role="tab"
            aria-selected={ribbonTab === "dict" && ribbonOpen}
            className={`tab ${ribbonTab === "dict" && ribbonOpen ? "on" : ""}`}
            onClick={() => pickRibbonTab("dict")}
          >
            <Ico n="dict" /> Słowniki i komentarze
          </button>
          <button className="tab" onClick={() => setSettingsOpen(true)}><Ico n="gear" /> Ustawienia</button>
          <button className="tab" onClick={() => { setAboutDict(null); setAboutOpen(true); }}>O programie</button>
          <span className="tabspacer" />
          <button
            className="themebtn"
            onClick={() => setSettings((st) => ({ ...st, theme: dark ? "light" : "dark" }))}
            title={dark ? "Przełącz na jasny motyw" : "Przełącz na ciemny motyw"}
            aria-label={dark ? "Przełącz na jasny motyw" : "Przełącz na ciemny motyw"}
          >
            {dark ? "☀" : "☾"}
          </button>
        </div>

        {ribbonOpen && ribbonTab === "home" && (
          <div className="belt belt-home">
            <div className="bgroup">
              <div className="bbody">
                <button
                  className={`bigbtn ${searchOpen ? "on" : ""}`}
                  onClick={() => { togglePanel(searchRef); }}
                  aria-pressed={searchOpen}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6" /><path d="M16 16l4 4" /></svg>
                  <span className="biglabel">Wyszukiwanie</span>
                </button>
                <button
                  className={`bigbtn ${analysisOpen ? "on" : ""}`}
                  onClick={() => { togglePanel(analysisRef); }}
                  aria-pressed={analysisOpen}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 19V9M12 19V5M19 19v-7" /></svg>
                  <span className="biglabel">Analiza</span>
                </button>
                <button
                  className={`bigbtn ${showComm ? "on" : ""}`}
                  onClick={() => setCommOpen((o) => !o)}
                  aria-pressed={showComm}
                  title={commOn.length === 0 ? "Najpierw włącz zestaw komentarzy w zakładce Słowniki i komentarze" : ""}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" /></svg>
                  <span className="biglabel">Komentarze</span>
                </button>
              </div>
              <div className="bcaption">Panele</div>
            </div>
          </div>
        )}

        {ribbonOpen && ribbonTab === "tr" && (
          <>
            <div className="belt belt-tr">
              <div className="bgroup">
                <div className="bgtitle"><Ico n="star" size={14} /> Popularne</div>
                <div className="poplist">
                  {popular.map((t) => {
                    const on = active.includes(t.id) && !apoMode;
                    return (
                      <button
                        key={t.id}
                        className={`popitem ${on ? "on" : ""}`}
                        onClick={() => toggleTranslation(t.id)}
                        aria-pressed={on}
                        title={t.name}
                      >
                        <span className="popcheck">{on ? <Ico n="check" size={13} /> : null}</span>
                        <span className="chipcode">{t.code}</span>
                        <span className="popname">{t.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="bgroup">
                <div className="bgtitle"><Ico n="globe" size={14} /> Języki</div>
                <div className="bbody langrow">
                  {langGroups.map(([lang, list]) => {
                    const on = list.filter((t) => active.includes(t.id)).length;
                    return (
                      <button
                        key={lang}
                        className={`bigbtn langbtn ${trLang === lang ? "on" : ""}`}
                        onClick={() => setTrLang((l) => (l === lang ? null : lang))}
                        aria-expanded={trLang === lang}
                        title={`Przekłady: ${LANG_NAMES[lang] ?? lang}`}
                      >
                        <span className="langico">{LANG_GLYPH[lang] ?? lang.slice(0, 1).toUpperCase()}</span>
                        <span className="biglabel">{LANG_NAMES[lang] ?? lang}</span>
                        <span className="langcount">{on > 0 ? `${on}/${list.length}` : list.length}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            {trLang && (() => {
              const entry = langGroups.find(([l]) => l === trLang);
              if (!entry) return null;
              const [lang, list] = entry;
              const ids = list.map((t) => t.id);
              const on = ids.filter((id) => active.includes(id)).length;
              return (
                <div className="belt subbelt">
                  <div className="rgroup">
                    <div className="rgtitle">
                      <strong>{LANG_NAMES[lang] ?? lang}</strong>
                      <span className="muted small">{on}/{ids.length}</span>
                      <button className="rgall" onClick={() => toggleGroup(ids)}>{on === ids.length ? "odznacz wszystkie" : "zaznacz wszystkie"}</button>
                      <button className="rgall" onClick={() => setTrLang(null)}>zamknij</button>
                    </div>
                    <div className="chips">
                      {list.map((t) => (
                        <button
                          key={t.id}
                          className={`chip ${active.includes(t.id) && !apoMode ? "on" : ""}`}
                          onClick={() => toggleTranslation(t.id)}
                          aria-pressed={active.includes(t.id)}
                          title={t.name}
                        >
                          <span className="chipcode">{t.code}</span>
                          <span className="chipname">{t.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()}
          </>
        )}

        {ribbonOpen && ribbonTab === "pkg" && (
          <div className="belt belt-pkg">
            <div className="bgroup">
              <div className="bbody">
                <button className="bigbtn" onClick={installPackageFlow} disabled={pkgBusy}>
                  <Ico n="package" size={22} />
                  <span className="biglabel">Zainstaluj paczkę…</span>
                </button>
              </div>
              <div className="bcaption">plik .scrmod</div>
              {(pkgBusy || pkgMsg) && (
                <div className="pkgstatus">
                  {pkgBusy && <div className="pkgbar"><span style={{ width: `${Math.round(pkgFrac * 100)}%` }} /></div>}
                  <div className="small muted">{pkgMsg}</div>
                </div>
              )}
            </div>
            <div className="rgroup">
              <div className="rgtitle"><strong>Zainstalowane przekłady</strong><span className="muted small">{translations.length}</span></div>
              <div className="chips">
                {translations.map((t) => (
                  <span key={t.id} className="chip pkgchip" title={t.name}>
                    <span className="chipcode">{t.code}</span>
                    {delId === t.id ? (
                      <span className="pkgconfirm">
                        usunąć?{" "}
                        <button className="rgall" onClick={() => removePackageFlow(t.id)}>tak</button>{" "}
                        <button className="rgall" onClick={() => setDelId(null)}>nie</button>
                      </span>
                    ) : (
                      <>
                        <span className="chipname">{t.name}</span>
                        <button className="pkgdel" onClick={() => setDelId(t.id)} aria-label={`Usuń ${t.code}`} title="Usuń przekład z programu">
                          <Ico n="trash" size={13} />
                        </button>
                      </>
                    )}
                  </span>
                ))}
              </div>
            </div>
            <div className="bgroup bgroup-right">
              <div className="bbody">
                <button className="bigbtn" onClick={() => setMakerOpen(true)} disabled={pkgBusy}>
                  <Ico n="package" size={22} />
                  <span className="biglabel">Stwórz paczkę…</span>
                </button>
              </div>
              <div className="bcaption">z pliku RTF</div>
            </div>
          </div>
        )}

        {ribbonOpen && ribbonTab === "dict" && (
          <div className="belt belt-dict">
            <div className="rgroup">
              <div className="rgtitle"><strong>Słowniki w analizie morfologicznej</strong></div>
              {dicts.length === 0 && (
                <p className="muted small">Brak słowników w bazie. Uruchom tools\build_dicts.py (instrukcja w opisie wersji).</p>
              )}
              <div className="dictlist">
                {dicts.map((d) => (
                  <label key={d.code} className="dictopt" title={`${d.license}${d.note ? "\n" + d.note : ""}`}>
                    <input type="checkbox" checked={dictOn.includes(d.code)} onChange={() => toggleDict(d.code)} />
                    <span>{d.name}</span>
                    <span className="dscope">{d.scope === "G" ? "grecki" : d.scope === "H" ? "hebrajski" : "grecki + hebrajski"}</span>
                    {d.restricted ? <span className="dwarn" title={d.note ?? ""}>⚠ użytek prywatny</span> : null}
                  </label>
                ))}
              </div>
            </div>
            <div className="rgroup">
              <div className="rgtitle"><strong>Dodaj własny słownik</strong></div>
              <div className="dictadd">
                <button className="btn" onClick={addDictFlow} disabled={dictBusy}>Dodaj słownik z pliku…</button>
                <span className="muted small">plik .scrdict (np. słownik o ograniczonej licencji, tylko dla siebie)</span>
              </div>
              {dictMsg && <p className="small">{dictMsg}</p>}
            </div>
            <div className="rgroup">
              <div className="rgtitle"><strong>Komentarze biblijne</strong></div>
              {commSets.length === 0 && (
                <p className="muted small">Brak komentarzy w bazie. Uruchom tools\build_comments.py.</p>
              )}
              <div className="dictlist">
                {commSets.map((c) => (
                  <label key={c.code} className="dictopt" title={c.descr ?? ""}>
                    <input type="checkbox" checked={commOn.includes(c.code)} onChange={() => toggleComm(c.code)} />
                    <span>{c.name}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {ribbonOpen && ribbonTab === "apo" && apoList.length > 0 && (
          <div className="belt belt-tr">
            <div className="rgroup">
              <div className="rgtitle"><strong>Apokryfy i pisma pozabiblijne</strong></div>
              <div className="chips">
                {apoList.map((t) => (
                  <button
                    key={t.id}
                    className={`chip ${apoId === t.id ? "on" : ""}`}
                    onClick={() => enterApo(t.id)}
                    aria-pressed={apoId === t.id}
                    title={t.name}
                  >
                    <span className="chipfull"><Ico n="scroll" size={14} /> {t.name}</span>
                  </button>
                ))}
                {apoMode && (
                  <button className="chip chipexit" onClick={exitApo}><Ico n="back" size={14} /> Wróć do tekstu biblijnego</button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <PanelGroup direction="vertical" autoSaveId="layout-vert" className="workspace-v">
      <Panel id="top" order={1} minSize={25}>
      <PanelGroup direction="horizontal" autoSaveId="layout-main" className="workspace">
        <Panel
          ref={searchRef}
          defaultSize={24}
          minSize={15}
          collapsible
          collapsedSize={0}
          onCollapse={() => setSearchOpen(false)}
          onExpand={() => setSearchOpen(true)}
        >
          <section className="panel p-search">
            <h2>Wyszukiwanie</h2>
            <div className="search-box">
              <div className="search-row">
                <select
                  className="btn grow"
                  value={searchTr ?? ""}
                  onChange={(e) => setSearchTr(Number(e.target.value))}
                  aria-label="Przekład do przeszukania"
                >
                  {translations.map((t) => (
                    <option key={t.id} value={t.id}>{t.code} – {t.name}</option>
                  ))}
                </select>
              </div>
              <div className="search-row suggwrap">
                <input
                  className={`txt-${searchTrObj?.lang ?? ""}`}
                  value={query}
                  onChange={(e) => { setQuery(toScript(searchTrObj?.lang, e.target.value)); setSuggOpen(true); }}
                  onKeyDown={onSearchKey}
                  onFocus={() => setSuggOpen(true)}
                  onBlur={() => setTimeout(() => setSuggOpen(false), 150)}
                  placeholder="Wpisz słowo i naciśnij Enter"
                  aria-label="Szukane słowo"
                  autoComplete="off"
                  dir={searchTrObj?.lang === "he" ? "rtl" : "ltr"}
                />
                <button className="btn on" onClick={() => runSearch()} disabled={busy}>
                  {busy ? "…" : "Szukaj"}
                </button>
                {suggOpen && sugg.length > 0 && (
                  <div className="sugglist" role="listbox" dir={searchTrObj?.lang === "he" ? "rtl" : "ltr"}>
                    {sugg.map((w, i) => (
                      <button
                        key={w.word}
                        role="option"
                        aria-selected={i === suggIdx}
                        className={`suggitem txt-${searchTrObj?.lang ?? ""} ${i === suggIdx ? "on" : ""}`}
                        onMouseDown={(e) => { e.preventDefault(); pickSuggestion(w.shown); }}
                      >
                        <span>{w.shown}</span>
                        <span className="suggn">{w.n}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {(searchTrObj?.lang === "grc" || searchTrObj?.lang === "he") && (
                <details className="kbdhelp">
                  <summary>
                    Wpisuj literami łacińskimi – zamienią się na {searchTrObj.lang === "grc" ? "grecki" : "hebrajski"}
                  </summary>
                  <div className="kbdmap" dir="ltr">
                    {Object.entries(searchTrObj.lang === "grc" ? GREEK_MAP : HEBREW_MAP).map(([k, v]) => (
                      <span key={k}><b>{k}</b> → <span className={`txt-${searchTrObj.lang}`}>{v}</span></span>
                    ))}
                  </div>
                  <p className="muted small">Możesz też przełączyć klawiaturę Windows (Win + Spacja) na grecką lub hebrajską.
                    Akcenty i samogłoski nie są potrzebne. Hebrajskie litery końcowe (ך ם ן ף ץ) ustawiają się same.</p>
                </details>
              )}
              <label className="check">
                <input type="checkbox" checked={prefix} onChange={(e) => setPrefix(e.target.checked)} />
                Początek słowa (np. „Bo” znajdzie Bóg, Boga, Bogiem)
              </label>
              {hitTotal !== null && (
                <p className="muted small">
                  Trafienia: {hitTotal}
                  {hitTotal > MAX_HITS ? ` (pokazano pierwsze ${MAX_HITS})` : ""}
                </p>
              )}
            </div>
            <div className="hits">
              {hits.map((h) => {
                const b = books.find((x) => x.id === h.book_id);
                const isSel = h.book_id === bookId && h.chapter === chapter && h.verse === verse;
                return (
                  <button
                    key={`${h.book_id}-${h.chapter}-${h.verse}`}
                    className={`hit ${isSel ? "on" : ""}`}
                    onClick={() => openHit(h)}
                  >
                    <strong>{b?.short_pl} {h.chapter}:{h.verse}</strong>
                    <div dir={searchTrObj?.lang === "he" ? "rtl" : "ltr"} className={`hit-text txt-${searchTrObj?.lang}`}>
                      {highlight(h.text, terms, hitPrefix)}
                    </div>
                  </button>
                );
              })}
              {hitTotal === 0 && <p className="muted pad">Brak wyników.</p>}
            </div>
          </section>
        </Panel>

        <PanelResizeHandle className="handle" />

        <Panel defaultSize={50} minSize={30}>
          <section className="panel" style={{ "--zoom": settings.zoom } as React.CSSProperties}>
            <h2 className="phead">
              {!apoMode && (
                <div className="pickwrap" ref={pickRef}>
                  <button
                    className={`iconbtn ${pickMenu ? "on" : ""}`}
                    onClick={() => setPickMenu((v) => !v)}
                    aria-expanded={pickMenu}
                    aria-haspopup="true"
                    aria-label="Wybierz przekład wiodący"
                    title={`Przekład wiodący: ${primary?.code ?? ""} (wyszukiwanie i widok całego rozdziału)`}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2z" />
                      <path d="M4 20a2 2 0 0 0 2 2h13v-4" />
                    </svg>
                    <span className="pickcode">{primary?.code}</span>
                    <span className="caret">▾</span>
                  </button>
                  {pickMenu && (
                    <div className="pickmenu" role="radiogroup" aria-label="Przekład w widoku rozdziału">
                      <div className="pickhead">Przekład wiodący</div>
                      {bibleActive.map((t) => (
                        <label className="pickitem" key={t.id} title={t.name}>
                          <input
                            type="radio"
                            name="chapter-translation"
                            checked={primary?.id === t.id}
                            onChange={() => {
                              setPrimaryId(t.id);
                              setPickMenu(false);
                            }}
                          />
                          <span className="trcode">{t.code}</span>
                          <span className="trname">{t.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <span className="navbox" role="group" aria-label="Nawigacja po tekście">
                <button className="iconbtn" onClick={prevChapter} aria-label="Poprzedni rozdział" title="Poprzedni rozdział">‹</button>
                {singleWork ? (
                  <span className="navname" title="Przekład zawiera jedno dzieło">{book?.name_pl}</span>
                ) : (
                  <select className="navsel navbook" value={bookId} onChange={(e) => selectBook(Number(e.target.value))} aria-label="Księga">
                    {shownBooks.map((b) => (
                      <option key={b.id} value={b.id}>{b.name_pl}</option>
                    ))}
                  </select>
                )}
                <select
                  className="navsel"
                  value={chapter}
                  onChange={(e) => { setChapter(Number(e.target.value)); setVerse(1); }}
                  aria-label="Rozdział"
                  title="Rozdział"
                >
                  {range(chapterCount).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <span className="navcolon">:</span>
                <select
                  className="navsel"
                  value={verse}
                  onChange={(e) => setVerse(Number(e.target.value))}
                  aria-label="Werset"
                  title="Werset"
                  disabled={(mode === "chapter" || mode === "continuous") && !apoMode}
                >
                  {range(verseCount).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <button className="iconbtn" onClick={nextChapter} aria-label="Następny rozdział" title="Następny rozdział">›</button>
              </span>
              {!apoMode && (
                <span className="modebox" role="group" aria-label="Układ tekstu">
                  {([
                    ["chapter", "Cały rozdział", "#2f6fcb",
                      <svg key="c" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5h14M5 9h14M5 13h14M5 17h9" /></svg>],
                    ["verse", "Werset", "#d9822b",
                      <svg key="v" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 12h14" /><path d="M5 6h4M5 18h4" opacity=".35" /></svg>],
                    ["parallel", "Równolegle", "#2e9e6b",
                      <svg key="p" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="4" y="4" width="16" height="7" rx="1.5" /><rect x="4" y="13" width="16" height="7" rx="1.5" /></svg>],
                    ["continuous", "Tekst ciągły (przewijanie przez kolejne rozdziały)", "#8a5cc7",
                      <svg key="t" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 4h14M5 8h14M5 12h14M5 16h14M5 20h9" /><path d="M20 15v6m0 0l-2-2m2 2l2-2" /></svg>],
                  ] as [Mode, string, string, ReactElement][]).map(([m, label, color, icon]) => (
                    <button
                      key={m}
                      className={`iconbtn modebtn ${mode === m ? "on" : ""}`}
                      style={{ color }}
                      onClick={() => setMode(m)}
                      title={label}
                      aria-label={label}
                      aria-pressed={mode === m}
                    >
                      {icon}
                    </button>
                  ))}
                </span>
              )}
              {apoMode && (
                <button
                  className={`iconbtn notesbtn ${showNotes ? "on" : ""}`}
                  onClick={() => setShowNotes((v) => !v)}
                  aria-pressed={showNotes}
                  title="Pokaż lub ukryj przypisy"
                >
                  Przypisy
                </button>
              )}
              <span className="zoombox" role="group" aria-label="Rozmiar czcionki tekstu">
                <button className="iconbtn" onClick={() => changeZoom(-0.1)} disabled={settings.zoom <= ZOOM_MIN}
                  title="Zmniejsz czcionkę" aria-label="Zmniejsz czcionkę">−</button>
                <span className="zoomval" title="Kliknij, aby przywrócić 100%" onClick={() => setSettings((st) => ({ ...st, zoom: 1 }))}>
                  {Math.round(settings.zoom * 100)}%
                </span>
                <button className="iconbtn" onClick={() => changeZoom(0.1)} disabled={settings.zoom >= ZOOM_MAX}
                  title="Zwiększ czcionkę" aria-label="Zwiększ czcionkę">+</button>
              </span>
            </h2>
            <div className="panel-body" ref={bodyRef} onDoubleClick={onTextDblClick}>
              {error && <p className="error">{error}</p>}

              {apoMode && primary && (
                <div className="apowork">
                  {[...new Set(rows.map((r) => r.chapter))].map((ch) => {
                    const chRows = rows.filter((r) => r.chapter === ch && r.translation_id === primary.id);
                    const heads = apoNotes.filter((n) => n.kind === "heading" && n.chapter === ch);
                    const fns = apoNotes.filter((n) => n.kind === "fn" && n.chapter === ch);
                    return (
                      <section key={ch} id={`ch-${ch}`} className="aposec">
                        <h3 className="apoch">Rozdział {ch}</h3>
                        <p data-tr={primary.id} className={`chapter txt-${primary.lang}`}>
                          {chRows.map((r) => (
                            <span key={r.verse} id={`av-${ch}-${r.verse}`}>
                              {heads
                                .filter((h) => h.verse === r.verse)
                                .map((h, i) => (
                                  <span key={i} className="apohead">{h.text}</span>
                                ))}
                              <sup className="vnum">{r.verse}</sup>
                              {r.text}{" "}
                            </span>
                          ))}
                        </p>
                        {showNotes && fns.length > 0 && (
                          <ol className="apofn">
                            {fns.map((f) => (
                              <li key={f.n} value={f.n}>
                                <span className="fnv">{ch},{f.verse}</span> {f.text}
                              </li>
                            ))}
                          </ol>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}

              {!apoMode && mode === "verse" &&
                shownTr.map((t) => (
                  <div className="line" key={t.id}>
                    <span className="tag">{t.code}</span>
                    {renderVerse(t, verse) ?? <span className="muted">— brak wersetu w tym przekładzie</span>}
                  </div>
                ))}

              {!apoMode && mode === "chapter" && primary && (
                <>
                  <p className="muted small">Przekład: {primary.name}</p>
                  <p dir={primary.lang === "he" ? "rtl" : "ltr"} data-tr={primary.id} className={`chapter txt-${primary.lang}`}>
                    {rows
                      .filter((r) => r.translation_id === primary.id)
                      .map((r) => (
                        <span key={r.verse}>
                          <sup className="vnum">{r.verse}</sup>
                          {renderVerse(primary, r.verse)}{" "}
                        </span>
                      ))}
                  </p>
                </>
              )}

              {continuous && primary && (
                <div className="contwork">
                  <p className="muted small">Przekład: {primary.name}</p>
                  {range(Math.min(contUpto, chapterCount)).map((ch) => {
                    const chRows = contRows.get(ch);
                    if (!chRows) return null;
                    return (
                      <section key={ch} id={`cc-${ch}`} data-ch={ch} className="aposec contsec">
                        <h3 className="apoch">{book?.name_pl} {ch}</h3>
                        <p dir={primary.lang === "he" ? "rtl" : "ltr"} data-tr={primary.id} className={`chapter txt-${primary.lang}`}>
                          {chRows.map((r) => (
                            <span key={r.verse} id={`cv-${ch}-${r.verse}`}>
                              <sup className="vnum">{r.verse}</sup>
                              {renderVerse(primary, r.verse, ch)}{" "}
                            </span>
                          ))}
                        </p>
                      </section>
                    );
                  })}
                  <div ref={sentinelRef} className="contend">
                    {contUpto >= chapterCount && shownBooks.findIndex((b) => b.id === bookId) < shownBooks.length - 1 && (
                      <button className="btn" onClick={nextChapter}>Następna księga →</button>
                    )}
                  </div>
                </div>
              )}

              {!apoMode && mode === "parallel" &&
                verseNumbers.map((n) => (
                  <div className={`vblock ${n === verse ? "sel" : ""}`} id={`v-${n}`} key={n}>
                    <div className="vhead">{book?.short_pl} {chapter}:{n}</div>
                    {shownTr.map((t) => (
                      <div className="line" key={t.id}>
                        <span className="tag">{t.code}</span>
                        {renderVerse(t, n) ?? <span className="muted">—</span>}
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          </section>
        </Panel>

        <PanelResizeHandle className="handle" />

        <Panel
          ref={analysisRef}
          defaultSize={26}
          minSize={15}
          collapsible
          collapsedSize={0}
          onCollapse={() => setAnalysisOpen(false)}
          onExpand={() => setAnalysisOpen(true)}
        >
          <section className="panel p-an">
            <h2>Analiza morfologiczna</h2>
            <div className="panel-body">
              {!sel && (
                <p className="muted">
                  Kliknij słowo hebrajskie lub greckie (przekłady OSHB i SBLGNT), a pojawi się tu jego analiza.
                </p>
              )}
              {sel && (
                <>
                  <div
                    dir={sel.tr.lang === "he" ? "rtl" : "ltr"}
                    className={`big-word txt-${sel.tr.lang}`}
                  >
                    {lemmaOf(sel.tr, sel.tok, selLex) ?? sel.tok.text}
                  </div>
                  {selLex?.translit && <div className="translit">{selLex.translit}</div>}
                  <p className="muted small">
                    {sel.tr.code} · {selBook?.short_pl} {sel.tok.chapter}:{sel.tok.verse} · słowo {sel.tok.pos}
                  </p>
                  <table className="an">
                    <tbody>
                      <tr>
                        <th>Forma w tekście</th>
                        <td dir={sel.tr.lang === "he" ? "rtl" : "ltr"} className={`txt-${sel.tr.lang}`}>
                          {sel.tok.text}
                        </td>
                      </tr>
                      {sel.tok.strong && (
                        <tr><th>Strong</th><td>{sel.tok.strong}</td></tr>
                      )}
                      {selLex?.gloss_en && (
                        <tr><th>Znaczenie (ang.)</th><td>{selLex.gloss_en}</td></tr>
                      )}
                      {selInfo?.rows.map(([k, v], i) => (
                        <tr key={i}><th>{k}</th><td>{v}</td></tr>
                      ))}
                      <tr><th>Kod</th><td className="code">{sel.tok.morph}</td></tr>
                    </tbody>
                  </table>
                  {dicts
                    .filter((d) => dictOn.includes(d.code) && (d.scope ?? "").includes(selScript))
                    .map((d) => (
                      <section key={d.code} className="lexfull dictsec">
                        <h3>{d.name}{d.restricted ? <span className="dwarn"> ⚠</span> : null}</h3>
                        {dictEntries[d.code] ? (
                          <div className="lexbody" onClick={onLexClick} dangerouslySetInnerHTML={{ __html: sanitizeHtml(dictEntries[d.code]) }} />
                        ) : (
                          <p className="muted small">brak hasła</p>
                        )}
                      </section>
                    ))}
                  {dicts.length === 0 && selLex?.definition && (
                    <details className="def">
                      <summary>Hasło Stronga (ang.)</summary>
                      <p>{selLex.definition}</p>
                    </details>
                  )}
                  {dicts.length > 0 && !dicts.some((d) => dictOn.includes(d.code) && (d.scope ?? "").includes(selScript)) && (
                    <p className="muted small">Włącz słowniki w zakładce „Słowniki i komentarze”.</p>
                  )}
                </>
              )}
            </div>
          </section>
        </Panel>
      </PanelGroup>
      </Panel>
      {showComm && (
        <>
          <PanelResizeHandle className="handle-h" />
          <Panel id="comm" order={2} defaultSize={30} minSize={10}>
            <section className="panel p-comm">
              <h2>
                Komentarze – {books.find((b) => b.id === bookId)?.short_pl} {chapter}:{verse}
                <span className="commtools">
                  {commAuthors.length > 1 && (
                    <select value={commAuthor} onChange={(e) => setCommAuthor(e.target.value)} aria-label="Autor komentarza">
                      <option value="">wszyscy autorzy ({comments.length})</option>
                      {commAuthors.map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                  )}
                  <button className="mini" onClick={() => setCommOpen(false)} title="Ukryj panel komentarzy">✕</button>
                </span>
              </h2>
              <div className="panel-body commbody">
                {comments.length === 0 && (
                  <p className="muted">Brak komentarzy do tego wersetu w wybranych zestawach.</p>
                )}
                {commShown.map((c) => (
                  <article key={c.id} className="comm">
                    <header>
                      <strong>{c.author}</strong>
                      {c.work ? <span className="commwork"> – {c.work}</span> : null}
                      {c.k1 !== c.k2 ? (
                        <span className="commrange"> ({Math.floor(c.k1 / 1000)}:{c.k1 % 1000}–{Math.floor(c.k2 / 1000) === Math.floor(c.k1 / 1000) ? "" : Math.floor(c.k2 / 1000) + ":"}{c.k2 % 1000})</span>
                      ) : null}
                    </header>
                    {c.text.split(/\n\s*\n/).map((para, i) => <p key={i}>{para.replace(/\s*\n\s*/g, " ")}</p>)}
                  </article>
                ))}
              </div>
            </section>
          </Panel>
        </>
      )}
      </PanelGroup>

      <div className="statusbar" role="toolbar" aria-label="Uruchomione przekłady">
        {activeTr.map((t) => (
          <button
            key={t.id}
            className={`sbtn ${primary?.id === t.id ? "on" : ""}`}
            onClick={() => setPrimaryId(t.id)}
            title={`${t.name} – pokaż ten przekład`}
            aria-pressed={primary?.id === t.id}
          >
            {t.code}
          </button>
        ))}
      </div>

      {tip && (
        <div className="tip" style={{ left: tipLeft, top: tip.y }}>
          <div className={`tip-head tip-${tip.tr.lang}`}>
            {lemmaOf(tip.tr, tip.tok, tipLex) ?? tip.tok.text}
            {tipLex?.translit ? <span className="tip-tr"> · {tipLex.translit}</span> : null}
          </div>
          {tipLex?.gloss_en && <div className="tip-gloss">{tipLex.gloss_en}</div>}
          {tipInfo && <div className="tip-morph">{tipInfo.short}</div>}
        </div>
      )}
      {!splashDone && (
        <Splash fading={splashFade} onSkip={() => (ready || error) && setSplashFade(true)} />
      )}
      {makerOpen && dbRef.current && (
        <PackageMaker db={dbRef.current} onClose={() => setMakerOpen(false)} onInstalled={packageMade} />
      )}
      {aboutOpen && dbRef.current && (
        <AboutDialog
          db={dbRef.current}
          focusDict={aboutDict}
          onClose={() => { setAboutOpen(false); setAboutDict(null); }}
          onDictsChanged={reloadDicts}
        />
      )}
      {settingsOpen && (
        <SettingsDialog settings={settings} onChange={setSettings} onClose={() => setSettingsOpen(false)} cssFont={cssFont} />
      )}
    </div>
  );
}
