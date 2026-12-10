//! Non-command support code for the filter commands: reading the log,
//! applying a chain, and the per-command aggregations.

use super::predicates::resolved_value;
use super::structs::{ChainStep, DayLoad, DistinctValues, DurationBin};
use super::{apply, Endpoint, ExcludedCases, Filter};
use crate::column_mapping::{require_role, CaseResolution, ColumnMapping, ColumnRole};
use crate::event_log::storage::event_log_path;
use crate::groups::storage::read_group;
use crate::time::case_bounds_exprs;
use polars::prelude::*;
use std::collections::HashSet;
use std::path::Path;

pub fn read_event_log(project_dir: &Path) -> Result<DataFrame, String> {
    let path = event_log_path(project_dir)?;
    let file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
    ParquetReader::new(file).finish().map_err(|e| e.to_string())
}

/// The case ids each `case_not_in_group` filter takes away, read from the Groups
/// it names. Resolved here because a Group's cases live in another file, not in
/// the frame being filtered.
///
/// A Group that has never been applied contributes nothing.
fn excluded_cases(
    project_dir: &Path,
    filters: &[Filter],
    columns: &[ColumnMapping],
) -> Result<ExcludedCases, String> {
    let case_col = require_role(columns, ColumnRole::CaseId)?;
    let mut excluded = ExcludedCases::new();
    for filter in filters {
        let Filter::CaseNotInGroup { group_id } = filter else {
            continue;
        };
        if excluded.contains_key(group_id) {
            continue;
        }
        let ids = match read_group(project_dir, group_id) {
            Ok(df) => case_ids(&df, case_col)?,
            Err(_) => HashSet::new(),
        };
        excluded.insert(group_id.clone(), ids);
    }
    Ok(excluded)
}

/// Every case id in a frame, as the display strings the seam uses everywhere.
pub fn case_ids(df: &DataFrame, case_col: &str) -> Result<HashSet<String>, String> {
    let column = df.column(case_col).map_err(|e| e.to_string())?;
    Ok((0..df.height())
        .map(|i| cell_to_string(column, i))
        .collect())
}

pub fn filtered(
    project_dir: &Path,
    df: &DataFrame,
    filters: &[Filter],
    columns: &[ColumnMapping],
) -> Result<DataFrame, String> {
    let excluded = excluded_cases(project_dir, filters, columns)?;
    apply(df.clone().lazy(), filters, columns, &excluded)?
        .collect()
        .map_err(|e| e.to_string())
}

/// Cells cross the seam as display strings. Polars quotes its string values in
/// `Display`, which would otherwise reach the table as `"Gold"`.
pub fn cell_to_string(column: &Column, row: usize) -> String {
    match column.get(row) {
        Ok(AnyValue::Null) | Err(_) => String::new(),
        Ok(value) => value.to_string().trim_matches('"').to_string(),
    }
}

pub fn measure(df: &DataFrame, case_col: &str) -> Result<ChainStep, String> {
    Ok(ChainStep {
        cases: df
            .column(case_col)
            .map_err(|e| e.to_string())?
            .n_unique()
            .map_err(|e| e.to_string())? as i64,
        events: df.height() as i64,
    })
}

/// One `(first instant, last instant)` pair per case, in epoch milliseconds.
/// See `time::case_bounds_exprs`.
pub fn case_spans(
    df: DataFrame,
    case_col: &str,
    start_col: Option<&str>,
    timestamp_col: &str,
) -> Result<Vec<(i64, i64)>, String> {
    let (begin, end) = case_bounds_exprs(start_col, timestamp_col);
    let per_case = df
        .lazy()
        .group_by([col(case_col)])
        .agg([begin.alias("start_ms"), end.alias("end_ms")])
        .collect()
        .map_err(|e| e.to_string())?;
    let column = |name: &str| -> Result<Vec<i64>, String> {
        Ok(per_case
            .column(name)
            .map_err(|e| e.to_string())?
            .i64()
            .map_err(|e| e.to_string())?
            .into_no_null_iter()
            .collect())
    };
    Ok(column("start_ms")?
        .into_iter()
        .zip(column("end_ms")?)
        .collect())
}

/// One duration per case, in milliseconds. See `time::case_duration_expr`.
pub fn case_durations(
    df: DataFrame,
    case_col: &str,
    start_col: Option<&str>,
    timestamp_col: &str,
) -> Result<Vec<i64>, String> {
    Ok(case_spans(df, case_col, start_col, timestamp_col)?
        .into_iter()
        .map(|(start, end)| end - start)
        .collect())
}

pub const DAY_MS: i64 = 86_400_000;

/// Counted by the difference of a running total, so a long case costs no step
/// per day it spans.
pub fn daily_load(spans: &[(i64, i64)]) -> Vec<DayLoad> {
    let day = |millis: i64| millis.div_euclid(DAY_MS);
    let (Some(first), Some(last)) = (
        spans.iter().map(|(start, _)| day(*start)).min(),
        spans.iter().map(|(_, end)| day(*end)).max(),
    ) else {
        return Vec::new();
    };

    let mut deltas = vec![0i64; (last - first + 2) as usize];
    for (start, end) in spans {
        deltas[(day(*start) - first) as usize] += 1;
        deltas[(day(*end) - first + 1) as usize] -= 1;
    }

    let mut running = 0;
    deltas
        .into_iter()
        .take((last - first + 1) as usize)
        .enumerate()
        .map(|(offset, delta)| {
            running += delta;
            DayLoad {
                day_ms: (first + offset as i64) * DAY_MS,
                cases: running,
            }
        })
        .collect()
}

/// How many bins the case-duration histogram is drawn with.
pub const DURATION_BINS: usize = 60;

/// Equal-width bins over the observed range. A log where every case shares one
/// duration still gets a single bin.
pub fn histogram(durations: &[i64]) -> Vec<DurationBin> {
    let (Some(min), Some(max)) = (durations.iter().min(), durations.iter().max()) else {
        return Vec::new();
    };
    let (min, max) = (*min as f64, *max as f64);
    let count = if min == max { 1 } else { DURATION_BINS };
    let width = if min == max {
        1.0
    } else {
        (max - min) / count as f64
    };

    let mut cases = vec![0i64; count];
    for value in durations {
        let offset = ((*value as f64 - min) / width) as usize;
        cases[offset.min(count - 1)] += 1;
    }
    // Edges are interpolated, not stepped by `width`, so the last one lands
    // exactly on `max`.
    let edge = |i: usize| min + (max - min) * i as f64 / count as f64;
    cases
        .into_iter()
        .enumerate()
        .map(|(i, cases)| DurationBin {
            start_ms: edge(i),
            end_ms: if min == max { min + 1.0 } else { edge(i + 1) },
            cases,
        })
        .collect()
}

/// How many points a numeric column's percentiles are read at, evenly spaced from
/// its lowest value to its highest.
pub const PERCENTILE_POINTS: usize = 1001;

/// The observed value at each of `PERCENTILE_POINTS` evenly spaced ranks. Empty
/// when there are no values.
pub fn percentile_points(values: &[f64]) -> Vec<f64> {
    if values.is_empty() {
        return Vec::new();
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let last = (sorted.len() - 1) as f64;
    (0..PERCENTILE_POINTS)
        .map(|point| {
            let rank = point as f64 / (PERCENTILE_POINTS - 1) as f64 * last;
            sorted[rank.round() as usize]
        })
        .collect()
}

/// The finite values a numeric filter tests: one resolved value per case on a
/// case-scoped column, every event's otherwise.
pub fn numeric_values(
    df: DataFrame,
    column: &str,
    case_col: &str,
    resolution: Option<CaseResolution>,
) -> Result<Vec<f64>, String> {
    if df.column(column).is_err() {
        return Err(format!("Column \"{column}\" is not in this event log."));
    }
    let value = col(column).cast(DataType::Float64);
    let selected = match resolution {
        None => df.lazy().select([value.alias(column)]),
        Some(resolution) => df
            .lazy()
            .group_by([col(case_col)])
            .agg([resolved_value(value, resolution).alias(column)]),
    }
    .collect()
    .map_err(|e| e.to_string())?;
    Ok(selected
        .column(column)
        .map_err(|e| e.to_string())?
        .f64()
        .map_err(|e| e.to_string())?
        .iter()
        .flatten()
        .filter(|v| v.is_finite())
        .collect())
}

/// Distinct values of a column, alphabetical.
///
/// `endpoint` narrows the picker to what an endpoint filter can match: only the
/// activities cases begin (or end) with. `resolution` does the same for an
/// attribute filter on a case-scoped column: only the values cases resolve to.
pub fn count_values(
    df: DataFrame,
    column: &str,
    case_col: &str,
    endpoint: Option<Endpoint>,
    resolution: Option<CaseResolution>,
    limit: usize,
) -> Result<DistinctValues, String> {
    if df.column(column).is_err() {
        return Err(format!("Column \"{column}\" is not in this event log."));
    }

    // One row per case, so a value only counts here when some case actually
    // starts/ends with it or resolves to it.
    let pick = match (endpoint, resolution) {
        (Some(Endpoint::Start), _) => Some(col(column).first()),
        (Some(Endpoint::End), _) => Some(col(column).last()),
        (None, Some(resolution)) => Some(resolved_value(col(column), resolution)),
        (None, None) => None,
    };
    let base = match pick {
        None => df.lazy(),
        Some(pick) => df
            .lazy()
            .group_by([col(case_col)])
            .agg([pick.alias(column)]),
    };

    let distinct = base
        .select([col(column)])
        .unique(None, UniqueKeepStrategy::First)
        .sort([column], SortMultipleOptions::default())
        .collect()
        .map_err(|e| e.to_string())?;

    let total = distinct.height();
    let page = distinct.head(Some(limit));
    let value_column = page.column(column).map_err(|e| e.to_string())?;

    Ok(DistinctValues {
        values: (0..page.height())
            .filter_map(|i| {
                // Nulls are not selectable values.
                let value = cell_to_string(value_column, i);
                if value.is_empty() {
                    return None;
                }
                Some(value)
            })
            .collect(),
        truncated: total > limit,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// case 1: A → B    case 2: A → C    case 3: B
    fn log() -> DataFrame {
        DataFrame::new(
            5,
            vec![
                Column::new("case".into(), ["1", "1", "2", "2", "3"]),
                Column::new("act".into(), ["A", "B", "A", "C", "B"]),
            ],
        )
        .unwrap()
    }

    fn values(endpoint: Option<Endpoint>) -> Vec<String> {
        let mut out = count_values(log(), "act", "case", endpoint, None, 100)
            .unwrap()
            .values;
        out.sort();
        out
    }

    #[test]
    fn histogram_bins_cover_the_whole_range_and_count_every_case() {
        let durations = [0, 50, 100, 999, 1000];
        let bins = histogram(&durations);
        assert_eq!(bins.len(), DURATION_BINS);
        assert_eq!(bins[0].start_ms, 0.0);
        assert_eq!(bins[DURATION_BINS - 1].end_ms, 1000.0);
        // The longest case lands in the last bin, alongside the 999 that shares it.
        assert_eq!(bins.iter().map(|b| b.cases).sum::<i64>(), 5);
        assert_eq!(bins[DURATION_BINS - 1].cases, 2);
    }

    #[test]
    fn percentile_points_run_from_the_lowest_value_to_the_highest() {
        let values: Vec<f64> = (0..=1000).rev().map(f64::from).collect();
        let points = percentile_points(&values);
        assert_eq!(points.len(), PERCENTILE_POINTS);
        assert_eq!(points[0], 0.0);
        assert_eq!(points[500], 500.0);
        assert_eq!(points[PERCENTILE_POINTS - 1], 1000.0);
    }

    #[test]
    fn percentile_points_hold_only_observed_values_on_a_skewed_column() {
        let mut values = vec![1.0; 90];
        values.extend([20.0, 4351.0]);
        let points = percentile_points(&values);
        assert_eq!(points[0], 1.0);
        assert_eq!(points[900], 1.0);
        assert_eq!(points[PERCENTILE_POINTS - 1], 4351.0);
        assert!(points.iter().all(|p| [1.0, 20.0, 4351.0].contains(p)));
    }

    #[test]
    fn percentile_points_of_one_value_repeat_it_and_of_none_are_empty() {
        assert!(percentile_points(&[7.0]).iter().all(|p| *p == 7.0));
        assert!(percentile_points(&[]).is_empty());
    }

    fn amounts() -> DataFrame {
        DataFrame::new(
            4,
            vec![
                Column::new("case".into(), ["1", "1", "2", "3"]),
                Column::new("amount".into(), [Some(10i64), Some(30), Some(20), None]),
            ],
        )
        .unwrap()
    }

    #[test]
    fn numeric_values_read_every_event_on_an_event_column() {
        let mut values = numeric_values(amounts(), "amount", "case", None).unwrap();
        values.sort_by(f64::total_cmp);
        assert_eq!(values, [10.0, 20.0, 30.0]);
    }

    #[test]
    fn numeric_values_read_one_resolved_value_per_case_on_a_case_column() {
        let sorted = |resolution| {
            let mut values = numeric_values(amounts(), "amount", "case", Some(resolution)).unwrap();
            values.sort_by(f64::total_cmp);
            values
        };
        assert_eq!(sorted(CaseResolution::First), [10.0, 20.0]);
        assert_eq!(sorted(CaseResolution::Last), [20.0, 30.0]);
    }

    #[test]
    fn numeric_values_name_a_missing_column() {
        assert!(numeric_values(amounts(), "nope", "case", None)
            .unwrap_err()
            .contains("nope"));
    }

    #[test]
    fn a_single_shared_duration_yields_one_bin_rather_than_a_zero_width_split() {
        assert_eq!(
            histogram(&[7, 7, 7]),
            [DurationBin {
                start_ms: 7.0,
                end_ms: 8.0,
                cases: 3
            }]
        );
        assert!(histogram(&[]).is_empty());
    }

    #[test]
    fn daily_load_counts_a_case_on_every_day_it_is_open() {
        // One case spanning days 0–2, one on day 1 only.
        let load = daily_load(&[(0, 2 * DAY_MS), (DAY_MS, DAY_MS + 5)]);
        assert_eq!(
            load.iter().map(|d| (d.day_ms, d.cases)).collect::<Vec<_>>(),
            [(0, 1), (DAY_MS, 2), (2 * DAY_MS, 1)]
        );
        assert!(daily_load(&[]).is_empty());
    }

    #[test]
    fn endpoint_narrows_to_activities_cases_actually_begin_and_end_with() {
        // Unconstrained, every activity is offered.
        assert_eq!(values(None), ["A", "B", "C"]);
        // C never starts a case; A never ends one. Case 3 is one event long, so
        // its B is offered on both sides.
        assert_eq!(values(Some(Endpoint::Start)), ["A", "B"]);
        assert_eq!(values(Some(Endpoint::End)), ["B", "C"]);
    }

    #[test]
    fn a_case_column_offers_only_the_values_cases_resolve_to() {
        let offered = |resolution| {
            let mut out = count_values(log(), "act", "case", None, Some(resolution), 100)
                .unwrap()
                .values;
            out.sort();
            out
        };
        assert_eq!(offered(CaseResolution::First), ["A", "B"]);
        assert_eq!(offered(CaseResolution::Last), ["B", "C"]);
    }
}
