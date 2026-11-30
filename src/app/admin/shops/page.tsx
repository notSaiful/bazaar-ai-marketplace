import { redirect } from "next/navigation";

/** Retired: shop approval lives on /admin/sellers with the shops overview. Kept so old links keep working. */
export default function Shops() { redirect("/admin/sellers"); }
