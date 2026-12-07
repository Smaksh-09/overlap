import { empty } from "./schema.ts";
export function parseRules(text: string) {
  const profile = structuredClone(empty);
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const skills = [
    "TypeScript",
    "JavaScript",
    "React",
    "Next.js",
    "Node.js",
    "PostgreSQL",
    "Python",
    "Java",
    "Go",
    "Rust",
    "SQL",
    "Docker",
    "AWS",
    "Git",
    "MongoDB",
  ];
  profile.skills = skills.filter((skill) =>
    new RegExp(
      "(?<![a-z0-9])" + skill.replaceAll(".", "\\.") + "(?![a-z0-9])",
      "i",
    ).test(text),
  );
  profile.links = [...new Set(text.match(/https?:\/\/[^\s<>()]+/gi) ?? [])]
    .map((x) => x.replace(/[.,;]+$/, ""))
    .filter((x) => URL.canParse(x))
    .slice(0, 30);
  const first = lines[0] ?? "";
  if (
    /^[\p{L}][\p{L}'’. -]{1,75}$/u.test(first) &&
    !/resume|curriculum vitae|education|skills/i.test(first)
  )
    profile.displayName = first;
  let section = "";
  for (const line of lines.slice(1)) {
    const heading = line.match(
      /^(skills|education|projects|experience|interests|summary|achievements|technologies|links)\s*(?::\s*(.*)|$)/i,
    );
    if (heading) section = heading[1].toLowerCase();
    const value = (heading ? (heading[2] ?? "") : line)
      .replace(/^[-•]\s*/, "")
      .trim();
    if (!value || /^--\s*\d+/.test(value)) continue;
    if (section === "summary")
      profile.bio = (profile.bio + " " + value).trim().slice(0, 4000);
    if (section === "interests")
      profile.interests.push(
        ...value
          .split(/[,;]/)
          .map((x) => x.trim().slice(0, 500))
          .filter(Boolean),
      );
    if (section === "education")
      profile.education.push({ institution: value.slice(0, 500) });
    if (section === "experience")
      profile.experience.push({
        company: "",
        role: "",
        description: value.slice(0, 4000),
      });
    if (section === "projects")
      profile.projects.push({
        name: value.slice(0, 500),
        description: "",
        technologies: [],
        achievements: [],
      });
    const project = profile.projects.at(-1);
    if (project && section === "technologies")
      project.technologies.push(
        ...value
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean),
      );
    if (project && section === "achievements")
      project.achievements.push(value.slice(0, 500));
  }
  return profile;
}
