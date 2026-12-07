"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Problem } from "./ui";
import { useResource } from "./workspace";

export default function Home() {
  const { value, error } = useResource<{ revision: number }>("/api/profile");
  const router = useRouter();
  useEffect(() => {
    if (value) router.replace(value.revision ? "/discover" : "/profile");
  }, [value, router]);
  return <div className="page stack">{error ? <><Problem message={error} /><Link className="text-link" href="/profile">Open Profile →</Link></> : <p className="muted" role="status">Opening workspace…</p>}</div>;
}
