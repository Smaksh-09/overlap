export function normalizeText(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

const skillAliases: Record<string, string> = {
  ts: "typescript", js: "javascript", es6: "javascript",
  postgres: "postgresql", psql: "postgresql", pg: "postgresql",
  node: "nodejs", reactjs: "react", k8s: "kubernetes",
  golang: "go", cpp: "c++", csharp: "c#",
};

export function normalizeSkill(value: string) {
  const key = normalizeText(value)
    .replace(/\s+v?\d+(?:\.\d+)*(?:\+)?$/, "")
    .replace(/^(python|java|node\.js|typescript|javascript|react|next\.js)v?\d+(?:\.\d+)*$/, "$1")
    .replace(/[.\s_-]/g, "");
  return Object.hasOwn(skillAliases, key) ? skillAliases[key] : key;
}

const industryAliases: Record<string, string> = {
  "developer-tooling": "developer-tools", devtools: "developer-tools",
  "financial-technology": "fintech", "artificial-intelligence": "ai",
  "software-as-a-service": "saas", ecommerce: "e-commerce",
};
const industryParents: Record<string, string> = {
  "ai-agents": "ai", "b2b-saas": "saas", payments: "fintech",
};

export function normalizeIndustry(value: string) {
  const key = normalizeText(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return Object.hasOwn(industryAliases, key) ? industryAliases[key] : key;
}

export function industryMatches(preference: string, tag: string) {
  return preference === tag || (
    Object.hasOwn(industryParents, tag) && industryParents[tag] === preference
  );
}

export function normalizeWorkMode(value: string) {
  const mode = normalizeText(value).replace(/[- ]/g, "");
  return ["remote", "hybrid", "onsite"].includes(mode) ? mode : null;
}
