import type { ReactNode } from "react";
import { Redirect } from "wouter";
import { useAuth } from "@/lib/auth";
import { roleRouteRedirect, type RoleRoute } from "@/lib/role-home";
import AppLoader from "@/components/AppLoader";

export default function RoleGate({ route = "account", children }: { route?: RoleRoute; children?: ReactNode }) {
  const { loading, isAuthenticated, user } = useAuth();
  if (loading) return <AppLoader variant="route" />;
  const destination = roleRouteRedirect(route, isAuthenticated ? user : null);
  if (destination) return <Redirect to={destination} replace />;
  // Remount views on account/role changes; their forms and pending reads are scoped to the old view.
  return <SessionView key={JSON.stringify([user?.username, user?.role])}>{children}</SessionView>;
}

function SessionView({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}
