//! Every engine scenario, sent through the JSON boundary, matches the native engine.
//! Also writes the fixtures `scripts/parity.mjs` replays through the real .wasm.
#![allow(clippy::unwrap_used, dead_code, reason = "test code")]

#[path = "../../../../crates/portfolio-engine/tests/support/mod.rs"]
mod support;

use portfolio_engine_wasm::{compute, compute_json};

#[test]
fn json_boundary_matches_native() {
    let out_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/parity");
    std::fs::create_dir_all(&out_dir).unwrap();
    let mut checked = 0;
    for scenario in support::load_all_scenarios() {
        let raw = scenario.raw_facts();
        let native = match compute(raw.clone()) {
            Ok(c) => serde_json::to_string(&c).unwrap(),
            Err(_) => continue, // scenarios that assert a rejected request
        };
        let facts_json = serde_json::to_string(&raw).unwrap();
        let via_json = compute_json(&facts_json).unwrap();
        assert_eq!(native, via_json, "{}: JSON boundary changed the output", scenario.id);
        std::fs::write(out_dir.join(format!("{}.facts.json", scenario.id)), &facts_json).unwrap();
        std::fs::write(out_dir.join(format!("{}.expected.json", scenario.id)), &native).unwrap();
        checked += 1;
    }
    assert!(checked > 0, "no scenarios ran");
    eprintln!("parity: {checked} scenarios");
}
