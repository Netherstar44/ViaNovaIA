export function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

export function matchesSearch(query: string, ...fields: (string | null | undefined)[]) {
  if (!query) return true;
  const text = normalizeSearch(fields.join(" "));
  return query.split(" ").every(word => text.includes(word));
}

export function priceRangeFor(value: unknown): "$" | "$$" | "$$$" | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  const price = Number(value);
  if (!Number.isFinite(price) || price <= 0) return undefined;
  if (price <= 120_000) return "$";
  if (price <= 350_000) return "$$";
  return "$$$";
}
