// Reputação no Google: acha a loja no Google Maps, liga a loja ao lugar e guarda nota, total e avaliações recentes.
// Usa a Places API (New) com a chave GOOGLE_MAPS_API_KEY (segredo das Edge Functions no painel do Supabase).
// Quem chama precisa ser dono da loja ou admin. O plano da loja precisa ter o módulo "avaliacoes".
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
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

const PLACES = "https://places.googleapis.com/v1";
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type GReview = {
  rating?: number;
  relativePublishTimeDescription?: string;
  publishTime?: string;
  text?: { text?: string };
  originalText?: { text?: string };
  authorAttribution?: { displayName?: string; uri?: string; photoUri?: string };
  googleMapsUri?: string;
};
type GPlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  reviews?: GReview[];
};

async function google(path: string, key: string, mask: string, lang: string, init?: { body: unknown }) {
  const res = await fetch(`${PLACES}${path}${init ? "" : `?languageCode=${lang}`}`, {
    method: init ? "POST" : "GET",
    headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": mask, "Content-Type": "application/json" },
    body: init ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { error?: { message?: string } }).error?.message ?? `HTTP ${res.status}`;
    throw new Error(`google: ${msg}`);
  }
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: caller } = await db.auth.getUser(token);
  if (!caller?.user) return json({ error: "unauthorized" }, 401);

  let body: { store_id?: string; action?: string; query?: string; place_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const storeId = body.store_id ?? "";
  if (!UUID.test(storeId)) return json({ error: "bad_request" }, 400);

  const [{ data: member }, { data: admin }, { data: store }] = await Promise.all([
    db.from("store_members").select("user_id").eq("store_id", storeId).eq("user_id", caller.user.id).maybeSingle(),
    db.from("admins").select("user_id").eq("user_id", caller.user.id).maybeSingle(),
    db.from("stores").select("id, name, locale, google_place_id, review_link, plans(modules)").eq("id", storeId).maybeSingle(),
  ]);
  if ((!member && !admin) || !store) return json({ error: "forbidden" }, 403);
  const modules = (store.plans as unknown as { modules: string[] } | null)?.modules ?? [];
  if (!modules.includes("avaliacoes")) return json({ error: "module_not_in_plan" }, 403);

  const key = Deno.env.get("GOOGLE_MAPS_API_KEY")?.trim();
  if (!key) return json({ error: "no_google_key" }, 503);
  const lang = store.locale === "en" ? "en" : "pt-BR";

  try {
    // 1) Procura o lugar pelo nome e cidade.
    if (body.action === "search") {
      const q = (body.query ?? "").trim().slice(0, 200);
      if (q.length < 3) return json({ error: "bad_request" }, 400);
      const data = (await google("/places:searchText", key,
        "places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount", lang,
        { body: { textQuery: q, languageCode: lang, pageSize: 5 } })) as { places?: GPlace[] };
      return json({
        places: (data.places ?? []).map((p) => ({
          id: p.id, name: p.displayName?.text ?? "", address: p.formattedAddress ?? "",
          rating: p.rating ?? null, total: p.userRatingCount ?? 0,
        })),
      });
    }

    // 2) Liga a loja ao lugar escolhido (connect) ou atualiza os números (refresh).
    if (body.action === "connect" || body.action === "refresh") {
      const placeId = body.action === "connect" ? body.place_id ?? "" : store.google_place_id ?? "";
      if (!PLACE_ID.test(placeId)) return json({ error: body.action === "refresh" ? "not_connected" : "bad_request" }, 400);

      // Atualizar no máximo a cada 10 minutos (cada consulta tem custo no Google).
      if (body.action === "refresh") {
        const { data: snap } = await db.from("store_reviews").select("*").eq("store_id", storeId).maybeSingle();
        if (snap && Date.now() - new Date(snap.fetched_at).getTime() < 10 * 60_000) return json({ snapshot: snap, cached: true });
      }

      const p = (await google(`/places/${encodeURIComponent(placeId)}`, key,
        "id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri,reviews", lang)) as GPlace;
      const reviews = (p.reviews ?? []).slice(0, 5).map((r) => ({
        author: r.authorAttribution?.displayName ?? "",
        author_uri: r.authorAttribution?.uri ?? null,
        photo: r.authorAttribution?.photoUri ?? null,
        rating: r.rating ?? null,
        text: r.text?.text ?? r.originalText?.text ?? "",
        when: r.relativePublishTimeDescription ?? "",
        published_at: r.publishTime ?? null,
        uri: r.googleMapsUri ?? null,
      }));
      const snapshot = {
        store_id: storeId,
        place_name: p.displayName?.text ?? null,
        rating: typeof p.rating === "number" ? Math.round(p.rating * 10) / 10 : null,
        total: p.userRatingCount ?? 0,
        maps_url: p.googleMapsUri ?? null,
        reviews,
        fetched_at: new Date().toISOString(),
      };
      const up = await db.from("store_reviews").upsert(snapshot);
      if (up.error) throw up.error;
      if (body.action === "connect") {
        const patch: Record<string, string> = { google_place_id: placeId };
        // Link que abre direto a janela de avaliar a loja no Google.
        if (!store.review_link) patch.review_link = `https://search.google.com/local/writereview?placeid=${placeId}`;
        const st = await db.from("stores").update(patch).eq("id", storeId);
        if (st.error) throw st.error;
      }
      return json({ snapshot });
    }

    // 3) Desliga a loja do lugar.
    if (body.action === "disconnect") {
      await db.from("store_reviews").delete().eq("store_id", storeId);
      const st = await db.from("stores").update({ google_place_id: null }).eq("id", storeId);
      if (st.error) throw st.error;
      return json({ ok: true });
    }

    return json({ error: "bad_request" }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json({ error: message.startsWith("google:") ? "google_error" : "server_error", detail: message.slice(0, 300) }, 502);
  }
});
