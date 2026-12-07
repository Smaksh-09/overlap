export const channels = ["EMAIL", "LINKEDIN", "X"] as const;
export const statuses = ["DRAFT", "READY", "TEST_SENT", "CONTACTED", "REPLIED", "INTERVIEW", "REJECTED", "CLOSED"] as const;
export type Status = typeof statuses[number];

const transitions: Record<Status, readonly Status[]> = {
  DRAFT: ["READY", "CONTACTED"],
  READY: ["DRAFT", "CONTACTED"],
  TEST_SENT: ["CONTACTED"],
  CONTACTED: ["REPLIED", "INTERVIEW", "REJECTED", "CLOSED"],
  REPLIED: ["INTERVIEW", "REJECTED", "CLOSED"],
  INTERVIEW: [],
  REJECTED: [],
  CLOSED: [],
};
export const historicalStatuses: readonly Status[] = ["CONTACTED", "REPLIED", "INTERVIEW", "REJECTED", "CLOSED"];

export function canTrackTransition(from: Status, to: Status, approved: boolean, confirmedContacted: boolean, correctionReason?: string) {
  if (from === to) return true;
  if (to === "TEST_SENT") return false;
  if (to === "READY") return from === "DRAFT" && approved;
  if (to === "CONTACTED" && !confirmedContacted) return false;
  if (transitions[from].includes(to)) return true;
  return Boolean(correctionReason) && historicalStatuses.includes(from) && (historicalStatuses.includes(to) || to === "DRAFT");
}

export function duplicateWarning<T extends { id: string; contactId: string; startupId: string }>(
  newestFirst: readonly T[], contactId: string, startupId: string, excludeId?: string,
) {
  const latest = newestFirst.find((item) =>
    item.id !== excludeId && (item.contactId === contactId || item.startupId === startupId),
  );
  return latest ? { ...latest, scope: latest.contactId === contactId ? "CONTACT" : "STARTUP" } : null;
}
