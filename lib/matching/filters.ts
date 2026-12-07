import type { Profile } from "../profile/schema.ts";
import { normalizeText, normalizeWorkMode } from "./normalize.ts";
import type { CandidateStartup } from "./types.ts";

export function startupEligible(
  startup: CandidateStartup,
  preferences: Profile["preferences"],
  blockedCompanies: ReadonlySet<string>,
) {
  if ([startup.id, startup.normalizedDomain].some((value) => value && blockedCompanies.has(normalizeText(value)))) {
    return false;
  }
  const country = normalizeText(startup.country ?? "");
  const countries = preferences.countries.map(normalizeText).filter(Boolean);
  if (preferences.strictCountry && country && country !== "unknown" &&
      countries.length && !countries.includes(country)) return false;

  const workMode = normalizeWorkMode(startup.workMode);
  const modes = preferences.workModes.map(normalizeWorkMode).filter(Boolean);
  return !(preferences.strictWorkMode && workMode && modes.length && !modes.includes(workMode));
}

export function contactEligible(
  contactId: string,
  preferences: Profile["preferences"],
  contacted: ReadonlySet<string>,
) {
  return !preferences.excludeContacted || !contacted.has(contactId);
}
