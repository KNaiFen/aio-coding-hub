// Derived from ikaleio/lm-detector lmfpd Rust SDK v0.4.0 (MIT, Copyright (c) 2026 xqy2006).
// Local modifications: Rust 2021 adaptation, dependency reuse, application integration, and safety limits.
//! `analyzeSharedOutputs` adapted to the three-sample desktop result.

use super::bank::ReferenceData;
use super::features::{minimum_numbers, requested_numbers};
use super::ranker::{calibrate, is_model_like};
use super::types::{Analysis, Error, Output};
use super::{ProviderIqFingerprintCandidate, ProviderIqFingerprintDecision};

pub(crate) const SCORING_FAILED: &str =
    "Scoring failed. Check that the reference bank and detector files are valid.";
/// Applies the SDK's relaxed scoring: cap long replies, exclude short replies, and
/// calibrate only a complete group of three model-like answers.
pub(super) fn analyze_outputs(
    outputs: &[Output; 3],
    data: &ReferenceData,
) -> Result<Analysis, Error> {
    let scored: Vec<Vec<u32>> = outputs
        .iter()
        .filter(|output| output.numbers.len() as u64 >= minimum_numbers(output.expected_count))
        .map(|output| requested_numbers(&output.numbers, output.expected_count).to_vec())
        .collect();
    let mut analysis = Analysis {
        decision: ProviderIqFingerprintDecision::Unscorable,
        top_k: Vec::new(),
    };
    if scored.is_empty() {
        return Ok(analysis);
    }
    if !is_model_like(&scored, data.rerank.is_some()) {
        analysis.decision = ProviderIqFingerprintDecision::NotModel;
        return Ok(analysis);
    }
    let partial = scored.len() < 3;
    let mut ranking = data
        .ranker
        .rank(&scored)
        .ok_or_else(|| Error::new(SCORING_FAILED))?;
    if let Some(references) = data
        .rerank
        .as_ref()
        .filter(|_| !partial && ranking.len() >= 2)
    {
        let mut top: Vec<usize> = (0..ranking.len()).collect();
        top.sort_by(|&a, &b| ranking[b].total_cmp(&ranking[a]));
        top.truncate(4);
        let mut words = vec![top.len() as u32];
        for &id in &top {
            words.extend_from_slice(&references[id]);
        }
        for answer in &scored {
            words.push(answer.len() as u32);
            words.extend_from_slice(answer);
        }
        let delta = super::rerank::score(&words, data.transitions)
            .ok_or_else(|| Error::new(SCORING_FAILED))?;
        for (id, change) in top.into_iter().zip(delta) {
            ranking[id] += change;
        }
        if ranking.iter().any(|score| !score.is_finite()) {
            return Err(Error::new(SCORING_FAILED));
        }
    }
    let probabilities = data
        .calibration_tau
        .filter(|_| !partial)
        .map(|tau| calibrate(&ranking, tau));
    // Stable: ties keep bank order.
    let mut order: Vec<usize> = (0..ranking.len()).collect();
    order.sort_by(|&i, &j| ranking[j].total_cmp(&ranking[i]));
    analysis.top_k = order
        .into_iter()
        .take(5)
        .map(|i| {
            let model = &data.models[i];
            ProviderIqFingerprintCandidate {
                model_id: model.id.clone(),
                model_name: model.display_name.clone(),
                family_id: model.family.clone(),
                family_name: model.family_name.clone(),
                score: ranking[i],
                probability: probabilities.as_ref().map(|p| p[i]),
            }
        })
        .collect();
    analysis.decision = if partial {
        ProviderIqFingerprintDecision::Partial
    } else {
        ProviderIqFingerprintDecision::Scored
    };
    Ok(analysis)
}
