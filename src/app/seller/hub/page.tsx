import { redirect } from "next/navigation";

/** Retired: the Seller Portal has one overview at /seller. Kept so old bookmarks and emails keep working. */
export default function Hub() { redirect("/seller"); }
