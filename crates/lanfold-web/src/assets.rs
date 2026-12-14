//! The frontend: `web/dist` embedded in the binary (rust-embed), or a directory
//! given with `web_root` for development.

use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};

use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "../../web/dist"]
#[allow_missing = true]
struct Embedded;

#[derive(Debug)]
pub struct Asset {
    pub body: Cow<'static, [u8]>,
    pub mime: String,
}

#[derive(Debug, Clone)]
pub enum Assets {
    Embedded,
    Dir(PathBuf),
}

impl Assets {
    /// `path` is relative, without a leading slash (`assets/app.js`, `index.html`).
    pub fn get(&self, path: &str) -> Option<Asset> {
        match self {
            Self::Embedded => Embedded::get(path).map(|f| Asset {
                mime: f.metadata.mimetype().to_owned(),
                body: f.data,
            }),
            Self::Dir(root) => {
                let rel = safe_relative(path)?;
                let full = root.join(&rel);
                let body = std::fs::read(&full).ok()?;
                Some(Asset {
                    mime: mime_for(&full),
                    body: Cow::Owned(body),
                })
            }
        }
    }
}

/// Only plain components: no `..`, no absolute paths, no drive letters.
fn safe_relative(path: &str) -> Option<PathBuf> {
    if path.contains('\\') || path.contains('\0') {
        return None;
    }
    let p = Path::new(path);
    p.components()
        .all(|c| matches!(c, Component::Normal(_)))
        .then(|| p.to_path_buf())
}

fn mime_for(path: &Path) -> String {
    match path.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html",
        Some("js" | "mjs") => "text/javascript",
        Some("css") => "text/css",
        Some("json") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("txt") => "text/plain",
        _ => "application/octet-stream",
    }
    .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal() {
        assert!(safe_relative("assets/app.js").is_some());
        assert!(safe_relative("../secret").is_none());
        assert!(safe_relative("a/../../b").is_none());
        assert!(safe_relative("/etc/passwd").is_none());
        assert!(safe_relative("a\\b").is_none());
        assert!(safe_relative("C:/x").is_none() || cfg!(unix));
    }

    #[test]
    fn dir_assets_read_files_and_refuse_escapes() {
        let dir = std::env::temp_dir().join(format!("lanfold-assets-test-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("assets")).expect("mkdir");
        std::fs::write(dir.join("index.html"), "<h1>hi</h1>").expect("write");
        std::fs::write(dir.join("assets/a.js"), "1").expect("write");
        let a = Assets::Dir(dir.clone());
        assert_eq!(
            a.get("index.html").map(|x| x.mime).as_deref(),
            Some("text/html")
        );
        assert_eq!(
            a.get("assets/a.js").map(|x| x.mime).as_deref(),
            Some("text/javascript")
        );
        assert!(a.get("missing").is_none());
        assert!(a.get("../Cargo.toml").is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
