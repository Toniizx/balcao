import { HashRouter, Link, Navigate, Outlet, Route, Routes, useParams } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { I18nProvider, useT } from "./i18n";
import { Loading, Shell } from "./ui";
import Login, { NoAccess } from "./pages/Login";
import Dashboard, { StoresList } from "./pages/admin/Dashboard";
import NewStore from "./pages/admin/NewStore";
import StoreDetail from "./pages/admin/StoreDetail";
import Plans from "./pages/admin/Plans";
import Leads from "./pages/admin/Leads";
import StoreHome, { StoreDataProvider, useStoreData } from "./pages/store/StoreHome";
import StoreConversations from "./pages/store/StoreConversations";
import StoreAI from "./pages/store/StoreAI";
import StorePlan from "./pages/store/StorePlan";
import StoreContacts from "./pages/store/StoreContacts";
import StoreAgenda from "./pages/store/StoreAgenda";
import StoreAgents from "./pages/store/StoreAgents";
import StoreReputation from "./pages/store/StoreReputation";

function Gate() {
  const { role } = useAuth();
  if (role === "loading") return <Loading />;
  if (role === "anon") return <Login />;
  if (role === "admin") return <Navigate to="/admin" replace />;
  if (role === "store") return <Navigate to="/app" replace />;
  return <NoAccess />;
}

function AdminArea() {
  const { role } = useAuth();
  const { t } = useT();
  if (role === "loading") return <Loading />;
  if (role !== "admin") return <Navigate to="/" replace />;
  return (
    <Shell title={t("appName")} subtitle="Admin" links={[
      { to: "/admin", label: t("dashboard"), icon: "grid", end: true },
      { to: "/admin/lojas", label: t("stores"), icon: "store" },
      { to: "/admin/interessados", label: t("leads"), icon: "inbox" },
      { to: "/admin/planos", label: t("plans"), icon: "layers" },
    ]}>
      <Outlet />
    </Shell>
  );
}

function StoreShell() {
  const { t } = useT();
  const { store, base, preview } = useStoreData();
  return (
    <Shell title={store?.name ?? "…"} subtitle={store?.niche ?? undefined} links={[
      { to: base, label: t("navDashboard"), icon: "chart", end: true },
      { to: `${base}/conversas`, label: t("conversations"), icon: "chat" },
      { to: `${base}/contatos`, label: t("navContacts"), icon: "users" },
      { to: `${base}/agenda`, label: t("navAgenda"), icon: "calendar" },
      { to: `${base}/agentes`, label: t("navAgents"), icon: "bot" },
      { to: `${base}/reputacao`, label: t("navReputation"), icon: "star" },
      { to: `${base}/plano`, label: t("navPlan"), icon: "receipt" },
    ]}>
      {preview && store && (
        <div className="preview" role="status">
          <span>{t("previewBanner", { name: store.name })}</span>
          <Link className="btn ghost sm" to={`/admin/lojas/${store.id}`}>{t("backToAdmin")}</Link>
        </div>
      )}
      <Outlet />
    </Shell>
  );
}

// O admin abre o app de uma loja do jeito que o dono vê, sem sair da própria conta.
function AdminStoreView() {
  const { role } = useAuth();
  const { id } = useParams();
  if (role === "loading") return <Loading />;
  if (role !== "admin" || !id) return <Navigate to="/" replace />;
  return (
    <StoreDataProvider key={id} storeId={id} base={`/admin/lojas/${id}/app`}>
      <StoreShell />
    </StoreDataProvider>
  );
}

function StoreArea() {
  const { role } = useAuth();
  if (role === "loading") return <Loading />;
  if (role !== "store") return <Navigate to="/" replace />;
  return (
    <StoreDataProvider>
      <StoreShell />
    </StoreDataProvider>
  );
}

// Páginas da loja: as mesmas para o dono (/app) e para o admin vendo a loja.
const storeRoutes = (
  <>
    <Route index element={<StoreHome />} />
    <Route path="conversas" element={<StoreConversations />} />
    <Route path="contatos" element={<StoreContacts />} />
    <Route path="agenda" element={<StoreAgenda />} />
    <Route path="agentes" element={<StoreAgents />} />
    <Route path="reputacao" element={<StoreReputation />} />
    <Route path="ia" element={<StoreAI />} />
    <Route path="plano" element={<StorePlan />} />
  </>
);

export default function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <HashRouter>
          <Routes>
            <Route path="/" element={<Gate />} />
            <Route path="/admin" element={<AdminArea />}>
              <Route index element={<Dashboard />} />
              <Route path="lojas" element={<StoresList />} />
              <Route path="lojas/nova" element={<NewStore />} />
              <Route path="lojas/:id" element={<StoreDetail />} />
              <Route path="planos" element={<Plans />} />
              <Route path="interessados" element={<Leads />} />
            </Route>
            <Route path="/admin/lojas/:id/app" element={<AdminStoreView />}>{storeRoutes}</Route>
            <Route path="/app" element={<StoreArea />}>{storeRoutes}</Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </HashRouter>
      </AuthProvider>
    </I18nProvider>
  );
}
