/** Explains a shop's status to its members. Pending shops can prepare; suspended shops are told what happened and what they may do. */
export function ShopStatusBanner({ status }: { status: string }) {
  if (status === "active") return null;
  if (status === "pending")
    return <p role="status" className="rounded-xl border-2 border-ink bg-sun px-4 py-3 text-sm font-semibold text-sun-fg">Your shop is waiting for approval. You can prepare your catalogue now; nothing is visible to shoppers until the marketplace team approves it.</p>;
  return (
    <div role="alert" className="rounded-xl border-2 border-bad px-4 py-3 text-sm">
      <p className="font-semibold text-bad">This shop is suspended, or its application was not approved.</p>
      <p className="mt-1 text-muted">Its products are hidden from shoppers and new orders are paused. Orders already placed are still yours to fulfil. Contact marketplace support with your shop name to ask for a review, or register a different shop from your account.</p>
    </div>
  );
}
