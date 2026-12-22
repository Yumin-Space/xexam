//! v3.5 storage: a failed upgrade that is started again and again keeps one copy, a slow query does not stop the other
//! tasks of a one-worker runtime, and the store works on every kind of runtime. All content is made up.
mod common;

use common::*;
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use xexam_ai_service::config::JournalMode;
use xexam_ai_service::store::{Store, DB_FILE};

fn raw(dir: &Path) -> Connection {
    Connection::open(dir.join(DB_FILE)).expect("open")
}

fn schema_of(dir: &Path) -> String {
    raw(dir)
        .query_row("SELECT value FROM meta WHERE key = 'schema'", [], |r| {
            r.get(0)
        })
        .expect("schema")
}

fn copies(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir.join("backups"))
        .map(|d| d.filter_map(|e| e.ok()).map(|e| e.path()).collect())
        .unwrap_or_default();
    v.sort();
    v
}

#[test]
fn a_failing_upgrade_started_again_and_again_keeps_the_first_copy_only() {
    for journal in [JournalMode::Delete, JournalMode::Wal] {
        let dir = tempfile::tempdir().expect("dir");
        drop(Store::open(dir.path(), journal).expect("create"));
        // a schema-10 file whose upgrade fails: a trigger refuses the write of the new schema number
        raw(dir.path())
            .execute_batch(
                "ALTER TABLE connections DROP COLUMN effort_family;
                 ALTER TABLE chats DROP COLUMN pick_effort;
                 UPDATE meta SET value = '10' WHERE key = 'schema';
                 CREATE TRIGGER stop_here BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT, 'made-up stop'); END;",
            )
            .expect("fixture");
        let mut first: Option<(PathBuf, Vec<u8>)> = None;
        for start in 1..=3 {
            let err = match Store::open(dir.path(), journal) {
                Ok(_) => panic!("the upgrade must fail"),
                Err(e) => e,
            };
            assert!(
                err.starts_with("cannot upgrade the AI database") && err.contains("made-up stop"),
                "{err}"
            );
            assert_eq!(schema_of(dir.path()), "10", "rolled back");
            let now = copies(dir.path());
            assert_eq!(now.len(), 1, "start {start}: {now:?}");
            let bytes = std::fs::read(&now[0]).expect("copy");
            let (path, before) = first.get_or_insert((now[0].clone(), bytes.clone()));
            assert!(*path == now[0] && *before == bytes, "the first copy stays");
        }
        // repaired: the upgrade makes its own copy and keeps both
        raw(dir.path())
            .execute_batch("DROP TRIGGER stop_here;")
            .expect("repair");
        drop(Store::open(dir.path(), journal).expect("upgrade"));
        assert_eq!(schema_of(dir.path()), "11");
        assert_eq!(copies(dir.path()).len(), 2);
    }
}

// —— the store and the runtime ———————————————————————————————————————————————————————————————————————————————————————

const SLOW: Duration = Duration::from_millis(1500);

fn store(dir: &Path) -> Arc<Store> {
    Arc::new(Store::open(dir, JournalMode::Wal).expect("open"))
}

/// Runs `slow` (which blocks for [`SLOW`]) in one task and returns whether another task went through its timers first.
async fn other_task_wins(slow: impl FnOnce() + Send + 'static) -> bool {
    let (began, begins) = tokio::sync::oneshot::channel();
    let blocked = tokio::spawn(async move {
        let _ = began.send(());
        slow();
        Instant::now()
    });
    let other = tokio::spawn(async move {
        begins.await.expect("the slow task runs");
        for _ in 0..5 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        Instant::now()
    });
    let (blocked, other) = tokio::join!(blocked, other);
    other.expect("other") < blocked.expect("blocked")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn a_slow_database_call_does_not_stop_the_other_tasks_of_a_one_worker_runtime() {
    let dir = tempfile::tempdir().expect("dir");
    let s = store(dir.path());
    let a = s.clone();
    assert!(
        other_task_wins(move || {
            a.read(|_| {
                std::thread::sleep(SLOW);
                Ok(())
            })
            .expect("read")
        })
        .await,
        "read"
    );
    let a = s.clone();
    assert!(
        other_task_wins(move || {
            a.write(|_| {
                std::thread::sleep(SLOW);
                Ok::<(), rusqlite::Error>(())
            })
            .expect("write")
        })
        .await,
        "write"
    );
    // the wait for the lock counts too: another thread holds the store, a read and a checkpoint wait for it
    for checkpoint in [false, true] {
        let (holds, held) = std::sync::mpsc::channel();
        let b = s.clone();
        let holder = std::thread::spawn(move || {
            b.read(|_| {
                holds.send(()).expect("send");
                std::thread::sleep(SLOW);
                Ok(())
            })
            .expect("hold")
        });
        held.recv().expect("held");
        let a = s.clone();
        assert!(
            other_task_wins(move || {
                if checkpoint {
                    a.checkpoint_now().expect("checkpoint");
                } else {
                    a.read(|_| Ok(())).expect("read");
                }
            })
            .await,
            "waiting (checkpoint: {checkpoint})"
        );
        holder.join().expect("holder");
    }
}

/// A request over the real router answers while another one is held up in the database.
#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn healthz_answers_while_a_query_runs() {
    use tower::ServiceExt;
    let t = start().await;
    let router = t.router();
    let app = t.app.clone();
    let (began, begins) = tokio::sync::oneshot::channel();
    let slow = tokio::spawn(async move {
        app.0
            .store
            .read(|_| {
                let _ = began.send(());
                std::thread::sleep(SLOW);
                Ok(())
            })
            .expect("read");
        Instant::now()
    });
    let health = tokio::spawn(async move {
        begins.await.expect("the query runs");
        let req = axum::http::Request::get("/healthz")
            .body(axum::body::Body::empty())
            .expect("request");
        let status = router.oneshot(req).await.expect("answer").status();
        (status, Instant::now())
    });
    let (slow, health) = tokio::join!(slow, health);
    let (status, at) = health.expect("health");
    assert_eq!(status, 200);
    assert!(at < slow.expect("slow"), "healthz waited for the query");
}

fn use_store(s: &Store) {
    let n: i64 = s
        .write(|tx| tx.query_row("SELECT 1", [], |r| r.get(0)))
        .expect("write");
    assert_eq!(n, 1);
    s.read(|c| c.query_row("SELECT 1", [], |r| r.get::<_, i64>(0)))
        .expect("read");
    s.checkpoint_now().expect("checkpoint");
}

#[tokio::test]
async fn the_store_works_on_a_current_thread_runtime_and_its_blocking_threads() {
    let dir = tempfile::tempdir().expect("dir");
    let s = store(dir.path());
    use_store(&s);
    tokio::task::spawn_blocking(move || use_store(&s))
        .await
        .expect("blocking thread");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn the_store_works_on_every_thread_of_a_multi_thread_runtime() {
    let dir = tempfile::tempdir().expect("dir");
    let s = store(dir.path());
    // the thread of `block_on`, a worker, a blocking thread
    use_store(&s);
    let a = s.clone();
    tokio::spawn(async move { use_store(&a) })
        .await
        .expect("worker");
    tokio::task::spawn_blocking(move || use_store(&s))
        .await
        .expect("blocking thread");
}

#[test]
fn the_store_works_without_a_runtime() {
    let dir = tempfile::tempdir().expect("dir");
    use_store(&store(dir.path()));
}
