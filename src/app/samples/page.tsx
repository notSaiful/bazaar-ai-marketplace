import { redirect } from "next/navigation";

/** Retired name: "Samples" is Reels now. Kept so old links and shared URLs keep working. */
export default function Samples() { redirect("/reels"); }
