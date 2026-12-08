import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase, when, type Conversation, type Message } from "../../lib";
import { useT, type TKey } from "../../i18n";
import { Header, Loading } from "../../ui";
import { useStoreData } from "./StoreHome";

// Lista de conversas e o histórico de cada uma. Responder pelo app chega junto com o servidor do WhatsApp.
export default function StoreConversations() {
  const { t, lang } = useT();
  const { store } = useStoreData();
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<Conversation[] | null>(null);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const current = params.get("c") ?? list?.[0]?.id ?? null;

  useEffect(() => {
    if (!store) return;
    supabase.from("conversations").select("*, contacts(name, phone)").eq("store_id", store.id)
      .order("last_message_at", { ascending: false }).limit(100)
      .then(({ data }) => setList((data as Conversation[]) ?? []));
  }, [store]);

  useEffect(() => {
    if (!current) return;
    supabase.from("messages").select("id, author, body, created_at").eq("conversation_id", current)
      .order("created_at").limit(500).then(({ data }) => setMsgs((data as Message[]) ?? []));
  }, [current]);

  if (!list) return <Loading />;
  const conv = list.find((c) => c.id === current);
  const who = (c: Conversation) => c.contacts?.name || c.contacts?.phone || t("customer");
  const label: Record<Message["author"], string> = { customer: "", ai: t("ai"), owner: t("you"), system: "" };

  return (
    <>
      <Header title={t("conversations")} />
      {list.length === 0 ? <div className="panel"><p className="small">{t("noConversations")}</p></div> : (
        <div className="inbox">
          <div className="panel clist">
            {list.map((c) => (
              <button key={c.id} aria-current={c.id === current} onClick={() => setParams({ c: c.id })}>
                <span className="h">{who(c)}<span>{when(c.last_message_at, lang)}</span></span>
                <span className={`chip ${c.needs_owner ? "hot" : c.status === "ai" ? "okc" : ""}`}>
                  {c.needs_owner ? t("needsYou") : t(`conv_${c.status}` as TKey)}
                </span>
              </button>
            ))}
          </div>
          {conv && (
            <div className="panel">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b style={{ fontSize: 18 }}>{who(conv)}</b>
                <span className="small">{conv.channel === "site" ? "Site" : "WhatsApp"} · {conv.contacts?.phone}</span>
              </div>
              {conv.summary && <div className="sum" style={{ marginTop: 12 }}>{conv.summary}</div>}
              <div className="msgs">
                {msgs.map((m) => (
                  <div key={m.id} className={`m ${m.author}`}>
                    {label[m.author] && <small>{label[m.author]}</small>}
                    {m.body}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
