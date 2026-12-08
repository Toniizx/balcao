// Cria a conta de uma loja: usuário do dono, loja, vínculo, sessão de WhatsApp e créditos do plano.
// Só o admin da plataforma pode chamar. Retorna uma senha temporária para passar ao dono.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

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

  // Quem está chamando precisa ser admin da plataforma.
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

  const storeName = String(body.store_name ?? "").trim();
  const ownerEmail = String(body.owner_email ?? "").trim().toLowerCase();
  const ownerName = String(body.owner_name ?? "").trim();
  const niche = body.niche ? String(body.niche).trim() : null;
  const phone = body.phone ? String(body.phone).trim() : null;
  const planId = body.plan_id ? String(body.plan_id) : null;
  const aiModel = body.ai_model ? String(body.ai_model) : "claude-opus-5-5";
  const locale = body.locale === "en" ? "en" : "pt-BR";

  if (!storeName || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ownerEmail)) {
    return json({ error: "missing_fields" }, 400);
  }
  if (!MODELS.includes(aiModel)) return json({ error: "invalid_model" }, 400);

  let monthlyCredits = 0;
  if (planId) {
    const { data: plan } = await admin
      .from("plans").select("id, monthly_credits").eq("id", planId).maybeSingle();
    if (!plan) return json({ error: "plan_not_found" }, 400);
    monthlyCredits = plan.monthly_credits;
  }

  const password = tempPassword();
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: ownerEmail,
    password,
    email_confirm: true,
    user_metadata: { name: ownerName },
  });
  if (createErr || !created.user) {
    const inUse = /already|registered|exists/i.test(createErr?.message ?? "");
    return json({ error: inUse ? "email_in_use" : "create_user_failed" }, inUse ? 409 : 500);
  }
  const userId = created.user.id;

  const { data: store, error: storeErr } = await admin
    .from("stores")
    .insert({
      name: storeName,
      niche,
      phone,
      plan_id: planId,
      ai_model: aiModel,
      locale,
      timezone: locale === "en" ? "America/New_York" : "America/Sao_Paulo",
      credits_monthly: monthlyCredits,
    })
    .select("id")
    .single();
  if (storeErr || !store) {
    await admin.auth.admin.deleteUser(userId);
    return json({ error: "create_store_failed" }, 500);
  }

  const steps = await Promise.all([
    admin.from("store_members").insert({ store_id: store.id, user_id: userId, role: "owner" }),
    admin.from("whatsapp_sessions").insert({ store_id: store.id }),
    monthlyCredits > 0
      ? admin.from("credit_ledger").insert({
        store_id: store.id,
        delta: monthlyCredits,
        bucket: "monthly",
        reason: "monthly_grant",
        note: "Créditos do plano",
        created_by: caller.user.id,
      })
      : Promise.resolve({ error: null }),
  ]);
  if (steps.some((s) => s.error)) {
    await admin.from("stores").delete().eq("id", store.id);
    await admin.auth.admin.deleteUser(userId);
    return json({ error: "setup_failed" }, 500);
  }

  return json({
    store_id: store.id,
    owner_user_id: userId,
    owner_email: ownerEmail,
    temp_password: password,
  });
});
