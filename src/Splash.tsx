// Okienko powitalne Scriptorium: pokazuje się na starcie, znika po wczytaniu bazy (nie krócej niż MIN_MS).
export const APP_NAME = "Scriptorium";
export const APP_TAGLINE = "Pracownia studiów nad Pismem Świętym";
export const APP_VERSION = "0.1.4";
export const APP_AUTHOR = "ks. Marcin Januszkiewicz";

type Props = { fading: boolean; onSkip: () => void };

export default function Splash({ fading, onSkip }: Props) {
  return (
    <div className={`splash ${fading ? "out" : ""}`} onClick={onSkip} role="presentation">
      <div className="splash-card">
        <img className="splash-img" src="/splash.png" alt={APP_NAME} draggable={false} />
        <div className="splash-bar"><span /></div>
        <p className="splash-ver">wersja {APP_VERSION}</p>
      </div>
      <div className="splash-author"> {APP_AUTHOR}</div>
    </div>
  );
}
