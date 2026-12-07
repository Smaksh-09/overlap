import { contentHash } from "./embedding-provider.ts";
import type { Profile } from "../profile/schema.ts";

function text(value?: string | null, max = 180) {
  return (value ?? "").normalize("NFKC")
    .replace(/(?:https?:\/\/|www\.|mailto:)\S+/gi, "")
    .replace(/[\w.!#$%&'*+/=?^_`{|}~-]+@[\w.-]+\.[a-z]{2,}/gi, "")
    .replace(/\s+/g, " ").trim().slice(0, max);
}

function tags(values: string[], count = 18) {
  return [...new Set(values.map((value) => text(value, 50)).filter(Boolean))].sort().slice(0, count);
}

type Field = string | string[] | { [key: string]: Field }[];
function fields(value: Record<string, Field>) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry.length));
}
function rows<R>(values: R[], build: (value: R) => Record<string, Field>, limit: number) {
  return values.slice(0, limit).map((value) => fields(build(value))).filter((value) => Object.keys(value).length);
}

function input(kind: "profile" | "contact", content: Record<string, Field>) {
  const data = fields(content);
  if (!Object.keys(data).length) return null;
  const serialized = JSON.stringify({ type: kind, ...data });
  return { text: serialized, hash: contentHash("embedding-content-v2:" + serialized) };
}

export function profileEmbedding(profile: Pick<Profile, "skills" | "projects" | "experience" | "interests">) {
  return input("profile", {
    skills: tags(profile.skills),
    projects: rows(profile.projects, (p) => ({
      name: text(p.name, 80), description: text(p.description, 200),
      technologies: tags(p.technologies, 8), achievements: tags(p.achievements, 3),
    }), 8),
    experience: rows(profile.experience, (e) => ({
      company: text(e.company, 80), role: text(e.role, 80), description: text(e.description, 160),
    }), 8),
    interests: tags(profile.interests),
  });
}

type StartupFacts = { description?: string; industryTags: string[]; techStack: string[] };
type ContactFacts = {
  title: string; bio?: string | null; interests: string[];
  education: { institution: string; degree?: string | null; field?: string | null }[];
  experience: { company: string; role?: string | null }[];
};
export function contactEmbedding(startup: StartupFacts, contact: ContactFacts) {
  return input("contact", {
    description: text(startup.description, 1200),
    industry: tags(startup.industryTags),
    technologies: tags(startup.techStack),
    title: text(contact.title),
    background: text(contact.bio, 600),
    education: rows(contact.education, (e) => ({
      institution: text(e.institution), degree: text(e.degree), field: text(e.field),
    }), 5),
    experience: rows(contact.experience, (e) => ({ company: text(e.company), role: text(e.role) }), 5),
    interests: tags(contact.interests),
  });
}
