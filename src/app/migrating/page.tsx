import Link from "next/link";
import { EmptyState, btn } from "@/components/ui";
export const metadata = { title: "Moving to the database" };
export default function Migrating() {
  return <EmptyState emoji="🚚" title="This area is being moved to the database" hint="Real accounts only use features that are stored in PostgreSQL. This page still runs on demo data, so it is closed for real accounts rather than showing you something that is not real." action={<Link href="/" className={btn("primary")}>Back to the shop</Link>} />;
}
