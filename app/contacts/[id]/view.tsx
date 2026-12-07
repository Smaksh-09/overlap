"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Contact } from "../../models";
import { EmptyState, externalUrl, formatDate, humanize, PageTitle, Pill, Problem } from "../../ui";
import { ApiError, useResource, useWorkspace } from "../../workspace";

const emailVerification: Record<string, string> = { DOMAIN_VALID: "MX confirmed", MAILBOX_VERIFIED: "Mailbox verified", UNKNOWN: "MX unknown", INVALID: "Invalid", CATCH_ALL_OR_UNKNOWN: "Catch-all or unknown" };

export default function ContactView({ id }: { id: string }) {
  const router = useRouter();
  const { api } = useWorkspace();
  const { value: contact, error } = useResource<Contact>("/api/contacts/" + encodeURIComponent(id));
  const [problem, setProblem] = useState("");
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function draft(allowDuplicate = false) {
    setBusy(true); setProblem("");
    try {
      const result = await api<{ id: string }>("/api/outreach/draft", { method: "POST", body: JSON.stringify({ contactId: id, allowDuplicate }) });
      router.push("/outreach/" + result.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === "DUPLICATE_OUTREACH") {
        setDuplicate((err.details as { id?: string } | null)?.id ?? "");
      } else setProblem((err as Error).message);
    } finally { setBusy(false); }
  }
  if (!contact) return <div className="page"><Link className="text-link" href="/discover">← Discover</Link>{error ? <Problem message={error} /> : <p role="status" className="muted">Loading contact…</p>}</div>;
  const { startup, latestMatch: match, suggestedProject: project } = contact;
  const sources = [...contact.sources, ...startup.sources];
  return <div className="page stack">
    <Link className="text-link back" href="/discover">← Back to Discover</Link>
    <PageTitle label="Founder profile" title={contact.name} description={contact.title + " · " + startup.name}
      actions={<button className="button primary" disabled={busy} onClick={() => void draft()}>{busy ? "Drafting…" : "Draft Outreach"} <span aria-hidden="true">↗</span></button>} />
    <Problem message={problem} />
    {duplicate !== null && <div className="mode-banner"><Pill tone="amber">Existing outreach</Pill><span>A draft or outreach record already exists for this contact or startup.</span>
      {duplicate && <Link className="text-link" href={"/outreach/" + duplicate}>Open existing</Link>}
      <button className="button small" disabled={busy} onClick={() => void draft(true)}>Create another</button></div>}
    <div className="detail-grid">
      <section className="panel stack"><h2>About {contact.name.split(" ")[0]}</h2>
        <p>{contact.bio ?? "No published biography is available."}</p>
        <div className="tag-row"><Pill tone={contact.emailSource === "PUBLICLY_LISTED" ? "green" : "neutral"}>{contact.emailSource === "PUBLICLY_LISTED" ? "Public business email" : "No public email"}</Pill><Pill>{emailVerification[contact.verificationStatus] ?? humanize(contact.verificationStatus)}</Pill></div>
        {contact.publicBusinessEmail && <p className="muted">{contact.publicBusinessEmail}</p>}
        {(externalUrl(contact.linkedinUrl) || externalUrl(contact.xUrl)) && <div className="actions">{[["LinkedIn", contact.linkedinUrl], ["X", contact.xUrl]].map(([label, url]) => externalUrl(url) && <a key={label} className="text-link" href={externalUrl(url)} target="_blank" rel="noreferrer">{label} ↗</a>)}</div>}
        <div><h3>Education</h3>{contact.education.length ? <ul className="fact-list">{contact.education.map((item, index) => <li key={index}><strong>{item.institution}</strong>{(item.degree || item.field) && <span>{[item.degree, item.field].filter(Boolean).join(" · ")}</span>}</li>)}</ul> : <p className="muted">No sourced education details.</p>}</div>
        <div><h3>Past companies</h3>{contact.experience.length ? <ul className="fact-list">{contact.experience.map((item, index) => <li key={index}><strong>{item.company}</strong>{item.role && <span>{item.role}</span>}</li>)}</ul> : <p className="muted">No sourced experience details.</p>}</div>
      </section>
      <section className="panel stack"><div className="section-heading"><h2>{startup.name}</h2>{externalUrl(startup.website) && <a href={externalUrl(startup.website)} className="text-link" target="_blank" rel="noreferrer">Website ↗</a>}</div>
        <p>{startup.description}</p>
        <div className="tag-row"><Pill>{[startup.city, startup.country].filter(Boolean).join(", ")}</Pill><Pill>{startup.workMode === "UNKNOWN" ? "Work mode unknown" : humanize(startup.workMode)}</Pill></div>
        <div><h3>Tech stack</h3><div className="tag-row">{startup.techStack.length ? startup.techStack.map((tech) => <Pill key={tech}>{tech}</Pill>) : <span className="muted">No published stack.</span>}</div></div>
        <div><h3>Hiring evidence</h3><p className="muted">{humanize(startup.hiringStatus)}{startup.hiringEvidenceDate ? " · " + formatDate(startup.hiringEvidenceDate) : ""}</p>
          {startup.hiringRoles.length > 0 && <ul className="reasons">{startup.hiringRoles.slice(0, 4).map((role) => <li key={role}>{role}</li>)}</ul>}
          {startup.hiringRoles.length > 4 && <details className="more-roles"><summary>{startup.hiringRoles.length - 4} more roles</summary><ul className="reasons">
            {startup.hiringRoles.slice(4).map((role) => <li key={role}>{role}</li>)}
          </ul></details>}</div>
      </section>
    </div>
    {match ? <section className="panel stack">
      <div className="section-heading"><h2>Match breakdown</h2>{match.stale && <Pill tone="amber">Saved run needs refresh</Pill>}</div>
      <div className="metrics">
        {[["Final score", Math.round(match.finalScore)], ["Deterministic", Math.round(match.deterministicScore)], ["Semantic similarity", match.semanticScore === null ? "—" : Math.round(match.semanticScore)], ["Evidence coverage", Math.round(match.evidenceCoverage * 100) + "%"]].map(([label, value]) => <div key={label}><strong>{value}</strong><span>{label}</span></div>)}
      </div>
      <div className="breakdown">{match.breakdown.components.map((item) => <div key={item.feature}><strong>{humanize(item.feature)} <span className="muted">· {item.weight}% weight</span></strong><p>{item.reason}</p><Pill>{item.value === null ? "Unknown" : Math.round(item.value * 100) + "%"}</Pill></div>)}</div>
    </section> : <EmptyState title="No saved match yet"><Link className="text-link" href="/discover">Run a match in Discover →</Link></EmptyState>}
    <section className="panel stack"><h2>Best project to mention</h2>{project ? <><h3>{project.name}</h3><p>{project.description}</p><div className="tag-row">{project.technologies.map((tech) => <Pill key={tech}>{tech}</Pill>)}</div></> : <p className="muted">No saved project has a verified skill or industry overlap.</p>}</section>
    <details className="panel"><summary>Source evidence <span className="muted">· {sources.length}</span></summary>
      <ul className="source-list">{sources.map((source) => <li key={source.id}>
        {externalUrl(source.url) && <a className="text-link" href={externalUrl(source.url)} target="_blank" rel="noreferrer">{humanize(source.field)} ↗</a>}
        <span>{source.valueText ?? source.notes}</span><small>{formatDate(source.observedAt)}</small>
      </li>)}</ul>
    </details>
  </div>;
}
