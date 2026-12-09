//! Local SQLite database.
//!
//! The app's data lives in one SQLite file inside the OS app-data folder
//! (macOS: ~/Library/Application Support/<identifier>/, Windows: %APPDATA%\<identifier>\),
//! never inside the project folder. The frontend sends SQL with `?` placeholders;
//! all queries run on one connection behind a mutex, and `db_batch` runs in a transaction.

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::backup::Backup;
use rusqlite::{params_from_iter, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use std::path::{Path, PathBuf};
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
    /// The folder the database lives in (the app's data folder, or ASSET_TRACKER_DATA_DIR).
    pub fn dir(&self) -> PathBuf {
        self.path.parent().map(Path::to_path_buf).unwrap_or_default()
    }

    /// Raw JSON value of a saved setting (None before the first run created the table).
    pub fn setting(&self, key: &str) -> Option<String> {
        let conn = self.conn.lock().ok()?;
        conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get::<_, String>(0))
            .ok()
    }

    /// Saves a setting's raw JSON value, as the frontend's setSetting does.
    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(err)?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [key, value],
        )
        .map(|_| ())
        .map_err(err)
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
    let conn = open_connection(&path)?;
    Ok(DbState {
        conn: Mutex::new(conn),
        path,
    })
}

/// The app's connection settings: WAL journal (safe with several readers) and foreign keys on.
fn open_connection(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    apply_pragmas(&conn)?;
    Ok(conn)
}

fn apply_pragmas(conn: &Connection) -> rusqlite::Result<()> {
    conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))?;
    conn.pragma_update(None, "foreign_keys", true)
}

/// `file:` URI for SQLite, with every byte that is not plainly safe percent-encoded
/// (spaces in "Application Support", Arabic folder names, Windows drive paths).
fn file_uri(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    let mut out = String::from("file:");
    if !s.starts_with('/') {
        out.push('/');
    }
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' | b':' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Opens a backup only for reading, as an unchanging file: SQLite creates no -shm/-wal files next to it.
fn open_snapshot(path: &Path) -> rusqlite::Result<Connection> {
    Connection::open_with_flags(
        format!("{}?immutable=1", file_uri(path)),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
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

/// One SELECT or WITH query, or a pragma being read ("PRAGMA user_version"), never one being set.
/// Checked on the text, before SQLite compiles anything: some pragmas (query_only, foreign_keys…)
/// take effect while they are compiled, and rusqlite also compiles what follows a ";" to see
/// whether there is a second statement.
fn is_plain_read(sql: &str) -> bool {
    let sql = sql.trim();
    let sql = sql.strip_suffix(';').unwrap_or(sql);
    if sql.contains(';') {
        return false;
    }
    let word_end = sql
        .find(|c: char| !c.is_ascii_alphabetic())
        .unwrap_or(sql.len());
    let (word, rest) = sql.split_at(word_end);
    if word.eq_ignore_ascii_case("select") || word.eq_ignore_ascii_case("with") {
        return true;
    }
    // "PRAGMA name" or "PRAGMA schema.name": no "= value" and no "(value)".
    let name = rest.trim();
    word.eq_ignore_ascii_case("pragma")
        && rest.starts_with(char::is_whitespace)
        && name.split('.').count() <= 2
        && name.split('.').all(|part| {
            !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
}

/// Rows as JSON objects keyed by column name. Only for statements that read: `db_select` is the one
/// database command widget windows may call, so it must never change anything.
fn select(conn: &Connection, sql: &str, values: &[Value]) -> Result<Vec<Map<String, Value>>, String> {
    if !is_plain_read(sql) {
        return Err("only statements that read can be used here".into());
    }
    let p = params(values)?;
    let mut stmt = conn.prepare(sql).map_err(err)?;
    // SQLite counts BEGIN, SAVEPOINT, ATTACH and DETACH as read-only too; unlike a read, they return no columns.
    if !stmt.readonly() || stmt.column_count() == 0 {
        return Err("only statements that read can be used here".into());
    }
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

/// The "-2", "-3"… the app adds to a name already taken (`unused_stamp` starts at 2, and a day never has
/// a thousand copies of one name). Any other number at the end, such as "-1" or a time ("-140509"), is part
/// of a name the user gave.
fn is_copy_number(s: &str) -> bool {
    (1..=3).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) && !s.starts_with('0') && s != "1"
}

/// True for the names the app gives its own copies: DATE (daily), DATE-manual, DATE-HHMMSS-before-restore
/// and DATE-before-vN, each maybe with the "-2", "-3"… of a name already taken. Any other name is a copy
/// the user made in the folder ("… copy", "…-before-new-mac"), which the clean-up must never delete.
fn made_by_app(name: &str) -> bool {
    let Some(stamp) = name.strip_prefix("asset-tracker-").and_then(|s| s.strip_suffix(".db")) else {
        return false;
    };
    let number = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let digits = |s: &str, n: usize| s.len() == n && number(s);
    let parts: Vec<&str> = stamp.split('-').collect();
    let (date, mut rest) = parts.split_at(parts.len().min(3));
    if !matches!(date, [y, m, d] if digits(y, 4) && digits(m, 2) && digits(d, 2)) {
        return false;
    }
    // Without the "-2", "-3"… of a name already taken.
    if let Some((n, head)) = rest.split_last() {
        if is_copy_number(n) {
            rest = head;
        }
    }
    match rest {
        [] | ["manual"] => true,
        [hms, "before", "restore"] => digits(hms, 6),
        ["before", v] => v.strip_prefix('v').is_some_and(number),
        _ => false,
    }
}

/// Backups to delete so that only the copies of the newest `keep_days` days remain. Every copy of a kept
/// day stays: "Back up now", restores and imports add copies, and must not push older days out.
/// Only the app's own copies count and are deleted: a copy the user made (see `made_by_app`) always stays.
fn backups_to_remove(sorted_names: &[String], keep_days: usize) -> Vec<String> {
    let ours: Vec<&String> = sorted_names.iter().filter(|name| made_by_app(name)).collect();
    let date = |name: &String| backup_kind(name).1;
    let mut days: Vec<String> = ours.iter().map(|name| date(name)).collect();
    days.sort();
    days.dedup();
    let keep = keep_days.max(1);
    if days.len() <= keep {
        return Vec::new();
    }
    let oldest_kept = &days[days.len() - keep];
    ours.into_iter().filter(|name| date(name) < *oldest_kept).cloned().collect()
}

fn list_backups(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.starts_with("asset-tracker-") && n.ends_with(".db"))
                .collect()
        })
        .unwrap_or_default();
    // By name without ".db", so a day's copy sorts before its "-2" (made later), and dates stay in order.
    names.sort_by(|a, b| a.trim_end_matches(".db").cmp(b.trim_end_matches(".db")));
    names
}

/// Writes backups/asset-tracker-<stamp>.db and returns the file name. Never replaces a backup: a name
/// already taken gets "-2", "-3"… (a copy must keep the data it was made with, e.g. today's daily copy
/// when, after a restore, another one is made the same day).
fn make_backup(conn: &Connection, dir: &Path, stamp: &str) -> Result<String, String> {
    if !valid_backup_stamp(stamp) {
        return Err("invalid backup name".into());
    }
    std::fs::create_dir_all(dir).map_err(err)?;
    let name = format!("asset-tracker-{}.db", unused_stamp(dir, stamp));
    conn.execute("VACUUM INTO ?1", [dir.join(&name).to_string_lossy().into_owned()])
        .map_err(err)?;
    Ok(name)
}

/// A stamp whose file does not exist yet ("…-2", "…-3" if needed), so a backup never replaces another.
fn unused_stamp(dir: &Path, stamp: &str) -> String {
    let mut candidate = stamp.to_string();
    let mut n = 2;
    while dir.join(format!("asset-tracker-{candidate}.db")).exists() {
        candidate = format!("{stamp}-{n}");
        n += 1;
    }
    candidate
}

fn prune_backups(dir: &Path, keep: usize) {
    let names = list_backups(dir);
    for old in &backups_to_remove(&names, keep) {
        let _ = std::fs::remove_file(dir.join(old));
    }
}

/// Copies the database to backups/asset-tracker-<stamp>.db and keeps the copies of the newest `keep` days.
#[tauri::command]
pub fn db_backup(
    state: State<'_, DbState>,
    stamp: String,
    keep: Option<usize>,
) -> Result<String, String> {
    let dir = backups_dir(&state);
    let name = {
        let conn = state.conn.lock().map_err(err)?;
        make_backup(&conn, &dir, &stamp)?
    };
    prune_backups(&dir, keep.unwrap_or(14));
    Ok(dir.join(name).to_string_lossy().into_owned())
}

/// Kind of backup, from its name: "daily", "before-upgrade", "before-restore", "manual" or "other".
fn backup_kind(name: &str) -> (&'static str, String) {
    let stamp = name.trim_start_matches("asset-tracker-").trim_end_matches(".db");
    let date = stamp.get(..10).filter(|d| d.len() == 10 && d.as_bytes()[4] == b'-' && d.as_bytes()[7] == b'-').unwrap_or("");
    // What follows the date, without the "-2", "-3"… of a second copy with the same name.
    let rest = stamp.get(date.len()..).unwrap_or("");
    let rest = match rest.rsplit_once('-') {
        Some((head, n)) if is_copy_number(n) && !date.is_empty() => head,
        _ => rest,
    };
    let kind = if !date.is_empty() && rest.is_empty() {
        "daily"
    } else if rest.contains("-before-restore") {
        "before-restore"
    } else if rest.contains("-before-v") {
        "before-upgrade"
    } else if rest.ends_with("-manual") {
        "manual"
    } else {
        "other"
    };
    (kind, date.to_string())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    name: String,
    kind: &'static str,
    date: String,
    size_bytes: u64,
    /// Schema version (the frontend refuses to restore one newer than the app knows).
    version: Option<i64>,
    assets: Option<i64>,
    transactions: Option<i64>,
    entries: Option<i64>,
}

fn describe_backup(dir: &Path, name: &str) -> BackupEntry {
    let path = dir.join(name);
    let (kind, date) = backup_kind(name);
    let db = open_snapshot(&path).ok();
    let count = |table: &str| -> Option<i64> {
        db.as_ref()?.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).ok()
    };
    BackupEntry {
        name: name.to_string(),
        kind,
        date,
        size_bytes: std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
        version: db.as_ref().and_then(|c| c.pragma_query_value(None, "user_version", |r| r.get(0)).ok()),
        assets: count("assets"),
        transactions: count("transactions"),
        entries: count("cashflows"),
    }
}

/// Backups, newest first, each with its kind, size, version and what it holds.
#[tauri::command]
pub fn db_backups(state: State<'_, DbState>) -> Vec<BackupEntry> {
    let dir = backups_dir(&state);
    let mut list: Vec<BackupEntry> = list_backups(&dir).iter().map(|n| describe_backup(&dir, n)).collect();
    list.reverse();
    list
}

/// Replaces the open database with a backup: only a name the app listed, never one newer than `latest`,
/// and only after a safety copy of the current data has been saved. Returns the safety copy's name.
fn restore_from(conn: &mut Connection, dir: &Path, name: &str, safety_stamp: &str, latest: i64) -> Result<String, String> {
    if !list_backups(dir).iter().any(|n| n == name) {
        return Err("unknown-backup".into());
    }
    let source = open_snapshot(&dir.join(name)).map_err(err)?;
    let is_ours: i64 = source
        .query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'portfolios'", [], |r| r.get(0))
        .map_err(|_| "not-a-backup".to_string())?;
    if is_ours == 0 {
        return Err("not-a-backup".into());
    }
    let version: i64 = source.pragma_query_value(None, "user_version", |r| r.get(0)).map_err(err)?;
    if version > latest {
        return Err("newer-version".into());
    }
    let safety = make_backup(conn, dir, safety_stamp).map_err(|e| format!("safety-copy-failed: {e}"))?;
    // When this computer last made its daily copy is not part of the data. Keep it, or the app would make
    // another "daily" copy of the restored (older) data right after the reload.
    let last_daily: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = 'lastBackupDate'", [], |r| r.get(0))
        .ok();
    Backup::new(&source, conn)
        .and_then(|b| b.run_to_completion(256, Duration::ZERO, None))
        .map_err(err)?;
    apply_pragmas(conn).map_err(err)?;
    if let Some(value) = last_daily {
        let _ = conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('lastBackupDate', ?1)", [value]);
    }
    Ok(safety)
}

#[tauri::command]
pub fn db_restore(
    state: State<'_, DbState>,
    name: String,
    stamp: String,
    latest: i64,
    keep: Option<usize>,
) -> Result<String, String> {
    let dir = backups_dir(&state);
    let safety = {
        let mut conn = state.conn.lock().map_err(err)?;
        restore_from(&mut conn, &dir, &name, &stamp, latest)?
    };
    // Old copies are removed only after the restore, never the one being restored.
    prune_backups(&dir, keep.unwrap_or(14));
    Ok(safety)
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
    fn select_only_reads() {
        let conn = mem();
        conn.execute("INSERT INTO t (name) VALUES ('kept')", [])
            .unwrap();
        let copy =
            std::env::temp_dir().join(format!("asset-tracker-select-{}.db", std::process::id()));
        let vacuum = format!("VACUUM INTO '{}'", copy.to_string_lossy());
        for sql in [
            "DELETE FROM t",
            "UPDATE t SET name = 'changed'",
            "INSERT INTO t (name) VALUES ('new') RETURNING id",
            "DROP TABLE t",
            vacuum.as_str(),
            "PRAGMA user_version = 9",
            "BEGIN",
            "ATTACH DATABASE ':memory:' AS other",
            "SELECT 1; DELETE FROM t",
        ] {
            assert!(select(&conn, sql, &[]).is_err(), "{sql}");
        }
        assert!(conn.is_autocommit(), "no transaction was left open");
        assert!(!copy.exists(), "no copy was written");
        let rows = select(&conn, "SELECT name FROM t", &[]).unwrap();
        assert_eq!(
            Value::Array(rows.into_iter().map(Value::Object).collect()),
            json!([{ "name": "kept" }])
        );
        // What the app reads: plain SELECTs and the schema version.
        assert_eq!(
            select(&conn, "PRAGMA user_version", &[]).unwrap()[0]["user_version"],
            json!(0)
        );
    }

    #[test]
    fn a_refused_statement_has_no_effect_either() {
        // SQLite applies some pragmas while it compiles them, so refusing them afterwards is too late.
        let conn = mem();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        for sql in [
            "PRAGMA query_only = 1",
            "PRAGMA foreign_keys = 0",
            "pragma foreign_keys(0)",
            "PRAGMA main.query_only = ON",
            "EXPLAIN PRAGMA query_only = 1",
            "/* note */ PRAGMA query_only = 1",
            "SELECT 1; PRAGMA query_only = 1",
        ] {
            assert!(select(&conn, sql, &[]).is_err(), "{sql}");
            let checked: i64 = conn
                .pragma_query_value(None, "foreign_keys", |r| r.get(0))
                .unwrap();
            assert_eq!(checked, 1, "foreign keys are still checked after {sql}");
            conn.execute("INSERT INTO t (name) VALUES ('still writable')", [])
                .unwrap_or_else(|e| panic!("cannot write after {sql}: {e}"));
        }
        // The reads the app sends still work, with or without a closing ";".
        for sql in [
            "SELECT count(*) AS n FROM t",
            "  select count(*) AS n FROM t;  ",
            "WITH x AS (SELECT count(*) AS n FROM t) SELECT n FROM x",
        ] {
            assert_eq!(select(&conn, sql, &[]).unwrap()[0]["n"], json!(7), "{sql}");
        }
        assert_eq!(
            select(&conn, "pragma main.user_version;", &[]).unwrap()[0]["user_version"],
            json!(0)
        );
    }

    #[test]
    fn a_setting_is_saved_and_then_replaced() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            .unwrap();
        let state = DbState {
            conn: Mutex::new(conn),
            path: PathBuf::new(),
        };
        state
            .set_setting("widget:widget-prices", r#"{"open":true}"#)
            .unwrap();
        state
            .set_setting("widget:widget-prices", r#"{"open":false}"#)
            .unwrap();
        assert_eq!(
            state.setting("widget:widget-prices").as_deref(),
            Some(r#"{"open":false}"#)
        );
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
        // "keep 0" still keeps one day
        assert_eq!(backups_to_remove(&names[..3], 0).len(), 2);
        // A safety copy made before an upgrade sorts with that day's copies, so it is cleaned up in turn.
        let mut mixed = vec![
            "asset-tracker-2026-12-01.db".to_string(),
            "asset-tracker-2026-12-02-before-v6.db".to_string(),
            "asset-tracker-2026-12-02.db".to_string(),
            "asset-tracker-2026-12-03.db".to_string(),
        ];
        mixed.sort();
        assert_eq!(backups_to_remove(&mixed, 2), &["asset-tracker-2026-12-01.db".to_string()]);
    }

    #[test]
    fn a_busy_day_does_not_push_older_days_out() {
        // 13 earlier daily copies, then a day with many copies (by hand, restores, an update).
        let mut names: Vec<String> = (1..=13).map(|d| format!("asset-tracker-2026-11-{d:02}.db")).collect();
        names.extend((0..20).map(|i| format!("asset-tracker-2026-12-03-{:06}-before-restore.db", 140000 + i)));
        names.extend(["asset-tracker-2026-12-03.db", "asset-tracker-2026-12-03-manual.db", "asset-tracker-2026-12-03-manual-2.db"].map(String::from));
        names.push("asset-tracker-my-own-copy.db".to_string()); // not made by the app: never deleted
        assert!(backups_to_remove(&names, 14).is_empty());
        // A 15th day removes only the oldest day.
        names.push("asset-tracker-2026-12-04.db".to_string());
        assert_eq!(backups_to_remove(&names, 14), vec!["asset-tracker-2026-11-01.db".to_string()]);
    }

    #[test]
    fn copies_the_user_made_in_the_backups_folder_are_never_deleted() {
        // 14 daily copies, and two copies of the first day the user made to keep it.
        let mut names: Vec<String> = (1..=14).map(|d| format!("asset-tracker-2026-11-{d:02}.db")).collect();
        names.push("asset-tracker-2026-11-01 copy.db".to_string()); // Finder "Duplicate"
        names.push("asset-tracker-2026-11-01-before-new-mac.db".to_string()); // named by the user
        names.sort();
        // 14 days of the app's copies: nothing to remove (the user's copies do not count as days).
        assert!(backups_to_remove(&names, 14).is_empty());
        // A 15th day removes only the app's own copy of the oldest day.
        names.push("asset-tracker-2026-11-15.db".to_string());
        assert_eq!(backups_to_remove(&names, 14), vec!["asset-tracker-2026-11-01.db".to_string()]);
    }

    #[test]
    fn a_copy_the_user_named_with_a_time_or_a_number_is_never_deleted() {
        let mut names: Vec<String> = (1..=15).map(|d| format!("asset-tracker-2026-11-{d:02}.db")).collect();
        names.push("asset-tracker-2026-11-01-140509.db".to_string()); // named by the user with the time
        names.push("asset-tracker-2026-11-01-1.db".to_string());
        names.push("asset-tracker-2026-11-01-2.db".to_string()); // the app's second copy of that day
        names.sort();
        assert_eq!(
            backups_to_remove(&names, 14),
            vec!["asset-tracker-2026-11-01-2.db".to_string(), "asset-tracker-2026-11-01.db".to_string()]
        );
    }

    #[test]
    fn the_clean_up_knows_the_names_the_app_gives_its_copies() {
        for ours in [
            "asset-tracker-2026-11-01.db",
            "asset-tracker-2026-11-01-2.db",
            "asset-tracker-2026-11-01-manual.db",
            "asset-tracker-2026-11-01-manual-3.db",
            "asset-tracker-2026-11-01-140509-before-restore.db",
            "asset-tracker-2026-11-01-140509-before-restore-2.db",
            "asset-tracker-2026-11-01-before-v6.db",
            "asset-tracker-2026-11-01-before-v12-2.db",
            "asset-tracker-2026-11-01-12.db",
        ] {
            assert!(made_by_app(ours), "{ours}");
        }
        for theirs in [
            // A bare number the app never writes after a name: a time, or the "-0" and "-1" it never uses.
            "asset-tracker-2026-11-01-140509.db",
            "asset-tracker-2026-11-01-1.db",
            "asset-tracker-2026-11-01-0.db",
            "asset-tracker-2026-11-01-02.db",
            "asset-tracker-2026-11-01-manual-1.db",
            "asset-tracker-2026-11-01-before-v6-1.db",
            "asset-tracker-2026-11-01 copy.db",
            "asset-tracker-2026-11-01 2.db",
            "asset-tracker-2026-11-01-before-new-mac.db",
            "asset-tracker-2026-11-01-manual copy.db",
            "asset-tracker-2026-11-01-1405-before-restore.db",
            "asset-tracker-2026-11-01-before-v.db",
            "asset-tracker-2026-11-01-.db",
            "asset-tracker-2026-1-01.db",
            "asset-tracker-my-own-copy.db",
            "asset-tracker-2026-11-01.db.bak",
            "other-2026-11-01.db",
        ] {
            assert!(!made_by_app(theirs), "{theirs}");
        }
    }

    // ---------- restore ----------

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("asset-tracker-restore-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(BACKUP_DIR)).unwrap();
        dir
    }

    /// A live database opened the way the app opens it (WAL), with a tiny version of the app's tables.
    fn live(dir: &Path, version: i64) -> Connection {
        let conn = open_connection(&dir.join(DB_FILE)).unwrap();
        conn.execute_batch(
            "CREATE TABLE portfolios (id INTEGER PRIMARY KEY, name TEXT);
             CREATE TABLE assets (id INTEGER PRIMARY KEY, name TEXT);
             CREATE TABLE transactions (id INTEGER PRIMARY KEY);
             CREATE TABLE cashflows (id INTEGER PRIMARY KEY, note TEXT);
             INSERT INTO portfolios (name) VALUES ('Personal');",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", version).unwrap();
        conn
    }

    fn asset_names(conn: &Connection) -> Vec<String> {
        let mut stmt = conn.prepare("SELECT name FROM assets ORDER BY id").unwrap();
        stmt.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    }

    fn files(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    #[test]
    fn restore_brings_the_data_back_and_keeps_a_safety_copy_of_what_was_there() {
        let dir = temp_dir("roundtrip");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 6);
        conn.execute("INSERT INTO assets (name) VALUES ('Gold ring')", []).unwrap();
        make_backup(&conn, &backups, "2026-12-01").unwrap();
        conn.execute_batch("DELETE FROM assets; INSERT INTO assets (name) VALUES ('Car');").unwrap();

        let safety = restore_from(&mut conn, &backups, "asset-tracker-2026-12-01.db", "2026-12-03-141500-before-restore", 6).unwrap();
        assert_eq!(safety, "asset-tracker-2026-12-03-141500-before-restore.db");
        assert_eq!(asset_names(&conn), vec!["Gold ring"]);
        assert_eq!(asset_names(&open_snapshot(&backups.join(&safety)).unwrap()), vec!["Car"]);
        // Still the app's settings after the restore.
        let mode: String = conn.pragma_query_value(None, "journal_mode", |r| r.get(0)).unwrap();
        assert_eq!(mode, "wal");
        let fk: i64 = conn.pragma_query_value(None, "foreign_keys", |r| r.get(0)).unwrap();
        assert_eq!(fk, 1);
        // A fresh connection sees the restored data too (it is really in the file).
        drop(conn);
        assert_eq!(asset_names(&open_connection(&dir.join(DB_FILE)).unwrap()), vec!["Gold ring"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn two_restores_in_one_minute_keep_both_safety_copies() {
        let dir = temp_dir("twice");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 6);
        make_backup(&conn, &backups, "2026-12-01").unwrap();
        let a = restore_from(&mut conn, &backups, "asset-tracker-2026-12-01.db", "2026-12-03-1415-before-restore", 6).unwrap();
        let b = restore_from(&mut conn, &backups, "asset-tracker-2026-12-01.db", "2026-12-03-1415-before-restore", 6).unwrap();
        assert_ne!(a, b);
        assert!(backups.join(&a).exists() && backups.join(&b).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_backups_the_app_listed_can_be_restored() {
        let dir = temp_dir("names");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 6);
        conn.execute("INSERT INTO assets (name) VALUES ('Keep me')", []).unwrap();
        make_backup(&conn, &backups, "2026-12-01").unwrap();
        for bad in ["../asset-tracker.db", "../../etc/passwd", "asset-tracker-nope.db", "", "asset-tracker-2026-12-01.db/..", "/tmp/asset-tracker-2026-12-01.db"] {
            assert_eq!(restore_from(&mut conn, &backups, bad, "s-before-restore", 6), Err("unknown-backup".to_string()), "{bad}");
        }
        assert_eq!(asset_names(&conn), vec!["Keep me"]);
        assert_eq!(files(&backups), vec!["asset-tracker-2026-12-01.db"]); // no safety copy made for a refused restore
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_backup_from_a_newer_app_or_another_file_is_refused() {
        let dir = temp_dir("newer");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 6);
        {
            let newer = Connection::open(backups.join("asset-tracker-2026-12-02.db")).unwrap();
            newer.execute_batch("CREATE TABLE portfolios (id INTEGER PRIMARY KEY); PRAGMA user_version = 9;").unwrap();
            let other = Connection::open(backups.join("asset-tracker-2026-12-04.db")).unwrap();
            other.execute_batch("CREATE TABLE photos (id INTEGER PRIMARY KEY);").unwrap();
        }
        assert_eq!(restore_from(&mut conn, &backups, "asset-tracker-2026-12-02.db", "s-before-restore", 6), Err("newer-version".to_string()));
        assert_eq!(restore_from(&mut conn, &backups, "asset-tracker-2026-12-04.db", "s-before-restore", 6), Err("not-a-backup".to_string()));
        assert!(!files(&backups).iter().any(|f| f.contains("before-restore")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_older_backup_comes_back_at_its_own_version_for_the_app_to_upgrade() {
        let dir = temp_dir("older");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 3);
        make_backup(&conn, &backups, "2026-11-20").unwrap();
        conn.pragma_update(None, "user_version", 6).unwrap();
        restore_from(&mut conn, &backups, "asset-tracker-2026-11-20.db", "s-before-restore", 6).unwrap();
        let v: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_plain_single_file_copy_restores_too() {
        // Like a copy made by hand with sqlite3 .backup and switched out of WAL mode.
        let dir = temp_dir("manual");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 6);
        conn.execute("INSERT INTO assets (name) VALUES ('Silver bar')", []).unwrap();
        {
            let mut copy = Connection::open(backups.join("asset-tracker-2026-12-03-manual.db")).unwrap();
            Backup::new(&conn, &mut copy).unwrap().run_to_completion(64, Duration::ZERO, None).unwrap();
            copy.pragma_update_and_check(None, "journal_mode", "DELETE", |r| r.get::<_, String>(0)).unwrap();
        }
        conn.execute("DELETE FROM assets", []).unwrap();
        restore_from(&mut conn, &backups, "asset-tracker-2026-12-03-manual.db", "s-before-restore", 6).unwrap();
        assert_eq!(asset_names(&conn), vec!["Silver bar"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn listing_describes_each_backup_and_leaves_no_helper_files() {
        let dir = temp_dir("list");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 6);
        conn.execute_batch("INSERT INTO assets (name) VALUES ('a'), ('b'); INSERT INTO cashflows (note) VALUES ('x');").unwrap();
        for stamp in ["2026-12-01", "2026-12-02-before-v6", "2026-12-03-manual"] {
            make_backup(&conn, &backups, stamp).unwrap();
        }
        restore_from(&mut conn, &backups, "asset-tracker-2026-12-01.db", "2026-12-03-0900-before-restore", 6).unwrap();
        let list: Vec<BackupEntry> = {
            let mut l: Vec<BackupEntry> = list_backups(&backups).iter().map(|n| describe_backup(&backups, n)).collect();
            l.reverse();
            l
        };
        let kinds: Vec<(&str, &str)> = list.iter().map(|b| (b.name.as_str(), b.kind)).collect();
        assert_eq!(
            kinds,
            vec![
                ("asset-tracker-2026-12-03-manual.db", "manual"),
                ("asset-tracker-2026-12-03-0900-before-restore.db", "before-restore"),
                ("asset-tracker-2026-12-02-before-v6.db", "before-upgrade"),
                ("asset-tracker-2026-12-01.db", "daily"),
            ]
        );
        let daily = &list[3];
        assert_eq!((daily.date.as_str(), daily.version, daily.assets, daily.transactions, daily.entries), ("2026-12-01", Some(6), Some(2), Some(0), Some(1)));
        assert!(daily.size_bytes > 0);
        // Reading backups never leaves -shm/-wal files behind.
        assert!(files(&backups).iter().all(|f| f.ends_with(".db")), "{:?}", files(&backups));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn backups_open_from_folders_with_spaces_and_arabic_names() {
        let dir = std::env::temp_dir().join(format!("asset-tracker-uri-{} Application Support/نسخ احتياطية", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("asset-tracker-2026-12-01.db");
        Connection::open(&path).unwrap().execute_batch("CREATE TABLE portfolios (id INTEGER); PRAGMA user_version = 5;").unwrap();
        let uri = file_uri(&path);
        assert!(uri.starts_with("file:/") && uri.contains("Application%20Support") && !uri.contains(' '), "{uri}");
        let v: i64 = open_snapshot(&path).unwrap().pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, 5);
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
    }

    #[test]
    fn backup_kinds_come_from_their_names() {
        assert_eq!(backup_kind("asset-tracker-2026-12-01.db"), ("daily", "2026-12-01".to_string()));
        assert_eq!(backup_kind("asset-tracker-2026-12-02-before-v6.db").0, "before-upgrade");
        assert_eq!(backup_kind("asset-tracker-2026-12-03-141500-before-restore-2.db").0, "before-restore");
        assert_eq!(backup_kind("asset-tracker-2026-12-03-manual.db").0, "manual");
        assert_eq!(backup_kind("asset-tracker-something.db"), ("other", String::new()));
        // A second copy with the same name keeps its kind.
        assert_eq!(backup_kind("asset-tracker-2026-12-03-2.db"), ("daily", "2026-12-03".to_string()));
        assert_eq!(backup_kind("asset-tracker-2026-12-03-manual-2.db").0, "manual");
        assert_eq!(backup_kind("asset-tracker-2026-12-03-before-v6-3.db").0, "before-upgrade");
        // A number the app never adds is part of a name the user gave, as the clean-up sees it.
        assert_eq!(backup_kind("asset-tracker-2026-12-03-140509.db"), ("other", "2026-12-03".to_string()));
        assert_eq!(backup_kind("asset-tracker-2026-12-03-1.db").0, "other");
    }

    #[test]
    fn a_backup_never_replaces_an_earlier_one_with_the_same_name() {
        // Seen for real: after restoring an old copy, the app made "today's" daily copy and the copy before
        // an upgrade again, and the earlier ones (with the data before the restore) were overwritten.
        let dir = temp_dir("same-name");
        let backups = dir.join(BACKUP_DIR);
        let conn = live(&dir, 6);
        conn.execute("INSERT INTO assets (name) VALUES ('Gold ring')", []).unwrap();
        let first = make_backup(&conn, &backups, "2026-12-03").unwrap();
        conn.execute("DELETE FROM assets", []).unwrap();
        let second = make_backup(&conn, &backups, "2026-12-03").unwrap();
        let third = make_backup(&conn, &backups, "2026-12-03").unwrap();
        assert_eq!(
            [first.as_str(), second.as_str(), third.as_str()],
            ["asset-tracker-2026-12-03.db", "asset-tracker-2026-12-03-2.db", "asset-tracker-2026-12-03-3.db"]
        );
        assert_eq!(asset_names(&open_snapshot(&backups.join(&first)).unwrap()), vec!["Gold ring"]);
        assert!(asset_names(&open_snapshot(&backups.join(&second)).unwrap()).is_empty());
        // Oldest first (the list shows them newest first).
        assert_eq!(list_backups(&backups), vec![first, second, third]);
        assert!(list_backups(&backups).iter().all(|n| backup_kind(n).0 == "daily"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_keeps_when_this_computer_last_made_its_daily_copy() {
        let dir = temp_dir("last-daily");
        let backups = dir.join(BACKUP_DIR);
        let mut conn = live(&dir, 6);
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             INSERT INTO settings VALUES ('language', '\"ar\"');",
        )
        .unwrap();
        make_backup(&conn, &backups, "2026-11-27").unwrap(); // a copy from before the first daily copy
        conn.execute_batch(
            "UPDATE settings SET value = '\"en\"' WHERE key = 'language';
             INSERT INTO settings VALUES ('lastBackupDate', '\"2026-12-03\"');",
        )
        .unwrap();
        restore_from(&mut conn, &backups, "asset-tracker-2026-11-27.db", "2026-12-03-140020-before-restore", 6).unwrap();
        let get = |key: &str| conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get::<_, String>(0)).unwrap();
        assert_eq!(get("lastBackupDate"), "\"2026-12-03\""); // so no second "daily" copy of the old data today
        assert_eq!(get("language"), "\"ar\""); // everything else comes from the copy
        let _ = std::fs::remove_dir_all(&dir);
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
