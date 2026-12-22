//! v3.5: a variable that `.env.example` offers for the backend really reaches the container. Compose hands a variable to a
//! service only when its `environment:` block has the key, so a name that stands in a comment only is lost without an error
//! (that is how `XEXAM_PUSH_SUBJECT` and `XEXAM_PUSH_VAPID_KEY` were lost up to v3.4).

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// The optional settings of the backend: every compose file that runs it passes them, without a value of its own.
const PASSED_WHEN_SET: [&str; 5] = [
    "XEXAM_SQLITE_JOURNAL",
    "XEXAM_COOKIE_SECURE",
    "XEXAM_LOG",
    "XEXAM_PUSH_SUBJECT",
    "XEXAM_PUSH_VAPID_KEY",
];
const PASSED_ALWAYS: [&str; 4] = [
    "XEXAM_ALLOWED_HOSTS",
    "XEXAM_ALLOWED_ORIGINS",
    "XEXAM_ALLOW_ANY_HOST",
    "XEXAM_PARSE_TIMEOUT_SECS",
];

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("repo root")
        .to_path_buf()
}

fn read(path: &str) -> String {
    let p = repo().join(path);
    std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()))
}

/// The keys (with their value text) of `services: backend: environment:`; comments do not count.
fn backend_environment(compose: &str) -> Vec<(String, String)> {
    let (mut service, mut block) = (String::new(), String::new());
    let mut keys = Vec::new();
    for line in compose.lines() {
        let text = line.trim_start();
        if text.is_empty() || text.starts_with('#') {
            continue;
        }
        let Some((key, value)) = text.split_once(':') else {
            continue;
        };
        match line.len() - text.len() {
            0 => (service, block) = (String::new(), String::new()),
            2 => (service, block) = (key.to_string(), String::new()),
            4 => block = key.to_string(),
            6 if service == "backend" && block == "environment" => {
                keys.push((key.to_string(), value.trim().to_string()))
            }
            _ => {}
        }
    }
    keys
}

#[test]
fn the_compose_files_pass_every_backend_setting() {
    let example = read("docker/.env.example");
    let offered: BTreeSet<&str> = example
        .lines()
        .filter_map(|l| l.trim_start_matches(['#', ' ']).split_once('='))
        .map(|(name, _)| name)
        .collect();
    for name in PASSED_WHEN_SET.iter().chain(&PASSED_ALWAYS) {
        assert!(offered.contains(name), ".env.example does not show {name}");
    }
    for file in [
        "docker/docker-compose.yml",
        "docker/docker-compose.build.yml",
        "docker/docker-compose.backend.yml",
    ] {
        let env = backend_environment(&read(file));
        for name in PASSED_ALWAYS {
            assert!(
                env.iter().any(|(k, _)| k == name),
                "{file} does not pass {name} to the backend"
            );
        }
        for name in PASSED_WHEN_SET {
            let value = env.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
            // An empty value in the file = passed only when .env sets it, so unset stays unset
            assert_eq!(value, Some(""), "{file}: {name}");
        }
    }
}
