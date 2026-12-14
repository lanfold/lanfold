//! Users and passwords. Users live in a TOML file (mode 0600) with argon2id
//! hashes; the file is re-read on every login so `lanfold-web user add` works
//! without a restart. (SQLite, per the brief, arrives with the audit log.)

use std::io;
use std::path::Path;
use std::sync::OnceLock;

use argon2::{Argon2, PasswordHasher, PasswordVerifier};
use lanfold_proto::api::Role;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserRecord {
    pub name: String,
    pub role: Role,
    pub password_hash: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsersFile {
    #[serde(default)]
    pub users: Vec<UserRecord>,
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
        let tmp = path.with_extension("tmp");
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(&tmp)?.write_all(text.as_bytes())?;
        std::fs::rename(&tmp, path)
    }

    /// Adds the user or replaces the existing one with the same name.
    pub fn upsert(&mut self, record: UserRecord) {
        match self.users.iter_mut().find(|u| u.name == record.name) {
            Some(existing) => *existing = record,
            None => self.users.push(record),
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

#[cfg(test)]
mod tests {
    use super::*;

    fn file_with(name: &str, pw: &str, role: Role) -> UsersFile {
        UsersFile {
            users: vec![UserRecord {
                name: name.to_owned(),
                role,
                password_hash: hash_password(pw).expect("hash"),
            }],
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
        let f = file_with("armzi", "pw1", Role::Admin);
        assert_eq!(f.verify("armzi", "pw1").map(|u| u.role), Some(Role::Admin));
        assert!(f.verify("armzi", "wrong").is_none());
        assert!(f.verify("nobody", "pw1").is_none());
        assert!(f.verify("", "").is_none());
    }

    #[test]
    fn upsert_replaces_by_name() {
        let mut f = file_with("a", "x", Role::Viewer);
        f.upsert(UserRecord {
            name: "a".into(),
            role: Role::Admin,
            password_hash: "h".into(),
        });
        f.upsert(UserRecord {
            name: "b".into(),
            role: Role::Operator,
            password_hash: "h".into(),
        });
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
        let f = file_with("armzi", "pw", Role::Operator);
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
}
