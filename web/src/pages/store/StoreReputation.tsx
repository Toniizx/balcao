import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { errorText, num, phoneText, supabase, when, type StoreReviews } from "../../lib";
import { useT, type TKey } from "../../i18n";
import { Header, Icon, Loading, Stars } from "../../ui";
import { hasModule, useStoreData } from "./StoreHome";

type Place = { id: string; name: string; address: string; rating: number | null; total: number };
type Req = { id: string; via: "auto" | "manual"; created_at: string; contacts: { name: string | null; phone: string } | null };

// Chama a função google-reviews. Devolve o código de erro que ela mandou (ex.: "no_google_key").
async function callReviews(body: Record<string, unknown>): Promise<{ data: Record<string, unknown> | null; code: string | null }> {
  const { data, error } = await supabase.functions.invoke("google-reviews", { body });
  if (!error) return { data: data as Record<string, unknown>, code: null };
  try {
    const ctx = (error as { context?: Response }).context;
    const j = ctx ? await ctx.json() : null;
    return { data: null, code: (j as { error?: string } | null)?.error ?? errorText(error) };
  } catch {
    return { data: null, code: errorText(error) };
  }
}

export default function StoreReputation() {
  const { t, lang } = useT();
  const { store, overview, reload, preview, base } = useStoreData();
  const [snap, setSnap] = useState<StoreReviews | null | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!store) return;
    const { data } = await supabase.from("store_reviews").select("*").eq("store_id", store.id).maybeSingle();
    setSnap((data as StoreReviews | null) ?? null);
  }, [store]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!store || !overview || snap === undefined) return <Loading />;
  if (!hasModule(overview, "avaliacoes")) {
    return (
      <>
        <Header title={t("navReputation")} lede={t("reputationLede")} />
        <div className="panel" style={{ maxWidth: 720 }}><p style={{ margin: 0 }}>{t("moduleLocked")}</p></div>
      </>
    );
  }

  const explain = (code: string | null) => {
    if (!code) return null;
    if (code === "no_google_key") return preview ? t("noGoogleKeyAdmin") : t("noGoogleKey");
    if (code === "google_error") return t("googleError");
    return code;
  };

  async function run(body: Record<string, unknown>) {
    setBusy(true);
    setErr(null);
    const r = await callReviews({ store_id: store!.id, ...body });
    setBusy(false);
    setErr(explain(r.code));
    return r;
  }

  async function search(e: FormEvent) {
    e.preventDefault();
    const r = await run({ action: "search", query });
    if (r.data) setPlaces((r.data.places as Place[]) ?? []);
  }
  async function connect(id: string) {
    const r = await run({ action: "connect", place_id: id });
    if (r.data) {
      setPlaces(null);
      await Promise.all([load(), reload()]);
    }
  }
  async function refresh() {
    const r = await run({ action: "refresh" });
    if (r.data) await load();
  }
  async function disconnect() {
    const r = await run({ action: "disconnect" });
    if (r.data) await Promise.all([load(), reload()]);
  }

  return (
    <>
      <Header title={t("navReputation")} lede={t("reputationLede")} />
      <div className="stackv">
        <div className="grid2">
          {snap ? (
            <div className="panel rep">
              <div className="small">{snap.place_name}</div>
              <div className="rephead">
                <span className="hv">{snap.rating != null ? snap.rating.toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "—"}</span>
                <div>
                  {snap.rating != null && <Stars value={snap.rating} size={22} />}
                  <div className="small">{t("reviewsOnGoogle", { n: num(snap.total ?? 0, lang) })}</div>
                </div>
              </div>
              <p className="small" style={{ margin: "0 0 14px" }}>{t("updatedAt", { when: when(snap.fetched_at, lang) })}</p>
              <div className="row">
                <button className="btn ghost sm" onClick={() => void refresh()} disabled={busy}><Icon name="refresh" size={16} />{t("refresh")}</button>
                {snap.maps_url && <a className="btn ghost sm" href={snap.maps_url} target="_blank" rel="noreferrer">{t("openMaps")}</a>}
                <button className="btn ghost sm" onClick={() => void disconnect()} disabled={busy}>{t("changePlace")}</button>
              </div>
              {err && <p className="err" role="status" style={{ marginTop: 12 }}>{err}</p>}
            </div>
          ) : (
            <form className="panel stackv" onSubmit={search}>
              <div>
                <h2 style={{ marginBottom: 4 }}>{t("connectGoogle")}</h2>
                <p className="small" style={{ margin: 0 }}>{t("connectLede")}</p>
              </div>
              <div className="composer">
                <input aria-label={t("connectGoogle")} value={query} minLength={3} onChange={(e) => setQuery(e.target.value)} placeholder={t("searchPlaceholder")} />
                <button className="btn" disabled={busy || query.trim().length < 3}>{t("searchBtn")}</button>
              </div>
              {err && <p className="err" role="status">{err}</p>}
              {places && places.length === 0 && <p className="small" style={{ margin: 0 }}>{t("noPlaces")}</p>}
              {places && places.length > 0 && (
                <div className="stackv" style={{ gap: 8 }}>
                  {places.map((p) => (
                    <div key={p.id} className="panel place">
                      <div>
                        <b>{p.name}</b>
                        <div className="small">{p.address}</div>
                        {p.rating != null && <div className="row" style={{ gap: 6 }}><Stars value={p.rating} size={14} /><span className="small">{p.rating.toLocaleString(lang)} · {num(p.total, lang)}</span></div>}
                      </div>
                      <button type="button" className="btn sm" onClick={() => void connect(p.id)} disabled={busy}>{t("thisIsMine")}</button>
                    </div>
                  ))}
                </div>
              )}
            </form>
          )}
          <ReviewSettings />
        </div>

        {snap && (
          <div className="panel">
            <h2 style={{ marginBottom: 4 }}>{t("latestReviews")}</h2>
            <p className="small" style={{ margin: "0 0 14px" }}>{t("googleShows5")}</p>
            {snap.reviews.length === 0 ? <p className="small" style={{ margin: 0 }}>{t("noReviewsYet")}</p> : (
              <div className="reviews">
                {snap.reviews.map((r, i) => (
                  <article key={i} className="review">
                    <header>
                      {r.photo ? <img src={r.photo} alt="" width={36} height={36} referrerPolicy="no-referrer" /> : <span className="av" aria-hidden="true">{r.author.charAt(0) || "?"}</span>}
                      <div>
                        <b>{r.author || "—"}</b>
                        <div className="row" style={{ gap: 8 }}>
                          {r.rating != null && <Stars value={r.rating} size={14} />}
                          <span className="small">{r.when}</span>
                        </div>
                      </div>
                    </header>
                    {r.text && <p>{r.text}</p>}
                    {r.uri && <a className="small" href={r.uri} target="_blank" rel="noreferrer">{t("replyOnGoogle")}</a>}
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
        <p className="small" style={{ margin: 0 }}>
          <Link to={`${base}/agentes`}>{t("autoRequests")}</Link>: {store.review_request_enabled ? t("agentOn") : t("agentOff")}
        </p>
      </div>
    </>
  );
}

// Link de avaliação e pedidos enviados.
function ReviewSettings() {
  const { t, lang } = useT();
  const { store, reload } = useStoreData();
  const [link, setLink] = useState(store!.review_link ?? "");
  const [linkMsg, setLinkMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [reqs, setReqs] = useState<Req[]>([]);
  const [count, setCount] = useState(0);
  const [contacts, setContacts] = useState<{ id: string; name: string | null; phone: string }[]>([]);
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => setLink(store!.review_link ?? ""), [store]);

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const [r, c, k] = await Promise.all([
      supabase.from("review_requests").select("id, via, created_at, contacts(name, phone)").eq("store_id", store!.id)
        .order("created_at", { ascending: false }).limit(6),
      supabase.from("review_requests").select("id", { count: "exact", head: true }).eq("store_id", store!.id).gte("created_at", since),
      supabase.from("contacts").select("id, name, phone").eq("store_id", store!.id).eq("opted_out", false).eq("ai_ignore", false)
        .order("name", { nullsFirst: false }).limit(2000),
    ]);
    setReqs((r.data as unknown as Req[]) ?? []);
    setCount(c.count ?? 0);
    setContacts((k.data as { id: string; name: string | null; phone: string }[]) ?? []);
  }, [store]);
  useEffect(() => {
    void load();
  }, [load]);

  async function saveLink(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc("update_store_automation", { p_store: store!.id, p_settings: { review_link: link.trim() } });
    setLinkMsg(error ? { ok: false, text: errorText(error).includes("invalid review link") ? "https://…" : errorText(error) } : { ok: true, text: t("saved") });
    await reload();
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const { error } = await supabase.rpc("request_review", { p_contact: pick });
    if (error) {
      const m = errorText(error);
      return setMsg({ ok: false, text: m.includes("no_review_link") ? t("noReviewLink") : m.includes("opted_out") ? t("optedOut") : m });
    }
    setMsg({ ok: true, text: t("reviewAsked") });
    setPick("");
    await load();
  }

  return (
    <div className="panel stackv">
      <form className="stackv" onSubmit={saveLink} style={{ gap: 8 }}>
        <label className="f" htmlFor="rv-link">{t("reviewLink")}
          <input id="rv-link" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://g.page/r/…/review" />
          <small>{t("reviewLinkHint")}</small>
        </label>
        <div className="row">
          <button className="btn sm" disabled={link.trim() === (store!.review_link ?? "")}>{t("save")}</button>
          {linkMsg && <span className={linkMsg.ok ? "ok" : "err"} role="status">{linkMsg.text}</span>}
        </div>
      </form>
      <hr className="sep" />
      <div>
        <h2 style={{ marginBottom: 4 }}>{t("requestsTitle")}</h2>
        <p className="small" style={{ margin: 0 }}>{t("requestsSent", { n: num(count, lang) })}</p>
      </div>
      <form className="composer" onSubmit={send}>
        <select aria-label={t("sendRequestTo")} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">{t("chooseContact")}</option>
          {contacts.map((c) => <option key={c.id} value={c.id}>{c.name ? `${c.name} · ${phoneText(c.phone)}` : phoneText(c.phone)}</option>)}
        </select>
        <button className="btn" disabled={!pick || !store!.review_link}>{t("sendBtn")}</button>
      </form>
      {!store!.review_link && <p className="small" style={{ margin: 0 }}>{t("noReviewLinkHere")}</p>}
      {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
      {reqs.length > 0 && (
        <div>
          <div className="l2">{t("lastRequests")}</div>
          <ul className="plain">
            {reqs.map((r) => (
              <li key={r.id}>
                <span>{r.contacts?.name || (r.contacts ? phoneText(r.contacts.phone) : "—")}</span>
                <span className="small">{t(`via_${r.via}` as TKey)} · {when(r.created_at, lang)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
