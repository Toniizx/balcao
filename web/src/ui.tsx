import { useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "./auth";
import { useT, type Lang } from "./i18n";

export function Shell({ title, subtitle, links, children }: {
  title: string;
  subtitle?: string;
  links: { to: string; label: string; end?: boolean }[];
  children: ReactNode;
}) {
  const { t, lang, setLang } = useT();
  const { signOut } = useAuth();
  return (
    <div className="app">
      <nav className="side" aria-label="Menu">
        <div className="brand">{t("appName")}</div>
        <div className="who"><b>{title}</b>{subtitle}</div>
        <div className="nav">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}>{l.label}</NavLink>
          ))}
        </div>
        <div className="foot">
          <select aria-label={t("language")} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            <option value="pt-BR">Português</option>
            <option value="en">English</option>
          </select>
          <button onClick={() => void signOut()}>{t("signOut")}</button>
        </div>
      </nav>
      <main>
        <div className="row mobile-only" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <b>{title}</b>
          <div className="row">
            <select aria-label={t("language")} value={lang} onChange={(e) => setLang(e.target.value as Lang)} style={{ width: "auto", minHeight: 36, padding: "4px 8px" }}>
              <option value="pt-BR">PT</option>
              <option value="en">EN</option>
            </select>
            <button className="btn sm ghost" onClick={() => void signOut()}>{t("signOut")}</button>
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}

export function Header({ title, lede, action }: { title: string; lede?: string; action?: ReactNode }) {
  return (
    <header className="top">
      <div>
        <h1>{title}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {action}
    </header>
  );
}

export function Meter({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
  return (
    <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={value}>
      <i className={pct < 20 ? "low" : ""} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function WaChip({ status }: { status: string }) {
  const { t } = useT();
  const map: Record<string, [string, string]> = {
    connected: [t("waConnected"), "okc"],
    connecting: [t("waConnecting"), ""],
    qr: [t("waQr"), ""],
    disconnected: [t("waDisconnected"), "hot"],
  };
  const [label, cls] = map[status] ?? map.disconnected;
  return <span className={`chip ${cls}`}>{label}</span>;
}

export function CopyButton({ text }: { text: string }) {
  const { t } = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn sm ghost"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          // navegador recusou: o texto continua visível para copiar à mão
        }
      }}
    >
      {done ? t("copied") : t("copy")}
    </button>
  );
}

export function Loading() {
  const { t } = useT();
  return <p className="small" style={{ padding: 24 }}>{t("loading")}</p>;
}
