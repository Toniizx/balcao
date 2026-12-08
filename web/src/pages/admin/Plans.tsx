import { useCallback, useEffect, useState } from "react";
import { supabase, errorText, MODULES, type Plan } from "../../lib";
import { useT, type TKey } from "../../i18n";
import { Header, Loading } from "../../ui";

type Draft = Plan & { price: string; dirty?: boolean; isNew?: boolean };

const toDraft = (p: Plan): Draft => ({ ...p, price: (p.price_cents / 100).toFixed(2) });

export default function Plans() {
  const { t } = useT();
  const [rows, setRows] = useState<Draft[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      supabase.from("plans").select("*").order("sort"),
      supabase.from("stores").select("plan_id"),
    ]);
    setRows(((p.data as Plan[]) ?? []).map(toDraft));
    const c: Record<string, number> = {};
    for (const r of (s.data as { plan_id: string | null }[]) ?? []) if (r.plan_id) c[r.plan_id] = (c[r.plan_id] ?? 0) + 1;
    setCounts(c);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!rows) return <Loading />;

  const edit = (i: number, patch: Partial<Draft>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch, dirty: true } : r)));

  async function save(r: Draft) {
    const payload = {
      name: r.name.trim() || "Plano",
      currency: r.currency,
      price_cents: Math.round(Number(r.price.replace(",", ".")) * 100) || 0,
      monthly_credits: Math.max(0, Math.trunc(Number(r.monthly_credits)) || 0),
      modules: r.modules,
      active: r.active,
      sort: r.sort,
    };
    const { error } = r.isNew
      ? await supabase.from("plans").insert(payload)
      : await supabase.from("plans").update(payload).eq("id", r.id);
    setMsg(error ? { ok: false, text: errorText(error) } : { ok: true, text: t("saved") });
    if (!error) await load();
  }

  function add() {
    const last = rows![rows!.length - 1];
    setRows([...rows!, {
      id: crypto.randomUUID(), name: "", currency: "BRL", price_cents: 0, price: "0.00",
      monthly_credits: 1000, modules: ["atendente"], active: true, sort: (last?.sort ?? 0) + 1, dirty: true, isNew: true,
    }]);
  }

  return (
    <>
      <Header title={t("plans")} action={<button className="btn" onClick={add}>{t("addPlan")}</button>} />
      {msg && <p className={msg.ok ? "ok" : "err"} role="status" style={{ marginBottom: 12 }}>{msg.text}</p>}
      <div className="panel">
        <div className="tw">
          <table className="stack">
            <thead>
              <tr><th>{t("plan")}</th><th>{t("currency")}</th><th>{t("price")}</th><th>{t("monthlyCredits")}</th><th>{t("modules")}</th><th>{t("active")}</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td><input aria-label={t("plan")} value={r.name} onChange={(e) => edit(i, { name: e.target.value })} style={{ minWidth: 130 }} />
                    {!r.isNew && <div className="small">{counts[r.id] ?? 0} {t("storesOnPlan")}</div>}</td>
                  <td>
                    <select aria-label={t("currency")} value={r.currency} onChange={(e) => edit(i, { currency: e.target.value as Plan["currency"] })} style={{ width: "auto" }}>
                      <option value="BRL">R$</option><option value="USD">US$</option>
                    </select>
                  </td>
                  <td><input aria-label={t("price")} inputMode="decimal" value={r.price} onChange={(e) => edit(i, { price: e.target.value })} style={{ width: "7em" }} /></td>
                  <td><input aria-label={t("monthlyCredits")} type="number" min={0} step={100} value={r.monthly_credits} onChange={(e) => edit(i, { monthly_credits: Number(e.target.value) })} style={{ width: "7em" }} /></td>
                  <td>
                    <div className="checks">
                      {MODULES.map((m) => (
                        <label key={m}>
                          <input type="checkbox" checked={r.modules.includes(m)}
                            onChange={(e) => edit(i, { modules: e.target.checked ? [...r.modules, m] : r.modules.filter((x) => x !== m) })} />
                          {t(`mod_${m}` as TKey)}
                        </label>
                      ))}
                    </div>
                  </td>
                  <td><input type="checkbox" aria-label={t("active")} checked={r.active} onChange={(e) => edit(i, { active: e.target.checked })} style={{ width: "auto", minHeight: 0 }} /></td>
                  <td><button className="btn sm" disabled={!r.dirty} onClick={() => void save(r)}>{t("save")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
