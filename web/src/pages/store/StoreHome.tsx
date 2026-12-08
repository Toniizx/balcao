import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { supabase, num, day, type Store, type StoreOverview, type Conversation } from "../../lib";
import { useAuth } from "../../auth";
import { useT } from "../../i18n";
import { Header, Loading, Meter, WaChip } from "../../ui";

type StoreCtx = { store: Store | null; overview: StoreOverview | null; reload: () => Promise<void> };
const Ctx = createContext<StoreCtx>({ store: null, overview: null, reload: async () => {} });

export function StoreDataProvider({ children }: { children: ReactNode }) {
  const { storeId } = useAuth();
  const [store, setStore] = useState<Store | null>(null);
  const [overview, setOverview] = useState<StoreOverview | null>(null);
  const reload = useCallback(async () => {
    if (!storeId) return;
    const [s, o] = await Promise.all([
      supabase.from("stores").select("*").eq("id", storeId).single(),
      supabase.from("store_overview").select("*").eq("id", storeId).single(),
    ]);
    setStore(s.data as Store);
    setOverview(o.data as StoreOverview);
  }, [storeId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return <Ctx.Provider value={{ store, overview, reload }}>{children}</Ctx.Provider>;
}

export const useStoreData = () => useContext(Ctx);

export default function StoreHome() {
  const { t, lang } = useT();
  const { store, overview, reload } = useStoreData();
  const [pending, setPending] = useState<Conversation[]>([]);

  useEffect(() => {
    if (!store) return;
    supabase.from("conversations").select("*, contacts(name, phone)").eq("store_id", store.id).eq("needs_owner", true)
      .order("last_message_at", { ascending: false }).limit(5).then(({ data }) => setPending((data as Conversation[]) ?? []));
  }, [store]);

  if (!store || !overview) return <Loading />;
  const total = store.credits_monthly + store.credits_extra;
  const planTotal = overview.monthly_credits ?? 0;

  async function toggleAi() {
    await supabase.rpc("update_store_settings", { p_store: store!.id, p_ai_knowledge: null, p_ai_enabled: !store!.ai_enabled });
    await reload();
  }

  return (
    <>
      <Header title={store.name} lede={overview.plan_name ?? undefined} />
      <div className="stackv">
        <div className="grid2">
          <div className="panel">
            <div className="big">{num(total, lang)}</div>
            <p className="small" style={{ margin: "6px 0 10px" }}>
              {t("creditsLeft")} · {t("creditsOf", { total: num(planTotal, lang) })}
              {store.credits_extra > 0 && ` · ${t("plusExtra", { n: num(store.credits_extra, lang) })}`}
            </p>
            {planTotal > 0 && <Meter value={total} total={planTotal} />}
            <p className="small" style={{ marginTop: 10 }}>{t("renews")} {day(store.period_end, lang)} · {t("periodReplies")}: {num(overview.replies_this_period, lang)}</p>
          </div>
          <div className="panel stackv">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ margin: 0 }}>{t("whatsapp")}</h2>
              <WaChip status={overview.whatsapp_status} />
            </div>
            {overview.whatsapp_status !== "connected" && <p className="small" style={{ margin: 0 }}>{t("waSoon")}</p>}
            <button className="switch" aria-pressed={store.ai_enabled} onClick={() => void toggleAi()}>
              <i />{store.ai_enabled ? t("aiOn") : t("aiOff")}
            </button>
            {!store.ai_enabled && <p className="small" style={{ margin: 0 }}>{t("aiOffHint")}</p>}
          </div>
        </div>
        <div className="panel">
          <h2>{t("needsYou")}</h2>
          {pending.length === 0 ? <p className="small">{t("noConversations")}</p> : (
            <div className="stackv">
              {pending.map((c) => (
                <Link key={c.id} to={`/app/conversas?c=${c.id}`} className="panel" style={{ textDecoration: "none", color: "inherit", padding: 12 }}>
                  <b>{c.contacts?.name || c.contacts?.phone}</b>
                  <div className="small">{c.handoff_reason || c.summary}</div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
