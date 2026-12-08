import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  APPOINTMENT_COLUMNS,
  addDays,
  calendarFeedUrl,
  dateIn,
  dayLabel,
  errorText,
  hm,
  money,
  moneyInput,
  num,
  parseMoney,
  phoneText,
  storeCurrency,
  supabase,
  timeIn,
  weekdayOf,
  ymd,
  zoned,
  zonedToUtc,
  type Appointment,
  type Hours,
  type Service,
} from "../../lib";
import { useT, type TKey } from "../../i18n";
import { CopyButton, Drawer, Header, Icon, Loading, Tabs } from "../../ui";
import { useStoreData } from "./StoreHome";

type Tab = "agenda" | "hours" | "sync";
type MiniContact = { id: string; name: string | null; phone: string };

const HOUR_PX = 56;
const toMin = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};

export default function StoreAgenda() {
  const { t } = useT();
  const { store } = useStoreData();
  const [params, setParams] = useSearchParams();
  // A aba fica no endereço (?aba=horarios), assim links de outras páginas abrem direto nela.
  const aba = params.get("aba");
  const tab: Tab = aba === "horarios" ? "hours" : aba === "celular" ? "sync" : "agenda";
  const setTab = (v: Tab) => setParams(v === "agenda" ? {} : { aba: v === "hours" ? "horarios" : "celular" });
  if (!store) return <Loading />;
  return (
    <>
      <Header title={t("navAgenda")} lede={t("agendaLede")} action={
        <Tabs label={t("navAgenda")} value={tab} onChange={setTab} options={[
          { id: "agenda", label: t("tabAgenda") },
          { id: "hours", label: t("tabHours") },
          { id: "sync", label: t("tabSync") },
        ]} />
      } />
      {tab === "agenda" && <Week />}
      {tab === "hours" && <HoursAndServices />}
      {tab === "sync" && <PhoneSync />}
    </>
  );
}

// ---------- Semana ----------

function Week() {
  const { t, lang } = useT();
  const { store } = useStoreData();
  const [params, setParams] = useSearchParams();
  const tz = store!.timezone;
  const now = zoned(Date.now(), tz);
  const today = ymd(now.y, now.m, now.d);
  const firstDay = lang === "en" ? 0 : 1; // domingo ou segunda
  const startOf = (d: string) => addDays(d, -((weekdayOf(d) - firstDay + 7) % 7));
  const [weekStart, setWeekStart] = useState(() => startOf(params.get("d") ?? today));
  const [appts, setAppts] = useState<Appointment[] | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [editing, setEditing] = useState<Appointment | "new" | null>(params.get("novo") ? "new" : null);
  const [draft, setDraft] = useState<{ date: string; time: string; contactId?: string } | null>(
    params.get("novo") ? { date: today, time: "", contactId: params.get("novo") ?? undefined } : null,
  );
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  const load = useCallback(async () => {
    const [y, m, d] = weekStart.split("-").map(Number);
    const from = zonedToUtc(y, m, d, 0, 0, tz);
    const [ey, em, ed] = addDays(weekStart, 7).split("-").map(Number);
    const to = zonedToUtc(ey, em, ed, 0, 0, tz);
    const { data } = await supabase.from("appointments").select(APPOINTMENT_COLUMNS).eq("store_id", store!.id)
      .neq("status", "cancelado").gte("starts_at", from.toISOString()).lt("starts_at", to.toISOString()).order("starts_at");
    setAppts((data as unknown as Appointment[]) ?? []);
  }, [weekStart, tz, store]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    supabase.from("services").select("*").eq("store_id", store!.id).order("sort").order("name")
      .then(({ data }) => setServices((data as Service[]) ?? []));
  }, [store]);

  const hours = store!.booking_hours ?? {};
  // Faixa de horas mostrada: do primeiro horário de abertura ao último de fechamento (ou 8h–19h).
  const range = useMemo(() => {
    let lo = 24 * 60;
    let hi = 0;
    for (const ranges of Object.values(hours)) for (const [a, b] of ranges) {
      lo = Math.min(lo, toMin(a));
      hi = Math.max(hi, toMin(b));
    }
    for (const a of appts ?? []) {
      lo = Math.min(lo, toMin(timeIn(a.starts_at, tz)));
      hi = Math.max(hi, toMin(timeIn(a.starts_at, tz)) + (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000);
    }
    if (hi <= lo) return { lo: 8 * 60, hi: 19 * 60 };
    return { lo: Math.floor(lo / 60) * 60, hi: Math.min(24 * 60, Math.ceil(hi / 60) * 60) };
  }, [hours, appts, tz]);

  if (!appts) return <Loading />;
  const byDay = (d: string) => appts.filter((a) => dateIn(a.starts_at, tz) === d);
  const pxPerMin = HOUR_PX / 60;
  const nowMin = now.h * 60 + now.min;
  const weekLabel = `${dayLabel(days[0], lang, { day: "numeric", month: "short" })} – ${dayLabel(days[6], lang, { day: "numeric", month: "short", year: "numeric" })}`;

  const openNew = (date: string, time = "") => {
    setDraft({ date, time });
    setEditing("new");
  };
  const close = () => {
    setEditing(null);
    setDraft(null);
    if (params.get("novo")) {
      const next = new URLSearchParams(params);
      next.delete("novo");
      setParams(next, { replace: true });
    }
  };

  return (
    <div className="stackv">
      <div className="toolbar">
        <div className="row" style={{ gap: 6 }}>
          <button className="iconbtn" onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label={t("prevWeek")} title={t("prevWeek")}><Icon name="left" size={18} /></button>
          <button className="btn ghost sm" onClick={() => setWeekStart(startOf(today))}>{t("today")}</button>
          <button className="iconbtn" onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label={t("nextWeek")} title={t("nextWeek")}><Icon name="right" size={18} /></button>
        </div>
        <b className="wk">{weekLabel}</b>
        <span className="small">{appts.length ? t("bookingsInWeek", { n: num(appts.length, lang) }) : t("noBookingsWeek")}</span>
        <button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => openNew(weekStart <= today && today <= days[6] ? today : weekStart)}>
          <Icon name="plus" size={16} />{t("newAppointment")}
        </button>
      </div>
      {!store!.booking_enabled && (
        <p className="small" style={{ margin: 0 }}>{t("needsBooking")} <button className="linkbtn" onClick={() => setParams({ aba: "horarios" })}>{t("tabHours")}</button></p>
      )}

      {/* Grade da semana (computador e tablet) */}
      <div className="panel week" style={{ ["--hours" as string]: (range.hi - range.lo) / 60 }}>
        <div className="wgrid">
          <div className="whead" />
          {days.map((d) => (
            <div key={d} className={`whead${d === today ? " today" : ""}`}>
              <small>{dayLabel(d, lang, { weekday: "short" })}</small>
              <b>{Number(d.slice(8))}</b>
            </div>
          ))}
          <div className="wtimes" style={{ height: (range.hi - range.lo) * pxPerMin }}>
            {Array.from({ length: (range.hi - range.lo) / 60 }, (_, i) => (
              <span key={i} style={{ top: i * HOUR_PX }}>{hm(range.lo / 60 + i, 0)}</span>
            ))}
          </div>
          {days.map((d) => {
            const open = hours[String(weekdayOf(d))] ?? [];
            return (
              <div
                key={d}
                className={`wday${d === today ? " today" : ""}`}
                style={{ height: (range.hi - range.lo) * pxPerMin }}
                onClick={(e) => {
                  if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("openr")) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const min = range.lo + (e.clientY - rect.top) / pxPerMin;
                  const slot = store!.booking_slot_min || 30;
                  const snapped = Math.floor(min / slot) * slot;
                  openNew(d, hm(Math.floor(snapped / 60), snapped % 60));
                }}
              >
                {open.map(([a, b]) => (
                  <i key={a} className="openr" style={{ top: (toMin(a) - range.lo) * pxPerMin, height: (toMin(b) - toMin(a)) * pxPerMin }} />
                ))}
                {d === today && nowMin >= range.lo && nowMin <= range.hi && <i className="nowl" style={{ top: (nowMin - range.lo) * pxPerMin }} aria-hidden="true" />}
                {byDay(d).map((a) => {
                  const start = toMin(timeIn(a.starts_at, tz));
                  const dur = (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className={`ablock st-${a.status}${a.created_by === "ia" ? " ia" : ""}${dur * pxPerMin < 40 ? " short" : ""}`}
                      style={{ top: (start - range.lo) * pxPerMin + 1, height: Math.max(22, dur * pxPerMin - 2) }}
                      onClick={() => setEditing(a)}
                      title={`${timeIn(a.starts_at, tz)} ${a.title}${a.contacts?.name ? ` · ${a.contacts.name}` : ""}`}
                    >
                      <b>{timeIn(a.starts_at, tz)}</b> {a.title}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Lista por dia (celular) */}
      <div className="wlist">
        {days.map((d) => {
          const items = byDay(d);
          const closed = (hours[String(weekdayOf(d))] ?? []).length === 0;
          return (
            <div key={d} className={`panel wl${d === today ? " today" : ""}`}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b>{dayLabel(d, lang, { weekday: "long", day: "numeric", month: "short" })}</b>
                {closed && !items.length ? <span className="small">{t("closedDay")}</span> : (
                  <button className="iconbtn" onClick={() => openNew(d)} aria-label={`${t("newAppointment")}: ${dayLabel(d, lang)}`}><Icon name="plus" size={18} /></button>
                )}
              </div>
              {items.map((a) => (
                <button key={a.id} type="button" className="aitem" onClick={() => setEditing(a)}>
                  <span className="when"><b>{timeIn(a.starts_at, tz)}</b><small>{timeIn(a.ends_at, tz)}</small></span>
                  <span className="what"><b>{a.title}</b>{a.contacts && <small>{a.contacts.name || phoneText(a.contacts.phone)}</small>}</span>
                  {a.status !== "marcado" ? <span className={`chip ${a.status === "faltou" ? "hot" : ""}`}>{t(`st_${a.status}` as TKey)}</span>
                    : a.created_by === "ia" && <span className="chip okc">{t("byAi")}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </div>

      <Drawer open={editing !== null} title={editing === "new" ? t("newAppointment") : t("editAppointment")} onClose={close}>
        {editing !== null && (
          <AppointmentForm
            key={editing === "new" ? `new-${draft?.date}-${draft?.time}` : editing.id}
            appt={editing === "new" ? null : editing}
            draft={draft}
            services={services}
            week={appts}
            onDone={async () => {
              close();
              await load();
            }}
          />
        )}
      </Drawer>
    </div>
  );
}

function AppointmentForm({ appt, draft, services, week, onDone }: {
  appt: Appointment | null;
  draft: { date: string; time: string; contactId?: string } | null;
  services: Service[];
  week: Appointment[];
  onDone: () => void | Promise<void>;
}) {
  const { t, lang } = useT();
  const { store, overview, base } = useStoreData();
  const tz = store!.timezone;
  const slot = store!.booking_slot_min || 30;
  const active = services.filter((s) => s.active || s.id === appt?.service_id);
  const [contacts, setContacts] = useState<MiniContact[]>([]);
  const [filter, setFilter] = useState("");
  const [contactId, setContactId] = useState(appt?.contact_id ?? draft?.contactId ?? "");
  const [serviceId, setServiceId] = useState(appt?.service_id ?? "");
  const [date, setDate] = useState(appt ? dateIn(appt.starts_at, tz) : draft?.date ?? "");
  const [time, setTime] = useState(appt ? timeIn(appt.starts_at, tz) : draft?.time || firstOpen(store!.booking_hours, draft?.date ?? ""));
  const [duration, setDuration] = useState(appt ? Math.round((Date.parse(appt.ends_at) - Date.parse(appt.starts_at)) / 60_000) : slot);
  const [title, setTitle] = useState(appt?.title ?? "");
  const [notes, setNotes] = useState(appt?.notes ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.from("contacts").select("id, name, phone").eq("store_id", store!.id).eq("ai_ignore", false)
      .order("name", { nullsFirst: false }).limit(2000).then(({ data }) => setContacts((data as MiniContact[]) ?? []));
  }, [store]);

  const contact = contacts.find((c) => c.id === contactId);
  const service = active.find((s) => s.id === serviceId);
  const autoTitle = [service?.name, contact ? (contact.name ?? contact.phone).split(" ")[0] : null].filter(Boolean).join(" · ");
  const shown = contacts.filter((c) => c.id === contactId || !filter.trim() ||
    (c.name ?? "").toLowerCase().includes(filter.toLowerCase()) || c.phone.includes(filter.replace(/\D/g, "") || "§"));

  const startEnd = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
    const [y, m, d] = date.split("-").map(Number);
    const [h, mi] = time.split(":").map(Number);
    const s = zonedToUtc(y, m, d, h, mi, tz);
    return { s, e: new Date(s.getTime() + Math.max(5, duration) * 60_000) };
  };
  const se = startEnd();
  const conflict = se && week.some((a) => a.id !== appt?.id && a.status !== "cancelado" &&
    Date.parse(a.starts_at) < se.e.getTime() && Date.parse(a.ends_at) > se.s.getTime());

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!se) return;
    setBusy(true);
    setErr(null);
    const row = {
      contact_id: contactId || null,
      service_id: serviceId || null,
      title: (title.trim() || autoTitle || t("newAppointment")).slice(0, 120),
      starts_at: se.s.toISOString(),
      ends_at: se.e.toISOString(),
      notes,
    };
    const { error } = appt
      ? await supabase.from("appointments").update(row).eq("id", appt.id)
      : await supabase.from("appointments").insert({ ...row, store_id: store!.id, created_by: "dono" });
    setBusy(false);
    if (error) return setErr(errorText(error));
    await onDone();
  }

  async function setStatus(status: Appointment["status"]) {
    const { error } = await supabase.from("appointments").update({ status }).eq("id", appt!.id);
    if (error) return setErr(errorText(error));
    await onDone();
  }

  async function remove() {
    if (!confirm(t("confirmDelete"))) return;
    const { error } = await supabase.from("appointments").delete().eq("id", appt!.id);
    if (error) return setErr(errorText(error));
    await onDone();
  }

  const currency = storeCurrency(overview?.currency, store!.locale);
  return (
    <form className="stackv" onSubmit={save}>
      {appt && (
        <div className="row">
          <span className={`chip ${appt.status === "faltou" ? "hot" : appt.status === "concluido" ? "okc" : ""}`}>{t(`st_${appt.status}` as TKey)}</span>
          {appt.created_by === "ia" && <span className="chip okc">{t("byAi")}</span>}
        </div>
      )}
      <label className="f" htmlFor="ap-cf">{t("contactField")}
        <input id="ap-cf" type="search" placeholder={t("searchContacts")} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select aria-label={t("contactField")} value={contactId} onChange={(e) => setContactId(e.target.value)}>
          <option value="">{t("noContactOpt")}</option>
          {shown.slice(0, 300).map((c) => <option key={c.id} value={c.id}>{c.name ? `${c.name} · ${phoneText(c.phone)}` : phoneText(c.phone)}</option>)}
        </select>
      </label>
      <label className="f" htmlFor="ap-sv">{t("service")}
        <select id="ap-sv" value={serviceId} onChange={(e) => {
          setServiceId(e.target.value);
          const s = active.find((x) => x.id === e.target.value);
          if (s) setDuration(s.duration_min);
        }}>
          <option value="">{t("noServiceOpt")}</option>
          {active.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.duration_min} min{s.price_cents != null ? ` · ${money(s.price_cents, currency, lang)}` : ""}</option>)}
        </select>
      </label>
      <div className="fields f3 dt">
        <label className="f" htmlFor="ap-d">{t("dateField")}
          <input id="ap-d" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="f" htmlFor="ap-t">{t("timeField")}
          <input id="ap-t" type="time" required step={slot * 60} value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label className="f" htmlFor="ap-du">{t("durationField")}
          <input id="ap-du" type="number" min={5} max={720} step={5} required value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        </label>
      </div>
      <label className="f" htmlFor="ap-ti">{t("titleField")}
        <input id="ap-ti" value={title} maxLength={120} placeholder={autoTitle || t("newAppointment")} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="f" htmlFor="ap-no">{t("notesField")}
        <textarea id="ap-no" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {conflict && <p className="warn" role="status">{t("conflict")}</p>}
      {err && <p className="err" role="status">{err}</p>}
      <div className="row">
        <button className="btn" disabled={busy || !se}>{t("save")}</button>
        {appt?.contact_id && <Link className="btn ghost" to={`${base}/contatos?id=${appt.contact_id}`}>{t("seeContact")}</Link>}
      </div>
      {appt && (
        <>
          <hr className="sep" />
          <div className="row">
            {appt.status === "marcado" ? (
              <>
                <button type="button" className="btn ghost sm" onClick={() => void setStatus("concluido")}>{t("markDone")}</button>
                <button type="button" className="btn ghost sm" onClick={() => void setStatus("faltou")}>{t("markNoShow")}</button>
                <button type="button" className="btn ghost sm" onClick={() => void setStatus("cancelado")}>{t("cancelAppt")}</button>
              </>
            ) : (
              <button type="button" className="btn ghost sm" onClick={() => void setStatus("marcado")}>{t("reopenAppt")}</button>
            )}
            <button type="button" className="btn ghost sm danger" onClick={() => void remove()}>{t("deleteAppt")}</button>
          </div>
        </>
      )}
    </form>
  );
}

// Primeiro horário de abertura do dia (para já sugerir no formulário).
function firstOpen(hours: Hours, date: string) {
  if (!date) return "";
  return (hours?.[String(weekdayOf(date))] ?? [])[0]?.[0] ?? "";
}

// ---------- Horários e serviços ----------

const SLOT_OPTIONS = [10, 15, 20, 30, 45, 60];
const NOTICE_OPTIONS = [0, 30, 60, 120, 240, 720, 1440];
const AHEAD_OPTIONS = [7, 14, 21, 30, 60, 90];

function HoursAndServices() {
  const { t, lang } = useT();
  const { store, reload } = useStoreData();
  const s = store!;
  const [hours, setHours] = useState<Hours>(s.booking_hours ?? {});
  const [slot, setSlot] = useState(s.booking_slot_min);
  const [notice, setNotice] = useState(s.booking_min_notice_min);
  const [ahead, setAhead] = useState(s.booking_days_ahead);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const order = lang === "en" ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
  // 2026-12-06 é domingo: dá o nome de cada dia da semana no idioma da tela.
  const dayName = (wd: number) => {
    const s = dayLabel(addDays("2026-12-06", wd), lang, { weekday: "long" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  async function toggleBooking() {
    await supabase.rpc("update_store_automation", { p_store: s.id, p_settings: { booking_enabled: !s.booking_enabled } });
    await reload();
  }

  async function saveHours(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const clean: Hours = {};
    for (let wd = 0; wd < 7; wd++) clean[String(wd)] = (hours[String(wd)] ?? []).filter(([a, b]) => a && b && a < b);
    const { error } = await supabase.rpc("update_store_automation", {
      p_store: s.id,
      p_settings: { booking_hours: clean, booking_slot_min: slot, booking_min_notice_min: notice, booking_days_ahead: ahead },
    });
    setMsg(error ? { ok: false, text: errorText(error) } : { ok: true, text: t("saved") });
    await reload();
  }

  const setRange = (wd: number, i: number, which: 0 | 1, v: string) =>
    setHours((h) => {
      const list = [...(h[String(wd)] ?? [])];
      const r: [string, string] = [...list[i]] as [string, string];
      r[which] = v;
      list[i] = r;
      return { ...h, [String(wd)]: list };
    });
  const addRange = (wd: number) =>
    setHours((h) => {
      const list = h[String(wd)] ?? [];
      const last = list[list.length - 1];
      const next: [string, string] = last ? [last[1] < "23:00" ? last[1] : "09:00", "18:00"] : ["09:00", "18:00"];
      return { ...h, [String(wd)]: [...list, next] };
    });
  const removeRange = (wd: number, i: number) =>
    setHours((h) => ({ ...h, [String(wd)]: (h[String(wd)] ?? []).filter((_, j) => j !== i) }));

  return (
    <div className="stackv" style={{ maxWidth: 920 }}>
      <div className="panel stackv">
        <button type="button" className="switch" aria-pressed={s.booking_enabled} onClick={() => void toggleBooking()}>
          <i />{s.booking_enabled ? t("bookingOn") : t("bookingOff")}
        </button>
        <p className="small" style={{ margin: 0 }}>{t("bookingHint")}</p>
      </div>
      <form className="panel stackv" onSubmit={saveHours}>
        <h2 style={{ margin: 0 }}>{t("openingHours")}</h2>
        <div className="hours">
          {order.map((wd) => {
            const list = hours[String(wd)] ?? [];
            return (
              <div key={wd} className="hrow">
                <label className="hday">
                  <input type="checkbox" checked={list.length > 0} onChange={(e) =>
                    setHours((h) => ({ ...h, [String(wd)]: e.target.checked ? [["09:00", "18:00"]] : [] }))} />
                  <span>{dayName(wd)}</span>
                </label>
                <div className="hranges">
                  {list.length === 0 && <span className="small">{t("closedDay")}</span>}
                  {list.map(([a, b], i) => (
                    <span key={i} className="hrange">
                      <input type="time" aria-label={`${dayName(wd)} ${i + 1}: ${t("rangeFrom")}`} value={a} onChange={(e) => setRange(wd, i, 0, e.target.value)} />
                      <span aria-hidden="true">–</span>
                      <input type="time" aria-label={`${dayName(wd)} ${i + 1}: ${t("rangeTo")}`} value={b} onChange={(e) => setRange(wd, i, 1, e.target.value)} />
                      <button type="button" className="iconbtn sm" onClick={() => removeRange(wd, i)} aria-label={t("removeRange")} title={t("removeRange")}><Icon name="x" size={16} /></button>
                    </span>
                  ))}
                  {list.length > 0 && list.length < 4 && <button type="button" className="linkbtn" onClick={() => addRange(wd)}>{t("addRange")}</button>}
                </div>
              </div>
            );
          })}
        </div>
        <div className="fields f3">
          <label className="f" htmlFor="bk-slot">{t("slotSize")}
            <select id="bk-slot" value={slot} onChange={(e) => setSlot(Number(e.target.value))}>
              {SLOT_OPTIONS.map((n) => <option key={n} value={n}>{t("minutesN", { n })}</option>)}
            </select>
          </label>
          <label className="f" htmlFor="bk-notice">{t("minNotice")}
            <select id="bk-notice" value={notice} onChange={(e) => setNotice(Number(e.target.value))}>
              {NOTICE_OPTIONS.map((n) => <option key={n} value={n}>{n < 60 ? t("minutesN", { n }) : t("hoursN", { n: n / 60 })}</option>)}
            </select>
          </label>
          <label className="f" htmlFor="bk-ahead">{t("daysAhead")}
            <select id="bk-ahead" value={ahead} onChange={(e) => setAhead(Number(e.target.value))}>
              {AHEAD_OPTIONS.map((n) => <option key={n} value={n}>{t("daysN", { n })}</option>)}
            </select>
          </label>
        </div>
        {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
        <div><button className="btn">{t("save")}</button></div>
      </form>
      <Services />
    </div>
  );
}

function Services() {
  const { t, lang } = useT();
  const { store, overview } = useStoreData();
  const [list, setList] = useState<Service[] | null>(null);
  const [name, setName] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [price, setPrice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const currency = storeCurrency(overview?.currency, store!.locale);

  const load = useCallback(async () => {
    const { data } = await supabase.from("services").select("*").eq("store_id", store!.id).order("sort").order("name");
    setList((data as Service[]) ?? []);
  }, [store]);
  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const { error } = await supabase.from("services").insert({
      store_id: store!.id, name: name.trim(), duration_min: minutes, price_cents: parseMoney(price), sort: (list?.length ?? 0) + 1,
    });
    if (error) return setErr(errorText(error));
    setName("");
    setPrice("");
    await load();
  }

  async function update(id: string, patch: Partial<Service>) {
    setList((l) => l && l.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const { error } = await supabase.from("services").update(patch).eq("id", id);
    if (error) {
      setErr(errorText(error));
      await load();
    }
  }

  async function remove(id: string) {
    const { error } = await supabase.from("services").delete().eq("id", id);
    if (error) return setErr(errorText(error));
    await load();
  }

  if (!list) return <Loading />;
  return (
    <div className="panel stackv">
      <div>
        <h2 style={{ marginBottom: 4 }}>{t("services")}</h2>
        <p className="small" style={{ margin: 0 }}>{t("servicesHint")}</p>
      </div>
      {list.length === 0 ? <p className="small" style={{ margin: 0 }}>{t("noServices")}</p> : (
        <div className="tw">
          <table className="stack svc">
            <thead><tr><th>{t("serviceName")}</th><th>{t("minutesCol")}</th><th>{t("priceOpt")} ({currency})</th><th>{t("activeCol")}</th><th /></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td data-l={t("serviceName")}>
                    <input aria-label={t("serviceName")} defaultValue={s.name} maxLength={80}
                      onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.name && void update(s.id, { name: e.target.value.trim() })} />
                  </td>
                  <td data-l={t("minutesCol")}>
                    <input aria-label={t("minutesCol")} type="number" min={5} max={600} step={5} defaultValue={s.duration_min}
                      onBlur={(e) => Number(e.target.value) !== s.duration_min && Number(e.target.value) >= 5 && void update(s.id, { duration_min: Number(e.target.value) })} />
                  </td>
                  <td data-l={t("priceOpt")}>
                    <input aria-label={t("priceOpt")} inputMode="decimal" defaultValue={moneyInput(s.price_cents, lang)}
                      onBlur={(e) => parseMoney(e.target.value) !== s.price_cents && void update(s.id, { price_cents: parseMoney(e.target.value) })} />
                  </td>
                  <td data-l={t("activeCol")}>
                    <input type="checkbox" aria-label={`${t("activeCol")}: ${s.name}`} checked={s.active} onChange={(e) => void update(s.id, { active: e.target.checked })} />
                  </td>
                  <td><button type="button" className="btn ghost sm" onClick={() => void remove(s.id)}>{t("remove")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form className="addsvc" onSubmit={add}>
        <label className="f" htmlFor="sv-n">{t("serviceName")}
          <input id="sv-n" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder={lang === "en" ? "Haircut" : "Corte"} />
        </label>
        <label className="f" htmlFor="sv-m">{t("minutesCol")}
          <input id="sv-m" type="number" min={5} max={600} step={5} required value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
        </label>
        <label className="f" htmlFor="sv-p">{t("priceOpt")}
          <input id="sv-p" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="45" />
        </label>
        <button className="btn" disabled={!name.trim()}><Icon name="plus" size={16} />{t("addService")}</button>
      </form>
      {err && <p className="err" role="status">{err}</p>}
    </div>
  );
}

// ---------- No celular ----------

function PhoneSync() {
  const { t } = useT();
  const { store, reload } = useStoreData();
  const url = calendarFeedUrl(store!.calendar_token);
  const webcal = url.replace(/^https:/, "webcal:");
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;

  async function reset() {
    if (!confirm(t("confirmResetLink"))) return;
    await supabase.rpc("reset_calendar_token", { p_store: store!.id });
    await reload();
  }

  return (
    <div className="panel stackv" style={{ maxWidth: 820 }}>
      <div>
        <h2 style={{ marginBottom: 4 }}>{t("syncTitle")}</h2>
        <p className="small" style={{ margin: 0 }}>{t("syncLede")}</p>
      </div>
      <div className="row">
        <a className="btn" href={webcal}><Icon name="calendar" size={18} />{t("openIphone")}</a>
        <a className="btn ghost" href={google} target="_blank" rel="noreferrer">{t("openGoogle")}</a>
      </div>
      <div className="secret" style={{ fontSize: 14 }}>{url}</div>
      <div className="row">
        <CopyButton text={url} />
        <button type="button" className="btn ghost sm" onClick={() => void reset()}>{t("resetLink")}</button>
      </div>
      <p className="small" style={{ margin: 0 }}>{t("syncSecret")}</p>
      <ol className="steps">
        <li>{t("syncIphone")}</li>
        <li>{t("syncGoogle")}</li>
      </ol>
      <p className="small" style={{ margin: 0 }}>{t("syncDelay")}</p>
    </div>
  );
}
