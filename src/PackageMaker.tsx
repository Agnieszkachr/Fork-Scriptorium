import { useState } from "react";
import type Database from "@tauri-apps/plugin-sql";
import { installPkg, pickRtfFiles, readBytes, savePackageFile } from "./modules";
import { KIND_HINTS, KIND_LABELS, buildPackage, bytesToLatin1, parseApokryf, parseBw, parseHebrew, parseKsiega, sniff, type Kind, type Parsed, type DbBook } from "./rtfimport";

type Props = { db: Database; onClose: () => void; onInstalled: (code: string, name: string, verses: number) => void };

export default function PackageMaker({ db, onClose, onInstalled }: Props) {
  const [files, setFiles] = useState<string[]>([]);
  const [kind, setKind] = useState<Kind | "">("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [lang, setLang] = useState("pl");
  const [license, setLicense] = useState("");
  const [priv, setPriv] = useState(true);
  const [bookBw, setBookBw] = useState("");
  const [bookShort, setBookShort] = useState("");
  const [bookName, setBookName] = useState("");
  const [singleBook, setSingleBook] = useState("");
  const [msg, setMsg] = useState("");
  const [warn, setWarn] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const pretty = (p: string) => p.split(/[\\/]/).pop() ?? p;

  async function choose() {
    const f = await pickRtfFiles();
    if (!f.length) return;
    setFiles(f);
    setMsg(""); setWarn([]);
    const raw = bytesToLatin1((await readBytes(f[0])).subarray(0, 600000));
    const k = sniff(raw);
    if (k === "morph") {
      setKind("");
      setMsg("To plik z morfologią greckiego tekstu. Ten rodzaj pliku obsługuje na razie tylko narzędzie tools/make_package.py.");
    } else if (k) {
      setKind(k); setMsg("Rozpoznano: " + KIND_LABELS[k]);
      if (k === "greek") setLang("grc");
      if (k === "hebrew") setLang("he");
    }
    else { setKind(""); setMsg("Nie rozpoznano formatu – wybierz rodzaj ręcznie."); }
    if (!code) setCode(pretty(f[0]).replace(/\.rtf$/i, "").slice(0, 8).toUpperCase());
  }

  async function build(): Promise<{ pkg: ReturnType<typeof buildPackage>; parsed: Parsed } | null> {
    if (!kind || !files.length) { setMsg("Wybierz plik i rodzaj."); return null; }
    if (!code.trim() || !name.trim()) { setMsg("Podaj skrót i nazwę przekładu."); return null; }
    if (kind === "apokryf" && !bookBw.trim()) { setMsg("Dla apokryfu podaj kod księgi (np. NaM)."); return null; }
    const rows = await db.select<DbBook[]>("SELECT id, bw, name_pl FROM books ORDER BY ord");
    const merged: Parsed = { verses: [], notes: [], newBooks: [], info: [], problems: [] };
    for (const f of files) {
      setMsg("Czytam " + pretty(f) + "…");
      await new Promise((r) => setTimeout(r, 30));
      const raw = bytesToLatin1(await readBytes(f));
      const p = kind === "bw" || kind === "greek" ? parseBw(raw, rows)
        : kind === "hebrew" ? parseHebrew(raw, rows)
        : kind === "ksiega" ? parseKsiega(raw, rows, singleBook.trim() || undefined)
        : parseApokryf(raw, bookBw.trim());
      merged.verses.push(...p.verses); merged.notes.push(...p.notes); merged.newBooks.push(...p.newBooks);
      merged.problems.push(...p.problems); merged.info.push(...p.info);
    }
    if (!merged.verses.length) { setMsg("Nie znaleziono żadnych wersetów."); setWarn(merged.problems); return null; }
    setWarn(merged.problems);
    const pkg = buildPackage(kind, merged, { code: code.trim(), name: name.trim(), lang, license, privateText: priv, bookBw: bookBw.trim(), bookShort: bookShort.trim(), bookName: bookName.trim() });
    return { pkg, parsed: merged };
  }

  async function run(mode: "install" | "save") {
    if (busy) return;
    setBusy(true);
    try {
      const r = await build();
      if (!r) return;
      if (mode === "save") {
        const path = await savePackageFile(r.pkg);
        setMsg(path ? `Zapisano paczkę: ${path} (${r.pkg.verses.length} wersetów).` : "Anulowano.");
      } else {
        await installPkg(db, r.pkg, (m) => setMsg(m));
        onInstalled(r.pkg.translation.code, r.pkg.translation.name, r.pkg.verses.length);
        setMsg(`Zainstalowano: ${r.pkg.translation.name} (${r.pkg.verses.length} wersetów).`);
      }
    } catch (e) {
      setMsg("Błąd: " + String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal pkgmaker" onClick={(e) => e.stopPropagation()}>
        <h3>Stwórz paczkę z pliku RTF</h3>
        <div className="pmrow">
          <button onClick={choose} disabled={busy}>Wybierz plik(i) RTF…</button>
          <span className="muted small">{files.length ? files.map(pretty).join(", ") : "nie wybrano"}</span>
        </div>
        <label>Rodzaj pliku
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="">— wybierz —</option>
            {Object.entries(KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        {kind && <div className="small muted">{KIND_HINTS[kind]}</div>}
        <div className="pmgrid">
          <label>Skrót<input value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <label>Język
            <select value={lang} onChange={(e) => setLang(e.target.value)}>
              {["pl", "en", "la", "de", "it", "es", "fr", "pt", "ru", "cs", "grc", "he"].map((l) => <option key={l}>{l}</option>)}
            </select>
          </label>
        </div>
        <label>Nazwa przekładu<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Licencja / źródło<input value={license} onChange={(e) => setLicense(e.target.value)} placeholder="np. domena publiczna" /></label>
        <label className="pmcheck"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Przekład prywatny (nie dołączać do instalatora)</label>
        {kind === "apokryf" && (
          <div className="pmgrid">
            <label>Kod księgi<input value={bookBw} onChange={(e) => setBookBw(e.target.value)} placeholder="NaM" /></label>
            <label>Skrót w programie<input value={bookShort} onChange={(e) => setBookShort(e.target.value)} /></label>
            <label className="wide">Nazwa dzieła<input value={bookName} onChange={(e) => setBookName(e.target.value)} /></label>
          </div>
        )}
        {kind === "ksiega" && (
          <label>Plik zawiera jedną księgę – jej kod (zostaw puste, gdy to cały Tanach)
            <input value={singleBook} onChange={(e) => setSingleBook(e.target.value)} placeholder="Gen" />
          </label>
        )}
        {msg && <div className="pmmsg">{msg}</div>}
        {warn.length > 0 && <div className="pmwarn small muted">{warn.slice(0, 8).map((w, i) => <div key={i}>⚠ {w}</div>)}{warn.length > 8 && <div>…i {warn.length - 8} więcej</div>}</div>}
        <div className="pmbtns">
          <button className="bigbtn" onClick={() => run("install")} disabled={busy}>Utwórz i zainstaluj</button>
          <button onClick={() => run("save")} disabled={busy}>Zapisz jako .scrmod…</button>
          <button onClick={onClose}>Zamknij</button>
        </div>
      </div>
    </div>
  );
}
