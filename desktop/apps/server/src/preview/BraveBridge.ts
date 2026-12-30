import { createHmac, randomBytes, randomUUID, webcrypto } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import * as fs from "node:fs";

type Request = {
  action:
    | "status"
    | "list"
    | "snapshot"
    | "click"
    | "fill"
    | "press"
    | "scroll"
    | "open"
    | "navigate"
    | "activate"
    | "close"
    | "type"
    | "select";
  url?: string | undefined;
  tabId?: number | undefined;
  selector?: string | undefined;
  text?: string | undefined;
  key?: string | undefined;
  delta?: number | undefined;
};
type Result = { message: string };
type Job = {
  id: string;
  command: Request & { thread: string };
  finish: (result: Result) => void;
};
let current: ReturnType<typeof createBridge> | undefined;
const offline =
  "Brave companion offline. In Settings → Browser, check that Stratacode for Brave is enabled and connected.";
export async function braveRequest(threadId: string, input: Request): Promise<Result> {
  return current ? current.request(threadId, input) : { message: offline };
}

export function createBridge(directory: string, source: string, port = 47863) {
  const extension = join(directory, "extension");
  fs.mkdirSync(extension, { recursive: true, mode: 0o700 });
  // Unique per user. Never put a working key in the packaged files or display it in chat.
  const keyFile = join(directory, "pairing");
  if (!fs.existsSync(keyFile))
    fs.writeFileSync(keyFile, randomBytes(32), { flag: "wx", mode: 0o600 });
  const key = fs.readFileSync(keyFile);
  if (key.length !== 32) throw Error("Invalid companion key");
  for (const file of fs.readdirSync(source)) {
    if (!/\.(js|json|html|css|png|svg)$/.test(file)) continue;
    fs.copyFileSync(join(source, file), join(extension, file));
  }
  fs.writeFileSync(
    join(extension, "local.js"),
    "export const pairing = " + JSON.stringify(key.toString("base64")) + ";\n",
    { mode: 0o600 },
  );
  const cipher = webcrypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
  const queue: Job[] = [];
  let active: Job | undefined;
  let waiting: (() => void) | undefined;
  let connectedAt = 0;
  let allChats = false;
  let suggestion: { code: string; until: number } | undefined;
  let lastWrite = 0;
  const seen = new Map<string, number>();
  function status(error?: string) {
    try {
      fs.writeFileSync(join(directory, "status.json"), JSON.stringify({ connectedAt, error }));
      lastWrite = connectedAt;
    } catch {
      /* A status indicator must not terminate a chat. */
    }
  }
  const server = createServer(async (req, res: ServerResponse) => {
    res.setHeader("Cache-Control", "no-store");
    if (
      req.method !== "POST" ||
      req.url !== "/v1" ||
      req.headers.host !== "127.0.0.1:" + port ||
      !/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin ?? "") ||
      req.headers["content-type"] !== "application/octet-stream" ||
      !(Number(req.headers["content-length"]) <= 262144)
    ) {
      res.writeHead(403).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      for await (const part of req) chunks.push(part);
      const body = Buffer.concat(chunks);
      const iv = body.subarray(0, 12);
      const plain = await webcrypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: Buffer.from("poll") },
        await cipher,
        body.subarray(12),
      );
      const poll = JSON.parse(Buffer.from(plain).toString("utf8"));
      const now = Date.now();
      for (const [nonce, expiry] of seen) if (expiry < now) seen.delete(nonce);
      const nonce = iv.toString("hex");
      if (
        !Number.isSafeInteger(poll.at) ||
        Math.abs(now - poll.at) > 30000 ||
        seen.has(nonce) ||
        seen.size >= 2048
      )
        throw Error();
      seen.set(nonce, poll.at + 30000);
      const reconnecting = now - connectedAt > 30000;
      connectedAt = now;
      allChats = poll.allChats === true;
      if (now - lastWrite >= 9000) status();
      if (active && poll.id === active.id && typeof poll.result === "string") {
        active.finish({ message: poll.result.slice(0, 60000) });
      }
      if (!reconnecting && (!queue.length || active)) {
        if (waiting) {
          res.writeHead(409).end();
          return;
        }
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            if (waiting === done) waiting = undefined;
            resolve();
          };
          const timer = setTimeout(done, 12000);
          res.once("close", done);
          waiting = done;
        });
      }
      if (res.destroyed) return;
      // Remove before sending. A lost response must never replay a click or submit.
      if (!active && queue.length) active = queue.shift();
      const job = active && !sent.has(active) ? active : undefined;
      if (job) sent.add(job);
      const out = randomBytes(12);
      const payload = JSON.stringify({
        ...(job ? { id: job.id, command: job.command } : {}),
        suggestion: suggestion && suggestion.until > Date.now() ? suggestion : null,
      });
      const encrypted = await webcrypto.subtle.encrypt(
        { name: "AES-GCM", iv: out, additionalData: iv },
        await cipher,
        Buffer.from(payload),
      );
      res.end(Buffer.concat([out, Buffer.from(encrypted)]));
    } catch {
      if (!res.destroyed) res.writeHead(400).end();
    }
  });
  const sent = new WeakSet<Job>();
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  server.maxConnections = 12;
  server.on("error", () => {
    connectedAt = 0;
    status("Brave companion could not start. Check local port 47863 and restart Stratacode.");
  });
  return {
    listen() {
      server.listen(port, "127.0.0.1", () => status()).unref();
      return server;
    },
    close() {
      waiting?.();
      for (const job of [...queue, ...(active ? [active] : [])]) job.finish({ message: offline });
      server.close();
      server.closeAllConnections();
      connectedAt = 0;
      status();
    },
    async request(threadId: string, input: Request): Promise<Result> {
      const thread = createHmac("sha256", key)
        .update("thread:" + threadId)
        .digest("hex")
        .slice(0, 8)
        .toUpperCase();
      const connected = Date.now() - connectedAt < 35000;
      if (input.action === "status" && connected && allChats)
        return {
          message:
            "Brave connected. All chats have access to regular web tabs. Use open(url) even if there are no tabs. No sharing code needed.",
        };
      if (input.action === "status") {
        suggestion = { code: thread, until: Date.now() + 120000 };
        waiting?.();
      }
      if (input.action === "status" || !connected)
        return {
          message:
            (connected ? "Brave connected." : offline) +
            " Chat code: " +
            thread +
            ". Check list for canOpen first. For persistent access choose Allow all chats in Stratacode for Brave. Otherwise share with this code.",
        };
      if (queue.length >= 8)
        return { message: "Brave is busy. Wait for the current request to finish." };
      return new Promise<Result>((resolve) => {
        const job: Job = {
          id: randomUUID(),
          command: { ...input, thread },
          finish(result) {
            clearTimeout(timer);
            const index = queue.indexOf(job);
            if (index >= 0) queue.splice(index, 1);
            if (active === job) active = undefined;
            resolve(result);
            if (queue.length) waiting?.();
          },
        };
        const timer = setTimeout(
          () =>
            job.finish({
              message:
                active === job
                  ? "Brave did not confirm the action. Check the page before retrying."
                  : "Brave request expired before dispatch.",
            }),
          18000,
        );
        queue.push(job);
        if (!active) waiting?.();
      });
    },
  };
}

export function startBraveBridge() {
  const source = join(dirname(process.execPath), "resources", "brave-extension");
  if (!fs.existsSync(source)) return;
  current = createBridge(join(homedir(), ".stratacode", "brave-companion"), source);
  current.listen();
}
