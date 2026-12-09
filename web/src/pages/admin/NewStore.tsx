import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase, money, num, errorText, MODELS, type Plan } from "../../lib";
import { useT } from "../../i18n";
import { CopyButton, Header } from "../../ui";

type Created = { store_id: string; owner_email: string; temp_password: string };

export default function NewStore() {
  const { t, lang } = useT();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [form, setForm] = useState({
    store_name: "", niche: "", phone: "", owner_name: "", owner_email: "",
    plan_id: "", ai_model: "claude-haiku-5-5", locale: "pt-BR",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Created | null>(null);

  useEffect(() => {
    supabase.from("plans").select("*").eq("active", true).order("sort").then(({ data }) => {
      const list = (data as Plan[]) ?? [];
      setPlans(list);
      if (list[0]) setForm((f) => ({ ...f, plan_id: f.plan_id || list[0].id }));
    });
  }, []);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.functions.invoke("admin-create-store", {
      body: { ...form, plan_id: form.plan_id || null },
    });
    setBusy(false);
    if (error) {
      let code = "";
      if (error instanceof FunctionsHttpError) {
        try {
          code = (await error.context.json()).error ?? "";
        } catch {
          // resposta sem JSON
        }
      }
      setErr(code === "email_in_use" ? t("emailInUse") : code || errorText(error));
      return;
    }
    setDone(data as Created);
  }

  if (done) {
    const text = `${t("email")}: ${done.owner_email}\n${t("tempPassword")}: ${done.temp_password}`;
    return (
      <>
        <Header title={t("createdTitle")} lede={t("createdLede")} />
        <div className="panel stackv" style={{ maxWidth: 560 }}>
          <div><div className="small">{t("email")}</div><div className="secret">{done.owner_email}</div></div>
          <div><div className="small">{t("tempPassword")}</div><div className="secret">{done.temp_password}</div></div>
          <div className="row">
            <CopyButton text={text} />
            <Link className="btn" to={`/admin/lojas/${done.store_id}`}>{t("openStore")}</Link>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <Header title={t("newStore")} />
      <form className="panel stackv" style={{ maxWidth: 760 }} onSubmit={submit}>
        <div className="fields">
          <label className="f" htmlFor="ns-name">{t("storeName")}<input id="ns-name" required value={form.store_name} onChange={set("store_name")} /></label>
          <label className="f" htmlFor="ns-niche">{t("niche")}<input id="ns-niche" value={form.niche} onChange={set("niche")} placeholder="Loja de roupas" /></label>
          <label className="f" htmlFor="ns-owner">{t("ownerName")}<input id="ns-owner" value={form.owner_name} onChange={set("owner_name")} /></label>
          <label className="f" htmlFor="ns-email">{t("ownerEmail")}<input id="ns-email" type="email" required value={form.owner_email} onChange={set("owner_email")} /></label>
          <label className="f" htmlFor="ns-phone">{t("phone")}<input id="ns-phone" type="tel" value={form.phone} onChange={set("phone")} /></label>
          <label className="f" htmlFor="ns-plan">{t("plan")}
            <select id="ns-plan" value={form.plan_id} onChange={set("plan_id")}>
              <option value="">{t("noPlan")}</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>{p.name} · {money(p.price_cents, p.currency, lang)} · {num(p.monthly_credits, lang)} {t("credits").toLowerCase()}</option>
              ))}
            </select>
          </label>
          <label className="f" htmlFor="ns-model">{t("aiModel")}
            <select id="ns-model" value={form.ai_model} onChange={set("ai_model")}>
              {MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label className="f" htmlFor="ns-locale">{t("language")}
            <select id="ns-locale" value={form.locale} onChange={set("locale")}>
              <option value="pt-BR">Português</option>
              <option value="en">English</option>
            </select>
          </label>
        </div>
        {err && <p className="err" role="alert">{err}</p>}
        <div className="row">
          <button className="btn" disabled={busy}>{busy ? t("creating") : t("create")}</button>
          <Link className="btn ghost" to="/admin/lojas">{t("cancel")}</Link>
        </div>
      </form>
    </>
  );
}
