// API parity against the upstream server, run on the same data.
//   record <refBase> <port> <log.jsonl>   proxy that logs every /api request the frontend makes
//   replay <refBase> <workerBase> <log.jsonl> [pathPrefix]   send each logged request to both, diff JSON
// Logs and responses hold real financial data: keep them outside the repo.
import http from "node:http";
import fs from "node:fs";

const [mode, ref, arg2, logPath, prefix = ""] = process.argv.slice(2);
if (!mode || !ref || !arg2 || !logPath) {
  console.error("usage: api-parity.mjs record <refBase> <port> <log> | replay <refBase> <workerBase> <log> [prefix]");
  process.exit(2);
}

const WRITES = ["/api/v1/portfolio/update"];
const PASS_HEADERS = ["content-type", "x-wf-profile-scope"];

if (mode === "record") {
  const seen = new Set();
  http
    .createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      const headers = Object.fromEntries(PASS_HEADERS.filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]));
      if (req.url.startsWith("/api/") && !req.url.includes("/events/stream")) {
        const entry = { method: req.method, url: req.url, headers, body: body.length ? body.toString() : undefined };
        const key = JSON.stringify(entry);
        if (!seen.has(key)) {
          seen.add(key);
          fs.appendFileSync(logPath, key + "\n");
        }
      }
      const upstream = await fetch(ref + req.url, {
        method: req.method,
        headers: req.headers.cookie ? { ...headers, cookie: req.headers.cookie } : headers,
        body: body.length ? body : undefined,
        redirect: "manual",
      });
      const out = Buffer.from(await upstream.arrayBuffer());
      const h = {};
      upstream.headers.forEach((v, k) => {
        if (!["content-encoding", "content-length", "transfer-encoding"].includes(k)) h[k] = v;
      });
      res.writeHead(upstream.status, h).end(out);
    })
    .listen(Number(arg2), "127.0.0.1", () => console.log(`recording ${ref} on :${arg2} -> ${logPath}`));
} else if (mode === "replay") {
  const entries = fs
    .readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((e) => e.url.startsWith(prefix))
    // Replaying a write would change the reference data under every later comparison.
    .filter((e) => !WRITES.some((w) => e.url.startsWith(w)));
  const sorted = (v) =>
    Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  const call = async (base, e) => {
    const r = await fetch(base + e.url, { method: e.method, headers: e.headers, body: e.body });
    const text = await r.text();
    let json;
    try {
      json = JSON.stringify(sorted(JSON.parse(text)));
    } catch {
      json = text;
    }
    return { status: r.status, json };
  };
  // The upstream server admits requests only under the current session's scope; recorded ones go stale.
  // The session also rides on the wf_browser cookie; the cookie only matters to the reference server.
  const res = await fetch(ref + "/api/v1/profiles/get_profile_state", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  const state = await res.json();
  for (const e of entries) {
    if (e.headers["x-wf-profile-scope"]) e.headers["x-wf-profile-scope"] = state.session.scopeId;
    if (cookie) e.headers.cookie = cookie;
  }
  let ok = 0;
  const bad = [];
  for (const e of entries) {
    const [a, b] = await Promise.all([call(ref, e), call(arg2, e)]);
    if (a.status === b.status && a.json === b.json) ok++;
    else bad.push({ e, a, b });
  }
  for (const { e, a, b } of bad) {
    let i = 0;
    while (i < a.json.length && a.json[i] === b.json[i]) i++;
    const at = (s) => s.slice(Math.max(0, i - 60), i + 80);
    console.log(`DIFF ${e.method} ${e.url}  ref=${a.status} worker=${b.status}\n  ref:    …${at(a.json)}\n  worker: …${at(b.json)}`);
  }
  console.log(`${ok}/${entries.length} match`);
  process.exit(bad.length ? 1 : 0);
}
