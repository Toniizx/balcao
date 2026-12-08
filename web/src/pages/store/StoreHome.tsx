import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  APPOINTMENT_COLUMNS,
  addDays,
  dateIn,
  dayLabel,
  money,
  num,
  phoneText,
  storeCurrency,
  supabase,
  timeIn,
  zoned,
  ymd,
  type Appointment,
  type Conversation,
  type DashboardData,
  type Store,
  type StoreOverview,
} from "../../lib";
import { useAuth } from "../../auth";
import { useT } from "../../i18n";
import { CreditsTicket, Header, Loading, Tabs } from "../../ui";
import { WhatsAppCard } from "../../WhatsAppCard";

// base: onde ficam as páginas da loja. preview: o admin está vendo o app de uma loja.
type StoreCtx = { store: Store | null; overview: StoreOverview | null; reload: () => Promise<void>; base: string; preview: boolean };
const Ctx = createContext<StoreCtx>({ store: null, overview: null, reload: async () => {}, base: "/app", preview: false });

export function StoreDataProvider({ children, storeId: forced, base = "/app" }: { children: ReactNode; storeId?: string; base?: string }) {
  const { storeId: own } = useAuth();
  const storeId = forced ?? own;
  const [store, setStore] = useState<Store | null>(null);
  const [overview, setOverview] = useState<StoreOverview | null>(null);
  const reload = useCallback(async () => {
    if (!storeId) return;
    const [s, o] = await Promise.all([
      supabase.from("stores").select("*").eq("id", storeId).single(),
      supabase.from("store_overview").select("*").eq("id", storeId).single(),
    ]);
    setStore(s.data as Store);
    setOverview(o.data as StoreOverview);
  }, [storeId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return <Ctx.Provider value={{ store, overview, reload, base, preview: !!forced }}>{children}</Ctx.Provider>;
}

export const useStoreData = () => useContext(Ctx);
export const hasModule = (overview: StoreOverview | null, m: string) => !!overview?.modules?.includes(m);

const PERIODS = ["7", "30", "90"] as const;
type Period = (typeof PERIODS)[number];

export default function StoreHome() {
  const { t, lang } = useT();
  const { store, overview, reload, base } = useStoreData();
  const [period, setPeriod] = useState<Period>("30");
  const [dash, setDash] = useState<DashboardData | null>(null);
  const [loadingDash, setLoadingDash] = useState(false);
  const [upcoming, setUpcoming] = useState<Appointment[]>([]);
  const [pending, setPending] = useState<Conversation[]>([]);

  useEffect(() => {
    if (!store) return;
    setLoadingDash(true);
    supabase.rpc("store_dashboard", { p_store: store.id, p_days: Number(period) }).then(({ data }) => {
      if (data) setDash(data as DashboardData);
      setLoadingDash(false);
    });
  }, [store, period]);

  useEffect(() => {
    if (!store) return;
    const now = new Date();
    supabase.from("appointments").select(APPOINTMENT_COLUMNS).eq("store_id", store.id).eq("status", "marcado")
      .gte("starts_at", now.toISOString()).lte("starts_at", new Date(now.getTime() + 7 * 86_400_000).toISOString())
      .order("starts_at").limit(6).then(({ data }) => setUpcoming((data as unknown as Appointment[]) ?? []));
    supabase.from("conversations").select("*, contacts(name, phone)").eq("store_id", store.id).eq("needs_owner", true)
      .order("last_message_at", { ascending: false }).limit(5).then(({ data }) => setPending((data as Conversation[]) ?? []));
  }, [store]);

  if (!store || !overview) return <Loading />;
  const total = store.credits_monthly + store.credits_extra;
  const planTotal = overview.monthly_credits ?? 0;
  const currency = storeCurrency(overview.currency, store.locale);
  const tz = store.timezone;

  async function toggleAi() {
    await supabase.rpc("update_store_settings", { p_store: store!.id, p_ai_knowledge: null, p_ai_enabled: !store!.ai_enabled });
    await reload();
  }

  const account = (
    <div className="grid2">
      <CreditsTicket total={total} planTotal={planTotal} extra={store.credits_extra} periodEnd={store.period_end} replies={overview.replies_this_period} plan={overview.plan_name}>
        <button className="switch" aria-pressed={store.ai_enabled} onClick={() => void toggleAi()}>
          <i />{store.ai_enabled ? t("aiOn") : t("aiOff")}
        </button>
        {!store.ai_enabled && <p className="small" style={{ margin: 0 }}>{t("aiOffHint")}</p>}
      </CreditsTicket>
      <WhatsAppCard storeId={store.id} />
    </div>
  );
  const waFirst = overview.whatsapp_status !== "connected";

  return (
    <>
      <Header title={t("navDashboard")} lede={t("dashLede")} action={
        <Tabs label={t("period")} value={period} onChange={setPeriod}
          options={PERIODS.map((p) => ({ id: p, label: t("lastNDays", { n: p }) }))} />
      } />
      <div className="stackv">
        {waFirst && account}
        {!dash ? <Loading /> : (
          <div className="stackv" style={{ opacity: loadingDash ? 0.55 : 1, transition: "opacity .2s" }}>
            <div className="dashtop">
              <div className="panel hero">
                <div className="l">{t("closedValue")}</div>
                <div className="hv">{money(dash.closed_value_cents, currency, lang)}</div>
                <p className="small" style={{ margin: "4px 0 0" }}>{t("closedValueHint", { n: num(dash.closed, lang) })}</p>
                <dl className="receipt" style={{ marginTop: 18 }}>
                  <div><dt>{t("openValue")}</dt><dd>{money(dash.open_value_cents, currency, lang)}</dd></div>
                  <div><dt>{t("conversion")}</dt><dd>{pct(dash.stages.fechado ?? 0, dash.new_leads, lang)}</dd></div>
                </dl>
              </div>
              <div className="kpis k2">
                <Kpi label={t("newLeads")} value={num(dash.new_leads, lang)} hint={t("inConversations", { n: num(dash.conversations, lang) })} />
                <Kpi label={t("appointmentsKpi")} value={num(dash.appointments, lang)}
                  hint={[t("byAiHint", { n: num(dash.appointments_by_ai, lang) }), dash.no_shows ? t("noShowsHint", { n: dash.no_shows }) : ""].filter(Boolean).join(" · ")} />
                <Kpi label={t("conversion")} value={pct(dash.stages.fechado ?? 0, dash.new_leads, lang)} hint={t("conversionHint")} />
                <Kpi label={t("aiRepliesKpi")} value={num(dash.ai_replies, lang)} hint={t("periodReplies")} />
              </div>
            </div>
            <div className="grid2 even">
              <Funnel dash={dash} />
              <Daily dash={dash} days={Number(period)} tz={tz} />
            </div>
          </div>
        )}
        <div className="grid2 even">
          <div className="panel">
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>{t("upcomingTitle")}</h2>
              <Link className="small" to={`${base}/agenda`}>{t("seeAgenda")}</Link>
            </div>
            {upcoming.length === 0 ? <p className="small" style={{ margin: 0 }}>{t("noUpcoming")}</p> : (
              <div className="alist">
                {upcoming.map((a) => (
                  <Link key={a.id} className="aitem" to={`${base}/agenda?d=${dateIn(a.starts_at, tz)}`}>
                    <span className="when">
                      <b>{timeIn(a.starts_at, tz)}</b>
                      <small>{dayLabel(dateIn(a.starts_at, tz), lang, { weekday: "short", day: "numeric" })}</small>
                    </span>
                    <span className="what">
                      <b>{a.title}</b>
                      {a.contacts && <small>{a.contacts.name || phoneText(a.contacts.phone)}</small>}
                    </span>
                    {a.created_by === "ia" && <span className="chip okc">{t("byAi")}</span>}
                  </Link>
                ))}
              </div>
            )}
          </div>
          <div className="panel">
            <h2>{t("needsYou")}</h2>
            {pending.length === 0 ? <p className="small" style={{ margin: 0 }}>{t("noConversations")}</p> : (
              <div className="stackv">
                {pending.map((c) => (
                  <Link key={c.id} to={`${base}/conversas?c=${c.id}`} className="panel item">
                    <b>{c.contacts?.name || (c.contacts ? phoneText(c.contacts.phone) : "—")}</b>
                    <div className="small">{c.handoff_reason || c.summary}</div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
        {!waFirst && (
          <>
            <h2 style={{ margin: "8px 0 0" }}>{t("accountTitle")}</h2>
            {account}
          </>
        )}
      </div>
    </>
  );
}

function pct(part: number, whole: number, lang: string) {
  if (!whole) return "—";
  return (part / whole).toLocaleString(lang, { style: "percent", maximumFractionDigits: 0 });
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="panel kpi">
      <div className="l">{label}</div>
      <div className="v">{value}</div>
      {hint && <div className="c">{hint}</div>}
    </div>
  );
}

// Funil: quantos contatos do período chegaram pelo menos até cada etapa (pela etapa em que estão agora).
function Funnel({ dash }: { dash: DashboardData }) {
  const { t, lang } = useT();
  const s = dash.stages;
  const won = s.fechado ?? 0;
  const booked = won + (s.agendado ?? 0);
  const talked = booked + (s.atendimento ?? 0);
  const all = dash.new_leads;
  const rows = [
    { label: t("funnel_all"), n: all },
    { label: t("funnel_talk"), n: talked },
    { label: t("funnel_booked"), n: booked },
    { label: t("funnel_won"), n: won },
  ];
  const max = Math.max(1, all);
  return (
    <div className="panel">
      <h2 style={{ marginBottom: 4 }}>{t("funnel")}</h2>
      <p className="small" style={{ margin: "0 0 16px" }}>{t("funnelLede")}</p>
      {all === 0 ? <p className="small">{t("noData")}</p> : (
        <div className="hbars">
          {rows.map((r) => {
            const share = pct(r.n, all, lang);
            return (
              <div key={r.label} className="hbar" tabIndex={0} aria-label={`${r.label}: ${num(r.n, lang)} (${share})`}>
                <span className="lab">{r.label}</span>
                <span className="track">
                  <i style={{ width: `${(r.n / max) * 100}%` }} />
                  <b>{num(r.n, lang)}</b>
                </span>
                <span className="tip" role="presentation"><b>{num(r.n, lang)}</b> {t("ofTotal", { p: share })}</span>
              </div>
            );
          })}
        </div>
      )}
      {(s.perdido ?? 0) > 0 && <p className="small" style={{ margin: "14px 0 0" }}>{t("lostCount", { n: num(s.perdido ?? 0, lang) })}</p>}
      {all > 0 && (
        <details className="tview">
          <summary>{t("seeTable")}</summary>
          <table>
            <thead><tr><th>{t("stage")}</th><th className="n">{t("countCol")}</th><th className="n">%</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.label}><td>{r.label}</td><td className="n">{num(r.n, lang)}</td><td className="n">{pct(r.n, all, lang)}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </div>
  );
}

// Colunas: novos contatos por dia, no fuso da loja. Dias sem contato aparecem com zero.
function Daily({ dash, days, tz }: { dash: DashboardData; days: number; tz: string }) {
  const { t, lang } = useT();
  const now = zoned(Date.now(), tz);
  const today = ymd(now.y, now.m, now.d);
  const byDay = new Map(dash.daily.map((r) => [r.d, r.n]));
  const series = Array.from({ length: days }, (_, i) => {
    const d = addDays(today, i - days + 1);
    return { d, n: byDay.get(d) ?? 0 };
  });
  const max = Math.max(...series.map((r) => r.n));
  const top = niceMax(max);
  const ticks = [top, top / 2, 0];
  const every = days <= 7 ? 1 : days <= 30 ? 5 : 15;
  return (
    <div className="panel">
      <h2 style={{ marginBottom: 16 }}>{t("leadsPerDay")}</h2>
      {max === 0 ? <p className="small">{t("noData")}</p> : (
        <div className="cols" style={{ ["--n" as string]: days }}>
          <div className="yax" aria-hidden="true">{ticks.map((v) => <span key={v}>{num(v, lang)}</span>)}</div>
          <div className="plot">
            {ticks.map((v) => <i key={v} className="gl" style={{ bottom: `${(v / top) * 100}%` }} aria-hidden="true" />)}
            {series.map((r, i) => {
              const label = dayLabel(r.d, lang, { day: "numeric", month: "short" });
              return (
                <div key={r.d} className={`col${i < days * 0.15 ? " first" : i >= days * 0.85 ? " last" : ""}`} tabIndex={0} aria-label={`${label}: ${num(r.n, lang)}`}>
                  <i style={{ height: `${(r.n / top) * 100}%` }} />
                  <span className="tip" role="presentation"><b>{num(r.n, lang)}</b> {label}</span>
                  {(i % every === (days - 1) % every) && <span className="xl" aria-hidden="true">{dayLabel(r.d, lang, days <= 7 ? { weekday: "short" } : { day: "numeric", month: "short" })}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {max > 0 && (
        <details className="tview">
          <summary>{t("seeTable")}</summary>
          <table>
            <thead><tr><th>{t("dayCol")}</th><th className="n">{t("countCol")}</th></tr></thead>
            <tbody>{series.filter((r) => r.n > 0).map((r) => <tr key={r.d}><td>{dayLabel(r.d, lang)}</td><td className="n">{num(r.n, lang)}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </div>
  );
}

// Topo do eixo arredondado: 1, 2, 4, 6, 10, 20, 40...
function niceMax(v: number) {
  if (v <= 2) return 2;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 4, 5, 6, 8, 10]) if (v <= m * p && (m * p) % 2 === 0) return m * p;
  return 10 * p;
}
