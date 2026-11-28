import { useRef } from "react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import type { ImperativePanelHandle } from "react-resizable-panels";
import "./App.css";

function togglePanel(ref: React.RefObject<ImperativePanelHandle | null>) {
  const p = ref.current;
  if (!p) return;
  if (p.isCollapsed()) p.expand();
  else p.collapse();
}

export default function App() {
  const searchRef = useRef<ImperativePanelHandle>(null);
  const analysisRef = useRef<ImperativePanelHandle>(null);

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
            <button className="btn">‹</button>
            <button className="btn wide">Rdz (Genesis)</button>
            <button className="btn">1</button>
            <button className="btn">1</button>
            <button className="btn">›</button>
          </div>
          <div className="group">
            <button className="btn">Cały rozdział</button>
            <button className="btn on">Werset</button>
            <button className="btn">Równolegle</button>
          </div>
          <div className="group">
            <button className="btn" onClick={() => togglePanel(searchRef)}>
              Panel wyszukiwania
            </button>
            <button className="btn" onClick={() => togglePanel(analysisRef)}>
              Panel analizy
            </button>
          </div>
        </div>
      </div>

      <PanelGroup direction="horizontal" autoSaveId="layout-main" className="workspace">
        <Panel
          ref={searchRef}
          defaultSize={22}
          minSize={15}
          collapsible
          collapsedSize={0}
        >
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
            <h2>Tekst biblijny</h2>
            <div className="panel-body">
              <p className="muted">Tu będzie wyświetlany tekst (rozdział, werset, układ równoległy).</p>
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
        >
          <section className="panel">
            <h2>Analiza morfologiczna</h2>
            <div className="panel-body">
              <p className="muted">Po kliknięciu słowa pojawi się tu jego analiza.</p>
            </div>
          </section>
        </Panel>
      </PanelGroup>

      <div className="statusbar">
        <span className="on">BT</span>
        <span>BG</span>
        <span>KJV</span>
        <span>WTT</span>
        <span>SBLGNT</span>
      </div>
    </div>
  );
}