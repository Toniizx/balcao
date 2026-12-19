import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { errorText, num, supabase, type DashboardData } from "../../lib";
import { useT, type TKey } from "../../i18n";
import { Header, Icon, Loading, type IconName } from "../../ui";
import { hasModule, useStoreData } from "./StoreHome";

type Status = "autopilot" | "paused" | "notInPlan" | "soon" | "needsSetup" | "waOffline";
const statusChip: Record<Status, string> = {
  autopilot: "okc", paused: "", notInPlan: "", soon: "", needsSetup: "wait", waOffline: "hot",
};

export default function StoreAgents() {
  const { t, lang } = useT();
  const { store, overview, reload, base } = useStoreData();
  const [dash, setDash] = useState<DashboardData | null>(null);
  const [requests, setRequests] = useState<number | null>(null);
  const [react, setReact] = useState<{ sent: number; replied: number; booked: number } | null>(null);

  useEffect(() => {
    if (!store) return;
    supabase.rpc("store_dashboard", { p_store: store.id, p_days: 30 }).then(({ data }) => setDash(data as DashboardData));
    supabase.from("review_requests").select("id", { count: "exact", head: true }).eq("store_id", store.id)
      .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString()).then(({ count }) => setRequests(count ?? 0));
    supabase.from("reactivations").select("replied_at, booked_at").eq("store_id", store.id)
      .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString()).limit(1000)
      .then(({ data, error }) => {
        if (error || !data) return;
        setReact({ sent: data.length, replied: data.filter((r) => r.replied_at).length, booked: data.filter((r) => r.booked_at).length });
      });
  }, [store]);

  if (!store || !overview) return <Loading />;
  const s = store;
  const wa = overview.whatsapp_status === "connected";
  const mod = (m: string) => hasModule(overview, m);
  const live = (on: boolean, m: string, extra?: Status | null): Status =>
    !mod(m) ? "notInPlan" : !on ? "paused" : extra ? extra : !wa ? "waOffline" : "autopilot";

  async function automation(settings: Record<string, unknown>) {
    const { error } = await supabase.rpc("update_store_automation", { p_store: s.id, p_settings: settings });
    await reload();
    return error ? errorText(error) : null;
  }
  async function toggleAi() {
    await supabase.rpc("update_store_settings", { p_store: s.id, p_ai_knowledge: null, p_ai_enabled: !s.ai_enabled });
    await reload();
  }

  return (
    <>
      <Header title={t("navAgents")} lede={t("agentsLede")} />
      <div className="agents">
        <Agent icon="spark" name={t("agent_atendente")} desc={t("agent_atendente_d")} type="typeConversation"
          status={live(s.ai_enabled, "atendente")}
          stat={t("statReplies", { n: num(overview.replies_this_period, lang) })}
          on={s.ai_enabled} onToggle={mod("atendente") ? toggleAi : undefined}
          links={<Link className="btn ghost sm" to={`${base}/ia`}>{t("trainAi")}</Link>} />

        <Agent icon="calendar" name={t("agent_agenda")} desc={t("agent_agenda_d")} type="typeScheduling"
          status={live(s.booking_enabled && s.ai_enabled, "atendente")}
          stat={dash ? t("statBooked", { n: num(dash.appointments_by_ai, lang) }) : undefined}
          on={s.booking_enabled} onToggle={mod("atendente") ? () => automation({ booking_enabled: !s.booking_enabled }) : undefined}
          links={<Link className="btn ghost sm" to={`${base}/agenda?aba=horarios`}>{t("configureAgenda")}</Link>} />

        <Agent icon="phone" name={t("agent_chamada")} desc={t("agent_chamada_d")} type="typeAutomation"
          status={live(s.missed_call_enabled, "chamadas")}
          on={s.missed_call_enabled} onToggle={mod("chamadas") ? () => automation({ missed_call_enabled: !s.missed_call_enabled }) : undefined}>
          {mod("chamadas") && (
            <MessageEditor id="mc" value={s.missed_call_message} onSave={(v) => automation({ missed_call_message: v })} hint={t("missedCallHint")} />
          )}
        </Agent>

        <Agent icon="bell" name={t("agent_lembrete")} desc={t("agent_lembrete_d")} type="typeAutomation"
          status={live(s.reminder_enabled, "atendente")}
          on={s.reminder_enabled} onToggle={mod("atendente") ? () => automation({ reminder_enabled: !s.reminder_enabled }) : undefined}>
          {mod("atendente") && (
            <MessageEditor id="rm" value={s.reminder_message} onSave={(v) => automation({ reminder_message: v })}
              hint={`${t("placeholdersReminder")} ${t("reminderWhen")}`} />
          )}
        </Agent>

        <Agent icon="star" name={t("agent_avaliacao")} desc={t("agent_avaliacao_d")} type="typeAutomation"
          status={live(s.review_request_enabled, "avaliacoes", s.review_link ? null : "needsSetup")}
          stat={requests != null ? t("statReviews", { n: num(requests, lang) }) : undefined}
          on={s.review_request_enabled} onToggle={mod("avaliacoes") ? () => automation({ review_request_enabled: !s.review_request_enabled }) : undefined}
          links={mod("avaliacoes") ? <Link className="btn ghost sm" to={`${base}/reputacao`}>{t("navReputation")}</Link> : undefined}>
          {mod("avaliacoes") && (
            <>
              {!s.review_link && <p className="warn" style={{ margin: 0 }}>{t("reviewNeedsLink")}</p>}
              <MessageEditor id="rv" value={s.review_message} onSave={(v) => automation({ review_message: v })} hint={t("placeholdersReview")} />
              <label className="f" htmlFor="rv-delay" style={{ maxWidth: 260 }}>{t("reviewDelay")}
                <select id="rv-delay" value={s.review_delay_hours} onChange={(e) => void automation({ review_delay_hours: Number(e.target.value) })}>
                  {[0, 1, 2, 4, 6, 12, 24, 48].map((h) => <option key={h} value={h}>{t("hoursN", { n: h })}</option>)}
                </select>
              </label>
            </>
          )}
        </Agent>

        {s.reactivation_enabled === undefined ? (
          <Agent icon="refresh" name={t("agent_reativacao")} desc={t("agent_reativacao_d")} type="typeAutomation" status="soon" />
        ) : (
          <Agent icon="refresh" name={t("agent_reativacao")} desc={t("agent_reativacao_d")} type="typeAutomation"
            status={live(s.reactivation_enabled, "reativacao")}
            stat={react && mod("reativacao") ? t("statReactivation", { sent: num(react.sent, lang), replied: num(react.replied, lang), booked: num(react.booked, lang) }) : undefined}
            on={s.reactivation_enabled} onToggle={mod("reativacao") ? () => automation({ reactivation_enabled: !s.reactivation_enabled }) : undefined}>
            {mod("reativacao") && (
              <>
                <MessageEditor id="ra" value={s.reactivation_message ?? ""} onSave={(v) => automation({ reactivation_message: v })} hint={t("placeholdersReactivation")} />
                <div className="stackv" style={{ gap: 12 }}>
                  <label className="f" htmlFor="ra-days">{t("reactivationAfter")}
                    <select id="ra-days" value={s.reactivation_days} onChange={(e) => void automation({ reactivation_days: Number(e.target.value) })}>
                      {withValue([30, 45, 60, 90, 120, 180], s.reactivation_days).map((d) => <option key={d} value={d}>{t("daysAgoN", { n: d })}</option>)}
                    </select>
                  </label>
                  <label className="f" htmlFor="ra-limit">{t("reactivationPerDay")}
                    <select id="ra-limit" value={s.reactivation_daily_limit} onChange={(e) => void automation({ reactivation_daily_limit: Number(e.target.value) })}>
                      {withValue([5, 10, 15, 20], s.reactivation_daily_limit).map((n) => <option key={n} value={n}>{t("perDayN", { n })}</option>)}
                    </select>
                  </label>
                </div>
                <p className="small" style={{ margin: 0 }}>{t("reactivationSafety")}</p>
              </>
            )}
          </Agent>
        )}
      </div>
    </>
  );
}

function Agent({ icon, name, desc, type, status, stat, on, onToggle, links, children }: {
  icon: IconName;
  name: string;
  desc: string;
  type: TKey;
  status: Status;
  stat?: string;
  on?: boolean;
  onToggle?: () => unknown;
  links?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useT();
  const statusLabel: Record<Status, string> = {
    autopilot: t("autopilot"), paused: t("paused"), notInPlan: t("notInPlanChip"), soon: t("soon"), needsSetup: t("needsSetup"), waOffline: t("waOffline"),
  };
  const muted = status === "notInPlan" || status === "soon";
  return (
    <article className={`panel agent${muted ? " muted" : ""}`}>
      <header>
        <span className="agico" aria-hidden="true"><Icon name={icon} size={22} /></span>
        <div>
          <h2>{name}</h2>
          <span className={`chip ${statusChip[status]}`}>{statusLabel[status]}</span>
        </div>
      </header>
      <p className="small" style={{ margin: 0 }}>{desc}</p>
      <dl className="facts">
        <div><dt>{t("typeLabel")}</dt><dd>{t(type)}</dd></div>
        <div><dt>{t("channels")}</dt><dd><span className="tags"><span>WhatsApp</span></span></dd></div>
      </dl>
      {stat && <p className="stat">{stat}</p>}
      {onToggle && on !== undefined && (
        <button type="button" className="switch" aria-pressed={on} onClick={() => void onToggle()}>
          <i />{on ? t("agentOn") : t("agentOff")}
        </button>
      )}
      {children}
      {links && <div className="row">{links}</div>}
    </article>
  );
}

// Texto de uma mensagem automática, com botão salvar.
function MessageEditor({ id, value, onSave, hint }: { id: string; value: string; onSave: (v: string) => Promise<string | null>; hint?: string }) {
  const { t } = useT();
  const [text, setText] = useState(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setText(value), [value]);
  async function save(e: FormEvent) {
    e.preventDefault();
    const err = await onSave(text);
    setMsg(err ? { ok: false, text: err } : { ok: true, text: t("saved") });
  }
  return (
    <form className="stackv" onSubmit={save} style={{ gap: 8 }}>
      <label className="f" htmlFor={`msg-${id}`}>{t("messageField")}
        <textarea id={`msg-${id}`} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        {hint && <small>{hint}</small>}
      </label>
      <div className="row">
        <button className="btn sm" disabled={!text.trim() || text === value}>{t("save")}</button>
        {msg && <span className={msg.ok ? "ok" : "err"} role="status">{msg.text}</span>}
      </div>
    </form>
  );
}

// Opções de um select, incluindo o valor atual se ele não estiver na lista.
function withValue(options: number[], value?: number) {
  return value == null || options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
}
