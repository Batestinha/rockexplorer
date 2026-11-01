// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.

/** One locale-independent index form for Portuguese names and aliases. Display text is never changed. */
export function normalizeSearchText(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/gu, " ").trim();
}

/** A nonempty symbol-only query remains literal rather than becoming an empty search. */
export function normalizeSearchQuery(value: string): string {
  return normalizeSearchText(value) || value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}
