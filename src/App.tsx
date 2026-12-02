import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import Database from "@tauri-apps/plugin-sql";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import type { ImperativePanelHandle } from "react-resizable-panels";
import { describeMorph } from "./morph";
import "./App.css";

// Tymczasowo na stałe; później przeniesiemy do ustawień programu
const DB_PATH = "sqlite:D:/projekty/Biblia_data/biblia.db";
const MAX_HITS = 500;

type Book = { id: number; bw: string; short_pl: string; name_pl: string };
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
type FullEntry = { source: string; html: string };
type Hit = { book_id: number; chapter: number; verse: number; text: string };
type Mode = "verse" | "chapter" | "parallel";
type Selected = { tr: Translation; tok: Token; bookId: number };
type Tip = { x: number; y: number; tr: Translation; tok: Token };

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
  const [books, setBooks] = useState<Book[]>([]);
  const [translations, setTranslations] = useState<Translation[]>([]);
  const [active, setActive] = useState<number[]>([]);
  const [bookId, setBookId] = useState(1);
  const [chapter, setChapter] = useState(1);
  const [verse, setVerse] = useState(1);
  const [chapterCount, setChapterCount] = useState(1);
  const [verseCount, setVerseCount] = useState(1);
  const [mode, setMode] = useState<Mode>("verse");
  const [rows, setRows] = useState<Row[]>([]);
  const [tokens, setTokens] = useState<Token[]>([]);
  const lexCache = useRef<Record<string, LexEntry | null>>({});
  const [lexVer, setLexVer] = useState(0);
  const [full, setFull] = useState<FullEntry | null>(null);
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

  // 1. Po otwarciu okna: połącz z bazą i wczytaj księgi oraz przekłady
  useEffect(() => {
    async function init() {
      try {
        const db = await Database.load(DB_PATH);
        dbRef.current = db;
        setBooks(await db.select<Book[]>("SELECT id, bw, short_pl, name_pl FROM books ORDER BY ord"));
        const tr = await db.select<Translation[]>(
          "SELECT id, code, name, lang, has_tokens FROM translations ORDER BY id"
        );
        setTranslations(tr);
        const defaults = tr.filter((t) => ["BT", "BG", "OSHB"].includes(t.code)).map((t) => t.id);
        setActive(defaults.length ? defaults : tr.map((t) => t.id));
        setSearchTr(tr.find((t) => t.code === "BT")?.id ?? tr[0]?.id ?? null);
        setReady(true);
      } catch (e) {
        setError(String(e));
      }
    }
    init();
  }, []);

  // 2. Zmiana księgi: ile ma rozdziałów
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db) return;
    db.select<{ m: number }[]>("SELECT MAX(chapter) AS m FROM verses WHERE book_id = $1", [bookId])
      .then((r) => setChapterCount(r[0]?.m ?? 1))
      .catch((e) => setError(String(e)));
  }, [ready, bookId]);

  // 3. Zmiana rozdziału: ile ma wersetów
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db) return;
    db.select<{ m: number }[]>(
      "SELECT MAX(verse) AS m FROM verses WHERE book_id = $1 AND chapter = $2",
      [bookId, chapter]
    )
      .then((r) => setVerseCount(r[0]?.m ?? 1))
      .catch((e) => setError(String(e)));
  }, [ready, bookId, chapter]);

  // 4. Pobranie tekstu (i słów z analizą) do wyświetlenia
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db) return;
    const ids = active.join(",") || "0"; // liczby z bazy, więc bezpieczne
    const tokIds = translations
      .filter((t) => active.includes(t.id) && t.has_tokens)
      .map((t) => t.id)
      .join(",");
    const onlyVerse = mode === "verse";
    const params = onlyVerse ? [bookId, chapter, verse] : [bookId, chapter];
    const verseFilter = onlyVerse ? "AND verse = $3" : "";

    const rowsSql = `SELECT translation_id, chapter, verse, text FROM verses
                     WHERE book_id = $1 AND chapter = $2 ${verseFilter}
                     AND translation_id IN (${ids}) ORDER BY verse`;
    const tokSql = `SELECT translation_id, chapter, verse, pos, text, lemma, strong, morph FROM tokens
                    WHERE book_id = $1 AND chapter = $2 ${verseFilter}
                    AND translation_id IN (${tokIds}) ORDER BY translation_id, verse, pos`;

    Promise.all([
      db.select<Row[]>(rowsSql, params),
      tokIds ? db.select<Token[]>(tokSql, params) : Promise.resolve([] as Token[]),
    ])
      .then(async ([r, t]) => {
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
          const list = keys.map((k) => `'${k}'`).join(",");
          const got = await db.select<LexEntry[]>(
            `SELECT strong, lemma, translit, gloss_en, definition FROM lexicon WHERE strong IN (${list})`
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
  }, [ready, bookId, chapter, verse, mode, active, translations]);

  // 4b. Pełne hasło słownikowe klikniętego słowa (ładowane na żądanie)
  useEffect(() => {
    const db = dbRef.current;
    if (!sel || !db) {
      setFull(null);
      return;
    }
    const keys = lexKeys(sel.tr, sel.tok).filter((k) => /^[HG]\d+[a-z]?$/.test(k));
    if (keys.length === 0) {
      setFull(null);
      return;
    }
    let cancelled = false;
    db.select<{ strong: string; source: string; html: string }[]>(
      `SELECT strong, source, html FROM lexicon_full WHERE strong IN (${keys.map((k) => `'${k}'`).join(",")})`
    )
      .then((r) => {
        if (cancelled) return;
        const best = keys.map((k) => r.find((x) => x.strong === k)).find(Boolean);
        setFull(best ? { source: best.source, html: best.html } : null);
      })
      .catch(() => !cancelled && setFull(null));
    return () => {
      cancelled = true;
    };
  }, [sel]);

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
      const k = `${t.translation_id}:${t.verse}`;
      const arr = m.get(k);
      if (arr) arr.push(t);
      else m.set(k, [t]);
    }
    return m;
  }, [tokens]);

  async function runSearch() {
    const db = dbRef.current;
    const t = searchNorm(query).split(" ").filter(Boolean);
    if (!db || searchTr == null || t.length === 0) return;
    setBusy(true);
    setError("");
    try {
      // Każde słowo w cudzysłowie; gwiazdka = dowolne zakończenie
      const match = t.map((w) => `"${w}"${prefix ? "*" : ""}`).join(" ");
      const from = `FROM verses_fts f
                    JOIN verses v ON v.id = f.rowid
                    JOIN books b ON b.id = v.book_id
                    WHERE verses_fts MATCH $1 AND v.translation_id = $2`;
      const count = await db.select<{ n: number }[]>(`SELECT COUNT(*) AS n ${from}`, [match, searchTr]);
      const list = await db.select<Hit[]>(
        `SELECT v.book_id, v.chapter, v.verse, v.text ${from}
         ORDER BY b.ord, v.chapter, v.verse LIMIT ${MAX_HITS}`,
        [match, searchTr]
      );
      setTerms(t);
      setHitTotal(count[0]?.n ?? 0);
      setHits(list);
    } catch (e) {
      setError("Błąd wyszukiwania: " + String(e));
    } finally {
      setBusy(false);
    }
  }

  function openHit(h: Hit) {
    setBookId(h.book_id);
    setChapter(h.chapter);
    setVerse(h.verse);
    if (mode === "chapter") setMode("verse");
  }

  // Kliknięcie zielonego odnośnika w haśle słownika otwiera werset w oknie głównym
  function onLexClick(e: MouseEvent<HTMLDivElement>) {
    const a = (e.target as HTMLElement).closest("a.ref") as HTMLElement | null;
    const m = a?.dataset.ref?.match(/^(\w+)\.(\d+)\.(\d+)$/);
    if (!m) return;
    const b = books.find((x) => x.bw === m[1]);
    if (!b) return;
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

  const activeTr = translations.filter((t) => active.includes(t.id));
  const searchTrObj = translations.find((t) => t.id === searchTr);
  const find = (trId: number, v: number) =>
    rows.find((r) => r.translation_id === trId && r.verse === v)?.text;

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
  function renderVerse(tr: Translation, v: number) {
    const text = find(tr.id, v);
    if (text === undefined) return null;
    const toks = tokMap.get(`${tr.id}:${v}`);
    const dir = tr.lang === "he" ? "rtl" : "ltr";
    return (
      <span dir={dir} className={`txt txt-${tr.lang}`}>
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

  function toggleTranslation(id: number) {
    setActive((cur) =>
      cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : [...cur, id]
    );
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
    } else if (bookId > 1 && dbRef.current) {
      const r = await dbRef.current.select<{ m: number }[]>(
        "SELECT MAX(chapter) AS m FROM verses WHERE book_id = $1",
        [bookId - 1]
      );
      setBookId(bookId - 1);
      setChapter(r[0]?.m ?? 1);
      setVerse(1);
    }
  }

  function nextChapter() {
    if (chapter < chapterCount) {
      setChapter(chapter + 1);
      setVerse(1);
    } else if (bookId < books.length) {
      selectBook(bookId + 1);
    }
  }

  const book = books.find((b) => b.id === bookId);
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  const verseNumbers = [...new Set(rows.map((r) => r.verse))].sort((a, b) => a - b);
  const primary = activeTr[0];

  // Dane do dymka i panelu analizy
  const tipInfo = tip ? describeMorph(tip.tr.lang, tip.tok.morph) : null;
  const selInfo = sel ? describeMorph(sel.tr.lang, sel.tok.morph) : null;
  const tipLex = tip ? lexOf(tip.tr, tip.tok) : undefined;
  const selLex = sel ? lexOf(sel.tr, sel.tok) : undefined;
  // Forma podstawowa: grecki z SBLGNT, hebrajski ze słownika
  const lemmaOf = (tr: Translation, tok: Token, lex?: LexEntry) =>
    tr.lang === "grc" ? tok.lemma : lex?.lemma ?? null;
  const selBook = sel ? books.find((b) => b.id === sel.bookId) : undefined;
  const tipLeft = tip ? Math.min(Math.max(tip.x, 150), window.innerWidth - 150) : 0;

  return (
    <div className="app">
      <div className="menubar">
        <strong>Biblia Studio</strong>
        <span>Plik</span>
        <span>Edycja</span>
        <span>Widok</span>
        <span>Wyszukiwanie</span>
        <span>Narzędzia</span>
        <span>Pomoc</span>
      </div>

      <div className="ribbon">
        <div className="ribbon-tabs">
          <button className="tab on">Narzędzia główne</button>
          <button className="tab">Widok</button>
          <button className="tab">Wyszukiwanie</button>
          <button className="tab">Analiza</button>
          <button className="tab">Eksport</button>
          <button className="tab">Ustawienia</button>
        </div>
        <div className="ribbon-row">
          <div className="group">
            <button className="btn" onClick={prevChapter} aria-label="Poprzedni rozdział">‹</button>
            <select
              className="btn wide"
              value={bookId}
              onChange={(e) => selectBook(Number(e.target.value))}
              aria-label="Księga"
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>{b.name_pl}</option>
              ))}
            </select>
            <select
              className="btn"
              value={chapter}
              onChange={(e) => { setChapter(Number(e.target.value)); setVerse(1); }}
              aria-label="Rozdział"
            >
              {range(chapterCount).map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <select
              className="btn"
              value={verse}
              onChange={(e) => setVerse(Number(e.target.value))}
              aria-label="Werset"
              disabled={mode === "chapter"}
            >
              {range(verseCount).map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <button className="btn" onClick={nextChapter} aria-label="Następny rozdział">›</button>
          </div>

          <div className="group">
            <button className={`btn ${mode === "chapter" ? "on" : ""}`} onClick={() => setMode("chapter")}>Cały rozdział</button>
            <button className={`btn ${mode === "verse" ? "on" : ""}`} onClick={() => setMode("verse")}>Werset</button>
            <button className={`btn ${mode === "parallel" ? "on" : ""}`} onClick={() => setMode("parallel")}>Równolegle</button>
          </div>

          <div className="group">
            <span className="muted small">Przekłady:</span>
            {translations.map((t) => (
              <button
                key={t.id}
                className={`btn ${active.includes(t.id) ? "on" : ""}`}
                onClick={() => toggleTranslation(t.id)}
                title={t.name}
              >
                {t.code}
              </button>
            ))}
          </div>

          <div className="group">
            <button className="btn" onClick={() => togglePanel(searchRef)}>Panel wyszukiwania</button>
            <button className="btn" onClick={() => togglePanel(analysisRef)}>Panel analizy</button>
          </div>
        </div>
      </div>

      <PanelGroup direction="horizontal" autoSaveId="layout-main" className="workspace">
        <Panel ref={searchRef} defaultSize={24} minSize={15} collapsible collapsedSize={0}>
          <section className="panel">
            <h2>Wyszukiwanie</h2>
            <div className="search-box">
              <div className="search-row">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && runSearch()}
                  placeholder="Wpisz słowo i naciśnij Enter"
                  aria-label="Szukane słowo"
                  dir={searchTrObj?.lang === "he" ? "rtl" : "ltr"}
                />
                <button className="btn on" onClick={runSearch} disabled={busy}>
                  {busy ? "…" : "Szukaj"}
                </button>
              </div>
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
                      {highlight(h.text, terms, prefix)}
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
          <section className="panel">
            <h2>
              Tekst biblijny · {book?.name_pl} {chapter}
              {mode === "verse" ? `:${verse}` : ""}
            </h2>
            <div className="panel-body">
              {error && <p className="error">{error}</p>}

              {mode === "verse" &&
                activeTr.map((t) => (
                  <div className="line" key={t.id}>
                    <span className="tag">{t.code}</span>
                    {renderVerse(t, verse) ?? <span className="muted">— brak wersetu w tym przekładzie</span>}
                  </div>
                ))}

              {mode === "chapter" && primary && (
                <>
                  <p className="muted small">Przekład: {primary.name}</p>
                  <p dir={primary.lang === "he" ? "rtl" : "ltr"} className={`chapter txt-${primary.lang}`}>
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

              {mode === "parallel" &&
                verseNumbers.map((n) => (
                  <div className={`vblock ${n === verse ? "sel" : ""}`} id={`v-${n}`} key={n}>
                    <div className="vhead">{book?.short_pl} {chapter}:{n}</div>
                    {activeTr.map((t) => (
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

        <Panel ref={analysisRef} defaultSize={26} minSize={15} collapsible collapsedSize={0}>
          <section className="panel">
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
                  {full && (
                    <section className="lexfull">
                      <h3>Znaczenia</h3>
                      <div className="lexbody" onClick={onLexClick} dangerouslySetInnerHTML={{ __html: full.html }} />
                      <p className="muted small">Źródło: {full.source}</p>
                    </section>
                  )}
                  {selLex?.definition && (
                    <details className="def">
                      <summary>Hasło Stronga (ang.)</summary>
                      <p>{selLex.definition}</p>
                    </details>
                  )}
                  <p className="muted small">
                    Polskie tłumaczenia haseł pojawią się w kolejnym etapie.
                  </p>
                </>
              )}
            </div>
          </section>
        </Panel>
      </PanelGroup>

      <div className="statusbar">
        {activeTr.map((t) => (
          <span key={t.id} className="on">{t.code}</span>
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
    </div>
  );
}
