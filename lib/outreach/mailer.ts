import nodemailer from "nodemailer";
import { z } from "zod";
import { body, subject } from "./schema.ts";

const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
const localTestRecipient = "test@example.test";
const timeout = 10_000;

export function testMailConfig(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (env.MAIL_MODE !== "test") return null;
  const host = env.SMTP_HOST?.trim().toLowerCase();
  if (!host || !/^[a-z0-9.:-]+$/.test(host)) return null;
  const local = localHosts.has(host);
  if (env.SMTP_SECURE && !["true", "false"].includes(env.SMTP_SECURE)) return null;
  const secure = env.SMTP_SECURE === "true";
  const port = Number(env.SMTP_PORT || (local ? 1025 : secure ? 465 : 587));
  const recipient = env.TEST_EMAIL_TO?.trim() || (local ? localTestRecipient : "");
  const from = env.MAIL_FROM?.trim() || (local ? "demo@example.test" : "");
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !z.email().safeParse(recipient).success || !z.email().safeParse(from).success ||
      Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) return null;
  const auth = env.SMTP_USER && env.SMTP_PASS ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined;
  return { host, port, secure, requireTLS: !local && !secure, auth, recipient, from };
}

export function testMessage(config: NonNullable<ReturnType<typeof testMailConfig>>, draft: { subject: string | null; body: string }) {
  if (draft.subject === null || !subject.safeParse(draft.subject).success || !body.safeParse(draft.body).success) {
    throw new Error("A valid saved subject and body are required.");
  }
  return {
    from: config.from,
    to: config.recipient,
    envelope: { from: config.from, to: [config.recipient] },
    subject: draft.subject,
    text: draft.body,
  };
}

export function failedTestMailStatus(error: unknown) {
  if (!error || typeof error !== "object") return "UNKNOWN";
  const { code, originalCode, responseCode, timeoutType } = error as Record<string, unknown>;
  if ([code, originalCode].some((value) =>
    value === "ECONNREFUSED" || value === "ENOTFOUND" || value === "EAI_AGAIN" || value === "EDNS") ||
    timeoutType === "CONNECT_TIMEOUT" || timeoutType === "GREETING_TIMEOUT" || timeoutType === "UPGRADE_TIMEOUT" ||
    (typeof responseCode === "number" && responseCode >= 400 && responseCode < 600)) return "FAILED";
  return "UNKNOWN";
}

export async function sendTestMail(config: NonNullable<ReturnType<typeof testMailConfig>>, draft: Parameters<typeof testMessage>[1]) {
  const { host, port, secure, requireTLS, auth } = config;
  const transport = nodemailer.createTransport({
    host, port, secure, requireTLS, auth, pool: true, maxConnections: 1, maxRequeues: 0,
    connectionTimeout: timeout, greetingTimeout: timeout, socketTimeout: timeout,
    disableFileAccess: true, disableUrlAccess: true,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("SMTP deadline exceeded")), timeout);
    });
    const info = await Promise.race([transport.sendMail(testMessage(config, draft)), deadline]);
    const previewUrl = nodemailer.getTestMessageUrl(info) || null;
    return info.accepted.length ? { status: "ACCEPTED" as const, messageId: info.messageId, previewUrl } : { status: "FAILED" as const };
  } catch (error) {
    return { status: failedTestMailStatus(error) };
  } finally {
    clearTimeout(timer);
    transport.close();
  }
}
