// Replays every engine scenario through the built .wasm and compares with native Rust output.
// Run `cargo test --release` in engine/ first (writes target/parity), then `npm run build:wasm`.
import { readdirSync, readFileSync } from "node:fs";
import { compute } from "../src/engine/node/portfolio_engine_wasm.js";

const dir = new URL("../engine/target/parity/", import.meta.url);
const ids = readdirSync(dir).filter((f) => f.endsWith(".facts.json")).map((f) => f.slice(0, -11));
const failed = ids.filter(
  (id) => compute(readFileSync(new URL(`${id}.facts.json`, dir), "utf8")) !== readFileSync(new URL(`${id}.expected.json`, dir), "utf8"),
);
if (ids.length === 0) throw new Error("no parity fixtures; run cargo test --release in engine/");
if (failed.length) {
  console.error(`wasm parity FAILED for ${failed.length}/${ids.length}: ${failed.join(", ")}`);
  process.exit(1);
}
console.log(`wasm parity ok: ${ids.length} scenarios byte-identical to native`);
