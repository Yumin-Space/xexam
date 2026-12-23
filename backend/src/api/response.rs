//! Unified response construction: every reply carries Content-Type, Content-Length, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
//! and no `Server` header. A HEAD reply has exactly the same headers as GET (including the real Content-Length), just without a body.
use super::json::py_json;
use crate::error::AppError;
use axum::body::Body;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use serde_json::{json, Value};

pub const JSON_CT: &str = "application/json; charset=utf-8";
pub const TEXT_CT: &str = "text/plain; charset=utf-8";

pub const MSG_UPLOAD_TOO_LARGE: &str =
    "文件太大了（最大 80 MB）。请把图片存小一点，或者分成两个题库文件。";
pub const MSG_PENDING_GONE: &str = "这次上传的预览已经过期或已被处理，请重新上传。";
pub const MSG_SHUTDOWN_DISABLED: &str = "在 Docker 里请用 docker compose stop 停止容器。";
pub const MSG_INTERNAL: &str = "服务器内部出错，请稍后再试。";
pub const MSG_UPLOAD_INCOMPLETE: &str = "文件是空的，或者没有上传完整。";
// v0.5
pub const MSG_BANK_NOT_FOUND: &str = "这个题库不存在（可能已被删除），请刷新页面后再试。";
pub const MSG_RECORD_NOT_FOUND: &str = "这条考试记录不存在（可能已被删除），请刷新页面后再试。";
pub const MSG_BAD_TARGET: &str = "上传目标不对，请刷新页面后再试。";
pub const MSG_BAD_REQUEST: &str = "请求的格式不对。";
pub const MSG_BAD_SETTINGS: &str = "设置的值不对。";
// v0.6
pub const MSG_SIGN_IN_REQUIRED: &str = "请先登录。";
pub const MSG_ADMIN_ONLY: &str = "只有管理员可以进行这个操作。";
pub const MSG_BAD_LOGIN: &str = "邮箱或密码不对。";
pub const MSG_TOO_MANY_LOGINS: &str = "登录失败次数太多，请稍后再试。";
pub const MSG_PASSWORD_CHANGE_REQUIRED: &str = "请先设置新密码。";
pub const MSG_SAME_PASSWORD: &str = "新密码不能和原来的一样。";
pub const MSG_BAD_USERNAME: &str = "邮箱不对：1–40 个字符，只能用字母、数字和 . _ - @。";
pub const MSG_BAD_PASSWORD: &str = "密码需要 8–128 个字符。";
pub const MSG_USERNAME_TAKEN: &str = "这个邮箱已经有人用了。";
/// v2.6 display name (`POST /api/auth/name`, `POST /api/auth/password`): empty, rule broken, taken (409), required first
pub const MSG_NAME_EMPTY: &str = "请输入用户名。";
pub const MSG_NAME_BAD: &str = "用户名最多 20 个字，不能包含 @ 或控制字符。";
pub const MSG_NAME_TAKEN: &str = "这个用户名已经有人用了。";
pub const MSG_NAME_REQUIRED: &str = "请先设置用户名。";
pub const MSG_USER_NOT_FOUND: &str = "这个用户不存在（可能已被删除），请刷新页面后再试。";
pub const MSG_LAST_ADMIN: &str = "至少要保留一个启用的管理员。";
pub const MSG_NOT_YOURSELF: &str = "不能对自己的账户做这个操作。";
pub const MSG_WRONG_PASSWORD: &str = "当前密码不对。";
// v0.6.5
pub const MSG_EXAM_QUESTIONS_GONE: &str = "这场考试的题目已经被删除，成绩没有保存。";
/// 403: a plain user without the "can manage question banks" permission on a bank management route
pub const MSG_NO_BANK_PERMISSION: &str = "你没有管理题库的权限，请联系管理员。";
/// 403: a plain user without the "download question banks" permission (the frontend translates it)
pub const MSG_NO_DOWNLOAD_PERMISSION: &str = "你没有下载题库的权限，请联系管理员。";
/// 403: a bank manager updating or deleting a bank that an administrator or another user uploaded
pub const MSG_NOT_BANK_OWNER: &str = "这个题库不是你上传的，只能更新或删除你自己上传的题库。";
/// 400: `"banks"` of POST /api/users/create or /api/users/update names a bank that does not exist
pub const MSG_UNKNOWN_BANKS: &str = "选择的题库中有不存在的（可能已被删除），请刷新页面后再试。";
// v0.8
/// 409: an AI+ feature switch of a user (POST /api/users/update with "ai", POST /api/users/create with "ai": true) while
/// AI+ is not available (ai-service not connected, or the AI+ feature off in AI settings)
pub const MSG_AI_SERVICE_OFF: &str = "请先在 AI 设置里开启 AI+ 功能。";
// v1.1
/// 400: an Excel upload or confirmation aimed at an AI-generated bank (the frontend maps it to `banks.err.aiBank`)
pub const MSG_AI_BANK_IMPORT: &str = "AI 生成的题库不能用 Excel 更新。";
/// 400: a sheet deletion that names every sheet of the bank (the frontend maps it to `banks.err.sheetsAll`)
pub const MSG_SHEETS_ALL: &str = "要删除全部工作表，请删除整个题库。";
/// 400: a sheet deletion aimed at an AI-generated bank (the frontend maps it to `banks.err.aiSheets`)
pub const MSG_AI_BANK_SHEETS: &str = "AI 题集只有一个工作表，请删除整个题库。";
/// `"code"` of the [`MSG_AI_SERVICE_OFF`] answer (the frontend translates by it)
pub const CODE_AI_SERVICE_OFF: &str = "ai.serviceOff";

// v3.1 (each answer carries a `"code"`, see `AppError::Coded`; the frontend translates by the message)
pub const MSG_CATEGORY_NAME_BAD: &str = "分类名称需要 1–60 个字，不能包含控制字符。";
pub const MSG_CATEGORY_TAKEN: &str = "已经有同名的分类了。";
pub const MSG_CATEGORY_NOT_FOUND: &str = "这个分类不存在（可能已被删除），请刷新页面后再试。";
pub const MSG_CATEGORY_ORDER: &str = "分类或题库的顺序已经变了，请刷新页面后再试。";
pub const MSG_DEVICE_NOT_FOUND: &str = "这台设备不存在（可能已退出登录），请刷新页面后再试。";
pub const MSG_DEVICE_CURRENT: &str = "不能在这里退出当前这台设备，请用菜单里的「退出登录」。";
pub const MSG_PUSH_BAD_ENDPOINT: &str = "这个浏览器的推送地址不受支持。";
pub const MSG_PUSH_BAD_KEYS: &str = "推送订阅的密钥不对。";
pub const MSG_PUSH_STALE_KEY: &str = "推送密钥已更换，请重新开启通知。";
pub const MSG_PUSH_OFF: &str = "你的账号已关闭通知，请先在设置里打开。";
pub const MSG_PUSH_NO_DEVICE: &str = "这台设备还没有开启通知。";
pub const MSG_PUSH_TEST_BUSY: &str = "测试通知发得太频繁了，请稍后再试。";
pub const MSG_PUSH_REQUIRED: &str = "通知需要保持开启，不能关闭。";
pub const MSG_PUSH_REQUIRES_FEATURE: &str = "需要先开启通知功能。";
pub const MSG_PUSH_DISABLED: &str = "通知功能目前未开启。";
/// v3.7, 404 of `GET /api/figure`: the same for an unknown bank, a bank the viewer may not see and an unknown picture
pub const MSG_FIGURE_NOT_FOUND: &str = "这张图不存在。";

pub fn make(status: StatusCode, ctype: &'static str, body: Vec<u8>, head_only: bool) -> Response {
    let len = body.len();
    let mut resp = Response::new(if head_only {
        Body::empty()
    } else {
        Body::from(body)
    });
    *resp.status_mut() = status;
    let h = resp.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(ctype));
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(len));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    resp
}

/// v1.6: a file download: `make(200, ctype, body, head_only)` plus `Content-Disposition: <disposition>`.
pub fn attachment(
    ctype: &'static str,
    body: Vec<u8>,
    disposition: &str,
    head_only: bool,
) -> Response {
    let mut resp = make(StatusCode::OK, ctype, body, head_only);
    if let Ok(v) = HeaderValue::from_str(disposition) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    resp
}

/// v3.7: a picture. Its address holds the hash of its content, so the browser may keep it (`private`: no shared cache may).
pub fn picture(mime: &'static str, body: Vec<u8>, head_only: bool) -> Response {
    let mut resp = make(StatusCode::OK, mime, body, head_only);
    let h = resp.headers_mut();
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=2592000, immutable"),
    );
    h.insert(
        header::HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("same-origin"),
    );
    resp
}

/// v1.3 (A4): `ETag` + `Cache-Control: private, no-cache` on a signed-in, per-user answer, so the browser revalidates every time
/// and a matching `If-None-Match` is answered by [`not_modified`].
pub fn with_etag(mut resp: Response, etag: &str) -> Response {
    if let Ok(v) = HeaderValue::from_str(etag) {
        let h = resp.headers_mut();
        h.insert(header::ETAG, v);
        h.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-cache"),
        );
    }
    resp
}

/// v1.3 (A4): `304 Not Modified`, no body, with the same ETag and cache headers.
pub fn not_modified(etag: &str) -> Response {
    let mut resp = Response::new(Body::empty());
    *resp.status_mut() = StatusCode::NOT_MODIFIED;
    let h = resp.headers_mut();
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    with_etag(resp, etag)
}

/// Whether an `If-None-Match` value names `etag` (weak comparison: a `W/` prefix on either side is ignored, `*` matches).
pub fn etag_matches(if_none_match: Option<&str>, etag: &str) -> bool {
    let bare = |t: &str| t.trim().trim_start_matches("W/").to_string();
    let ours = bare(etag);
    if_none_match.is_some_and(|v| v.split(',').any(|t| t.trim() == "*" || bare(t) == ours))
}

pub fn json_resp(status: StatusCode, v: &Value, head_only: bool) -> Response {
    make(status, JSON_CT, py_json(v), head_only)
}

pub fn text_resp(status: StatusCode, text: &str, head_only: bool) -> Response {
    make(status, TEXT_CT, text.as_bytes().to_vec(), head_only)
}

pub fn error_json(status: StatusCode, msg: &str, head_only: bool) -> Response {
    json_resp(status, &json!({ "error": msg }), head_only)
}

/// Plain text returned when a GET is rejected by the Host guard (verbatim from server.py).
pub fn forbidden_host_text(seen: &str) -> String {
    format!(
        "Forbidden host: {seen}。通过别的地址访问（局域网 IP、你的域名）时，请把它加进环境变量 XEXAM_ALLOWED_HOSTS，或设 XEXAM_ALLOW_ANY_HOST=1（只在前面有身份验证时）。"
    )
}

/// `AppError` → response. Internal details (SQLite errors, paths) go only to the log, never into the response.
pub fn error_response(e: AppError, head_only: bool) -> Response {
    match e {
        AppError::ForbiddenHost { seen } => text_resp(
            StatusCode::FORBIDDEN,
            &forbidden_host_text(&seen),
            head_only,
        ),
        AppError::Denied(reason) => error_json(StatusCode::FORBIDDEN, &reason, head_only),
        AppError::UnsupportedMediaType => error_json(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "bad content type",
            head_only,
        ),
        AppError::JsonTooLarge => error_json(StatusCode::PAYLOAD_TOO_LARGE, "too large", head_only),
        AppError::UploadTooLarge { .. } => error_json(
            StatusCode::PAYLOAD_TOO_LARGE,
            MSG_UPLOAD_TOO_LARGE,
            head_only,
        ),
        AppError::BadJson => error_json(StatusCode::BAD_REQUEST, "bad json", head_only),
        AppError::BadRequest(m) => error_json(StatusCode::BAD_REQUEST, &m, head_only),
        AppError::NotFound => error_json(StatusCode::NOT_FOUND, "not found", head_only),
        AppError::NotFoundMsg(m) => error_json(StatusCode::NOT_FOUND, m, head_only),
        AppError::PendingGone => error_json(StatusCode::CONFLICT, MSG_PENDING_GONE, head_only),
        AppError::ShutdownDisabled => {
            error_json(StatusCode::FORBIDDEN, MSG_SHUTDOWN_DISABLED, head_only)
        }
        AppError::Status(code, m) => error_json(
            StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            m,
            head_only,
        ),
        AppError::AiServiceOff => json_resp(
            StatusCode::CONFLICT,
            &json!({ "error": MSG_AI_SERVICE_OFF, "code": CODE_AI_SERVICE_OFF }),
            head_only,
        ),
        AppError::SessionExpired => json_resp(
            StatusCode::UNAUTHORIZED,
            &json!({ "error": super::auth::MSG_SESSION_EXPIRED, "code": "auth.expired" }),
            head_only,
        ),
        AppError::Coded { status, msg, code } => json_resp(
            StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            &json!({ "error": msg, "code": code }),
            head_only,
        ),
        AppError::TooManyLogins { retry_after } => {
            let mut r = json_resp(
                StatusCode::TOO_MANY_REQUESTS,
                &json!({ "error": MSG_TOO_MANY_LOGINS, "retryAfter": retry_after }),
                head_only,
            );
            r.headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from(retry_after));
            r
        }
        AppError::Db(crate::error::DbError::NoUser) => {
            error_json(StatusCode::UNAUTHORIZED, MSG_SIGN_IN_REQUIRED, head_only)
        }
        AppError::Db(crate::error::DbError::QuestionsGone) => {
            error_json(StatusCode::CONFLICT, MSG_EXAM_QUESTIONS_GONE, head_only)
        }
        AppError::Db(crate::error::DbError::NotBankOwner) => {
            error_json(StatusCode::FORBIDDEN, MSG_NOT_BANK_OWNER, head_only)
        }
        AppError::Db(crate::error::DbError::AiBank) => {
            error_json(StatusCode::BAD_REQUEST, MSG_AI_BANK_IMPORT, head_only)
        }
        AppError::Db(crate::error::DbError::SheetsAll) => {
            error_json(StatusCode::BAD_REQUEST, MSG_SHEETS_ALL, head_only)
        }
        AppError::Db(crate::error::DbError::AiBankSheets) => {
            error_json(StatusCode::BAD_REQUEST, MSG_AI_BANK_SHEETS, head_only)
        }
        AppError::Db(_) | AppError::Internal => {
            error_json(StatusCode::INTERNAL_SERVER_ERROR, MSG_INTERNAL, head_only)
        }
    }
}

/// 405: `Allow` lists the methods supported by this path.
pub fn method_not_allowed(allow: &'static str) -> Response {
    let mut r = error_json(StatusCode::METHOD_NOT_ALLOWED, "method not allowed", false);
    r.headers_mut()
        .insert(header::ALLOW, HeaderValue::from_static(allow));
    r
}

#[cfg(test)]
mod etag_tests {
    use super::*;

    #[test]
    fn if_none_match_uses_weak_comparison() {
        let tag = "\"1.3.0-7-abc\"";
        assert!(etag_matches(Some(tag), tag));
        assert!(etag_matches(Some("W/\"1.3.0-7-abc\""), tag));
        assert!(etag_matches(Some("\"x\", W/\"1.3.0-7-abc\" ,\"y\""), tag));
        assert!(etag_matches(Some("*"), tag));
        assert!(!etag_matches(Some("\"1.3.0-8-abc\""), tag));
        assert!(!etag_matches(Some(""), tag));
        assert!(!etag_matches(None, tag));
    }

    #[test]
    fn a_304_has_no_body_and_the_cache_headers() {
        let r = not_modified("\"t\"");
        assert_eq!(r.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(r.headers()[header::ETAG], "\"t\"");
        assert_eq!(r.headers()[header::CACHE_CONTROL], "private, no-cache");
        assert!(r.headers().get(header::CONTENT_LENGTH).is_none());
        let ok = with_etag(json_resp(StatusCode::OK, &json!({}), false), "\"t\"");
        assert_eq!(ok.headers()[header::CACHE_CONTROL], "private, no-cache");
    }
}
