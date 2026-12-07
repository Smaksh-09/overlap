import { industryMatches, normalizeIndustry, normalizeSkill } from "../matching/normalize.ts";

type Project = { technologies: string[]; categoryTags: string[] };

export function selectProject<T extends Project>(projects: readonly T[], techStack: readonly string[], industries: readonly string[]) {
  const stack = new Set(techStack.map(normalizeSkill).filter(Boolean));
  const tags = industries.map(normalizeIndustry).filter(Boolean);
  let best: T | undefined;
  let bestScore = 0;
  for (const project of projects) {
    const skills = new Set(project.technologies.map(normalizeSkill).filter(Boolean));
    const categories = new Set(project.categoryTags.map(normalizeIndustry).filter(Boolean));
    const score = [...skills].filter((skill) => stack.has(skill)).length +
      [...categories].filter((tag) => tags.some((industry) => industryMatches(tag, industry))).length;
    if (score > bestScore) {
      best = project;
      bestScore = score;
    }
  }
  return best;
}
