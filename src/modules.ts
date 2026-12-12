// Paczki przekładów (.scrmod): wybór pliku, instalacja w bazie użytkownika i usuwanie.
// Format paczki: gzip + JSON (patrz tools/make_module.py).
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

export async function installPackage(db: Database, path: string, onProgress: Progress) {
  onProgress("Wczytuję paczkę…", 0.02);
  const buf = await invoke<ArrayBuffer>("read_scrmod", { path });
  const pkg = JSON.parse(new TextDecoder("utf-8").decode(buf)) as Pkg;
  return installPkg(db, pkg, onProgress);
}

/** Zapisuje paczkę (już wczytaną lub utworzoną w programie) w bazie użytkownika. */
export async function installPkg(db: Database, pkg: Pkg, onProgress: Progress) {
  if (pkg.format !== 1 || !pkg.translation?.code) throw new Error("Nieobsługiwany format paczki.");
  const t = pkg.translation;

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

  // tabele pomocnicze (w bazie podstawowej mogą jeszcze nie istnieć)
  await db.execute("CREATE TABLE IF NOT EXISTS notes(translation_id INTEGER, book_id INTEGER, chapter INTEGER, verse INTEGER, kind TEXT, n INTEGER, text TEXT)");
  await db.execute("CREATE INDEX IF NOT EXISTS ix_notes ON notes(translation_id, book_id, chapter, verse)");
  await db.execute("CREATE TABLE IF NOT EXISTS words(translation_id INTEGER, word TEXT, shown TEXT, n INTEGER)");
  await db.execute("CREATE INDEX IF NOT EXISTS ix_words ON words(translation_id, word)");

  // przekład o tym samym kodzie jest zastępowany
  const old = await db.select<{ id: number }[]>("SELECT id FROM translations WHERE code = $1", [t.code]);
  let tid: number;
  if (old.length) {
    tid = old[0].id;
  } else {
    tid = ((await db.select<{ m: number | null }[]>("SELECT MAX(id) AS m FROM translations"))[0]?.m ?? 0) + 1;
  }
  onProgress("Usuwam poprzednią wersję…", 0.05);
  for (const tb of ["verses", "tokens", "notes", "words"]) {
    await db.execute(`DELETE FROM ${tb} WHERE translation_id = $1`, [tid]);
  }

  const total = pkg.verses.length + pkg.tokens.length + pkg.notes.length + pkg.words.length || 1;
  let done = 0;
  const step = (base: number) => (n: number) => onProgress("Zapisuję dane…", 0.05 + 0.85 * ((base + n) / total));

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

  // dopiero teraz przekład pojawia się na liście (przerwana instalacja nie zostawia pustego przekładu)
  if (old.length) {
    await db.execute(
      "UPDATE translations SET name=$1, lang=$2, rtl=$3, has_tokens=$4, license=$5, private=$6 WHERE id=$7",
      [t.name, t.lang, t.rtl, t.has_tokens, t.license, t.private, tid]
    );
  } else {
    await db.execute(
      "INSERT INTO translations(id, code, name, lang, rtl, has_tokens, license, private) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [tid, t.code, t.name, t.lang, t.rtl, t.has_tokens, t.license, t.private]
    );
  }
  onProgress("Buduję indeks wyszukiwania…", 0.93);
  await db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')");
  onProgress("Gotowe", 1);
  return { code: t.code, name: t.name, verses: pkg.verses.length };
}

export async function removeTranslation(db: Database, id: number) {
  for (const tb of ["verses", "tokens", "notes", "words"]) {
    await db.execute(`DELETE FROM ${tb} WHERE translation_id = $1`, [id]);
  }
  await db.execute("DELETE FROM translations WHERE id = $1", [id]);
  await db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')");
}


// ---------------------------------------------------------------------------------------------
// Słowniki dodawane po instalacji (.scrdict: gzip + JSON)
export type DictPkg = {
  format: number;
  dict: { code: string; name: string; lang: string; scope: string; license: string; credit: string; url: string; restricted: number; note: string };
  entries: [string, string][];   // [numer Stronga, hasło w HTML]
};
export const pickDictPackage = () => invoke<string | null>("pick_scrdict");

export async function installDictPackage(db: Database, path: string, onProgress: Progress) {
  onProgress("Wczytuję słownik…", 0.02);
  const buf = await invoke<ArrayBuffer>("read_scrmod", { path });
  const pkg = JSON.parse(new TextDecoder("utf-8").decode(buf)) as DictPkg;
  if (pkg.format !== 1 || !pkg.dict?.code || !Array.isArray(pkg.entries)) throw new Error("To nie jest prawidłowy plik słownika.");
  const d = pkg.dict;
  await db.execute(`CREATE TABLE IF NOT EXISTS dicts(code TEXT PRIMARY KEY, name TEXT, lang TEXT, scope TEXT, license TEXT,
                    credit TEXT, url TEXT, restricted INTEGER, note TEXT, ord INTEGER)`);
  await db.execute("CREATE TABLE IF NOT EXISTS dict_entries(dict TEXT, strong TEXT, html TEXT, PRIMARY KEY(dict, strong)) WITHOUT ROWID");
  try { await db.execute("ALTER TABLE dicts ADD COLUMN user INTEGER DEFAULT 0"); } catch { /* kolumna już jest */ }
  await db.execute("DELETE FROM dict_entries WHERE dict = $1", [d.code]);
  const rows = pkg.entries.map(([s, h]) => [d.code, s, h]);
  await insertRows(db, "dict_entries", "dict, strong, html", 3, rows, (n) =>
    onProgress("Zapisuję hasła…", 0.05 + 0.9 * (n / (rows.length || 1))));
  const ord = ((await db.select<{ m: number | null }[]>("SELECT MAX(ord) AS m FROM dicts"))[0]?.m ?? 0) + 1;
  await db.execute("DELETE FROM dicts WHERE code = $1", [d.code]);
  await db.execute(
    "INSERT INTO dicts(code, name, lang, scope, license, credit, url, restricted, note, ord, user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1)",
    [d.code, d.name, d.lang, d.scope, d.license, d.credit, d.url, d.restricted ?? 0, d.note ?? "", ord]
  );
  onProgress("Gotowe", 1);
  return { code: d.code, name: d.name, entries: rows.length };
}

export async function removeDict(db: Database, code: string) {
  await db.execute("DELETE FROM dict_entries WHERE dict = $1", [code]);
  await db.execute("DELETE FROM dicts WHERE code = $1", [code]);
}


// ---------------------------------------------------------------------------------------------
// Aktualizacja bazy podstawowej: przeniesienie tego, co użytkownik sam doinstalował (przekłady z paczek,
// własne słowniki), ze starej bazy (biblia.old.db) do nowej bazy podstawowej.
export const pendingMigration = () => invoke<string | null>("pending_migration");
export const finishMigration = () => invoke<void>("finish_migration");

type Row = Record<string, unknown>;

export async function migrateUserData(db: Database, oldPath: string, onProgress: Progress) {
  const { default: Db } = await import("@tauri-apps/plugin-sql");
  const old = await Db.load("sqlite:" + oldPath.replace(/\\/g, "/"));
  const result = { translations: [] as string[], dicts: [] as string[] };
  try {
    const has = async (t: string) =>
      (await old.select<Row[]>("SELECT 1 AS x FROM sqlite_master WHERE name = $1", [t])).length > 0;
    const hasNew = async (t: string) =>
      (await db.select<Row[]>("SELECT 1 AS x FROM sqlite_master WHERE name = $1", [t])).length > 0;

    // tabele pomocnicze, których nowa baza mogła nie mieć
    await db.execute("CREATE TABLE IF NOT EXISTS notes(translation_id INTEGER, book_id INTEGER, chapter INTEGER, verse INTEGER, kind TEXT, n INTEGER, text TEXT)");
    await db.execute("CREATE INDEX IF NOT EXISTS ix_notes ON notes(translation_id, book_id, chapter, verse)");
    await db.execute("CREATE TABLE IF NOT EXISTS words(translation_id INTEGER, word TEXT, shown TEXT, n INTEGER)");
    await db.execute("CREATE INDEX IF NOT EXISTS ix_words ON words(translation_id, word)");

    // --- księgi: stare id -> nowe id (po skrócie BibleWorks); brakujące (apokryfy z paczek) dopisujemy
    const newBooks = new Map<string, number>();
    for (const r of await db.select<{ id: number; bw: string }[]>("SELECT id, bw FROM books")) newBooks.set(r.bw, r.id);
    let maxBook = Math.max(0, ...newBooks.values());
    let maxOrd = (await db.select<{ m: number | null }[]>("SELECT MAX(ord) AS m FROM books"))[0]?.m ?? 0;
    const bookMap = new Map<number, number>();
    for (const b of await old.select<Row[]>("SELECT id, bw, osis, short_pl, name_pl, testament, ord FROM books ORDER BY ord")) {
      const bw = String(b.bw);
      let id = newBooks.get(bw);
      if (id == null) {
        id = ++maxBook; maxOrd += 1;
        await db.execute("INSERT INTO books(id, bw, osis, short_pl, name_pl, testament, ord) VALUES ($1,$2,$3,$4,$5,$6,$7)",
          [id, b.bw, b.osis, b.short_pl, b.name_pl, b.testament, maxOrd]);
        newBooks.set(bw, id);
      }
      bookMap.set(Number(b.id), id);
    }

    // --- przekłady dodane przez użytkownika (kodu nie ma w nowej bazie podstawowej)
    const baseCodes = new Set((await db.select<{ code: string }[]>("SELECT code FROM translations")).map((r) => r.code));
    const oldTr = await old.select<Row[]>("SELECT id, code, name, lang, rtl, has_tokens, license, private FROM translations ORDER BY id");
    const mine = oldTr.filter((t) => !baseCodes.has(String(t.code)));
    const specs: { table: string; cols: string[]; map: (r: Row) => unknown[] }[] = [
      { table: "verses", cols: ["book_id", "chapter", "verse", "text", "search_text"], map: (r) => [r.book_id, r.chapter, r.verse, r.text, r.search_text] },
      { table: "tokens", cols: ["book_id", "chapter", "verse", "pos", "text", "norm", "lemma", "strong", "morph", "gloss_pl"], map: (r) => [r.book_id, r.chapter, r.verse, r.pos, r.text, r.norm, r.lemma, r.strong, r.morph, r.gloss_pl] },
      { table: "notes", cols: ["book_id", "chapter", "verse", "kind", "n", "text"], map: (r) => [r.book_id, r.chapter, r.verse, r.kind, r.n, r.text] },
      { table: "words", cols: ["word", "shown", "n"], map: (r) => [r.word, r.shown, r.n] },
    ];
    let k = 0;
    for (const t of mine) {
      k += 1;
      const code = String(t.code);
      const frac = (x: number) => 0.05 + 0.8 * ((k - 1 + x) / (mine.length || 1));
      // ewentualna niedokończona kopia z poprzedniej próby
      const prev = await db.select<{ id: number }[]>("SELECT id FROM translations WHERE code = $1", [code]);
      for (const p of prev) {
        for (const tb of ["verses", "tokens", "notes", "words"]) await db.execute(`DELETE FROM ${tb} WHERE translation_id = $1`, [p.id]);
        await db.execute("DELETE FROM translations WHERE id = $1", [p.id]);
      }
      const tid = ((await db.select<{ m: number | null }[]>("SELECT MAX(id) AS m FROM translations"))[0]?.m ?? 0) + 1;
      for (let si = 0; si < specs.length; si++) {
        const sp = specs[si];
        if (!(await has(sp.table)) || !(await hasNew(sp.table))) continue;
        let last = 0;
        for (;;) {
          const rows = await old.select<Row[]>(
            `SELECT rowid AS rid, * FROM ${sp.table} WHERE translation_id = $1 AND rowid > $2 ORDER BY rowid LIMIT 2000`, [t.id, last]);
          if (!rows.length) break;
          last = Number(rows[rows.length - 1].rid);
          const out = rows.map((r) => {
            const vals = sp.map(r);
            const bi = sp.cols.indexOf("book_id");
            if (bi >= 0) vals[bi] = bookMap.get(Number(r.book_id)) ?? r.book_id;
            return [tid, ...vals];
          });
          await insertRows(db, sp.table, ["translation_id", ...sp.cols].join(", "), sp.cols.length + 1, out);
          onProgress(`Przenoszę przekład ${code}…`, frac((si + 0.5) / specs.length));
        }
      }
      // wpis na liście dopiero po skopiowaniu całości
      await db.execute("INSERT INTO translations(id, code, name, lang, rtl, has_tokens, license, private) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [tid, t.code, t.name, t.lang, t.rtl, t.has_tokens, t.license, t.private]);
      result.translations.push(code);
    }
    if (mine.length) {
      onProgress("Buduję indeks wyszukiwania…", 0.88);
      await db.execute("INSERT INTO verses_fts(verses_fts) VALUES('rebuild')");
    }

    // --- własne słowniki użytkownika (dodane z plików .scrdict)
    if (await has("dicts")) {
      let userCol = true;
      let ud: Row[] = [];
      try { ud = await old.select<Row[]>("SELECT code, name, lang, scope, license, credit, url, restricted, note FROM dicts WHERE user = 1"); }
      catch { userCol = false; }
      if (userCol && ud.length) {
        await db.execute(`CREATE TABLE IF NOT EXISTS dicts(code TEXT PRIMARY KEY, name TEXT, lang TEXT, scope TEXT, license TEXT,
                          credit TEXT, url TEXT, restricted INTEGER, note TEXT, ord INTEGER)`);
        await db.execute("CREATE TABLE IF NOT EXISTS dict_entries(dict TEXT, strong TEXT, html TEXT, PRIMARY KEY(dict, strong)) WITHOUT ROWID");
        try { await db.execute("ALTER TABLE dicts ADD COLUMN user INTEGER DEFAULT 0"); } catch { /* jest */ }
        for (const d of ud) {
          onProgress(`Przenoszę słownik ${d.name}…`, 0.92);
          await db.execute("DELETE FROM dict_entries WHERE dict = $1", [d.code]);
          await db.execute("DELETE FROM dicts WHERE code = $1", [d.code]);
          let off = 0;
          for (;;) {
            const rows = await old.select<Row[]>("SELECT strong, html FROM dict_entries WHERE dict = $1 ORDER BY strong LIMIT 2000 OFFSET $2", [d.code, off]);
            if (!rows.length) break;
            off += rows.length;
            await insertRows(db, "dict_entries", "dict, strong, html", 3, rows.map((r) => [d.code, r.strong, r.html]));
          }
          const ord = ((await db.select<{ m: number | null }[]>("SELECT MAX(ord) AS m FROM dicts"))[0]?.m ?? 0) + 1;
          await db.execute("INSERT INTO dicts(code, name, lang, scope, license, credit, url, restricted, note, ord, user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1)",
            [d.code, d.name, d.lang, d.scope, d.license, d.credit, d.url, d.restricted, d.note, ord]);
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
