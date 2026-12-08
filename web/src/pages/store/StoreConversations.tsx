import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Link } from "react-router-dom";
import { CONTACT_COLUMNS, initials, phoneText, storeCurrency, supabase, when, errorText, type Contact, type Conversation, type Message } from "../../lib";
import { useT, type TKey } from "../../i18n";
import { Header, Icon, Loading } from "../../ui";
import { useStoreData } from "./StoreHome";
import { ContactExtras, ContactForm, StageChip, sourceLabel } from "./ContactPanel";

// Atualiza a cada poucos segundos enquanto a tela está aberta.
function usePolling(fn: () => void, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") ref.current();
    }, ms);
    return () => clearInterval(id);
  }, [ms]);
}

export default function StoreConversations() {
  const { t, lang } = useT();
  const { store, overview, base } = useStoreData();
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<Conversation[] | null>(null);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const current = params.get("c") ?? list?.[0]?.id ?? null;
  const bottom = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    if (!store) return;
    const { data } = await supabase.from("conversations").select(`*, contacts(${CONTACT_COLUMNS})`).eq("store_id", store.id)
      .order("last_message_at", { ascending: false }).limit(100);
    setList((data as Conversation[]) ?? []);
  }, [store]);

  const loadMsgs = useCallback(async () => {
    if (!current) return;
    const { data } = await supabase.from("messages").select("id, author, body, created_at, send_status, error")
      .eq("conversation_id", current).order("created_at").limit(500);
    setMsgs((data as Message[]) ?? []);
  }, [current]);

  usePolling(() => void loadList(), 5000);
  usePolling(() => void loadMsgs(), 3000);
  useEffect(() => {
    void loadList();
  }, [loadList]);
  useEffect(() => {
    setMsgs([]);
    void loadMsgs();
  }, [loadMsgs]);
  useEffect(() => bottom.current?.scrollIntoView({ block: "end" }), [msgs.length]);

  if (!list) return <Loading />;
  const conv = list.find((c) => c.id === current);
  const who = (c: Conversation) => c.contacts?.name || (c.contacts ? phoneText(c.contacts.phone) : t("customer"));
  const label: Record<Message["author"], string> = { customer: "", ai: t("ai"), owner: t("you"), system: t("automatic") };

  async function act(fn: () => PromiseLike<{ error: unknown }>) {
    setErr(null);
    const { error } = await fn();
    if (error) setErr(errorText(error));
    await Promise.all([loadList(), loadMsgs()]);
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!conv || !draft.trim()) return;
    setBusy(true);
    await act(() => supabase.rpc("owner_send_message", { p_conversation: conv.id, p_body: draft }));
    setDraft("");
    setBusy(false);
  }

  const setStatus = (status: Conversation["status"]) =>
    conv && act(() => supabase.rpc("set_conversation_status", { p_conversation: conv.id, p_status: status }));
  // Contato editado no painel: atualiza a lista sem esperar a próxima leitura.
  const setContact = (c: Contact) =>
    setList((l) => l && l.map((x) => (x.contacts?.id === c.id ? { ...x, contacts: { ...x.contacts!, ...c } } : x)));
  const toggleIgnore = () =>
    conv?.contacts && act(() => supabase.rpc("set_contact_ai_ignore", { p_contact: conv.contacts!.id, p_ignore: !conv.contacts!.ai_ignore }));

  return (
    <>
      <Header title={t("conversations")} />
      {list.length === 0 ? <div className="panel"><p className="small">{t("noConversations")}</p></div> : (
        <div className="inbox">
          <div className="panel clist">
            {list.map((c) => (
              <button key={c.id} aria-current={c.id === current} onClick={() => setParams({ c: c.id })}>
                <span className="av" aria-hidden="true">{initials(who(c))}</span>
                <span className="h">{who(c)}<span>{when(c.last_message_at, lang)}</span></span>
                <span className={`chip ${c.needs_owner ? "hot" : c.status === "ai" ? "okc" : ""}`}>
                  {c.needs_owner ? t("needsYou") : t(`conv_${c.status}` as TKey)}
                </span>
              </button>
            ))}
          </div>
          {conv && (
            <div className="panel stackv">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div className="row" style={{ flexWrap: "nowrap", gap: 12 }}>
                  <span className="av lg" aria-hidden="true">{initials(who(conv))}</span>
                  <div>
                    <b style={{ fontSize: 18 }}>{who(conv)}</b>
                    <div className="small">{conv.channel === "site" ? "Site" : "WhatsApp"} · {conv.contacts ? phoneText(conv.contacts.phone) : ""}</div>
                  </div>
                </div>
                <div className="row">
                  {conv.status !== "ai" && <button className="btn sm" onClick={() => setStatus("ai")}>{t("giveBackToAi")}</button>}
                  {conv.status === "ai" && <button className="btn ghost sm" onClick={() => setStatus("human")}>{t("takeOver")}</button>}
                  {conv.status !== "closed" && <button className="btn ghost sm" onClick={() => setStatus("closed")}>{t("closeConv")}</button>}
                </div>
              </div>
              {conv.needs_owner && conv.handoff_reason && <div className="note">{t("needsYou")}: {conv.handoff_reason}</div>}
              {conv.summary && <div className="sum">{conv.summary}</div>}
              <div className="msgs">
                {msgs.map((m) => m.author === "system" && m.send_status === null ? (
                  <div key={m.id} className="m event" role="note">
                    <Icon name="calendar" size={15} />
                    <span>{m.body}</span>
                  </div>
                ) : (
                  <div key={m.id} className={`m ${m.author}`}>
                    {label[m.author] && <small>{label[m.author]}</small>}
                    {m.body}
                    {(m.send_status === "pending" || m.send_status === "sending") && <span className="st">{t("sending")}</span>}
                    {m.send_status === "failed" && <span className="st bad">{t("notSent")}{m.error ? ` (${m.error})` : ""}</span>}
                  </div>
                ))}
                <div ref={bottom} />
              </div>
              {err && <p className="err" role="status">{err}</p>}
              {conv.channel === "whatsapp" && (
                <form className="composer" onSubmit={send}>
                  <textarea
                    aria-label={t("writeReply")}
                    placeholder={t("writeReply")}
                    rows={2}
                    value={draft}
                    maxLength={4000}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <button className="btn" disabled={busy || !draft.trim()}>{t("send")}</button>
                </form>
              )}
              {conv.channel === "whatsapp" && <p className="small" style={{ margin: 0 }}>{t("replyHint")}</p>}
            </div>
          )}
          {conv?.contacts && (
            <aside className="panel cpanel" aria-label={t("contactDetails")}>
              <div className="row" style={{ flexWrap: "nowrap", gap: 12 }}>
                <span className="av lg" aria-hidden="true">{initials(who(conv))}</span>
                <div>
                  <b style={{ fontSize: 17 }}>{who(conv)}</b>
                  <div><StageChip stage={conv.contacts.stage} /></div>
                </div>
              </div>
              <button type="button" className="switch" aria-pressed={!conv.contacts.ai_ignore} onClick={toggleIgnore}>
                <i />{conv.contacts.ai_ignore ? t("aiPausedContact") : t("aiActive")}
              </button>
              <dl className="facts">
                <div><dt>{t("contactPhone")}</dt><dd><a href={`https://wa.me/${conv.contacts.phone}`} target="_blank" rel="noreferrer">{phoneText(conv.contacts.phone)}</a></dd></div>
                {conv.contacts.email && <div><dt>{t("emailOpt")}</dt><dd>{conv.contacts.email}</dd></div>}
                <div><dt>{t("source")}</dt><dd>{sourceLabel(t, conv.contacts.source)}</dd></div>
                {conv.contacts.tags.length > 0 && <div><dt>{t("tags")}</dt><dd><span className="tags">{conv.contacts.tags.map((x) => <span key={x}>{x}</span>)}</span></dd></div>}
              </dl>
              <ContactExtras contact={conv.contacts} showChat={false} />
              <hr className="sep" />
              <ContactForm compact contact={conv.contacts} currency={storeCurrency(overview?.currency, store?.locale ?? "pt-BR")} onSaved={(c) => setContact(c)} />
              <Link className="small" to={`${base}/contatos?id=${conv.contacts.id}`}>{t("seeContact")}</Link>
            </aside>
          )}
        </div>
      )}
    </>
  );
}
