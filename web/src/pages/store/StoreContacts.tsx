import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CONTACT_COLUMNS,
  STAGES,
  errorText,
  initials,
  money,
  num,
  phoneText,
  storeCurrency,
  supabase,
  when,
  type Contact,
  type Stage,
} from "../../lib";
import { useT } from "../../i18n";
import { Drawer, Header, Icon, Loading, Tabs } from "../../ui";
import { useStoreData } from "./StoreHome";
import { ContactExtras, ContactFacts, ContactForm, SOURCES, StageChip, sourceLabel, stageKey } from "./ContactPanel";

type View = "board" | "list";

export default function StoreContacts() {
  const { t, lang } = useT();
  const { store, overview } = useStoreData();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<Contact[] | null>(null);
  const [q, setQ] = useState("");
  const [stage, setStage] = useState<Stage | "">("");
  const [view, setView] = useState<View>(() => (window.matchMedia("(max-width: 700px)").matches ? "list" : "board"));
  const [err, setErr] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<Stage | null>(null);
  const openId = params.get("id");
  const creating = params.get("novo") === "1";
  const currency = storeCurrency(overview?.currency, store?.locale ?? "pt-BR");

  const load = useCallback(async () => {
    if (!store) return;
    const { data, error } = await supabase.from("contacts").select(CONTACT_COLUMNS).eq("store_id", store.id)
      .order("created_at", { ascending: false }).limit(2000);
    if (error) setErr(errorText(error));
    setRows((data as Contact[]) ?? []);
  }, [store]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!rows) return [];
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    return rows.filter((c) => {
      if (stage && c.stage !== stage) return false;
      if (!needle) return true;
      return (
        (c.name ?? "").toLowerCase().includes(needle) ||
        (c.email ?? "").toLowerCase().includes(needle) ||
        c.tags.some((x) => x.toLowerCase().includes(needle)) ||
        (digits.length >= 3 && c.phone.includes(digits))
      );
    });
  }, [rows, q, stage]);

  if (!store || !rows) return <Loading />;
  const open = rows.find((c) => c.id === openId) ?? null;

  const closeDrawer = () => {
    const next = new URLSearchParams(params);
    next.delete("id");
    next.delete("novo");
    setParams(next, { replace: true });
  };
  const openContact = (id: string) => setParams({ id });

  async function move(c: Contact, to: Stage) {
    if (c.stage === to) return;
    setErr(null);
    setRows((r) => r && r.map((x) => (x.id === c.id ? { ...x, stage: to } : x)));
    const { error } = await supabase.rpc("update_contact", {
      p_contact: c.id, p_name: null, p_email: null, p_stage: to, p_deal_value_cents: null, p_tags: null, p_notes: null,
    });
    if (error) {
      setErr(errorText(error));
      void load();
    }
  }

  const saved = (c: Contact) => setRows((r) => r && r.map((x) => (x.id === c.id ? { ...x, ...c } : x)));
  const who = (c: Contact) => c.name || phoneText(c.phone);

  return (
    <>
      <Header
        title={t("navContacts")}
        lede={t("contactsLede")}
        action={<button className="btn" onClick={() => setParams({ novo: "1" })}><Icon name="plus" size={18} />{t("newContact")}</button>}
      />
      <div className="toolbar">
        <label className="searchf">
          <Icon name="search" size={18} />
          <input type="search" aria-label={t("searchContacts")} placeholder={t("searchContacts")} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <select aria-label={t("stage")} value={stage} onChange={(e) => setStage(e.target.value as Stage | "")} style={{ width: "auto" }}>
          <option value="">{t("allStages")}</option>
          {STAGES.map((s) => <option key={s} value={s}>{t(stageKey(s))}</option>)}
        </select>
        <Tabs label={t("navContacts")} value={view} onChange={setView} options={[{ id: "board", label: t("viewBoard") }, { id: "list", label: t("viewList") }]} />
        <span className="small" style={{ marginLeft: "auto" }}>{t("contactCount", { n: num(filtered.length, lang) })}</span>
      </div>
      {err && <p className="err" role="status" style={{ marginBottom: 12 }}>{err}</p>}

      {rows.length === 0 ? (
        <div className="panel"><p className="small" style={{ margin: 0 }}>{t("noContacts")}</p></div>
      ) : view === "board" ? (
        <>
          <div className="board">
            {STAGES.filter((s) => !stage || s === stage).map((s) => {
              const items = filtered.filter((c) => c.stage === s);
              const value = items.reduce((sum, c) => sum + (c.deal_value_cents ?? 0), 0);
              return (
                <section
                  key={s}
                  className={`bcol${dragOver === s ? " over" : ""}`}
                  aria-label={t(stageKey(s))}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(s);
                  }}
                  onDragLeave={() => setDragOver((v) => (v === s ? null : v))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(null);
                    const c = rows.find((x) => x.id === e.dataTransfer.getData("text/plain"));
                    if (c) void move(c, s);
                  }}
                >
                  <header>
                    <StageChip stage={s} />
                    <span className="small">{num(items.length, lang)}{value > 0 ? ` · ${money(value, currency, lang)}` : ""}</span>
                  </header>
                  <div className="bcards">
                    {items.slice(0, 200).map((c) => (
                      <article
                        key={c.id}
                        className="bcard"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", c.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                      >
                        <button type="button" className="bopen" onClick={() => openContact(c.id)}>
                          <span className="av" aria-hidden="true">{initials(c.name || "#")}</span>
                          <span>
                            <b>{who(c)}</b>
                            <small>{c.deal_value_cents != null ? money(c.deal_value_cents, currency, lang) : sourceLabel(t, c.source)}</small>
                          </span>
                        </button>
                        {c.tags.length > 0 && <div className="tags">{c.tags.slice(0, 3).map((x) => <span key={x}>{x}</span>)}</div>}
                        <label className="bmove">
                          <span className="sr">{t("moveTo")}</span>
                          <select value={c.stage} onChange={(e) => void move(c, e.target.value as Stage)} aria-label={`${t("moveTo")}: ${who(c)}`}>
                            {STAGES.map((x) => <option key={x} value={x}>{t(stageKey(x))}</option>)}
                          </select>
                        </label>
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
          <p className="small" style={{ marginTop: 10 }}>{t("dragHint")}</p>
        </>
      ) : (
        <div className="panel">
          {filtered.length === 0 ? <p className="small" style={{ margin: 0 }}>{t("noMatch")}</p> : (
            <div className="tw">
              <table className="stack">
                <thead>
                  <tr>
                    <th>{t("name")}</th>
                    <th>{t("stage")}</th>
                    <th className="n">{t("value")}</th>
                    <th>{t("tags")}</th>
                    <th>{t("source")}</th>
                    <th>{t("created")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, 500).map((c) => (
                    <tr key={c.id} className="link" onClick={() => openContact(c.id)}>
                      <td data-l={t("name")}>
                        <button type="button" className="linkbtn" onClick={(e) => { e.stopPropagation(); openContact(c.id); }}>
                          <b>{who(c)}</b>
                        </button>
                        {c.name && <div className="small">{phoneText(c.phone)}</div>}
                      </td>
                      <td data-l={t("stage")}><StageChip stage={c.stage} /></td>
                      <td data-l={t("value")} className="n">{c.deal_value_cents != null ? money(c.deal_value_cents, currency, lang) : "—"}</td>
                      <td data-l={t("tags")}>{c.tags.length ? <span className="tags">{c.tags.map((x) => <span key={x}>{x}</span>)}</span> : "—"}</td>
                      <td data-l={t("source")}>{sourceLabel(t, c.source)}</td>
                      <td data-l={t("created")} className="nw">{when(c.created_at, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Drawer open={!!open} title={open ? who(open) : t("contactDetails")} onClose={closeDrawer}>
        {open && (
          <div className="stackv">
            <ContactFacts contact={open} />
            <ContactExtras contact={open} />
            <hr className="sep" />
            <ContactForm contact={open} currency={currency} onSaved={saved} />
          </div>
        )}
      </Drawer>
      <Drawer open={creating} title={t("newContact")} onClose={closeDrawer}>
        {creating && (
          <NewContact
            onCreated={async (id) => {
              await load();
              setParams({ id }, { replace: true });
            }}
          />
        )}
      </Drawer>
    </>
  );
}

function NewContact({ onCreated }: { onCreated: (id: string) => void | Promise<void> }) {
  const { t } = useT();
  const { store } = useStoreData();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [source, setSource] = useState<string>("manual");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.rpc("create_contact", { p_store: store!.id, p_name: name, p_phone: phone, p_email: email, p_source: source });
    setBusy(false);
    if (error) return setErr(errorText(error).includes("invalid phone") ? t("invalidPhone") : errorText(error));
    await onCreated(data as string);
  }

  return (
    <form className="stackv" onSubmit={submit}>
      <label className="f" htmlFor="nc-name">{t("name")}
        <input id="nc-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </label>
      <label className="f" htmlFor="nc-phone">{t("contactPhone")}
        <input id="nc-phone" type="tel" inputMode="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 98888-7777" />
      </label>
      <label className="f" htmlFor="nc-email">{t("emailOpt")}
        <input id="nc-email" type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="f" htmlFor="nc-src">{t("source")}
        <select id="nc-src" value={source} onChange={(e) => setSource(e.target.value)}>
          {SOURCES.filter((s) => s !== "whatsapp").map((s) => <option key={s} value={s}>{sourceLabel(t, s)}</option>)}
        </select>
      </label>
      {err && <p className="err" role="status">{err}</p>}
      <div><button className="btn" disabled={busy || !phone.trim()}>{t("newContact")}</button></div>
    </form>
  );
}
