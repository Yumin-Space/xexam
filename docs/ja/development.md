[English](../en/development.md) | **日本語** | [简体中文](../zh-CN/development.md)

# 開発

> 日常的にコードを変更したりテストを実行したりするためのコマンドと、各ファイルの置き場所をまとめています。アーキテクチャは [architecture.md](architecture.md)、当初のテスト方針は [test-strategy.md](../zh-CN/history/test-strategy.md) を参照してください。

## 1. ツール

| ツール | バージョン | 説明 |
|---|---|---|
| Rust | 1.99.1（`backend/rust-toolchain.toml` と `ai-service/rust-toolchain.toml` で固定） | `rustup` が自動でインストールします。`rusqlite` の `bundled` 機能（と ai-service の `ring`）には C コンパイラが必要です（Linux：`build-essential`、Windows：MinGW gcc または MSVC） |
| Node | 24 | フロントエンド。単体テストは Node 標準のテストランナーを `--experimental-strip-types` 付きで使います |
| Python | 3.8+ | `tests/integration/` の統合スクリプト（架空の AI プロバイダー `ai_stub.py` を含む）、`scripts/` の 2 つのスクリプト、`tools/icons/` のアイコンのツール（**標準ライブラリのみ**）、`tools/screenshots/` のスクリーンショットのツール（標準ライブラリと `openpyxl`）、`tools/fonts/` のフォントのツール（`fonttools` と `brotli`）にのみ使います |
| Docker | Compose v2 | スタック全体のチェック、イメージ、スクリーンショットのツール |
| Chrome または Chromium | 最近のもの | スクリーンショットのツールとアイコンのツールにのみ使います（9.1 節と 9.2 節） |

## 2. バックエンド

```bash
cd backend
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --all-targets          # 1191 件のテスト
cargo run -- serve --data ../data --no-browser     # 127.0.0.1:8765 で待ち受け
```

- テストは `tests/baseline/` にコミット済みの**旧版スナップショット**と照合するため、Python は不要です。
- すべてのテストは、一時ディレクトリ内の新規データベースか `tests/baseline/fixtures/sample.db` のコピーを使い、`data/` には**触れません**。`src/` の中の単体テストのほかに、次のテストファイルがあります：`api_basic.rs`、`api_import.rs`、`api_misc.rs`、`api_golden.rs`（ルート、ガード、旧版のレスポンス）、`db_golden.rs`（データベースを旧版のスナップショットと照合）、`parser_golden.rs`、`parser_hardening.rs`、`parser_four_columns.rs`、`parser_six_columns.rs`、`id_vectors.rs`（パーサー）、そしてバージョンごとのファイル：`v05_banks_records_settings.rs`（スキーマ v2、問題集、記録、設定）、`v06_users_and_sign_in.rs`（スキーマ v3、アカウント、セッション、ログインの制限）、`v065_bank_access_and_practice.rs`（スキーマ v4、問題集へのアクセス、問題集の管理権限、所有者、練習）、`v07_bank_access_and_layouts.rs`（選ばれた問題集と **今後インポートする問題集も含める**、リリース前の v4 データベースの変換、古い形式の拒否とその問題の出題停止）、`v07_wal_and_logs.rs`（WAL モード、チェックポイント、サーバーの動作中の `reset-password`、システムログ）、`v07_log_floods.rs`（大量の拒否されたリクエストやログインの失敗をまとめること）、`v08_ai_link.rs`（スキーマ v5、AI+ 機能の付与、内部トークン、認証ステップ、内部ルート。1 つのテストは本物のバイナリを動かします）、`v20_db.rs`（*v2.0*：データベースの整理。古いすべてのスキーマが 11 に上がり新しいファイルと一致すること、孤児のルール、AUTOINCREMENT の値、スタンプの重複、何も変えずに終わる失敗した作り直し、強制される外部キー、ロールバックへの耐性。ヘルパー `tests/common/mod.rs` が本物の古いスキーマのファイルを作ります。AI データベースは `ai-service/tests/v20_schema.rs`：スキーマ 1〜9 のすべてが 10 に上がり新しいファイルと一致すること、削除したキーの秘匿、原子性、廃止された列を戻さない修復）、`v09_ai_study.rs`（スキーマ v6とそのバックアップ、保存した記録のセッションの `key` と `startedAt` とその `recordId`、そして内部リンクの 3 つの学習用ルート：セッションとの結び付け、AI+ の確認、範囲、上限、間違いのランダムな抽出、まったく同じ「見つからない」応答）。*（v1.6）* 問題集のダウンロードは `backend/src/export/` にあり（`xlsx.rs` がインポート用の形式、`docx.rs` が Word ファイル、`mod.rs` が形式とファイル名）、`v16_bank_download.rs`（ルート、権限、操作履歴の行）、`v16_xlsx_export.rs`（ダウンロードしたものをもう一度インポートすると同じ問題になること）、`v16_docx.rs`（構造と言語の順序）がテストします。*（v2.0）* データベースの整理は `v20_db.rs` がテストします（すべての古いスキーマが 11 に上がって新規のファイルと同じになること、孤立した行の規則、AUTOINCREMENT の印、重複した識別用のスタンプ、何も変えずに失敗する作り直し、強制される外部キー、戻したときの許容。本物の古いスキーマのファイルは、ヘルパー `tests/common/mod.rs` が作ります）。AI のデータベースは `ai-service/tests/v20_schema.rs` です（スキーマ 1〜9 がすべて 10 に上がって新規のファイルと同じになること、削除したキーの秘密、原子性、廃止した列なしでの修復）。思考の強さのパラメーターとそのやり直しは、`ai-service/tests/v16_effort.rs` と `ai-service/src/effort.rs` にあります。
- *（v3.7）* **図**：`v37_figures.rs`（パーサー：どのセルか、上限、すべてのお知らせ）、`v37_pictures.rs`（プレビュー、インポート、後片付け、`GET /api/figure`、スキーマ 14 へのアップグレード、AI に伝える内容）、`v37_export.rs`（2 種類のダウンロード。ダウンロードした問題集をもう一度インポートすると「変更なし」になること）。ワークブックは `tests/figure_common/mod.rs` を使ってコードで作ります。本物の Excel で保存したファイルは、名前やローカルのパスが入っていることがあるので、コミットしないでください。
- *（v3.8）* **アカウントにつき 1 つの未完了のセッション**：規則は `src/database/saved_state.rs`（状態と、合わせる処理。純粋関数で、単体テスト付き）と `src/database/store/saved.rs` にあります。`v38_saved_sync.rs` は、1 人のユーザーでログインした 2 つのブラウザを使い、ルーターを通してテストします（書き込みのルートのすべての応答、合わせる処理、別の端末での終了、上限、v3.7 のページ、ログアウト、リマインダー、整理）。`v38_db.rs` はスキーマ 15、読み取り専用の接続のクエリプラン、バックアップのコマンドを、`v38_backend.rs` は遅れて届いた結果や重複した結果の保存、シートと記録の削除、小さくなったインポートの応答を、`v38_workbook.rs` は回答と選択肢の読み取りをテストします。合わせる規則は Rust と `frontend/src/domain/saved-merge.ts` の 2 か所にあります：必ず両方を一緒に変えてください。
- *（v3.9）* **学習した日**：規則は `src/database/store/days.rs` にあります。`v39_days.rs` は、スキーマ 16（アップグレードと、同じファイルを開く v3.8 のバイナリ）と、ルーターを通した学習した日の動作をテストします。記録を変えたり削除したりするコードは、その日の数字をどうするかも必ず決めてください。
- **読み取りと書き込み（v3.8）**：大量に読むだけの新しいストアのメソッドは `self.read(...)`（`store/readers.rs`）を、定期的に問い合わせられるルートの短い読み取りは `self.read_small(...)` を使います。書き込むもの、または同じリクエストの書き込みをコミットの前に見る必要があるものは、主な接続（`self.lock()`）を使います。WAL モードでは、最初の 2 つは、書き込めない追加の接続で動きます。
- テストはヘルパーを通してログインします。ログインを無効にするスイッチはなく、テストのためのものもありません。
- **テストでの古い形式。** 本番では 3 列と 4 列のワークブックを拒否します（`services::check_layout`）。ゴールデンテストは旧版のインポート（3 列のファイル）を再現するので、それらが作る API の状態には `old_layouts: OldLayouts::AllowForTests` を設定します（`backend/tests/api_common/mod.rs` と、コミット済みの 3 列のフィクスチャ `tests/baseline/fixtures/demo.xlsx` を API 経由でインポートする `v05_banks_records_settings.rs` と `v065_bank_access_and_practice.rs`）。これはテストコードだけが設定する API の状態のフィールドです。`AppState::new` と `import` コマンドは常に `OldLayouts::Refuse` を使い、環境変数、フラグ、設定のどれでも変えられません。本番の規則は `v07_bank_access_and_layouts.rs` がテストします。ストアのメソッドそのものはどんな問題も受け付けるので、データベースのゴールデンテストは変わらず動きます。
- よく使う環境変数：`XEXAM_DATA`、`XEXAM_PORT`、`XEXAM_ALLOWED_HOSTS`、`XEXAM_LOG`（ログレベル、例：`debug`）、`XEXAM_SQLITE_JOURNAL`（`delete` で WAL ではなくロールバックジャーナルのまま）、`XEXAM_COOKIE_SECURE`、`XEXAM_LINK_DIR` と `XEXAM_INTERNAL_TOKEN`（ai-service との接続。第 3 節）。全一覧は `xexam-backend --help` と [deployment.md](deployment.md) を参照してください。
- `serve` は、`<データディレクトリ>/link/internal.token`（または `XEXAM_LINK_DIR/internal.token`）がなければ作ります。ほかのコマンドは決してこれに触れません。
- 空のデータディレクトリで最初に起動すると、管理者 `admin` / `admin` が作られます。最初のログインで、ページが新しいパスワードを求めます。忘れたときは：`cargo run -- reset-password admin --data ../data`（サーバーの動作中でも使えます）。
- コマンドラインからの 6 列形式のワークブックのインポート（インポート先はレガシー問題集）：`cargo run -- import ../some.xlsx --data ../data`。3 列や 4 列のワークブックは拒否されます。
- データベースのコピー（使用中のものでもよい）：`cargo run -- backup --data ../data` は `backups/xexam-manual-<日時>.db` を書き出します（v3.8）。データベースをアップグレードしたり作ったりすることは決してありません。
- 古いスキーマのデータベースをバックエンドで開くと移行が行われ、その隣に `backups/` が書き出されます。コピーを使ってください。v0.9 の学習用ルート（`api/internal_study.rs`、`database/store/study.rs` の射影）はトークンのルートです：バックエンドはこれに AI サービスにだけ応え、何も書き込まず、何も記録しません。バックエンドは、これらのために中国語のリテラルをテストコードの外に書くこともありません（`server-messages.test.ts` が `backend/src` を走査します）。
- データベースは WAL モードで動きます。バックエンドの動作中は、`xexam.db` の隣に `xexam.db-wal` と `xexam.db-shm` があります。データベースをコピーするには、`backup` コマンドを使うか、先にバックエンドを停止してください（停止すると、すべてが `xexam.db` に入り、隣に `-wal` ファイルが残っていても空です）。動作中に 3 つのファイルを 1 つずつ順にコピーすることは、決してしないでください。`sqlite3` は、バックエンドの動作中でもデータベースを読めます。

## 3. AI サービス（v0.8。学習機能は v0.9）

AI サービスは `ai-service/` にある独立したクレート（パッケージとバイナリは `xexam-ai-service`、ライブラリは `xexam_ai_service`、ワークスペースなし、`unsafe` は禁止）で、専用の `Cargo.lock` と `rust-toolchain.toml`（バックエンドと同じ Rust 1.99.1）を持ちます。

```bash
cd ai-service
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --all-targets          # 1587 件のテスト（と、ドキュメントテスト 1 件、`cargo test --doc`：ヒントのプロンプトは解答を受け取ってはならない）
cargo tree -e normal --target all | grep -E 'aws-lc|openssl-sys|native-tls'   # 何も出力しないこと（CI の TLS ガード）
```

- **構成**（全一覧は [architecture.md](architecture.md) の第 2 節）：`src/api/`（ディスパッチ、ユーザーと管理者のルート）、`src/chat.rs`（回答を書くタスク、ユーザーごとと全体の枠、取り消し）、`src/app.rs`（共有の状態とバックエンドへのハートビート）、`src/provider/`（OpenAI 互換と Anthropic のアダプター、イベントストリームのパーサー、エラーの対応付け）、`src/store/`（AI のデータベース）、`src/identity.rs` と `src/link.rs`（本人確認の文とバックエンドの呼び出し）、`src/secret.rs` と `src/settings.rs`（キーの暗号化。プロバイダー、URL の方針）、`src/limits.rs`、`src/prompt.rs`、`src/retention.rs`、`src/logs.rs`、`src/codes.rs`（サービスのすべての中国語のテキスト）、`src/config.rs`。v0.9 からは、`src/api/study.rs`（4 つの学習用ルート）、`src/study/`（プロンプトの `hint.rs`、`explain.rs`、`summary.rs` とその組み立て、`guard.rs` と `guard/{lists,norm,rules}.rs` のヒントのガード、`title.rs`、`wire.rs` のバックエンドのデータルートの厳密な通信用の型、`cache.rs` の記録の識別情報のキャッシュ）、そして `src/store/` の `data.rs` の学習用チャットの関数と `stats.rs` の目的別の使用量もあります。
- **テスト**（`ai-service/tests/`。ライブラリに対して、プロセス内の偽のプロバイダーと、ハートビートも記録する偽のバックエンドを使い、どれもネットワークに触れません）：`streaming.rs`（イベント、停止、再試行、制限時間、切り離し、呼び出しの実行中のゲートと上限）、`settings_and_keys.rs`（検証、キーの再入力、ヘッダーの衝突、暗号化、キーファイルと `XEXAM_AI_SECRET_KEY`）、`identity_access.rs`（文、アクセスレベル、範囲、トークンの規則）、`admin_data.rs`（管理者の表示と消去、監査の行と送信待ち、使用量、照合）、`logs_no_secrets.rs`（どのログの行にもキー、トークン、プロンプト、回答がないこと）、`proxy_env.rs`（環境の `HTTP_PROXY` を無視すること）。v0.8 の第 2 ラウンドでは、`r2_core_heartbeat.rs`（報告、そのタイミング、60 秒の規則）、`r2_core_schema.rs`（スキーマ 2、スキーマ 1 のバックアップとアップグレード、一部の列がないスキーマ 2 のファイルに足される列）、`r2_core_suspend.rs`（一時停止 / 再開、監査の行、回答の停止）、`r2_chat_lang.rs`（返答言語）、`r2_chat_free.rs`（ユーザーの状態としてのフリーモード：`POST /api/ai/free`、`freeMode`、チャットごとのフラグはなし）、`r2_free_history.rs`（どちらのモードでも履歴全体、モードごとのシステムプロンプト、切り替えの後のモードの行、どのメッセージにも付く `free`）、`r2_cache.rs`（プロンプトキャッシュ、使用量の行のキャッシュされたトークン、古い履歴のメッセージの短縮）、`r2_chat_thinking.rs`（`thinking` イベント。推論のテキストがストリーム、データベース、ログに現れてはならない）、`r2_chat_suspend.rs`（状態と再確認）。v0.9 では、`v09_store.rs`（スキーマ 3：新しいファイル、スキーマ 1 と 2 からのアップグレードとそのバックアップ、書き出せないバックアップ、どちらの経路でも同じ `sqlite_master`、開き直しても何も書き込まないこと、保存済みの回答の検索、学習用のチャット、尋ねるトランザクションの `EXPLAIN QUERY PLAN`、目的別の使用量、保存期間のバッチ）、`study_guard.rs`（ヒントのガード：記号、序数、ホットスポットの記述、キーの文、リスト、`<think>` のタグ、ストリームをどう区切っても同じ判定になること、上限、保持の規則。モジュールは `tests/study_guard/`）、`study_prompts.rs`（プロンプト、`compile_fail` のドキュメントテスト）、`study_api.rs`（偽のバックエンドを相手にした学習用ルートの端から端まで：ストリーミング、チャットの識別、保存済みの回答の取得、範囲、要約の拒否、アクセス、管理者の表示、内容のないログ、再生成のメモと Cloudflare AI Gateway のキャッシュ回避（AI チャットの再試行も）。モジュールは `tests/study_api/`）。v3.6 では `v36_free_mode.rs`（一般ユーザーのフリーモード：だれが切り替えられるか、役割ごとの保存値の意味、モデル名だけを送ること、選択できないこと、上限と予算の対象外、統計）。v3.8 では `v38_answer_key.rs`（スキーマ 12、解説の答えのキー、直されたキーを挙げる共有のヒント）、`v38_chat.rs`（途切れた呼び出しのトークン数、チャットの途中の失敗した回答のバージョン、メモの提案の枠、途中で切れた回答）、`v38_gen.rs`（生成がいつ止まるか、何が残るか、実行役のいなくなったジョブ）。それに `src/` の単体テスト。`study_api` の一部のテストは短いスリープ（200 ms と 120 ms）に頼っており、安定していますがタイミングに依存します。`TestApp` ヘルパーは、破棄されるときにサービスを停止してデータベースのファイルを解放するので、テストは一時フォルダに何も残しません（Windows では、開いたままのファイルがそのディレクトリを残してしまいます）。
- **ローカルで動かす**（バックエンドと並べて）。2 つは内部トークンを共有しなければなりません：バックエンドがリンクディレクトリ（既定ではデータディレクトリの中の `link`）に書くトークンのファイルか、両方のシェルで同じ `XEXAM_INTERNAL_TOKEN` です。

  ```bash
  # 1. バックエンド（../data/link/internal.token を書く）
  cd backend && cargo run -- serve --data ../data --no-browser
  # 2. ai-service：データは ai-service/data-ai（Git では無視）、トークンはバックエンドのリンクディレクトリから
  cd ai-service && XEXAM_LINK_DIR=../data/link cargo run
  # 3. 任意、架空のプロバイダー：AI 設定でアドレス http://127.0.0.1:9000/v1、sk-demo-1234 のようなキー、モデル demo-chat-small を使う
  python -I tests/integration/ai_stub.py --port 9000
  # 4. フロントエンド：/api/ai/ は、vite のプラグインがバックエンドに問い合わせた後（Nginx と同じ）、ai-service へ
  cd frontend && npm run dev
  ```

  ai-service は `127.0.0.1:8766`（`XEXAM_AI_HOST`、`XEXAM_AI_PORT`）で待ち受け、`http://127.0.0.1:8765`（`XEXAM_AI_BACKEND_URL`。`http://` または `https://` にホストとポート、パスなし）でバックエンドを呼び出します。`xexam-ai-service --help` ですべての変数が表示されます。トークンを得るとすぐに、バックエンドへ報告します（ハートビート。25 秒ごと。[architecture.md](architecture.md) の第 5 節）。バックエンドが報告を見るまでは、ユーザー管理に AI+ 機能のスイッチは出ず、AI 設定は ai-service が最初の報告を待っていると表示するので、両方を起動した数秒後はそれで正常です。トークンがない間は、すべての AI のルートに 503 `ai.backendDown` を返し、ファイルが現れるまで `AI link: waiting for the internal token at …` とログに出します。`ai_stub.py`（標準ライブラリのみ）には、Anthropic のルート（`/anthropic`）、Gateway のルート（`/gw/openai`、`/gw/anthropic`。`gw-demo-…` のような Gateway のキーを使う）、エラーの経路のための特別なモデル、考え中の状態（`demo-reasoning`。最初に架空の推論を送ります）、チャット用でないモデルの表示（`demo-embedding`。一覧には出ますが、チャットは拒否します）もあります。システムプロンプトの「Always reply in …」の行の言語で答えます。その docstring に一覧があります。
- **学習機能**（v0.9）：テストと `tests/integration/ai_stub.py` の代用プロバイダーは、システムプロンプトで答えを変えます：`asked for a HINT` なら自作のきれいなヒントを返し（`[leak]` を含むユーザーのターンには、ガードのテスト用に、答えを挙げた文で終わるものを返します）、`asked for an EXPLANATION` なら `**Answer: <letters>**` と文を返し、`answered wrong` なら 4 つの見出しと `Items: <n>` を返します。ガードが差し止めるものを変えるには、`guard/lists.rs` のリストを編集し、その文を `tests/study_guard/` に加えます。ヒントのプロンプトは `Solution` を受け取らず、これを守り続けなければなりません（ドキュメントテストがこれを固定しています）。バックエンドの学習用ルートに新しいデータの項目を加えるには、`backend/src/api/internal_study.rs`、`src/study/wire.rs`（知らないキーは拒否します）、そして両側のコントラクトのテストに、同じ変更が必要です。
- **規則**：サービスのすべての中国語のテキストは `src/codes.rs` にあります（フロントエンドはコードで翻訳するので、新しいコードには `frontend/src/i18n/catalog/ai.ts` に `ai.err.*` のキーを加えます）。ログの行は英語で、ユーザーはユーザー名の `{:?}` で示し、キー、内部トークン、本人確認の文、ヘッダーの値、ベース URL、プロンプト、回答、チャットのタイトル、メモの内容は決して含めません。`logs_no_secrets.rs` がこれを確認します。キーやトークンを持つ型には、派生した `Debug` がありません。リクエストのボディは自前で検証します（知らないキーは拒否）。JSON のキーは記載した順に保ってください（`preserve_order` 付きの `serde_json`）。
- 接続の **バックエンド側** は `backend/src/api/internal.rs`（トークン、本人確認の文、ハートビートのルートと最後の報告のメモリ上の記録を含む `/internal/ai/*`）、`backend/src/api/internal_study.rs`（v0.9：`question`、`record`、`record-info`）、`api::auth::introspect`（認証ステップ）で、そのテストは `backend/tests/v08_ai_link.rs` と `v09_ai_study.rs` にあります。

## 4. フロントエンド

```bash
cd frontend
npm ci
npm run typecheck      # tsc でアプリを、続いてテストを確認: tsconfig.test.json（src/domain のルール、ブラウザーの型なし）、tsconfig.tests.json（すべてのテスト）
npm test               # （v2.7 から src/*.test.ts のファイル、ルーターのテストを含みます）単体テスト：API クライアント（Nginx の 429 とそのやり直し、制限時間、AI のストリームとエラー
                       # コード）、採点とランダムな出題、練習の答え合わせ、保存した結果、言語の規則、記録の絞り込み、
                       # ロックの説明と待ち時間、インポートの警告、システムログのバッファ、問題集の状態、問題集へのアクセス、保存した試験、
                       # 設定のキャッシュ、イベントストリームのパーサー、AI チャットの状態、回答の Markdown、メモの要求、
                       # AI 設定の規則（接続の原因とモデルの種類を含む）、AI の状態、バッジの状態、ユーザー管理の AI+ 機能の規則、ルーター（`#/ai/<id>`、`#/ai/new`）、UI カタログ（オーナーの文言の決定そのままの言葉）、サーバーメッセージの翻訳、更新履歴の解析、そして v0.9 の AI+ の学習機能（どのコントロールを誰に見せるか、回答の状態、偽のタイマーと通信を使うエンジン、ポップオーバーの規則、リクエストの組み立て、フォーカスの行き先、セッションのキー）
                       # v3.3 から src/utils/*.test.ts も含みます。インストールしたアプリのナビゲーション：戻る深さ、1 回の戻る、スワイプの対象と戻るキー（domain/app-nav）、スワイプの計算（domain/edge-swipe）、HTML の仕様どおりに作った CloseWatcher を使う Android の戻るスタックと外部の履歴項目のガード（state/app-back）、ナビゲーションモードの判定（utils/app-mode）
                       # v3.8 から、複数の端末での未完了のセッション（domain/saved-merge：合わせる規則。state/saved-sync と、state/saved-fake.ts の偽のサーバー）、ページが変更を問い合わせるとき（state/poll）、新しいバージョンのお知らせ（state/app-update）、長い一覧（components/review-list、domain/review-window）、AI チャットの下書き、ストレージのキーと照らした src/boot.js（domain/boot-contract）も含みます
                       # v3.9 から、src/art/*.test.ts（カレンダーと絵）、学習した日（domain/week、domain/contrib）とそれが従うサーバーの日付（state/server-clock）、セットの出題範囲（domain/choice、domain/last-scope）、次に出す問題（domain/next-set、domain/weak-pick）、開いたまま午前 0 時を過ぎたページと、その場での描き直し（state/day-watch、utils/in-place）、制限時間の目安（domain/limit-suggest）、学習記録の折れ線（domain/trend）、空の AI チャットの質問の例（domain/chat-starters）、スワイプ（components/quiz-swipe）、ログインページで選んだものの引き継ぎ（state/settings-cache、state/preferences）も含みます
                       # v3.4 から、線で消した選択肢（domain/strike：切り替え、保存したセッションの読み書き）とそのタップ領域（domain/strike-hit）、分類のルール（domain/categories：名前、選択肢の一覧、元の問題集に共通の分類）、分類の選択欄（components/category-picker）、v3.4 の分類の文言の 3 言語も含みます
npm run build          # 型チェック + vite build → dist/
npm run dev            # http://127.0.0.1:5173、/api は http://127.0.0.1:8765 へ、/api/ai/ は http://127.0.0.1:8766 へプロキシ
```

- 開発時は `localhost` か `127.0.0.1` でページを開いてください。Vite プロキシの `changeOrigin` は `false` にする必要があります：バックエンドは `Host` と `Origin` を比較するため、`Host` が書き換えられると書き込みリクエストが 403 になります。
- バックエンドが既定のアドレスにない場合：`XEXAM_BACKEND=http://127.0.0.1:9000 npm run dev`。ai-service では `XEXAM_AI_BACKEND=http://127.0.0.1:9001`。
- **開発時の AI のリクエスト**（v0.8）：`vite.config.ts` のプラグイン `xexamAiAuth()` が、`npm run dev` と `npm run preview` で、本番の Nginx と同じことをします。パスが `/api/ai/` で始まるリクエストごとに、まずバックエンドに問い合わせ（Cookie と `X-Original-Host`、`X-Original-Origin`、`X-Original-Method` を付けた `GET /internal/ai/auth`）、その後 `Cookie`、`Authorization`、`Cf-Access-Jwt-Assertion` を取り除き、バックエンドが返した本人確認の文を設定します（ブラウザが送ったヘッダーは常に置き換えます）。バックエンドの 401 / 403 はそのまま渡し、それ以外（バックエンドの停止）は 503 `ai.backendDown` になります。スラッシュのない `/api/ai` は、Nginx と同じくバックエンドへ行きます。
- 「Xexam について」のページには、`docs/en/changelog.md`、`docs/ja/changelog.md`、`docs/zh-CN/changelog.md` の更新履歴が表示されます。`vite.config.ts` のプラグイン `xexam-changelog` が、フロントエンドのビルド時に（`npm run dev` では「Xexam について」のページを初めて開いたときに）リポジトリのルート（`frontend/` の 1 つ上のフォルダ）からこれらを読むので、そこになければなりません。どれかに更新履歴の項目（`### vX.Y — 日付`）が 1 つもないと、ビルドはエラーで止まります。
- テストファイルを 1 つだけ実行するには：`node --experimental-strip-types --test src/i18n/server-messages.test.ts`。
- インポートパスには `.ts` 拡張子を使います（Node 標準のテストランナーの要件です）。
- TypeScript は `~5.9.3` に固定しています。

### 4.1 画面の文言

ユーザーに見える文言は、すべてカタログから取り出します。ページに直接書き込む文言はありません。

- **場所**：`src/i18n/catalog/<area>.ts`。領域ごとに 1 ファイルで、`common`、`home`、`banks`、`records`、`settings`、`quiz`、`result`、`about`、`auth`、`users`、`logs`、`ai`、`aiplus`（v0.9。学習機能）があります。各ファイルの中身は `export default defineCatalog({ en: {…}, zh: {…}, ja: {…} })` です。
- **キー**は領域名で始まります：`banks.delete.title`、`records.deleteAll.ok`。共通の接頭辞（`app.`、`nav.`、`common.`、`err.`、`kind.`、`mode.`、`act.`、`role.`、`forbidden.` など）は `common.ts` にあります。
- **必ず 3 言語。** `zh` や `ja` のブロックに英語のキーが欠けていると、TypeScript がエラーにします。`_one` で終わるキーは英語の単数形で、`tn()` は件数が 1 のときにこれを使います。中国語と日本語では省略できます。
- **プレースホルダー**は `{name}` の形です：`t('records.deleteOne.body', { at, pct })`。件数には `tn(key, n)` を使います。これが `{n}` を埋めます。
- **チェック**：`src/i18n/catalog.test.ts` は次の点を確認します。3 言語のキーとプレースホルダーが完全に一致していること、空の文言がないこと、すべてのキーに領域の接頭辞が付いていて 1 つのカタログにだけあること、すべてのカタログファイルが `src/i18n/texts.ts` に登録されていること。
- **カタログファイルを新しく作るとき**：`src/i18n/texts.ts` でインポートし、`ALL` と `MsgKey` 型に追加します。
- **開始時の文言**（v3.8）：アプリは、使う言語の文言だけを 1 つのファイルとして読み込みます。そのファイルが届く前に画面に出る文言（ログイン、「サービスに接続できません」）はスクリプトに含めるため、キーが `src/i18n/texts.ts` の `isStartKey()` に合っている必要があります（`load.test.ts` が確認します）。
- 英語を先に書き、そのあと中国語と日本語を書きます。用語は UI ですでに使っているものに合わせてください（例：「問題集」「出題停止」「間違いノート」「問題集を管理」）。
- 問題と答えの言語の切り替えは例外です。その 3 つのボタンは、表示言語に関係なく常に **English**、**中文**、**日本語** と表示します（`src/components/lang-switch.ts`）。カタログから取るのは、スクリーンリーダー向けの名前とツールチップだけです。

### 4.2 バックエンドのメッセージを UI に表示する

バックエンドのエラーメッセージは中国語で、内容は変わりません（テスト済みの API の一部だからです）。フロントエンドがそれを翻訳します：

- `src/i18n/server-messages.ts`：`EXACT` はメッセージ全体を、`PATTERNS` はバックエンドの書式文字列を対応付けます（書式文字列の `{}` の部分は、取り出す値になります）。UI が中国語のときはメッセージをそのまま表示します。未知の文言もそのまま表示します。いくつかの低レベルなプロトコルエラーは英単語です（`not found`、`bad json` など）。これらには、中国語を含むすべての言語で文を用意しています。
- `src/i18n/errors.ts`：`errorText(e)` は、どんなエラーも現在の言語のテキストに変換します。ページはエラーを表示するとき、必ずこれを使います。ページ自身のエラーは `LocalError(key, params)` にするので、UI の言語を切り替えると一緒に切り替わります。
- **ずれの検出テスト**：`src/i18n/server-messages.test.ts` は、小さな字句解析器で `backend/src` の Rust ソースを読みます。中国語または日本語の文字を含む文字列リテラル（コメント、テストコード、アサーション、ログやコンソール出力を除く）には、英語と日本語の訳が必要です。訳にはプレースホルダーに入る値がそのまま残っていなければならず、中国語が含まれていてはいけません。対応するバックエンドの文言がもう存在しない訳があっても、テストは失敗します。
- **バックエンドのメッセージを追加・変更するとき**：同じ変更の中で `server-messages.ts` に訳を追加してください。ユーザーに表示されない文字列（たとえばパーサーが探す語）であれば、テストの `NOT_MESSAGES` に理由と一緒に追加します。
- **ログの行は英語のまま**にし、パスワード、セッションのトークン、Cookie の値、問題文を決して含めてはいけません（`backend/tests/v07_wal_and_logs.rs` が、一連の操作の後でログを確認します）。ログインせずに誰でも起こせる行は、`tracing` に直接ではなく `BurstLog`（`backend/src/logs.rs`）を通します。
- **AI のエラー** はテキストでは翻訳しません：AI サービスは各エラーに固定の `code` を付け、`errorText()` は `src/i18n/catalog/ai.ts` のキー `ai.err.<"ai." を除いたコード>` を使い、エラーの `limit` で `{n}` を埋めます。AI サービスに新しいコードを加えたら、3 言語すべてでそのキーが必要です。
- **AI+ の学習用コントロール**（v0.9）は 1 つのコンポーネント `src/components/ai-plus-controls.ts` が作ります。ページはそれにコントロールを頼むだけで、AI の要素を自分では決して作りません。そのため、規則（AI+ 機能がなければ何も出さない、AI が使えないときはタグと理由付きでグレー表示、試験のページにはコントロールを置かない）は 1 か所と `src/domain/ai-plus.ts` にとどまります。ポップオーバー（`ai-pop.ts`）と要約のウィンドウ（`ai-summary.ts`）は `main.ts` から一度だけ組み込まれ、ページを描き直すたびの `reanchorAiPop()` と、それらの記憶を忘れるサインアウトのフックも一緒に組み込まれます。判断は純粋な関数で、単体テストがあります。1 つの回答のロジックは `ai-study.ts` のリデューサーで、`ai-run.ts` は通信とタイマーを差し込めるエンジンです。回答は、AI チャットと同じ安全なレンダラー（`ai-render.ts`。テキストノードだけ）を通した Markdown で、学習機能のリクエストのエラーのテキストは `src/i18n/errors.ts` の `studyErrorText` です。

### 4.3 ページやルートを追加する

1. **ルート**：`src/router.ts` で、`Route` に分岐を 1 つ追加し、`parseHash` に case を追加します。ハッシュが `#/<name>` の形でない場合は、`routeHash` にも追加します。メニューのどの項目を強調表示するかを `sectionOf` に書きます（`null` = なし）。管理者だけが開けるページは `adminOnly` に入れるか（ほかのユーザーはホームへ移ります）、`main.ts` から **権限がありません** のページを表示します。
2. **ページ**：`src/pages/<name>.ts` を作り、`HTMLElement` を返す `render<Name>()` 関数を書きます。DOM は `src/utils/dom.ts` の `h()` で組み立てます。スタイルは `src/styles/<name>.css` に書いてページの先頭でインポートし、色には `main.css` のカラートークンを使います。そうすればダークテーマでも正しく表示されます。
3. **つなぎ込み**：`src/main.ts` の `page()` に case を追加し、ブラウザのタブに出すタイトルを指定します。
4. **メニュー項目**（主要なセクションの場合のみ）：`src/router.ts` の `NavSection` に追加し、`src/components/shell.ts` の `NAV`（一部のユーザーにだけ見せるときは `need` 付きで）、`HREF`、アイコン用の `ICONS` にも追加します。`NAV` の項目は、メニューの区切り線より上に並びます。その下の「Xexam について」の項目は別に作ります。
5. **文言**：新しいカタログ `src/i18n/catalog/<name>.ts` を、3 言語すべてで作ります（4.1 節）。
6. **状態**：ページ同士は互いにインポートしません。共有する状態は `src/state/store.ts` に置き、変更は `src/state/actions.ts` の関数（`navigate(route)`、`render()` など）を通して行います。そのページだけが使う状態は、ページモジュールの変数に置きます。ユーザーがページを離れるときや開いたときに処理を実行するには、`onRouteChange()` を使います。
7. **API**：新しいエンドポイントには、`backend/src/api/auth.rs` のルート表 `ROUTES` に 1 行（誰が使えるか）、`src/api/` に型付きのラッパー、`src/types/api.ts` にその型を追加し、[api.md](api.md) と [openapi.yaml](../en/openapi.yaml) に記載します。AI のルートは、代わりに `ai-service/src/api/mod.rs` の `ROUTES` に、そのアクセスレベルと一緒に加えます。
8. **インストールしたアプリでの戻る（v3.3）**：ページの移動は `navigate()`（または `src/state/app-back.ts` の `goHash()`）だけで行い、`location.hash = …` は使いません。インストールしたアプリでは、すべての移動が 1 件だけの履歴項目を置き換える必要があります。自分で `history.replaceState` を呼んだ後は `noteUrl()` を呼びます。新しい下の階層（一覧に戻る画面上のリンクを持つページ）は、`src/domain/app-nav.ts` の `DEPTH` と `PARENT`（iOS のスワイプには `SWIPE_ROUTES` も）、`src/components/edge-swipe.ts` の `DRILL`、`PARENT`、`ROWS`、`KEEP` にそれぞれ 1 行です。載っていないページはすべてホームの 1 つ下の階層です。Android の戻るボタンやデスクトップの戻るキーで閉じるべきオーバーレイは `registerBackLayer()` で登録し、開閉のたびに `noteBackState()` を呼びます。

### 4.4 スマートフォン優先のルール（v1.0）

- **メディアクエリは 1 つ。** `PHONE` は `(max-width: 600px), (orientation: landscape) and (max-height: 500px)` です。その TypeScript の定数は `src/utils/media.ts` の `PHONE_MQ` です。どのスタイルシートも、同じ文字列を自分の `@media` ブロックに書き写します。CSS は定数を import できないからです。両方を一緒に変えてください。同じファイルにある、ほかの名前付きのクエリ（`SHORT_LANDSCAPE_MQ`、`BAR_MQ`、`TOUCH_MQ`）も同様です。
- **ラベル付きのアイコン。** アイコンだけを表示する操作は `iconButton()`（`src/components/icon-button.ts`、スタイルは `src/styles/icon-button.css`）で作ります。その形は `src/components/mini-icons.ts` から来ます（`src/domain/mini-icon-shapes.test.ts` が形を確かめます）。テキストはアクセシブルな名前として残り、タッチ操作では長押しのヒント（`src/domain/hold-tip.ts`）として表示されます。
- **タッチの領域** は、少なくとも 44 × 44 px です。36 px のアイコンは、見た目を小さくしたまま、見えない領域を広げてもかまいません。
- **フォーカス。** スクリプトがフォーカスする見出しやほかの操作できない要素には、フォーカスの枠が付きません（`[tabindex="-1"]:focus`）。実際の操作要素は枠を保ちます。
- **幅。** ページを完成とみなす前に、5.1 節の幅の一覧（縦向き 360、390、412。横向き 740 と 844。タブレット 768。デスクトップ 1280）で、zh、en、ja の、ライトとダークの両方で確認してください。360 px で壊れる固定の幅は決して追加しないでください。

## 5. スタック全体

```bash
# 3 つのコンテナをビルドして起動（同じ xexam_* ボリュームを使います！自分のデータが使われるので、試す場合は別のプロジェクト名を使ってください：-p some-other-name）
docker compose -f docker/docker-compose.build.yml up -d --build

# チェック用スクリプトはすべて一時的なプロジェクト名と一時ボリュームを使い、xexam_* ボリュームには触れません
docker build -f nginx/Dockerfile -t xexam-frontend:test .
python -I tests/integration/nginx_check.py xexam-frontend:test 18080   # 419 項目、ダミーのバックエンドとダミーの ai-service を使用
                                                                      # （レート制限、ボディの上限、認証ステップ、ヘッダーの除去、ストリーミング）
python -I tests/integration/stack_check.py 18090                      # 482 項目：架空の AI プロバイダーと一緒にスタック全体を起動
                                                                      # （3 つのイメージをビルドします）：ログイン、インポート、成績の記録、2 つのブラウザでの
                                                                      # 1 つの未完了の練習（v3.8）、AI 設定、
                                                                      # ストリーミングの回答、AI+ 機能とその一時停止、
                                                                      # ハートビートと docker stop、返答言語、フリーモード（ユーザーごと）、
                                                                      # AI+ の学習機能（ヒント、解説、要約、チャットとそのタイトル、
                                                                      # 保存済みの回答、使用中の流れ、何も記録しないこと）、
                                                                      # 永続化、WAL、システムログ、
                                                                      # reset-password、docker stop、各ボリュームの中身
python -I tests/integration/migrate_check.py backend/target/debug/xexam-backend   # 208 項目（Linux では 210）：progress.json の移行、WAL と DELETE への
                                                                      # 切り替え、すべての古いスキーマ → 15、内部トークン（先に cargo build が必要）

# 手動だけで、CI にはありません（公開済みのイメージを取得します）：v0.9.1、v1.9、v2.1 のイメージが書いた AI のデータベース
python -I tests/integration/ai_upgrade_check.py
```

**AI のスキーマが変わるとき**（`ai-service/src/store/`）は、リリースの前に `ai_upgrade_check.py` を 1 回実行してください：公開済みのイメージを起動してデータベースを書かせ、このバージョンでアップグレードし、古いイメージが新しいファイルを拒否することを確かめます。v3.8 ではスキーマが変わりました（11 から 12）。CI がこれを知らせることはありません。

どのスクリプトも、確認した項目と、最後に `All N checks passed` を出力します。`nginx_check.py` と `stack_check.py` の最後の引数は、使うホストのポートです。お使いのマシンで空いているものを選んでください。`stack_check.py` は任意の `XEXAM_STACK_COMPOSE` を読みます：同じ形の別の compose ファイル（たとえば、イメージのタグとコンテナ名を変えた `docker/docker-compose.build.yml` のコピー）を使えるので、いつものものを使うインストールと並べて実行できます。コンテナは、その compose のサービスから見つけます。`nginx_check.py` には約 2 分半かかります。1 つの項目が、AI 設定の遅い **テスト** のために 95 秒待つからです。`stack_check.py` は学習用の質問の間隔を空けます（セッションの Cookie あたり約 3.2 秒）。Nginx は、バースト 10 の後は 1 つのセッションが 3 秒に 1 回しか AI の回答を始められないようにしている（ゾーン `aisend`、1 分に 20 回）ためで、これで約 1 分半増えます。スクリプトは自分で書く架空の問題集を使い、あなたのデータには触れません。

compose ファイルと `.env` は `docker/` にあり、`docker/docker-compose.build.yml` はリポジトリのルート（`..`）をビルドコンテキストにします。フロントエンドのイメージは、リポジトリのルートからビルドします。`nginx/Dockerfile` は、Node のビルド段階に 3 つの更新履歴をコピーします（`COPY docs/en/changelog.md /docs/en/`。`ja` と `zh-CN` も同じ）。「Xexam について」のページが、これらから作られるためです。同じ理由で、`.dockerignore` は `docs/` と README をビルドコンテキストから外したうえで、この 3 つのファイルだけを戻します。完成したイメージに入るのはビルドした静的ファイルだけです。

### 5.1 電話の幅での確認（v1.0）

`tools/phone-walk/walk.py` は、自分専用の使い捨てのスタックを起動します（3 つのイメージを一意な名前で、それぞれのボリュームを持たせ、`TZ=UTC`、架空の AI スタブ、127.0.0.1 の空いているポートで）。Chrome を電話のエミュレーションで DevTools プロトコル経由で操作し、`report.json` とスクリーンショットを `--out` のフォルダに書きます。作ったものだけを削除します。スクリーンショットのツール（`tools/phone-walk/README.md`）と同じく、Docker、Chrome または Chromium、`openpyxl` を入れた Python 3.8 以上が必要です。

```sh
python tools/phone-walk/walk.py                      # 既定の実行：報告とスクリーンショットを新しい一時フォルダに
python tools/phone-walk/walk.py --full               # 幅の一覧すべてでの、すべての確認（最後のゲートだけ）
python tools/phone-walk/walk.py --pages home,quiz,result,ai,menu   # これらのページだけ
python tools/phone-walk/walk.py --only W-QZ-*,W-CH-1 # 確認 ID による絞り込み（レビューする人向け）
python tools/phone-walk/walk.py --full --skip "W-QZ-*,W-CH-*"   # このパターンに合う確認以外のすべて（--only の後に適用）
python tools/phone-walk/walk.py --langs zh --widths 390x844,360x740 --themes light
python tools/phone-walk/walk.py --keep               # スタックを動かしたままにする。URL と架空のアカウントを表示
python tools/phone-walk/walk.py --keep --lan         # 同じ。ホームネットワーク上の電話用（先に警告が出ます）
python tools/phone-walk/walk.py --out <dir> --chrome <path>
```

- **幅の一覧**：縦向き 360×740、390×844、412×915。横向き 740×360 と 844×390。タブレット 768×1024。デスクトップ 1280×800。ライトとダークのテーマ。zh が先で、次に en と ja。
- **既定の実行**：コントラスト（ライトとダーク、zh、390×844 と 1280×800）、文字の収まり（それを指定した行の、zh、en、ja のライト）、それ以外のすべての確認は zh・ライトで、その行が指定したサイズで行います。`--full` はすべてを幅の一覧全体で実行し、最後のゲートだけに使います。
- **出力**：`report.json`（確認ごとに 1 項目：ID、ページ、状態、ユーザー、サイズ、言語、テーマ、合否、詳細、スクリーンショット）と、`<check>-<page>-<user>-<lang>-<theme>-<w>x<h>.png` という名前のスクリーンショット。P1 の確認が 1 つでも失敗すると終了コードは 1 です。複数を同時に動かすときは、実行ごとに別の `--out` フォルダを指定してください。
- **CI**：フルの確認は、`dev` へのプッシュのたびに `.github/workflows/ci.yml`（8 節）の一部として 機能ごとに最大 19 個の分割へ均等に分けて実行されます（`tools/phone-walk/ci_plan.py` が `tools/phone-walk/ci-timings.json` の実測秒数から計画します。各ランナーは 3 つの言語を 3 つの `walk.py` プロセスで同時に動かします）。`main` では実行しません。そこではイメージをビルドキャッシュから取ります。`XEXAM_WALK_BACKEND_IMAGE` と `XEXAM_WALK_AI_IMAGE` の**両方**が設定されているときは、`docker build` を行わず、その 2 つの既存イメージに、この実行専用の一意なタグを付けます（後始末で消すのは付けたタグだけです）。未設定なら従来どおりビルドします。`--skip` は `--only` と同じくカンマ区切りのパターンを取ります。ほかのすべての分割のパターンを `--skip` に並べた分割は、誰も挙げていない確認 ID を実行し、何も残らないときは終了コード 0 と項目 0 件の報告で終わります。
- **1 つのアカウントの 2 台の端末（v3.8）**：`checks_v38_sync.py`（`W-V38-SY-1` から `W-V38-SY-11`、CI の分割「one account, two devices」）は、同じ架空のユーザーで 2 つの `Device`（スマートフォンとコンピューター）を開きます：一方で始めたものをもう一方で続ける、一方が表示している間にもう一方で終了または破棄する、ネットワークなしで答える、放置した端末で時間が切れる時間制限付きの試験、1 つのブラウザの 2 つのウィンドウ、2 つの未完了のセッション。端末の間を伝わらなければならないものの確認は、ここに入れます：変更はヘルパー（`learn`、`until`）で待ち、決まった時間のスリープは決して使いません。`checks_v38_lists.py`（`W-V38-HOME`、`W-V38-LONG`）は、ホームの最初の画面と 300 枚のカードの一覧を確認します。これだけを実行するには `--only 'W-V38-*'` を使います。
- **スキップは失敗です（v3.8）**：確認するものが見つからない確認は失敗します。例外は、`tools/phone-walk/skips.py` にサイズと理由付きで載っているものだけです。登録されているのに、どの報告にも項目を残さない確認があると、CI の走査は失敗します。`python tools/phone-walk/test_ci_plan.py` は、計画、まとめ、スキップを約 1 秒でテストします（標準ライブラリだけ）。
- **データ**：架空のアカウントと問題集だけです（`seed_extra.py`、`seed.py`）。ほかのインスタンスには決して接続せず、キーを表示しません。v2.6 からは、架空のユーザーは全員 `sam@example.com` のようなメールアドレスでログインし、表示名を持ちます（`seed.LOGINS`、`seed.NAMES`）。`seed.Session.sign_in` は最初のログインのページ（新しいパスワードとユーザー名、またはユーザー名だけ）を通過します。v2.6 のチェック（`checks_v26.py`、ID は `W-V26-*`：ランキングとよく間違える問題のボード、評価のカード、タイル、プロフィール、中央に置いたページ、システムログのページ送り、最初のログイン）は `tools/phone-walk/README.md` に一覧があり、`--pages` は `profile` を知っています。`--lan` は自分の電話での短い試用用です。Ctrl+C までは、ネットワーク上のどの機器からもそのスタックに届きます。
- **インストールしたアプリのナビゲーション（v3.3）**：走査はアプリをインストールできないので、`Device.set_nav_mode(mode)`（`device.py`。`ios`、`android`、`desktop`、`desktop-mac`、`tab`、`None` で解除）がページのスクリプトより先に走査専用のグローバル `__XEXAM_NAV_FORCE__` を入れて再読み込みします。ユーザーエージェントと `navigator.platform` もそのプラットフォームに合わせます。`src/utils/app-mode.ts` は起動時にこのグローバルを 1 回だけ読み、`html[data-nav-mode]`（`app-ios`、`app-android`、`app-desktop`、`tab`）とクラス `installed` を設定します。強制した `android` も、本物と同じく `CloseWatcher` が必要です。URL やストレージによる切り替えはありません。チェック `W-V33-*`（`checks_v33.py`：モード、履歴、iOS の左端スワイプとタップでのスライド、Android の戻る順序、デスクトップのキー、外部の履歴項目、アプリらしさの CSS、戻った後のフォーカスとスクロール、ブラウザーのタブでの修正）は専用の CI シャード **nav-installed**（`ci_plan.py` の `FUNCTIONS`）で実行します。一覧は `tools/phone-walk/README.md` にあります。単独では `--only 'W-V33-*'` で実行します。

## 6. 旧版との照合（回帰）

旧版の Python 実装はリポジトリから削除されましたが、その挙動は `tests/baseline/` に固定されています（すべて架空の合成データです）：

| スナップショット | 内容 | 使うもの |
|---|---|---|
| `golden/NNN_*.json`（172 件） | 旧版の各エンドポイント × 各状態の実際のレスポンス（ステータスコード、安定したレスポンスヘッダー、正規化後の本文） | `backend/tests/api_golden.rs` が順番に新しいルートへ再生し、項目ごとに比較する |
| `fixtures/*.xlsx` + `parser_golden/*.json`（49 件） | 合成ワークブック（旧版の形式である 3 列と 4 列）と、それぞれに対する旧パーサーの出力 | `backend/tests/parser_golden.rs`（パーサーは今もそれらをバイト単位で同じに読まなければならない。インポートはそれで形式を見分けて拒否する） |
| `golden/id_vectors.json`（85 件のアサーション） | 問題 id のアサーション。各件にハッシュ対象のバイト列が付く | `backend/tests/id_vectors.rs` |
| `fixtures/sample.db` + `golden/store_sample_outputs.json` | 旧実装が書き出したサンプルデータベースと、その各インターフェースの出力 | `backend/tests/db_golden.rs`（現在のスキーマへの移行も確認する） |
| `golden/allowed_differences_rust.json`（23 項目）、`allowed_probe_differences_rust.json`（51 項目） | Rust 実装が旧版を置き換えたときに、意図的に旧版と異なっていた箇所。各項目に理由が 1 文付く（中国語）。記録であり、テストは読まない | [api.md](api.md) の第 7 節 |

- `api_golden.rs` は、すべてのキャプチャを 5 つの結果のどれかに分類し、`cargo test --test api_golden -- --nocapture` でその表を表示します。現在：一致 84、キャプチャからエンジンに入力して一致 58、意図した差異 16（405 を返すようになった未対応のメソッド 7 つと、v0.7.5 から `bankCount` 抜きで比較する `GET /api/info` のキャプチャ 9 つ）、スキップ 14（Nginx が配信する静的ファイルと、レスポンスのないキャプチャ 1 つ）、差異 0。差異のあるキャプチャが 1 つでもあれば、テストは失敗します。
- キャプチャが対象とする挙動を**変更**したい場合：コードを変更し、意図した差異を理由とともに `api_golden.rs` に教えます（`bankCount` と同じように）。ゴールデンレスポンスを直接変更しないでください。
- 旧版のキャプチャ / 照合 / プローブ用スクリプトは旧 Python コードに依存していたため、コードと共に削除されました。必要な場合は、Git タグ `python-v0.2` とコミット履歴から取り戻してください。

## 7. データ保護のルール

- `data/`、`data-ai/`、`progress.json`、ご自身の問題集の Excel ファイルを、読み取る・出力する・コミットする・変更する、のいずれも**しないでください**。
- 本物の AI のキーを、コード、テスト、ドキュメント、スクリーンショットに決して入れないでください：テストは明らかに偽物のキー（`sk-demo-…`、`gw-demo-…`）を使い、例には `example.com` のアドレス、たとえば Gateway なら `https://ai-gateway.example.com/<route>` を使います。
- 試す操作は必ずコピーか一時ディレクトリで行ってください。本物の `xexam.db` に対して「どうなるか見てみる」ようなコマンドを実行しないでください。古いデータベースを新しいバージョンで開くと移行される（そして WAL に切り替わる）点にも注意してください。
- `docker compose down -v` を実行しないでください。
- コード、テスト、ドキュメントの例には架空の内容だけを使い、本物の試験問題は使わないでください（`tools/screenshots/demo_banks.py` のデモ用問題集「General knowledge」と「Kitchen basics」、または `frontend/src/pages/banks.ts` にある架空の 6 列形式の例）。

## 8. CI

パイプラインは 1 つだけです：[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)。`main` と `dev` へのプッシュ、`main` へのプルリクエスト、手動での起動のときに実行されます。

| ジョブ | 内容 |
|---|---|
| `check` | `VERSION` に `CODE_VERSION=` と `RELEASE_VERSION=` の行が**ちょうど 1 つずつ**あり、どちらも `0.7` や `0.6.5` のような形で、`RELEASE_VERSION` が `CODE_VERSION` より新しくないこと。3 つの更新履歴（`docs/en/changelog.md`、`docs/ja/changelog.md`、`docs/zh-CN/changelog.md`）それぞれの最新の項目 = `CODE_VERSION` で、3 つとも同じ `### vX.Y — 日付` の見出しが同じ順に並ぶこと。どの README にも更新履歴の項目がなく、それぞれが自分の言語の更新履歴へリンクしていること。各 README の冒頭のリリースバッジ = `RELEASE_VERSION`。`backend/Cargo.toml`、`ai-service/Cargo.toml`、`frontend/package.json` が `CODE_VERSION` であること。配置（ルートの README は `README.md` だけ、残り 2 つの README は `README/`、compose ファイルと `.env.example` は `docker/`）、`docker/docker-compose.yml` が 3 つのイメージを Docker Hub から pull すること、ドキュメントのチェック（9 節）。このジョブの出力 `version`（`CODE_VERSION`）を後のジョブが使います |
| `frontend · test (x86)` | 型チェック、単体テスト、ビルド |
| `backend · test (x86)` | fmt、clippy、1191 件のテスト、および `progress.json` の移行チェック。Rust キャッシュは毎回新しいキーを使い、同じ `Cargo.lock` の最新キャッシュを読み込む |
| `ai-service · test (x86)` | fmt、clippy、ai-service の 1587 件のテスト、そして TLS ガード：`cargo tree` に `aws-lc`、`openssl-sys`、`native-tls` が含まれないこと。Rust キャッシュは `backend` と同じ扱い |
| `<component> · image build (x86\|arm64)` | 同じ名前の 3 つのジョブ：x86 のフロントエンドイメージ単独（`Nginx · test` ができ次第始められるように）、x86 のバックエンドと ai-service のイメージ、arm64 のイメージ。合わせて、3 つのイメージ（frontend、backend、ai-service）を、それぞれ両方のアーキテクチャでネイティブにビルド（x86 は `ubuntu-latest`、arm64 は `ubuntu-24.04-arm`、エミュレーションなし。最大 60 分）。`check` の直後、テストと並行して実行。各ビルドは、レイヤーを GitHub Actions のキャッシュにスコープ `<component>-<arch>`（たとえば `backend-x86`）で書き込み、その後イメージを起動して確認します：バックエンドは `/api/info` で正しいアーキテクチャ（`x86_64` または `aarch64`）と `CODE_VERSION` を返し、フロントエンドは `/healthz` に応答して `index.html` を配信し、ai-service は単独でヘルスチェック（`xexam-ai-service healthcheck`）に通り、`/healthz` で同じものを返す |
| `Nginx · test (x86)` | x86 のフロントエンドイメージのビルドの後（ほかの 2 つは待たない）：`frontend-x86` のキャッシュから `xexam-frontend` イメージをもう一度ビルドし（npm の作業なし）、419 項目の Nginx チェックを実行 |
| `end-to-end · test (x86)` | x86 の 3 つのイメージのビルドがすべて終わった後：compose スタック全体を起動（3 つのイメージは、統合した compose ファイルと `crazy-max/ghaction-github-runtime` を通じて、同じキャッシュのスコープ `backend-x86`、`frontend-x86`、`ai-service-x86` からビルドされ、再コンパイルはなし。架空の AI プロバイダー）し、482 項目のエンドツーエンドのチェックを実行（最大 45 分） |
| `<component> · image publish (x86\|arm64)` と `<component> · image tags` | `main` のみ。すべてのテスト、イメージのビルド、`Nginx · test`、`end-to-end · test` が通った後：`image publish` が 3 つのイメージをそれぞれ専用のネイティブランナー（amd64 は `ubuntu-latest`、arm64 は `ubuntu-24.04-arm`、並行。イメージのビルドの `<component>-<arch>` キャッシュのレイヤーを再利用）でビルドしてダイジェストでプッシュし、`image tags` が両者を 1 つのマルチアーキテクチャイメージにまとめて、タグ `latest`、`v<CODE_VERSION>`、`sha-<コミット>` で Docker Hub（`docker.io/yuminspace/`、公開。`docker/docker-compose.yml` が pull するのはこちら）と ghcr.io（公開のミラー）に付け、両方でマニフェストとタグを検証。リポジトリのシークレット `DOCKERHUB_USERNAME` と `DOCKERHUB_TOKEN`（必要に応じて変数 `DOCKERHUB_NAMESPACE`）が必要で、ない場合は何もプッシュせずに止まる |
| `release` | `main` のみ（`image tags` の後）：GitHub Release `v<CODE_VERSION>` を作成（または更新）。リリースノートは `docs/en/changelog.md` から取る（`scripts/release-notes.py`）。`main` にすでに記録されたリリースより古いバージョンの実行では、その Release を最新（latest）にしない。最後のステップでリリースを記録する（8.1 節） |
| `phone walk · plan` | `dev`（と他のブランチでの手動起動）、`check` の直後：自己テスト `test_ci_plan.py`（v3.8）、続いて `python3 tools/phone-walk/ci_plan.py` を実行します。確認 ID を機能ごと（「AI chat」「quiz and answer sheet」「home dashboard」「users, logs and records」「banks and AI import」「common checks · <ページ>」など）にまとめ、すべての分割がほぼ同じ時刻に終わるように詰め（長いものから順に、最も空いているランナーへ。同じ機能のランナーを優先）、予測の所要時間が最も短くなる分割数を 8〜19 から選びます（GitHub の無料プランは同時に 20 ジョブまで）。目標より長い機能は確認 ID で切り、それでも長い 1 つの確認またはページはテーマで切ります（`--themes light` / `--themes dark`、2 つの分割）。出力は次のジョブのマトリクス（`fromJSON`）になり、計画の表はジョブの要約に、計画そのものはアーティファクト `walkplan` に入ります。既知の確認 ID はちょうど 1 つの分割に入ります（計画は受け入れる前に検証されます）。実測のない ID には既定の見積もりを使い、「other checks」を持つ分割が受け皿（ほかの分割の ID をすべて `--skip`）になるので、何も落ちません |
| `phone walk · <分割名>` | `dev`（と `main` 以外のブランチでの手動起動）のみ。`main` やプルリクエストでは実行しません。その実行の**すべて**のテストとイメージのビルド（3 つのテストジョブ、両アーキテクチャの 3 つのイメージのビルド、`Nginx · test`、`end-to-end · test`）が成功した後にだけ始まります。計画の分割ごとに 1 ジョブ（それぞれ最大 60 分、機能名で命名。例 `phone walk · AI chat · history drawer`）で、各ジョブが自分の `--only` / `--pages` / `--skip` / `--themes` で `tools/phone-walk/walk.py --full`（5.1 節）を、**言語ごとに 1 つ、3 つのプロセスで同時に**動かします（`--langs zh` / `en` / `ja`。それぞれ専用のスタック（ランダムなコンテナ名と空きポート）、専用の Vite のビルドフォルダと Chrome のプロファイルを持ち、10 秒ずらして開始します。出力の行には `[zh]` / `[en]` / `[ja]` が付きます）。その後 `ci_plan.py --merge` が分割ごとに 1 つの `report.json` を書きます。各分割は、backend と ai-service の x86 イメージをイメージのビルドのキャッシュ（スコープ `backend-x86` と `ai-service-x86`、読み取りのみ、再コンパイルなし）から読み込み、`XEXAM_WALK_BACKEND_IMAGE` と `XEXAM_WALK_AI_IMAGE` で確認に渡します。CJK と絵文字のフォントを入れ、ランナーの Chrome を使い、`TZ=UTC` で動きます。出力フォルダはアーティファクト `walk-<分割名>`（`report.json` とスクリーンショット、7 日間保存。`walkreport-<分割名>--attempt-<n>` は `report.json` だけ。再実行した場合、まとめは各分割の最新の試行を読みます）としてアップロードされます。確認のプロセスが終了コード 1（P1 の確認が失敗）で終わるか、報告を残さなかった場合、このジョブは失敗します |
| `phone walk · summary` | `dev`（と他のブランチでの手動起動）、全分割の後（一部が失敗しても実行しますが、新しいプッシュで実行が取り消された場合は実行しません）：報告をまとめ（期待する件数は計画の分割数）、分割ごとと全体の合計、失敗した項目すべて（ID、ページ、サイズ、言語、テーマ、詳細）をジョブの要約に書き、計画または分割のジョブが成功しなかった、報告が欠けている、P1 の確認が失敗した、または（v3.8）どの報告にも項目のない確認 ID がある場合に失敗します。認めたスキップも、理由付きですべて一覧にします。見るべき状態はこれ 1 つで、下の main の門番もこれを調べます。実測秒数（確認 ID と言語ごと、各項目の `ms` から）もアーティファクト `walk-timings` に書きます。分割の終了時刻が数分以上ばらつくときは、それを `tools/phone-walk/ci-timings.json` に上書きします（または `ci_plan.py --update-from`、`tools/phone-walk/README.md` 参照）。最も遅い分割が所要時間を決めます：最初の計画ではビルドの後でおよそ 12 分の見込みです（以前の 20 分割の実行では分割ごとに 10〜45 分でした） |

`dev` へのプッシュでは、`end-to-end · test (x86)` までのジョブに加えて電話の幅での確認を実行し、**公開は一切行いません**。`main` へのプルリクエストでは電話の幅での確認を除いた同じものを実行します。公開されるのは `main` へのプッシュだけです。`dev` や他のブランチで手動起動した場合は、そのブランチへのプッシュと同じ動き（確認を実行）になり、`main` で手動起動した場合は `main` へのプッシュと同じ動き（確認なし、門番が働く）になります。

**main の門番。** 確認は長いので 2 回は実行せず、`main` では動かしません。`main` へのプッシュ（と `main` での手動起動）では `check` の最初のステップが、GitHub API（読み取り専用、実行自身のトークン）で、まったく同じコミットの `dev` 上のこのワークフローの実行のうち、成功で終わり、かつ `phone walk · summary` が成功したものを探し、なければ実行全体を止めます（何も公開されません）。`main` が公開するのは、`dev` での実行が、確認を含めて通ったコミットだけです。先に `dev` にプッシュして緑になるのを待ち、それから `main` をそのコミットへ fast-forward で進めてください（マージコミットは SHA が新しく、`dev` の実行がありません）。リリースのボット自身のコミットには `[skip ci]` が付いているので、門番には届きません。

### 8.1 リリースの後：ボットのコミット

`RELEASE_VERSION` を動かすのは、イメージが公開され、GitHub Release ができたときの `release` ジョブの最後のステップだけです。

1. 最新の `origin/main` の上で `scripts/set-release-version.py <バージョン>` を実行し、`VERSION` の `RELEASE_VERSION` と、3 つの README の冒頭のリリースバッジ（代替テキスト、URL、幅）を書き換えます。
2. それを **`Record release v<バージョン>: RELEASE_VERSION and the README badge [skip ci]`** として、`git push` ではなく GitHub API（GraphQL の `createCommitOnBranch`）で `main` にコミットします。GitHub がこのコミットに署名するので、**Verified** と表示されます。リクエストには出発点の `main` のコミットを指定するので、その間に `main` が進んでいれば API が拒否します。ワークフロー自身のトークンで作ったコミットは新しい実行を起こさず、メッセージにも `[skip ci]` が入っています。何も変わらないとき（やり直しの実行）は、何もコミットしません。
3. `dev` に独自のコミットがなければ、`dev` を同じコミットまで早送り（fast-forward）します。`dev` が先に進んでいる場合（またはリリース中に進んだ場合）は `dev` に触れず、実行の中に **注意（notice）** を出します：`merge main into dev (git pull origin main on dev) before the next merge to main`。どちらの場合も、リリースは完了しています。

`set-release-version.py` は `RELEASE_VERSION` を戻すことはありません。古い実行の release ジョブをやり直しても何も変えず、0 で終了します。`CODE_VERSION` より新しいバージョンは拒否します。

そのため、リリースのたびに、`origin/main`（と、たいていは `origin/dev`）には、お手元のクローンより 1 つ多くコミットがあります。

- **次にプッシュする前に**、両方のブランチを更新してください：`git checkout main && git pull`、続いて `git checkout dev && git pull`。
- **実行に注意が出ていたときは**、次に `main` へマージする前に、`main` を `dev` にマージしてください：`dev` で `git pull origin main` を実行し、`dev` をプッシュします。そうしないと、次の `main` へのマージでボットのコミットが抜けたり、`VERSION` やバッジで衝突したりします。

## 9. ドキュメント

- 言語ごとに 1 つのフォルダがあります：`docs/en`（英語、原文）、`docs/ja`（日本語）、`docs/zh-CN`（簡体字中国語）。どのフォルダにも同じ 9 つのドキュメントがあります：`api`、`architecture`、`changelog`（v0.9.1 から。以前は README の中にありました）、`database`、`deployment`、`development`、`migration`、`security`、そして v0.7.5 からは `usage`（アプリの使い方。README から移しました）。それぞれのフォルダに専用の `screenshots/` があります。
- `docs/zh-CN/history/` には、Rust へ切り替えたときの古いドキュメント（監査、計画、リスク評価）があります。中国語のみで、今後は更新しません。
- `docs/en/openapi.yaml` はすべての言語で共有します。日本語と中国語のドキュメントは `../en/openapi.yaml` にリンクします。
- **データベースの図はずれません（v3.1）。** `database.md` のすべての図（第 3 節、8.2 節、第 9 節）は、`cargo test` の一部として、`backend/tests/docs_diagrams.rs`（メインのデータベース）と `ai-service/tests/docs_diagrams.rs`（AI のデータベース）が新規のデータベースと照合します。テーブル、列とその順序、宣言された型、`PK` / `FK` の印、全体図の外部キー、そして 3 言語で同じエンティティと列であることです。`ai-service/tests/v35_database_doc.rs` は、AI のデータベースのすべてのインデックスの名前が 3 言語すべてに出ていることも確かめます。テーブルや列を変えるときは、同じコミットで `docs/en`、`docs/ja`、`docs/zh-CN` の図も変えてください。そうしないと、違いのある言語、節、エンティティ、列がテストに示されます。図の中のコメントは言語ごとに違っていて構いません。
- README は短くしてあります：Xexam でできること、クイックスタート、設定、アップグレード、ドキュメントへのリンク、更新履歴（同じ言語の `changelog.md`）へのリンクです。アプリの使い方、Excel の形式、インポートの規則は `usage.md` に、デプロイの詳細、バックアップ、セキュリティ、アーキテクチャ、開発はそれぞれのドキュメントにあります。詳細は 1 か所に書き、そこへリンクしてください。
- どのドキュメントも、ほかの 2 つのフォルダにある同じドキュメントへのリンクを並べた言語バーで始まります。リンクはファイル自身のフォルダからの相対パスで、リポジトリのルートは `../../` です。
- 先に英語のドキュメントを変更し、同じ変更の中で日本語と中国語のドキュメントも更新します。UI の項目名は、その言語のカタログのとおりに太字で書きます。問題の言語の切り替えは、常に **English** / **中文** / **日本語** です。
- CI の `check` ジョブは、次のどれかに当てはまると失敗します：9 つのドキュメント `api` … `usage` のどれかが言語フォルダにない、`docs/` に `en`、`ja`、`zh-CN` 以外のフォルダやファイルがある、README やドキュメントの相対リンクや画像のパスが存在しないファイルを指している。GitHub のページへのリンク（`../../releases` など）も確認します。これらは `../` でちょうどリポジトリのページまで戻る必要があります（`README/` の中では `../../../` で始まります）。

### 9.1 スクリーンショット

README とドキュメントの画像（`docs/<lang>/screenshots`。言語ごとにデスクトップ 32 枚と iPhone 13 枚、v3.7 から合わせて 45 枚）は、リポジトリのルートで `python tools/screenshots/retake.py` を実行して作ります。このツールは `backend/Dockerfile` と `ai-service/Dockerfile` からバックエンドと ai-service のイメージを一意のタグ（`xexam-shots-backend:<hex>`、`xexam-shots-ai-service:<hex>`）でビルドし、新しい Docker ネットワーク上で、新しいボリューム（それぞれに `/data`、共有のリンクボリューム。ai-service には読み取り専用）と `TZ=UTC` で、架空の AI プロバイダー `tests/integration/ai_stub.py`（ネットワーク上の名前は `ai-stub`）と並べて動かします。フロントエンドを Vite でビルドし、空いているポートで `vite preview` で配信してから（認証のプラグインが、Nginx と同じく AI のリクエストをすべてバックエンドに確認します）、API を通じて架空のデモ用問題集、ユーザー、記録をインスタンスに入れ、架空のプロバイダーと架空のキーで AI を設定します。そのあとで初めて sam と alex に AI+ 機能を与え（AI+ が利用可能でない間は、バックエンドが拒否します）、alex の AI+ 機能を一時停止するので、画像には明るいバッジ、暗いバッジ、バッジなしと、**利用中** の行と **一時停止中** の行が写ります。再起動の後は、`GET /api/users` が `aiAvailable: true` を返すまで待ちます。システムログにログインとユーザーの変更の短い流れだけが出るようにバックエンドを再起動し、それから言語ごとにヘッドレス Chrome で本物の UI を操作します：AI チャットの場面は管理者のフリーモードをオンにして（緑の **フリーモード** タグが出ます）チャットを始め、ページから 2 つ目の質問を送り（その実行の言語で送るので、回答もその言語になります）、終わったらチャットを削除してフリーモードをオフに戻します。v0.9 の学習用の場面は、練習の問題の AI ヒントのウィンドウ、試験の結果のカードの AI 解析のウィンドウ、学習記録の AI まとめのウィンドウを開き（`desktop-17-ai-hint`、`desktop-18-ai-result`、`desktop-19-ai-summary`、`iphone-5-ai-hint`）、架空のプロバイダーの文を表示します。同じ実行でレイアウトも確認します（確認に失敗すると止まります）：練習のアクションバーは 390 px で最大 2 行、学習記録は 800 px（英語と日本語）でカードのレイアウトになり、横スクロールがないことです。AI 設定の場面は **テスト** を押し、ページを 2 枚の画像で見せます（設定と、AI+ 機能の列付きの AI+ ユーザー、そして使用量、保存期間、安全上限）。そのため、使用量の数字は言語ごとに少し違います。画像は、文やカードが途中で切れない位置で切り取り、PNG のメタデータを取り除きます。コンテナ、ボリューム、ネットワーク、イメージのタグ、一時フォルダ、プロセスは、エラーの後でも最後に削除します。

オプション：`--lang en|ja|zh-CN|all`、`--out DIR`（`DIR/<lang>/` に書き込むので、`docs/` に触れる前に比べられます）、`--only desktop-13-logs.png,...`、`--chrome PATH`（または `XEXAM_CHROME` / `CHROME_PATH`）、Docker が使えないときの `--backend cargo`（この場合、システムログの画像は撮りません）。Python 3.8+ と `openpyxl`、Node.js、Docker、Chrome または Chromium が必要です。`tools/screenshots/README.md` を参照してください。`--backend cargo` では、`backend/` と `ai-service/` を cargo でビルドし、架空のプロバイダーをローカルの Python のプロセスとして動かします。2 つのページは、カードが画像の中で終わるように、ページそのものの中で短くしてあります：問題集の管理では形式のガイドを最初の 2 つの部分だけ開いた状態にし、「Xexam について」では最新のバージョンの最初の項目だけを表示します。2 回か 3 回の実行を同時に行えます（ほかの実行に先にポートを取られたときは新しいポートでやり直し、`npm ci` はロックファイルの後ろで実行されます）。`python -I` ではなく `python tools/screenshots/retake.py` として起動してください：`-I` は、`openpyxl` がたいていインストールされているユーザーの site-packages を隠します。UI やバージョンを変えたら画像を撮り直し、目で確かめてから `docs/` に書き込んでください。

### 9.2 アイコン

アプリのアイコン（ヘッダーのロゴ、ブラウザのタブ、スマートフォンのホーム画面、README）は `frontend/public/` にあります：`icon.svg`、`icon-32.png`、`icon-192.png`、`icon-512.png`、`apple-touch-icon.png`（180 × 180。iOS が自分で角を丸めるので、角を透明にしません）。`python3 -I tools/icons/make_icons.py <source.svg>` は、1 つの元の SVG から 5 つすべてを書き出します：ヘッドレス Chrome（`tools/screenshots/browser.py` の DevTools のクライアント）で PNG を描き、IHDR、IDAT、IEND のチャンクだけで純粋な Python で符号化し直すので、メタデータを持たず、出力はピクセルだけで決まります。すべてのファイルの SHA-256 を出力し、何度実行しても同じ結果になります。

### 9.3 手書きフォント

`python3 tools/fonts/subset_hand_font.py`（`pip install fonttools brotli` が必要）は、`tools/fonts/xiaolai-hand.woff2` を `frontend/src/assets/fonts/` の 4 つの `xiaolai-hand-*.woff2` に分け、`frontend/src/styles/hand-font.css` を書き出します。これらは手で編集しないでください。`frontend/src/domain/hand-font.test.ts` が文字の名前を挙げて失敗したら、画面の文字に、まだ画面用のファイルにない漢字が使われています。スクリプトをもう一度実行して、5 つのファイルをコミットしてください。元のファイルはアプリには含まれません。

*(v3.9)* **Aa** を押しても何も動かないように、2 つの見た目では、行が同じところで折り返さなければなりません。そのためスクリプトは、曲線の引用符と中点（`·`）をページのフォントに任せ、ラテン文字を 93 % の大きさにします（`LATIN_SIZE`）。

### 9.4 手書きの見た目の絵（v3.9）

絵は `frontend/src/art/` のコードで描き、画像ファイルを使わないので、生成するものも、イメージに入れるものもありません。ページは `art()` に絵を求め、通常の見た目では何も受け取りません。新しい絵を加えるときは：

- 置く場所を `types.ts` の `ArtPack` に、絵を `pack.ts` に加えます。どの線も `pen.ts` のペンが引き、色は `ink.css` の変数です（ライトとダーク）。
- 絵は独立したスクリプトファイルで、手書きの見た目のときだけ取得されます。`src/art/` の外から絵を直接 import しないでください。import すると、開始時に読み込みを待つファイルに入ってしまいます。
- 描くのは、原子から銀河までの世界、本、定規やコンパスなどの測る道具です。
- 絵が何かを動かしてはいけません。同じ大きさのものと置き換えるか、`room.ts` の `placeFree()` で空いた場所を見つけるか、それができなければ省きます。**Aa** のオンとオフでページを見比べてください。
- 絵は飾りです。`aria-hidden` を付け、ポインターのイベントは受けず、動きの軽減のときは止まったままにします。いつも同じになる絵は、`kept.ts` の `kept()` か `keptIn()` を通します。ページが表示されたあとに一度だけ描かれ、そのあとはコピーされます。

## 10. バージョン、更新履歴、ライセンス

- リポジトリのルートの **`VERSION`** には、`KEY=VALUE` の行が 2 つ、それぞれちょうど 1 回ずつあります（`#` で始まる行はコメントです）：
  - `CODE_VERSION`（現在は `1.0`）：このブランチのコードのバージョン。3 つの更新履歴（`docs/<lang>/changelog.md`）すべての項目、`backend/Cargo.toml`、`ai-service/Cargo.toml`、`frontend/package.json`（`0.9` のような 2 つの部分からなるバージョンは、そこでは `0.9.0` と書きます。それぞれのロックファイルも）、`docs/en/openapi.yaml` の `info.version` と一緒に、手で上げます。イメージはこのバージョンでビルドされてタグが付き、`/api/info` もこれを返します（バックエンドはイメージの `/VERSION` から読みます）。
  - `RELEASE_VERSION`（v1.0 のリリースジョブが動くまでは `0.9.1`）：実際に公開された最後のバージョン。**手で編集しないでください**。リリースジョブが、README の冒頭のリリースバッジと一緒に書き換えます（8.1 節）。プッシュやマージだけで変わることはありません。
- 更新するたびに、3 つの言語の更新履歴（`docs/en/changelog.md`、`docs/ja/changelog.md`、`docs/zh-CN/changelog.md`）すべての一番上に、`CODE_VERSION` と同じバージョン番号の項目を 1 つ追加します。3 つの項目はいつも同じにそろえます。CI がこれを確認します。README には項目を書かず、更新履歴へのリンクだけを置きます。GitHub Release のノートは英語版から取ります。
- 「Xexam について」のページには、フロントエンドに組み込んだこれらの更新履歴が表示されます（4 節）。項目は簡単な Markdown で書きます：段落、`- ` の箇条書き、`  - ` の入れ子の箇条書き、`**太字**`、`` `コード` ``。リポジトリ内のファイルへのリンクは、そのページでは文字として表示されます。リンクは更新履歴のフォルダ（`docs/<lang>/`）からの相対パスで書きます。更新履歴を変えても、アプリに表示されるのはフロントエンドをもう一度ビルドした後です。
- 作業は `dev` で行い、`main` にはマージでインポートします。`main` へのプッシュでイメージと Release が公開されます。リリースのたびに `main` と `dev` を pull してください（8.1 節）。
- このプロジェクトは MIT ライセンスです（リポジトリのルートの `LICENSE`）。
