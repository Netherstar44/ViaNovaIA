import assert from "node:assert/strict";
import { test } from "node:test";
import type { NeonQueryFunction } from "@neondatabase/serverless";
import { readSocialProfile, socialProfileResponse, type SocialProfileRow } from "../server/social-profile.js";

const row: SocialProfileRow = {
  username: "provider",
  name: "Proveedor de prueba",
  avatarUrl: null,
  bannerUrl: null,
  bio: null,
  role: "hotel",
  createdAt: "2026-01-08 12:00:00",
  contactEmail: "public-contact@example.test",
  contactPhone: null,
  contactWebsite: null,
  contactVisibility: "followers",
  postsCount: 3,
  followers: 2,
  following: 1,
  isFollowing: false,
  isBlocked: false,
  isBlockedBy: false,
};

test("social profile: both actor and target are bound parameters to one request", async () => {
  const calls: string[][] = [];
  const sql = (async (_query: TemplateStringsArray, ...params: string[]) => {
    calls.push(params);
    return params[1] === row.username ? [row] : [];
  }) as unknown as NeonQueryFunction<false, false>;

  assert.deepEqual(await readSocialProfile(sql, row.username, "follower"), row);
  assert.equal(await readSocialProfile(sql, "missing", ""), undefined);
  assert.deepEqual(calls, [["follower", "provider"], ["", "missing"]]);
});

test("social profile: contacts remain subject to visibility and blocks in both directions", () => {
  assert.equal(socialProfileResponse(row, "").contact, null);
  assert.equal(socialProfileResponse(row, "other").contact, null);
  assert.equal(socialProfileResponse({ ...row, contactVisibility: "private", isFollowing: true }, "follower").contact, null);
  assert.equal(socialProfileResponse({ ...row, contactVisibility: "private" }, "provider").contact?.email, row.contactEmail);
  assert.equal(socialProfileResponse({ ...row, contactVisibility: "public" }, "").contact?.email, row.contactEmail);
  assert.equal(socialProfileResponse({ ...row, isFollowing: true }, "follower").contact?.email, row.contactEmail);
  assert.equal(socialProfileResponse({ ...row, isFollowing: true, isBlocked: true }, "follower").contact, null);
  assert.equal(socialProfileResponse({ ...row, isFollowing: true, isBlockedBy: true }, "follower").contact, null);
  assert.equal(socialProfileResponse({ ...row, contactVisibility: "public", contactEmail: null }, "").contact, null);

  const publicResult = socialProfileResponse(row, "other");
  assert.equal(publicResult.postsCount, 3);
  assert.equal(publicResult.followers, 2);
  assert.equal(publicResult.following, 1);
  assert.equal(publicResult.createdAt, "2026-01-08T12:00:00.000Z");
  for (const field of ["contactEmail", "contactPhone", "contactWebsite"]) assert.equal(field in publicResult, false);
});
