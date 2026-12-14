//! Sessions, CSRF tokens and the login limiter. All in memory: a restart signs
//! everyone out, which is acceptable for a control panel.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use lanfold_proto::api::SessionUser;

pub const COOKIE: &str = "lf_session";
/// A session ends after this long without a request.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(8 * 3600);
/// Failed logins in a row before the account is locked.
pub const MAX_FAILURES: u32 = 5;
pub const LOCKOUT: Duration = Duration::from_secs(60);
/// Bound on tracked names so spraying random user names cannot grow memory forever.
const MAX_TRACKED: usize = 10_000;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 256 random bits as hex.
pub fn random_token() -> Result<String, getrandom::Error> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b)?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Compares in time that does not depend on where the strings differ.
pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// The value of cookie `name` in a `Cookie:` header.
pub fn cookie_value<'a>(header: &'a str, name: &str) -> Option<&'a str> {
    header
        .split(';')
        .filter_map(|c| c.trim().split_once('='))
        .find_map(|(k, v)| (k == name).then_some(v))
}

#[derive(Debug, Clone)]
pub struct Active {
    pub user: SessionUser,
    pub csrf: String,
}

#[derive(Debug)]
struct Entry {
    active: Active,
    last_seen: Instant,
}

#[derive(Debug, Default)]
pub struct Sessions {
    map: Mutex<HashMap<String, Entry>>,
}

impl Sessions {
    pub fn create(&self, user: SessionUser) -> Result<(String, Active), getrandom::Error> {
        let token = random_token()?;
        let active = Active {
            user,
            csrf: random_token()?,
        };
        let mut map = lock(&self.map);
        map.retain(|_, e| e.last_seen.elapsed() < IDLE_TIMEOUT);
        map.insert(
            token.clone(),
            Entry {
                active: active.clone(),
                last_seen: Instant::now(),
            },
        );
        Ok((token, active))
    }

    /// Returns the session and refreshes its idle timer; expired ones are dropped.
    pub fn touch(&self, token: &str) -> Option<Active> {
        let mut map = lock(&self.map);
        let e = map.get_mut(token)?;
        if e.last_seen.elapsed() >= IDLE_TIMEOUT {
            map.remove(token);
            return None;
        }
        e.last_seen = Instant::now();
        Some(e.active.clone())
    }

    pub fn remove(&self, token: &str) {
        lock(&self.map).remove(token);
    }

    /// Signs a user out everywhere (their role or password changed, or they were removed).
    pub fn remove_user(&self, name: &str) {
        lock(&self.map).retain(|_, e| e.active.user.name != name);
    }

    /// Signs a user out everywhere except in the session that made the change.
    pub fn remove_user_except(&self, name: &str, keep: &str) {
        lock(&self.map).retain(|t, e| t == keep || e.active.user.name != name);
    }

    /// The role changed behind the session's back: the session now says so.
    pub fn set_role(&self, token: &str, role: lanfold_proto::api::Role) -> Option<Active> {
        let mut map = lock(&self.map);
        let e = map.get_mut(token)?;
        e.active.user.role = role;
        Some(e.active.clone())
    }
}

#[derive(Debug, Default)]
struct Failures {
    count: u32,
    locked_until: Option<Instant>,
}

/// Locks a user name for [`LOCKOUT`] after [`MAX_FAILURES`] failed logins in a row.
#[derive(Debug, Default)]
pub struct LoginLimiter {
    map: Mutex<HashMap<String, Failures>>,
}

impl LoginLimiter {
    /// `Err(seconds)` while the name is locked.
    pub fn check(&self, name: &str) -> Result<(), u64> {
        let mut map = lock(&self.map);
        let Some(f) = map.get_mut(name) else {
            return Ok(());
        };
        match f.locked_until {
            Some(until) if until > Instant::now() => {
                Err(until.saturating_duration_since(Instant::now()).as_secs() + 1)
            }
            Some(_) => {
                map.remove(name);
                Ok(())
            }
            None => Ok(()),
        }
    }

    pub fn failure(&self, name: &str) {
        let mut map = lock(&self.map);
        if map.len() >= MAX_TRACKED && !map.contains_key(name) {
            map.clear();
        }
        let f = map.entry(name.to_owned()).or_default();
        f.count += 1;
        if f.count >= MAX_FAILURES {
            f.count = 0;
            f.locked_until = Some(Instant::now() + LOCKOUT);
        }
    }

    pub fn success(&self, name: &str) {
        lock(&self.map).remove(name);
    }
}

#[cfg(test)]
mod tests {
    use lanfold_proto::api::{LoginVia, Role};

    use super::*;

    fn user() -> SessionUser {
        SessionUser {
            name: "a".into(),
            role: Role::Admin,
            via: LoginVia::Password,
        }
    }

    #[test]
    fn tokens_are_long_and_unique() {
        let a = random_token().expect("rng");
        assert_eq!(a.len(), 64);
        assert_ne!(a, random_token().expect("rng"));
    }

    #[test]
    fn cookie_and_compare_helpers() {
        assert_eq!(
            cookie_value("a=1; lf_session=xyz; b=2", COOKIE),
            Some("xyz")
        );
        assert_eq!(cookie_value("a=1", COOKIE), None);
        assert_eq!(cookie_value("xlf_session=zz", COOKIE), None);
        assert!(constant_time_eq("abc", "abc"));
        assert!(!constant_time_eq("abc", "abd"));
        assert!(!constant_time_eq("abc", "abcd"));
    }

    #[test]
    fn sessions_create_touch_remove() {
        let s = Sessions::default();
        let (token, active) = s.create(user()).expect("create");
        assert_eq!(s.touch(&token).map(|a| a.csrf), Some(active.csrf));
        assert!(s.touch("nope").is_none());
        s.remove(&token);
        assert!(s.touch(&token).is_none());
    }

    #[test]
    fn five_failures_lock_the_name() {
        let l = LoginLimiter::default();
        for _ in 0..MAX_FAILURES - 1 {
            l.failure("a");
            assert!(l.check("a").is_ok());
        }
        l.failure("a");
        let wait = l.check("a").expect_err("locked");
        assert!((1..=LOCKOUT.as_secs() + 1).contains(&wait));
        assert!(l.check("b").is_ok(), "other names are unaffected");
        l.success("a");
        assert!(l.check("a").is_ok());
    }

    #[test]
    fn success_resets_the_failure_count() {
        let l = LoginLimiter::default();
        for _ in 0..MAX_FAILURES - 1 {
            l.failure("a");
        }
        l.success("a");
        l.failure("a");
        assert!(l.check("a").is_ok());
    }
}

#[cfg(test)]
mod user_session_tests {
    use lanfold_proto::api::{LoginVia, Role, SessionUser};

    use super::*;

    fn user(name: &str) -> SessionUser {
        SessionUser {
            name: name.into(),
            role: Role::Admin,
            via: LoginVia::Password,
        }
    }

    #[test]
    fn a_user_can_be_signed_out_everywhere_or_everywhere_else() {
        let s = Sessions::default();
        let (a1, _) = s.create(user("a")).expect("create");
        let (a2, _) = s.create(user("a")).expect("create");
        let (b1, _) = s.create(user("b")).expect("create");
        s.remove_user_except("a", &a1);
        assert!(s.touch(&a1).is_some() && s.touch(&a2).is_none() && s.touch(&b1).is_some());
        s.remove_user("a");
        assert!(s.touch(&a1).is_none());
        assert!(s.touch(&b1).is_some(), "other users are untouched");
    }

    #[test]
    fn a_session_can_learn_its_new_role() {
        let s = Sessions::default();
        let (t, _) = s.create(user("a")).expect("create");
        assert_eq!(
            s.set_role(&t, Role::Viewer).map(|a| a.user.role),
            Some(Role::Viewer)
        );
        assert_eq!(s.touch(&t).map(|a| a.user.role), Some(Role::Viewer));
        assert!(s.set_role("nope", Role::Viewer).is_none());
    }
}
