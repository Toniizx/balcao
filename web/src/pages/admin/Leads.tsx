import { useCallback, useEffect, useState } from "react";
import { supabase, when } from "../../lib";
import { useT, type TKey } from "../../i18n";
import { Header, Loading } from "../../ui";

// Quem pediu pra testar pela página de vendas (formulário "Comanda").

const STATUSES = ["novo", "conversando", "fechou", "perdido"] as const;
type Status = (typeof STATUSES)[number];

type Lead = {
  id: string;
  name: string;
  business: string;
  phone: string;
  niche: string;
  volume: string;
  plan: string;
  status: Status;
  created_at: string;
};

const statusKey: Record<Status, TKey> = { novo: "leadNew", conversando: "leadTalking", fechou: "leadWon", perdido: "leadLost" };
const statusChip: Record<Status, string> = { novo: "wait", conversando: "okc", fechou: "okc", perdido: "hot" };
const nicheKey: Record<string, TKey> = {
  barbearia: "nicheBarber",
  restaurante: "nicheFood",
  clinica: "nicheClinic",
  loja: "nicheShop",
  outro: "nicheOther",
};

// 5511987654321 -> (11) 98765-4321
function phoneText(p: string) {
  if (p.startsWith("55") && (p.length === 12 || p.length === 13)) {
    const d = p.slice(2);
    return `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}`;
  }
  return `+${p}`;
}

export default function Leads() {
  const { t, lang } = useT();
  const [rows, setRows] = useState<Lead[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("leads").select("*").order("created_at", { ascending: false }).limit(500);
    setError(error ? error.message : null);
    setRows((data as Lead[]) ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!rows) return <Loading />;

  async function setStatus(id: string, status: Status) {
    setRows((r) => r && r.map((x) => (x.id === id ? { ...x, status } : x)));
    const { error } = await supabase.from("leads").update({ status }).eq("id", id);
    if (error) {
      setError(error.message);
      void load();
    }
  }

  const waiting = rows.filter((r) => r.status === "novo").length;
  const volume = (v: string) => (v === "ate-10" ? t("upTo10") : v === "100+" ? t("over100") : v.replace("-", "–"));

  return (
    <>
      <Header
        title={t("leads")}
        lede={t("leadsLede", { n: String(waiting) })}
        action={<a className="btn ghost" href="../" target="_blank" rel="noreferrer">{t("openLanding")}</a>}
      />
      {error && <p className="err">{error}</p>}
      <div className="panel">
        {rows.length === 0 ? (
          <p className="small">{t("noLeads")}</p>
        ) : (
          <div className="tw">
            <table className="stack">
              <thead>
                <tr>
                  <th>{t("leadContact")}</th>
                  <th>{t("whatsapp")}</th>
                  <th>{t("leadVolume")}</th>
                  <th>{t("plan")}</th>
                  <th>{t("leadArrived")}</th>
                  <th>{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.name}</b>
                      <div className="small">{r.business}{nicheKey[r.niche] ? ` · ${t(nicheKey[r.niche])}` : ""}</div>
                    </td>
                    <td>
                      <div className="nw">{phoneText(r.phone)}</div>
                      <a className="small" href={`https://wa.me/${r.phone}`} target="_blank" rel="noreferrer">{t("callOnWa")}</a>
                    </td>
                    <td className="nw">{r.volume ? volume(r.volume) : "—"}</td>
                    <td>{r.plan || "—"}</td>
                    <td className="nw">{when(r.created_at, lang)}</td>
                    <td>
                      <label className={`chip ${statusChip[r.status]}`} style={{ padding: 0 }}>
                        <select
                          aria-label={t("status")}
                          value={r.status}
                          onChange={(e) => void setStatus(r.id, e.target.value as Status)}
                          style={{ minHeight: 36, padding: "4px 10px", border: 0, background: "transparent", color: "inherit", fontSize: 14, fontWeight: 700 }}
                        >
                          {STATUSES.map((s) => <option key={s} value={s}>{t(statusKey[s])}</option>)}
                        </select>
                      </label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
