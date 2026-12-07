"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { empty, profileSchema, type Profile } from "@/lib/profile/schema";
import { humanize, PageTitle, Problem } from "../ui";
import { useResource, useWorkspace } from "../workspace";

const groupDefaults = {
  education: { institution: "", degree: "", field: "", graduationYear: undefined },
  experience: { company: "", role: "", description: "" },
  projects: { name: "", description: "", technologies: [], achievements: [], url: undefined },
};
const groupLabel = { education: "education", experience: "experience", projects: "project" };
const labels: Record<string, string> = { displayName: "Full name", headline: "Professional headline", bio: "Short bio", roles: "Target roles", industries: "Target industries", links: "Portfolio links", url: "Project link" };

function Skills({ values, onChange }: { values: string[]; onChange: (items: string[]) => void }) {
  const [entry, setEntry] = useState("");
  function add() {
    const additions = entry.split(",").map((value) => value.trim()).filter(Boolean);
    onChange([...new Set([...values, ...additions])]);
    setEntry("");
  }
  return <div className="field"><label htmlFor="skill-entry">Skills</label>
    <div className="chips">
      {values.map((value) => <button className="pill removable" type="button" key={value} aria-label={"Remove " + value} onClick={() => onChange(values.filter((item) => item !== value))}>{value} <span aria-hidden="true">×</span></button>)}
      <input id="skill-entry" placeholder="Add a skill and press Enter" value={entry} onChange={(e) => setEntry(e.target.value)}
        onBlur={() => { if (entry.trim()) add(); }}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} />
    </div>
  </div>;
}

function Field({ name, value, onChange }: { name: string; value: unknown; onChange: (v: unknown) => void }) {
  const label = labels[name] ?? humanize(name);
  if (typeof value === "boolean") return <label className="check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
  if (Array.isArray(value)) return <label>{label}<textarea rows={2} placeholder="One item per line" defaultValue={value.join("\n")} onChange={(e) => onChange(e.target.value.split("\n").map((v) => v.trim()).filter(Boolean))} /></label>;
  if (name === "bio" || name === "description") return <label className="wide">{label}<textarea rows={3} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} /></label>;
  const numeric = name === "graduationYear" || name.startsWith("compensation");
  return <label>{label}<input type={numeric ? "number" : name === "url" ? "url" : "text"} value={String(value ?? "")}
    required={["displayName","name","institution","company","role"].includes(name)}
    onChange={(e) => onChange(numeric ? e.target.value ? Number(e.target.value) : undefined : name === "url" && !e.target.value ? undefined : e.target.value)} /></label>;
}

export default function ProfileEditor() {
  const initial = useResource<{ profile: Profile | null; revision: number }>("/api/profile");
  return <div className="page">
    <PageTitle label="Profile" title="Add your background" description="Tell us what you’ve worked on and what you’re looking for." />
    <Problem message={initial.error} />
    {initial.value ? <Form initial={initial.value} /> : !initial.error && <p role="status" className="muted">Loading profile…</p>}
  </div>;
}

function Form({ initial }: { initial: { profile: Profile | null; revision: number } }) {
  const { api, notify } = useWorkspace();
  const router = useRouter();
  const [profile, setProfile] = useState<Profile>(() => initial.profile ? { ...initial.profile, preferences: { ...empty.preferences, ...initial.profile.preferences } } : structuredClone(empty));
  const [revision, setRevision] = useState(initial.revision);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ai, setAI] = useState(true);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function action(label: string, perform: () => Promise<void>) {
    setBusy(label); setError("");
    try { await perform(); } catch (err) { setError((err as Error).message); } finally { setBusy(""); }
  }
  function upload(file?: File) {
    if (!file || busy) return;
    void action("Reading PDF…", async () => {
      if (file.size > 4_000_000) throw new Error("Choose a PDF up to 4 MB.");
      const form = new FormData();
      form.set("file", file); form.set("aiOptIn", String(ai));
        const result = await api<{ profile: Profile; warning: string }>("/api/profile/parse", { method: "POST", body: form });
      setProfile((old) => ({ ...result.profile, preferences: old.preferences }));
      setVersion((value) => value + 1);
      notify(result.warning);
    });
  }
  function save(event: FormEvent) {
    event.preventDefault();
    void action("Saving profile…", async () => {
      const parsed = profileSchema.safeParse(profile);
      if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => issue.path.map((field) => humanize(String(field))).join(" / ") + " — " + issue.message).join("\n"));
      const saved = await api<{ revision: number }>("/api/profile", { method: "PATCH", body: JSON.stringify({ profile: parsed.data, revision }) });
      setRevision(saved.revision); notify("Profile saved");
      router.push("/discover");
    });
  }
  return <div className="stack">
    <section className={"panel upload-panel" + (dragging ? " dragging" : "")}
      onDragOver={(e) => { e.preventDefault(); if (!busy) setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files[0]); }}>
      <span className="feature-icon" aria-hidden="true">↑</span>
      <div className="upload-copy"><h2>Start with a CV</h2><p>Drag in a PDF up to 4 MB or choose a file.</p>
        <label className="check"><input type="checkbox" checked={ai} disabled={!!busy} onChange={(e) => setAI(e.target.checked)} />Allow hosted AI to read extracted CV text</label></div>
      <div className="actions upload-actions">
        <input type="file" accept=".pdf,application/pdf" ref={input} hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
        <button className="button" disabled={!!busy} onClick={() => input.current?.click()}>Choose PDF</button>
        <button className="button primary" disabled={!!busy} onClick={() => void action("Loading sample…", async () => {
          const data = await api<{ profile: Profile }>("/api/profile/sample", { method: "POST" });
          setProfile(data.profile); setVersion((value) => value + 1); notify("Sample loaded. Review and save when ready.");
        })}>Load Sample Profile</button>
      </div>
    </section>
    {busy && <p role="status" className="muted">{busy}</p>}<Problem message={error} />
    <form onSubmit={save} key={version}>
      <fieldset disabled={!!busy} className="stack">
        <section className="panel stack">
          <h2>Personal details</h2>
          <div className="form-grid">
            {(["displayName","headline","bio","interests","links"] as const).map((field) => <Field key={field} name={field} value={profile[field]} onChange={(value) => setProfile((old) => ({ ...old, [field]: value }))} />)}
            <div className="wide"><Skills values={profile.skills} onChange={(skills) => setProfile((old) => ({ ...old, skills }))} /></div>
          </div>
        </section>
        {(Object.keys(groupDefaults) as (keyof typeof groupDefaults)[]).map((group) => <section className="panel stack" key={group}>
          <div className="section-heading"><h2>{humanize(group)}</h2><button className="button small" type="button" onClick={() => setProfile((old) => ({ ...old, [group]: [...old[group], structuredClone(groupDefaults[group])] }))}>+ Add {groupLabel[group]}</button></div>
          {!profile[group].length && <p className="muted">No {group} added yet.</p>}
          {profile[group].map((item, index) => <div className="entry" key={index + "-" + profile[group].length}>
            <div className="form-grid">{Object.entries(groupDefaults[group]).map(([field, defaultValue]) =>
              <Field key={field} name={field} value={(item as Record<string, unknown>)[field] ?? defaultValue} onChange={(value) =>
                setProfile((old) => ({ ...old, [group]: old[group].map((entry, n) => n === index ? { ...entry, [field]: value } : entry) }))} />)}</div>
            <button className="text-button" type="button" onClick={() => setProfile((old) => ({ ...old, [group]: old[group].filter((_, n) => n !== index) }))}>Remove {groupLabel[group]}</button>
          </div>)}
        </section>)}
        <section className="panel stack"><h2>Job preferences</h2>
          <div className="form-grid">
            {Object.entries(profile.preferences).map(([field, value]) => <Field key={field} name={field} value={value}
              onChange={(next) => setProfile((old) => ({ ...old, preferences: { ...old.preferences, [field]: next } }))} />)}
          </div>
          <p className="muted">Engagement types include internship, contract, full-time, and part-time.</p>
        </section>
        <div className="save-bar"><span className="muted">{revision ? "Saved revision " + revision : "Save to start matching"}</span><button className="button primary">Save Profile</button></div>
      </fieldset>
    </form>
  </div>;
}
