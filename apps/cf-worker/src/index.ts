import { Hono } from "hono";
import { requireAccess } from "./auth";
import type { Env } from "./env";
import { reads } from "./routes/reads";
import { compute, initSync } from "./engine/portfolio_engine_wasm.js";
import engineModule from "./engine/portfolio_engine_wasm_bg.wasm";

initSync({ module: engineModule });

const api = new Hono<{ Bindings: Env }>();

api.get("/healthz", (c) => c.text("ok"));
api.get("/readyz", async (c) => {
  await c.env.DB.prepare("SELECT 1").first();
  return c.text("ok");
});

api.use("*", requireAccess);

// Access authenticates at the edge, so the frontend's own login flow stays off.
api.get("/auth/status", (c) => c.json({ requiresPassword: false, oidcEnabled: false }));
api.get("/auth/me", (c) => c.json({ authenticated: true }));

// RawFacts JSON in, lots + valuations out. Body stays a string so decimals never become JS numbers.
api.post("/engine/compute", async (c) => {
  try {
    return c.body(compute(await c.req.text()), 200, { "content-type": "application/json" });
  } catch (e) {
    return c.json({ error: String(e) }, 400);
  }
});

api.route("/", reads);

api.all("*", (c) =>
  c.json({ error: `Not implemented in wealthfolio-cf: ${c.req.method} ${c.req.path}` }, 501),
);

const app = new Hono<{ Bindings: Env }>();
app.route("/api/v1", api);

export default app;
