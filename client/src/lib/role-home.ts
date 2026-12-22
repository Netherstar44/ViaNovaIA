import type { User, UserRole } from "./auth";

type SessionUser = Pick<User, "role" | "roleChangedAt">;
export type RoleRoute = "account" | "onboarding" | "admin" | "taxi" | "provider" | "products" | "services" | "legacy-services";

export const servicesPath = "/products?seccion=servicios";

export function roleHome(role: UserRole | null | undefined): "/login" | "/admin" | "/taxi-dashboard" | "/dashboard" {
  if (!role) return "/login";
  if (role === "admin") return "/admin";
  if (role === "taxi") return "/taxi-dashboard";
  return "/dashboard";
}

export function needsRoleSelection(user: SessionUser | null | undefined): boolean {
  return user?.role === "traveler" && user.roleChangedAt === null;
}

export function signedInHome(user: SessionUser): string {
  return needsRoleSelection(user) ? "/select-role" : roleHome(user.role);
}

export function managesProducts(role: UserRole | null | undefined): boolean {
  return role === "hotel" || role === "restaurant" || role === "recreation" || role === "translator";
}

export function managesServices(role: UserRole | null | undefined): boolean {
  return role === "taxi" || managesProducts(role);
}

/** UI-only decision. Resource ownership and permissions remain server-side. */
export function roleRouteRedirect(route: RoleRoute, user: SessionUser | null): string | null {
  if (!user) return "/login";
  const { role } = user;
  switch (route) {
    case "account":
      return null;
    case "onboarding":
      return needsRoleSelection(user) ? null : roleHome(role);
    case "admin":
      return role === "admin" ? null : signedInHome(user);
    case "taxi":
      return role === "taxi" ? null : signedInHome(user);
    case "provider":
      return managesServices(role) ? null : signedInHome(user);
    case "products":
      return managesProducts(role) ? null : role === "taxi" ? "/taxi-dashboard" : "/dashboard";
    case "services":
      return managesServices(role) ? null : "/settings";
    case "legacy-services":
      return managesServices(role) ? servicesPath : "/settings";
  }
}
