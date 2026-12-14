//! Parser for `os-release(5)`.

use crate::info::OsInfo;

pub(crate) fn parse(content: &str) -> OsInfo {
    let mut info = OsInfo::default();
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, raw)) = line.split_once('=') else {
            continue;
        };
        let value = unquote(raw.trim());
        if value.is_empty() {
            continue;
        }
        match key.trim() {
            "ID" => info.id = Some(value),
            "ID_LIKE" => info.id_like = value.split_whitespace().map(str::to_owned).collect(),
            "VERSION_ID" => info.version_id = Some(value),
            "PRETTY_NAME" => info.pretty_name = Some(value),
            _ => {}
        }
    }
    info
}

/// Strips shell-style quoting as `os-release(5)` allows: double quotes with
/// backslash escapes, single quotes verbatim, or a bare word.
fn unquote(raw: &str) -> String {
    if let Some(inner) = raw.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                if let Some(next) = chars.next() {
                    out.push(next);
                }
            } else {
                out.push(c);
            }
        }
        out
    } else if let Some(inner) = raw.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        inner.to_owned()
    } else {
        raw.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_quoted_and_bare_values() {
        let info = parse(
            "# comment\nPRETTY_NAME=\"Debian GNU/Linux 13 (trixie)\"\nID=debian\n\
             VERSION_ID='13'\nID_LIKE=\"rhel centos fedora\"\nNAME=\"a \\\"b\\\"\"\n",
        );
        assert_eq!(info.id.as_deref(), Some("debian"));
        assert_eq!(info.version_id.as_deref(), Some("13"));
        assert_eq!(
            info.pretty_name.as_deref(),
            Some("Debian GNU/Linux 13 (trixie)")
        );
        assert_eq!(info.id_like, ["rhel", "centos", "fedora"]);
    }

    #[test]
    fn ignores_malformed_lines() {
        let info = parse("garbage\n=\nID=\nID=arch\n");
        assert_eq!(info.id.as_deref(), Some("arch"));
    }
}
