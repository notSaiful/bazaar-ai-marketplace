import { redirect } from "next/navigation";

/** Retired name: "Samples" is Reels now. Old links keep working, including the shop and ad filters. */
export default async function Samples({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === "string") q.set(k, v);
  redirect(`/reels${q.size ? `?${q}` : ""}`);
}
