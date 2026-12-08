import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  APPOINTMENT_COLUMNS,
  STAGES,
  dateIn,
  dayLabel,
  errorText,
  moneyInput,
  parseMoney,
  phoneText,
  supabase,
  timeIn,
  when,
  type Appointment,
  type Contact,
  type Stage,
} from "../../lib";
import { useT, type TKey } from "../../i18n";
import { useStoreData } from "./StoreHome";

export const stageKey = (s: Stage) => `stage_${s}` as TKey;

export function StageChip({ stage }: { stage: Stage }) {
  const { t } = useT();
  return <span className={`chip s-${stage}`}>{t(stageKey(stage))}</span>;
}

export const SOURCES = ["whatsapp", "manual", "instagram", "indicacao", "site", "outro"] as const;
export function sourceLabel(t: (k: TKey) => string, source: string) {
  return (SOURCES as readonly string[]).includes(source) ? t(`source_${source}` as TKey) : source;
}

// Formulário do contato: etapa, valor, etiquetas e anotações. compact = painel ao lado da conversa.
export function ContactForm({ contact, currency, onSaved, compact }: {
  contact: Contact;
  currency: string;
  onSaved: (c: Contact) => void;
  compact?: boolean;
}) {
  const { t, lang } = useT();
  const [name, setName] = useState(contact.name ?? "");
  const [email, setEmail] = useState(contact.email ?? "");
  const [stage, setStage] = useState<Stage>(contact.stage);
  const [value, setValue] = useState(moneyInput(contact.deal_value_cents, lang));
  const [tags, setTags] = useState(contact.tags.join(", "));
  const [notes, setNotes] = useState(contact.notes);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // A lista de conversas é relida a cada poucos segundos: só reinicia o formulário se os dados mudaram de verdade.
  const sig = [contact.id, contact.name, contact.email, contact.stage, contact.deal_value_cents, contact.tags.join(","), contact.notes].join("|");
  useEffect(() => {
    setName(contact.name ?? "");
    setEmail(contact.email ?? "");
    setStage(contact.stage);
    setValue(moneyInput(contact.deal_value_cents, lang));
    setTags(contact.tags.join(", "));
    setNotes(contact.notes);
    setMsg(null);
  }, [sig, lang]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const cents = parseMoney(value);
    const tagList = tags.split(",").map((x) => x.trim()).filter(Boolean);
    const { error } = await supabase.rpc("update_contact", {
      p_contact: contact.id,
      p_name: name,
      p_email: email,
      p_stage: stage,
      p_deal_value_cents: cents ?? -1,
      p_tags: tagList,
      p_notes: notes,
    });
    setBusy(false);
    if (error) {
      setMsg({ ok: false, text: errorText(error) });
      return;
    }
    setMsg({ ok: true, text: t("saved") });
    onSaved({ ...contact, name: name.trim() || null, email: email.trim() || null, stage, deal_value_cents: cents, tags: [...new Set(tagList)], notes });
  }

  const id = contact.id.slice(0, 8);
  return (
    <form className="stackv cform" onSubmit={save}>
      {!compact && (
        <label className="f" htmlFor={`cn-${id}`}>{t("name")}
          <input id={`cn-${id}`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <div className={compact ? "stackv" : "fields"}>
        <label className="f" htmlFor={`cs-${id}`}>{t("stage")}
          <select id={`cs-${id}`} value={stage} onChange={(e) => setStage(e.target.value as Stage)}>
            {STAGES.map((s) => <option key={s} value={s}>{t(stageKey(s))}</option>)}
          </select>
        </label>
        <label className="f" htmlFor={`cv-${id}`}>{t("value")} ({currency})
          <input id={`cv-${id}`} inputMode="decimal" value={value} placeholder="0" onChange={(e) => setValue(e.target.value)} />
          {!compact && <small>{t("valueHint")}</small>}
        </label>
      </div>
      {!compact && (
        <label className="f" htmlFor={`ce-${id}`}>{t("emailOpt")}
          <input id={`ce-${id}`} type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} />
        </label>
      )}
      <label className="f" htmlFor={`ct-${id}`}>{t("tags")}
        <input id={`ct-${id}`} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="vip, …" />
        {!compact && <small>{t("tagsHint")}</small>}
      </label>
      <label className="f" htmlFor={`co-${id}`}>{t("notes")}
        <textarea id={`co-${id}`} rows={compact ? 3 : 4} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
      <div><button className={`btn${compact ? " sm" : ""}`} disabled={busy}>{t("save")}</button></div>
    </form>
  );
}

// Próximos horários do contato e botões de ação (conversa, marcar, pedir avaliação).
export function ContactExtras({ contact, showChat = true }: { contact: Contact; showChat?: boolean }) {
  const { t, lang } = useT();
  const { store, base } = useStoreData();
  const [appts, setAppts] = useState<Appointment[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const tz = store?.timezone ?? "America/Sao_Paulo";

  useEffect(() => {
    setMsg(null);
    supabase.from("appointments").select(APPOINTMENT_COLUMNS).eq("contact_id", contact.id).eq("status", "marcado")
      .gte("starts_at", new Date().toISOString()).order("starts_at").limit(3)
      .then(({ data }) => setAppts((data as unknown as Appointment[]) ?? []));
    if (showChat) {
      supabase.from("conversations").select("id").eq("contact_id", contact.id).order("last_message_at", { ascending: false }).limit(1)
        .then(({ data }) => setConvId((data?.[0] as { id: string } | undefined)?.id ?? null));
    }
  }, [contact.id, showChat]);

  async function askReview() {
    setMsg(null);
    const { error } = await supabase.rpc("request_review", { p_contact: contact.id });
    if (!error) return setMsg({ ok: true, text: t("reviewAsked") });
    const m = errorText(error);
    setMsg({ ok: false, text: m.includes("no_review_link") ? t("noReviewLink") : m.includes("opted_out") ? t("optedOut") : m });
  }

  return (
    <div className="stackv">
      <div>
        <div className="l2">{t("nextAppointment")}</div>
        {appts.length === 0 ? <p className="small" style={{ margin: 0 }}>{t("noAppointment")}</p> : appts.map((a) => (
          <Link key={a.id} className="aitem" to={`${base}/agenda?d=${dateIn(a.starts_at, tz)}`}>
            <span className="when"><b>{timeIn(a.starts_at, tz)}</b><small>{dayLabel(dateIn(a.starts_at, tz), lang, { weekday: "short", day: "numeric", month: "short" })}</small></span>
            <span className="what"><b>{a.title}</b></span>
          </Link>
        ))}
      </div>
      <div className="row">
        {showChat && convId && <Link className="btn ghost sm" to={`${base}/conversas?c=${convId}`}>{t("openChat")}</Link>}
        <Link className="btn ghost sm" to={`${base}/agenda?novo=${contact.id}`}>{t("bookTime")}</Link>
        <button type="button" className="btn ghost sm" onClick={() => void askReview()} disabled={contact.opted_out}>{t("askReview")}</button>
      </div>
      {contact.opted_out && <p className="small" style={{ margin: 0 }}>{t("optedOut")}</p>}
      {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
    </div>
  );
}

export function ContactFacts({ contact }: { contact: Contact }) {
  const { t, lang } = useT();
  return (
    <dl className="facts">
      <div><dt>{t("contactPhone")}</dt><dd><a href={`https://wa.me/${contact.phone}`} target="_blank" rel="noreferrer">{phoneText(contact.phone)}</a></dd></div>
      {contact.email && <div><dt>{t("emailOpt")}</dt><dd><a href={`mailto:${contact.email}`}>{contact.email}</a></dd></div>}
      <div><dt>{t("source")}</dt><dd>{sourceLabel(t, contact.source)}</dd></div>
      <div><dt>{t("created")}</dt><dd>{when(contact.created_at, lang)}</dd></div>
      <div><dt>{t("lastChange")}</dt><dd>{when(contact.stage_changed_at, lang)}</dd></div>
    </dl>
  );
}
