import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import express from "express";
import { z } from "zod";
import { contacts } from "./policy.ts";
import { openStore, type Store } from "./store.ts";

export function createInbox(store: Store, token: string) {
  const app = express();
  const reviewInput = z.strictObject({ decision: z.enum(["approved", "rejected"]) });
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    if (!/^127\.0\.0\.1:\d+$/.test(req.get("host") ?? "")) {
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
  app.use(express.static(resolve("dist")));
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const token = randomBytes(32).toString("hex");
  const port = 4317;
  createInbox(openStore(), token).listen(port, "127.0.0.1", () => {
    console.log(`Open http://127.0.0.1:${port}/#${token}`);
  });
}
