import { useEffect, useRef, useState } from "react";
import { listFonts } from "./settings";

type Props = {
  value: string;
  onChange: (v: string) => void;
  preferred?: string[]; // czcionki polecane do danego pisma – pokazywane na początku, jeśli są zainstalowane
};

// Pole tekstowe + przycisk ▾ z pełną listą czcionek zainstalowanych w systemie
export default function FontPicker({ value, onChange, preferred = [] }: Props) {
  const [open, setOpen] = useState(false);
  const [fonts, setFonts] = useState<string[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = () => {
    if (!open && !fonts) listFonts().then(setFonts);
    setOpen((v) => !v);
  };

  const rec = (fonts ?? []).filter((f) => preferred.includes(f));
  const rest = (fonts ?? []).filter((f) => !preferred.includes(f));
  const item = (f: string) => (
    <button key={f} className="fontitem" style={{ fontFamily: `"${f}", sans-serif` }}
      onClick={() => { onChange(f); setOpen(false); }}>
      {f}
    </button>
  );

  return (
    <div className="fontpicker" ref={ref}>
      <input value={value} onChange={(e) => onChange(e.target.value)} />
      <button className="btn fontbtn" onClick={toggle} aria-label="Pokaż listę czcionek" title="Pokaż listę czcionek">▾</button>
      {open && (
        <div className="fontlist">
          {!fonts && <div className="muted small" style={{ padding: 8 }}>Wczytywanie listy czcionek…</div>}
          {fonts && fonts.length === 0 && <div className="muted small" style={{ padding: 8 }}>Nie udało się odczytać listy – wpisz nazwę ręcznie.</div>}
          {rec.length > 0 && <div className="fonthead">Polecane do tego pisma</div>}
          {rec.map(item)}
          {rec.length > 0 && rest.length > 0 && <div className="fonthead">Wszystkie</div>}
          {rest.map(item)}
        </div>
      )}
    </div>
  );
}
