import assert from "node:assert/strict";
import { test } from "node:test";
import { selectProject } from "../lib/outreach/project-selector.ts";
import { renderTemplate } from "../lib/outreach/template-engine.ts";
import { failedTestMailStatus, testMailConfig, testMessage } from "../lib/outreach/mailer.ts";
import { canTrackTransition, duplicateWarning } from "../lib/outreach/tracker.ts";

test("renders template values and omits missing optional text and placeholders", () => {
  const template = "Hi {{firstName}},\n\n{{#projectPitch}}Project: {{projectPitch}}.\n{{/projectPitch}}{{portfolioUrl}}\n\nOpen to a chat?\n\n{{senderName}}";
  assert.equal(renderTemplate(template, { firstName: "there", senderName: "Mira" }), "Hi there,\n\nOpen to a chat?\n\nMira");
  assert.equal(renderTemplate("{{company}} {{unknown}}", { company: "Example {{alsoUnknown}}" }), "Example");
  assert.equal(renderTemplate("{{#projectPitch}}See {{projectPitch}}.{{/projectPitch}}", { projectPitch: "Notebook" }), "See Notebook.");
});

test("allows retries after known connection failures while preserving unknown delivery outcomes", () => {
  assert.equal(failedTestMailStatus({ code: "ESOCKET", originalCode: "ECONNREFUSED", command: "CONN" }), "FAILED");
  assert.equal(failedTestMailStatus({ code: "ETIMEDOUT", timeoutType: "GREETING_TIMEOUT" }), "FAILED");
  assert.equal(failedTestMailStatus({ responseCode: 550 }), "FAILED");
  assert.equal(failedTestMailStatus({ code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT", command: "CONN" }), "UNKNOWN");
  assert.equal(failedTestMailStatus({ code: "ECONNECTION", command: "CONN" }), "UNKNOWN");
});

test("selects the strongest normalized project overlap and preserves order on ties", () => {
  const projects = [
    { technologies: ["PostgreSQL"], categoryTags: [] },
    { technologies: ["Next.js", "Postgres", "pg"], categoryTags: ["Developer tooling"] },
    { technologies: ["Postgres", "Next.js"], categoryTags: ["developer-tools"] },
  ];
  assert.equal(selectProject(projects, ["nextjs", "pg"], ["developer-tools"]), projects[1]);
  assert.equal(selectProject(projects, ["Rust"], []), undefined);
});

test("warns about the latest cross-channel contact or startup history", () => {
  const other = { id: "other", contactId: "founder-b", startupId: "startup", channel: "X", status: "CLOSED" };
  const same = { id: "self", contactId: "founder-a", startupId: "startup", channel: "EMAIL", status: "DRAFT" };
  assert.deepEqual(duplicateWarning([same, other], "founder-a", "startup", "self"), { ...other, scope: "STARTUP" });
  assert.deepEqual(duplicateWarning([same], "founder-a", "startup"), { ...same, scope: "CONTACT" });
  assert.equal(duplicateWarning([same], "unrelated", "elsewhere"), null);
});

test("requires explicit approval and manual contact confirmation", () => {
  assert.equal(canTrackTransition("DRAFT", "READY", false, false), false);
  assert.equal(canTrackTransition("DRAFT", "READY", true, false), true);
  assert.equal(canTrackTransition("READY", "TEST_SENT", true, true, "manual"), false);
  assert.equal(canTrackTransition("TEST_SENT", "CONTACTED", false, false), false);
  assert.equal(canTrackTransition("TEST_SENT", "CONTACTED", false, true), true);
  assert.equal(canTrackTransition("REPLIED", "CLOSED", false, false), true);
  assert.equal(canTrackTransition("CLOSED", "REPLIED", false, false), false);
  assert.equal(canTrackTransition("CLOSED", "REPLIED", false, false, "Corrected status"), true);
});

test("uses the server test mailbox for both envelope and header and rejects unsafe settings", () => {
  assert.equal(testMailConfig({ MAIL_MODE: "live" }), null);
  assert.equal(testMailConfig({ MAIL_MODE: "test", SMTP_HOST: "smtp.example.test" }), null);
  assert.equal(testMailConfig({ MAIL_MODE: "test", SMTP_HOST: "localhost", TEST_EMAIL_TO: "one@example.test,two@example.test" }), null);
  const config = testMailConfig({ MAIL_MODE: "test", SMTP_HOST: "localhost", TEST_EMAIL_TO: "safe@example.test" });
  assert.ok(config);
  const injected = { subject: "Saved subject", body: "Saved body", to: "founder@example.test", bcc: "hidden@example.test" };
  const message = testMessage(config, injected);
  assert.equal(message.to, "safe@example.test");
  assert.deepEqual(message.envelope.to, ["safe@example.test"]);
  assert.equal(Object.hasOwn(message, "bcc"), false);
  assert.throws(() => testMessage(config, { subject: "Injected\r\nCc: bad@example.test", body: "Text" }));
});
