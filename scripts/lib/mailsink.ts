/** A tiny local SMTP server that records every message (for verification and password-reset emails in tests). No relay, nothing leaves this machine. */
import { createServer, type Server } from "node:net";

export interface Mail { to: string[]; from: string; raw: string; subject: string; body: string }
export interface MailSink { port: number; mails: Mail[]; waitFor(match: (m: Mail) => boolean, ms?: number): Promise<Mail>; stop(): Promise<void> }

const decodeQP = (s: string) => s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

export async function startMailSink(port = 0): Promise<MailSink> {
  const mails: Mail[] = []; const waiters: { match: (m: Mail) => boolean; resolve: (m: Mail) => void }[] = [];
  const server: Server = createServer((sock) => {
    let buf = "", data = false, mail: Mail = { to: [], from: "", raw: "", subject: "", body: "" };
    sock.write("220 localhost ESMTP bazaar-mailsink\r\n");
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      for (;;) {
        if (data) {
          const end = buf.indexOf("\r\n.\r\n"); if (end < 0) return;
          mail.raw = buf.slice(0, end); buf = buf.slice(end + 5); data = false;
          mail.subject = /^Subject:\s*(.*)$/im.exec(mail.raw)?.[1]?.trim() ?? "";
          mail.body = decodeQP(mail.raw.slice(mail.raw.indexOf("\r\n\r\n") + 4));
          mails.push(mail); waiters.filter((w) => w.match(mail)).forEach((w) => w.resolve(mail));
          mail = { to: [], from: "", raw: "", subject: "", body: "" };
          sock.write("250 OK queued\r\n"); continue;
        }
        const nl = buf.indexOf("\r\n"); if (nl < 0) return;
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2); const up = line.toUpperCase();
        if (up.startsWith("EHLO") || up.startsWith("HELO")) sock.write("250-localhost\r\n250 8BITMIME\r\n");
        else if (up.startsWith("MAIL FROM")) { mail.from = /<(.*)>/.exec(line)?.[1] ?? ""; sock.write("250 OK\r\n"); }
        else if (up.startsWith("RCPT TO")) { mail.to.push(/<(.*)>/.exec(line)?.[1] ?? ""); sock.write("250 OK\r\n"); }
        else if (up === "DATA") { data = true; sock.write("354 End data with <CR><LF>.<CR><LF>\r\n"); }
        else if (up === "QUIT") { sock.write("221 Bye\r\n"); sock.end(); }
        else if (up === "RSET" || up === "NOOP") sock.write("250 OK\r\n");
        else sock.write("250 OK\r\n");
      }
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const actual = (server.address() as { port: number }).port;
  return {
    port: actual, mails,
    waitFor: (match, ms = 15000) => new Promise((resolve, reject) => {
      const hit = mails.find(match); if (hit) return resolve(hit);
      const t = setTimeout(() => reject(new Error("no matching email arrived")), ms);
      waiters.push({ match, resolve: (m) => { clearTimeout(t); resolve(m); } });
    }),
    stop: () => new Promise((r) => server.close(() => r())),
  };
}
