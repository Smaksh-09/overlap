import { z } from "zod";
const line = z.string().trim().max(500);
const detail = z.string().trim().max(4000);
const list = z.array(line.min(1)).max(80);
const url = z.url({ protocol: /^https?$/ });
export const preferences = z
  .object({
    roles: list,
    engagementTypes: z.array(
      z.enum(["internship", "contract", "full-time", "part-time"]),
    ),
    countries: list,
    industries: list,
    workModes: list,
    preferredStages: list,
    preferredTeamSizes: list,
    strictCountry: z.boolean(),
    strictWorkMode: z.boolean(),
    excludeContacted: z.boolean(),
    compensationMin: z.number().nonnegative().optional(),
    compensationMax: z.number().nonnegative().optional(),
    currency: line.optional(),
  })
  .refine(
    (v) =>
      v.compensationMin === undefined ||
      v.compensationMax === undefined ||
      v.compensationMax >= v.compensationMin,
    "Maximum compensation must be at least the minimum.",
  );
export const facts = z.object({
  displayName: line,
  headline: line,
  bio: detail,
  skills: list,
  interests: list,
  links: z.array(url).max(30),
  education: z
    .array(
      z.object({
        institution: line,
        degree: line.optional(),
        field: line.optional(),
        graduationYear: z.number().int().min(1900).max(2200).optional(),
      }),
    )
    .max(40),
  experience: z
    .array(
      z.object({ company: line, role: line, description: detail.optional() }),
    )
    .max(40),
  projects: z
    .array(
      z.object({
        name: line.min(1),
        description: detail,
        technologies: list,
        achievements: list,
        url: url.optional(),
      }),
    )
    .max(40),
});
export const profileSchema = facts.extend({
  displayName: line.min(1, "Enter your name."),
  preferences,
});
export type Profile = z.infer<typeof profileSchema>;
export const empty: Profile = {
  displayName: "",
  headline: "",
  bio: "",
  skills: [],
  interests: [],
  links: [],
  education: [],
  experience: [],
  projects: [],
  preferences: {
    roles: [],
    engagementTypes: [],
    countries: ["India"],
    industries: [],
    workModes: [],
    preferredStages: [],
    preferredTeamSizes: [],
    strictCountry: false,
    strictWorkMode: false,
    excludeContacted: false,
  },
};
