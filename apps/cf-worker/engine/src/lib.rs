//! JSON-string boundary over the portfolio engine: decimals stay strings end to end.

use std::collections::BTreeMap;

use serde::Serialize;
use wasm_bindgen::prelude::*;
use wealthfolio_portfolio_engine::model::{LotRecord, RawFacts, ValuationSeries};
use wealthfolio_portfolio_engine::{Diagnostic, Engine};

#[derive(Serialize)]
pub struct Computed {
    pub lots: Vec<LotRecord>,
    pub valuations: BTreeMap<String, ValuationSeries>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Facts in, lots + daily valuations out.
pub fn compute(raw: RawFacts) -> Result<Computed, String> {
    let engine = Engine::new(raw).map_err(|e| e.to_string())?;
    let bundle = engine.project().map_err(|e| e.to_string())?;
    let mut diagnostics = engine.normalize_diagnostics().to_vec();
    diagnostics.extend(bundle.diagnostics.iter().cloned());
    Ok(Computed {
        lots: engine.lots(&bundle),
        valuations: engine
            .value(&bundle)
            .into_iter()
            .map(|(id, series)| (id.as_str().to_string(), series))
            .collect(),
        diagnostics,
    })
}

pub fn compute_json(raw_facts: &str) -> Result<String, String> {
    let raw: RawFacts = serde_json::from_str(raw_facts).map_err(|e| format!("invalid facts: {e}"))?;
    serde_json::to_string(&compute(raw)?).map_err(|e| e.to_string())
}

#[wasm_bindgen(js_name = compute)]
pub fn compute_wasm(raw_facts: &str) -> Result<String, JsError> {
    compute_json(raw_facts).map_err(|e| JsError::new(&e))
}
