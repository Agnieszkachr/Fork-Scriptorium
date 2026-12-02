import { useEffect, useRef, useState } from "react";
import Database from "@tauri-apps/plugin-sql";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import type { ImperativePanelHandle } from "react-resizable-panels";
import "./App.css";

// Tymczasowo na stałe; później przeniesiemy do ustawień programu
const DB_PATH = "sqlite:D:/projekty/Biblia_data/biblia.db";

type Book = { id: number; short_pl: string; name_pl: string };
type Translation = { id: number; code: string; name: string; lang: string };
type Row = { translation_id: number; chapter: number; verse: number; text: string };
type Mode = "verse" | "chapter" | "parallel";

function togglePanel(ref: React.RefObject<ImperativePanelHandle | null>) {
  const p = ref.current;
  if (!p) return;
  if (p.isCollapsed()) p.expand();
  else p.collapse();
}

// Tekst z właściwym kierunkiem pisma i czcionką (hebrajski od prawej do lewej)
function Text({ tr, text }: { tr: Translation; text: string }) {
  const dir = tr.lang === "he" ? "rtl" : "ltr";
  return (
    <span dir={dir} className={`txt txt-${tr.lang}`}>
      {text}
    </span>
  );
}

export default function App() {
  const searchRef = useRef<ImperativePanelHandle>(null);
  const analysisRef = useRef<ImperativePanelHandle>(null);
  const dbRef = useRef<Database | null>(null);

  const [ready, setReady] = useState(false);
  const [books, setBooks] = useState<Book[]>([]);
  const [translations, setTranslations] = useState<Translation[]>([]);
  const [active, setActive] = useState<number[]>([]); // wybrane przekłady
  const [bookId, setBookId] = useState(1);
  const [chapter, setChapter] = useState(1);
  const [verse, setVerse] = useState(1);
  const [chapterCount, setChapterCount] = useState(1);
  const [verseCount, setVerseCount] = useState(1);
  const [mode, setMode] = useState<Mode>("verse");
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");

  // 1. Po otwarciu okna: połącz z bazą i wczytaj księgi oraz przekłady
  useEffect(() => {
    async function init() {
      try {
        const db = await Database.load(DB_PATH);
        dbRef.current = db;
        setBooks(await db.select<Book[]>("SELECT id, short_pl, name_pl FROM books ORDER BY ord"));
        const tr = await db.select<Translation[]>(
          "SELECT id, code, name, lang FROM translations ORDER BY id"
        );
        setTranslations(tr);
        const defaults = tr.filter((t) => ["BT", "BG", "OSHB"].includes(t.code)).map((t) => t.id);
        setActive(defaults.length ? defaults : tr.map((t) => t.id));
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

  // 4. Pobranie tekstu do wyświetlenia (przy każdej zmianie wyboru)
  useEffect(() => {
    const db = dbRef.current;
    if (!ready || !db) return;
    const ids = active.join(",") || "0"; // liczby z bazy, więc bezpieczne
    const onlyVerse = mode === "verse";
    const sql = `SELECT translation_id, chapter, verse, text FROM verses
                 WHERE book_id = $1 AND chapter = $2
                 ${onlyVerse ? "AND verse = $3" : ""}
                 AND translation_id IN (${ids})
                 ORDER BY verse`;
    const params = onlyVerse ? [bookId, chapter, verse] : [bookId, chapter];
    db.select<Row[]>(sql, params)
      .then((r) => {
        setRows(r);
        setError("");
      })
      .catch((e) => setError(String(e)));
  }, [ready, bookId, chapter, verse, mode, active]);

  const activeTr = translations.filter((t) => active.includes(t.id));
  const find = (trId: number, v: number) =>
    rows.find((r) => r.translation_id === trId && r.verse === v)?.text;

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
              disabled={mode !== "verse"}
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
        <Panel ref={searchRef} defaultSize={22} minSize={15} collapsible collapsedSize={0}>
          <section className="panel">
            <h2>Wyszukiwanie</h2>
            <div className="panel-body">
              <input defaultValue="Bóg" aria-label="Szukane słowo" />
              <p className="muted">Wyniki pojawią się tutaj.</p>
            </div>
          </section>
        </Panel>

        <PanelResizeHandle className="handle" />

        <Panel defaultSize={52} minSize={30}>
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
                    {find(t.id, verse) ? (
                      <Text tr={t} text={find(t.id, verse)!} />
                    ) : (
                      <span className="muted">— brak wersetu w tym przekładzie</span>
                    )}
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
                          {r.text}{" "}
                        </span>
                      ))}
                  </p>
                </>
              )}

              {mode === "parallel" &&
                verseNumbers.map((n) => (
                  <div className="vblock" key={n}>
                    <div className="vhead">{book?.short_pl} {chapter}:{n}</div>
                    {activeTr.map((t) => (
                      <div className="line" key={t.id}>
                        <span className="tag">{t.code}</span>
                        {find(t.id, n) ? (
                          <Text tr={t} text={find(t.id, n)!} />
                        ) : (
                          <span className="muted">—</span>
                        )}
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