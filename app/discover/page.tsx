"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { shortlist } from "@/lib/matching/shortlist";
import type { Run } from "../models";
import { EmptyState, humanize, PageTitle, Pill, Problem } from "../ui";
import { ApiError, useWorkspace } from "../workspace";

const reasons: Record<string, string> = {
  EMBEDDINGS_DISABLED: "AI matching is turned off.",
  EMBEDDING_KEY_MISSING: "The embedding key is missing.",
  EMBEDDING_KEY_UNVERIFIED: "The current key needs fresh cached embeddings.",
  EMBEDDING_AUTH_FAILED: "The embedding provider rejected its credentials.",
  EMBEDDING_RATE_LIMITED: "The embedding provider reached its rate limit.",
  EMBEDDING_CACHE_MISSING: "Some profile or contact embeddings are missing.",
  EMBEDDING_CACHE_STALE: "Some embeddings need to be refreshed.",
  EMBEDDING_INPUT_EMPTY: "Some profiles have no usable embedding input.",
  NO_ELIGIBLE_CONTACTS: "No contacts matched the saved preferences.",
};
const unique = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b));

export default function Discover() {
  const { api, setMatchMode, notify } = useWorkspace();
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [missingProfile, setMissingProfile] = useState(false);
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("");
  const [industry, setIndustry] = useState("");
  const [hiring, setHiring] = useState("");
  const [full, setFull] = useState(false);
  useEffect(() => {
    const fromUrl = new URL(window.location.href).searchParams.get("run");
    const id = fromUrl || sessionStorage.getItem("overlap-run");
    let alive = true;
    Promise.resolve().then(() => id ? api<Run>("/api/matches/" + encodeURIComponent(id)) : null).then((result) => {
      if (alive && result) { setRun(result); setMatchMode(result.mode); }
    }).catch((err: Error) => {
      if (alive) { setError(err.message); sessionStorage.removeItem("overlap-run"); }
    }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [api, setMatchMode]);
  async function match() {
    setBusy(true); setError(""); setMissingProfile(false);
    try {
      const result = await api<Run>("/api/matches", { method: "POST" });
      setRun(result); setMatchMode(result.mode);
      sessionStorage.setItem("overlap-run", result.runId);
      const url = new URL(window.location.href);
      url.searchParams.set("run", result.runId);
      window.history.replaceState(null, "", url);
      notify("Match run saved");
    } catch (err) {
      setError((err as Error).message);
      setMissingProfile(err instanceof ApiError && err.code === "PROFILE_REQUIRED");
    } finally { setBusy(false); }
  }
  const all = run?.results ?? [];
  const query = search.trim().toLowerCase();
  const matching = all.filter(({ contact, startup }) =>
    (!query || [contact.name, contact.title, startup.name, startup.description].join(" ").toLowerCase().includes(query)) &&
    (!city || startup.city === city) && (!industry || startup.industryTags.includes(industry)) &&
    (!hiring || startup.hiringStatus === hiring));
  const visible = full ? matching : shortlist(matching);
  return <div className="page stack">
    <PageTitle label="Discover" title="Find the right people" description="Rank founders by how closely their startup fits your background." actions={<button className="button primary" disabled={busy} onClick={() => void match()}>{busy ? "Working…" : "Run Match"} <span aria-hidden="true">↗</span></button>} />
    <div className="panel filter-bar">
      <label>Search<input type="search" placeholder="Founder or startup" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <label>City<select value={city} onChange={(e) => setCity(e.target.value)}><option value="">All cities</option>{unique(all.flatMap(({ startup }) => startup.city ? [startup.city] : [])).map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Industry<select value={industry} onChange={(e) => setIndustry(e.target.value)}><option value="">All industries</option>{unique(all.flatMap(({ startup }) => startup.industryTags)).map((value) => <option value={value} key={value}>{humanize(value)}</option>)}</select></label>
      <label>Hiring status<select value={hiring} onChange={(e) => setHiring(e.target.value)}><option value="">Any status</option>{unique(all.map(({ startup }) => startup.hiringStatus)).map((value) => <option value={value} key={value}>{humanize(value)}</option>)}</select></label>
    </div>
    <Problem message={error} />
    {missingProfile && <Link className="text-link" href="/profile">Go to Profile →</Link>}
    {run && <>
      <div className={"mode-banner " + (run.mode === "HYBRID" ? "hybrid" : "")}>
        <Pill tone={run.mode === "HYBRID" ? "green" : "neutral"}>{run.mode === "HYBRID" ? "Hybrid" : "Deterministic-Only"}</Pill>
        <span>{run.mode === "HYBRID" ? "75% deterministic + 25% semantic" : reasons[run.fallbackReason ?? ""] ?? (run.fallbackReason ? humanize(run.fallbackReason) : "Fixed-weight scoring")}</span>
        {run.stale && <Pill tone="amber">Profile or data changed · rerun to refresh</Pill>}
      </div>
      <div className="section-heading"><h2>{visible.length} {visible.length === 1 ? "match" : "matches"}</h2><label className="check"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />Show all founders</label></div>
      <div className="match-grid">{visible.map((result) => <article className="panel match-card" key={result.contactId}>
        <div className="section-heading match-top"><div className="person-line"><span className="avatar" aria-hidden="true">{result.contact.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("")}</span><div><Link href={"/contacts/" + result.contactId} className="card-title">{result.contact.name}</Link><p>{result.contact.title}</p></div></div>
          <div className="score-chip"><strong>{Math.round(result.finalScore)}</strong><span>Score</span></div></div>
        <div><h3>{result.startup.name}{result.startup.city && <span className="muted"> · {result.startup.city}</span>}</h3><p className="card-description">{result.startup.description}</p></div>
        <div className="coverage"><span>Evidence coverage</span><strong>{Math.round(result.evidenceCoverage * 100)}%</strong><progress max={1} value={result.evidenceCoverage} aria-label="Evidence coverage" /></div>
        {result.reasons.length > 0 && <ul className="reasons">{result.reasons.slice(0, 2).map((reason) => <li key={reason}>{reason}</li>)}</ul>}
        <div className="tag-row">{result.breakdown.components.filter(({ value }) => value === null).map(({ feature, reason }) => <span key={feature} title={reason}><Pill>{humanize(feature)} unknown</Pill></span>)}</div>
        <Link className="text-link" href={"/contacts/" + result.contactId}>View profile <span aria-hidden="true">→</span></Link>
      </article>)}</div>
      {!visible.length && <EmptyState title="No matches found">Try clearing a filter or adjusting your saved preferences.</EmptyState>}
    </>}
    {!run && !busy && !error && <EmptyState title="Ready to find founders?">Save your background, then run a match to see ranked founders and the evidence behind each result.</EmptyState>}
  </div>;
}
