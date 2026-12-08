import { useCallback, useEffect, useState } from "react";
import { supabase, errorText, type WhatsAppSession } from "./lib";
import { useT, type TKey } from "./i18n";
import { WaChip } from "./ui";

const ERRORS: Record<string, TKey> = {
  qr_timeout: "waErrQrTimeout",
  logged_out: "waErrLoggedOut",
  replaced: "waErrReplaced",
  forbidden: "waErrForbidden",
  start_failed: "waErrStart",
};

// Conectar o WhatsApp da loja: mostra o QR Code que o servidor gera e o estado da conexão.
export function WhatsAppCard({ storeId, onChange }: { storeId: string; onChange?: () => void }) {
  const { t } = useT();
  const [s, setS] = useState<WhatsAppSession | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from("whatsapp_sessions").select("*").eq("store_id", storeId).maybeSingle();
    setS((prev) => {
      const next = data as WhatsAppSession | null;
      if (prev && next && prev.status !== next.status) onChange?.();
      return next;
    });
  }, [storeId, onChange]);

  const waiting = !!s && s.wanted && s.status !== "connected";
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), waiting ? 2000 : 15000);
    return () => clearInterval(id);
  }, [load, waiting]);

  async function setWanted(wanted: boolean) {
    if (!wanted && !window.confirm(t("waConfirmDisconnect"))) return;
    setBusy(true);
    setErr(null);
    const { error } = await supabase.rpc("whatsapp_set_wanted", { p_store: storeId, p_wanted: wanted });
    if (error) setErr(errorText(error));
    await load();
    setBusy(false);
  }

  const status = s?.status ?? "disconnected";
  const errorKey = s?.last_error ? ERRORS[s.last_error] : undefined;
  const slow = waiting && status === "connecting" && Date.now() - new Date(s!.updated_at).getTime() > 30_000;

  return (
    <div className="panel stackv">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>{t("whatsapp")}</h2>
        <WaChip status={status} />
      </div>

      {status === "connected" && s?.phone && <p style={{ margin: 0 }}>{t("waConnectedAs", { phone: `+${s.phone}` })}</p>}

      {status === "qr" && s?.qr && (
        <div className="qr">
          <img src={s.qr} alt={t("waQrAlt")} />
          <p className="small" style={{ margin: 0, maxWidth: "40ch" }}>{t("waQrSteps")}</p>
        </div>
      )}

      {waiting && status === "connecting" && <p className="small" style={{ margin: 0 }}>{slow ? t("waSlow") : t("waPreparing")}</p>}
      {!s?.wanted && errorKey && <div className="note">{t(errorKey)}</div>}
      {!s?.wanted && !errorKey && status !== "connected" && <p className="small" style={{ margin: 0 }}>{t("waIntro")}</p>}
      {err && <p className="err" role="status">{err}</p>}

      <div className="row">
        {s?.wanted ? (
          <button className="btn ghost sm" disabled={busy} onClick={() => void setWanted(false)}>
            {status === "connected" ? t("waDisconnect") : t("cancel")}
          </button>
        ) : (
          <button className="btn" disabled={busy} onClick={() => void setWanted(true)}>{t("waConnect")}</button>
        )}
      </div>
    </div>
  );
}
