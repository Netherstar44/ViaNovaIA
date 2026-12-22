import assert from "node:assert/strict";
import { test } from "node:test";
import type { UserRole } from "../client/src/lib/auth";
import {
  managesProducts,
  managesServices,
  roleHome,
  roleRouteRedirect,
  servicesPath,
  signedInHome,
  type RoleRoute,
} from "../client/src/lib/role-home";

const routes: RoleRoute[] = ["account", "onboarding", "admin", "taxi", "provider", "products", "services", "legacy-services"];
const existing = (role: UserRole) => ({ role, roleChangedAt: "2026-12-01T09:00:00Z" });

test("all private destinations wait for a session; anonymous routes go to login", () => {
  for (const route of routes) assert.equal(roleRouteRedirect(route, null), "/login", route);
  assert.equal(roleHome(undefined), "/login");
});

test("role homes and direct links use the active role, preserving services and advanced analytics", () => {
  const expected: Record<UserRole, (string | null)[]> = {
    traveler: [null, "/dashboard", "/dashboard", "/dashboard", "/dashboard", "/dashboard", "/settings", "/settings"],
    hotel: [null, "/dashboard", "/dashboard", "/dashboard", null, null, null, servicesPath],
    restaurant: [null, "/dashboard", "/dashboard", "/dashboard", null, null, null, servicesPath],
    recreation: [null, "/dashboard", "/dashboard", "/dashboard", null, null, null, servicesPath],
    translator: [null, "/dashboard", "/dashboard", "/dashboard", null, null, null, servicesPath],
    taxi: [null, "/taxi-dashboard", "/taxi-dashboard", null, null, "/taxi-dashboard", null, servicesPath],
    admin: [null, "/admin", null, "/admin", "/admin", "/dashboard", "/settings", "/settings"],
  };
  for (const [role, destinations] of Object.entries(expected)) {
    const user = existing(role as UserRole);
    assert.deepEqual(routes.map((route) => roleRouteRedirect(route, user)), destinations, role);
    assert.equal(signedInHome(user), destinations[1]);
    assert.equal(managesProducts(user.role), destinations[5] === null);
    assert.equal(managesServices(user.role), destinations[6] === null);
  }
});

test("new traveler sees onboarding once, old responses without the marker are not redirected", () => {
  const fresh = { role: "traveler", roleChangedAt: null } as const;
  assert.equal(signedInHome(fresh), "/select-role");
  assert.equal(roleRouteRedirect("onboarding", fresh), null);
  assert.equal(signedInHome({ role: "traveler" }), "/dashboard");
  assert.equal(signedInHome(existing("traveler")), "/dashboard");
  assert.equal(signedInHome({ role: "taxi", roleChangedAt: null }), "/taxi-dashboard");
});

test("redirect targets admitted by their own guards never produce a cycle", () => {
  const targets: Record<string, RoleRoute> = {
    "/dashboard": "account", "/settings": "account", "/select-role": "onboarding",
    "/admin": "admin", "/taxi-dashboard": "taxi", [servicesPath]: "services",
  };
  const roles = ["traveler", "hotel", "restaurant", "recreation", "translator", "taxi", "admin"] as const;
  for (const user of [...roles.map(existing), { role: "traveler" as const, roleChangedAt: null }]) {
    for (const route of routes) {
      const destination = roleRouteRedirect(route, user);
      if (destination) assert.equal(roleRouteRedirect(targets[destination], user), null, `${user.role} ${route}`);
    }
  }
});
