import { btn, inputCls } from "@/components/ui";
import { when } from "@/components/returns/parts";
import type { ConversationView } from "@/modules/messaging/pg";

/** A conversation: the viewer's own messages on the right. Messages cannot be edited or removed. */
export function Chat({ messages, viewer }: { messages: ConversationView["messages"]; viewer: "buyer" | "shop" | "admin" }) {
  return (
    <ol className="space-y-3" aria-label="Messages">
      {messages.map((m) => (
        <li key={m.id} className={`max-w-[40rem] rounded-xl border-2 p-3 text-sm ${m.role === viewer ? "ml-auto border-ink bg-sun/30" : "border-line bg-surface"}`}>
          <p className="mb-1 text-xs text-muted"><span className="font-semibold text-fg">{m.role === "buyer" ? "Customer" : "Shop"}</span> · <span className="tabular-nums">{when(m.at)}</span></p>
          <p className="whitespace-pre-wrap">{m.body}</p>
        </li>))}
    </ol>
  );
}
export function Composer({ id, action, label = "Send message" }: { id: string; action: (f: FormData) => Promise<void>; label?: string }) {
  return (
    <form action={action} className="space-y-3"><input type="hidden" name="id" value={id} />
      <label className="block text-sm"><span className="mb-1 block font-semibold">Your message</span><textarea name="body" required rows={3} maxLength={2000} className={`${inputCls} h-auto py-2`} /></label>
      <button className={btn("primary", "sm")}>{label}</button></form>
  );
}
export function ReportForm({ id, action }: { id: string; action: (f: FormData) => Promise<void> }) {
  return (
    <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-fg">Report this conversation</summary>
      <form action={action} className="mt-2 flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={id} />
        <input name="reason" required maxLength={1000} placeholder="What is wrong?" aria-label="Reason for the report" className={`${inputCls} w-80`} /><button className={btn("outline", "sm")}>Send report to Bazaar</button></form>
      <p className="mt-1 text-xs text-muted">Bazaar support will read the conversation. The other person is not told who reported it.</p></details>
  );
}
