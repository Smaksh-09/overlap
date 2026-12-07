"use client";

import Link from "next/link";
import { useState } from "react";
import type { Contact, Draft } from "../../models";
import { externalUrl, humanize, PageTitle, Pill, Problem } from "../../ui";
import { useResource, useWorkspace } from "../../workspace";
import { Timeline } from "../timeline";

const testMessage = "Test mode: sends only to your allowlisted test inbox, never to real founders";
const fallbackText: Record<string, string> = {
  AI_DISABLED: "AI is disabled. A saved template was used.",
  AI_UNAVAILABLE: "Hosted AI is unavailable. A saved template was used.",
  AI_DRAFT_FAILED: "AI could not produce a validated draft. A saved template was used.",
};

export default function Composer({ id }: { id: string }) {
  const { value, error } = useResource<Draft>("/api/outreach/" + encodeURIComponent(id));
  return <div className="page stack"><Link className="text-link back" href="/outreach">← Back to Outreach</Link>
    {value ? <DraftEditor key={value.id} initial={value} /> : error ? <Problem message={error} /> : <p role="status" className="muted">Loading draft…</p>}</div>;
}

function DraftEditor({ initial }: { initial: Draft }) {
  const { api, notify } = useWorkspace();
  const [draft, setDraft] = useState(initial);
  const [subject, setSubject] = useState(initial.subject ?? "");
  const [body, setBody] = useState(initial.body);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [checkedInbox, setCheckedInbox] = useState(false);
  const [attempt, setAttempt] = useState<Draft["testAttempt"]>(initial.testAttempt);
  const { value: contact } = useResource<Contact>("/api/contacts/" + draft.contactId);
  const dirty = subject !== (draft.subject ?? "") || body !== draft.body;
  const editable = ["DRAFT","READY","TEST_SENT"].includes(draft.status);
  const isEmail = draft.channel === "EMAIL";
  const previewUrl = externalUrl(draft.previewUrl);
  const evidence = [...(contact?.sources ?? []), ...(contact?.startup.sources ?? [])]
    .filter(({ id }) => draft.usedEvidenceIds.includes(id));
  const supporting = evidence.length ? evidence : [...new Map((contact?.latestMatch?.stale ? [] : contact?.latestMatch?.breakdown.components ?? []).flatMap(({ evidence }) => evidence).map((source) => [source.id, source])).values()].slice(0, 5);
  const path = "/api/outreach/" + draft.id;
  function accept(updated: Draft) {
    setDraft(updated); setSubject(updated.subject ?? ""); setBody(updated.body);
    setAttempt(updated.testAttempt);
  }
  async function action(label: string, perform: () => Promise<void>) {
    setBusy(label); setError("");
    try { await perform(); } catch (err) { setError((err as Error).message); } finally { setBusy(""); }
  }
  function generate(aiEnabled: boolean) {
    if (dirty && !window.confirm("Replace the unsaved changes with a new draft?")) return;
    void action("Generating draft…", async () => {
      accept(await api<Draft>("/api/outreach/draft", {
        method: "POST", body: JSON.stringify({ draftId: draft.id, revision: draft.revision, contactId: draft.contactId, channel: draft.channel, templateId: draft.templateId ?? undefined, aiEnabled }),
      }));
      setConfirm(false); notify(aiEnabled ? "Draft generated" : "Template applied");
    });
  }
  function send() {
    void action("Sending test email…", async () => {
      const keyName = "overlap-send:" + draft.id + ":" + draft.revision;
      const existing = sessionStorage.getItem(keyName);
      if (attempt === "PENDING" && !existing) throw new Error("Check this attempt in the browser tab that started it.");
      const confirmUnknownRetry = attempt === "UNKNOWN" && checkedInbox;
      const key = attempt === "FAILED" || confirmUnknownRetry ? crypto.randomUUID() : existing ?? crypto.randomUUID();
      if (draft.approvedRevision !== draft.revision) {
        accept(await api<Draft>(path, { method: "PATCH", body: JSON.stringify({ revision: draft.revision, approve: true }) }));
      }
      sessionStorage.setItem(keyName, key);
      setAttempt("PENDING");
      const result = await api<{ status: NonNullable<Draft["testAttempt"]>; previewUrl: string | null; draft?: Draft }>(path + "/test-send", {
        method: "POST", body: JSON.stringify({ revision: draft.revision, idempotencyKey: key, confirmUnknownRetry }),
      });
      if (result.draft) accept(result.draft);
      setConfirm(false); setCheckedInbox(false); setAttempt(result.status);
      if (result.status === "ACCEPTED") notify("Test email accepted");
    });
  }
  return <>
    <PageTitle label="Outreach draft" title="Review and send" description={draft.contactName + " · " + draft.startupName}
      actions={<Pill tone={draft.draftMode === "AI" ? "green" : "neutral"}>{draft.draftMode === "AI" ? "AI" : humanize(draft.draftMode)}</Pill>} />
    <Problem message={error} />
    {draft.fallbackReason && draft.draftMode === "TEMPLATE" && <p className="mode-banner">{fallbackText[draft.fallbackReason] ?? humanize(draft.fallbackReason)}</p>}
    <div className="composer-grid">
      <form className="panel stack" onSubmit={(event) => {
        event.preventDefault();
        void action("Saving draft…", async () => {
          accept(await api<Draft>(path, { method: "PATCH", body: JSON.stringify({ revision: draft.revision, subject: isEmail ? subject : null, body }) }));
          setConfirm(false); notify("Draft saved");
        });
      }}>
        <div className="section-heading"><h2>{isEmail ? "Email" : humanize(draft.channel) + " message"}</h2><Pill>{humanize(draft.status)}</Pill></div>
        <div className="actions"><button className="button" type="button" disabled={!!busy || !editable} onClick={() => generate(true)}>Generate with AI</button><button className="button" type="button" disabled={!!busy || !editable} onClick={() => generate(false)}>Use Template</button></div>
        {isEmail && <label>Subject<input required maxLength={200} value={subject} disabled={!!busy || !editable} onChange={(e) => { setSubject(e.target.value); setConfirm(false); }} /></label>}
        <label>Body<textarea className="email-body" required rows={13} maxLength={12000} value={body} disabled={!!busy || !editable} onChange={(e) => { setBody(e.target.value); setConfirm(false); }} /></label>
        <div className="section-heading">
          <span className="muted">{busy || (dirty ? "Unsaved changes" : "Saved revision " + draft.revision)}</span>
          <div className="actions">
            <button className="button" type="button" onClick={() => void action("Copying…", async () => {
              await navigator.clipboard.writeText(isEmail ? "Subject: " + subject + "\n\n" + body : body); notify(isEmail ? "Email copied" : "Message copied");
            })} disabled={!!busy || !body}>{isEmail ? "Copy Email" : "Copy Message"}</button>
            <button className="button primary" disabled={!!busy || !editable || !dirty}>Save Draft</button>
          </div>
        </div>
        {isEmail && <section className="test-panel stack">
          <div className="section-heading"><h3>Test delivery</h3><Pill>{draft.testDelivery.mode === "test" ? "Test mode" : "Disabled"}</Pill></div>
          <p>{testMessage}</p>
          {draft.testDelivery.recipient && <p className="recipient">{draft.testDelivery.recipient}</p>}
          {draft.publicBusinessEmail === null && <p className="muted">No public email listed for this founder — test send previews inbox delivery; use Copy Email or LinkedIn/X for real outreach.</p>}
          {(previewUrl || attempt === "ACCEPTED") && <div className="actions">
            <Pill tone="green">{attempt === "ACCEPTED" ? "Test email accepted" : "Previous test email accepted"}</Pill>
            {previewUrl && <a className="text-link" href={previewUrl} target="_blank" rel="noopener noreferrer">View delivered email (Ethereal) ↗</a>}
          </div>}
          {attempt && attempt !== "ACCEPTED" && <p role="status">{attempt === "PENDING" ? "The attempt is pending. Check its status using the same send request." : attempt === "FAILED" ? "The test email was not accepted. You can try a new test send." : "Delivery outcome is unknown. Check your test inbox before proceeding."}</p>}
          {dirty && <p className="muted">Save your edits before testing.</p>}
          {confirm ? <div className="stack">
            {attempt === "UNKNOWN" && <label className="check"><input type="checkbox" checked={checkedInbox} onChange={(event) => setCheckedInbox(event.target.checked)} />I checked my test inbox and want to send another test.</label>}
            <div className="actions"><button type="button" className="button" onClick={() => setConfirm(false)}>Cancel</button><button type="button" className="button primary" disabled={!!busy || (attempt === "UNKNOWN" && !checkedInbox)} onClick={send}>{draft.approvedRevision === draft.revision ? "Confirm test send" : "Approve and send test email"}</button></div>
          </div>
            : <div><button type="button" className="button" disabled={!!busy || dirty || draft.testDelivery.mode !== "test" || !["DRAFT","READY"].includes(draft.status)} onClick={() => { setCheckedInbox(false); setConfirm(true); }}>
              {attempt === "FAILED" || attempt === "UNKNOWN" ? "Retry with new test send" : attempt === "PENDING" ? "Check test send" : "Send Test Email"}
            </button></div>}
        </section>}
      </form>
      <aside className="evidence-side stack">
        <section className="panel stack"><h2>Selected project</h2>
          {draft.selectedProject ? <><h3>{draft.selectedProject.name}</h3><p>{draft.selectedProject.description}</p><div className="tag-row">{draft.selectedProject.technologies.map((tech) => <Pill key={tech}>{tech}</Pill>)}</div></> : <p className="muted">No project was selected for this draft.</p>}
        </section>
        <section className="panel stack"><h2>{evidence.length ? "Evidence cited" : "Match evidence"}</h2>
          {supporting.length ? <ul className="source-list">{supporting.map((source) => <li key={source.id}>
            <a className="text-link" href={externalUrl(source.url)} target="_blank" rel="noreferrer">{humanize(source.field)} ↗</a>
            <span>{source.valueText ?? contact?.startup.sources.find(({ id }) => id === source.id)?.valueText ?? contact?.sources.find(({ id }) => id === source.id)?.valueText}</span>
          </li>)}</ul> : <p className="muted">No match evidence is available for this draft.</p>}
          <Link href={"/contacts/" + draft.contactId} className="text-link">View founder profile →</Link>
        </section>
      </aside>
    </div>
    <details className="panel"><summary>Event timeline</summary><Timeline events={draft.events} /></details>
  </>;
}
