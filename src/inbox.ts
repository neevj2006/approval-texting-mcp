import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { z } from "zod";
import { contacts } from "./policy.ts";
import { openStore, reviewDecisions, type Store } from "./store.ts";

const dist = resolve(import.meta.dirname, "../dist");

export function createInbox(store: Store, token: string) {
  if (!existsSync(resolve(dist, "index.html"))) {
    throw new Error("Inbox build is missing. Run npm run build before starting the inbox.");
  }
  const app = express();
  const reviewInput = z.strictObject({ decision: z.enum(reviewDecisions) });
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.get("host") ?? "")) {
      res.sendStatus(403);
      return;
    }
    res.set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    next();
  });
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.get("authorization") !== `Bearer ${token}`) {
      res.sendStatus(401);
      return;
    }
    next();
  });
  app.get("/api/inbox", (_req, res) => res.json({ ...store.snapshot(), contacts }));
  app.post("/api/messages/:id/review", express.json({ limit: "1kb" }), (req, res) => {
    const input = reviewInput.safeParse(req.body);
    if (!input.success || !z.uuid().safeParse(req.params.id).success) {
      res.sendStatus(400);
      return;
    }
    res.sendStatus(store.review(req.params.id, input.data.decision) ? 204 : 409);
  });
  app.use(express.static(dist));
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const token = randomBytes(32).toString("hex");
  const port = Number(process.env.PORT ?? "4317");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("PORT must be an integer from 1 to 65535.");
    process.exit(1);
  }
  try {
    createInbox(openStore(), token).listen(port, "127.0.0.1", () => {
      console.log(`Open http://127.0.0.1:${port}/#${token}`);
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
