//! App lock: a PIN and, on a Mac with Touch ID, the fingerprint.
//!
//! The PIN is kept only as an Argon2id hash, in `lock.json` next to the database (not inside it, so
//! restoring a backup never brings back an old PIN or drops the lock). Wrong tries are counted in the
//! same file, so quitting and opening the app again does not skip a wait.
//!
//! The lock hides the app's windows. It does not encrypt the data file: anyone who can open files in
//! this user account can still read it.

use argon2::password_hash::{
    rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
};
use argon2::Argon2;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Runtime, State};

const LOCK_FILE: &str = "lock.json";
/// Wrong PINs allowed before a wait.
pub const FREE_TRIES: u32 = 5;
const FIRST_WAIT_SECS: u64 = 30;
const MAX_WAIT_SECS: u64 = 300;
const PIN_MIN: usize = 4;
const PIN_MAX: usize = 12;
/// Event every window listens to: the lock was turned on or off, locked or unlocked.
const EVENT: &str = "lock-changed";

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct LockFile {
    /// Argon2id hash (PHC string) of the PIN; None = no lock.
    pin: Option<String>,
    biometric: bool,
    failures: u32,
    /// Unix seconds; no PIN is checked before then.
    wait_until: u64,
}

struct Inner {
    file: LockFile,
    locked: bool,
}

pub struct LockState {
    inner: Mutex<Inner>,
    path: PathBuf,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LockStatus {
    enabled: bool,
    locked: bool,
    biometric: bool,
    biometric_available: bool,
    wait_seconds: u64,
    tries_left: u32,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LockError {
    /// "bad-pin", "wrong-pin", "wait", "locked", "not-enabled", "already-enabled",
    /// "fallback", "cancel", "unavailable", "failed", "io"
    code: &'static str,
    wait_seconds: u64,
    tries_left: u32,
    detail: String,
}

impl LockError {
    fn new(code: &'static str) -> Self {
        LockError {
            code,
            wait_seconds: 0,
            tries_left: 0,
            detail: String::new(),
        }
    }
    fn io(e: impl std::fmt::Display) -> Self {
        LockError {
            detail: e.to_string(),
            ..LockError::new("io")
        }
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Arabic-Indic (٠–٩) and Persian (۰–۹) digits become 0–9, so a PIN typed on an Arabic keyboard
/// matches the same PIN typed on a Latin one. Spaces are dropped.
pub fn normalize_pin(pin: &str) -> String {
    pin.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '\u{0660}'..='\u{0669}' => char::from(b'0' + (c as u32 - 0x0660) as u8),
            '\u{06F0}'..='\u{06F9}' => char::from(b'0' + (c as u32 - 0x06F0) as u8),
            _ => c,
        })
        .collect()
}

fn valid_pin(pin: &str) -> bool {
    (PIN_MIN..=PIN_MAX).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit())
}

fn hash_pin(pin: &str) -> Result<String, LockError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pin.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(LockError::io)
}

fn pin_matches(hash: &str, pin: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|h| {
        Argon2::default()
            .verify_password(pin.as_bytes(), &h)
            .is_ok()
    })
}

/// Seconds to wait after `failures` wrong PINs in a row: none for the first 4, then 30 s, 60 s, 2 min, 4 min, 5 min.
pub fn wait_after(failures: u32) -> u64 {
    if failures < FREE_TRIES {
        return 0;
    }
    let doublings = (failures - FREE_TRIES).min(10);
    (FIRST_WAIT_SECS << doublings).min(MAX_WAIT_SECS)
}

impl LockState {
    /// Reads `lock.json` from the data folder. A missing or unreadable file means no lock (never a
    /// lock-out). With a PIN set, the app starts locked.
    pub fn load(dir: &Path) -> LockState {
        let path = dir.join(LOCK_FILE);
        let file: LockFile = std::fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let locked = file.pin.is_some();
        LockState {
            inner: Mutex::new(Inner { file, locked }),
            path,
        }
    }

    fn save(&self, file: &LockFile) -> Result<(), LockError> {
        // Write a new file, then swap it in: a crash half-way never leaves a broken lock file.
        let tmp = self.path.with_extension("json.tmp");
        let text = serde_json::to_string_pretty(file).map_err(LockError::io)?;
        std::fs::write(&tmp, text).map_err(LockError::io)?;
        std::fs::rename(&tmp, &self.path).map_err(LockError::io)
    }

    fn with<T>(&self, f: impl FnOnce(&mut Inner) -> T) -> T {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        f(&mut guard)
    }

    pub fn status(&self, now: u64, biometric_available: bool) -> LockStatus {
        self.with(|i| {
            self.clamp_wait(i, now);
            LockStatus {
                enabled: i.file.pin.is_some(),
                locked: i.locked && i.file.pin.is_some(),
                biometric: i.file.biometric && i.file.pin.is_some(),
                biometric_available,
                wait_seconds: i.file.wait_until.saturating_sub(now).min(MAX_WAIT_SECS),
                tries_left: FREE_TRIES
                    .saturating_sub(i.file.failures)
                    .max(if i.file.failures >= FREE_TRIES { 1 } else { 0 }),
            }
        })
    }

    /// A wait is never longer than MAX_WAIT_SECS. One that ends further away means the clock was set
    /// back during it: it then ends MAX_WAIT_SECS from now, and is saved like that, so the countdown
    /// shown and the next PIN try agree. Must be called with the state held.
    fn clamp_wait(&self, i: &mut Inner, now: u64) {
        let latest = now.saturating_add(MAX_WAIT_SECS);
        if i.file.wait_until > latest {
            let next = LockFile {
                wait_until: latest,
                ..i.file.clone()
            };
            // Best effort: if the file cannot be written, the shorter wait still holds until a restart.
            let _ = self.save(&next);
            i.file = next;
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.with(|i| i.file.pin.is_some())
    }

    /// Checks a PIN, counting wrong ones. Must be called with the state held.
    fn check(&self, i: &mut Inner, pin: &str, now: u64) -> Result<(), LockError> {
        let Some(hash) = i.file.pin.clone() else {
            return Err(LockError::new("not-enabled"));
        };
        self.clamp_wait(i, now);
        let wait = i.file.wait_until.saturating_sub(now).min(MAX_WAIT_SECS);
        if wait > 0 {
            return Err(LockError {
                wait_seconds: wait,
                ..LockError::new("wait")
            });
        }
        let pin = normalize_pin(pin);
        if valid_pin(&pin) && pin_matches(&hash, &pin) {
            if i.file.failures != 0 || i.file.wait_until != 0 {
                let mut next = i.file.clone();
                next.failures = 0;
                next.wait_until = 0;
                self.save(&next)?;
                i.file = next;
            }
            return Ok(());
        }
        let mut next = i.file.clone();
        next.failures = next.failures.saturating_add(1);
        let wait = wait_after(next.failures);
        next.wait_until = if wait > 0 { now + wait } else { 0 };
        self.save(&next)?;
        i.file = next;
        if wait > 0 {
            Err(LockError {
                wait_seconds: wait,
                ..LockError::new("wait")
            })
        } else {
            Err(LockError {
                tries_left: FREE_TRIES - i.file.failures,
                ..LockError::new("wrong-pin")
            })
        }
    }

    /// Turns the lock on with a new PIN (only while there is none).
    pub fn enable(&self, pin: &str, biometric: bool) -> Result<(), LockError> {
        let pin = normalize_pin(pin);
        if !valid_pin(&pin) {
            return Err(LockError::new("bad-pin"));
        }
        let hash = hash_pin(&pin)?;
        self.with(|i| {
            if i.file.pin.is_some() {
                return Err(LockError::new("already-enabled"));
            }
            let next = LockFile {
                pin: Some(hash),
                biometric,
                failures: 0,
                wait_until: 0,
            };
            self.save(&next)?;
            i.file = next;
            i.locked = false;
            Ok(())
        })
    }

    pub fn change_pin(&self, current: &str, pin: &str, now: u64) -> Result<(), LockError> {
        let pin = normalize_pin(pin);
        if !valid_pin(&pin) {
            return Err(LockError::new("bad-pin"));
        }
        let hash = hash_pin(&pin)?;
        self.with(|i| {
            if i.locked {
                return Err(LockError::new("locked"));
            }
            self.check(i, current, now)?;
            let next = LockFile {
                pin: Some(hash),
                ..i.file.clone()
            };
            self.save(&next)?;
            i.file = next;
            Ok(())
        })
    }

    pub fn disable(&self, current: &str, now: u64) -> Result<(), LockError> {
        self.with(|i| {
            if i.locked {
                return Err(LockError::new("locked"));
            }
            self.check(i, current, now)?;
            self.save(&LockFile::default())?;
            i.file = LockFile::default();
            Ok(())
        })
    }

    pub fn set_biometric(&self, on: bool) -> Result<(), LockError> {
        self.with(|i| {
            if i.file.pin.is_none() {
                return Err(LockError::new("not-enabled"));
            }
            if i.locked {
                return Err(LockError::new("locked"));
            }
            let next = LockFile {
                biometric: on,
                ..i.file.clone()
            };
            self.save(&next)?;
            i.file = next;
            Ok(())
        })
    }

    /// Locks now (does nothing when there is no PIN). Returns true when the app is locked.
    pub fn lock(&self) -> bool {
        self.with(|i| {
            i.locked = i.file.pin.is_some();
            i.locked
        })
    }

    pub fn unlock_with_pin(&self, pin: &str, now: u64) -> Result<(), LockError> {
        self.with(|i| {
            self.check(i, pin, now)?;
            i.locked = false;
            Ok(())
        })
    }

    /// After the fingerprint (or the Mac password) was accepted.
    fn unlock_verified(&self) -> Result<(), LockError> {
        self.with(|i| {
            if i.file.failures != 0 || i.file.wait_until != 0 {
                let next = LockFile {
                    failures: 0,
                    wait_until: 0,
                    ..i.file.clone()
                };
                self.save(&next)?;
                i.file = next;
            }
            i.locked = false;
            Ok(())
        })
    }

    /// Forgotten PIN, after the Mac password was accepted: the lock is turned off.
    fn reset_verified(&self) -> Result<(), LockError> {
        self.with(|i| {
            self.save(&LockFile::default())?;
            i.file = LockFile::default();
            i.locked = false;
            Ok(())
        })
    }
}

// ---------- Touch ID ----------

#[derive(Debug, PartialEq, Clone, Copy)]
// Without Touch ID (Windows, Linux) only `Unavailable` is ever made.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
enum Outcome {
    Ok,
    /// The person chose "Use PIN".
    Fallback,
    Cancel,
    /// No Touch ID on this computer, no finger enrolled, or locked out after too many tries.
    Unavailable,
    Failed,
}

impl Outcome {
    fn error(self) -> LockError {
        LockError::new(match self {
            Outcome::Ok => "failed",
            Outcome::Fallback => "fallback",
            Outcome::Cancel => "cancel",
            Outcome::Unavailable => "unavailable",
            Outcome::Failed => "failed",
        })
    }
}

#[cfg(target_os = "macos")]
mod touch_id {
    use super::Outcome;
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAError, LAPolicy};
    use std::sync::mpsc;
    use std::time::Duration;

    pub fn available() -> bool {
        // SAFETY: plain LocalAuthentication calls on a context owned here.
        unsafe {
            let ctx = LAContext::new();
            ctx.canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthenticationWithBiometrics)
                .is_ok()
        }
    }

    /// Shows the system prompt and waits for the answer (call it off the main thread).
    /// `password_ok`: the Mac login password may be used instead of a finger (forgotten PIN).
    pub fn authenticate(reason: &str, fallback_title: &str, password_ok: bool) -> Outcome {
        let policy = if password_ok {
            LAPolicy::DeviceOwnerAuthentication
        } else {
            LAPolicy::DeviceOwnerAuthenticationWithBiometrics
        };
        let (tx, rx) = mpsc::channel::<(bool, isize)>();
        // SAFETY: the context lives until the reply arrived (or the prompt was cancelled below); the
        // reply block only sends plain values over a channel.
        unsafe {
            let ctx = LAContext::new();
            if ctx.canEvaluatePolicy_error(policy).is_err() {
                return Outcome::Unavailable;
            }
            if !password_ok {
                ctx.setLocalizedFallbackTitle(Some(&NSString::from_str(fallback_title)));
            }
            let reply = RcBlock::new(move |ok: Bool, err: *mut NSError| {
                let code = if err.is_null() { 0 } else { (*err).code() };
                let _ = tx.send((ok.as_bool(), code));
            });
            ctx.evaluatePolicy_localizedReason_reply(policy, &NSString::from_str(reason), &reply);
            let answer = rx.recv_timeout(Duration::from_secs(180));
            if answer.is_err() {
                ctx.invalidate();
            }
            match answer {
                Ok((true, _)) => Outcome::Ok,
                Ok((false, code)) => match LAError(code) {
                    LAError::UserFallback => Outcome::Fallback,
                    LAError::UserCancel | LAError::SystemCancel | LAError::AppCancel => {
                        Outcome::Cancel
                    }
                    LAError::BiometryNotAvailable
                    | LAError::BiometryNotEnrolled
                    | LAError::BiometryLockout => Outcome::Unavailable,
                    _ => Outcome::Failed,
                },
                Err(_) => Outcome::Cancel,
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod touch_id {
    use super::Outcome;

    pub fn available() -> bool {
        false
    }

    pub fn authenticate(_reason: &str, _fallback_title: &str, _password_ok: bool) -> Outcome {
        Outcome::Unavailable
    }
}

// ---------- commands ----------

fn current(state: &LockState) -> LockStatus {
    state.status(now_secs(), touch_id::available())
}

/// Tells every window (main, widgets) the new state.
fn announce<R: Runtime>(app: &AppHandle<R>, state: &LockState) -> LockStatus {
    let s = current(state);
    let _ = app.emit(EVENT, s.clone());
    s
}

/// Locks (when a PIN is set) and tells every window. Used when the main window is closed to the tray.
/// Returns true when the app is now locked.
pub fn lock_and_announce<R: Runtime>(app: &AppHandle<R>, state: &LockState) -> bool {
    let locked = state.lock();
    if locked {
        announce(app, state);
    }
    locked
}

#[tauri::command]
pub fn lock_status(state: State<'_, LockState>) -> LockStatus {
    current(&state)
}

#[tauri::command(async)]
pub fn lock_enable(
    app: AppHandle,
    state: State<'_, LockState>,
    pin: String,
    biometric: bool,
) -> Result<LockStatus, LockError> {
    state.enable(&pin, biometric)?;
    Ok(announce(&app, &state))
}

#[tauri::command(async)]
pub fn lock_change_pin(
    app: AppHandle,
    state: State<'_, LockState>,
    current: String,
    pin: String,
) -> Result<LockStatus, LockError> {
    state.change_pin(&current, &pin, now_secs())?;
    Ok(announce(&app, &state))
}

#[tauri::command(async)]
pub fn lock_disable(
    app: AppHandle,
    state: State<'_, LockState>,
    current: String,
) -> Result<LockStatus, LockError> {
    state.disable(&current, now_secs())?;
    Ok(announce(&app, &state))
}

#[tauri::command]
pub fn lock_set_biometric(
    app: AppHandle,
    state: State<'_, LockState>,
    on: bool,
) -> Result<LockStatus, LockError> {
    if on && !touch_id::available() {
        return Err(LockError::new("unavailable"));
    }
    state.set_biometric(on)?;
    Ok(announce(&app, &state))
}

#[tauri::command]
pub fn lock_now(app: AppHandle, state: State<'_, LockState>) -> LockStatus {
    state.lock();
    announce(&app, &state)
}

#[tauri::command(async)]
pub fn lock_unlock_pin(
    app: AppHandle,
    state: State<'_, LockState>,
    pin: String,
) -> Result<LockStatus, LockError> {
    state.unlock_with_pin(&pin, now_secs())?;
    Ok(announce(&app, &state))
}

/// Touch ID prompt; on success the app unlocks. Runs off the main thread while the prompt is open.
#[tauri::command(async)]
pub fn lock_unlock_biometric(
    app: AppHandle,
    state: State<'_, LockState>,
    reason: String,
    fallback: String,
) -> Result<LockStatus, LockError> {
    let s = current(&state);
    if !s.locked {
        return Ok(s);
    }
    if !s.biometric {
        return Err(LockError::new("unavailable"));
    }
    match touch_id::authenticate(&reason, &fallback, false) {
        Outcome::Ok => {
            state.unlock_verified()?;
            Ok(announce(&app, &state))
        }
        other => Err(other.error()),
    }
}

/// Forgotten PIN (Mac): the system asks for the Mac login password (or a finger); then the lock is
/// turned off so a new PIN can be set.
#[tauri::command(async)]
pub fn lock_forgot_pin(
    app: AppHandle,
    state: State<'_, LockState>,
    reason: String,
) -> Result<LockStatus, LockError> {
    if !state.is_enabled() {
        return Ok(current(&state));
    }
    match touch_id::authenticate(&reason, "", true) {
        Outcome::Ok => {
            state.reset_verified()?;
            Ok(announce(&app, &state))
        }
        other => Err(other.error()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("asset-tracker-lock-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn no_file_means_no_lock() {
        let dir = temp_dir("none");
        let s = LockState::load(&dir);
        let st = s.status(0, false);
        assert!(!st.enabled && !st.locked);
        assert!(!s.lock(), "nothing to lock without a PIN");
    }

    #[test]
    fn pin_is_hashed_and_the_app_starts_locked() {
        let dir = temp_dir("hash");
        let s = LockState::load(&dir);
        s.enable("482915", true).unwrap();
        assert!(
            !s.status(0, true).locked,
            "turning the lock on does not lock you out right away"
        );
        let text = std::fs::read_to_string(dir.join(LOCK_FILE)).unwrap();
        assert!(!text.contains("482915"), "the PIN itself is never written");
        assert!(text.contains("$argon2id$"));

        let again = LockState::load(&dir);
        let st = again.status(0, true);
        assert!(st.enabled && st.locked && st.biometric);
        assert_eq!(again.unlock_with_pin("482915", 100), Ok(()));
        assert!(!again.status(100, true).locked);
    }

    #[test]
    fn arabic_digits_match_latin_ones() {
        assert_eq!(normalize_pin("٤٨٢ ٩١٥"), "482915");
        assert_eq!(normalize_pin("۴۸۲۹۱۵"), "482915");
        let dir = temp_dir("arabic");
        let s = LockState::load(&dir);
        s.enable("٤٨٢٩١٥", false).unwrap();
        s.lock();
        assert_eq!(s.unlock_with_pin("482915", 0), Ok(()));
    }

    #[test]
    fn rejects_pins_that_are_too_short_long_or_not_digits() {
        let dir = temp_dir("bad");
        let s = LockState::load(&dir);
        for bad in ["123", "1234567890123", "12a4", ""] {
            assert_eq!(s.enable(bad, false).unwrap_err().code, "bad-pin", "{bad:?}");
        }
        assert!(!s.is_enabled());
        s.enable("1234", false).unwrap();
        assert_eq!(s.enable("5678", false).unwrap_err().code, "already-enabled");
    }

    #[test]
    fn wrong_pins_lead_to_a_growing_wait_that_survives_a_restart() {
        assert_eq!(
            (1..=10).map(wait_after).collect::<Vec<_>>(),
            vec![0, 0, 0, 0, 30, 60, 120, 240, 300, 300]
        );
        let dir = temp_dir("wait");
        let s = LockState::load(&dir);
        s.enable("2468", false).unwrap();
        s.lock();
        for left in (1..FREE_TRIES).rev() {
            let e = s.unlock_with_pin("0000", 1000).unwrap_err();
            assert_eq!((e.code, e.tries_left), ("wrong-pin", left));
        }
        let e = s.unlock_with_pin("0000", 1000).unwrap_err();
        assert_eq!((e.code, e.wait_seconds), ("wait", 30));
        // Even the right PIN waits.
        assert_eq!(
            s.unlock_with_pin("2468", 1010).unwrap_err().wait_seconds,
            20
        );

        // Quitting and opening again does not skip the wait.
        let again = LockState::load(&dir);
        assert_eq!(again.status(1010, false).wait_seconds, 20);
        assert_eq!(
            again.unlock_with_pin("2468", 1010).unwrap_err().code,
            "wait"
        );
        // After the wait, the right PIN opens and the count starts again.
        assert_eq!(again.unlock_with_pin("2468", 1031), Ok(()));
        assert_eq!(again.status(1031, false).tries_left, FREE_TRIES);
    }

    #[test]
    fn a_clock_set_back_never_means_a_longer_wait() {
        let dir = temp_dir("clock");
        std::fs::write(
            dir.join(LOCK_FILE),
            serde_json::to_string(&LockFile {
                pin: Some(hash_pin("1357").unwrap()),
                biometric: false,
                failures: 9,
                wait_until: 1_000_000,
            })
            .unwrap(),
        )
        .unwrap();
        let s = LockState::load(&dir);
        assert_eq!(s.status(0, false).wait_seconds, MAX_WAIT_SECS);
    }

    #[test]
    fn the_right_pin_opens_5_minutes_after_the_clock_was_set_back_during_a_wait() {
        let dir = temp_dir("clock-back");
        let s = LockState::load(&dir);
        s.enable("1357", false).unwrap();
        s.lock();
        let t: u64 = 1_796_000_000;
        for _ in 1..FREE_TRIES {
            let _ = s.unlock_with_pin("0000", t);
        }
        assert_eq!(s.unlock_with_pin("0000", t).unwrap_err().code, "wait");
        // The clock is corrected one hour back (NTP or by hand): the lock screen says 5 minutes...
        let back = t - 3600;
        assert_eq!(s.status(back, false).wait_seconds, MAX_WAIT_SECS);
        let text = std::fs::read_to_string(dir.join(LOCK_FILE)).unwrap();
        let saved: LockFile = serde_json::from_str(&text).unwrap();
        assert!(
            saved.wait_until <= back + MAX_WAIT_SECS,
            "saved: {}",
            saved.wait_until
        );
        // ...and after those 5 minutes the right PIN opens.
        assert_eq!(s.unlock_with_pin("1357", back + MAX_WAIT_SECS + 1), Ok(()));

        // The same when the first look after the change is a PIN try (here after a restart).
        s.lock();
        for _ in 1..FREE_TRIES {
            let _ = s.unlock_with_pin("0000", t);
        }
        let _ = s.unlock_with_pin("0000", t);
        let again = LockState::load(&dir);
        let e = again.unlock_with_pin("1357", back).unwrap_err();
        assert_eq!((e.code, e.wait_seconds), ("wait", MAX_WAIT_SECS));
        assert_eq!(
            again.unlock_with_pin("1357", back + MAX_WAIT_SECS + 1),
            Ok(())
        );
    }

    #[test]
    fn changing_or_removing_the_pin_needs_the_current_one_and_an_open_app() {
        let dir = temp_dir("change");
        let s = LockState::load(&dir);
        s.enable("1111", false).unwrap();
        assert_eq!(
            s.change_pin("9999", "2222", 0).unwrap_err().code,
            "wrong-pin"
        );
        s.change_pin("1111", "2222", 0).unwrap();
        s.lock();
        assert_eq!(s.change_pin("2222", "3333", 0).unwrap_err().code, "locked");
        assert_eq!(s.disable("2222", 0).unwrap_err().code, "locked");
        assert_eq!(s.set_biometric(true).unwrap_err().code, "locked");
        s.unlock_with_pin("2222", 0).unwrap();
        s.set_biometric(true).unwrap();
        s.disable("2222", 0).unwrap();
        assert!(!s.is_enabled());
        assert!(!LockState::load(&dir).status(0, false).enabled);
    }

    #[test]
    fn a_broken_lock_file_never_locks_you_out() {
        let dir = temp_dir("broken");
        std::fs::write(dir.join(LOCK_FILE), "{ not json").unwrap();
        let s = LockState::load(&dir);
        assert!(!s.status(0, false).enabled);
    }

    #[test]
    fn forgotten_pin_after_the_mac_password_turns_the_lock_off() {
        let dir = temp_dir("forgot");
        let s = LockState::load(&dir);
        s.enable("8642", true).unwrap();
        s.lock();
        s.reset_verified().unwrap();
        let st = s.status(0, true);
        assert!(!st.enabled && !st.locked && !st.biometric);
        assert!(!LockState::load(&dir).is_enabled());
    }

    #[test]
    fn fingerprint_unlock_clears_the_wrong_tries() {
        let dir = temp_dir("finger");
        let s = LockState::load(&dir);
        s.enable("8642", true).unwrap();
        s.lock();
        let _ = s.unlock_with_pin("0000", 0);
        s.unlock_verified().unwrap();
        let st = s.status(0, true);
        assert!(!st.locked);
        assert_eq!(st.tries_left, FREE_TRIES);
    }
}
