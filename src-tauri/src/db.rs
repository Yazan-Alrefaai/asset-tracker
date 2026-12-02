//! Local SQLite database.
//!
//! The app's data lives in one SQLite file inside the OS app-data folder
//! (macOS: ~/Library/Application Support/<identifier>/, Windows: %APPDATA%\<identifier>\),
//! never inside the project folder. The frontend sends SQL with `?` placeholders;
//! all queries run on one connection behind a mutex, and `db_batch` runs in a transaction.

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

const DB_FILE: &str = "asset-tracker.db";
const BACKUP_DIR: &str = "backups";

pub struct DbState {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl DbState {
    /// Raw JSON value of a saved setting (None before the first run created the table).
    pub fn setting(&self, key: &str) -> Option<String> {
        let conn = self.conn.lock().ok()?;
        conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get::<_, String>(0))
            .ok()
    }
}

pub fn open(app: &AppHandle) -> Result<DbState, Box<dyn std::error::Error>> {
    // ASSET_TRACKER_DATA_DIR lets developers test with a throw-away database.
    let dir = match std::env::var_os("ASSET_TRACKER_DATA_DIR") {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => app.path().app_data_dir()?,
    };
    std::fs::create_dir_all(&dir)?;
    let path = dir.join(DB_FILE);
    let conn = Connection::open(&path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))?;
    conn.pragma_update(None, "foreign_keys", true)?;
    Ok(DbState {
        conn: Mutex::new(conn),
        path,
    })
}

fn to_sql(v: &Value) -> Result<SqlValue, String> {
    Ok(match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                return Err(format!("unsupported number: {n}"));
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        Value::Array(_) | Value::Object(_) => {
            return Err("arrays and objects cannot be SQL parameters".into())
        }
    })
}

fn to_json(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(_) => Value::Null,
    }
}

fn params(values: &[Value]) -> Result<Vec<SqlValue>, String> {
    values.iter().map(to_sql).collect()
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Deserialize)]
pub struct Statement {
    sql: String,
    #[serde(default)]
    params: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecResult {
    rows_affected: usize,
    last_insert_id: i64,
}

#[tauri::command]
pub fn db_execute(
    state: State<'_, DbState>,
    sql: String,
    params: Option<Vec<Value>>,
) -> Result<ExecResult, String> {
    let conn = state.conn.lock().map_err(err)?;
    let p = self::params(&params.unwrap_or_default())?;
    let rows_affected = conn.execute(&sql, params_from_iter(p)).map_err(err)?;
    Ok(ExecResult {
        rows_affected,
        last_insert_id: conn.last_insert_rowid(),
    })
}

#[tauri::command]
pub fn db_select(
    state: State<'_, DbState>,
    sql: String,
    params: Option<Vec<Value>>,
) -> Result<Vec<Map<String, Value>>, String> {
    let conn = state.conn.lock().map_err(err)?;
    select(&conn, &sql, &params.unwrap_or_default())
}

/// Rows as JSON objects keyed by column name.
fn select(conn: &Connection, sql: &str, values: &[Value]) -> Result<Vec<Map<String, Value>>, String> {
    let p = params(values)?;
    let mut stmt = conn.prepare(sql).map_err(err)?;
    let columns: Vec<String> = stmt.column_names().map(|c| c.to_string()).collect();
    let mut rows = stmt.query(params_from_iter(p)).map_err(err)?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(err)? {
        let mut obj = Map::with_capacity(columns.len());
        for (i, name) in columns.iter().enumerate() {
            obj.insert(name.clone(), to_json(row.get_ref(i).map_err(err)?));
        }
        out.push(obj);
    }
    Ok(out)
}

/// Runs all statements in one transaction: either all succeed or nothing changes.
#[tauri::command]
pub fn db_batch(state: State<'_, DbState>, statements: Vec<Statement>) -> Result<(), String> {
    let mut conn = state.conn.lock().map_err(err)?;
    run_batch(&mut conn, &statements)
}

fn run_batch(conn: &mut Connection, statements: &[Statement]) -> Result<(), String> {
    let tx = conn.transaction().map_err(err)?;
    for s in statements {
        let p = params(&s.params)?;
        tx.execute(&s.sql, params_from_iter(p))
            .map_err(|e| format!("{e} (in: {})", s.sql))?;
    }
    // Dropping `tx` without commit (on any error above) rolls everything back.
    tx.commit().map_err(err)
}

fn backups_dir(state: &DbState) -> PathBuf {
    state
        .path
        .parent()
        .map(|p| p.join(BACKUP_DIR))
        .unwrap_or_else(|| PathBuf::from(BACKUP_DIR))
}

/// Backup names may only contain letters, digits, "-" and "_" (no paths, no "..").
fn valid_backup_stamp(stamp: &str) -> bool {
    !stamp.is_empty() && stamp.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Oldest backups to delete so that only the newest `keep` remain (names sort by date).
fn backups_to_remove(sorted_names: &[String], keep: usize) -> &[String] {
    let keep = keep.max(1);
    if sorted_names.len() > keep {
        &sorted_names[..sorted_names.len() - keep]
    } else {
        &[]
    }
}

fn list_backups(dir: &PathBuf) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.starts_with("asset-tracker-") && n.ends_with(".db"))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

/// Copies the database to backups/asset-tracker-<stamp>.db and keeps only the newest `keep` files.
#[tauri::command]
pub fn db_backup(
    state: State<'_, DbState>,
    stamp: String,
    keep: Option<usize>,
) -> Result<String, String> {
    if !valid_backup_stamp(&stamp) {
        return Err("invalid backup name".into());
    }
    let dir = backups_dir(&state);
    std::fs::create_dir_all(&dir).map_err(err)?;
    let target = dir.join(format!("asset-tracker-{stamp}.db"));
    if target.exists() {
        std::fs::remove_file(&target).map_err(err)?;
    }
    {
        let conn = state.conn.lock().map_err(err)?;
        conn.execute("VACUUM INTO ?1", [target.to_string_lossy().into_owned()])
            .map_err(err)?;
    }
    let names = list_backups(&dir);
    for old in backups_to_remove(&names, keep.unwrap_or(14)) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    Ok(target.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    path: String,
    size_bytes: u64,
    backups_dir: String,
    backups: Vec<String>,
}

#[tauri::command]
pub fn db_info(state: State<'_, DbState>) -> Result<DbInfo, String> {
    let dir = backups_dir(&state);
    Ok(DbInfo {
        path: state.path.to_string_lossy().into_owned(),
        size_bytes: std::fs::metadata(&state.path).map(|m| m.len()).unwrap_or(0),
        backups_dir: dir.to_string_lossy().into_owned(),
        backups: list_backups(&dir),
    })
}

/// Opens the folder that holds the database in Finder / Explorer.
#[tauri::command]
pub fn open_data_folder(state: State<'_, DbState>) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(&state.path).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL, amount REAL, n INTEGER)")
            .unwrap();
        conn
    }

    fn stmt(sql: &str, params: Value) -> Statement {
        Statement {
            sql: sql.into(),
            params: params.as_array().cloned().unwrap_or_default(),
        }
    }

    #[test]
    fn json_values_become_sql_values() {
        assert_eq!(to_sql(&json!(null)).unwrap(), SqlValue::Null);
        assert_eq!(to_sql(&json!(true)).unwrap(), SqlValue::Integer(1));
        assert_eq!(to_sql(&json!(42)).unwrap(), SqlValue::Integer(42));
        assert_eq!(to_sql(&json!(152.75)).unwrap(), SqlValue::Real(152.75));
        assert_eq!(to_sql(&json!("ذهب")).unwrap(), SqlValue::Text("ذهب".into()));
        assert!(to_sql(&json!([1, 2])).is_err());
        assert!(to_sql(&json!({ "a": 1 })).is_err());
    }

    #[test]
    fn rows_come_back_as_json_with_column_names() {
        let mut conn = mem();
        run_batch(
            &mut conn,
            &[stmt("INSERT INTO t (name, amount, n) VALUES (?, ?, ?)", json!(["خاتم", 15550.5, 3]))],
        )
        .unwrap();
        let rows = select(&conn, "SELECT id, name, amount, n, NULL AS missing FROM t WHERE n = ?", &[json!(3)]).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(Value::Object(rows[0].clone()), json!({ "id": 1, "name": "خاتم", "amount": 15550.5, "n": 3, "missing": null }));
    }

    #[test]
    fn a_failing_batch_changes_nothing() {
        let mut conn = mem();
        let result = run_batch(
            &mut conn,
            &[
                stmt("INSERT INTO t (name) VALUES (?)", json!(["first"])),
                stmt("INSERT INTO t (name) VALUES (?)", json!([null])), // NOT NULL fails
            ],
        );
        let message = result.unwrap_err();
        assert!(message.contains("NOT NULL"), "{message}");
        assert!(message.contains("INSERT INTO t"), "the failing SQL is named: {message}");
        assert!(select(&conn, "SELECT * FROM t", &[]).unwrap().is_empty());
    }

    #[test]
    fn a_good_batch_saves_everything() {
        let mut conn = mem();
        run_batch(
            &mut conn,
            &[
                stmt("INSERT INTO t (name) VALUES (?)", json!(["a"])),
                stmt("INSERT INTO t (name) VALUES (?)", json!(["b"])),
                stmt("UPDATE t SET n = 7 WHERE name = ?", json!(["b"])),
            ],
        )
        .unwrap();
        let rows = select(&conn, "SELECT name, n FROM t ORDER BY id", &[]).unwrap();
        assert_eq!(Value::Array(rows.into_iter().map(Value::Object).collect()), json!([{ "name": "a", "n": null }, { "name": "b", "n": 7 }]));
    }

    #[test]
    fn non_finite_numbers_and_blobs_read_as_null() {
        assert_eq!(to_json(ValueRef::Real(f64::NAN)), Value::Null);
        assert_eq!(to_json(ValueRef::Blob(&[1, 2, 3])), Value::Null);
    }

    #[test]
    fn backup_names_cannot_escape_the_folder() {
        assert!(valid_backup_stamp("2026-12-02"));
        assert!(valid_backup_stamp("manual_1"));
        assert!(valid_backup_stamp("2026-12-02-before-v6")); // safety copy before an upgrade
        assert!(!valid_backup_stamp(""));
        assert!(!valid_backup_stamp("../../etc/passwd"));
        assert!(!valid_backup_stamp("a/b"));
        assert!(!valid_backup_stamp("a b"));
        assert!(!valid_backup_stamp("نسخة"));
    }

    #[test]
    fn only_the_newest_backups_are_kept() {
        let names: Vec<String> = (1..=16).map(|d| format!("asset-tracker-2026-11-{d:02}.db")).collect();
        let old = backups_to_remove(&names, 14);
        assert_eq!(old, &names[..2]);
        assert!(backups_to_remove(&names[..3], 14).is_empty());
        // "keep 0" still keeps one
        assert_eq!(backups_to_remove(&names[..3], 0).len(), 2);
        // A safety copy made before an upgrade sorts with that day's copies, so it is cleaned up in turn.
        let mut mixed = vec![
            "asset-tracker-2026-12-01.db".to_string(),
            "asset-tracker-2026-12-02-before-v6.db".to_string(),
            "asset-tracker-2026-12-02.db".to_string(),
            "asset-tracker-2026-12-03.db".to_string(),
        ];
        mixed.sort();
        assert_eq!(backups_to_remove(&mixed, 2), &["asset-tracker-2026-12-01.db".to_string(), "asset-tracker-2026-12-02-before-v6.db".to_string()]);
    }

    #[test]
    fn backup_list_ignores_other_files() {
        let dir = std::env::temp_dir().join(format!("asset-tracker-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for f in ["asset-tracker-2026-11-02.db", "asset-tracker-2026-11-01.db", "notes.txt", "other.db"] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        assert_eq!(list_backups(&dir), vec!["asset-tracker-2026-11-01.db", "asset-tracker-2026-11-02.db"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
