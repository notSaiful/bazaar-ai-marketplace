/** Delivery rules that do not depend on any data store (shared by the demo store and the PostgreSQL commerce adapter). */
export function checkPincode(pin: string): { ok: boolean; reason?: string } {
  if (!/^[1-9]\d{5}$/.test(pin)) return { ok: false, reason: "Enter a valid 6-digit pincode" };
  if (pin.startsWith("19") || pin.startsWith("79")) return { ok: false, reason: "Sorry, we don't deliver to this pincode yet" };
  return { ok: true };
}
