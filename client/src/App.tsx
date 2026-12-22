import { lazy, Suspense, useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { Switch, Route, Redirect, useSearch } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import AppLoader from "@/components/AppLoader";
import SmoothScroll from "@/components/SmoothScroll";
import AiOrb from "@/components/AiOrb";
import SystemBarsSync from "@/components/SystemBarsSync";
import RoleGate from "@/components/RoleGate";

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
const ProfileRoute = lazy(() => import("@/pages/ProfileRoute"));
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

function ProductsRoute() {
  const search = useSearch();
  if (new URLSearchParams(search).get("seccion") === "servicios") {
    return <RoleGate route="services"><MyProducts /></RoleGate>;
  }
  return <RoleGate route="products"><ProductManager /></RoleGate>;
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
        <Route path="/select-role"><RoleGate route="onboarding"><RoleSelection /></RoleGate></Route>
        <Route path="/settings"><RoleGate><AccountSettings /></RoleGate></Route>
        <Route path="/profile"><RoleGate><Profile /></RoleGate></Route>
        <Route path="/my-products"><RoleGate route="legacy-services" /></Route>
        <Route path="/notifications"><RoleGate><Notifications /></RoleGate></Route>
        <Route path="/dashboard"><RoleGate><Dashboard /></RoleGate></Route>
        <Route path="/payments"><RoleGate><Payments /></RoleGate></Route>
        <Route path="/admin"><RoleGate route="admin"><AdminDashboard /></RoleGate></Route>

        {/* ── Taxi ── */}
        <Route path="/taxi-dashboard"><RoleGate route="taxi"><TaxiDashboard /></RoleGate></Route>
        <Route path="/taxi/ride/:id"><RoleGate><RideDetail /></RoleGate></Route>
        <Route path="/taxi/earnings"><RoleGate route="taxi"><TaxiEarnings /></RoleGate></Route>
        <Route path="/request-ride"><RoleGate><RequestRide /></RoleGate></Route>
        <Route path="/ride-history"><RoleGate><RideHistory /></RoleGate></Route>
        <Route path="/social" component={SocialFeed} />
        <Route path="/messages"><RoleGate><Messages /></RoleGate></Route>
        <Route path="/profile/preview"><RoleGate><ProfileRoute preview /></RoleGate></Route>
        <Route path="/u/:username"><ProfileRoute /></Route>
        <Route path="/privacy" component={Privacy} />
        <Route path="/products" component={ProductsRoute} />
        <Route path="/provider-dashboard"><RoleGate route="provider"><ProviderDashboard /></RoleGate></Route>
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
