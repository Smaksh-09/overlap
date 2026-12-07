export type Source = {
  id: string;
  field: string;
  url: string;
  observedAt: string;
};

export type CandidateContact = {
  id: string;
  title: string;
  bio?: string | null;
  education: { institution: string; degree?: string | null; field?: string | null }[];
  experience: { company: string; role?: string | null }[];
  interests: string[];
  linkedinUrl: string | null;
  xUrl: string | null;
  publicBusinessEmail: string | null;
  emailSource: string;
  sources: Source[];
};

export type CandidateStartup = {
  id: string;
  name: string;
  description?: string;
  normalizedDomain: string | null;
  country: string | null;
  industryTags: string[];
  techStack: string[];
  fundingStage: string | null;
  teamSizeBand: string | null;
  workMode: string;
  hiringStatus: string;
  hiringRoles: string[];
  hiringEvidenceDate: string | null;
  sources: Source[];
  contacts: CandidateContact[];
};
