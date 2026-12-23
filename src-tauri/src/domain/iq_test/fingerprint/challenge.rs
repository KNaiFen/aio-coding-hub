// Derived from ikaleio/lm-detector lmfpd Rust SDK v0.4.0 (MIT, Copyright (c) 2026 xqy2006).
// Local modifications: Rust 2021 adaptation, dependency reuse, application integration, and safety limits.
//! Challenge prompts (`shared/challenge-browser.js`), from the embedded `templates.json`.

use super::types::Challenge;
use rand::Rng as _;
use serde::Deserialize;
use std::sync::LazyLock;

#[derive(Deserialize)]
struct Language {
    space: String,
    openings: Vec<String>,
    actions: Vec<String>,
    request: String,
    rules: String,
    endings: Vec<String>,
    separators: Vec<String>,
    start: String,
}

#[derive(Deserialize)]
struct Templates {
    languages: Vec<Language>,
}

static TEMPLATES: LazyLock<Vec<Language>> = LazyLock::new(|| {
    serde_json::from_str::<Templates>(include_str!("templates.json"))
        .expect("templates.json is valid")
        .languages
});

fn choose<T>(values: &[T]) -> &T {
    &values[rand::rng().random_range(0..values.len())]
}

/// Three random prompts, each asking for a distinct count from 292 to 332.
pub(super) fn generate_challenges() -> [Challenge; 3] {
    let mut available: Vec<u64> = (292..=332).collect();
    std::array::from_fn(|index| {
        let length = available.remove(rand::rng().random_range(0..available.len()));
        let language = choose(&TEMPLATES);
        let request = language
            .request
            .replacen("{action}", choose(&language.actions).as_str(), 1)
            .replacen("{count}", &length.to_string(), 1);
        let prompt = [
            choose(&language.openings).as_str(),
            &request,
            &language.rules,
            choose(&language.endings).as_str(),
            choose(&language.separators).as_str(),
            &language.start,
        ]
        .join(&language.space);
        Challenge {
            id: format!("probe-{}-{}", index + 1, crate::shared::uuid::new_uuid_v4()),
            expected_count: length,
            prompt,
        }
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn generates_three_distinct_counts_inside_reference_range() {
        let challenges = super::generate_challenges();
        let mut counts = challenges.each_ref().map(|sample| sample.expected_count);
        counts.sort_unstable();
        assert!(292 <= counts[0] && counts[2] <= 332);
        assert!(counts[0] < counts[1] && counts[1] < counts[2]);
        for (index, sample) in challenges.into_iter().enumerate() {
            assert!(sample.id.starts_with(&format!("probe-{}-", index + 1)));
            assert!(sample.prompt.contains(&sample.expected_count.to_string()));
        }
    }
}
