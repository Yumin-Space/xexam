//! v3.5: statements of the guides that follow the code or the registries, in the three languages.
use std::fs;
use std::path::PathBuf;

const LANGS: [&str; 3] = ["en", "ja", "zh-CN"];

fn repo(rel: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(rel);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The log line of a failed upgrade is quoted as `main.rs` writes it.
#[test]
fn the_guides_quote_the_message_of_a_failed_upgrade() {
    assert!(repo("backend/src/main.rs").contains("Nothing was changed; a copy is kept at {}."));
    for lang in LANGS {
        for file in ["database.md", "migration.md"] {
            let text = repo(&format!("docs/{lang}/{file}"));
            assert!(
                text.contains("Nothing was changed; a copy is kept at <"),
                "{lang}/{file}"
            );
            assert!(
                !text.contains("Nothing was changed; the copy"),
                "{lang}/{file}"
            );
        }
    }
}

/// The guides that say who removes a backup copy name the exception of v3.5 (the repeated copy of a failed upgrade).
#[test]
fn the_guides_do_not_promise_that_every_copy_stays() {
    for (lang, old) in [
        ("en", ["The program never deletes", "never prunes them"]),
        (
            "ja",
            [
                "これらのファイルを削除することはありません",
                "これらを削除することはありません",
            ],
        ),
        ("zh-CN", ["程序永远不会删除", "程序从不清理"]),
    ] {
        for file in ["database.md", "deployment.md", "security.md"] {
            let text = repo(&format!("docs/{lang}/{file}"));
            for o in old {
                assert!(!text.contains(o), "{lang}/{file}: {o}");
            }
            assert!(text.contains("v3.5"), "{lang}/{file}");
        }
    }
}

/// The GHCR packages of the frontend and the backend are public: no step for them asks for a login. (The old single image
/// `ghcr.io/yumin-space/xexam` is another package and stays private.)
#[test]
fn the_ghcr_images_need_no_login() {
    for lang in LANGS {
        let text = repo(&format!("docs/{lang}/migration.md"));
        let block = text
            .split("```")
            .find(|b| b.contains("ghcr.io/yumin-space/xexam-backend:v0.4"))
            .unwrap_or_else(|| panic!("{lang}: the way back to v0.4"));
        assert!(!block.contains("docker login"), "{lang}");
        for (n, line) in text.lines().enumerate() {
            let new_images = line.contains("yuminspace/xexam-backend")
                || line.contains("ghcr.io/yumin-space/xexam-backend");
            let private = ["private mirror", "非公開のミラー", "私有的镜像副本"]
                .iter()
                .any(|w| line.contains(w));
            assert!(!(new_images && private), "{lang}/migration.md:{}", n + 1);
        }
        let dev = repo(&format!("docs/{lang}/development.md"));
        for w in ["private mirror", "非公開のミラー", "私有镜像副本"] {
            assert!(!dev.contains(w), "{lang}/development.md: {w}");
        }
    }
}
