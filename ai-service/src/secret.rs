//! Encryption of the provider and gateway keys (spec 3.1–3.3).
//!
//! The master key comes from `XEXAM_AI_SECRET_KEY` or the key file `<XEXAM_AI_DATA>/secret.key` (created on first start).
//! From it two values are derived: the AEAD key (`SHA-256("xexam-ai aead v1" || master)`) and the key id (the first 16 hex
//! digits of `SHA-256("xexam-ai key id v1" || master)`). Secrets are sealed with XChaCha20-Poly1305, a random 24-byte
//! nonce each. The AAD binds a value to its row: v2 (every new seal) is `"xexam-ai-secret-v2:<connection id>:<name>"`, v1
//! (rows migrated from the single-connection settings of v1.2) is `"xexam-ai-secret-v1:<name>"`; a v1 row opens as it
//! is and is sealed again as v2 at the next rotation or copy.
//!
//! The three domain strings above are protocol constants and keep the service's former name on purpose: they must stay
//! byte-identical, because changing them changes the key id and the AAD, and every saved key would become unreadable.
//!
//! The master key, the derived key and every decrypted secret live in `Zeroizing` buffers. Nothing here is ever logged
//! except the path of the key file.
use base64::alphabet;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig, URL_SAFE_NO_PAD};
use base64::engine::DecodePaddingMode;
use base64::Engine as _;
use chacha20poly1305::aead::{Aead, Payload};
use chacha20poly1305::{KeyInit, XChaCha20Poly1305, XNonce};
use sha2::{Digest, Sha256};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

/// Name of the key file inside the AI data directory.
pub const KEY_FILE: &str = "secret.key";
/// Length of a nonce.
pub const NONCE_LEN: usize = 24;
/// AAD of the key of the external IP-location lookup (v1.4, `geo_settings`): a protocol constant like the three domain
/// strings above, so a stored key never opens as a provider key or the other way round.
pub const GEO_KEY_AAD: &[u8] = b"xexam-ai-geo-key-v1";

/// The two secret slots.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SecretName {
    ApiKey,
    GatewayKey,
}

impl SecretName {
    pub const ALL: [SecretName; 2] = [SecretName::ApiKey, SecretName::GatewayKey];

    /// The row name in `connection_secrets` (the same names the retired `secrets` table used).
    pub fn db(self) -> &'static str {
        match self {
            SecretName::ApiKey => "api_key",
            SecretName::GatewayKey => "gateway_key",
        }
    }

    /// The JSON name (`field` of the key errors).
    pub fn json(self) -> &'static str {
        match self {
            SecretName::ApiKey => "apiKey",
            SecretName::GatewayKey => "gatewayKey",
        }
    }

    pub fn from_db(s: &str) -> Option<SecretName> {
        match s {
            "api_key" => Some(SecretName::ApiKey),
            "gateway_key" => Some(SecretName::GatewayKey),
            _ => None,
        }
    }
}

/// Which row a secret belongs to: the connection, the slot and the AAD version the value was (or is to be) sealed with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SecretRef {
    pub connection_id: i64,
    pub name: SecretName,
    /// 2 = AAD with the connection id (every new seal); 1 = the migrated v1.2 rows
    pub aad_ver: u8,
}

impl SecretRef {
    /// The reference for a new seal (AAD v2).
    pub fn new(connection_id: i64, name: SecretName) -> SecretRef {
        SecretRef {
            connection_id,
            name,
            aad_ver: 2,
        }
    }

    /// The reference of a stored row (its own `aad_ver`; anything but 1 is v2).
    pub fn of_row(connection_id: i64, row: &crate::store::tables::SecretRow) -> SecretRef {
        SecretRef {
            connection_id,
            name: row.name,
            aad_ver: if row.aad_ver == 1 { 1 } else { 2 },
        }
    }

    fn aad(&self) -> Vec<u8> {
        if self.aad_ver == 1 {
            format!("xexam-ai-secret-v1:{}", self.name.db()).into_bytes()
        } else {
            format!(
                "xexam-ai-secret-v2:{}:{}",
                self.connection_id,
                self.name.db()
            )
            .into_bytes()
        }
    }
}

/// The loaded master key, as the two derived values. No `Debug`.
pub struct MasterKey {
    aead_key: Zeroizing<[u8; 32]>,
    key_id: String,
}

/// A sealed secret.
pub struct Sealed {
    pub nonce: [u8; NONCE_LEN],
    pub ciphertext: Vec<u8>,
}

/// Why a secret could not be opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SecretError;

impl MasterKey {
    /// Derives the AEAD key and the key id from 32 master-key bytes.
    pub fn from_master(master: &[u8; 32]) -> MasterKey {
        let mut h = Sha256::new();
        h.update(b"xexam-ai aead v1");
        h.update(master);
        let mut aead_key = Zeroizing::new([0u8; 32]);
        aead_key.copy_from_slice(&h.finalize());
        let mut h = Sha256::new();
        h.update(b"xexam-ai key id v1");
        h.update(master);
        let full = crate::util::hex(&h.finalize());
        MasterKey {
            aead_key,
            key_id: full.get(..16).unwrap_or_default().to_string(),
        }
    }

    /// The id of this key (16 hex digits), stored next to every secret it sealed.
    pub fn key_id(&self) -> &str {
        &self.key_id
    }

    fn cipher(&self) -> XChaCha20Poly1305 {
        // The key is always 32 bytes, so this cannot fail
        XChaCha20Poly1305::new_from_slice(self.aead_key.as_slice())
            .unwrap_or_else(|_| XChaCha20Poly1305::new(&Default::default()))
    }

    /// Seals `plain` for the row `r` with a fresh random nonce. Only the operating system's random source can make this
    /// fail; a nonce is never reused, so that is a panic (answered as `ai.internal`).
    pub fn seal(&self, r: &SecretRef, plain: &[u8]) -> Sealed {
        self.seal_aad(&r.aad(), plain)
    }

    /// [`MasterKey::seal`] with an explicit AAD (the geo key, `GEO_KEY_AAD`).
    pub fn seal_aad(&self, aad: &[u8], plain: &[u8]) -> Sealed {
        let mut nonce = [0u8; NONCE_LEN];
        getrandom::fill(&mut nonce).expect("the operating system's random source failed");
        let n = XNonce::from(nonce);
        let ciphertext = self
            .cipher()
            .encrypt(&n, Payload { msg: plain, aad })
            .expect("sealing an in-memory value cannot fail");
        Sealed { nonce, ciphertext }
    }

    /// Opens a value sealed with [`MasterKey::seal_aad`]: the key id must be this key's, the AAD the same, and the
    /// plain text UTF-8. Never panics.
    pub fn open_aad(
        &self,
        aad: &[u8],
        key_id: &str,
        nonce: &[u8],
        ciphertext: &[u8],
    ) -> Result<Zeroizing<String>, SecretError> {
        if key_id != self.key_id {
            return Err(SecretError);
        }
        let n = XNonce::try_from(nonce).map_err(|_| SecretError)?;
        let plain = Zeroizing::new(
            self.cipher()
                .decrypt(
                    &n,
                    Payload {
                        msg: ciphertext,
                        aad,
                    },
                )
                .map_err(|_| SecretError)?,
        );
        let text = std::str::from_utf8(&plain).map_err(|_| SecretError)?;
        Ok(Zeroizing::new(text.to_string()))
    }

    /// Opens a stored secret as the row `r` describes it. Never panics; a row sealed with another encryption key, another
    /// AAD, or damaged is a [`SecretError`].
    pub fn open(
        &self,
        r: &SecretRef,
        row: &crate::store::tables::SecretRow,
    ) -> Result<Zeroizing<Vec<u8>>, SecretError> {
        if row.key_id != self.key_id {
            return Err(SecretError);
        }
        let n = XNonce::try_from(row.nonce.as_slice()).map_err(|_| SecretError)?;
        let aad = r.aad();
        let plain = self
            .cipher()
            .decrypt(
                &n,
                Payload {
                    msg: &row.ciphertext,
                    aad: &aad,
                },
            )
            .map_err(|_| SecretError)?;
        Ok(Zeroizing::new(plain))
    }

    /// [`MasterKey::open`] for a key that is text (every provider and gateway key is).
    pub fn open_text(
        &self,
        r: &SecretRef,
        row: &crate::store::tables::SecretRow,
    ) -> Result<Zeroizing<String>, SecretError> {
        let plain = self.open(r, row)?;
        let text = std::str::from_utf8(&plain).map_err(|_| SecretError)?;
        Ok(Zeroizing::new(text.to_string()))
    }
}

/// Where the master key came from (for the startup line).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeySource {
    Env,
    File(PathBuf),
    Created(PathBuf),
}

/// Why no master key could be loaded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoadError {
    /// `XEXAM_AI_SECRET_KEY` is set but not 32 bytes in hex or base64
    InvalidEnv,
    /// The key file exists but is not valid
    InvalidFile(PathBuf),
    /// The key file is missing and could not be created
    CannotCreate(PathBuf, ErrorKind),
}

fn lenient(alpha: &alphabet::Alphabet) -> GeneralPurpose {
    GeneralPurpose::new(
        alpha,
        GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent),
    )
}

fn to_32(bytes: Zeroizing<Vec<u8>>) -> Option<Zeroizing<[u8; 32]>> {
    if bytes.len() != 32 {
        return None;
    }
    let mut out = Zeroizing::new([0u8; 32]);
    out.copy_from_slice(&bytes);
    Some(out)
}

/// Parses the value of `XEXAM_AI_SECRET_KEY`: 64 hex digits, or base64 / base64url (padding optional) of 32 bytes.
pub fn parse_env_key(value: &str) -> Option<Zeroizing<[u8; 32]>> {
    let v = value.trim();
    if v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()) {
        let mut out = Zeroizing::new([0u8; 32]);
        for (i, chunk) in v.as_bytes().chunks(2).enumerate() {
            let s = std::str::from_utf8(chunk).ok()?;
            *out.get_mut(i)? = u8::from_str_radix(s, 16).ok()?;
        }
        return Some(out);
    }
    for alpha in [&alphabet::STANDARD, &alphabet::URL_SAFE] {
        if let Ok(bytes) = lenient(alpha).decode(v) {
            if let Some(k) = to_32(Zeroizing::new(bytes)) {
                return Some(k);
            }
        }
    }
    None
}

/// Parses the content of the key file: 43 characters of base64url without padding, optionally one trailing newline.
pub fn parse_key_file(content: &[u8]) -> Option<Zeroizing<[u8; 32]>> {
    let text = std::str::from_utf8(content).ok()?;
    let text = text
        .strip_suffix("\r\n")
        .or_else(|| text.strip_suffix('\n'))
        .unwrap_or(text);
    if text.len() != 43 {
        return None;
    }
    to_32(Zeroizing::new(URL_SAFE_NO_PAD.decode(text).ok()?))
}

fn create_dir_private(dir: &Path) -> std::io::Result<()> {
    if dir.is_dir() {
        return Ok(());
    }
    let mut b = std::fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        b.mode(0o700);
    }
    b.create(dir)
}

fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    {
        if let Ok(d) = std::fs::File::open(dir) {
            let _ = d.sync_all();
        }
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
    }
}

/// Reads an existing key file; another process may still be writing it, so an incomplete file is re-read for a moment.
fn read_key_file(path: &Path) -> Result<Zeroizing<[u8; 32]>, LoadError> {
    let mut last = None;
    for _ in 0..50 {
        match std::fs::read(path) {
            Ok(bytes) => {
                let bytes = Zeroizing::new(bytes);
                if let Some(k) = parse_key_file(&bytes) {
                    return Ok(k);
                }
                if bytes.len() >= 43 {
                    return Err(LoadError::InvalidFile(path.to_path_buf()));
                }
                last = Some(());
            }
            Err(_) => last = Some(()),
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let _ = last;
    Err(LoadError::InvalidFile(path.to_path_buf()))
}

/// Writes a file that must not exist yet (mode 0600) and syncs it; an incomplete file is removed again.
fn write_new_file(path: &Path, content: &[u8]) -> std::io::Result<()> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path)?;
    let done = file.write_all(content).and_then(|_| file.sync_all());
    drop(file);
    if done.is_err() {
        let _ = std::fs::remove_file(path);
    }
    done
}

/// Creates the key file with a new random key; `None` when the file exists already. The key is written and synced under a
/// temporary name first, so a full disk or a power cut never leaves an empty or half-written key file behind.
fn create_key_file(path: &Path) -> Result<Option<Zeroizing<[u8; 32]>>, LoadError> {
    let cannot = |kind: ErrorKind| LoadError::CannotCreate(path.to_path_buf(), kind);
    let mut key = Zeroizing::new([0u8; 32]);
    let mut tag = [0u8; 8];
    if getrandom::fill(key.as_mut_slice()).is_err() || getrandom::fill(&mut tag).is_err() {
        return Err(cannot(ErrorKind::Other));
    }
    let mut text = Zeroizing::new(URL_SAFE_NO_PAD.encode(key.as_slice()));
    text.push('\n');
    let tmp = path.with_file_name(format!(".{KEY_FILE}.{}.tmp", crate::util::hex(&tag)));
    write_new_file(&tmp, text.as_bytes()).map_err(|e| cannot(e.kind()))?;
    let linked = std::fs::hard_link(&tmp, path);
    let _ = std::fs::remove_file(&tmp);
    let placed = match linked {
        Err(e) if e.kind() != ErrorKind::AlreadyExists => {
            // A file system without hard links: written in place
            write_new_file(path, text.as_bytes())
        }
        r => r,
    };
    match placed {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::AlreadyExists => return Ok(None),
        Err(e) => return Err(cannot(e.kind())),
    }
    if let Some(dir) = path.parent() {
        sync_dir(dir);
    }
    Ok(Some(key))
}

/// A key file without a single byte: an earlier start could not write it. It holds no more key than a missing file.
fn is_empty_file(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == 0)
}

/// Loads the master key: `XEXAM_AI_SECRET_KEY` when set (never falls back to the file then), else the key file, which
/// is created when missing or still empty (mode 0600 on unix; the data directory 0700).
pub fn load_master(
    env: Option<&str>,
    data_dir: &Path,
) -> Result<(MasterKey, KeySource), LoadError> {
    if let Some(v) = env.filter(|v| !v.trim().is_empty()) {
        return match parse_env_key(v) {
            Some(k) => Ok((MasterKey::from_master(&k), KeySource::Env)),
            None => Err(LoadError::InvalidEnv),
        };
    }
    let path = data_dir.join(KEY_FILE);
    if path.exists() {
        match read_key_file(&path) {
            Ok(k) => return Ok((MasterKey::from_master(&k), KeySource::File(path))),
            Err(e) if !is_empty_file(&path) => return Err(e),
            Err(_) => {
                tracing::warn!(
                    "The AI key file {} is empty (an earlier start could not write it); creating a new one",
                    path.display()
                );
                std::fs::remove_file(&path)
                    .map_err(|e| LoadError::CannotCreate(path.clone(), e.kind()))?;
            }
        }
    }
    create_dir_private(data_dir).map_err(|e| LoadError::CannotCreate(path.clone(), e.kind()))?;
    match create_key_file(&path)? {
        Some(k) => Ok((MasterKey::from_master(&k), KeySource::Created(path))),
        None => {
            let k = read_key_file(&path)?;
            Ok((MasterKey::from_master(&k), KeySource::File(path)))
        }
    }
}

/// Key format rule (3.3): 1–400 characters, each printable ASCII without space.
pub fn valid_key(key: &str) -> bool {
    let n = key.len();
    (1..=400).contains(&n) && key.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

/// The hint shown for a saved key: `…` + the last 4 characters when the key has at least 12, else empty.
pub fn hint(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    if chars.len() >= 12 {
        let tail: String = chars.get(chars.len() - 4..).unwrap_or(&[]).iter().collect();
        format!("…{tail}")
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(b: u8) -> MasterKey {
        MasterKey::from_master(&[b; 32])
    }

    fn row(k: &MasterKey, r: &SecretRef, plain: &[u8]) -> crate::store::tables::SecretRow {
        let s = k.seal(r, plain);
        crate::store::tables::SecretRow {
            name: r.name,
            key_id: k.key_id().to_string(),
            nonce: s.nonce.to_vec(),
            ciphertext: s.ciphertext,
            hint: String::new(),
            rev: 1,
            aad_ver: i64::from(r.aad_ver),
        }
    }

    #[test]
    fn round_trip_and_aad_binding() {
        let k = key(7);
        let r = SecretRef::new(3, SecretName::ApiKey);
        assert_eq!(r.aad_ver, 2);
        let stored = row(&k, &r, b"sk-test-fake-0000");
        assert_eq!(stored.ciphertext.len(), 17 + 16);
        let p = k.open_text(&r, &stored).expect("open");
        assert_eq!(p.as_str(), "sk-test-fake-0000");
        assert_eq!(&**k.open(&r, &stored).expect("bytes"), b"sk-test-fake-0000");
        // the row's own reference opens it too (aad_ver 2)
        assert!(k.open(&SecretRef::of_row(3, &stored), &stored).is_ok());
        // the same value presented as the other slot, or as another connection, does not open
        let other_slot = SecretRef::new(3, SecretName::GatewayKey);
        assert_eq!(k.open(&other_slot, &stored).map(|_| ()), Err(SecretError));
        let other_conn = SecretRef::new(4, SecretName::ApiKey);
        assert_eq!(k.open(&other_conn, &stored).map(|_| ()), Err(SecretError));
        // v2 does not open as v1
        let as_v1 = SecretRef { aad_ver: 1, ..r };
        assert!(k.open(&as_v1, &stored).is_err());
        // another master key does not open it either, and nothing panics on garbage
        assert!(key(8).open(&r, &stored).is_err());
        let mut bad = row(&k, &r, b"x");
        bad.nonce = vec![0u8; 3];
        assert!(k.open(&r, &bad).is_err());
        let mut bad = row(&k, &r, b"x");
        bad.ciphertext.clear();
        assert!(k.open(&r, &bad).is_err());
        // a row that names another key id is refused before any decryption
        let mut foreign = row(&k, &r, b"x");
        foreign.key_id = "0000000000000000".into();
        assert!(k.open(&r, &foreign).is_err());
        // two seals of the same value use different nonces
        let again = row(&k, &r, b"sk-test-fake-0000");
        assert_ne!(stored.nonce, again.nonce);
    }

    #[test]
    fn v1_rows_open_as_they_are_and_reseal_as_v2() {
        let k = key(7);
        // a migrated v1.2 row: AAD without the connection id, whatever connection it now belongs to
        let v1 = SecretRef {
            connection_id: 1,
            name: SecretName::GatewayKey,
            aad_ver: 1,
        };
        let stored = row(&k, &v1, b"gw-test-fake-1111");
        assert_eq!(stored.aad_ver, 1);
        let by_row = SecretRef::of_row(1, &stored);
        assert_eq!(by_row.aad_ver, 1);
        assert_eq!(
            k.open_text(&by_row, &stored).expect("v1").as_str(),
            "gw-test-fake-1111"
        );
        // the connection id is not part of a v1 AAD
        assert!(k.open(&SecretRef::of_row(9, &stored), &stored).is_ok());
        // an AAD v2 reference does not open a v1 row, so a copy must re-seal
        assert!(k
            .open(&SecretRef::new(1, SecretName::GatewayKey), &stored)
            .is_err());
        let plain = k.open_text(&by_row, &stored).expect("v1");
        let resealed = row(
            &k,
            &SecretRef::new(5, SecretName::GatewayKey),
            plain.as_bytes(),
        );
        assert_eq!(resealed.aad_ver, 2);
        assert!(k.open(&SecretRef::of_row(5, &resealed), &resealed).is_ok());
        assert!(k.open(&by_row, &resealed).is_err());
    }

    #[test]
    fn key_id_is_stable_and_differs_per_key() {
        assert_eq!(key(1).key_id(), key(1).key_id());
        assert_ne!(key(1).key_id(), key(2).key_id());
        assert!(crate::util::is_lower_hex(key(1).key_id(), 16));
    }

    #[test]
    fn env_key_formats() {
        let raw = [0x5au8; 32];
        let hex = crate::util::hex(&raw);
        assert_eq!(parse_env_key(&hex).map(|k| *k), Some(raw));
        assert_eq!(parse_env_key(&hex.to_uppercase()).map(|k| *k), Some(raw));
        let b64 = base64::engine::general_purpose::STANDARD.encode(raw);
        assert!(b64.ends_with('='));
        assert_eq!(parse_env_key(&b64).map(|k| *k), Some(raw));
        assert_eq!(
            parse_env_key(b64.trim_end_matches('=')).map(|k| *k),
            Some(raw)
        );
        let raw2 = [0xfbu8; 32];
        let url = URL_SAFE_NO_PAD.encode(raw2);
        assert!(url.contains('-') || url.contains('_'));
        assert_eq!(parse_env_key(&url).map(|k| *k), Some(raw2));
        assert!(parse_env_key("short").is_none());
        assert!(parse_env_key(&"zz".repeat(32)).is_none());
        assert!(parse_env_key(&URL_SAFE_NO_PAD.encode([1u8; 31])).is_none());
        assert!(parse_env_key(&URL_SAFE_NO_PAD.encode([1u8; 33])).is_none());
    }

    #[test]
    fn key_file_is_created_once_and_reused() {
        let dir = tempfile::tempdir().expect("tempdir");
        let data = dir.path().join("ai");
        let (k1, src1) = load_master(None, &data).expect("create");
        assert!(matches!(src1, KeySource::Created(_)));
        let (k2, src2) = load_master(None, &data).expect("reuse");
        assert!(matches!(src2, KeySource::File(_)));
        assert_eq!(k1.key_id(), k2.key_id());
        let content = std::fs::read_to_string(data.join(KEY_FILE)).expect("read");
        assert_eq!(content.trim_end().len(), 43);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(data.join(KEY_FILE))
                .expect("meta")
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
            let dmode = std::fs::metadata(&data).expect("meta").permissions().mode();
            assert_eq!(dmode & 0o777, 0o700);
        }
        // The env variable wins and never falls back to the file
        assert!(matches!(
            load_master(Some("not a key"), &data),
            Err(LoadError::InvalidEnv)
        ));
        let hex = crate::util::hex(&[3u8; 32]);
        let (k3, src3) = load_master(Some(&hex), &data).expect("env");
        assert_eq!(src3, KeySource::Env);
        assert_ne!(k3.key_id(), k1.key_id());
    }

    #[test]
    fn malformed_key_file_is_reported() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join(KEY_FILE), "x".repeat(60)).expect("write");
        assert!(matches!(
            load_master(None, dir.path()),
            Err(LoadError::InvalidFile(_))
        ));
    }

    #[test]
    fn an_empty_key_file_is_created_anew_and_other_broken_ones_are_kept() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join(KEY_FILE);
        std::fs::write(&path, b"").expect("write");
        let (k, src) = load_master(None, dir.path()).expect("created");
        assert_eq!(src, KeySource::Created(path.clone()));
        let text = std::fs::read_to_string(&path).expect("read");
        assert_eq!(text.trim_end().len(), 43);
        let (again, src) = load_master(None, dir.path()).expect("reused");
        assert_eq!(src, KeySource::File(path.clone()));
        assert_eq!(k.key_id(), again.key_id());
        // no temporary file stays behind
        let names: Vec<_> = std::fs::read_dir(dir.path())
            .expect("dir")
            .flatten()
            .map(|e| e.file_name())
            .collect();
        assert_eq!(names, [KEY_FILE]);
        // a file with any content may be a damaged key: never replaced
        for n in [10usize, 60] {
            std::fs::write(&path, "x".repeat(n)).expect("write");
            assert!(matches!(
                load_master(None, dir.path()),
                Err(LoadError::InvalidFile(_))
            ));
            assert_eq!(std::fs::read(&path).expect("read").len(), n);
        }
    }

    #[test]
    fn concurrent_creation_gives_one_key() {
        let dir = tempfile::tempdir().expect("tempdir");
        let data = dir.path().join("race");
        let d1 = data.clone();
        let d2 = data.clone();
        let t1 =
            std::thread::spawn(move || load_master(None, &d1).map(|(k, _)| k.key_id().to_string()));
        let t2 =
            std::thread::spawn(move || load_master(None, &d2).map(|(k, _)| k.key_id().to_string()));
        let a = t1.join().expect("join").expect("key");
        let b = t2.join().expect("join").expect("key");
        assert_eq!(a, b);
    }

    #[test]
    fn key_rules_and_hints() {
        assert!(valid_key("sk-demo-0000-1234"));
        assert!(!valid_key(""));
        assert!(!valid_key("has space"));
        assert!(!valid_key("tab\there"));
        assert!(!valid_key("ключ"));
        assert!(valid_key(&"a".repeat(400)));
        assert!(!valid_key(&"a".repeat(401)));
        assert_eq!(hint("sk-demo-0000-1234"), "…1234");
        assert_eq!(hint("short-key"), "");
        assert_eq!(hint("123456789012"), "…9012");
    }

    #[test]
    fn geo_key_seals_with_its_own_aad() {
        let k = key(1);
        let sealed = k.seal_aad(GEO_KEY_AAD, b"TESTKEY-geo-0123456789abcdef");
        let open = k
            .open_aad(GEO_KEY_AAD, k.key_id(), &sealed.nonce, &sealed.ciphertext)
            .expect("opens");
        assert_eq!(open.as_str(), "TESTKEY-geo-0123456789abcdef");
        // another AAD, another master key, another key id and a damaged ciphertext all fail
        assert!(k
            .open_aad(b"other", k.key_id(), &sealed.nonce, &sealed.ciphertext)
            .is_err());
        assert!(key(2)
            .open_aad(GEO_KEY_AAD, k.key_id(), &sealed.nonce, &sealed.ciphertext)
            .is_err());
        assert!(k
            .open_aad(
                GEO_KEY_AAD,
                "0000000000000000",
                &sealed.nonce,
                &sealed.ciphertext
            )
            .is_err());
        let mut bad = sealed.ciphertext.clone();
        if let Some(b) = bad.first_mut() {
            *b ^= 1;
        }
        assert!(k
            .open_aad(GEO_KEY_AAD, k.key_id(), &sealed.nonce, &bad)
            .is_err());
        assert!(k
            .open_aad(GEO_KEY_AAD, k.key_id(), &[0u8; 3], &sealed.ciphertext)
            .is_err());
        // the same plain text and a provider-key AAD do not open as a geo key
        let r = SecretRef::new(1, SecretName::ApiKey);
        let other = k.seal(&r, b"TESTKEY-geo-0123456789abcdef");
        assert!(k
            .open_aad(GEO_KEY_AAD, k.key_id(), &other.nonce, &other.ciphertext)
            .is_err());
    }
}
