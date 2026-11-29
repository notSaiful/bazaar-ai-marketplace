"use client";
import { useRouter } from "next/navigation";
import { btn } from "./ui";

export function SwitchRole({ role, label, to }: { role: "seller" | "admin" | "customer"; label: string; to?: string }) {
  const router = useRouter();
  return <button className={btn(to ? "secondary" : "primary", to ? "lg" : "md")} onClick={async () => { await fetch(`/api/role?role=${role}`, { method: "POST" }); if (to) router.push(to); router.refresh(); }}>{label}</button>;
}
