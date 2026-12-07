import { PDFParse } from "pdf-parse";
import { createLlmProvider, llmConfigured } from "@/lib/ai/llm-provider";
import { workspaceAiEnabled } from "@/lib/ai/workspace-ai";
import { getDatabasePool } from "@/lib/db";
import { empty } from "@/lib/profile/schema";
import { parseRules } from "@/lib/profile/rule-parser";
import { checkAccess } from "@/lib/profile/access";
import { json } from "@/lib/directory/http";
export const runtime = "nodejs";
export const maxDuration = 40;
export async function POST(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;
  const bad = (error: string, status = 400) =>
    json({ error }, status);
  if (Number(req.headers.get("content-length")) > 4200000)
    return bad("PDF must be 4 MB or smaller.", 413);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.type !== "application/pdf")
    return bad("Choose a PDF file.");
  if (file.size > 4000000) return bad("PDF must be 4 MB or smaller.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-")
    return bad("Invalid PDF signature.");
  const parser = new PDFParse({ data: bytes });
  let text = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      parser.getText({ first: 30 }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error()), 10000);
      }),
    ]);
    text = result.text
      .replace(/^--\s*\d+\s+of\s+\d+\s*--$/gm, "")
      .trim()
      .slice(0, 30000);
  } catch {
    return bad(
      "Could not read this PDF. Try another PDF or enter your details manually.",
      422,
    );
  } finally {
    clearTimeout(timer);
    await parser.destroy().catch(() => {});
  }
  if (!text)
    return bad(
      "No readable text found. Enter your details manually or load the sample.",
      422,
    );
  let warning = "Parsed locally. Review the extracted fields.";
  if (form?.get("aiOptIn") === "true") {
    try {
      const { rows: [workspace] } = llmConfigured() && workspaceAiEnabled(null)
        ? await getDatabasePool().query("SELECT settings_json FROM workspaces WHERE slug='default'")
        : { rows: [] };
      const provider = workspace && workspaceAiEnabled(workspace.settings_json) ? createLlmProvider() : null;
      if (provider) {
        const result = await provider.extractProfile(text);
        return json({
          profile: { ...result, preferences: empty.preferences },
          mode: "AI",
          warning: "Review extracted details before saving.",
        });
      }
      warning =
        "Hosted parsing is unavailable. Review the locally extracted fields.";
    } catch {
      warning = "Hosted parsing failed. Review the locally extracted fields.";
    }
  }
  return json({
    profile: parseRules(text),
    mode: "Rule-based",
    warning,
  });
}
