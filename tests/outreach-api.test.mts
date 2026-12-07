import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createConnection, createServer, type AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { loadDatabaseEnvironment } from "../db/config.ts";

function samplePdf() {
  const stream = "BT /F1 14 Tf 40 750 Td (Mira Shah) Tj 0 -25 Td (Skills: TypeScript, PostgreSQL) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  return pdf + `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("")}` +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

test("outreach draft, approval, tracker, and Mailpit delivery", {
  skip: process.env.OUTREACH_API_TEST !== "1",
  timeout: 180_000,
}, async () => {
  loadDatabaseEnvironment();
  const live = process.env.OUTREACH_API_LIVE_AI === "1";
  const url = new URL(process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL!);
  if (!process.env.DATABASE_DIRECT_URL && url.hostname.endsWith(".neon.tech")) {
    url.hostname = url.hostname.replace("-pooler.", ".");
  }
  const schema = "outreach_test_" + randomUUID().replaceAll("-", "");
  const pool = new pg.Pool({ connectionString: url.href, connectionTimeoutMillis: 12_000 });
  url.searchParams.set("options", `-csearch_path=${schema}`);
  const client = await pool.connect();
  let server: ReturnType<typeof spawn> | undefined;
  const mailPort = Number(process.env.MAILPIT_TEST_SMTP_PORT ?? "1025");
  const smtp = createServer((socket) => {
    const upstream = createConnection(mailPort, "127.0.0.1");
    socket.pipe(upstream);
    socket.on("error", () => upstream.destroy());
    socket.on("close", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
    upstream.on("close", () => socket.end());
    let sending = false;
    createInterface({ input: upstream, crlfDelay: Infinity }).on("line", (line) => {
      if (sending) {
        if (line.startsWith("250 ")) line += " [STATUS=sent MSGID=overlap-preview-fixture]";
        sending = false;
      } else if (line.startsWith("354 ")) sending = true;
      socket.write(line + "\r\n");
    });
  });
  try {
    await once(smtp.listen(0, "127.0.0.1"), "listening");
    const smtpPort = (smtp.address() as AddressInfo).port;
    await once(smtp.close(), "close");
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET LOCAL search_path TO ${schema}`);
    const migrations = new URL("../db/migrations/", import.meta.url);
    for (const file of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(await readFile(new URL(file, migrations), "utf8"));
    }
    await client.query("INSERT INTO workspaces SELECT * FROM public.workspaces WHERE slug='default'");
    await client.query("UPDATE workspaces SET settings_json=settings_json - 'aiEnabled'");
    await client.query(`INSERT INTO startups SELECT copy.*
      FROM public.startups s JOIN workspaces w ON w.id=s.workspace_id
      CROSS JOIN LATERAL jsonb_populate_record(NULL::startups,to_jsonb(s)) copy
      WHERE (SELECT count(*) FROM public.contacts c WHERE c.startup_id=s.id)>=2
      ORDER BY s.id LIMIT 1`);
    await client.query(`INSERT INTO contacts SELECT copy.*
      FROM public.contacts c JOIN startups s ON s.id=c.startup_id
      CROSS JOIN LATERAL jsonb_populate_record(NULL::contacts,to_jsonb(c)) copy`);
    await client.query(`INSERT INTO source_evidence SELECT e.* FROM public.source_evidence e
      WHERE e.startup_id IN (SELECT id FROM startups) OR e.contact_id IN (SELECT id FROM contacts)`);
    await client.query(`INSERT INTO templates SELECT copy.* FROM public.templates t
      JOIN workspaces w ON w.id=t.workspace_id
      CROSS JOIN LATERAL jsonb_populate_record(NULL::templates,to_jsonb(t)) copy`);
    await client.query("COMMIT");

    const { rows: [contact, colleague] } = await client.query<{ id: string }>(`SELECT id FROM ${schema}.contacts ORDER BY id LIMIT 2`);
    assert.ok(contact && colleague, "The fixture needs a seeded two-founder startup");
    const secret = randomUUID();
    const recipient = "outreach-capture@example.test";
    const port = process.env.OUTREACH_API_TEST_PORT ?? "3196";
    const mailpit = process.env.MAILPIT_TEST_URL ?? "http://127.0.0.1:8025";
    let serverErrors = "";
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port], {
      env: {
        ...process.env, DATABASE_URL: url.href, APP_ACCESS_SECRET: secret, AI_ENABLED: "true",
        AI_API_KEY: live ? process.env.AI_API_KEY : "", EMBEDDING_API_KEY: live ? process.env.EMBEDDING_API_KEY : "",
        MAIL_MODE: "test", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtpPort), ETHEREAL_WEB: "https://ethereal.email",
        SMTP_SECURE: "false", SMTP_USER: "", SMTP_PASS: "", MAIL_FROM: "overlap@example.test", TEST_EMAIL_TO: recipient,
      },
      windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr?.on("data", (chunk) => {
      serverErrors = (serverErrors + chunk.toString()).slice(-2000);
    });
    const base = `http://127.0.0.1:${port}`;
    for (let attempt = 0; ; attempt++) {
      if ((await fetch(base + "/profile").catch(() => null))?.ok) break;
      assert.ok(attempt < 30 && server.exitCode === null, "Next.js failed to start");
      await delay(250);
    }
    async function request(path: string, status: number, method = "GET", payload?: unknown) {
      const res = await fetch(base + path, {
        method, headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      const data = await res.json();
      assert.equal(res.status, status, `${path} ${JSON.stringify(data.error ?? "")}\n${serverErrors}`);
      return data;
    }

    const settings = await request("/api/settings", 200);
    assert.deepEqual(settings, { aiEnabled: true, aiConfigured: live, embeddingConfigured: live, mailMode: "test", testRecipient: recipient });
    assert.equal((await fetch(base + "/api/settings")).status, 401);
    await request("/api/settings", 400, "PATCH", { aiEnabled: false, aiConfigured: true });
    async function parsePdf(optIn: boolean) {
      const body = new FormData();
      body.set("file", new Blob([samplePdf()], { type: "application/pdf" }), "sample.pdf");
      body.set("aiOptIn", String(optIn));
      const response = await fetch(base + "/api/profile/parse", {
        method: "POST", headers: { Authorization: `Bearer ${secret}` }, body,
      });
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result.error ?? ""));
      assert.equal(result.profile.displayName, "Mira Shah");
      return result.mode;
    }
    assert.equal(await parsePdf(true), live ? "AI" : "Rule-based");
    assert.equal(await parsePdf(false), "Rule-based");
    const { profile } = await request("/api/profile/sample", 200, "POST");
    await request("/api/profile", 200, "PATCH", { profile, revision: 0 });
    const enabledMatch = await request("/api/matches", 201, "POST");
    assert.equal(enabledMatch.mode, live ? "HYBRID" : "DETERMINISTIC", enabledMatch.fallbackReason ?? "");
    const draft = await request("/api/outreach/draft", 201, "POST", { contactId: contact.id });
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.draftMode, live ? "AI" : "TEMPLATE", `${draft.fallbackReason ?? ""}\n${serverErrors}`);
    if (live) {
      assert.ok(draft.usedEvidenceIds.length);
      assert.equal(draft.approvedRevision, null);
    } else {
      assert.equal(draft.fallbackReason, "AI_UNAVAILABLE");
    }
    assert.equal(draft.testDelivery.recipient, recipient);
    assert.ok(!draft.body.includes("{{") && !draft.subject.includes("{{"));
    assert.equal(draft.events[0].type, "DRAFT_CREATED");
    const detail = `/api/outreach/${draft.id}`;
    const send = detail + "/test-send";
    assert.equal((await request(send, 409, "POST", { idempotencyKey: randomUUID() })).error.code, "APPROVAL_REQUIRED");
    assert.equal((await request(detail, 200, "PATCH", { revision: 1, approve: true })).approvedRevision, 1);
    const subject = "Overlap test " + randomUUID();
    const edited = await request(detail, 200, "PATCH", { revision: 1, subject, body: "Approved saved text." });
    assert.equal(edited.status, "DRAFT");
    assert.equal(edited.draftMode, "MANUAL");
    assert.equal(edited.revision, 2);
    assert.equal(edited.approvedRevision, null);
    assert.equal((await request(detail, 409, "PATCH", { revision: 1, approve: true })).error.code, "REVISION_CONFLICT");
    assert.equal((await request(send, 409, "POST", { idempotencyKey: randomUUID() })).error.code, "APPROVAL_REQUIRED");
    await request(detail, 200, "PATCH", { revision: 2, approve: true });
    const failedKey = randomUUID();
    const refused = await request(send, 200, "POST", { idempotencyKey: failedKey, revision: 2 });
    assert.equal(refused.status, "FAILED");
    assert.equal(refused.previewUrl, null);
    assert.equal((await request(detail, 200)).testAttempt, "FAILED");
    const unknownKey = randomUUID();
    const retry = await request(send, 200, "POST", { idempotencyKey: unknownKey, revision: 2 });
    assert.equal(retry.status, "FAILED");
    assert.notEqual(retry.attemptId, refused.attemptId);
    await client.query(`UPDATE ${schema}.test_send_attempts SET status='UNKNOWN' WHERE id=$1`, [retry.attemptId]);
    assert.equal((await request(detail, 200)).testAttempt, "UNKNOWN");
    await request(send, 409, "POST", { idempotencyKey: randomUUID(), revision: 2 });
    await once(smtp.listen(smtpPort, "127.0.0.1"), "listening");
    const idempotencyKey = randomUUID();
    const attempts = [1, 2].map(async () => {
      const res = await fetch(base + send, {
        method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify({ idempotencyKey, revision: 2, confirmUnknownRetry: true, to: "other@example.test", bcc: "hidden@example.test", subject: "Ignored" }),
      });
      assert.ok([200, 202].includes(res.status), JSON.stringify(await res.clone().json()));
      return res.json();
    });
    const [first, second] = await Promise.all(attempts);
    assert.equal(first.attemptId, second.attemptId);
    const accepted = await request(send, 200, "POST", { idempotencyKey });
    assert.equal(accepted.status, "ACCEPTED");
    assert.equal(accepted.previewUrl, "https://ethereal.email/message/overlap-preview-fixture");
    assert.ok(accepted.messageId);
    assert.equal((await request(send, 200, "POST", { idempotencyKey: failedKey })).status, "FAILED");
    assert.equal((await request(send, 200, "POST", { idempotencyKey: unknownKey })).status, "UNKNOWN");
    assert.equal((await request(send, 409, "POST", { idempotencyKey: randomUUID() })).error.code, "REVISION_ALREADY_ATTEMPTED");
    const sent = await request(detail, 200);
    assert.equal(sent.status, "TEST_SENT");
    assert.equal(sent.previewUrl, accepted.previewUrl);
    assert.equal(sent.events.find((event: { type: string }) => event.type === "TEST_SEND_ACCEPTED").metadata.previewUrl, accepted.previewUrl);
    assert.equal(sent.events.filter((event: { type: string }) => event.type === "TEST_SEND_ACCEPTED").length, 1);
    const search = await fetch(`${mailpit}/api/v1/search?${new URLSearchParams({ query: `subject:"${subject}"` })}`);
    assert.ok(search.ok, "Mailpit search failed");
    const capture = await search.json();
    assert.equal(capture.messages.length, 1);
    assert.equal(capture.messages[0].Subject, subject);
    assert.deepEqual(capture.messages[0].To.map(({ Address }: { Address: string }) => Address), [recipient]);
    const message = await fetch(`${mailpit}/api/v1/message/${capture.messages[0].ID}`).then((res) => res.json());
    assert.equal(message.Text.trim(), "Approved saved text.");

    const conflict = await request("/api/outreach/draft", 409, "POST", { contactId: colleague.id, channel: "X" });
    assert.equal(conflict.error.details.scope, "STARTUP");
    const social = await request("/api/outreach/draft", 201, "POST", { contactId: colleague.id, channel: "X", allowDuplicate: true });
    assert.equal(social.duplicateWarning.channel, "EMAIL");
    assert.equal(social.subject, null);
    assert.equal((await request(`/api/outreach/${social.id}/test-send`, 409, "POST", { idempotencyKey: randomUUID() })).error.code, "EMAIL_ONLY");
    await request(detail, 409, "PATCH", { revision: 2, status: "CONTACTED" });
    const tracked = await request(detail, 200, "PATCH", {
      revision: 2, status: "CONTACTED", confirmContacted: true, nextFollowUpAt: "2025-01-01T00:00:00Z",
    });
    assert.equal(tracked.followUpDue, true);
    assert.equal((await request("/api/outreach?status=CONTACTED&due=true", 200)).outreach[0].id, draft.id);
    assert.equal((await request("/api/settings", 200, "PATCH", { aiEnabled: false })).aiEnabled, false);
    assert.equal((await request("/api/settings", 200)).aiEnabled, false);
    assert.equal(await parsePdf(true), "Rule-based");
    const disabled = await request("/api/outreach/draft", 201, "POST", { contactId: contact.id, allowDuplicate: true });
    assert.equal(disabled.draftMode, "TEMPLATE");
    assert.equal(disabled.fallbackReason, "AI_DISABLED");
    const matches = await request("/api/matches", 201, "POST");
    assert.equal(matches.mode, "DETERMINISTIC");
    assert.equal(matches.fallbackReason, "EMBEDDINGS_DISABLED");
    assert.equal((await request("/api/settings", 200, "PATCH", { aiEnabled: true })).aiEnabled, true);
    const manualTemplate = await request("/api/outreach/draft", 201, "POST", {
      contactId: contact.id, allowDuplicate: true, aiEnabled: false,
    });
    assert.equal(manualTemplate.draftMode, "TEMPLATE");
    assert.equal(manualTemplate.fallbackReason, null);
    await request(`/api/outreach/${manualTemplate.id}`, 200, "PATCH", { revision: 1, approve: true });
    const regenerated = await request("/api/outreach/draft", 201, "POST", {
      draftId: manualTemplate.id, revision: 1, contactId: contact.id, aiEnabled: false,
    });
    assert.equal(regenerated.id, manualTemplate.id);
    assert.equal(regenerated.revision, 2);
    assert.equal(regenerated.status, "DRAFT");
    assert.equal(regenerated.approvedRevision, null);
    assert.ok(regenerated.events.some((event: { type: string }) => event.type === "DRAFT_REGENERATED"));
    console.log("Mailpit captured exactly one test email to the configured recipient.");
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    if (smtp.listening) await once(smtp.close(), "close");
    try {
      await client.query("ROLLBACK");
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      client.release();
      await pool.end();
    }
  }
});
