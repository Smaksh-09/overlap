"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { createResourceCache } from "./resource-cache";
import type { Draft, OutreachRow } from "./models";

export type Mode = "HYBRID" | "DETERMINISTIC";
type Settings = {
  aiEnabled: boolean; aiConfigured: boolean; embeddingConfigured: boolean;
  mailMode: "test" | "disabled"; testRecipient: string | null;
};

export class ApiError extends Error {
  constructor(message: string, readonly code?: string, readonly details?: unknown) { super(message); }
}

type WorkspaceValue = {
  api: <T>(path: string, options?: RequestInit) => Promise<T>;
  cache: ReturnType<typeof createResourceCache> | null;
  notify: (message: string) => void;
  setMatchMode: (mode: Mode) => void;
};
const Workspace = createContext<WorkspaceValue | null>(null);
export function useWorkspace() {
  const value = useContext(Workspace);
  if (!value) throw new Error("Workspace is unavailable");
  return value;
}
const nav = [{ href: "/profile", label: "Profile", icon: "profile" }, { href: "/discover", label: "Discover", icon: "discover" }, { href: "/outreach", label: "Outreach", icon: "outreach" }];
const subscribeToStorage = (callback: () => void) => {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
};
const getSessionToken = () => sessionStorage.getItem("overlap-workspace") ?? "";
const serverToken = () => null;
const emptySubscription = () => () => {};
const emptySnapshot = () => undefined;

export function WorkspaceLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const storedToken = useSyncExternalStore(subscribeToStorage, getSessionToken, serverToken);
  const [submittedToken, setToken] = useState<string | null>(null);
  const token = submittedToken ?? storedToken;
  const cache = useMemo(() => token === null ? null : createResourceCache(), [token]);
  const [password, setPassword] = useState("");
  const [locked, setLocked] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [mode, setMatchMode] = useState<Mode | null>(null);
  const [notice, setNotice] = useState<{ message: string } | null>(null);
  const notify = useCallback((message: string) => setNotice({ message }), []);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const api = useCallback(async <T,>(path: string, options?: RequestInit) => {
    async function request() {
      const headers = new Headers(options?.headers);
      if (token) headers.set("Authorization", "Bearer " + token);
      if (typeof options?.body === "string") headers.set("Content-Type", "application/json");
      const res = await fetch(path, { ...options, headers, cache: "no-store" });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 401) setLocked(true);
        const err = payload?.error;
        throw new ApiError(typeof err === "string" ? err : err?.message ?? "The request could not be completed.", err?.code, err?.details);
      }
      return payload;
    }
    const method = options?.method?.toUpperCase() ?? "GET";
    if (method === "GET") return (cache ? cache.read<T>(path, request) : request()) as Promise<T>;
    const payload = await request();
    if (cache && path === "/api/profile" && method === "PATCH" && typeof options?.body === "string") {
      cache.write(path, { profile: JSON.parse(options.body).profile, revision: payload.revision });
      cache.invalidate("/api/matches");
      cache.invalidate("/api/contacts");
    } else if (cache && path === "/api/matches" && method === "POST") {
      cache.write(path + "/" + payload.runId, payload);
      cache.invalidate("/api/contacts");
    } else if (cache && path.startsWith("/api/outreach/")) {
      const draft: Draft | undefined = path.endsWith("/test-send") ? payload.draft : payload;
      if (draft) {
        const list = cache.peek<{ outreach: OutreachRow[] }>("/api/outreach");
        const creatingDraft = path === "/api/outreach/draft" &&
          !(typeof options?.body === "string" && JSON.parse(options.body).draftId);
        if (creatingDraft) cache.invalidate("/api/outreach");
        else if (list) {
          cache.write("/api/outreach", { outreach: list.outreach.map((row) => row.id === draft.id ? draft : row)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) });
        } else cache.invalidate("/api/outreach");
        cache.write("/api/outreach/" + draft.id, draft);
      } else if (path.endsWith("/test-send")) cache.invalidate(path.slice(0, -"/test-send".length));
    }
    return payload as T;
  }, [cache, token]);
  useEffect(() => {
    if (token === null) return;
    let active = true;
    Promise.resolve().then(() => api<Settings>("/api/settings")).then((value) => {
      if (active) { setSettings(value); setLocked(false); }
    }).catch(() => {});
    return () => { active = false; };
  }, [api, token]);
  const activeMode = mode ?? (settings?.aiEnabled && settings.embeddingConfigured ? "HYBRID" : "DETERMINISTIC");
  return <Workspace.Provider value={{ api, cache, notify, setMatchMode }}>
    <div className="workspace">
      <aside className="sidebar">
        <Link href="/profile" className="wordmark"><span className="brand-mark" aria-hidden="true" />Overlap</Link>
        <nav aria-label="Workspace">
          {nav.map(({ href, label, icon }) => {
            const selected = pathname === href || pathname.startsWith(href + "/") || (href === "/discover" && pathname.startsWith("/contacts/"));
            return <Link key={href} href={href} aria-current={selected ? "page" : undefined} className={selected ? "nav-link current" : "nav-link"}>
              <span className={"nav-icon " + icon} aria-hidden="true" />{label}
            </Link>;
          })}
        </nav>
        <div className="sidebar-status" aria-label="Workspace capabilities">
          <span><i className={activeMode === "HYBRID" && settings ? "indicator on" : "indicator"} />{settings ? activeMode === "HYBRID" ? "Hybrid AI" : "Deterministic-Only" : "Matching status"}</span>
          <span><i className={settings?.mailMode === "test" ? "indicator on" : "indicator"} />Test Mail Mode <small>{settings ? settings.mailMode === "test" ? "On" : "Off" : "—"}</small></span>
        </div>
      </aside>
      <main className="content">
        {locked ? <form className="panel unlock stack" onSubmit={(event) => {
          event.preventDefault();
          if (!password) return;
          sessionStorage.setItem("overlap-workspace", password);
          setToken(password);
          setPassword("");
          setLocked(false);
        }}><h1>Unlock workspace</h1><label>Workspace password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label><button className="button primary">Unlock</button></form>
          : token === null ? <p className="muted" role="status">Loading workspace…</p> : children}
      </main>
      {notice && <div className="toast" role="status"><span aria-hidden="true">✓</span>{notice.message}</div>}
    </div>
  </Workspace.Provider>;
}

export function useResource<T>(path: string | null) {
  const { api, cache } = useWorkspace();
  const [response, setResponse] = useState<{ path: string; value?: T; error?: string }>();
  const cached = useSyncExternalStore(cache?.subscribe ?? emptySubscription,
    () => path ? cache?.peek<T>(path) : undefined, emptySnapshot);
  useEffect(() => {
    if (!path) return;
    let active = true;
    Promise.resolve().then(() => api<T>(path)).then((value) => {
      if (active) setResponse({ path, value });
    }).catch((err: Error) => { if (active) setResponse({ path, error: err.message }); });
    return () => { active = false; };
  }, [api, path]);
  const current = response?.path === path ? response : undefined;
  return { value: cached ?? current?.value ?? null, error: current?.error ?? "" };
}
