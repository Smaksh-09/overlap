"use client";

import Link from "next/link";
import { useState } from "react";
import { canTrackTransition, statuses, type Status } from "@/lib/outreach/tracker";
import type { Draft, OutreachRow } from "../models";
import { EmptyState, formatDate, humanize, PageTitle, Pill, Problem } from "../ui";
import { useResource, useWorkspace } from "../workspace";
import { Timeline } from "./timeline";

function localDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export default function Outreach() {
  const { value, error } = useResource<{ outreach: OutreachRow[] }>("/api/outreach");
  return <div className="page stack">
    <PageTitle label="Outreach" title="Track outreach" description="Manage drafts, conversations, and follow-ups in one place." />
    {error ? <Problem message={error} /> : !value ? <p role="status" className="muted">Loading outreach…</p> :
      value.outreach.length ? <section className="panel table-panel" aria-label="Outreach tracker">
        <table className="tracker" role="table"><thead role="rowgroup"><tr role="row"><th scope="col">Company</th><th scope="col">Founder</th><th scope="col">Channel</th><th scope="col">Status</th><th scope="col">Last updated</th><th scope="col">Follow-up</th><th scope="col">History</th></tr></thead>
          <tbody role="rowgroup">{value.outreach.map((item) => <TrackerRow key={item.id} item={item} />)}</tbody></table>
      </section> : <EmptyState title="No outreach yet"><Link className="text-link" href="/discover">Find a founder to draft your first message →</Link></EmptyState>}
  </div>;
}

function TrackerRow({ item }: { item: OutreachRow }) {
  const { api, notify } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = "/api/outreach/" + item.id;
  const history = useResource<Draft>(open ? path : null);
  async function patch(changes: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      await api<Draft>(path, { method: "PATCH", body: JSON.stringify({ revision: item.revision, ...changes }) });
      notify("Outreach updated");
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  function changeStatus(status: Status) {
    if (status === item.status) return;
    if (status === "CONTACTED" && !window.confirm("Confirm you manually contacted this founder outside Overlap.")) return;
    if (status === "READY" && !window.confirm("Approve the current saved draft revision? Open the draft first if you haven’t reviewed it.")) return;
    void patch({ status, ...(status === "CONTACTED" ? { confirmContacted: true } : {}), ...(status === "READY" ? { approve: true } : {}) });
  }
  return <>
    <tr role="row">
      <td role="cell" data-label="Company"><strong>{item.startupName}</strong>{item.duplicateWarning && <div><Link href={"/outreach/" + item.duplicateWarning.id}><Pill tone="amber">{item.duplicateWarning.scope === "CONTACT" ? "Duplicate contact" : "Startup history"}</Pill></Link></div>}</td>
      <td role="cell" data-label="Founder"><Link className="text-link" href={path.replace("/api", "")}>{item.contactName}</Link></td>
      <td role="cell" data-label="Channel">{item.channel === "LINKEDIN" ? "LinkedIn" : humanize(item.channel)}</td>
      <td role="cell" data-label="Status"><select aria-label={"Status for " + item.contactName} disabled={busy} value={item.status} onChange={(event) => changeStatus(event.target.value as Status)}>
        {statuses.filter((next) => canTrackTransition(item.status, next, true, true)).map((status) => <option key={status} value={status}>{humanize(status)}</option>)}</select></td>
      <td role="cell" data-label="Last updated"><time dateTime={item.updatedAt}>{formatDate(item.updatedAt, true)}</time></td>
      <td role="cell" data-label="Follow-up"><input type="date" aria-label={"Follow-up date for " + item.contactName} disabled={busy} value={localDate(item.nextFollowUpAt)}
        onChange={(event) => void patch({ nextFollowUpAt: event.target.value ? new Date(event.target.value + "T00:00:00").toISOString() : null })} />
        {item.followUpDue && <div><Pill tone="amber">Due</Pill></div>}</td>
      <td role="cell"><button className="text-button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>{open ? "Hide" : "Timeline"}</button></td>
    </tr>
    {(open || error) && <tr role="row" className="history-row"><td colSpan={7} role="cell"><Problem message={error || (open ? history.error : "")} />
      {open && (history.value ? <Timeline events={history.value.events} /> : !history.error && <p className="muted" role="status">Loading timeline…</p>)}</td></tr>}
  </>;
}
