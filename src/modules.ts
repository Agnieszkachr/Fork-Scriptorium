// Paczki przekładów (.scrmod): wybór pliku, instalacja w bazie użytkownika i usuwanie.
// Format paczki: gzip + JSON (patrz tools/make_module.py).
//
// Wtyczka SQL działa na puli połączeń: kolejne wywołania execute/select mogą trafić do różnych połączeń,
// więc BEGIN i COMMIT wysłane osobno nie tworzą transakcji. Prawdziwa transakcja jest możliwa tylko
// w obrębie jednego wywołania execute (wszystkie instrukcje skryptu idą tym samym połączeniem).
// Dlatego duże operacje zapisują nowe dane najpierw "na boku" (pod nowym, nieużywanym numerem przekładu
// albo kodem słownika), a dopiero na końcu jednym krótkim skryptem w transakcji podmieniają starą wersję.
// Przerwanie w dowolnym miejscu (np. zamknięcie programu) zostawia albo starą, albo nową wersję, nigdy
// połowę. Znaczniki w tabeli app_state pozwalają przy następnym starcie posprzątać i dokończyć indeks.
import { invoke } from "@tauri-apps/api/core";
import type Database from "@tauri-apps/plugin-sql";

export type Progress = (msg: string, frac: number) => void;

export type Pkg = {
  format: number;
  translation: { code: string; name: string; lang: string; rtl: number; has_tokens: number; license: string | null; private: number };
  books: { bw: string; osis: string; short: string; name: string; group: string; ord: number }[];
  verses: [string, number, number, string, string][];
  tokens: [string, number, number, number, string, string | null, string | null, string | null, string | null, string | null][];
  notes: [string, number, number, string, number, string][];
  words: [string, string, number][];
};

const CHUNK = 400;
const TR_TABLES = ["verses", "tokens", "notes", "words"];

export const getDbPath = () => invoke<string>("get_db_path");
export const pickPackage = () => invoke<string | null>("pick_scrmod");
export const pickRtfFiles = () => invoke<string[]>("pick_rtf");
export const readBytes = async (path: string) => new Uint8Array(await invoke<ArrayBuffer>("read_bytes", { path }));

/** Zapisuje paczkę jako plik .scrmod (gzip + JSON) w miejscu wskazanym przez użytkownika. Zwraca ścieżkę albo null. */
export async function savePackageFile(pkg: Pkg): Promise<string | null> {
  const path = await invoke<string | null>("pick_save_scrmod", { name: `${pkg.translation.code}.scrmod` });
  if (!path) return null;
  const json = new TextEncoder().encode(JSON.stringify(pkg));
  const gz = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  await invoke("write_file", new Uint8Array(gz), { headers: { path: Array.from(new TextEncoder().encode(path)).map((b) => b.toString(16).padStart(2, "0")).join("") } });
  return path;
}

/** Wstawia wiele wierszy naraz (zapytania wielowierszowe są dużo szybsze niż pojedyncze). */
async function insertRows(
  db: Database, table: string, cols: string, ncols: number, rows: unknown[][],
  onChunk?: (done: number) => void
) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const ph = part.map((_, r) => "(" + Array.from({ length: ncols }, (_, c) => `$${r * ncols + c + 1}`).join(",") + ")").join(",");
    await db.execute(`INSERT INTO ${table}(${cols}) VALUES ${ph}`, part.flat());
    onChunk?.(Math.min(i + CHUNK, rows.length));
  }
}

/** Wykonuje skrypt z kilku instrukcji jednym wywołaniem (czyli jednym połączeniem z puli). Po błędzie zamyka
 *  i ponownie otwiera pulę, bo przerwany skrypt mógł zostawić na swoim połączeniu otwartą transakcję
 *  albo dołączoną bazę; zamknięcie połączenia wycofuje taką transakcję. */
async function runAtomic(db: Database, sql: string, params: unknown[] = []) {
  try {
    await db.execute(sql, params);
  } catch (e) {
    try {
      await db.close(db.path);
      const { default: Db } = await import("@tauri-apps/plugin-sql");
      await Db.load(db.path);
    } catch {
      /* zgłaszamy pierwotny błąd */
    }
    throw e;
  }
}

/** Tabele pomocnicze, których baza podstawowa może jeszcze nie mieć, oraz tabela znaczników app_state. */
async function ensureAux(db: Database) {
  await db.execute("CREATE TABLE IF NOT EXISTS notes(translation_id INTEGER, book_id INTEGER, chapter INTEGER, verse INTEGER, kind TEXT, n INTEGER, text TEXT)");
  await db.execute("CREATE INDEX IF NOT EXISTS ix_notes ON notes(translation_id, book_id, chapter, verse)");
  await db.execute("CREATE TABLE IF NOT EXISTS words(translation_id INTEGER, word TEXT, shown TEXT, n INTEGER)");
  await db.execute("CREATE INDEX IF NOT EXISTS ix_words ON words(translation_id, word)");
  await db.execute("CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY, value TEXT)");
}

async function ensureDictTables(db: Database) {
  await db.execute(`CREATE TABLE IF NOT EXISTS dicts(code TEXT PRIMARY KEY, name TEXT, lang TEXT, scope TEXT, license TEXT,
                    credit TEXT, url TEXT, restricted INTEGER, note TEXT, ord INTEGER)`);
  await db.execute("CREATE TABLE IF NOT EXISTS dict_entries(dict TEXT, strong TEXT, html TEXT, PRIMARY KEY(dict, strong)) WITHOUT ROWID");
  try { await db.execute("ALTER TABLE dicts ADD COLUMN user INTEGER DEFAULT 0"); } catch { /* kolumna już jest */ }
}

const getState = async (db: Database, key: string) =>
  (await db.select<{ value: string }[]>("SELECT value FROM app_state WHERE key = $1", [key]))[0]?.value ?? null;
const setState = (db: Database, key: string, value: string) =>
  db.execute("INSERT OR REPLACE INTO app_state(key, value) VALUES ($1, $2)", [key, value]);
const clearState = (db: Database, key: string) => db.execute("DELETE FROM app_state WHERE key = $1", [key]);

/** Numer przekładu większy od wszystkich używanych, także przez wiersze, które zostały po przerwanych operacjach. */
async function freshTranslationId(db: Database): Promise<number> {
  const parts = ["SELECT MAX(id) AS m FROM translations", ...TR_TABLES.map((t) => `SELECT MAX(translation_id) AS m FROM ${t}`)];
  const r = await db.select<{ m: number | null }[]>(`SELECT MAX(m) AS m FROM (${parts.join(" UNION ALL ")})`);
  return (r[0]?.m ?? 0) + 1;
}

async function deleteTranslationRows(db: Database, id: number) {
  for (const tb of TR_TABLES) await db.execute(`DELETE FROM ${tb} WHERE translation_id = $1`, [id]);
}

const stagingDictKey = (code: string) => code + "~new"; // "~" nie może wystąpić w kodzie słownika

/** Sprząta po operacji przerwanej np. zamknięciem programu: dane zapisane "na boku" są usuwane,
 *  a poprzednia wersja przekładu lub słownika zostaje nietknięta. Wywoływane przy starcie programu. */
export async function cleanupInterrupted(db: Database) {
  await ensureAux(db);
  const tid = await getState(db, "staging_tid");
  if (tid != null) {
    await deleteTranslationRows(db, Number(tid));
    await clearState(db, "staging_tid");
  }
  const dict = await getState(db, "staging_dict");
  if (dict != null) {
    await db.execute("DELETE FROM dict_entries WHERE dict = $1", [stagingDictKey(dict)]);
    await clearState(db, "staging_dict");
  }
}

/** Czy indeks wyszukiwania trzeba przebudować (zmieniono teksty, a przebudowa się nie zakończyła). */
export async function searchIndexStale(db: Database): Promise<boolean> {
  await ensureAux(db);
  return (await getState(db, "fts_dirty")) != null;
}

export async function rebuildSearchIndex(db: Database) {
  await db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')");
  await clearState(db, "fts_dirty");
}

// ---------------------------------------------------------------------------------------------
// Przekłady

export type Installed = { code: string; name: string; verses: number; id: number; replacedId: number | null };

export async function installPackage(db: Database, path: string, onProgress: Progress) {
  onProgress("Wczytuję paczkę…", 0.02);
  const buf = await invoke<ArrayBuffer>("read_scrmod", { path });
  const pkg = JSON.parse(new TextDecoder("utf-8").decode(buf)) as Pkg;
  return installPkg(db, pkg, onProgress);
}

/** Sprawdza paczkę, zanim cokolwiek zmieni się w bazie. */
function checkPkg(pkg: Pkg) {
  if (!pkg || pkg.format !== 1 || typeof pkg.translation?.code !== "string" || !pkg.translation.code.trim() || !Array.isArray(pkg.verses))
    throw new Error("Nieobsługiwany format paczki.");
  pkg.books = Array.isArray(pkg.books) ? pkg.books : [];
  pkg.tokens = Array.isArray(pkg.tokens) ? pkg.tokens : [];
  pkg.notes = Array.isArray(pkg.notes) ? pkg.notes : [];
  pkg.words = Array.isArray(pkg.words) ? pkg.words : [];
  // para księga-rozdział-werset jest w bazie unikalna: powtórzenie przerwałoby zapis w połowie
  const seen = new Set<string>();
  for (const v of pkg.verses) {
    if (!Array.isArray(v)) throw new Error("Uszkodzona paczka: nieprawidłowy werset.");
    const k = `${v[0]} ${v[1]}:${v[2]}`;
    if (seen.has(k)) throw new Error(`Werset ${k} występuje w paczce dwa razy (np. w nakładających się plikach RTF). Usuń powtórzenie i spróbuj ponownie.`);
    seen.add(k);
  }
}

/** Zapisuje paczkę (już wczytaną lub utworzoną w programie) w bazie użytkownika. Przekład o tym samym kodzie
 *  jest zastępowany; nowa wersja dostaje nowy numer (replacedId to numer wersji zastąpionej). */
export async function installPkg(db: Database, pkg: Pkg, onProgress: Progress): Promise<Installed> {
  checkPkg(pkg);
  const t = pkg.translation;
  await ensureAux(db);

  // księgi (apokryfy i inne dzieła, których jeszcze nie ma w bazie)
  const bid = new Map<string, number>();
  for (const r of await db.select<{ id: number; bw: string }[]>("SELECT id, bw FROM books")) bid.set(r.bw, r.id);
  let maxId = Math.max(0, ...bid.values());
  const maxOrd = (await db.select<{ m: number | null }[]>("SELECT MAX(ord) AS m FROM books"))[0]?.m ?? 0;
  let nord = maxOrd;
  for (const b of pkg.books) {
    if (bid.has(b.bw)) continue;
    maxId += 1; nord += 1;
    await db.execute(
      "INSERT INTO books(id, bw, osis, short_pl, name_pl, testament, ord) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [maxId, b.bw, b.osis, b.short, b.name, b.group, nord]
    );
    bid.set(b.bw, maxId);
  }

  const old = await db.select<{ id: number }[]>("SELECT id FROM translations WHERE code = $1", [t.code]);
  const oldId = old.length ? old[0].id : null;

  // nowe dane trafiają pod nowy numer; poprzednia wersja jest widoczna aż do podmiany
  const tid = await freshTranslationId(db);
  await setState(db, "staging_tid", String(tid));
  const total = pkg.verses.length + pkg.tokens.length + pkg.notes.length + pkg.words.length || 1;
  let done = 0;
  const step = (base: number) => (n: number) => onProgress("Zapisuję dane…", 0.05 + 0.85 * ((base + n) / total));
  try {
    await insertRows(db, "verses", "translation_id, book_id, chapter, verse, text, search_text", 6,
      pkg.verses.map(([b, c, v, tx, s]) => [tid, bid.get(b), c, v, tx, s]), step(done));
    done += pkg.verses.length;
    await insertRows(db, "tokens", "translation_id, book_id, chapter, verse, pos, text, norm, lemma, strong, morph, gloss_pl", 11,
      pkg.tokens.map(([b, c, v, p, tx, n, l, st, mo, g]) => [tid, bid.get(b), c, v, p, tx, n, l, st, mo, g]), step(done));
    done += pkg.tokens.length;
    await insertRows(db, "notes", "translation_id, book_id, chapter, verse, kind, n, text", 7,
      pkg.notes.map(([b, c, v, k, n, tx]) => [tid, bid.get(b), c, v, k, n, tx]), step(done));
    done += pkg.notes.length;
    await insertRows(db, "words", "translation_id, word, shown, n", 4,
      pkg.words.map(([w, s, n]) => [tid, w, s, n]), step(done));
  } catch (e) {
    try {
      await deleteTranslationRows(db, tid);
      await clearState(db, "staging_tid");
    } catch {
      /* posprząta następne uruchomienie programu */
    }
    throw e;
  }

  // podmiana w jednej transakcji: przekład ma albo starą, albo nową treść
  onProgress("Zapisuję przekład…", 0.91);
  const swap = oldId != null
    ? "UPDATE translations SET id=$1, code=$2, name=$3, lang=$4, rtl=$5, has_tokens=$6, license=$7, private=$8 WHERE id=$9;\n" +
      TR_TABLES.map((tb) => `DELETE FROM ${tb} WHERE translation_id = $9;`).join("\n")
    : "INSERT INTO translations(id, code, name, lang, rtl, has_tokens, license, private) VALUES ($1,$2,$3,$4,$5,$6,$7,$8);";
  await runAtomic(db, `BEGIN;
${swap}
DELETE FROM app_state WHERE key = 'staging_tid';
INSERT OR REPLACE INTO app_state(key, value) VALUES ('fts_dirty', '1');
COMMIT;`, [tid, t.code, t.name, t.lang, t.rtl, t.has_tokens, t.license, t.private, oldId]);

  onProgress("Buduję indeks wyszukiwania…", 0.93);
  await rebuildSearchIndex(db);
  onProgress("Gotowe", 1);
  return { code: t.code, name: t.name, verses: pkg.verses.length, id: tid, replacedId: oldId };
}

export async function removeTranslation(db: Database, id: number) {
  await ensureAux(db);
  await runAtomic(db, `BEGIN;
DELETE FROM translations WHERE id = $1;
${TR_TABLES.map((tb) => `DELETE FROM ${tb} WHERE translation_id = $1;`).join("\n")}
INSERT OR REPLACE INTO app_state(key, value) VALUES ('fts_dirty', '1');
COMMIT;`, [id]);
  await rebuildSearchIndex(db);
}


// ---------------------------------------------------------------------------------------------
// Słowniki dodawane po instalacji (.scrdict: gzip + JSON)
export type DictPkg = {
  format: number;
  dict: { code: string; name: string; lang: string; scope: string; license: string; credit: string; url: string; restricted: number; note: string };
  entries: [string, string][];   // [numer Stronga, hasło w HTML]
};
export const pickDictPackage = () => invoke<string | null>("pick_scrdict");

const DICT_CODE = /^[A-Za-z0-9_-]{1,40}$/;

/** Sprawdza plik słownika, zanim cokolwiek zmieni się w bazie. Zwraca hasła bez powtórzeń
 *  (przy powtórzonym numerze zostaje ostatnie hasło, tak jak w tools/build_dicts.py). */
function checkDict(pkg: DictPkg): [string, string][] {
  if (!pkg || pkg.format !== 1 || !pkg.dict || !Array.isArray(pkg.entries)) throw new Error("To nie jest prawidłowy plik słownika.");
  const d = pkg.dict;
  if (typeof d.code !== "string" || !DICT_CODE.test(d.code))
    throw new Error("Nieprawidłowy kod słownika: dozwolone są litery łacińskie, cyfry, „_” i „-” (do 40 znaków).");
  if (typeof d.name !== "string" || !d.name.trim()) throw new Error("Plik słownika nie podaje nazwy słownika.");
  if (typeof d.scope !== "string" || !/^[GH]{1,2}$/.test(d.scope))
    throw new Error("Plik słownika musi podawać zakres: G (grecki), H (hebrajski) albo GH (oba).");
  const byKey = new Map<string, string>();
  for (const e of pkg.entries) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || typeof e[1] !== "string") throw new Error("Uszkodzone hasło w pliku słownika.");
    byKey.set(e[0], e[1]);
  }
  return [...byKey];
}

export async function installDictPackage(db: Database, path: string, onProgress: Progress) {
  onProgress("Wczytuję słownik…", 0.02);
  const buf = await invoke<ArrayBuffer>("read_scrmod", { path });
  const pkg = JSON.parse(new TextDecoder("utf-8").decode(buf)) as DictPkg;
  const entries = checkDict(pkg);
  const d = pkg.dict;
  await ensureDictTables(db);
  await ensureAux(db);

  // hasła trafiają najpierw pod kod roboczy; dotychczasowa wersja słownika działa aż do podmiany
  const stg = stagingDictKey(d.code);
  await db.execute("DELETE FROM dict_entries WHERE dict = $1", [stg]);
  await setState(db, "staging_dict", d.code);
  try {
    await insertRows(db, "dict_entries", "dict, strong, html", 3, entries.map(([s, h]) => [stg, s, h]), (n) =>
      onProgress("Zapisuję hasła…", 0.05 + 0.9 * (n / (entries.length || 1))));
  } catch (e) {
    try {
      await db.execute("DELETE FROM dict_entries WHERE dict = $1", [stg]);
      await clearState(db, "staging_dict");
    } catch {
      /* posprząta następne uruchomienie programu */
    }
    throw e;
  }
  const ord = ((await db.select<{ m: number | null }[]>("SELECT MAX(ord) AS m FROM dicts"))[0]?.m ?? 0) + 1;
  await runAtomic(db, `BEGIN;
DELETE FROM dict_entries WHERE dict = $1;
UPDATE dict_entries SET dict = $1 WHERE dict = $2;
DELETE FROM dicts WHERE code = $1;
INSERT INTO dicts(code, name, lang, scope, license, credit, url, restricted, note, ord, user) VALUES ($1,$3,$4,$5,$6,$7,$8,$9,$10,$11,1);
DELETE FROM app_state WHERE key = 'staging_dict';
COMMIT;`, [d.code, stg, d.name, d.lang, d.scope, d.license, d.credit, d.url, d.restricted ?? 0, d.note ?? "", ord]);
  onProgress("Gotowe", 1);
  return { code: d.code, name: d.name, entries: entries.length };
}

export async function removeDict(db: Database, code: string) {
  await runAtomic(db, `BEGIN;
DELETE FROM dict_entries WHERE dict = $1;
DELETE FROM dicts WHERE code = $1;
COMMIT;`, [code]);
}


// ---------------------------------------------------------------------------------------------
// Aktualizacja bazy podstawowej: przeniesienie tego, co użytkownik sam doinstalował (przekłady z paczek,
// własne słowniki), ze starej bazy (biblia.old.db) do nowej bazy podstawowej.
// Każdy przekład i każdy słownik jest kopiowany jednym skryptem w transakcji (stara baza jest dołączana
// przez ATTACH na czas tego skryptu), więc przerwanie nie zostawia połowy danych, a ponowna próba
// przy następnym uruchomieniu zaczyna od tego, czego jeszcze brakuje.
export const pendingMigration = () => invoke<string | null>("pending_migration");
export const finishMigration = () => invoke<void>("finish_migration");

type Row = Record<string, unknown>;

// kolumny kopiowane z tabel przekładu (poza translation_id i book_id, które są przeliczane)
const COPY: { table: string; book: boolean; cols: string[] }[] = [
  { table: "verses", book: true, cols: ["chapter", "verse", "text", "search_text"] },
  { table: "tokens", book: true, cols: ["chapter", "verse", "pos", "text", "norm", "lemma", "strong", "morph", "gloss_pl"] },
  { table: "notes", book: true, cols: ["chapter", "verse", "kind", "n", "text"] },
  { table: "words", book: false, cols: ["word", "shown", "n"] },
];

export async function migrateUserData(db: Database, oldPath: string, onProgress: Progress) {
  const { default: Db } = await import("@tauri-apps/plugin-sql");
  const old = await Db.load("sqlite:" + oldPath.replace(/\\/g, "/"));
  const result = { translations: [] as string[], dicts: [] as string[] };
  try {
    const has = async (t: string) =>
      (await old.select<Row[]>("SELECT 1 AS x FROM sqlite_master WHERE name = $1", [t])).length > 0;
    const oldCols = async (t: string) =>
      new Set((await old.select<{ name: string }[]>("SELECT name FROM pragma_table_info($1)", [t])).map((r) => r.name));

    await ensureAux(db);

    // --- księgi: brakujące (apokryfy z paczek) dopisujemy; przy kopiowaniu numery ksiąg są przeliczane po skrócie BibleWorks
    const newBooks = new Map<string, number>();
    for (const r of await db.select<{ id: number; bw: string }[]>("SELECT id, bw FROM books")) newBooks.set(r.bw, r.id);
    let maxBook = Math.max(0, ...newBooks.values());
    let maxOrd = (await db.select<{ m: number | null }[]>("SELECT MAX(ord) AS m FROM books"))[0]?.m ?? 0;
    for (const b of await old.select<Row[]>("SELECT id, bw, osis, short_pl, name_pl, testament, ord FROM books ORDER BY ord")) {
      const bw = String(b.bw);
      if (newBooks.has(bw)) continue;
      const id = ++maxBook; maxOrd += 1;
      await db.execute("INSERT INTO books(id, bw, osis, short_pl, name_pl, testament, ord) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [id, b.bw, b.osis, b.short_pl, b.name_pl, b.testament, maxOrd]);
      newBooks.set(bw, id);
    }

    // --- przekłady dodane przez użytkownika (kodu nie ma w nowej bazie: ani w bazie podstawowej, ani z wcześniejszej próby)
    const have = new Set((await db.select<{ code: string }[]>("SELECT code FROM translations")).map((r) => r.code));
    const oldTr = await old.select<Row[]>("SELECT id, code FROM translations ORDER BY id");
    const mine = oldTr.filter((t) => !have.has(String(t.code)));
    const inserts: string[] = [];
    for (const sp of COPY) {
      if (!(await has(sp.table))) continue;
      const oc = await oldCols(sp.table);
      const vals = sp.cols.map((c) => (oc.has(c) ? `x.${c}` : "NULL"));
      inserts.push(sp.book
        ? `INSERT INTO main.${sp.table}(translation_id, book_id, ${sp.cols.join(", ")})
           SELECT $2, COALESCE(nb.id, x.book_id), ${vals.join(", ")} FROM o.${sp.table} x
           LEFT JOIN o.books ob ON ob.id = x.book_id LEFT JOIN main.books nb ON nb.bw = ob.bw
           WHERE x.translation_id = $3 ORDER BY x.rowid;`
        : `INSERT INTO main.${sp.table}(translation_id, ${sp.cols.join(", ")})
           SELECT $2, ${vals.join(", ")} FROM o.${sp.table} x WHERE x.translation_id = $3 ORDER BY x.rowid;`);
    }
    const copyTr = `ATTACH DATABASE $1 AS o;
BEGIN;
${inserts.join("\n")}
INSERT INTO main.translations(id, code, name, lang, rtl, has_tokens, license, private)
  SELECT $2, code, name, lang, rtl, has_tokens, license, private FROM o.translations WHERE id = $3;
INSERT OR REPLACE INTO main.app_state(key, value) VALUES ('fts_dirty', '1');
COMMIT;
DETACH DATABASE o;`;
    let k = 0;
    for (const t of mine) {
      const code = String(t.code);
      onProgress(`Przenoszę przekład ${code}…`, 0.05 + 0.8 * (k / mine.length));
      const tid = await freshTranslationId(db);
      await runAtomic(db, copyTr, [oldPath, tid, t.id]);
      result.translations.push(code);
      k += 1;
    }

    // --- własne słowniki użytkownika (dodane z plików .scrdict)
    if (await has("dicts")) {
      let ud: Row[] = [];
      try { ud = await old.select<Row[]>("SELECT code, name FROM dicts WHERE user = 1"); }
      catch { ud = []; /* stara baza bez kolumny user: nie ma słowników użytkownika */ }
      if (ud.length) {
        await ensureDictTables(db);
        const copyDict = `ATTACH DATABASE $1 AS o;
BEGIN;
DELETE FROM main.dict_entries WHERE dict = $2;
DELETE FROM main.dicts WHERE code = $2;
INSERT INTO main.dict_entries(dict, strong, html) SELECT dict, strong, html FROM o.dict_entries WHERE dict = $2;
INSERT INTO main.dicts(code, name, lang, scope, license, credit, url, restricted, note, ord, user)
  SELECT code, name, lang, scope, license, credit, url, restricted, note, (SELECT COALESCE(MAX(ord), 0) + 1 FROM main.dicts), 1
  FROM o.dicts WHERE code = $2;
COMMIT;
DETACH DATABASE o;`;
        for (const d of ud) {
          onProgress(`Przenoszę słownik ${d.name}…`, 0.9);
          await runAtomic(db, copyDict, [oldPath, d.code]);
          result.dicts.push(String(d.code));
        }
      }
    }
    onProgress("Gotowe", 1);
  } finally {
    try { await old.close(old.path); } catch { /* ignoruj */ }
  }
  return result;
}
