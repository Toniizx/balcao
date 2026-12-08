import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { supabase, errorText, type Store } from "../../lib";
import { useT } from "../../i18n";
import { Header, Loading } from "../../ui";
import { useStoreData } from "./StoreHome";

export default function StoreAI() {
  const { t } = useT();
  const { store, reload, base } = useStoreData();
  const [text, setText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (store) {
      setText(store.ai_knowledge);
      setEnabled(store.ai_enabled);
    }
  }, [store]);

  if (!store) return <Loading />;

  async function save(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc("update_store_settings", { p_store: store!.id, p_ai_knowledge: text, p_ai_enabled: enabled });
    setMsg(error ? { ok: false, text: errorText(error) } : { ok: true, text: t("saved") });
    await reload();
  }

  return (
    <>
      <Header title={t("aiSettings")} lede={t("knowledgeLede")} action={<Link className="btn ghost sm" to={`${base}/agentes`}>{t("navAgents")}</Link>} />
      <form className="panel stackv" onSubmit={save} style={{ maxWidth: 860 }}>
        <button type="button" className="switch" aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>
          <i />{enabled ? t("aiOn") : t("aiOff")}
        </button>
        {!enabled && <p className="small" style={{ margin: 0 }}>{t("aiOffHint")}</p>}
        <label className="f" htmlFor="kn">{t("aiKnowledge")}
          <textarea id="kn" rows={14} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("knowledgeTemplate")} />
        </label>
        {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
        <div className="row">
          <button className="btn">{t("save")}</button>
          {!text.trim() && <button type="button" className="btn ghost" onClick={() => setText(t("knowledgeTemplate"))}>{t("useTemplate")}</button>}
        </div>
      </form>
      <div style={{ maxWidth: 860, marginTop: 12 }}>
        <WhatsAppSettings store={store} onSaved={reload} />
      </div>
    </>
  );
}

// Número que recebe os avisos e a mensagem de chamada perdida. Usado também no painel do admin.
export function WhatsAppSettings({ store, onSaved }: { store: Store; onSaved: () => void | Promise<void> }) {
  const { t } = useT();
  const [phone, setPhone] = useState(store.notify_phone ?? "");
  const [missed, setMissed] = useState(store.missed_call_message);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setPhone(store.notify_phone ?? "");
    setMissed(store.missed_call_message);
  }, [store.notify_phone, store.missed_call_message]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc("update_store_whatsapp_settings", {
      p_store: store.id,
      p_notify_phone: phone,
      p_missed_call_message: missed,
    });
    setMsg(error ? { ok: false, text: errorText(error) } : { ok: true, text: t("saved") });
    await onSaved();
  }

  return (
    <form className="panel stackv" onSubmit={save}>
      <h2 style={{ margin: 0 }}>{t("waSettings")}</h2>
      <label className="f" htmlFor={`np-${store.id}`}>{t("notifyPhone")}
        <input id={`np-${store.id}`} type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 98888-7777" />
        <small>{t("notifyPhoneHint")}</small>
      </label>
      <label className="f" htmlFor={`mc-${store.id}`}>{t("missedCallMessage")}
        <textarea id={`mc-${store.id}`} rows={3} value={missed} onChange={(e) => setMissed(e.target.value)} maxLength={1000} />
        <small>{t("missedCallHint")}</small>
      </label>
      {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
      <div><button className="btn">{t("save")}</button></div>
    </form>
  );
}
