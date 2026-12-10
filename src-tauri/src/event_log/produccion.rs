//! The production log from the Process Mining course (Examen 2024), read from
//! the path in `PRODIFF_PRODUCCION`: 703 cases, a start and a complete
//! timestamp per event, and rework loops. The regression tests built on it pin
//! each time metric to the figures Disco and pm4py give for it.

use super::importer::read_as_imported;
use crate::analysis::GroupLog;
use crate::column_mapping::ColumnMapping;
use polars::prelude::*;

const CASE: &str = "ID Caso";
const ACTIVITY: &str = "Actividad";
const PIECE: &str = "Tipo de Pieza";
const REJECTED: &str = "Cantidad Rechazada";

pub const MINUTE_MS: f64 = 60_000.0;

/// `days`, `hours` and `minutes` in milliseconds.
pub fn dhm(days: i64, hours: i64, minutes: i64) -> f64 {
    ((days * 24 + hours) * 60 + minutes) as f64 * MINUTE_MS
}

/// Fails unless `actual` is within a minute of `expected`, both in milliseconds.
pub fn assert_minute(what: &str, actual: f64, expected: f64) {
    assert!(
        (actual - expected).abs() <= MINUTE_MS,
        "{what}: got {:.2} min, expected {:.2} min",
        actual / MINUTE_MS,
        expected / MINUTE_MS,
    );
}

pub fn mapping(with_start: bool) -> Vec<ColumnMapping> {
    let start = if with_start {
        r#"{"name":"Inicio","role":"start_timestamp","type":"datetime","scope":"event","timestampFormat":"YYYY-MM-DD HH:mm:ss"},"#
    } else {
        ""
    };
    serde_json::from_str(&format!(
        r#"[
          {{"name":"ID Caso","role":"case_id","type":"string","scope":"case","caseResolution":"constant"}},
          {{"name":"Actividad","role":"activity_name","type":"string","scope":"event"}},
          {start}
          {{"name":"Fin","role":"complete_timestamp","type":"datetime","scope":"event","timestampFormat":"YYYY-MM-DD HH:mm:ss"}},
          {{"name":"Ejecutor","role":"other","type":"string","scope":"event"}},
          {{"name":"Tipo de Pieza","role":"other","type":"integer","scope":"event"}},
          {{"name":"Cantidad Orden","role":"other","type":"integer","scope":"event"}},
          {{"name":"Cantidad Ciclo","role":"other","type":"integer","scope":"event"}},
          {{"name":"Cantidad Rechazada","role":"other","type":"integer","scope":"event"}}
        ]"#
    ))
    .unwrap()
}

/// The whole log as an import writes it, with or without `Inicio` mapped.
pub fn log(with_start: bool) -> DataFrame {
    let source = std::env::var("PRODIFF_PRODUCCION").unwrap();
    read_as_imported(&source, &mapping(with_start)).unwrap()
}

/// The cases of `df` for which `predicate`, an aggregation over a case's
/// events, holds, every event kept in order.
fn cases_where(df: &DataFrame, predicate: Expr) -> DataFrame {
    df.clone()
        .lazy()
        .filter(predicate.over([col(CASE)]).unwrap())
        .collect()
        .unwrap()
}

/// The cases ending in "Chequear calidad" or "Empaquetar": 700 of 703.
pub fn ended(df: &DataFrame) -> DataFrame {
    let last = col(ACTIVITY).last();
    cases_where(
        df,
        last.clone()
            .eq(lit("Chequear calidad"))
            .or(last.eq(lit("Empaquetar"))),
    )
}

/// The cases of `df` with or without a rejected piece at some event.
pub fn rejected(df: &DataFrame, any: bool) -> DataFrame {
    let some = col(REJECTED).max().gt(lit(0));
    cases_where(df, if any { some } else { some.not() })
}

/// The cases of `df` making piece type `piece`.
pub fn piece(df: &DataFrame, piece: i64) -> DataFrame {
    cases_where(df, col(PIECE).first().eq(lit(piece)))
}

pub fn group(id: &str, df: DataFrame) -> GroupLog {
    GroupLog {
        id: id.to_string(),
        df,
    }
}
