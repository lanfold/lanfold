//! Users and passwords. Users live in a TOML file (mode 0600) with argon2id
//! hashes. Everything that changes them (the Users page and the
//! `lanfold-web user` command) goes through the same rules, and the file is
//! re-read when it changes, so an edit made by the command line takes effect on
//! open sessions too. (SQLite, per the brief, arrives later.)

use std::collections::HashMap;
use std::fmt;
use std::io;
use std::path::Path;
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::SystemTime;

use argon2::{Argon2, PasswordHasher, PasswordVerifier};
use lanfold_proto::api::Role;
use serde::{Deserialize, Serialize};

pub const MIN_PASSWORD: usize = 8;
pub const MAX_PASSWORD: usize = 1024;
pub const MAX_NAME: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserRecord {
    pub name: String,
    pub role: Role,
    pub password_hash: String,
    /// Unix time in milliseconds of the last successful sign-in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_login_ms: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsersFile {
    #[serde(default)]
    pub users: Vec<UserRecord>,
}

/// Why a change to the users was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserError {
    NotFound,
    Exists,
    BadName,
    WeakPassword,
    /// The change would leave nobody able to administer the panel.
    LastAdmin,
}

impl fmt::Display for UserError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NotFound => "no such user",
            Self::Exists => "that user name is taken",
            Self::BadName => "user names are 1 to 64 letters, digits and . _ - @",
            Self::WeakPassword => "passwords are 8 to 1024 characters",
            Self::LastAdmin => "there must always be at least one administrator",
        })
    }
}

/// Names end up in logs: keep them boring.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-@".contains(&b))
}

pub fn check_password(password: &str) -> Result<(), UserError> {
    if (MIN_PASSWORD..=MAX_PASSWORD).contains(&password.len()) {
        Ok(())
    } else {
        Err(UserError::WeakPassword)
    }
}

impl UsersFile {
    /// A missing file is an empty user list.
    pub fn load(path: &Path) -> io::Result<Self> {
        match std::fs::read_to_string(path) {
            Ok(s) => toml::from_str(&s).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e),
        }
    }

    /// Writes the file with mode 0600, replacing it atomically.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        use std::io::Write;
        let text = toml::to_string_pretty(self).map_err(io::Error::other)?;
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            std::fs::create_dir_all(dir)?;
        }
        // A name of its own per save: two writers (the server and `user add`) must not
        // share one temporary file, or one rename finds it already gone.
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let tmp = path.with_extension(format!(
            "{}.{}.tmp",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let written = opts
            .open(&tmp)
            .and_then(|mut f| f.write_all(text.as_bytes()));
        written
            .and_then(|()| std::fs::rename(&tmp, path))
            .inspect_err(|_| {
                let _ = std::fs::remove_file(&tmp);
            })
    }

    pub fn get(&self, name: &str) -> Option<&UserRecord> {
        self.users.iter().find(|u| u.name == name)
    }

    fn admins(&self) -> usize {
        self.users.iter().filter(|u| u.role == Role::Admin).count()
    }

    /// Adds the user or replaces the existing one with the same name. This is
    /// the command line's "add or change"; the API uses [`Self::add`] and friends.
    pub fn upsert(&mut self, record: UserRecord) {
        match self.users.iter_mut().find(|u| u.name == record.name) {
            Some(existing) => *existing = record,
            None => self.users.push(record),
        }
    }

    /// A new user. The hash is made by the caller: hashing is slow and does not
    /// belong under a lock.
    pub fn add(&mut self, name: &str, role: Role, password_hash: String) -> Result<(), UserError> {
        if !valid_name(name) {
            return Err(UserError::BadName);
        }
        if self.get(name).is_some() {
            return Err(UserError::Exists);
        }
        self.users.push(UserRecord {
            name: name.to_owned(),
            role,
            password_hash,
            last_login_ms: None,
        });
        Ok(())
    }

    fn find_mut(&mut self, name: &str) -> Result<&mut UserRecord, UserError> {
        self.users
            .iter_mut()
            .find(|u| u.name == name)
            .ok_or(UserError::NotFound)
    }

    /// Changes a role; the last administrator cannot be demoted.
    pub fn set_role(&mut self, name: &str, role: Role) -> Result<(), UserError> {
        let admins = self.admins();
        let user = self.find_mut(name)?;
        if user.role == Role::Admin && role != Role::Admin && admins == 1 {
            return Err(UserError::LastAdmin);
        }
        user.role = role;
        Ok(())
    }

    pub fn set_password_hash(&mut self, name: &str, hash: String) -> Result<(), UserError> {
        self.find_mut(name)?.password_hash = hash;
        Ok(())
    }

    /// Removes a user; the last administrator cannot be removed.
    pub fn remove(&mut self, name: &str) -> Result<(), UserError> {
        let admins = self.admins();
        let i = self
            .users
            .iter()
            .position(|u| u.name == name)
            .ok_or(UserError::NotFound)?;
        if self.users[i].role == Role::Admin && admins == 1 {
            return Err(UserError::LastAdmin);
        }
        self.users.remove(i);
        Ok(())
    }

    pub fn touch_login(&mut self, name: &str, ts_ms: u64) {
        if let Ok(u) = self.find_mut(name) {
            u.last_login_ms = Some(ts_ms);
        }
    }

    /// Checks a login. Unknown users cost as much time as wrong passwords, so
    /// response time does not reveal which user names exist.
    pub fn verify(&self, name: &str, password: &str) -> Option<&UserRecord> {
        let user = self.users.iter().find(|u| u.name == name);
        let hash = match user {
            Some(u) => u.password_hash.as_str(),
            None => dummy_hash(),
        };
        let ok = verify_password(hash, password);
        user.filter(|_| ok)
    }
}

/// argon2id with the crate's recommended parameters; the result is a PHC string.
pub fn hash_password(password: &str) -> Result<String, String> {
    Argon2::default()
        .hash_password(password.as_bytes())
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

pub fn verify_password(hash: &str, password: &str) -> bool {
    Argon2::default()
        .verify_password(password.as_bytes(), hash)
        .is_ok()
}

fn dummy_hash() -> &'static str {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| hash_password("lanfold-dummy-password").unwrap_or_default())
}

/// Roles by user name, reloaded when the users file changes: a session asks it
/// on every request, so a user removed or demoted by anything (the Users page,
/// the command line) stops being what the session says at once.
#[derive(Debug, Default)]
pub struct RoleCache {
    inner: Mutex<Cache>,
}

#[derive(Debug, Default)]
struct Cache {
    stamp: Option<(SystemTime, u64)>,
    roles: HashMap<String, Role>,
}

impl RoleCache {
    /// The user's current role, or `None` if there is no such user (or the file
    /// cannot be read: failing closed signs everybody out rather than trusting
    /// a stale answer).
    pub fn role_of(&self, path: &Path, name: &str) -> Option<Role> {
        let mut c = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        let stamp = std::fs::metadata(path)
            .ok()
            .and_then(|m| m.modified().ok().map(|t| (t, m.len())));
        if stamp.is_none() || stamp != c.stamp {
            c.roles = UsersFile::load(path)
                .map(|f| f.users.into_iter().map(|u| (u.name, u.role)).collect())
                .unwrap_or_default();
            c.stamp = stamp;
        }
        c.roles.get(name).copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(users: &[(&str, Role)]) -> UsersFile {
        UsersFile {
            users: users
                .iter()
                .map(|(n, r)| UserRecord {
                    name: (*n).into(),
                    role: *r,
                    password_hash: hash_password("password-1").expect("hash"),
                    last_login_ms: None,
                })
                .collect(),
        }
    }

    #[test]
    fn hash_is_argon2id_and_salted() {
        let a = hash_password("secret").expect("hash");
        let b = hash_password("secret").expect("hash");
        assert!(a.starts_with("$argon2id$"), "{a}");
        assert_ne!(a, b, "salt must differ");
        assert!(verify_password(&a, "secret"));
        assert!(!verify_password(&a, "Secret"));
        assert!(!verify_password("not a hash", "secret"));
    }

    #[test]
    fn verify_checks_name_and_password() {
        let f = file(&[("armzi", Role::Admin)]);
        assert_eq!(
            f.verify("armzi", "password-1").map(|u| u.role),
            Some(Role::Admin)
        );
        assert!(f.verify("armzi", "wrong").is_none());
        assert!(f.verify("nobody", "password-1").is_none());
        assert!(f.verify("", "").is_none());
    }

    #[test]
    fn names_and_passwords_are_checked() {
        for ok in [
            "armzi",
            "a",
            "first.last",
            "ops_team-1",
            "me@home",
            &"x".repeat(64),
        ] {
            assert!(valid_name(ok), "{ok}");
        }
        for bad in [
            "",
            " ",
            "a b",
            "x/y",
            "../etc",
            "naïve",
            "a\nb",
            "a\"b",
            &"x".repeat(65),
        ] {
            assert!(!valid_name(bad), "{bad:?}");
        }
        assert!(check_password("12345678").is_ok());
        assert_eq!(check_password("1234567"), Err(UserError::WeakPassword));
        assert_eq!(
            check_password(&"x".repeat(1025)),
            Err(UserError::WeakPassword)
        );
    }

    #[test]
    fn add_refuses_duplicates_and_bad_names() {
        let mut f = file(&[("a", Role::Admin)]);
        assert_eq!(f.add("a", Role::Viewer, "h".into()), Err(UserError::Exists));
        assert_eq!(
            f.add("bad name", Role::Viewer, "h".into()),
            Err(UserError::BadName)
        );
        f.add("b", Role::Operator, "h".into()).expect("new user");
        assert_eq!(f.get("b").map(|u| u.role), Some(Role::Operator));
        assert_eq!(f.users.len(), 2);
    }

    #[test]
    fn the_last_administrator_cannot_be_demoted_or_removed() {
        let mut f = file(&[("root", Role::Admin), ("op", Role::Operator)]);
        assert_eq!(f.set_role("root", Role::Viewer), Err(UserError::LastAdmin));
        assert_eq!(f.remove("root"), Err(UserError::LastAdmin));
        assert_eq!(
            f.get("root").map(|u| u.role),
            Some(Role::Admin),
            "nothing changed"
        );
        // With a second administrator either may go.
        f.set_role("op", Role::Admin).expect("promote");
        f.set_role("root", Role::Viewer).expect("now allowed");
        assert_eq!(
            f.remove("op"),
            Err(UserError::LastAdmin),
            "op is the only admin again"
        );
        f.set_role("op", Role::Admin)
            .expect("setting the same role is fine");
    }

    #[test]
    fn changes_to_missing_users_are_not_found() {
        let mut f = file(&[("a", Role::Admin)]);
        assert_eq!(f.set_role("ghost", Role::Viewer), Err(UserError::NotFound));
        assert_eq!(f.remove("ghost"), Err(UserError::NotFound));
        assert_eq!(
            f.set_password_hash("ghost", "h".into()),
            Err(UserError::NotFound)
        );
    }

    #[test]
    fn password_and_last_login_changes() {
        let mut f = file(&[("a", Role::Admin)]);
        let new = hash_password("another-pass").expect("hash");
        f.set_password_hash("a", new).expect("set");
        assert!(f.verify("a", "another-pass").is_some());
        assert!(f.verify("a", "password-1").is_none());
        f.touch_login("a", 1234);
        f.touch_login("ghost", 5);
        assert_eq!(f.get("a").and_then(|u| u.last_login_ms), Some(1234));
    }

    #[test]
    fn upsert_replaces_by_name() {
        let mut f = file(&[("a", Role::Viewer)]);
        let rec = |name: &str, role| UserRecord {
            name: name.into(),
            role,
            password_hash: "h".into(),
            last_login_ms: None,
        };
        f.upsert(rec("a", Role::Admin));
        f.upsert(rec("b", Role::Operator));
        assert_eq!(f.users.len(), 2);
        assert_eq!(f.users[0].role, Role::Admin);
    }

    #[test]
    fn save_and_load_round_trip() {
        let dir = std::env::temp_dir().join(format!("lanfold-users-test-{}", std::process::id()));
        let path = dir.join("users.toml");
        assert_eq!(
            UsersFile::load(&path).expect("missing is empty"),
            UsersFile::default()
        );
        let mut f = file(&[("armzi", Role::Operator)]);
        f.touch_login("armzi", 99);
        f.save(&path).expect("save");
        assert_eq!(UsersFile::load(&path).expect("load"), f);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).expect("meta").permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        std::fs::write(&path, "users = 5").expect("write");
        assert!(UsersFile::load(&path).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_role_cache_follows_the_file() {
        let dir = std::env::temp_dir().join(format!("lanfold-rolecache-{}", std::process::id()));
        let path = dir.join("users.toml");
        let _ = std::fs::remove_dir_all(&dir);
        let cache = RoleCache::default();
        assert_eq!(cache.role_of(&path, "a"), None, "no file: nobody is known");

        file(&[("a", Role::Admin), ("b", Role::Viewer)])
            .save(&path)
            .expect("save");
        assert_eq!(cache.role_of(&path, "a"), Some(Role::Admin));
        assert_eq!(cache.role_of(&path, "b"), Some(Role::Viewer));

        // Edited from outside (the command line): the next question sees it.
        let mut f = UsersFile::load(&path).expect("load");
        f.set_role("b", Role::Admin).expect("promote b");
        f.set_role("a", Role::Viewer).expect("demote a");
        f.save(&path).expect("save");
        assert_eq!(
            cache.role_of(&path, "a"),
            Some(Role::Viewer),
            "demoted behind its back"
        );
        assert_eq!(cache.role_of(&path, "b"), Some(Role::Admin));

        let mut f = UsersFile::load(&path).expect("load");
        f.users.retain(|u| u.name != "a");
        f.save(&path).expect("save");
        assert_eq!(cache.role_of(&path, "a"), None, "removed behind its back");

        std::fs::write(&path, "not toml {").expect("write");
        assert_eq!(
            cache.role_of(&path, "b"),
            None,
            "an unreadable file signs everybody out"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
