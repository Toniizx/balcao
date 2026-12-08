import { useEffect, useState, type FormEvent } from "react";
import { supabase, money, num, when, errorText, MODULES, type LedgerRow, type Plan } from "../../lib";
import { useT, type TKey } from "../../i18n";
import { CreditsTicket, Header, Loading } from "../../ui";
import { useStoreData } from "./StoreHome";

export function Ledger({ rows }: { rows: LedgerRow[] }) {
  const { t, lang } = useT();
  if (!rows.length) return <p className="small">{t("noHistory")}</p>;
  return (
    <div className="tw">
      <table className="stack">
        <thead><tr><th>{t("date")}</th><th>{t("reason")}</th><th>{t("bucket")}</th><th className="n">{t("change")}</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="nw">{when(r.created_at, lang)}</td>
              <td>{t(`reason_${r.reason}` as TKey)}{r.note && <div className="small">{r.note}</div>}</td>
              <td>{r.bucket === "monthly" ? t("monthlyLeft") : t("extraLeft")}</td>
              <td className="n" style={{ color: r.delta < 0 ? "var(--clart)" : "var(--tealt)", fontWeight: 700 }}>{r.delta > 0 ? "+" : ""}{num(r.delta, lang)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function StorePlan() {
  const { t, lang } = useT();
  const { store, overview, preview } = useStoreData();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);

  useEffect(() => {
    if (!store) return;
    if (store.plan_id) supabase.from("plans").select("*").eq("id", store.plan_id).single().then(({ data }) => setPlan(data as Plan));
    // A loja vê o histórico sem as respostas da IA uma a uma (essas ficam resumidas no total do mês).
    supabase.from("credit_ledger").select("*").eq("store_id", store.id).neq("reason", "ai_reply")
      .order("created_at", { ascending: false }).limit(30).then(({ data }) => setLedger((data as LedgerRow[]) ?? []));
  }, [store]);

  if (!store || !overview) return <Loading />;
  const total = store.credits_monthly + store.credits_extra;
  const mods = plan?.modules ?? [];

  return (
    <>
      <Header title={plan ? `${plan.name} · ${money(plan.price_cents, plan.currency, lang)}` : t("noPlan")} lede={t("buyCredits")} />
      <div className="stackv">
        <div className="grid2">
          <CreditsTicket total={total} planTotal={plan?.monthly_credits ?? 0} extra={store.credits_extra} periodEnd={store.period_end} replies={overview.replies_this_period} plan={plan?.name} />
          <div className="panel">
            <h2>{t("planModules")}</h2>
            <div className="row">
              {MODULES.filter((m) => mods.includes(m)).map((m) => <span key={m} className="chip okc">{t(`mod_${m}` as TKey)}</span>)}
            </div>
            {MODULES.some((m) => !mods.includes(m)) && (
              <>
                <h2 style={{ marginTop: 16 }}>{t("notInPlan")}</h2>
                <div className="row">
                  {MODULES.filter((m) => !mods.includes(m)).map((m) => <span key={m} className="chip">{t(`mod_${m}` as TKey)}</span>)}
                </div>
              </>
            )}
          </div>
        </div>
        <div className="panel"><h2>{t("history")}</h2><Ledger rows={ledger} /></div>
        {!preview && <ChangePassword />}
      </div>
    </>
  );
}

// O dono troca a senha temporária por uma dele.
function ChangePassword() {
  const { t } = useT();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const password = String(f.get("p1"));
    if (password !== String(f.get("p2"))) {
      setMsg({ ok: false, text: t("passwordsDiffer") });
      return;
    }
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setMsg({ ok: false, text: errorText(error) });
      return;
    }
    form.reset();
    setMsg({ ok: true, text: t("passwordChanged") });
  }

  return (
    <form className="panel stackv" onSubmit={submit}>
      <h2 style={{ margin: 0 }}>{t("changePassword")}</h2>
      <div className="fields">
        <label className="f" htmlFor="cp-1">{t("newPassword")}
          <input id="cp-1" name="p1" type="password" autoComplete="new-password" minLength={8} required />
          <small>{t("passwordHint")}</small>
        </label>
        <label className="f" htmlFor="cp-2">{t("repeatPassword")}
          <input id="cp-2" name="p2" type="password" autoComplete="new-password" minLength={8} required />
        </label>
      </div>
      {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
      <div><button className="btn" disabled={busy}>{t("changePassword")}</button></div>
    </form>
  );
}
