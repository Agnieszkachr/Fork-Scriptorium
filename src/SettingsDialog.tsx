import { useEffect, useState } from "react";
import FontPicker from "./FontPicker";
import {
  DEFAULTS, FONT_SUGGESTIONS, PANEL_LABELS, SCRIPT_LABELS, THEME_LABELS,
  type PanelKey, type Script, type Settings, type Theme,
} from "./settings";

const SCRIPTS: Script[] = ["lat", "grc", "he"];
const PANELS: PanelKey[] = ["search", "analysis"];
const SAMPLE: Record<Script, string> = {
  lat: "Na początku Bóg stworzył niebo i ziemię.",
  grc: "Ἐν ἀρχῇ ἦν ὁ λόγος, καὶ ὁ λόγος ἦν πρὸς τὸν θεόν.",
  he: "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ",
};

type Props = {
  settings: Settings;
  onChange: (s: Settings) => void;
  onClose: () => void;
  cssFont: (s: Script, family: string) => string;
};

export default function SettingsDialog({ settings, onChange, onClose, cssFont }: Props) {
  const [section, setSection] = useState<"look">("look");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const setDisplay = (sc: Script, patch: Partial<Settings["display"][Script]>) =>
    onChange({ ...settings, display: { ...settings.display, [sc]: { ...settings.display[sc], ...patch } } });
  const setExport = (sc: Script, patch: Partial<Settings["exportFonts"][Script]>) =>
    onChange({ ...settings, exportFonts: { ...settings.exportFonts, [sc]: { ...settings.exportFonts[sc], ...patch } } });

  const setPanel = (k: PanelKey, patch: Partial<Settings["panels"][PanelKey]>) =>
    onChange({ ...settings, panels: { ...settings.panels, [k]: { ...settings.panels[k], ...patch } } });

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Ustawienia">
        <div className="modal-head">
          <strong>Ustawienia</strong>
          <button className="btn" onClick={onClose} aria-label="Zamknij">✕</button>
        </div>
        <div className="modal-body">
          <nav className="modal-nav">
            <button className={`navitem ${section === "look" ? "on" : ""}`} onClick={() => setSection("look")}>Wygląd</button>
          </nav>
          <div className="modal-content">
            <h3>Motyw</h3>
            <p>
              <select
                className="btn"
                value={settings.theme}
                onChange={(e) => onChange({ ...settings, theme: e.target.value as Theme })}
                aria-label="Motyw programu"
              >
                {(Object.keys(THEME_LABELS) as Theme[]).map((k) => (
                  <option key={k} value={k}>{THEME_LABELS[k]}</option>
                ))}
              </select>
            </p>
            <h3>Czcionki w oknie tekstu</h3>
            <table className="settings-table">
              <thead><tr><th>Pismo</th><th>Czcionka</th><th>Rozmiar</th><th>Kolor</th></tr></thead>
              <tbody>
                {SCRIPTS.map((sc) => (
                  <tr key={sc}>
                    <td>{SCRIPT_LABELS[sc]}</td>
                    <td>
                      <FontPicker value={settings.display[sc].family} preferred={FONT_SUGGESTIONS[sc]}
                        onChange={(v) => setDisplay(sc, { family: v })} />
                    </td>
                    <td>
                      <input type="number" min={8} max={72} value={settings.display[sc].size}
                        onChange={(e) => setDisplay(sc, { size: Math.max(8, Math.min(72, Number(e.target.value) || 8)) })} />
                    </td>
                    <td>
                      <input type="color" value={settings.display[sc].color}
                        onChange={(e) => setDisplay(sc, { color: e.target.value })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Nazwę czcionki wybierzesz z listy (przycisk ▾) albo wpiszesz ręcznie
              (kilka nazw oddziel przecinkami – użyta zostanie pierwsza dostępna).
            </p>

            <div className="preview">
              {SCRIPTS.map((sc) => (
                <div
                  key={sc}
                  dir={sc === "he" ? "rtl" : "ltr"}
                  style={{
                    fontFamily: cssFont(sc, settings.display[sc].family),
                    fontSize: settings.display[sc].size,
                    color: settings.display[sc].color,
                  }}
                >
                  {SAMPLE[sc]}
                </div>
              ))}
            </div>

            <h3>Okna wyszukiwania i analizy</h3>
            <table className="settings-table">
              <thead><tr><th>Okno</th><th>Czcionka</th><th>Rozmiar</th></tr></thead>
              <tbody>
                {PANELS.map((k) => (
                  <tr key={k}>
                    <td>{PANEL_LABELS[k]}</td>
                    <td>
                      <FontPicker value={settings.panels[k].family} preferred={FONT_SUGGESTIONS.lat}
                        onChange={(v) => setPanel(k, { family: v })} />
                    </td>
                    <td>
                      <input type="number" min={9} max={40} value={settings.panels[k].size}
                        onChange={(e) => setPanel(k, { size: Math.max(9, Math.min(40, Number(e.target.value) || 9)) })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Rozmiar dotyczy tekstu opisowego (znaczenia, morfologia, lista trafień). Hebrajski i grecki w tych oknach
              używają czcionek wybranych wyżej i skalują się razem z rozmiarem okna.
            </p>

            <h3>Czcionki do eksportu</h3>
            <table className="settings-table">
              <thead><tr><th>Pismo</th><th>Czcionka</th><th>Rozmiar (pt)</th></tr></thead>
              <tbody>
                {SCRIPTS.map((sc) => (
                  <tr key={sc}>
                    <td>{SCRIPT_LABELS[sc]}</td>
                    <td>
                      <FontPicker value={settings.exportFonts[sc].family} preferred={FONT_SUGGESTIONS[sc]}
                        onChange={(v) => setExport(sc, { family: v })} />
                    </td>
                    <td>
                      <input type="number" min={6} max={72} value={settings.exportFonts[sc].size}
                        onChange={(e) => setExport(sc, { size: Math.max(6, Math.min(72, Number(e.target.value) || 6)) })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Eksport będzie zawsze w standardzie <strong>Unicode (UTF-8)</strong>: tekst grecki i hebrajski zapisywany
              jest jako zwykłe znaki Unicode, a nie w dawnych czcionkach z własnym kodowaniem (typu Bwhebb). Dzięki temu
              plik otworzy się poprawnie w Wordzie i innych programach. Sam eksport dodamy w osobnym kroku – te ustawienia
              zostaną wtedy użyte.
            </p>

            <div className="modal-foot">
              <button className="btn" onClick={() => onChange(DEFAULTS)}>Przywróć domyślne</button>
              <button className="btn on" onClick={onClose}>Gotowe</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
