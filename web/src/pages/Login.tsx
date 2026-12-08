import { useState, type FormEvent } from "react";
import { supabase, errorText } from "../lib";
import { useAuth } from "../auth";
import { useT, type Lang, type TKey } from "../i18n";

function claimError(error: unknown, t: (k: TKey) => string) {
  return errorText(error).includes("invalid setup code") ? t("invalidCode") : errorText(error);
}

// Tela de entrada. Enquanto não existe admin, oferece criar a conta de administrador.
export default function Login() {
  const { t, lang, setLang } = useT();
  const { adminExists, refresh } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const setup = adminExists === false;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (setup) {
        // A conta pode já existir: código errado na primeira tentativa (já está logada)
        // ou voltou depois de confirmar o e-mail (entra com a mesma senha).
        const current = await supabase.auth.getSession();
        const signedIn = !!current.data.session || !(await supabase.auth.signInWithPassword({ email, password })).error;
        if (!signedIn) {
          const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: { emailRedirectTo: window.location.origin + window.location.pathname },
          });
          if (error) throw error;
          if (!data.session) {
            setMsg({ ok: true, text: t("checkEmail") });
            return;
          }
        }
        const claim = await supabase.rpc("claim_first_admin", { p_code: code });
        if (claim.error) {
          setMsg({ ok: false, text: claimError(claim.error, t) });
          return;
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          setMsg({ ok: false, text: t("wrongLogin") });
          return;
        }
      }
      await refresh();
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center">
      <form className="panel card stackv" onSubmit={submit}>
        <div className="brand">{t("appName")}</div>
        <div>
          <h1 style={{ fontSize: 28 }}>{setup ? t("setupTitle") : t("signInTitle")}</h1>
          <p className="lede">{setup ? t("setupLede") : t("signInLede")}</p>
        </div>
        <label className="f" htmlFor="email">{t("email")}
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="f" htmlFor="password">{t("password")}
          <input id="password" type="password" autoComplete={setup ? "new-password" : "current-password"} required minLength={setup ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
          {setup && <small>{t("passwordHint")}</small>}
        </label>
        {setup && (
          <label className="f" htmlFor="code">{t("setupCode")}
            <input id="code" required autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX" />
            <small>{t("setupCodeHint")}</small>
          </label>
        )}
        {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
        <button className="btn" disabled={busy}>{setup ? t("createAdmin") : t("signIn")}</button>
        <select aria-label={t("language")} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          <option value="pt-BR">Português</option>
          <option value="en">English</option>
        </select>
      </form>
    </div>
  );
}

// Conta logada sem loja. Se ainda não há admin, permite virar admin (caso de confirmação por e-mail).
export function NoAccess() {
  const { t } = useT();
  const { adminExists, refresh, signOut } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  return (
    <div className="center">
      <div className="panel card stackv">
        <div className="brand">{t("appName")}</div>
        {adminExists === false ? (
          <>
            <h1 style={{ fontSize: 28 }}>{t("setupTitle")}</h1>
            <p className="lede">{t("setupLede")}</p>
            <form
              className="stackv"
              onSubmit={async (e) => {
                e.preventDefault();
                setErr(null);
                const { error } = await supabase.rpc("claim_first_admin", { p_code: code });
                if (error) setErr(claimError(error, t));
                else await refresh();
              }}
            >
              <label className="f" htmlFor="na-code">{t("setupCode")}
                <input id="na-code" required autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX" />
                <small>{t("setupCodeHint")}</small>
              </label>
              <button className="btn">{t("claimAdmin")}</button>
            </form>
          </>
        ) : (
          <p className="lede">{t("noStore")}</p>
        )}
        {err && <p className="err">{err}</p>}
        <button className="btn ghost" onClick={() => void signOut()}>{t("signOut")}</button>
      </div>
    </div>
  );
}
