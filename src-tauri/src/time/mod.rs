// Minimal UTC calendar math for formatting Polars millisecond timestamps as
// ISO 8601 strings, without pulling in chrono for one field.

pub(crate) fn millis_to_iso(millis: i64) -> String {
    let secs = millis.div_euclid(1000);
    let (y, m, d) = civil_from_days(secs.div_euclid(86400));
    let day_secs = secs.rem_euclid(86400);
    let hh = day_secs / 3600;
    let mm = (day_secs % 3600) / 60;
    let ss = day_secs % 60;
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

// Howard Hinnant's civil_from_days algorithm (days since epoch -> y/m/d).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// A timestamp column as epoch milliseconds, Int64.
pub(crate) fn millis_expr(column: &str) -> polars::prelude::Expr {
    use polars::prelude::*;
    col(column)
        .cast(DataType::Datetime(TimeUnit::Milliseconds, None))
        .cast(DataType::Int64)
}

/// A case's first and last instant in epoch milliseconds, as aggregations over
/// its events inside a `group_by` on the case id: the earliest start and the
/// latest completion. Without a start timestamp, and for an event whose start
/// is empty, the completion stands in for the start.
pub(crate) fn case_bounds_exprs(
    start: Option<&str>,
    complete: &str,
) -> (polars::prelude::Expr, polars::prelude::Expr) {
    let end = millis_expr(complete);
    let begin = match start {
        Some(start) => millis_expr(start).fill_null(end.clone()),
        None => end.clone(),
    };
    (begin.min(), end.max())
}

/// A case's duration in milliseconds, Int64, as an aggregation over its
/// events: its latest completion minus its earliest start. See
/// `case_bounds_exprs`.
pub(crate) fn case_duration_expr(start: Option<&str>, complete: &str) -> polars::prelude::Expr {
    let (begin, end) = case_bounds_exprs(start, complete);
    end - begin
}

/// `case_duration_expr` over one case's events given as `(start, complete)`
/// milliseconds. `None` when no event carries a timestamp.
pub(crate) fn case_duration(
    events: impl IntoIterator<Item = (Option<f64>, Option<f64>)>,
) -> Option<f64> {
    let (begin, end) = events.into_iter().fold(
        (f64::INFINITY, f64::NEG_INFINITY),
        |(begin, end), (start, complete)| {
            let begin = match start.or(complete) {
                Some(t) => begin.min(t),
                None => begin,
            };
            let end = match complete {
                Some(t) => end.max(t),
                None => end,
            };
            (begin, end)
        },
    );
    (begin.is_finite() && end.is_finite()).then_some(end - begin)
}

/// A Polars Datetime column in milliseconds, for test fixtures.
#[cfg(test)]
pub(crate) fn datetime_column(name: &str, millis: Vec<i64>) -> polars::prelude::Column {
    use polars::prelude::*;
    Column::new(name.into(), millis)
        .cast(&DataType::Datetime(TimeUnit::Milliseconds, None))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use polars::prelude::*;

    /// Two cases: "a" runs 0 to 10 then 20 to 30 seconds, "b" one event with an
    /// empty start completing at 50.
    fn log() -> DataFrame {
        DataFrame::new(
            3,
            vec![
                Column::new("case".into(), ["a", "a", "b"]),
                datetime_column("start", vec![0, 20_000, 0]),
                datetime_column("end", vec![10_000, 30_000, 50_000]),
            ],
        )
        .unwrap()
        .lazy()
        .with_column(
            when(col("case").eq(lit("b")))
                .then(lit(NULL).cast(DataType::Datetime(TimeUnit::Milliseconds, None)))
                .otherwise(col("start"))
                .alias("start"),
        )
        .collect()
        .unwrap()
    }

    fn durations(start: Option<&str>) -> Vec<(String, i64)> {
        let df = log()
            .lazy()
            .group_by([col("case")])
            .agg([case_duration_expr(start, "end").alias("d")])
            .sort(["case"], Default::default())
            .collect()
            .unwrap();
        let cases = df.column("case").unwrap().str().unwrap();
        let spans = df.column("d").unwrap().i64().unwrap();
        cases
            .iter()
            .zip(spans.iter())
            .map(|(case, d)| (case.unwrap().to_string(), d.unwrap()))
            .collect()
    }

    #[test]
    fn a_case_runs_from_its_first_start_to_its_last_completion() {
        assert_eq!(
            durations(Some("start")),
            [("a".to_string(), 30_000), ("b".to_string(), 0)]
        );
    }

    #[test]
    fn without_a_start_a_case_runs_from_its_first_completion() {
        assert_eq!(
            durations(None),
            [("a".to_string(), 20_000), ("b".to_string(), 0)]
        );
    }

    #[test]
    fn the_row_wise_duration_agrees_with_the_expression() {
        let a = [
            (Some(0.0), Some(10_000.0)),
            (Some(20_000.0), Some(30_000.0)),
        ];
        assert_eq!(case_duration(a), Some(30_000.0));
        assert_eq!(
            case_duration(a.map(|(_, complete)| (None, complete))),
            Some(20_000.0)
        );
        assert_eq!(case_duration([(None, Some(50_000.0))]), Some(0.0));
        assert_eq!(case_duration([(None, None)]), None);
    }
}
