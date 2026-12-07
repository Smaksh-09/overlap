import type { ReactNode } from "react";

export function PageTitle({ label, title, description, actions }: { label: string; title: string; description?: string; actions?: ReactNode }) {
  return <header className="page-title">
    <div><div className="eyebrow">{label}</div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {actions && <div className="actions">{actions}</div>}
  </header>;
}
export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "green" | "amber" }) {
  return <span className={"pill " + tone}>{children}</span>;
}
export function Problem({ message }: { message?: string }) {
  return message ? <p role="alert" className="problem">{message}</p> : null;
}
export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return <div className="panel empty-state"><h2>{title}</h2><div className="muted">{children}</div></div>;
}
export function humanize(label: string) {
  const words = label.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export function formatDate(value?: string | null, withTime = false) {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? value + "T12:00:00" : value);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", ...(withTime ? { timeStyle: "short" } : {}) }).format(date);
}
export function externalUrl(value: string | null | undefined) {
  if (!value) return undefined;
  try { return ["https:", "http:"].includes(new URL(value).protocol) ? value : undefined; } catch { return undefined; }
}
