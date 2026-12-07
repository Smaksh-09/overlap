import "server-only";
import { sendTestMail, testMailConfig, testMessage } from "./mailer";
import { addEvent, lockOutreach, OutreachError, outreachTransaction } from "./store";

type Outcome = "ACCEPTED" | "FAILED" | "UNKNOWN";

export function deliveryPreview() {
  const config = testMailConfig();
  return config ? { mode: "test", recipient: config.recipient } : { mode: "disabled", recipient: null };
}

export async function testSend(id: string, key: string, revision?: number, confirmUnknownRetry = false) {
  const reservation = await outreachTransaction(async (client) => {
    const row = await lockOutreach(client, id);
    const { rows: [attempt] } = await client.query<{
      id: string; status: Outcome | "PENDING"; draft_revision: number; expired: boolean;
      preview_url: string | null; message_id: string | null;
    }>(`SELECT a.id,a.status,a.draft_revision,a.created_at < now()-interval '2 minutes' AS expired,
        e.metadata_json->>'previewUrl' AS preview_url,e.metadata_json->>'messageId' AS message_id
        FROM test_send_attempts a LEFT JOIN outreach_events e ON e.outreach_id=a.outreach_id
          AND e.type='TEST_SEND_ACCEPTED' AND e.metadata_json->>'attemptId'=a.id::text
        WHERE a.outreach_id=$1 AND a.idempotency_key=$2`, [id, key]);
    if (attempt) {
      if (revision !== undefined && attempt.draft_revision !== revision) {
        throw new OutreachError(409, "IDEMPOTENCY_CONFLICT", "Use a new key for a different draft revision.");
      }
      if (attempt.status === "PENDING" && attempt.expired) {
        await client.query("UPDATE test_send_attempts SET status='UNKNOWN' WHERE id=$1", [attempt.id]);
        await addEvent(client, id, "TEST_SEND_UNKNOWN", { attemptId: attempt.id, revision: attempt.draft_revision });
        return { status: "UNKNOWN" as const, attemptId: attempt.id, replayed: true, previewUrl: null, messageId: null } as const;
      }
      return { status: attempt.status, attemptId: attempt.id, replayed: true,
        previewUrl: attempt.preview_url, messageId: attempt.message_id } as const;
    }
    if (revision !== undefined && revision !== row.revision) {
      throw new OutreachError(409, "REVISION_CONFLICT", "Reload the approved draft before sending.");
    }
    if (row.channel !== "EMAIL") throw new OutreachError(409, "EMAIL_ONLY", "Test delivery is available for email drafts.");
    const { rows: [previous] } = await client.query<{ id: string; status: Outcome | "PENDING"; expired: boolean }>(
      `SELECT id,status,created_at < now()-interval '2 minutes' AS expired
       FROM test_send_attempts WHERE outreach_id=$1 AND draft_revision=$2
         AND status IN ('PENDING','ACCEPTED','UNKNOWN') AND superseded_at IS NULL`,
      [id, row.revision],
    );
    const unknown = previous && (previous.status === "UNKNOWN" || (previous.status === "PENDING" && previous.expired));
    if (previous && !(unknown && confirmUnknownRetry)) {
      throw new OutreachError(409, "REVISION_ALREADY_ATTEMPTED", unknown
        ? "Check the test inbox and confirm a new attempt before retrying."
        : "This revision already has a test attempt. Reuse its original key to check the outcome.");
    }
    if (row.status !== "READY" || row.approved_revision !== row.revision) {
      throw new OutreachError(409, "APPROVAL_REQUIRED", "Approve the saved draft revision before test delivery.");
    }
    const config = testMailConfig();
    if (!config) throw new OutreachError(503, "MAIL_DISABLED", "Test delivery is disabled or SMTP settings are incomplete.");
    const knownContact = await client.query(
      "SELECT 1 FROM contacts WHERE workspace_id=$1 AND lower(public_business_email)=lower($2) LIMIT 1",
      [row.workspace_id, config.recipient],
    );
    if (knownContact.rowCount) throw new OutreachError(409, "UNSAFE_TEST_RECIPIENT", "The configured test mailbox belongs to a contact in this workspace.");
    try {
      testMessage(config, row);
    } catch {
      throw new OutreachError(422, "INVALID_DRAFT", "Save a valid email subject and body before test delivery.");
    }
    if (unknown) {
      await client.query("UPDATE test_send_attempts SET status='UNKNOWN',superseded_at=now() WHERE id=$1", [previous.id]);
      await addEvent(client, id, "TEST_SEND_RETRY_CONFIRMED", { attemptId: previous.id, revision: row.revision });
    }
    const { rows: [created] } = await client.query<{ id: string }>(
      "INSERT INTO test_send_attempts (outreach_id,draft_revision,idempotency_key,created_at) VALUES ($1,$2,$3,clock_timestamp()) RETURNING id",
      [id, row.revision, key],
    );
    await addEvent(client, id, "TEST_SEND_RESERVED", { attemptId: created.id, revision: row.revision });
    return { attemptId: created.id, config, row, replayed: false } as const;
  });
  if (reservation.replayed) return reservation;

  const { config, row, attemptId } = reservation;
  const outcome = await sendTestMail(config, row);
  return outreachTransaction(async (client) => {
    await lockOutreach(client, id);
    const updated = await client.query("UPDATE test_send_attempts SET status=$2 WHERE id=$1 AND status='PENDING'", [attemptId, outcome.status]);
    if (!updated.rowCount) return { status: "UNKNOWN", attemptId, replayed: false, previewUrl: null, messageId: null } as const;
    if (outcome.status === "ACCEPTED") {
      await client.query(`UPDATE outreach SET status='TEST_SENT',sent_at=now(),updated_at=now(),
        approved_revision=NULL,approved_at=NULL WHERE id=$1`, [id]);
    }
    const previewUrl = outcome.status === "ACCEPTED" ? outcome.previewUrl : null;
    const messageId = outcome.status === "ACCEPTED" ? outcome.messageId : null;
    await addEvent(client, id, `TEST_SEND_${outcome.status}`, {
      attemptId, revision: row.revision, recipient: config.recipient,
      messageId, previewUrl,
    });
    return { status: outcome.status, attemptId, replayed: false, previewUrl, messageId };
  });
}
