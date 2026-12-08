import { useEffect, useState, type FormEvent } from "react";
import { supabase, errorText } from "../../lib";
import { useT } from "../../i18n";
import { Header, Loading } from "../../ui";
import { useStoreData } from "./StoreHome";

export default function StoreAI() {
  const { t } = useT();
  const { store, reload } = useStoreData();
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
      <Header title={t("aiSettings")} lede={t("knowledgeLede")} />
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
    </>
  );
}
