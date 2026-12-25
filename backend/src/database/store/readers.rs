//! v3.8: a few extra connections that only read, for the large pure reads (the question library, the bank list, study records,
//! progress, pictures, the activity log), so an import or another large read does not make them wait for the one main
//! connection. [`Store::read_small`] is for the short reads nearly every request starts with (who is signed in, what they may
//! see, the polled digests): they use a reader that is free right now and never queue behind a large read.
//!
//! - Only in WAL mode: there a reader and the writer do not block each other. In any other mode, and whenever a reader cannot
//!   be opened or fails, [`Store::read`] uses the main connection.
//! - One read is one read transaction: all its statements see the same state, the last one committed when it starts. A write
//!   that has returned is always seen.
//! - Everything that writes, reads together with a write, or relies on `PRAGMA data_version` (the leaderboard cache) stays on
//!   the main connection.
//! - The readers are opened at their first use and are closed before the main connection (field order in [`Store`]), which can
//!   then still clean up the `-wal` file.
use super::Store;
use crate::error::DbError;
use rusqlite::{Connection, OpenFlags};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, TryLockError};
use std::time::Duration;

/// How many extra connections there are.
const READERS: usize = 2;
/// `PRAGMA cache_size` of each (negative = KiB).
const READER_CACHE_KIB: i64 = -8192;

pub(super) struct Readers {
    path: PathBuf,
    /// Empty = none (not in WAL mode); `None` = not open yet
    slots: Vec<Mutex<Option<Connection>>>,
    /// Which one to wait for when all are busy
    next: AtomicUsize,
    warned: AtomicBool,
}

impl Readers {
    pub(super) fn new(path: &Path, wal: bool) -> Readers {
        Readers {
            path: path.to_path_buf(),
            slots: (0..if wal { READERS } else { 0 })
                .map(|_| Mutex::new(None))
                .collect(),
            next: AtomicUsize::new(0),
            warned: AtomicBool::new(false),
        }
    }

    /// A free reader; when all are busy, with `wait` the next one in turn once it is free. `None`: there is none.
    fn slot(&self, wait: bool) -> Option<MutexGuard<'_, Option<Connection>>> {
        for slot in &self.slots {
            match slot.try_lock() {
                Ok(g) => return Some(g),
                Err(TryLockError::Poisoned(e)) => return Some(e.into_inner()),
                Err(TryLockError::WouldBlock) => {}
            }
        }
        if !wait {
            return None;
        }
        let turn = self.next.fetch_add(1, Ordering::Relaxed);
        let slot = self.slots.get(turn.checked_rem(self.slots.len())?)?;
        Some(slot.lock().unwrap_or_else(|e| e.into_inner()))
    }

    fn open(&self) -> rusqlite::Result<Connection> {
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let conn = Connection::open_with_flags(&self.path, flags)?;
        conn.busy_timeout(Duration::from_millis(5000))?;
        conn.pragma_update(None, "query_only", "ON")?;
        conn.pragma_update(None, "cache_size", READER_CACHE_KIB)?;
        Ok(conn)
    }

    /// Runs `f` in one read transaction. `None`: there is no (free) reader, or SQLite refused; the caller uses the main
    /// connection.
    fn run<T>(
        &self,
        wait: bool,
        f: &mut impl FnMut(&Connection) -> Result<T, DbError>,
    ) -> Option<Result<T, DbError>> {
        let mut slot = self.slot(wait)?;
        let failed = |e: &dyn std::fmt::Display| {
            if !self.warned.swap(true, Ordering::Relaxed) {
                tracing::warn!("a read-only database connection failed ({e}); using the main one");
            }
        };
        let conn = match slot.take() {
            Some(c) => c,
            None => match self.open() {
                Ok(c) => c,
                Err(e) => {
                    failed(&e);
                    return None;
                }
            },
        };
        // While `f` runs the connection is not in the slot: after a panic or an error it is closed, never used again
        let result = conn
            .execute_batch("BEGIN DEFERRED")
            .map_err(DbError::from)
            .and_then(|()| f(&conn));
        if let Err(DbError::Sqlite(e)) = &result {
            failed(e);
            return None;
        }
        if conn.execute_batch("COMMIT").is_ok() {
            *slot = Some(conn);
        }
        Some(result)
    }

    /// Closes them all (they open again when needed).
    pub(super) fn close(&self) {
        for slot in &self.slots {
            slot.lock().unwrap_or_else(|e| e.into_inner()).take();
        }
    }
}

impl Store {
    /// Runs the pure read `f` on a snapshot of the database (see the module text). It may run twice: a read that fails on an
    /// extra connection is done again on the main one.
    pub(super) fn read<T>(
        &self,
        mut f: impl FnMut(&Connection) -> Result<T, DbError>,
    ) -> Result<T, DbError> {
        match self.readers.run(true, &mut f) {
            Some(done) => done,
            None => f(&self.lock()),
        }
    }

    /// [`Store::read`] for a short read: when every reader is busy it uses the main connection instead of waiting for one.
    pub(super) fn read_small<T>(
        &self,
        mut f: impl FnMut(&Connection) -> Result<T, DbError>,
    ) -> Result<T, DbError> {
        match self.readers.run(false, &mut f) {
            Some(done) => done,
            None => f(&self.lock()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::{JournalMode, SystemClock};
    use std::sync::{mpsc, Arc};

    fn open(dir: &Path, mode: JournalMode) -> Store {
        Store::open_with(&dir.join("x.db"), Arc::new(SystemClock), mode).expect("open")
    }

    fn put(c: &Connection, key: &str) {
        c.execute("INSERT INTO meta(key, value) VALUES(?1, 'x')", [key])
            .expect("insert");
    }

    fn keys(c: &Connection) -> Result<i64, DbError> {
        Ok(
            c.query_row("SELECT COUNT(*) FROM meta WHERE key LIKE 'k%'", [], |r| {
                r.get(0)
            })?,
        )
    }

    #[test]
    fn a_read_does_not_wait_for_a_write_and_sees_what_is_committed() {
        let dir = tempfile::tempdir().expect("tempdir");
        let s = open(dir.path(), JournalMode::Wal);
        put(&s.lock(), "k1");
        assert_eq!(s.read(keys).expect("read"), 1, "a finished write is seen");
        let g = s.lock();
        g.execute_batch("BEGIN IMMEDIATE").expect("begin");
        put(&g, "k2");
        // The main connection is locked by this very thread: waiting for it would hang here
        assert_eq!(s.read(keys).expect("read"), 1);
        g.execute_batch("COMMIT").expect("commit");
        assert_eq!(s.read(keys).expect("read"), 2);
    }

    #[test]
    fn one_read_sees_one_state() {
        let dir = tempfile::tempdir().expect("tempdir");
        let s = open(dir.path(), JournalMode::Wal);
        let (before, after) = s
            .read(|c| {
                let before = keys(c)?;
                put(&s.lock(), "k1");
                Ok((before, keys(c)?))
            })
            .expect("read");
        assert_eq!((before, after), (0, 0));
        assert_eq!(s.read(keys).expect("read"), 1);
    }

    #[test]
    fn readers_never_write_and_more_reads_than_readers_take_turns() {
        let dir = tempfile::tempdir().expect("tempdir");
        let s = Arc::new(open(dir.path(), JournalMode::Wal));
        // Refused on the reader, then done by the main connection: the fallback
        let mut tries = 0;
        s.read(|c| {
            tries += 1;
            c.execute("INSERT INTO meta(key, value) VALUES('k0', 'x')", [])?;
            Ok(())
        })
        .expect("fallback");
        assert_eq!(tries, 2);
        let (tx, rx) = mpsc::channel();
        let threads: Vec<_> = (0..READERS * 4)
            .map(|_| {
                let (s, tx) = (s.clone(), tx.clone());
                std::thread::spawn(move || {
                    let n = s.read(|c| {
                        std::thread::sleep(Duration::from_millis(5));
                        keys(c)
                    });
                    tx.send(n.expect("read")).expect("send");
                })
            })
            .collect();
        for t in threads {
            t.join().expect("thread");
        }
        drop(tx);
        assert_eq!(rx.iter().collect::<Vec<_>>(), vec![1; READERS * 4]);
    }

    #[test]
    fn a_short_read_waits_neither_for_a_write_nor_for_large_reads() {
        let dir = tempfile::tempdir().expect("tempdir");
        let s = open(dir.path(), JournalMode::Wal);
        put(&s.lock(), "k1");
        let g = s.lock();
        // The main connection is locked by this very thread
        assert_eq!(s.read_small(keys).expect("a free reader"), 1);
        drop(g);
        // Every reader is in use by this thread: waiting for one would hang here
        let busy: Vec<_> = s
            .readers
            .slots
            .iter()
            .map(|m| m.lock().expect("reader"))
            .collect();
        assert_eq!(s.read_small(keys).expect("the main connection"), 1);
        drop(busy);
    }

    #[test]
    fn a_signed_in_request_does_not_wait_for_an_import() {
        let dir = tempfile::tempdir().expect("tempdir");
        let s = open(dir.path(), JournalMode::Wal);
        s.create_session(&crate::database::NewSession {
            token_hash: "h1",
            user_id: 1,
            now: 100,
            expires_at: 200,
            remember: true,
            ip: None,
            ua: None,
            device_id: None,
        })
        .expect("session");
        let before = s.account_stamps(1).expect("stamps");
        // The main connection is locked by this very thread, in the middle of a write: waiting for it would hang here
        let g = s.lock();
        g.execute_batch("BEGIN IMMEDIATE; DELETE FROM sessions")
            .expect("write");
        assert!(s.session_user_ro("h1").expect("session").is_some());
        let v = s.viewer(1).expect("viewer");
        assert!(v.admin);
        s.library_stamp_as(&v).expect("library");
        s.categories_stamp_as(&v).expect("categories");
        assert_eq!(s.account_stamps(1).expect("stamps"), before);
        g.execute_batch("COMMIT").expect("commit");
        drop(g);
        // A sign-out that has returned is seen at once
        assert!(s.session_user_ro("h1").expect("session").is_none());
    }

    #[test]
    fn a_panic_and_a_missing_file_leave_the_store_usable() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut s = open(dir.path(), JournalMode::Wal);
        for _ in 0..READERS + 1 {
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                s.read(|_| -> Result<(), DbError> { panic!("made up") })
            }));
            assert!(r.is_err());
        }
        assert_eq!(s.read(keys).expect("read"), 0);
        s.readers = Readers::new(&dir.path().join("none/x.db"), true);
        assert_eq!(s.read(keys).expect("the main connection"), 0);
        assert!(!dir.path().join("none").exists());
    }

    #[test]
    fn without_wal_there_is_one_connection() {
        let dir = tempfile::tempdir().expect("tempdir");
        let s = open(dir.path(), JournalMode::Delete);
        assert!(s.readers.slots.is_empty());
        put(&s.lock(), "k1");
        assert_eq!(s.read(keys).expect("read"), 1);
    }

    #[test]
    fn readers_leave_the_file_alone_and_do_not_hold_up_the_checkpoint() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = dir.path().join("x.db");
        drop(open(dir.path(), JournalMode::Wal));
        let bytes = std::fs::read(&db).expect("bytes");
        let s = open(dir.path(), JournalMode::Wal);
        assert_eq!(s.read(keys).expect("read"), 0);
        drop(s);
        assert_eq!(std::fs::read(&db).expect("bytes"), bytes);
        let wal = dir.path().join("x.db-wal");
        assert!(!wal.exists(), "the main connection closed last");
        let s = open(dir.path(), JournalMode::Wal);
        put(&s.lock(), "k1");
        assert_eq!(s.read(keys).expect("read"), 1);
        let done = s.checkpoint().expect("checkpoint").expect("wal");
        assert!(!done.busy);
        assert_eq!(std::fs::metadata(&wal).expect("wal").len(), 0);
        assert_eq!(s.read(keys).expect("read"), 1, "open again");
    }
}
