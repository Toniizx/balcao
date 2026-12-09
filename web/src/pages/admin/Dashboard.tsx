import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, money, usd, num, when, type StoreOverview } from "../../lib";
import { useT } from "../../i18n";
import { Header, Loading, Meter, WaChip } from "../../ui";

export function useOverview() {
  const [rows, setRows] = useState<StoreOverview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    supabase.from("store_overview").select("*").order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (error) setError(error.message);
        setRows((data as StoreOverview[]) ?? []);
      });
  }, []);
  return { rows, error };
}

const totalCredits = (s: StoreOverview) => s.credits_monthly + s.credits_extra;

// O servidor do WhatsApp avisa a cada 30 segundos que está vivo.
function ServerStatus() {
  const { t, lang } = useT();
  const [hb, setHb] = useState<{ last_seen: string; sessions: number; version: string | null; ai_error: "no_balance" | "bad_key" | null; ai_error_at: string | null } | null | undefined>(undefined);
  useEffect(() => {
    const load = () =>
      supabase.from("server_heartbeat").select("last_seen, sessions, version, ai_error, ai_error_at").maybeSingle().then(({ data }) => setHb(data ?? null));
    load();
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, []);
  if (hb === undefined) return null;
  const online = !!hb && Date.now() - new Date(hb.last_seen).getTime() < 120_000;
  return (
    <div className="panel kpi">
      <div className="l">{t("serverStatus")}</div>
      <div className="v"><span className={`chip ${online ? "okc" : "hot"}`} style={{ fontSize: 16 }}>{online ? t("serverOnline") : t("serverOffline")}</span></div>
      <div className="c">
        {hb ? `${t("serverSessions", { n: num(hb.sessions, lang) })} · ${t("serverLastSeen")} ${when(hb.last_seen, lang)}` : t("serverNever")}
      </div>
      {online && hb?.ai_error && (
        <p className="err" role="alert" style={{ margin: "10px 0 0" }}>
          {t(hb.ai_error === "no_balance" ? "aiNoBalance" : "aiBadKey")}
          {hb.ai_error_at && <> ({when(hb.ai_error_at, lang)})</>}
        </p>
      )}
    </div>
  );
}

export default function Dashboard() {
  const { t, lang } = useT();
  const { rows, error } = useOverview();
  if (!rows) return <Loading />;

  const active = rows.filter((s) => s.status === "active");
  const revenue = new Map<string, number>();
  for (const s of active) if (s.currency && s.price_cents) revenue.set(s.currency, (revenue.get(s.currency) ?? 0) + s.price_cents);
  const revenueText = [...revenue.entries()].map(([c, v]) => money(v, c, lang)).join(" + ") || "—";
  const cost = rows.reduce((a, s) => a + Number(s.cost_usd_this_period), 0);
  const replies = rows.reduce((a, s) => a + s.replies_this_period, 0);
  const low = active.filter((s) => (s.monthly_credits ?? 0) > 0 && totalCredits(s) < (s.monthly_credits ?? 0) * 0.2);

  return (
    <>
      <Header title={t("dashboard")} action={<Link className="btn" to="/admin/lojas/nova">{t("newStore")}</Link>} />
      {error && <p className="err">{error}</p>}
      <div className="stackv">
        <div className="kpis">
          <div className="panel kpi"><div className="l">{t("activeStores")}</div><div className="v">{num(active.length, lang)}</div><div className="c">{num(rows.length, lang)} {t("stores").toLowerCase()}</div></div>
          <div className="panel kpi"><div className="l">{t("monthlyRevenue")}</div><div className="v" style={{ fontSize: revenue.size > 1 ? 24 : undefined }}>{revenueText}</div></div>
          <div className="panel kpi"><div className="l">{t("aiCost")}</div><div className="v">{usd(cost, lang)}</div></div>
          <div className="panel kpi"><div className="l">{t("aiReplies")}</div><div className="v">{num(replies, lang)}</div></div>
          <ServerStatus />
        </div>
        <div className="panel">
          <h2>{t("lowCredits")}</h2>
          {low.length === 0 ? <p className="small">{t("noLowCredits")}</p> : <StoreTable rows={low} />}
        </div>
      </div>
    </>
  );
}

export function StoreTable({ rows }: { rows: StoreOverview[] }) {
  const { t, lang } = useT();
  const nav = useNavigate();
  const statusLabel = { active: t("statusActive"), paused: t("statusPaused"), canceled: t("statusCanceled") };
  return (
    <div className="tw">
      <table className="stack">
        <thead>
          <tr><th>{t("store")}</th><th>{t("plan")}</th><th>{t("credits")}</th><th>{t("whatsapp")}</th><th className="n">{t("replies")}</th><th className="n">{t("cost")}</th><th>{t("status")}</th></tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id} className="link" tabIndex={0} onClick={() => nav(`/admin/lojas/${s.id}`)} onKeyDown={(e) => e.key === "Enter" && nav(`/admin/lojas/${s.id}`)}>
              <td><b>{s.name}</b>{s.niche && <div className="small">{s.niche}</div>}</td>
              <td>{s.plan_name ?? t("noPlan")}{s.price_cents != null && <div className="small">{money(s.price_cents, s.currency, lang)}</div>}</td>
              <td style={{ minWidth: 140 }}>
                <div className="nw">{num(totalCredits(s), lang)}{s.monthly_credits ? ` / ${num(s.monthly_credits, lang)}` : ""}</div>
                {!!s.monthly_credits && <Meter value={totalCredits(s)} total={s.monthly_credits} />}
              </td>
              <td><WaChip status={s.whatsapp_status} /></td>
              <td className="n">{num(s.replies_this_period, lang)}</td>
              <td className="n">{usd(Number(s.cost_usd_this_period), lang)}</td>
              <td><span className={`chip ${s.status === "active" ? "okc" : "hot"}`}>{statusLabel[s.status]}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StoresList() {
  const { t } = useT();
  const { rows, error } = useOverview();
  if (!rows) return <Loading />;
  return (
    <>
      <Header title={t("stores")} action={<Link className="btn" to="/admin/lojas/nova">{t("newStore")}</Link>} />
      {error && <p className="err">{error}</p>}
      <div className="panel">{rows.length ? <StoreTable rows={rows} /> : <p className="small">{t("noStores")}</p>}</div>
    </>
  );
}
