import { EmptyState } from "@/components/ui";

/**
 * Shown inside private workspaces (seller, admin) when a record does not exist or is not visible to this person. Those routes stream behind a loading boundary,
 * where throwing notFound() keeps a 200 status anyway and makes React report a client-render fallback; rendering the message directly avoids that noise.
 * The wording is the same for "does not exist" and "not yours", so nothing is revealed.
 */
export function Missing({ what = "record" }: { what?: string }) {
  return <EmptyState emoji="🔎" title={`That ${what} could not be found`} hint="It may not exist, or you may not have access to it." />;
}
