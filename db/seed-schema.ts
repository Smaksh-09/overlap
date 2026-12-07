import { z } from "zod";

const text = z.string().trim().min(1);
const url = z.url({ protocol: /^https?$/ }).refine(value => {
  if (!URL.canParse(value)) return false;
  const parsed = new URL(value);
  return !parsed.username && !parsed.password;
}, "URL credentials are not supported");
const evidence = z.strictObject({
  field: text,
  valueText: text,
  url,
  observedAt: z.iso.date(),
  notes: text.nullable(),
});
const contact = z.strictObject({
  name: text,
  title: text,
  bio: text.nullable(),
  education: z.array(z.strictObject({ institution: text, degree: text.nullable(), field: text.nullable() })),
  experience: z.array(z.strictObject({ company: text, role: text.nullable() })),
  interests: z.array(text),
  publicBusinessEmail: z.email().nullable(),
  emailSource: z.enum(["NONE", "PUBLICLY_LISTED"]),
  linkedinUrl: url.nullable(),
  xUrl: url.nullable(),
  sourceUrl: url,
  sources: z.array(evidence).min(1),
}).refine(item => (item.emailSource === "NONE") === (item.publicBusinessEmail === null), {
  path: ["publicBusinessEmail"],
  message: "A published email is required exactly when emailSource is PUBLICLY_LISTED",
});

export function normalizeDomain(value: string) {
  return new URL(value).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
}

export function normalizeName(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

const startup = z.strictObject({
  name: text,
  website: url,
  description: text,
  country: text,
  city: text.nullable(),
  industryTags: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).min(2).max(4),
  techStack: z.array(text),
  fundingStage: text.nullable(),
  teamSizeBand: text.nullable(),
  workMode: z.enum(["REMOTE", "HYBRID", "ONSITE", "UNKNOWN"]),
  hiringStatus: z.enum(["UNKNOWN", "ACTIVE_RELEVANT", "SIGNAL_RELEVANT", "UNRELATED_OPENING"]),
  hiringRoles: z.array(text),
  hiringEvidenceDate: z.iso.date().nullable(),
  compensationInfo: text.nullable(),
  contacts: z.array(contact).min(1),
  sources: z.array(evidence).min(1),
}).refine(item => item.hiringStatus !== "ACTIVE_RELEVANT" || Boolean(item.hiringRoles.length && item.hiringEvidenceDate), {
  path: ["hiringEvidenceDate"],
  message: "Active hiring requires role titles and an evidence date",
});

export const startupDataset = z.array(startup).min(1).superRefine((rows, ctx) => {
  const domains = new Set<string>();
  for (const [index, row] of rows.entries()) {
    if (URL.canParse(row.website)) {
      const domain = normalizeDomain(row.website);
      if (domains.has(domain)) ctx.addIssue({ code: "custom", path: [index, "website"], message: "Duplicate startup domain" });
      domains.add(domain);
    }
    const names = new Set<string>();
    for (const [contactIndex, item] of row.contacts.entries()) {
      const name = normalizeName(item.name);
      if (names.has(name)) ctx.addIssue({ code: "custom", path: [index, "contacts", contactIndex, "name"], message: "Duplicate contact name" });
      names.add(name);
    }
  }
});

export type StartupSeed = z.infer<typeof startup>;
export type ContactSeed = z.infer<typeof contact>;
export type EvidenceSeed = z.infer<typeof evidence>;
