import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { useT, type Lang } from "./i18n";
import { num, day } from "./lib";

// Ícones de traço simples (24×24), no mesmo estilo em todo o app.
const ICONS = {
  home: "M3.5 10.5 12 3.5l8.5 7V19a1.5 1.5 0 0 1-1.5 1.5h-4.5v-6h-5v6H5A1.5 1.5 0 0 1 3.5 19z",
  chat: "M20.5 11.5a8 8 0 0 1-11.7 7.1L4 19.8l1.3-4.4a8 8 0 1 1 15.2-3.9zM8.5 10.5h7M8.5 13.5h4.5",
  spark: "M12 3.5l1.9 5 5.1 1.9-5.1 1.9-1.9 5-1.9-5L5 10.4l5.1-1.9zM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z",
  receipt: "M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4zM9 8h6M9 11.5h6M9 15h3.5",
  grid: "M4 4h6.5v7.5H4zM13.5 4H20v4.5h-6.5zM13.5 11.5H20V20h-6.5zM4 14.5h6.5V20H4z",
  store: "M4.5 10.5V20h15v-9.5M3 4h18l-.8 4.2a2.6 2.6 0 0 1-5.1.3 2.6 2.6 0 0 1-5.2 0 2.6 2.6 0 0 1-5.1-.3zM10 20v-5h4v5",
  layers: "M12 3.5 3 8.5l9 5 9-5zM3 12.5l9 5 9-5M3 16.5l9 5 9-5",
  out: "M14.5 4H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3.5M10 16.5 14.5 12 10 7.5M14.5 12H3.5",
  sun: "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4",
  moon: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z",
  inbox: "M3.5 13.5 6.2 5h11.6l2.7 8.5V19a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 19zM3.5 13.5h5l1.5 2.5h4l1.5-2.5h5",
  chart: "M4 20h16M7 16.5v-5M12 16.5V7M17 16.5v-8.5",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.7c2 .6 3.2 2.4 3.5 5.3",
  calendar: "M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM4 10h16M8.5 3v4M15.5 3v4",
  bot: "M12 3.5v3M7 6.5h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM9 11.5v1.5M15 11.5v1.5M9.5 16h5",
  star: "M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z",
  plus: "M12 5v14M5 12h14",
  left: "M14.5 6l-6 6 6 6",
  right: "M9.5 6l6 6-6 6",
  x: "M6 6l12 12M18 6 6 18",
  phone: "M5 4h3.5l1.5 4-2 1.3a11 11 0 0 0 6.7 6.7L16 14l4 1.5V19a1.5 1.5 0 0 1-1.6 1.5A16 16 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4z",
  bell: "M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  refresh: "M20 11.5A8 8 0 1 0 17.7 17M20 5v6.5h-6.5",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

// A campainha de balcão, símbolo do app.
export function BellMark({ size = 40 }: { size?: number }) {
  // ids únicos: com dois sinos na página, o gradiente não pode vir de um que está escondido
  const id = useId().replace(/:/g, "");
  const dome = `bd${id}`;
  const base = `bb${id}`;
  return (
    <svg className="bell" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={dome} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe6a8" />
          <stop offset=".55" stopColor="#f2b443" />
          <stop offset="1" stopColor="#b9771f" />
        </linearGradient>
        <linearGradient id={base} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5b6774" />
          <stop offset="1" stopColor="#262d35" />
        </linearGradient>
      </defs>
      <rect x="29.5" y="12" width="5" height="10" rx="1.5" fill="#b9771f" />
      <ellipse cx="32" cy="11.5" rx="7.5" ry="3.8" fill={`url(#${dome})`} />
      <path d="M10 46C10 30.5 19.8 20.5 32 20.5S54 30.5 54 46z" fill={`url(#${dome})`} />
      <path d="M17.5 40.5c.9-6.6 5-11.6 11-14" fill="none" stroke="#fff6dc" strokeOpacity=".8" strokeWidth="3" strokeLinecap="round" />
      <rect x="8" y="43" width="48" height="3.6" rx="1.8" fill="#a8681a" />
      <rect x="5" y="46" width="54" height="8.5" rx="4.25" fill={`url(#${base})`} />
      <rect x="9" y="47" width="46" height="1.6" rx=".8" fill="#fff" fillOpacity=".28" />
    </svg>
  );
}

export function Brand() {
  const { t } = useT();
  return (
    <div className="brand">
      <span className="mark"><BellMark size={32} /></span>
      <span>{t("appName")}</span>
    </div>
  );
}

// Toldo listrado de loja.
export function Awning() {
  return <div className="awning" aria-hidden="true" />;
}

type Theme = "dark" | "light";
const THEME_KEY = "balcao-theme";

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === "light" ? "light" : "dark"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#eef3f6" : "#070b10");
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // navegador sem armazenamento: o tema vale só nesta visita
    }
  }, [theme]);
  return { theme, toggle: () => setTheme((v) => (v === "dark" ? "light" : "dark")) };
}

// Idioma e tema claro/escuro.
export function Prefs({ compact }: { compact?: boolean }) {
  const { t, lang, setLang } = useT();
  const { theme, toggle } = useTheme();
  return (
    <div className="prefs">
      <label className="lang">
        <Icon name="globe" size={18} />
        <select aria-label={t("language")} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          <option value="pt-BR">{compact ? "PT" : "Português"}</option>
          <option value="en">{compact ? "EN" : "English"}</option>
        </select>
      </label>
      <button type="button" className="iconbtn" onClick={toggle} aria-label={theme === "dark" ? t("themeLight") : t("themeDark")} title={theme === "dark" ? t("themeLight") : t("themeDark")}>
        <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
      </button>
    </div>
  );
}

export function Shell({ title, subtitle, links, children }: {
  title: string;
  subtitle?: string;
  links: { to: string; label: string; icon: IconName; end?: boolean }[];
  children: ReactNode;
}) {
  const { t } = useT();
  const { signOut } = useAuth();
  const initial = title.trim().charAt(0).toUpperCase() || "B";
  const { pathname } = useLocation();
  const navRef = useRef<HTMLDivElement>(null);
  // No celular o menu de baixo rola para o lado: mantém o item aberto à vista.
  useEffect(() => {
    const nav = navRef.current;
    const a = nav?.querySelector<HTMLElement>("a.active");
    if (!nav || !a || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft = a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2;
  }, [pathname]);
  return (
    <div className="app">
      <nav className="side" aria-label="Menu">
        <Awning />
        <Brand />
        <div className="who">
          <span className="av" aria-hidden="true">{initial}</span>
          <span><b>{title}</b>{subtitle && <small>{subtitle}</small>}</span>
        </div>
        <div className="nav" ref={navRef}>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}>
              <Icon name={l.icon} />
              <span>{l.label}</span>
            </NavLink>
          ))}
        </div>
        <div className="foot">
          <Prefs />
          <button type="button" className="out" onClick={() => void signOut()}>
            <Icon name="out" size={18} />{t("signOut")}
          </button>
        </div>
      </nav>
      <main>
        <div className="mtop mobile-only">
          <div className="row">
            <span className="mark"><BellMark size={28} /></span>
            <b>{title}</b>
          </div>
          <div className="row">
            <Prefs compact />
            <button type="button" className="iconbtn" onClick={() => void signOut()} aria-label={t("signOut")} title={t("signOut")}>
              <Icon name="out" size={18} />
            </button>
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

// Os créditos da loja, com cara de comanda de balcão.
export function CreditsTicket({ total, planTotal, extra, periodEnd, replies, plan, children }: {
  total: number;
  planTotal: number;
  extra: number;
  periodEnd: string;
  replies: number;
  plan?: string | null;
  children?: ReactNode;
}) {
  const { t, lang } = useT();
  return (
    <div className="ticket">
      <div>
        <div className="eyebrow"><span>{t("credits")}</span>{plan && <span>{plan}</span>}</div>
        <div className="big">{num(total, lang)}</div>
        <p className="small" style={{ margin: "8px 0 14px" }}>
          {t("creditsLeft")} · {t("creditsOf", { total: num(planTotal, lang) })}
          {extra > 0 && ` · ${t("plusExtra", { n: num(extra, lang) })}`}
        </p>
        {planTotal > 0 && <Meter value={total} total={planTotal} />}
      </div>
      <div>
        <dl className="receipt">
          <div><dt>{t("renews")}</dt><dd>{day(periodEnd, lang)}</dd></div>
          <div><dt>{t("periodReplies")}</dt><dd>{num(replies, lang)}</dd></div>
        </dl>
        {children}
      </div>
    </div>
  );
}

export function WaChip({ status }: { status: string }) {
  const { t } = useT();
  const map: Record<string, [string, string]> = {
    connected: [t("waConnected"), "okc"],
    connecting: [t("waConnecting"), "wait"],
    qr: [t("waQr"), "wait"],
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

// Painel que desliza por cima da página (formulário de contato, horário...). Usa <dialog>:
// o navegador cuida do foco, do Esc e de bloquear o fundo.
export function Drawer({ open, title, onClose, children, wide }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const { t } = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`drawer${wide ? " wide" : ""}`}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // clique fora do painel
      }}
    >
      {open && (
        <div className="dbody">
          <div className="dhead">
            <h2>{title}</h2>
            <button type="button" className="iconbtn" onClick={onClose} aria-label={t("close")} title={t("close")}>
              <Icon name="x" size={18} />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

// Estrelas de 0 a 5 (aceita meia estrela, ex.: 4,6).
export function Stars({ value, size = 18 }: { value: number; size?: number }) {
  const { t, lang } = useT();
  const v = Math.max(0, Math.min(5, value));
  return (
    <span className="stars" role="img" aria-label={t("starsOf5", { n: v.toLocaleString(lang, { maximumFractionDigits: 1 }) })}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className="star" style={{ width: size, height: size }}>
          <Icon name="star" size={size} />
          <span className="fill" style={{ width: `${Math.max(0, Math.min(1, v - i)) * 100}%` }}>
            <Icon name="star" size={size} />
          </span>
        </span>
      ))}
    </span>
  );
}

// Abas simples (botões com aria-pressed).
export function Tabs<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Loading() {
  const { t } = useT();
  return (
    <p className="loading" role="status">
      <span className="spin" aria-hidden="true" />{t("loading")}
    </p>
  );
}
