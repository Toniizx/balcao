import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib";

type Role = "loading" | "anon" | "admin" | "store" | "none";

type AuthCtx = {
  session: Session | null;
  role: Role;
  storeId: string | null;
  adminExists: boolean | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const Auth = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [role, setRole] = useState<Role>("loading");
  const [storeId, setStoreId] = useState<string | null>(null);
  const [adminExists, setAdminExists] = useState<boolean | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const resolve = useCallback(async () => {
    const exists = await supabase.rpc("admin_exists");
    setAdminExists(exists.data ?? null);
    if (!session) {
      setRole("anon");
      setStoreId(null);
      return;
    }
    const admin = await supabase.rpc("is_admin");
    if (admin.data === true) {
      setRole("admin");
      setStoreId(null);
      return;
    }
    const member = await supabase
      .from("store_members")
      .select("store_id")
      .eq("user_id", session.user.id)
      .limit(1)
      .maybeSingle();
    if (member.data?.store_id) {
      setRole("store");
      setStoreId(member.data.store_id);
    } else {
      setRole("none");
      setStoreId(null);
    }
  }, [session]);

  useEffect(() => {
    if (ready) void resolve();
  }, [ready, resolve]);

  const signOut = async () => {
    await supabase.auth.signOut();
    setRole("anon");
  };

  return (
    <Auth.Provider value={{ session, role: ready ? role : "loading", storeId, adminExists, refresh: resolve, signOut }}>
      {children}
    </Auth.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(Auth);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
