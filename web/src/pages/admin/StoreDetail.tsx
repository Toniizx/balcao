import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase, money, usd, num, day, errorText, MODELS, type Plan, type Store, type StoreOverview, type LedgerRow } from "../../lib";
import { useT } from "../../i18n";
import { CopyButton, Header, Loading, Meter, WaChip } from "../../ui";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { WhatsAppCard } from "../../WhatsAppCard";
import { Ledger } from "../store/StorePlan";
import { WhatsAppSettings } from "../store/StoreAI";

export default function StoreDetail() {
  const { id } = useParams();
  const { t, lang } = useT();
  const [store, setStore] = useState<Store | null>(null);
  const [ov, setOv] = useState<StoreOverview | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [creds, setCreds] = useState<{ owner_email: string; temp_password: string } | null>(null);
  const [resetting, setResetting] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const [s, o, p, l] = await Promise.all([
      supabase.from("stores").select("*").eq("id", id).single(),
      supabase.from("store_overview").select("*").eq("id", id).single(),
      supabase.from("plans").select("*").order("sort"),
      supabase.from("credit_ledger").select("*").eq("store_id", id).order("created_at", { ascending: false }).limit(50),
    ]);
    setStore(s.data as Store);
    setOv(o.data as StoreOverview);
    setPlans((p.data as Plan[]) ?? []);
    setLedger((l.data as LedgerRow[]) ?? []);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!store || !ov) return <Loading />;

  const report = (error: unknown) => setMsg(error ? { ok: false, text: errorText(error) } : { ok: true, text: t("saved") });

  async function saveSettings(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const { error } = await supabase.from("stores").update({
      plan_id: (f.get("plan_id") as string) || null,
      ai_model: f.get("ai_model") as string,
      status: f.get("status") as string,
      max_ai_replies_per_conversation: Number(f.get("max_replies")),
    }).eq("id", store!.id);
    report(error);
    await load();
  }

  async function adjust(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const amount = Math.trunc(Number(f.get("amount")));
    if (!amount) return;
    const { error } = await supabase.rpc("admin_adjust_credits", {
      p_store: store!.id,
      p_amount: amount,
      p_bucket: f.get("bucket") as string,
      p_reason: f.get("reason") as string,
      p_note: (f.get("note") as string) || null,
    });
    report(error);
    if (!error) form.reset();
    await load();
  }

  async function saveKnowledge(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const { error } = await supabase.rpc("update_store_settings", {
      p_store: store!.id,
      p_ai_knowledge: f.get("knowledge") as string,
      p_ai_enabled: f.get("ai_enabled") === "on",
    });
    report(error);
    await load();
  }

  async function newPassword() {
    if (!window.confirm(t("confirmNewPassword"))) return;
    setResetting(true);
    setMsg(null);
    setCreds(null);
    const { data, error } = await supabase.functions.invoke("admin-reset-password", { body: { store_id: store!.id } });
    setResetting(false);
    if (error) {
      let code = "";
      if (error instanceof FunctionsHttpError) {
        try {
          code = (await error.context.json()).error ?? "";
        } catch {
          // resposta sem JSON
        }
      }
      setMsg({ ok: false, text: code === "owner_not_found" ? t("ownerNotFound") : code || errorText(error) });
      return;
    }
    setCreds(data as { owner_email: string; temp_password: string });
  }

  const total = store.credits_monthly + store.credits_extra;
  return (
    <>
      <Header
        title={store.name}
        lede={[store.niche, store.phone].filter(Boolean).join(" · ") || undefined}
        action={<div className="row"><WaChip status={ov.whatsapp_status} /><Link className="btn ghost sm" to="/admin/lojas">{t("back")}</Link></div>}
      />
      {msg && <p className={msg.ok ? "ok" : "err"} role="status" style={{ marginBottom: 12 }}>{msg.text}</p>}
      <div className="stackv">
        <div className="kpis">
          <div className="panel kpi"><div className="l">{t("credits")}</div><div className="v">{num(total, lang)}</div>
            <div className="c">{t("monthlyLeft")}: {num(store.credits_monthly, lang)} · {t("extraLeft")}: {num(store.credits_extra, lang)}</div>
            {!!ov.monthly_credits && <Meter value={total} total={ov.monthly_credits} />}
          </div>
          <div className="panel kpi"><div className="l">{t("renews")}</div><div className="v">{day(store.period_end, lang)}</div><div className="c">{ov.plan_name ?? t("noPlan")} {ov.price_cents != null && `· ${money(ov.price_cents, ov.currency, lang)}`}</div></div>
          <div className="panel kpi"><div className="l">{t("aiReplies")}</div><div className="v">{num(ov.replies_this_period, lang)}</div></div>
          <div className="panel kpi"><div className="l">{t("aiCost")}</div><div className="v">{usd(Number(ov.cost_usd_this_period), lang)}</div></div>
        </div>

        <div className="panel stackv">
          <h2 style={{ margin: 0 }}>{t("storeAccess")}</h2>
          <p className="small" style={{ margin: 0 }}>{t("storeAccessHint")}</p>
          {creds && (
            <>
              <p className="ok" role="status">{t("newPasswordReady")}</p>
              <div className="fields">
                <div><div className="small">{t("email")}</div><div className="secret">{creds.owner_email}</div></div>
                <div><div className="small">{t("tempPassword")}</div><div className="secret">{creds.temp_password}</div></div>
              </div>
              <div className="row">
                <CopyButton text={`${t("email")}: ${creds.owner_email}\n${t("tempPassword")}: ${creds.temp_password}`} />
              </div>
            </>
          )}
          <div className="row">
            <Link className="btn" to={`/admin/lojas/${store.id}/app`}>{t("viewAsStore")}</Link>
            <button type="button" className="btn ghost" disabled={resetting} onClick={() => void newPassword()}>{t("newPasswordBtn")}</button>
          </div>
        </div>

        <div className="grid2">
          <WhatsAppCard storeId={store.id} onChange={load} />
          <WhatsAppSettings store={store} onSaved={load} />
        </div>

        <div className="grid2">
          <form className="panel stackv" onSubmit={saveSettings}>
            <h2 style={{ margin: 0 }}>{t("settings")}</h2>
            <div className="fields">
              <label className="f" htmlFor="sd-plan">{t("plan")}
                <select id="sd-plan" name="plan_id" defaultValue={store.plan_id ?? ""}>
                  <option value="">{t("noPlan")}</option>
                  {plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price_cents, p.currency, lang)}</option>)}
                </select>
              </label>
              <label className="f" htmlFor="sd-model">{t("aiModel")}
                <select id="sd-model" name="ai_model" defaultValue={store.ai_model}>
                  {MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              <label className="f" htmlFor="sd-status">{t("status")}
                <select id="sd-status" name="status" defaultValue={store.status}>
                  <option value="active">{t("statusActive")}</option>
                  <option value="paused">{t("statusPaused")}</option>
                  <option value="canceled">{t("statusCanceled")}</option>
                </select>
              </label>
              <label className="f" htmlFor="sd-max">{t("maxReplies")}
                <input id="sd-max" name="max_replies" type="number" min={1} defaultValue={store.max_ai_replies_per_conversation} />
              </label>
            </div>
            <div><button className="btn">{t("save")}</button></div>
          </form>

          <form className="panel stackv" onSubmit={adjust}>
            <h2 style={{ margin: 0 }}>{t("giveCredits")}</h2>
            <label className="f" htmlFor="ad-amount">{t("amount")}
              <input id="ad-amount" name="amount" type="number" step={1} required placeholder="1000 ou -100" />
            </label>
            <label className="f" htmlFor="ad-bucket">{t("bucket")}
              <select id="ad-bucket" name="bucket" defaultValue="extra">
                <option value="extra">{t("bucketExtra")}</option>
                <option value="monthly">{t("bucketMonthly")}</option>
              </select>
            </label>
            <label className="f" htmlFor="ad-reason">{t("reason")}
              <select id="ad-reason" name="reason" defaultValue="extra_pack">
                <option value="extra_pack">{t("reason_extra_pack")}</option>
                <option value="manual_adjust">{t("reason_manual_adjust")}</option>
                <option value="refund">{t("reason_refund")}</option>
              </select>
            </label>
            <label className="f" htmlFor="ad-note">{t("note")}<input id="ad-note" name="note" /></label>
            <div><button className="btn">{t("apply")}</button></div>
          </form>
        </div>

        <form className="panel stackv" onSubmit={saveKnowledge}>
          <h2 style={{ margin: 0 }}>{t("aiKnowledge")}</h2>
          <label className="row" style={{ fontWeight: 600 }}>
            <input type="checkbox" name="ai_enabled" defaultChecked={store.ai_enabled} style={{ width: "auto", minHeight: 0 }} /> {t("aiOn")}
          </label>
          <textarea name="knowledge" rows={8} defaultValue={store.ai_knowledge} aria-label={t("aiKnowledge")} />
          <div><button className="btn">{t("save")}</button></div>
        </form>

        <div className="panel"><h2>{t("history")}</h2><Ledger rows={ledger} /></div>
      </div>
    </>
  );
}
