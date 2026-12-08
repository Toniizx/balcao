import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { supabase, type Store, type StoreOverview, type Conversation } from "../../lib";
import { useAuth } from "../../auth";
import { useT } from "../../i18n";
import { CreditsTicket, Header, Loading } from "../../ui";
import { WhatsAppCard } from "../../WhatsAppCard";

// base: onde ficam as páginas da loja. preview: o admin está vendo o app de uma loja.
type StoreCtx = { store: Store | null; overview: StoreOverview | null; reload: () => Promise<void>; base: string; preview: boolean };
const Ctx = createContext<StoreCtx>({ store: null, overview: null, reload: async () => {}, base: "/app", preview: false });

export function StoreDataProvider({ children, storeId: forced, base = "/app" }: { children: ReactNode; storeId?: string; base?: string }) {
  const { storeId: own } = useAuth();
  const storeId = forced ?? own;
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
  return <Ctx.Provider value={{ store, overview, reload, base, preview: !!forced }}>{children}</Ctx.Provider>;
}

export const useStoreData = () => useContext(Ctx);

export default function StoreHome() {
  const { t } = useT();
  const { store, overview, reload, base } = useStoreData();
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
          <CreditsTicket total={total} planTotal={planTotal} extra={store.credits_extra} periodEnd={store.period_end} replies={overview.replies_this_period} plan={overview.plan_name}>
            <button className="switch" aria-pressed={store.ai_enabled} onClick={() => void toggleAi()}>
              <i />{store.ai_enabled ? t("aiOn") : t("aiOff")}
            </button>
            {!store.ai_enabled && <p className="small" style={{ margin: 0 }}>{t("aiOffHint")}</p>}
          </CreditsTicket>
          <WhatsAppCard storeId={store.id} />
        </div>
        <div className="panel">
          <h2>{t("needsYou")}</h2>
          {pending.length === 0 ? <p className="small">{t("noConversations")}</p> : (
            <div className="stackv">
              {pending.map((c) => (
                <Link key={c.id} to={`${base}/conversas?c=${c.id}`} className="panel item">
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
