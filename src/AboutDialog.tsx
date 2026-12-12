import { useCallback, useEffect, useState } from "react";
import type Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import { removeDict } from "./modules";

const APP_NAME = "Scriptorium";
const APP_VERSION = "0.2.0";   // przy zmianie wersji w tauri.conf.json zmień też tutaj

type Tr = { code: string; name: string; license: string | null; private: number };
type Dict = {
  code: string; name: string; license: string | null; credit: string | null; url: string | null;
  restricted: number; note: string | null; user?: number | null; n: number;
};
type Comm = { code: string; name: string; license: string | null; credit: string | null; url: string | null; n: number };
type Credit = { name: string; license: string; url: string };

type Props = {
  db: Database;
  focusDict?: string | null;     // słownik, którego licencję trzeba uzupełnić (po dodaniu z pliku)
  onClose: () => void;
  onDictsChanged: () => void;
};

export default function AboutDialog({ db, focusDict, onClose, onDictsChanged }: Props) {
  const [wipe, setWipe] = useState(false);
  const [wipeErr, setWipeErr] = useState("");
  async function wipeAll() {
    try {
      try { localStorage.clear(); } catch { /* ignoruj */ }
      await db.close(); // bez argumentu zamyka wszystkie połączenia z bazą
      await invoke("delete_app_data");
    } catch (e) {
      setWipeErr(String(e));
    }
  }
  const [trs, setTrs] = useState<Tr[]>([]);
  const [dicts, setDicts] = useState<Dict[]>([]);
  const [comms, setComms] = useState<Comm[]>([]);
  const [credits, setCredits] = useState<Credit[]>([]);
  const [edit, setEdit] = useState<string | null>(focusDict ?? null);
  const [form, setForm] = useState({ license: "", credit: "", url: "" });
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try { setTrs(await db.select<Tr[]>("SELECT code, name, license, private FROM translations ORDER BY id")); } catch { setTrs([]); }
    try {
      setDicts(await db.select<Dict[]>(
        `SELECT d.*, (SELECT COUNT(*) FROM dict_entries e WHERE e.dict = d.code) AS n FROM dicts d ORDER BY d.ord`));
    } catch { setDicts([]); }
    try {
      setComms(await db.select<Comm[]>(
        `SELECT s.code, s.name, s.license, s.credit, s.url, (SELECT COUNT(*) FROM comments c WHERE c.cset = s.code) AS n
         FROM comm_sets s ORDER BY s.ord`));
    } catch { setComms([]); }
    try { setCredits(await db.select<Credit[]>("SELECT name, license, url FROM credits")); } catch { setCredits([]); }
  }, [db]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // otwarcie formularza licencji (z przycisku albo od razu po dodaniu słownika)
  useEffect(() => {
    if (!edit) return;
    const d = dicts.find((x) => x.code === edit);
    if (d) setForm({ license: d.license ?? "", credit: d.credit ?? "", url: d.url ?? "" });
  }, [edit, dicts]);

  async function save() {
    if (!edit) return;
    await db.execute("UPDATE dicts SET license = $1, credit = $2, url = $3 WHERE code = $4",
      [form.license.trim(), form.credit.trim(), form.url.trim(), edit]);
    setEdit(null);
    setMsg("Zapisano licencję słownika.");
    await load();
    onDictsChanged();
  }

  async function del(code: string) {
    await removeDict(db, code);
    setConfirmDel(null);
    setEdit(null);
    await load();
    onDictsChanged();
  }

  const others = credits.filter((c) => !c.name.startsWith("Słownik:") && !c.name.startsWith("Komentarze:"));

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal about" role="dialog" aria-label="O programie">
        <div className="modal-head">
          <strong>O programie</strong>
          <button className="btn" onClick={onClose}>Zamknij</button>
        </div>
        <div className="about-body">
          <h2 className="about-title">{APP_NAME} <span className="muted">wersja {APP_VERSION}</span></h2>
          <p>
            Program do studiowania Biblii w językach oryginalnych i przekładach.<br />
            Autor programu: <strong>ks. Marcin Januszkiewicz</strong>, diecezja świdnicka.
          </p>
          {msg && <p className="about-ok">{msg}</p>}

          <h3>Przekłady</h3>
          <table className="lic">
            <tbody>
              {trs.map((t) => (
                <tr key={t.code}>
                  <td className="lic-name"><strong>{t.code}</strong> – {t.name}</td>
                  <td>{t.license || <span className="muted">brak informacji o licencji</span>}{t.private ? <span className="dwarn"> ⚠ tylko do użytku własnego</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Słowniki</h3>
          {dicts.length === 0 && <p className="muted small">Brak słowników w bazie.</p>}
          <table className="lic">
            <tbody>
              {dicts.map((d) => (
                <tr key={d.code} className={edit === d.code ? "editing" : ""}>
                  <td className="lic-name">
                    <strong>{d.name}</strong> <span className="muted">({d.n} haseł)</span>
                    {d.user ? <span className="lic-tag">dodany przez użytkownika</span> : null}
                  </td>
                  <td>
                    {edit === d.code ? (
                      <div className="licform">
                        <label>Licencja
                          <textarea rows={2} value={form.license} onChange={(e) => setForm({ ...form, license: e.target.value })}
                            placeholder="np. CC BY 4.0, domena publiczna, za zgodą wydawcy…" autoFocus />
                        </label>
                        <label>Autorzy / źródło
                          <input value={form.credit} onChange={(e) => setForm({ ...form, credit: e.target.value })} placeholder="kto jest autorem słownika" />
                        </label>
                        <label>Adres strony
                          <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…" />
                        </label>
                        <div className="licbtns">
                          <button className="btn on" onClick={save}>Zapisz</button>
                          <button className="btn" onClick={() => setEdit(null)}>Anuluj</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div>{d.license || <span className="muted">brak informacji o licencji</span>}
                          {d.restricted ? <span className="dwarn"> ⚠ ograniczona licencja</span> : null}</div>
                        {d.credit && <div className="muted small">{d.credit}</div>}
                        {d.url && <div className="muted small">{d.url}</div>}
                        {d.note && <div className="muted small">{d.note}</div>}
                        <div className="licbtns">
                          <button className="linkbtn" onClick={() => { setMsg(""); setEdit(d.code); }}>Edytuj licencję</button>
                          {d.user ? (
                            confirmDel === d.code ? (
                              <>
                                <span className="small">Usunąć słownik?</span>
                                <button className="linkbtn danger" onClick={() => del(d.code)}>Tak, usuń</button>
                                <button className="linkbtn" onClick={() => setConfirmDel(null)}>Nie</button>
                              </>
                            ) : (
                              <button className="linkbtn" onClick={() => setConfirmDel(d.code)}>Usuń słownik</button>
                            )
                          ) : null}
                        </div>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {comms.length > 0 && (
            <>
              <h3>Komentarze</h3>
              <table className="lic">
                <tbody>
                  {comms.map((c) => (
                    <tr key={c.code}>
                      <td className="lic-name"><strong>{c.name}</strong> <span className="muted">({c.n} wpisów)</span></td>
                      <td>
                        <div>{c.license}</div>
                        {c.credit && <div className="muted small">{c.credit}</div>}
                        {c.url && <div className="muted small">{c.url}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {others.length > 0 && (
            <>
              <h3>Dane i narzędzia</h3>
              <table className="lic">
                <tbody>
                  {others.map((c, i) => (
                    <tr key={i}>
                      <td className="lic-name"><strong>{c.name}</strong></td>
                      <td>
                        <div>{c.license}</div>
                        {c.url && <div className="muted small">{c.url}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          <h3>Zgody i podziękowania</h3>
          <p className="small">
            Biblia Tysiąclecia (wyd. IV) jest używana za zgodą wydawcy – Pallottinum. Teksty biblijne w domenie
            publicznej (Wujek, Gdańska, Cylkow, Wulgata) pochodzą z publicznie dostępnych źródeł. Dziękuję twórcom
            projektów Open Scriptures, MorphGNT, STEPBible (Tyndale House), CenterBLC i wszystkim, którzy udostępnili
            swoje dane na wolnych licencjach.
          </p>

          <h3>Usuwanie danych programu</h3>
          <p className="small">
            Odinstalowanie programu nie usuwa Twojej bazy (teksty, słowniki, doinstalowane paczki) ani ustawień.
            Jeśli rezygnujesz z programu na stałe, możesz je usunąć poniżej, a potem odinstalować program. Po
            usunięciu danych program zamknie się; przy ponownym uruchomieniu zacznie od czystej bazy.
          </p>
          {!wipe ? (
            <button className="btn" onClick={() => setWipe(true)}>Usuń wszystkie dane programu…</button>
          ) : (
            <div className="dwarn">
              <p><strong>Tego nie można cofnąć.</strong> Zostaną usunięte baza, wszystkie doinstalowane przekłady i słowniki oraz ustawienia.</p>
              <button className="btn" onClick={wipeAll}>Tak, usuń i zamknij program</button>{" "}
              <button className="btn" onClick={() => setWipe(false)}>Anuluj</button>
              {wipeErr && <p className="error">{wipeErr}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
