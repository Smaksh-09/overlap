import type { Status, channels } from "@/lib/outreach/tracker";
import type { Mode } from "./workspace";

export type Source = { id: string; field: string; valueText?: string; url: string; observedAt: string; notes?: string | null };
export type Breakdown = { components: { feature: string; weight: number; value: number | null; reason: string; weightedContribution: number; evidence: Source[] }[]; warnings: string[] };
export type Score = { rank: number; finalScore: number; deterministicScore: number; semanticScore: number | null; evidenceCoverage: number; breakdown: Breakdown; reasons: string[] };
export type Startup = {
  id: string; name: string; website: string | null; description: string; country: string; city: string | null;
  industryTags: string[]; workMode: string; hiringStatus: string;
};
export type Rank = Score & { contactId: string; startupId: string; contact: { id: string; name: string; title: string }; startup: Startup };
export type Run = { runId: string; mode: Mode; fallbackReason: string | null; stale: boolean; results: Rank[] };
export type Project = { id: string; name: string; description: string; technologies: string[]; url: string | null };
export type Contact = {
  id: string; name: string; title: string; bio: string | null; publicBusinessEmail: string | null; emailSource: string;
  verificationStatus: string; linkedinUrl: string | null; xUrl: string | null;
  education: { institution: string; degree: string | null; field: string | null }[];
  experience: { company: string; role: string | null }[];
  sources: Source[];
  startup: Startup & { techStack: string[]; hiringRoles: string[]; hiringEvidenceDate: string | null; sources: Source[] };
  latestMatch: (Score & { mode: Mode; stale: boolean; fallbackReason: string | null }) | null;
  suggestedProject: Project | null;
};
export type OutreachEvent = { id: string; type: string; occurredAt: string; metadata: { from?: string; to?: string; reason?: string; revision?: number } | null };
export type OutreachRow = {
  id: string; contactId: string; startupId: string; contactName: string; startupName: string;
  channel: typeof channels[number]; status: Status; revision: number; updatedAt: string;
  nextFollowUpAt: string | null; followUpDue: boolean;
  duplicateWarning: { id: string; scope: "STARTUP" | "CONTACT"; updatedAt: string; status: Status } | null;
};
export type Draft = OutreachRow & {
  subject: string | null; body: string; draftMode: "AI" | "TEMPLATE" | "MANUAL"; templateId: string | null;
  approvedRevision: number | null; usedEvidenceIds: string[]; fallbackReason: string | null;
  selectedProject: Project | null; events: OutreachEvent[];
  publicBusinessEmail: string | null; previewUrl: string | null;
  testAttempt: "PENDING" | "ACCEPTED" | "FAILED" | "UNKNOWN" | null;
  testDelivery: { mode: "test" | "disabled"; recipient: string | null };
};
