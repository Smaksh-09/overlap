type RankedContact = {
  contactId: string;
  startupId: string;
  finalScore: number;
  evidenceCoverage: number;
};

export function rankContacts<T extends RankedContact>(contacts: readonly T[]) {
  return [...contacts].sort((a, b) =>
    b.finalScore - a.finalScore ||
    b.evidenceCoverage - a.evidenceCoverage ||
    a.contactId.localeCompare(b.contactId, "en"),
  ).map((contact, index) => ({ ...contact, rank: index + 1 }));
}

export function shortlist<T extends { startupId: string }>(ranked: readonly T[]) {
  const seen = new Set<string>();
  return ranked.filter(({ startupId }) => {
    if (seen.has(startupId)) return false;
    seen.add(startupId);
    return true;
  });
}
