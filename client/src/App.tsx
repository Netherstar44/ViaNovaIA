import { lazy, Suspense, useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { Switch, Route, Redirect } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import AppLoader from "@/components/AppLoader";
import SmoothScroll from "@/components/SmoothScroll";
import AiOrb from "@/components/AiOrb";
import SystemBarsSync from "@/components/SystemBarsSync";

// Carga diferida por ruta: el catálogo inicial no descarga dashboards, taxi,
// social, administración ni el visor 3D hasta que el usuario los visita.
const NotFound = lazy(() => import("@/pages/not-found"));
const Home = lazy(() => import("@/pages/Home"));
const Login = lazy(() => import("@/pages/Login"));
const AccountSettings = lazy(() => import("@/pages/AccountSettings"));
const Profile = lazy(() => import("@/pages/Profile"));
const MyProducts = lazy(() => import("@/pages/MyProducts"));
const RoleSelection = lazy(() => import("@/pages/RoleSelection"));
const Notifications = lazy(() => import("@/pages/Notifications"));
const AdminDashboard = lazy(() => import("@/pages/AdminDashboard"));
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Payments = lazy(() => import("@/pages/Payments"));

// ── TAXI ──────────────────────────────────────────────────────────────────────
const TaxiDashboard = lazy(() => import("@/pages/taxi/TaxiDashboard"));
const RideDetail = lazy(() => import("@/pages/taxi/RideDetail"));
const TaxiEarnings = lazy(() => import("@/pages/taxi/TaxiEarnings"));
const RequestRide = lazy(() => import("@/pages/taxi/RequestRide"));
const RideHistory = lazy(() => import("@/pages/RideHistory"));
const SocialFeed = lazy(() => import("@/pages/SocialFeed"));
const UserProfile = lazy(() => import("@/pages/UserProfile"));
const Messages = lazy(() => import("@/pages/Messages"));
const Privacy = lazy(() => import("@/pages/Privacy"));
const ProductManager = lazy(() => import("@/pages/ProductManager"));
const ProviderDashboard = lazy(() => import("@/pages/ProviderDashboard"));
const ProductStore = lazy(() => import("@/pages/ProductStore"));
const SeoLanding = lazy(() => import("@/pages/SeoLanding"));
const Chatbot = lazy(() => import("@/components/Chatbot"));
const MobileDock = lazy(() => import("@/components/MobileDock"));

function PageLoader() {
  return <AppLoader variant="route" />;
}

/**
 * Mounts the assistant only after the first open request. Home, the mobile
 * dock and any other caller dispatch `vianova:open-chat`; the flag covers the
 * gap while the lazy chunk is still loading.
 */
function ChatbotHost() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const mount = () => {
      window.__vianovaChatRequested = true;
      setMounted(true);
    };
    if (window.__vianovaChatRequested) setMounted(true);
    window.addEventListener("vianova:open-chat", mount);
    return () => window.removeEventListener("vianova:open-chat", mount);
  }, []);

  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <Chatbot />
    </Suspense>
  );
}

function Router() {
  return (
    <>
      <SmoothScroll />
      <Suspense fallback={<PageLoader />}>
        <Switch>
        <Route path="/index.html">
          <Redirect to="/" />
        </Route>
        <Route path="/" component={Home} />
        <Route path="/login" component={Login} />
        <Route path="/select-role" component={RoleSelection} />
        <Route path="/settings" component={AccountSettings} />
        <Route path="/profile" component={Profile} />
        <Route path="/my-products" component={MyProducts} />
        <Route path="/notifications" component={Notifications} />
        <Route path="/dashboard" component={Dashboard} />
        <Route path="/payments" component={Payments} />
        <Route path="/admin" component={AdminDashboard} />

        {/* ── Taxi ── */}
        <Route path="/taxi-dashboard" component={TaxiDashboard} />
        <Route path="/taxi/ride/:id" component={RideDetail} />
        <Route path="/taxi/earnings" component={TaxiEarnings} />
        <Route path="/request-ride" component={RequestRide} />
        <Route path="/ride-history" component={RideHistory} />
        <Route path="/social" component={SocialFeed} />
        <Route path="/messages" component={Messages} />
        <Route path="/u/:username" component={UserProfile} />
        <Route path="/privacy" component={Privacy} />
        <Route path="/products" component={ProductManager} />
        <Route path="/provider-dashboard" component={ProviderDashboard} />
        <Route path="/explore" component={ProductStore} />

        {/* Guías públicas con contenido prerenderizado para buscadores. */}
        {seoPages.map((page) => (
          <Route key={page.slug} path={`/${page.slug}`}>
            <SeoLanding slug={page.slug} />
          </Route>
        ))}

        <Route component={NotFound} />
        </Switch>
      </Suspense>
      <ChatbotHost />
      <AiOrb />
      <Suspense fallback={null}>
        <MobileDock />
      </Suspense>
    </>
  );
}

import { ThemeProvider } from "next-themes";
import ThemeFavicon from "@/components/ThemeFavicon";
import { LiquidGlassDefs } from "@/components/ui/liquid-glass";
import { useSeo } from "@/hooks/useSeo";
import { seoPages } from "@shared/seo-content";

function SeoManager() {
  useSeo();
  return null;
}

function App() {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem={false}
      enableColorScheme={false}
      disableTransitionOnChange
      themes={["light", "dark", "sunset", "ocean", "forest"]}
    >
      <ThemeFavicon />
      <SystemBarsSync />
      <LiquidGlassDefs />
      <SeoManager />
      <MotionConfig reducedMotion="user">
        <QueryClientProvider client={queryClient}>
          <Toaster />
          <Router />
        </QueryClientProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}

export default App;
