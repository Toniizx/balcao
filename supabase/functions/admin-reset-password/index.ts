// Gera uma senha nova para o dono de uma loja (quando ele esqueceu ou a senha se perdeu).
// Só o admin da plataforma pode chamar. A senha antiga para de funcionar na hora.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function secretKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const keys = JSON.parse(raw) as Record<string, string>;
      const key = keys.default ?? Object.values(keys)[0];
      if (key) return key;
    } catch {
      // cai para a chave antiga
    }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("missing secret key");
  return legacy;
}

function tempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: caller, error: callerErr } = await admin.auth.getUser(token);
  if (callerErr || !caller.user) return json({ error: "unauthorized" }, 401);
  const { data: adminRow } = await admin
    .from("admins").select("user_id").eq("user_id", caller.user.id).maybeSingle();
  if (!adminRow) return json({ error: "forbidden" }, 403);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const storeId = String(body.store_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(storeId)) return json({ error: "missing_fields" }, 400);

  const { data: member } = await admin
    .from("store_members").select("user_id").eq("store_id", storeId).eq("role", "owner")
    .order("created_at").limit(1).maybeSingle();
  if (!member) return json({ error: "owner_not_found" }, 404);

  // Nunca mexe na senha de um admin por aqui.
  const { data: isAdmin } = await admin.from("admins").select("user_id").eq("user_id", member.user_id).maybeSingle();
  if (isAdmin) return json({ error: "owner_is_admin" }, 400);

  const password = tempPassword();
  const { data: updated, error } = await admin.auth.admin.updateUserById(member.user_id, { password });
  if (error || !updated.user) return json({ error: "update_failed" }, 500);

  return json({ owner_email: updated.user.email, temp_password: password });
});
