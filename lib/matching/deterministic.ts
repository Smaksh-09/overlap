import type { Profile } from "../profile/schema.ts";
import { industryMatches, normalizeIndustry, normalizeSkill, normalizeText, normalizeWorkMode } from "./normalize.ts";
import type { CandidateContact, CandidateStartup, Source } from "./types.ts";

export const weights = {
  technicalFit: 25,
  hiringSignals: 20,
  industryFit: 15,
  workFit: 15,
  stageTeamFit: 10,
  sharedBackground: 10,
  contactSuitability: 5,
} as const;
export const hiringFreshnessDays = 90;

type Feature = keyof typeof weights;
type Component = {
  feature: Feature;
  weight: number;
  value: number | null;
  reason: string;
  evidence: Source[];
};
type Signal = { value: number | null; reason: string };

function sourceFields(sources: Source[], ...fields: string[]) {
  return sources.filter(({ field }) => fields.includes(field));
}

function component(feature: Feature, signal: Signal, evidence: Source[]): Component {
  return { feature, weight: weights[feature], ...signal, evidence };
}

function average(parts: Signal[], unknown: string): Signal {
  const known = parts.flatMap((part) => part.value === null ? [] : [{ ...part, value: part.value }]);
  if (!known.length) return { value: null, reason: unknown };
  return {
    value: known.reduce((sum, part) => sum + part.value, 0) / known.length,
    reason: known.map((part) => part.reason).join(" "),
  };
}

function overlap(preferred: string[], available: string[], label: string, matches = (a: string, b: string) => a === b): Signal {
  const usable = (items: string[]) => [...new Set(items.filter((item) => item && item !== "unknown"))];
  const wanted = usable(preferred);
  const known = usable(available);
  if (!wanted.length || !known.length) return { value: null, reason: `Missing ${label} evidence.` };
  const shared = wanted.filter((item) => known.some((value) => matches(item, value)));
  return {
    value: Number(shared.length > 0),
    reason: shared.length ? `Matched ${label}: ${shared.join(", ")}.` : `The known ${label} do not overlap.`,
  };
}

function technicalFit(profile: Profile, startup: CandidateStartup): Signal {
  const skills = new Set([...profile.skills, ...profile.projects.flatMap((project) => project.technologies)].map(normalizeSkill));
  const stack = [...new Set(startup.techStack.map(normalizeSkill).filter(Boolean))];
  if (!stack.length || !skills.size) return { value: null, reason: "Published startup stack or confirmed profile skills are missing." };
  const matched = stack.filter((skill) => skills.has(skill));
  return {
    value: matched.length / stack.length,
    reason: matched.length
      ? `Confirmed skills cover ${matched.length} of ${stack.length} published company technologies (${matched.join(", ")}). Company stack is a general signal.`
      : "Confirmed skills do not overlap the published company stack.",
  };
}

function hiringSignal(startup: CandidateStartup, asOf: string, freshnessDays: number): Signal {
  const date = Date.parse(startup.hiringEvidenceDate ?? "");
  const age = (Date.parse(asOf) - date) / 86_400_000;
  if (!Number.isFinite(age) || age < 0 || age > freshnessDays) {
    return { value: null, reason: "Current dated hiring evidence is missing." };
  }
  switch (startup.hiringStatus) {
    case "ACTIVE_RELEVANT": return { value: 1, reason: "A relevant opening is documented." };
    case "SIGNAL_RELEVANT": return { value: 0.7, reason: "A relevant hiring signal is documented." };
    case "UNRELATED_OPENING": return { value: 0.3, reason: "Documented openings are outside the target hiring category." };
    default: return { value: null, reason: "Hiring status is unknown." };
  }
}

const engagementPatterns = [
  [/\bintern(?:ship)?\b/, "internship"],
  [/\bcontract(?:or)?\b/, "contract"],
  [/\bfull[- ]time\b/, "full-time"],
  [/\bpart[- ]time\b/, "part-time"],
] as const;

function engagementFit(preferred: string[], roles: string[]): Signal {
  const kinds = roles.map((role) => {
    const title = normalizeText(role);
    return engagementPatterns.flatMap(([pattern, kind]) => pattern.test(title) ? [kind] : []);
  });
  const matched = kinds.flat().find((kind) => preferred.includes(kind));
  if (matched) return { value: 1, reason: `A published role lists ${matched} engagement.` };
  if (kinds.length && kinds.every((kind) => kind.length)) {
    return { value: 0, reason: "The listed engagement types differ from the profile preferences." };
  }
  return { value: null, reason: "Engagement type is unknown." };
}

export function startupComponents(profile: Profile, startup: CandidateStartup, asOf: string, freshnessDays = hiringFreshnessDays) {
  const prefs = profile.preferences;
  const sources = startup.sources;
  const hiring = hiringSignal(startup, asOf, freshnessDays);
  const result = [
    component("technicalFit", technicalFit(profile, startup), sourceFields(sources, "techStack")),
    component("hiringSignals", hiring, sourceFields(sources, "hiringStatus", "hiringRoles", "hiringEvidenceDate")),
  ];
  if (prefs.industries.length) {
    const wanted = [...new Set(prefs.industries.map(normalizeIndustry).filter(Boolean))];
    const known = startup.industryTags.map(normalizeIndustry).filter((tag) => tag && tag !== "unknown");
    const matched = wanted.filter((preference) => known.some((tag) => industryMatches(preference, tag)));
    result.push(component("industryFit", {
      value: wanted.length && known.length ? matched.length / wanted.length : null,
      reason: matched.length ? `Matched industry preferences: ${matched.join(", ")}.`
        : known.length && wanted.length ? "Published industries do not overlap the preferred categories." : "Industry evidence is missing.",
    }, sourceFields(sources, "industryTags", "description")));
  }
  const workModes = prefs.workModes.map(normalizeWorkMode).filter((mode) => mode !== null);
  if (workModes.length || prefs.engagementTypes.length) {
    const mode = normalizeWorkMode(startup.workMode);
    const parts = [
      ...(workModes.length ? [overlap(workModes, mode ? [mode] : [], "work modes")] : []),
      ...(prefs.engagementTypes.length && hiring.value !== null ? [engagementFit(prefs.engagementTypes, startup.hiringRoles)] : []),
    ];
    result.push(component("workFit", average(parts, "Compatible work mode or engagement evidence is missing."),
      sourceFields(sources, "workMode", "hiringRoles")));
  }
  if (prefs.preferredStages.length || prefs.preferredTeamSizes.length) {
    result.push(component("stageTeamFit", average([
      overlap(prefs.preferredStages.map(normalizeText), [normalizeText(startup.fundingStage ?? "")], "funding stages"),
      overlap(prefs.preferredTeamSizes.map(normalizeText), [normalizeText(startup.teamSizeBand ?? "")], "team sizes"),
    ], "Funding stage or team size evidence is missing."), sourceFields(sources, "fundingStage", "teamSizeBand")));
  }
  return result;
}

function roleFit(roles: string[], title: string): Signal {
  const role = normalizeText(title);
  const target = roles.map(normalizeText);
  const engineering = target.some((value) => /\b(engineer\w*|developer|backend|frontend|full[- ]?stack|software|technical|devops)\b/.test(value));
  const technical = /\b(cto|chief technology officer|engineer\w*|technical (?:co-?)?founder)\b/.test(role);
  let value: number | null = null;
  if (target.includes(role) && role) value = 1;
  else if (engineering && technical) value = 1;
  else if (engineering && /\b(ceo|chief executive officer)\b/.test(role)) value = 0.75;
  else if (engineering && /\b(cpo|cfo|cmo|chief (?:product|financial|marketing) officer)\b/.test(role)) value = 0.2;
  return { value, reason: value === null ? "Target-role relevance is unknown." : `Published title: ${title}.` };
}

export function scoreContact(profile: Profile, contact: CandidateContact, startup: readonly Component[]) {
  const shared = average([
    overlap(profile.education.map((item) => normalizeText(item.institution)), contact.education.map((item) => normalizeText(item.institution)), "institutions"),
    overlap(profile.experience.map((item) => normalizeText(item.company)), contact.experience.map((item) => normalizeText(item.company)), "employers"),
    overlap(profile.interests.map(normalizeIndustry), contact.interests.map(normalizeIndustry), "interests"),
  ], "Comparable professional background is missing.");
  const hasChannel = Boolean(contact.linkedinUrl || contact.xUrl ||
    (contact.emailSource === "PUBLICLY_LISTED" && contact.publicBusinessEmail));
  const channel = { value: hasChannel ? 1 : null, reason: "A public professional contact channel is listed." };
  const suitability = average([roleFit(profile.preferences.roles, contact.title), channel], "Target-role relevance and public contact channels are unknown.");
  const components = [
    ...startup,
    component("sharedBackground", shared, sourceFields(contact.sources, "education", "experience", "interests")),
    component("contactSuitability", suitability, sourceFields(contact.sources, "title", "linkedinUrl", "xUrl", "publicBusinessEmail")),
  ];
  const applicableWeight = components.reduce((sum, item) => sum + item.weight, 0);
  const knownWeight = components.reduce((sum, item) => sum + (item.value === null ? 0 : item.weight), 0);
  const breakdown = components.map((item) => ({
    ...item,
    weightedContribution: 100 * item.weight * (item.value ?? 0.5) / applicableWeight,
  }));
  const deterministicScore = breakdown.reduce((sum, item) => sum + item.weightedContribution, 0);
  return {
    deterministicScore: Math.min(100, deterministicScore),
    finalScore: Math.min(100, deterministicScore),
    evidenceCoverage: knownWeight / applicableWeight,
    breakdown: {
      components: breakdown,
      warnings: breakdown.filter((item) => item.value === null).map((item) => item.reason),
    },
    reasons: breakdown.filter((item) => item.value !== null && item.value > 0.5)
      .sort((a, b) => b.weightedContribution - a.weightedContribution)
      .slice(0, 3).map((item) => item.reason),
  };
}
