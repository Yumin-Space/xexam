[English](../en/database.md) | **日本語** | [简体中文](../zh-CN/database.md)

# データベース

> データベースは SQLite で、**ファイルは `xexam.db` の 1 つだけ**です。Rust バックエンドは旧 Python 版のデータベースから始まりました。元のテーブル定義（スキーマ v1）は 1 文字も変えずに残し、その後のスキーマはどれも追加（新しいテーブルと新しい列）だけで、スキーマ 11 では 9 つのテーブルを外部キー付きで作り直しました。既存のデータベースは、新しいバージョンの最初の起動時に、バックアップのコピーを書き出してから自動的に移行されます（第 6 節）。v0.7 からデータベースは **WAL モード**で動きます（第 2 節）。スキーマ番号は `meta`（`schema`）に保存されます。どのバージョンがどのスキーマをもたらしたかは下の表のとおりです。
> v0.8 からは、ai-service が専用のボリュームに **2 つ目の、別のデータベース** `xexam-ai.db` を持ちます（第 8 節）。そのスキーマは v3.8 から **12** です。2 つのサービスが互いのデータベースを開くことはありません。
> 根拠：[audit/database.md](../zh-CN/history/audit/database.md)。突き合わせテスト：`backend/tests/db_golden.rs`（旧 Python 実装で作成した `tests/baseline/fixtures/sample.db` と、コミット済みのスナップショットを使用）。移行とそのバックアップは、`backend/tests/v05_banks_records_settings.rs`（v2）、`v06_users_and_sign_in.rs`（v3）、`v065_bank_access_and_practice.rs`（v4）、`v07_bank_access_and_layouts.rs`（v4 の問題集アクセス、リリース前のデータベースの変換、旧レイアウトの問題の無効化）、`v07_wal_and_logs.rs`（WAL モード）、`v08_ai_link.rs`（v5）、`v09_ai_study.rs`（v6、バックエンドの学習ルート）、`v20_db.rs`（v11 の整理と、すべての古いスキーマが現在のスキーマになること）、`v31_migrate.rs`（v13）、`v37_pictures.rs`（v14）、`v38_db.rs`（v15）、`v39_days.rs`（v16）でテストされています。AI のデータベースは `ai-service/tests/`（スキーマ 3 は `v09_store.rs`、スキーマ 10 は `v20_schema.rs`、スキーマ 12 は `v38_answer_key.rs`）と `ai-service/src/store/` の単体テストでテストされています。**第 3 節、第 8.2 節、第 9 節のすべての図は、`backend/tests/docs_diagrams.rs` と `ai-service/tests/docs_diagrams.rs` が新規のデータベースと照合します**（テーブル、列、型、主キーと外部キー、そして 3 言語で同じであること）。そのため、図がコードとずれることはありません。

| スキーマ | アプリのバージョン | 加わったもの |
|---|---|---|
| 1 | v0.4 以前（Python 版） | 元のテーブル：questions、attempts、stats、imports、meta |
| 2 | v0.5 | 問題集、試験の詳細、設定 |
| 3 | v0.6 | ユーザーとログイン |
| 4 | v0.7 | ユーザーごとの問題集、問題集の所有者、練習の記録 |
| 5 | v0.8 | ユーザーごとの AI+ の付与と識別スタンプ |
| 6 | v0.9 | 記録を保存したセッションのキーと開始時刻 |
| 7 | v1.1 | 試験の制限時間と終了、AI が作る問題集 |
| 8 | v1.3 | セッション、アクティビティログ、システム設定 |
| 9 | v1.4 | 最終アクティビティの列 |
| 10 | v1.6 | ユーザーごとの問題集のダウンロード権限 |
| 11 | v2.0 | 整理：9 つのテーブルを外部キー付きで作り直し、旧テーブルを削除 |
| 12 | v2.6 | ユーザーの表示名 |
| 13 | v3.1 | 分類、端末、プッシュ、保存セッションのマーカー |
| 14 | v3.7 | 問題と解説の図 |
| 15 | v3.8 | アカウントの未完了の試験や練習を、どの端末でも。読み取りを速くするインデックス 6 つ |
| 16 | v3.9 | 学習した日 |

## 1. ファイルの場所

| 実行方法 | 場所 |
|---|---|
| Docker（推奨） | 名前付きボリューム `xexam_backend_data`。コンテナの `/data` にマウントされ、ファイルは `/data/xexam.db` です。コンテナを更新・削除しても失われません |
| Docker を使わない場合 | データディレクトリ（既定は `./data`、または `XEXAM_DATA`、または `--data`）の下の `xexam.db` |

ボリュームの実際の名前は `<プロジェクト名>_<ボリューム名>` = `xexam_backend_data` で、`docker volume ls` で確認できます。**`docker compose down -v` は実行しないでください**。`-v` を付けるとボリュームもコンテナと一緒に削除されます。

データベースと同じ場所にあるほかのファイル：

- **`xexam.db-wal` と `xexam.db-shm`** は、バックエンドの動作中にあります（WAL モード、第 2 節）。`-wal` ファイルには、SQLite が `xexam.db` へ書き写すまで、最新のコミット済みの変更が入っています。バックエンドが正常に停止すると、すべてが `xexam.db` に書き写され、`xexam.db-wal` は空になります。この 2 つのファイルは空のまま残ることがありますが、害はありません。これらはデータベースの一部です。バックエンドの動作中に削除しないでください。また、動作中のサーバーの 3 つのファイルを 1 つずつ順にコピーすることは決してしないでください（第 5 節）。
- **`backups/`** には、スキーマ移行の前に書き出したコピーが入ります（第 6 節）。例：`/data/backups/xexam-schema3-20261111-140501.db`。プログラムは、各スキーマの最初のコピーと、成功したアップグレードのコピーを残します。削除するのは、書き終わらなかったコピーと、もう一度失敗したアップグレードが重ねて書いたコピーだけです（v3.5、6.17 節）。それ以外は、不要になったら自分で削除してください。*（v3.8）* コマンド `xexam-backend backup` のコピーもここに `xexam-manual-<YYYYmmdd-HHMMSS>.db` として書き出されます（第 5 節）。書き込み中のコピーは名前が `.db.unfinished` で終わり、最後まで書けてディスクに保存されたときに初めて本来の名前になります。
- **`push-vapid.key`**（v3.1）は Web プッシュのサーバーの秘密鍵です（4.12 節）。1 行のファイルで、権限は 0600、最初の起動で作られます。データベースには**入りません**。移行のバックアップには入らず、データディレクトリ全体のコピーには入り、`xexam.db` だけを復元しても戻りません（その場合、スマートフォンはもう一度購読します）。

何がどこに保存されるか：

| 場所 | 内容 |
|---|---|
| ボリューム内の `xexam.db`（動作中は `-wal` / `-shm` も） | 問題集とその所有者と問題（出題停止中のものを含む）、v3.7 からはその図、インポート履歴、ユーザー（パスワードはハッシュだけ）とそのセッション、各ユーザーが使える問題集、ユーザーごとの問題ごとの統計（間違いノート）、問題ごとの詳細を含む学習記録（試験と練習。v0.9 からは、それぞれを保存したセッションのキーと開始時刻も）、v3.8 からは未完了の試験と練習（問題 id、回答、印、経過時間。問題文は含みません）、設定（テーマ、表示言語、自動で次の問題へ進む設定、問題の言語） |
| `xexam.db` の隣の `push-vapid.key`（v3.1） | Web プッシュのサーバーの秘密鍵（VAPID）。データベースにも、そのバックアップにも含まれません |
| ボリューム内の `backups/` | スキーマ移行の前に書き出されたデータベースのコピー（`xexam-schema1-…` から `xexam-schema14-…` まで）と、コマンド `xexam-backend backup` のコピー（`xexam-manual-…`、v3.8） |
| バックエンドのメモリだけ | システムログ、ログインのロック、インポートのプレビュー。どれも再起動すると空になります |
| ボリューム `xexam_ai_auth`（v0.8） | バックエンドと ai-service が共有するトークン `internal.token` だけ。バックエンドが書き込み、ai-service が読みます。データベースはありません |
| ai-service のボリューム `xexam_ai_data`（v0.8） | `xexam-ai.db`（AI 設定、暗号化したプロバイダーのキー、安全上限、チャット、メモ、使用量の統計。v0.9 からは、チャットに練習のセッションごと、試験ごと、記録の要約ごとのチャットが入り、それらが持つ問題文と AI の回答も含みます）、キーファイル `secret.key`、そして AI のスキーマをアップグレードする前に書き出したコピーのフォルダー `backups/`（第 8 節） |
| ブラウザ（`localStorage`） | ユーザーごとに：未完了の試験や練習の、このブラウザのコピー（問題 id、回答、印、答え合わせ済みの問題、経過時間。問題文は含みません。v3.8 からはサーバーにもあります。4.13 節）、まだ送れていない終了済みの結果、送信していない AI チャットの下書き（v3.8）、最初の画面を表示するための設定のコピー |

## 2. 接続設定

| 設定 | 値 | 理由 |
|---|---|---|
| `journal_mode` | `WAL`（v0.7 から）。`XEXAM_SQLITE_JOURNAL=delete` のときは `DELETE` | コミットは `-wal` ファイルにだけ書き込み、読み取り側（たとえばサーバーの横で起動したコマンドラインツール）が書き込み側を止めません。2.1 を参照 |
| `synchronous` | `FULL` | コミットのたびに、ディスクに書かれるまで待ちます（WAL モードでは `-wal` ファイルの fsync 1 回）。そのため、停電してもコミット済みのものは失われません |
| `foreign_keys` | `ON` | スキーマ 11 からメインのデータベースは外部キーを宣言し（第 3 節）、それが強制されます。子の行を残してしまう削除は、孤児を残さずに失敗します。スキーマ 11 へのアップグレードは、自分のトランザクションの間だけこれをオフにし、必ずオンに戻します（6.17） |
| `busy_timeout` | 5000 ms | 他の接続にロックされているとき、最大 5 秒待ちます |
| `cache_size` | `-32768`（32 MiB、v3.3 から） | SQLite の既定のページキャッシュは 2 MiB で、大きな問題のテーブルが何度も読むページより小さいためです。主な接続はバックエンドが動いている間ずっと使うので、キャッシュは捨てられません。メモリーは実際にページを読んだ分だけ使われます。接続ごとの設定で、ファイルには保存されません。読み取り専用の接続（v3.8、下記）はそれぞれ 8 MiB です |
| `journal_size_limit` | `16777216`（16 MiB、v3.8 から） | SQLite は `-wal` ファイルを使い回しますが、これまでで最大のインポートの大きさのまま、バックエンドが止まるまで残します。この上限があると、チェックポイントの後の書き込みで 16 MiB まで切り詰められます。インポートの実行中は、その分の空きがこれまでどおり必要です |
| 自動チェックポイント | SQLite の既定（1000 ページごと） | バックエンドの動作中、`-wal` ファイルを小さく保ちます |
| トランザクション | `BEGIN IMMEDIATE … COMMIT`、失敗時は `ROLLBACK`（`COMMIT` に失敗した場合もロールバック） | すべて成功するか、何も変わらないかのどちらかです |

**接続。** バックエンドには**主な接続が 1 つ**あり、ミューテックスの内側に置かれています。書き込みはすべてこの接続が行います。データベース呼び出しは専用のスレッド（`spawn_blocking`）で実行されるため、Tokio の実行スレッドをブロックせず、ロックも `.await` をまたぎません。これは旧版の「1 つの接続 + RLock」とそのまま対応しています。*（v3.8）* WAL モードでは、このほかに**読み取りだけの接続**が最大 2 つあります（`store/readers.rs`）。最初に使うときに、読み取り専用かつ `query_only` で開きます。大きな読み取り（問題ライブラリ、問題集の一覧、記録、学習の進み具合、ダウンロード、図、操作履歴）を受け持つので、インポートやほかの大きな読み取りを待たずに済みます。空いていれば、`GET /api/auth/state` の短い読み取りにも使います。1 回の読み取りは、最後にコミットされた状態のスナップショット 1 つなので、終わった書き込みは必ず見えます。この接続を開けないときや失敗したときは、主な接続を使います。`XEXAM_SQLITE_JOURNAL=delete` では主な接続だけです。

**起動時の圧縮（v3.8）。** SQLite は、削除したデータの場所をファイルの中に残します。`serve` の起動時に、使われていない場所が 64 MB を超え、**かつ**ファイルの半分を超えていると（たいていは図の多い問題集を削除した後です）、バックエンドは待ち受けを始める前に `VACUUM` を 1 回実行します。ログには `Gave unused room in the database file back to the disk: <before> MB -> <after> MB.` と出ます。実行中は、データボリュームに、残るデータのおよそ 2 倍の空きが必要です。ディスクがいっぱいなどで失敗したときは、ログに警告が出て、ファイルは元のまま残り、次の起動でもう一度試します。

### 2.1 WAL モード（v0.7）

- **保持される。** ジャーナルモードは `xexam.db` のヘッダーに記録されます。バックエンドはデータベースを開くたびに（サーバーでもコマンドラインのコマンドでも）このモードを求めますが、それは移行に成功した**後**だけです。開くのに失敗したとき（たとえば移行前のバックアップを書き出せないとき）は、古いデータベースファイルはまったくそのまま残ります。
- **使わない設定。** `XEXAM_SQLITE_JOURNAL=delete`（`docker/.env`、または Docker を使わない場合は環境変数）にすると、v0.6 以前のロールバックジャーナルのままになります。使うのは、データディレクトリが、WAL の共有メモリファイル `xexam.db-shm` を信頼できないストレージにある場合だけです：ネットワークファイルシステム、または Docker Desktop にバインドマウントした Windows のフォルダです。それ以外の値や値なしは WAL を意味します。この変数なしで次に起動すると、WAL に戻ります。
- **SQLite が拒否したとき。** ジャーナルモードのせいでバックエンドが起動に失敗することはありません。SQLite が WAL に切り替えられない場合（別のプロセスが切り替えを妨げる形でデータベースを開いている、またはファイルシステムが対応していない）、ログに `SQLite did not switch the journal mode to wal; continuing in mode delete` のような警告が出て、バックエンドは SQLite が報告したモードで動き続けます。
- **起動時の行。** 起動のたびに、実際のモードを 1 回ログに出します：`SQLite journal mode: wal`、または `SQLite journal mode: delete (XEXAM_SQLITE_JOURNAL=delete)`。
- **終了時。** 正常に停止すると（`docker compose stop`、Ctrl+C）、バックエンドは `PRAGMA wal_checkpoint(TRUNCATE)` を実行します。`xexam.db-wal` の中身がすべて `xexam.db` に書き写され、`-wal` ファイルは空になります。そのあと最後の接続を閉じると `-wal` と `-shm` が削除されることもありますが、（たとえば Windows では）空のまま残ることもあり、害はありません。ログには `WAL checkpoint at shutdown: everything is in xexam.db, the -wal file is empty` と出ます。そのときに別のプロセス（たとえばコマンドラインのコマンド）がまだデータベースを開いていると、チェックポイントは最後まで終わりません。そのことはログの警告に出て、SQLite が後で完了させます。
- **サーバーの動作中のコマンドラインのコマンド。** `reset-password`、`import`、`migrate-progress`、`backup`（v3.8）は、別のプロセスから同じファイルを開きます。同じコンテナ（`docker compose exec backend …`）や同じマシンでなら、WAL モードでも安全です。
- **古いバージョン。** Xexam v0.6 以前は、データベースを開くときに `DELETE` を求めるので、WAL のデータベースを自分で元に戻します。ロールバックのときに、ジャーナルモードのための追加の手順は要りません（6.7 節）。

## 3. テーブル

テーブルは 20 個で、5 つの領域に分けて図にしてあります。各図は**すべての列を `sqlite_master` に保存されているとおりに**示し（宣言された型。`PK` は主キー、`FK` は外部キー、`UK` は一意）、図では表せないキーとインデックス（部分インデックス、一意インデックス、`COLLATE NOCASE`）を表で続けます。図が必要とする別の領域のテーブルは、空の箱で描いてあります。実線は外部キーで（`|o--o{` は外部キーが NULL になりうることを表します）、点線はあえて外部キーを付けていないソフトな参照です。ほとんどのテーブルには、範囲や列挙のための `CHECK` 制約があります。完全な文は `backend/src/database/schema.rs` にあります。列の一覧では言えないことは第 4 節、各スキーマの履歴は第 6 節、データベース全体の関係を 1 枚にしたものは 9.1 節にあります。

### 3.1 問題集と分類

問題集は取り込んだ 1 つのワークブック（または AI が作った 1 つの問題集）です。ワークブックから消えた問題は削除ではなく無効化されます（4.2 節）。v3.1 からは、管理者が問題集を 1 階層の分類にまとめられます（`bank_categories`、`banks.category_id`、`banks.sort`。4.11 節）。v3.7 からは、`bank_figures` に問題と解説の図が入ります（4.18 節）。

```mermaid
erDiagram
    bank_categories {
        INTEGER id PK "自動採番、再利用しない（v13）"
        TEXT name UK "1～60 文字、大文字小文字を区別せず一意"
        INTEGER sort "分類の並び順（0..n-1）"
        INTEGER created_at "Unix 秒"
        INTEGER updated_at "Unix 秒、名前変更で更新"
    }
    banks {
        INTEGER id PK "自動採番、再利用しない（v2）"
        TEXT name "表示名：ファイル名から .xlsx を除いたもの"
        TEXT filename "この問題集に最後にインポートしたファイル名"
        INTEGER legacy_ids "1 = レガシー問題集（問題 id を問題集ごとに分けない）"
        TEXT created_at "問題集を作成した日時"
        TEXT updated_at "この問題集に最後にインポートした日時"
        INTEGER owner_id FK "新しい問題集としてインポートしたユーザーの users.id（v4）"
        TEXT ai_job UK "AI 生成した問題集のジョブキー。それ以外は NULL（v7）"
        TEXT ai_meta "AI 生成した問題集の JSON 情報（v7）"
        INTEGER category_id FK "bank_categories.id。NULL = 未分類（v13）"
        INTEGER sort "グループ内の位置 1..n。0 = まだ未配置（v13）"
    }
    questions {
        TEXT id PK "問題の識別子（4.1 節）"
        TEXT sheet "シート名"
        INTEGER row_no "Excel 上の行番号（表示専用）"
        INTEGER seq "問題集内の順序"
        TEXT data "問題全体の JSON（4.7 節）"
        INTEGER active "1 有効 · 0 無効"
        TEXT added_at "問題集に最初に入った日時"
        TEXT updated_at "最後にインポートまたは無効化された日時"
        INTEGER bank_id FK "banks.id（v2）"
    }
    imports {
        INTEGER id PK "自動採番"
        TEXT at "インポート日時"
        TEXT filename "アップロードされたファイル名"
        INTEGER added "追加"
        INTEGER updated "更新"
        INTEGER removed "無効化"
        INTEGER restored "復元"
        INTEGER skipped "読み取れなかった件数"
        INTEGER total "インポート後に有効な問題数"
        INTEGER bank_id FK "banks.id（v2）"
    }
    bank_figures {
        INTEGER bank_id PK,FK "banks.id（v14）"
        TEXT hash PK "内容の SHA-256 の先頭 32 桁（16 進）"
        TEXT mime "image/png、image/jpeg、image/gif のどれか"
        INTEGER width "ピクセル。ブラウザで表示される向き"
        INTEGER height "ピクセル。ブラウザで表示される向き"
        TEXT added_at "この図を取り込んだインポートの日時"
        BLOB bytes "図そのもの（変更なし）"
    }
    bank_categories |o--o{ banks : "category_id"
    users |o--o{ banks : "owner_id"
    banks |o--o{ questions : "bank_id"
    banks |o--o{ imports : "bank_id"
    banks ||--o{ bank_figures : "bank_id"
```

| テーブル | 主キーと一意制約 | 外部キー（すべて ON DELETE NO ACTION） | インデックス |
|---|---|---|---|
| `bank_categories` | PK `id`; UNIQUE `(name NOCASE)` | — | — |
| `banks` | PK `id` | `category_id` → `bank_categories(id)`; `owner_id` → `users(id)` | `idx_banks_category (category_id, sort)`<br>一意 `idx_banks_ai_job (ai_job) WHERE ai_job IS NOT NULL`<br>`idx_banks_owner (owner_id)` |
| `questions` | PK `id` | `bank_id` → `banks(id)` | `idx_questions_layout (bank_id, sheet, active, seq)`<br>`idx_questions_bank (bank_id, active, seq)`<br>`idx_questions_bank_of (id, bank_id, active, seq)` |
| `imports` | PK `id` | `bank_id` → `banks(id)` | `idx_imports_bank (bank_id)` |
| `bank_figures` | PK `(bank_id, hash)` | `bank_id` → `banks(id)` **ON DELETE CASCADE** | — |

### 3.2 学習

学習記録（`attempts`。各問題の答えは `attempt_items`）、間違いノートの元になるユーザーごとの統計（`user_stats`）、学習した日（`study_days`、v3.9）、そして未完了の練習と試験（`saved_sessions`。v3.1 からはリマインダーのためのマーカー、v3.8 からはセッション全体。4.13 節）。

```mermaid
erDiagram
    attempts {
        INTEGER id PK "自動採番"
        TEXT at "提出日時"
        TEXT sheets "受験したワークシート（JSON 配列）"
        TEXT mode "all · weak · retry"
        INTEGER total "問題数"
        INTEGER correct "正解数"
        INTEGER percent "百分率（偶数丸め）"
        INTEGER seconds "所要時間（秒）"
        TEXT banks "問題集の JSON スナップショット（v2）"
        INTEGER user_id FK "users.id（v3、インデックスあり）"
        TEXT kind "exam · practice（v4）"
        TEXT session_key "練習・試験のセッションの 16 進数 32 桁。古い記録では NULL（v6）"
        INTEGER started_at "セッションの開始、unix 秒。session_key と同じく NULL になりうる（v6）"
        INTEGER time_limit "試験の制限時間（秒）。なければ NULL（v7）"
        TEXT ended "時間制限付き試験の終わり方（v7）"
    }
    attempt_items {
        INTEGER attempt_id PK,FK "attempts.id（v2）"
        INTEGER seq PK "試験の中での順番"
        TEXT question_id "インデックスあり"
        TEXT answer "送信されたままの JSON 配列。NULL = 未回答"
        INTEGER correct "1 · 0"
    }
    user_stats {
        INTEGER user_id PK,FK "users.id（v3）"
        TEXT question_id PK "questions.id（制約なし）"
        INTEGER attempts "解答回数"
        INTEGER correct "正解回数"
        INTEGER wrong "不正解回数"
        INTEGER streak "現在の連続正解回数"
        INTEGER last "前回の正誤（NULL 可）"
        TEXT at "最後に解答した日時（NULL 可）"
    }
    study_days {
        INTEGER user_id PK,FK "users.id（v16）"
        TEXT day PK "YYYY-MM-DD、サーバーの時刻"
        INTEGER rounds "その日の記録の数"
        INTEGER answered "その記録で答えた問題の数"
        INTEGER correct "正解した問題の数"
    }
    saved_sessions {
        INTEGER user_id PK,FK "users.id"
        TEXT session_key PK "練習または試験セッションの 32 桁 hex（後の attempts.session_key）"
        INTEGER device_id FK "最後に書き込んだブラウザーの devices.id。NULL = その端末は削除済み"
        TEXT kind "exam · practice"
        INTEGER answered "回答済みの問題数"
        INTEGER total "セッションの問題数"
        INTEGER started_at "セッションの開始（ブラウザーの時計、Unix 秒）"
        INTEGER time_left "時間制限付きの試験のみ。最後の保存時の残り秒数。0 = 時間切れ"
        INTEGER saved_at "最後に受け付けた書き込みのサーバー時刻"
        INTEGER remind_at "次のリマインダー予定。NULL = これ以上なし"
        INTEGER reminders "これまでに送ったリマインダー（0..3）"
        INTEGER rev "これまでに受け付けた状態の書き込み回数。0 = マーカーだけ（v15）"
        TEXT state "未完了セッションの JSON。NULL = マーカーだけ、または終了済み（v15）"
        TEXT ended "finished · discarded。NULL = 未完了（v15）"
        INTEGER ended_at "終了した時刻（Unix 秒）（v15）"
    }
    users |o--o{ attempts : "user_id"
    attempts ||--o{ attempt_items : "attempt_id"
    users ||--o{ user_stats : "user_id"
    users ||--o{ study_days : "user_id"
    users ||--o{ saved_sessions : "user_id"
    devices |o--o{ saved_sessions : "device_id"
    questions |o..o{ attempt_items : "question_id (ソフトな参照、外部キーなし)"
    questions |o..o{ user_stats : "question_id (ソフトな参照、外部キーなし)"
    attempts |o..o{ saved_sessions : "session_key (ソフトな参照、外部キーなし)"
    banks |o..o{ attempts : "banks (ソフト, JSON)"
```

| テーブル | 主キーと一意制約 | 外部キー（すべて ON DELETE NO ACTION） | インデックス |
|---|---|---|---|
| `attempts` | PK `id` | `user_id` → `users(id)` | `idx_attempts_session (user_id, session_key) WHERE session_key IS NOT NULL`<br>`idx_attempts_user (user_id)` |
| `attempt_items` | PK `(attempt_id, seq)` | `attempt_id` → `attempts(id)` | `idx_attempt_items_question (question_id)` |
| `user_stats` | PK `(user_id, question_id)` | `user_id` → `users(id)` | `idx_user_stats_question (question_id)`<br>`idx_user_stats_totals (user_id, attempts, correct)` |
| `study_days` | PK `(user_id, day)`、`WITHOUT ROWID` | `user_id` → `users(id)` **ON DELETE CASCADE** | — |
| `saved_sessions` | PK `(user_id, session_key)` | `device_id` → `devices(id)`; `user_id` → `users(id)` | `idx_saved_sessions_device (device_id)`<br>`idx_saved_sessions_remind (remind_at) WHERE remind_at IS NOT NULL`<br>`idx_saved_sessions_open (user_id, session_key, rev) WHERE state IS NOT NULL AND ended IS NULL` |

### 3.3 ユーザーとアクセス

アカウント、ログインのセッション、v3.1 からはユーザーがログインしたブラウザー（`devices`。4.10 節）、一般ユーザーが見られる問題集（4.17 節）、ユーザーごとの設定（4.14 節）。

```mermaid
erDiagram
    users {
        INTEGER id PK "自動採番、再利用しない（v3）"
        TEXT username UK "一意、大文字と小文字を区別しない"
        TEXT password_hash "Argon2id、PHC 文字列"
        TEXT role "admin · user"
        INTEGER disabled "1 = ログインできない"
        TEXT created_at "ローカル時刻"
        TEXT last_login_at "ローカル時刻、NULL 可"
        TEXT password_changed_at "ローカル時刻"
        INTEGER must_change_password "1 = 先に新しいパスワードを設定しなければならない"
        INTEGER new_banks "1 = 今後作られるすべての問題集を受け取る（v4）"
        INTEGER can_manage_banks "1 = 問題集の管理権限あり（v4）"
        INTEGER ai_enabled "1 = AI+ オン（v5）"
        TEXT uid UK "識別用のスタンプ、16 進 32 桁、変わらない（v5）"
        TEXT last_active_at "最後のリクエスト（ローカル時刻）"
        TEXT last_login_ip "最後のログインのアドレス・場所・User-Agent（ログイン情報、v1.3）"
        TEXT last_login_country
        TEXT last_login_region
        TEXT last_login_city
        TEXT last_active_ip "最後のリクエストのアドレス・場所・User-Agent（v1.4）"
        TEXT last_active_country
        TEXT last_active_region
        TEXT last_active_city
        TEXT last_active_ua
        INTEGER can_download_banks
        TEXT display_name UK "他の人に表示されるユーザー名、NULL = 未設定、大文字と小文字を区別せず一意（v12）"
    }
    sessions {
        TEXT token_hash PK "Cookie の値の SHA-256（v3）"
        INTEGER user_id FK "users.id（インデックスあり）"
        TEXT created_at "ローカル時刻"
        INTEGER last_seen_at "Unix 秒"
        INTEGER expires_at "Unix 秒"
        INTEGER started_at "ログイン時刻（Unix 秒、v8）"
        INTEGER remember "1 = このブラウザーを記憶する"
        TEXT ip "ログイン時のアドレス（ログイン情報の目が開いているとき）"
        TEXT ua "整形した User-Agent"
        INTEGER device_id FK "devices.id。NULL = v3.1 より前に作成。次のリクエストで紐づく（v13）"
    }
    devices {
        INTEGER id PK "自動採番、再利用しない（v13）"
        INTEGER user_id FK "users.id（端末は 1 人のユーザーのもの）"
        TEXT cookie_hash "xexam_did クッキーの SHA-256（16 進）。ユーザーごとに一意"
        INTEGER created_at "最初に見た時刻（Unix 秒）"
        INTEGER active_at "最後のリクエスト（Unix 秒）。30 日の規則に使う"
        TEXT active_ip "最後のリクエストの IP（ログイン情報の目が開いているとき）"
        TEXT active_country "そのアドレスの場所"
        TEXT active_region "そのアドレスの場所"
        TEXT active_city "そのアドレスの場所"
        INTEGER signin_at "この端末での最後のログイン成功"
        TEXT signin_ip "そのログインのアドレス"
        TEXT signin_country "そのアドレスの場所"
        TEXT signin_region "そのアドレスの場所"
        TEXT signin_city "そのアドレスの場所"
        TEXT ua "整形した User-Agent（最大 256 文字）"
        INTEGER app "1 = インストールしたアプリとして開いた"
        TEXT tz "端末が報告した IANA タイムゾーン。なければ NULL"
        INTEGER signed_out_at "明示的なログアウトで設定、次のログインで解除"
    }
    user_banks {
        INTEGER user_id PK,FK "users.id（v4）"
        INTEGER bank_id PK,FK "banks.id（インデックスあり）"
    }
    user_settings {
        INTEGER user_id PK,FK "users.id（v3）"
        TEXT key PK "theme · uiLang · autoAdvance · questionLang · answerFx · push · tz · handMode"
        TEXT value "値の JSON テキスト"
    }
    users ||--o{ sessions : "user_id"
    users ||--o{ devices : "user_id"
    devices |o--o{ sessions : "device_id"
    users ||--o{ user_banks : "user_id"
    banks ||--o{ user_banks : "bank_id"
    users ||--o{ user_settings : "user_id"
```

| テーブル | 主キーと一意制約 | 外部キー（すべて ON DELETE NO ACTION） | インデックス |
|---|---|---|---|
| `users` | PK `id`; UNIQUE `(username NOCASE)` | — | 一意 `idx_users_display_name (display_name COLLATE NOCASE) WHERE display_name IS NOT NULL`<br>一意 `idx_users_uid (uid) WHERE uid <> ''` |
| `sessions` | PK `token_hash` | `device_id` → `devices(id)`; `user_id` → `users(id)` | `idx_sessions_device (device_id)`<br>`idx_sessions_user (user_id)` |
| `devices` | PK `id`; UNIQUE `(user_id, cookie_hash)` | `user_id` → `users(id)` | `idx_devices_cookie (cookie_hash)` |
| `user_banks` | PK `(user_id, bank_id)` | `bank_id` → `banks(id)`; `user_id` → `users(id)` | `idx_user_banks_bank (bank_id)` |
| `user_settings` | PK `(user_id, key)` | `user_id` → `users(id)` | — |

### 3.4 通知（v3.1）

Web プッシュ（v3.1）：端末ごとに 1 つの購読と、キューと 7 日間の配信ログを 1 つにしたアウトボックス。設定 `push` と `tz` は `user_settings`（4.14 節）に、トリガーの印は `meta`（4.15 節）にあります。仕組みは 4.12 節です。

```mermaid
erDiagram
    push_subscriptions {
        INTEGER id PK "自動採番"
        INTEGER device_id FK,UK "devices.id。端末ごとに購読は最大 1 つ"
        TEXT endpoint UK "プッシュサービスの https アドレス。一意で、最後に確認した端末へ移る"
        TEXT p256dh "ブラウザーの公開鍵（65 バイトの base64url、87 文字）"
        TEXT auth "認証シークレット（16 バイトの base64url、22 文字）"
        TEXT key_id "購読時のサーバー鍵の SHA-256 の先頭 16 桁（16 進）"
        INTEGER created_at "Unix 秒"
        INTEGER confirmed_at "アプリからの最後の購読または再確認"
        INTEGER expires_at "ブラウザーの expirationTime。なければ NULL"
        INTEGER last_ok_at "プッシュサービスが最後に受け付けた配信"
        INTEGER last_fail_at "最後に失敗した配信"
        INTEGER last_status "プッシュサービスの最後の HTTP ステータス。0 = ネットワークエラー"
        INTEGER failures "連続した失敗の回数。成功でリセット"
    }
    push_outbox {
        INTEGER id PK "自動採番"
        INTEGER subscription_id FK "push_subscriptions.id"
        TEXT kind "remind · bank · version · test"
        TEXT topic "まとめるキーと Topic ヘッダー（最大 32 文字）"
        TEXT payload "言語に依存しない JSON（最大 1024 バイト）。暗号文は入らない"
        TEXT urgency "very-low · low · normal · high"
        INTEGER created_at "Unix 秒"
        INTEGER expires_at "有効期限（送信時刻から数える）"
        TEXT state "queued · leased · sent · failed · expired"
        INTEGER next_at "queued: 最も早い送信時刻（静かな時間帯・再試行待ち）。leased: リースの終わり"
        INTEGER tries "これまでの配信試行回数"
        INTEGER status "最後の HTTP ステータス。結果が出るまで NULL"
        INTEGER done_at "送信済み・失敗・期限切れで設定。7 日間保持"
    }
    devices ||--o| push_subscriptions : "device_id"
    push_subscriptions ||--o{ push_outbox : "subscription_id"
```

| テーブル | 主キーと一意制約 | 外部キー（すべて ON DELETE NO ACTION） | インデックス |
|---|---|---|---|
| `push_subscriptions` | PK `id`; UNIQUE `(endpoint)`; UNIQUE `(device_id)` | `device_id` → `devices(id)` | — |
| `push_outbox` | PK `id` | `subscription_id` → `push_subscriptions(id)` | `idx_push_outbox_due (next_at) WHERE state IN ('queued', 'leased')`<br>`idx_push_outbox_sub (subscription_id)`<br>`idx_push_outbox_done (done_at) WHERE done_at IS NOT NULL` |

### 3.5 システム

データベース全体のキー、サイト全体のスイッチ、アクティビティの履歴。`system_settings.updated_by` と `activity_log.user_id` は監査用のスナップショットで、外部キーではありません。

```mermaid
erDiagram
    meta {
        TEXT key PK "schema · legacy_migrated · users_known · banks_known · app_version · push_imports_seen · push_banks_seen"
        TEXT value
    }
    system_settings {
        TEXT key PK "サイトスイッチ名"
        TEXT value
        TEXT updated_at
        INTEGER updated_by "監査用のみ。外部キーなし"
    }
    activity_log {
        INTEGER id PK
        INTEGER ts "UNIX 秒"
        INTEGER last_ts "最後にまとめた繰り返し（Unix 秒）"
        INTEGER count "この行にまとめた繰り返しの回数"
        TEXT actor "user · anon · system"
        INTEGER user_id "スナップショット。外部キーなし"
        TEXT username "ログインの記録（スナップショット）"
        TEXT role "ロールの記録（スナップショット）"
        TEXT action
        TEXT object "操作の対象"
        TEXT detail "JSON の詳細"
        TEXT result "ok · fail"
        TEXT reason "拒否の短い理由コード"
        TEXT ip
        TEXT country
        TEXT region
        TEXT city
        TEXT ua
        TEXT source "backend · ai"
        TEXT src_id UK "ai-service から転送された行の重複排除キー"
    }
    users |o..o{ system_settings : "updated_by (ソフトな参照、外部キーなし)"
    users |o..o{ activity_log : "user_id (ソフトな参照、外部キーなし)"
```

| テーブル | 主キーと一意制約 | 外部キー（すべて ON DELETE NO ACTION） | インデックス |
|---|---|---|---|
| `meta` | PK `key` | — | — |
| `system_settings` | PK `key` | — | — |
| `activity_log` | PK `id` | — | 一意 `idx_activity_src (src_id) WHERE src_id IS NOT NULL`<br>`idx_activity_prune (ts) WHERE action <> 'auth.signin'`<br>`idx_activity_action (action, id)`<br>`idx_activity_user (user_id, id)`<br>`idx_activity_ts (ts)`<br>`idx_activity_refused (result, last_ts) WHERE action = 'auth.signin'`<br>`idx_activity_action_ts (action, ts)`<br>`idx_activity_placeless (ip) WHERE ip IS NOT NULL AND country IS NULL AND region IS NULL AND city IS NULL`<br>`idx_activity_anon (id) WHERE actor = 'anon'`<br>`idx_activity_fail (id) WHERE result = 'fail'` |

### 3.6 外部キーと、各スキーマで加わったもの

スキーマ 16 から 20 のテーブルです（スキーマ 14 からは 19、スキーマ 13 では 18、それまでは 13）。スキーマ 15 が加えるのは列とインデックスで、テーブルも外部キーも増えません。スキーマ 11（v2.0）から、そのうち 9 つが**外部キー**付きで宣言され、すべて `ON DELETE NO ACTION` と明記されています（子の行を残してしまう削除は失敗します。コードはこれまでどおり、同じトランザクションの中で子の行を先に削除します）：`sessions.user_id`、`user_stats.user_id`、`user_settings.user_id`、`user_banks.user_id`、`attempts.user_id`（NULL 可）、`banks.owner_id`（NULL 可）→ `users(id)`、`attempt_items.attempt_id` → `attempts(id)`、`questions.bank_id`（NULL 可）、`imports.bank_id`（NULL 可）、`user_banks.bank_id` → `banks(id)`。意図的に**つないでいない**もの（テーブル定義にもその旨のコメントがあります）：`attempt_items.question_id` と `user_stats.question_id`（記録は削除された問題より長く残り、v0.5 より前の問題集は問題集ごとに区別しない id を使うため）、`activity_log.user_id`（ログは監査用のスナップショット）、`system_settings.updated_by`（書き込むだけの監査用の項目。つなぐと、サイトのスイッチを一度でも変更した管理者を削除できなくなります）。旧テーブルの `stats`（v0.5 以前の問題ごとの統計）と `settings`（v0.5 の設定）はスキーマ 11 からありません。その行は v3 への移行のときに最初の管理者にコピー済みです（`user_stats`、`user_settings`）。作り直した 9 つのテーブルは、名前を引用符で囲んだ `CREATE TABLE "banks" (…)` の形で保存されます（SQLite が名前を変えたテーブルをこう記録します）。 スキーマ 13（v3.1）では外部キーが 7 つ加わります。これらもすべて `ON DELETE NO ACTION` なので、削除は子の行から先に行います（4.16 節）：`banks.category_id` から `bank_categories(id)`、`devices.user_id` から `users(id)`、`sessions.device_id` から `devices(id)`、`push_subscriptions.device_id` から `devices(id)`、`saved_sessions.user_id` から `users(id)`、`saved_sessions.device_id`（NULL 可）から `devices(id)`、`push_outbox.subscription_id` から `push_subscriptions(id)`。スキーマ 14（v3.7）では、規則の違う外部キーが 1 つ加わります。`bank_figures.bank_id` から `banks(id)` は `ON DELETE CASCADE` です。v3.7 から戻したときに、このテーブルを知らない v3.6 でも図のある問題集を削除できるようにするためです。そのため、今後 `banks` を作り直すステップは、アップグレードと同じように外部キーを切って実行する必要があります。そうしないと、古いテーブルを消したときに図がすべて消えます。スキーマ 16（v3.9）では、同じ理由で、この種類の外部キーがもう 1 つ加わります。`study_days.user_id` から `users(id)` が `ON DELETE CASCADE` なので、v3.8 でもユーザーを削除できます。`users` を作り直すときも、外部キーを切って実行する必要があります。例外はこの 2 つだけです。これで 15 のテーブルに 19 の外部キーがあります。`banks` と `sessions` は `ALTER TABLE … ADD COLUMN` で拡張したため、保存されている文は以前の文に追加した列を足したものです。

各スキーマで加わったもの：

- **v1**（旧 Python 版。その文は履歴としてコードに残してあります）：`meta`、`questions`、`attempts`、`stats`、`imports`。`stats` はスキーマ 11 で削除されます。
- **v2**（v0.5）：テーブル `banks`、`attempt_items`、`settings`。列 `questions.bank_id INTEGER`（NULL になるのは古いバイナリが書き込んだ行だけです。6.6 を参照）、`attempts.banks TEXT NOT NULL DEFAULT '[]'`（その試験の出題元になった問題集の JSON スナップショット。`[{"id": 1, "name": "…"}]`）、`imports.bank_id INTEGER`。インデックス `idx_questions_bank (bank_id, active)` と `idx_attempt_items_question (question_id)`。
- **v3**（v0.6）：テーブル `users`、`sessions`、`user_stats`、`user_settings`。列 `attempts.user_id INTEGER`。インデックス `idx_sessions_user` と `idx_attempts_user`。
- **v5**（v0.8）：列 `users.ai_enabled INTEGER NOT NULL DEFAULT 0`（ユーザーごとの **AI+ 機能** の付与：AI+ 機能がオンで利用可能な間、そのユーザーは AI チャットを使えます。管理者にも保存しますが、常に使える管理者では無視します）と `users.uid TEXT NOT NULL DEFAULT ''`（小文字の 16 進数 32 桁のランダムな識別用のスタンプ。アカウントを作るときに設定し、決して変えません。AI サービスはこれをユーザー id の隣に保存し、スタンプの違う AI データを捨てます。8.3 節）。ほかにはありません：AI 設定、チャット、メモは AI のデータベースにあります。
- **v4**（v0.7）：テーブル `user_banks`。列 `users.new_banks INTEGER NOT NULL DEFAULT 0`、`users.can_manage_banks INTEGER NOT NULL DEFAULT 0`、`banks.owner_id INTEGER`、`attempts.kind TEXT NOT NULL DEFAULT 'exam' CHECK (kind IN ('exam', 'practice'))`。インデックス `idx_user_banks_bank (bank_id)` と `idx_banks_owner (owner_id)`。`meta` のキー `users_known` と `banks_known`（6.6 節）。v0.7 の 6 列形式のワークブックには、列は必要ありませんでした。言語ごとの文は `questions.data` に入ります（4.7 節）。v0.7 のリリース前のビルドには、`users.new_banks` の代わりに `users.all_banks` がありました。そうしたデータベースは、開いたときに変換されます（6.5 節）。
- **v6**（v0.9）：列 `attempts.session_key TEXT`（その記録を保存した練習または試験のセッションのランダムなキー。小文字の 16 進数 32 桁。AI サービスはこれでそのセッションのチャットに名前を付けます。8.2 節）と `attempts.started_at INTEGER`（そのセッションが始まった時刻。ブラウザーの時計での unix 秒）。v0.9 より前に保存したすべての記録と、ブラウザーが有効な値を送らなかった保存では、どちらも NULL です。2 つはそれぞれ別に判定され、無効なほうは NULL として保存し、そのために保存を拒否することはありません。インデックスも制約もありません。この列で記録を探すことはなく（記録は常に `attempts.id` で見つかります）、キーが一意であることも保証しません：それに頼る処理はありません。メインのデータベースで変わったのはそれだけです：AI のチャットとその文、タイトルは AI のデータベースにあります。
- **v11**（v2.0）：新しい列はありません。上の外部キー付きで 9 つのテーブルを作り直し、新しいインデックス `idx_user_stats_question (question_id)`、`idx_imports_bank (bank_id)`、ユニークな `idx_users_uid ON users(uid) WHERE uid <> ''` を加え、`stats` と `settings` を削除します（6.17）。
- **v12**（v2.6）：列 `users.display_name TEXT` と一意インデックス `idx_users_display_name`（6.19 節）。
- **v13**（v3.1）：テーブル `bank_categories`、`devices`、`push_subscriptions`、`saved_sessions`、`push_outbox`。列 `banks.category_id`、`banks.sort`、`sessions.device_id`。インデックス `idx_banks_category`、`idx_sessions_device`、`idx_saved_sessions_device`、`idx_push_outbox_sub`、`idx_push_outbox_due`。6 つのインデックス `idx_activity_refused`、`idx_saved_sessions_remind`、`idx_activity_action_ts`、`idx_devices_cookie`、`idx_push_outbox_done`、（v3.3）`idx_questions_bank_of` も加わります（6.21 節）。そして `idx_questions_sheet` を削除します（6.21 節）。
- **v14**（v3.7）：テーブル `bank_figures`（6.23 節）。
- **v15**（v3.8）：列 `saved_sessions.rev`、`state`、`ended`、`ended_at`。インデックス `idx_saved_sessions_open`、`idx_user_stats_totals`、`idx_activity_placeless`、`idx_activity_anon`、`idx_activity_fail`。`idx_questions_bank` は 3 番目の列に `seq` を加えて作り直します（6.25 節）。
- **v16**（v3.9）：テーブル `study_days`（6.27 節）。

v1 のテーブル作成文は `backend/src/database/schema.rs`（`SCHEMA`）に履歴として残してあり、その後の追加分はそのすぐ隣にあります（`MIGRATE_V2_TABLES`、`V2_COLUMNS`、…、`MIGRATE_V4_INDEXES`、`V5_COLUMNS`、`V6_COLUMNS`。v2.0 からは `V11_REBUILDS`：9 つのテーブルの定義とそのインデックス）。`SCHEMA` は、ファイルが新しいか、スキーマ 11 より古いときだけ起動時に実行されます（そのため、開くたびに `stats` を作り直すことはありません）。そのあとアップグレードの手順が走ります。どれも `IF NOT EXISTS` を使うか、先に確認してから実行するため、最新のデータベースを開いても**何も書き込みません**（テスト済み：データベースファイルとその `-wal` ファイルは、どちらも 1 バイトも変わりません）。SQLite は `ALTER TABLE … ADD COLUMN` を、保存済みの `CREATE TABLE` の文の末尾に列を書き足す形で記録します。そのため `users` の保存された文は v3 の文に追加した列が付いたものになり、作り直した 9 つのテーブルは `V11_REBUILDS` の定数から、列の順を整えて作られます。新しく作ったデータベースとアップグレードしたデータベースのスキーマは完全に同じです（`db_golden.rs` と、古い各スキーマからの `v20_db.rs` でテスト済み）。 v13 の文は `MIGRATE_V13_CATEGORIES`、`V13_BANK_COLUMNS`、`V13_BANK_INDEX`、`MIGRATE_V13_DEVICES`、`V13_SESSION_COLUMNS`、`V13_SESSION_INDEX`、`MIGRATE_V13_PUSH`、`V13_DROP_INDEXES`、v14 の文は `MIGRATE_V14_FIGURES`、v15 の文は `V15_COLUMNS`、`V15_SAVED_INDEX`、`V15_INDEXES`、v16 の文は `MIGRATE_V16_DAYS` です。

## 4. 学習記録を左右する細かな仕様

### 4.1 問題 id
統計（`user_stats`）と間違いノートは、どちらも問題 id をキーにしています。id は次のとおりです。

```
sha1( ワークシート名 + "\n" + 空白除去(問題文)[:300] + "|" + 空白除去(最初の選択肢または最初の小項目)[:200] )  の先頭 12 桁の 16 進数
```

- 問題文と最初の選択肢は、問題の**基準の文**のものです：6 列形式では英語の問題（A 列）で、v0.7 からインポートできるのはこの形式だけです。以前の版の 3 列と 4 列形式では日本語の問題を使っていました。その問題は出題停止になり（4.2 節）、そうした問題集を 6 列のファイルで更新すると、すべての問題の id が変わります。統計のない新しい問題として追加され、古い問題は出題停止のままです。
- 「空白除去」の「空白」は Python の `\s`（29 コードポイント。U+001C–U+001F と、U+3000 の全角スペースを含みます）で、**空白を除去してから切り詰め**ます。切り詰めは**コードポイント**単位です。Rust の `char::is_whitespace` は 25 個しかないため、バックエンド側でこの 29 コードポイントの判定を自前で実装しています。
- **Unicode 正規化は一切行いません**（NFKC も行いません）。実際の問題集の多くには全角 ASCII が含まれており、正規化するとすべての id が変わってしまうためです。
- 同じワークブック内で重複する id には、順に `-2`、`-3`……が付きます。これは**行の並び順に依存します**。完全に同じ内容の 2 つの問題の行を入れ替えると、学習記録がもう一方の問題に移ります。これは旧版の挙動であり、そのまま維持し、ここに明記しています。
- 問題文の言い回しを変更した場合 = 新しい問題として扱われます（古い問題は無効化され、古い問題の記録は新しい問題に引き継がれません）。選択肢、答え、解説、翻訳だけを変更した場合は「更新」となり、記録には影響しません。
- 85 件のアサーション（`tests/baseline/golden/id_vectors.json`）によって、Rust と Python の id がバイト単位で同一であることが保証されています。
- **問題集（v0.5）**：上の id がそのまま保存に使われるのは、**レガシー問題集**の問題です（v0.5 より前のデータすべてと、`X-Bank-Target` を付けずにアップロードしたもの）。そのため、既存の統計、間違いノート、履歴はつながったままです。それ以外の問題集では、**問題集ごとの id** を保存します。`sha1("xexam-bank:" + bank_id + "\n" + id)` の先頭 12 桁の 16 進数です。これにより、同じワークブックを 2 つの独立した問題集としてインポートしても、記録が混ざりません。問題集の id は再利用されない（`AUTOINCREMENT`）ので、問題集ごとの id も再利用されません。

### 4.2 削除せずに無効化する
インポート時、**インポート先の問題集**にあるのにファイルに見つからない問題は `active = 0` になり、その統計はそのまま保持されます。後でその問題を同じ問題集に再びアップロードすると、自動的に有効に復元され、間違いノートにも戻ります。ほかの問題集の問題が、インポートで変更されることはありません。

**古い形式（v0.7）。** バックエンドと、データベースを開くコマンドラインのコマンドは、起動のたびに、6 節の移行と修復の後で、6 列形式でない有効な問題（`data` に `"lang": "en"` がないもの。4.7 節）をすべて出題停止にします。`active = 0`、`updated_at` = 現在時刻、`seq` は問題集のほかの問題の後ろ（順序は保ったまま）で、インポートがファイルからなくなった問題を出題停止にするのとまったく同じです。問題集、インポート履歴、`user_stats`、`attempts`、`attempt_items` は残ります。有効な問題がなくなった問題集も残るので、6 列形式のファイルで更新することも、削除することもできます。1 つのトランザクションで実行し、問題集ごとに警告を 1 行記録します（`retired 12 questions of bank "Kitchen basics": they use the old 3- / 4-column layout; import the six-column version of the workbook`）。出題停止にするものがなければ、何も書き込みません。3 列や 4 列のファイルはインポートできないので、そうした問題がインポートで復帰することはありません。

問題がデータベースから消えるのは、問題集と一緒に消えるときと、シートと一緒に消えるときの 2 通りだけです。**問題集の削除**（`POST /api/banks/delete`）では、その問題集の問題（有効なものも無効化されたものも）、`imports` の行、`user_banks` の行（誰がそれを見られるか）、`bank_figures` の行（その図、v3.7）、`banks` の行を、1 つのトランザクションで削除します。`withRecords` を指定すると、それらの問題の学習データも削除します：その `user_stats` と `attempt_items` の行、そして `banks` スナップショットにその問題集が含まれていて、まだ存在するほかの問題集が含まれていない `attempts` の行（残っている詳細と一緒に）です。*（v3.8）* ほかの問題集の問題も入っている記録は残り、合計、正解数、正答率は、残っている問題から計算し直します。管理者はこの方法で**すべての**ユーザーの学習データを削除します。問題集の管理権限を持つユーザーが自分の問題集を削除するときは、その問題集の**自分の**学習データだけを削除し、ほかのユーザーの記録は残ります（その問題は削除済みと表示されます）。*（v3.9）* `withRecords` を指定すると、学習した日の数字からも、これらの記録から消えた分を引きます。もう保存されていない記録がその日に数えた分は残ります。`withRecords` を指定しない場合、`user_stats`、`attempts`、`attempt_items`、`study_days` はそのまま残ります。

**シートの削除**（`POST /api/banks/sheets/delete`）も、チェックを付けたシートの問題について同じ規則に従い、問題集は残ります。*（v3.8）* `withRecords` を指定しない場合は、全ユーザーの統計も残ります（v3.7 までは全員分が削除されていました）。同じシートを同じ問題集にもう一度インポートすると、問題の id は同じになり、間違いノートの項目が戻ります。`withRecords` を指定すると、それらの問題の統計と詳細の行が消えます（管理者なら全員分、問題集の管理権限を持つユーザーなら自分の分だけ）。問題が 1 つも残らない記録は消え、ほかの記録は計算し直され、削除したシートの名前が外れます。学習した日の扱いは、問題集の削除と同じです。

### 4.3 間違いノート
ユーザーごとに、`user_stats` に自分の間違いノートがあります。`wrong > 0` かつ `streak < 2` の問題は間違いノートに入り、連続で 2 回正解すると外れます。試験も練習も、同じように間違いノートを更新します。答えていない問題は数えません：試験では空欄のままの問題（v1.1）、練習では一度も答え合わせをしていない問題（v3.8。それまでは不正解として数えていました）です。そのような問題も、記録の合計と正答率には入ります。v3.8 より前の項目は直しません。一部の問題集だけを見られるユーザー（4.17 節）には、その問題集の問題の統計だけが見えます。

### 4.4 学習記録
各ユーザーの学習記録は、その `user_id` を持つ `attempts` の行です。`kind` は、記録が `exam`（試験）か `practice`（練習）かを示します（v0.7 より前の記録は、列の既定値どおりすべて試験です）。ユーザーごとに直近 **500** 件を残します（`RECORD_RETENTION`。v0.5 より前は 60 件でした）。提出のたびに、そのユーザーのそれより古いものを `attempt_items` と一緒に削除します。`GET /api/progress` の `history` で返すのは、直近 60 件だけです。

- v0.5 からは、新しい記録ごとに、1 問につき 1 行の `attempt_items`（ページが回答を送ってきた場合はその回答と、正解かどうか）と、`banks` スナップショットも保存します。それより前に保存した記録には詳細がありません。
- v0.9 からは、記録は保存元の練習または試験のセッションのキーと開始時刻も持ちます（`session_key`、`started_at`。古い記録では NULL）。`POST /api/attempt` は新しい記録の id（`recordId`。常に最後のキー）を返し、`GET /api/record` はこの 2 つの値を `sessionKey` と `startedAt` として返します（一覧の `GET /api/records` は変わりません）。記録をそのセッションの AI チャットに結び付けるためだけに存在し（8.2 節）、ほかのものが読むことはありません。v0.9 の AI のルートは、これらと記録の問題と回答を、バックエンドのトークンルート経由で読み、このファイルから直接読むことは決してありません（[architecture.md](architecture.md) の 5 節）。
- 数に入れるのは、まだ存在し、かつユーザーが見られる問題だけです（v0.7）。解答中に問題集が削除された問題や、ユーザーの範囲外の問題集の問題の結果は、統計も詳細の行も書き込まず、`total`、`correct`、`percent` から外します。このとき `sheets` には、数に入った問題が属するワークシートだけが並びます。1 問も残らなければ、何も保存しません。
- *（v3.8）* **1 つのセッションに 1 つの記録。** 同じセッションをもう一度保存しても何も書き込まず、最初の記録を返します。別の端末から来たときも、回答が違うときも同じです。`started_at` は、サーバーがそのセッションの最初の状態と一緒に受け取った値なので、時計の違う 2 台の端末でも記録は 2 つになりません。オフラインで取っておいた結果は、セッションが終わってからの経過（`ago`）を伝え、`at` はその時刻になります。その後に同じ問題へもう一度答えていたときは、回数だけが増え、`user_stats` の `last`、`streak`、`at` は新しいほうの回答のまま残ります。1 回の保存に入る問題は最大 10,000 問です。
- 記録を 1 件削除すると（`POST /api/records/delete`）、その記録と詳細は消えますが、統計と学習した日は変わりません。すべて削除するときはユーザーの統計と学習した日も空にでき（`withStats`）、これは `POST /api/reset` と同じです。`upTo`（v3.8）を付けると、その id までの記録だけを消すので、その間に別の端末で保存した記録は残ります。`withStats` も付けたときは、残った記録から学習した日を数え直します。
- *（v3.9）* **学習した日**（`study_days`）：記録を保存すると、その `at` の日に 1 回だけ数えます。1 件の記録として、解答数と正解数は記録の一覧に出るものと同じです（詳細のない記録では、`total` を解答数とします）。500 件の上限や 1 件の削除で記録がなくなっても、行は残ります。`GET /api/records` は、これを `days` として返します（[api.md](api.md)）。

### 4.5 設定
`user_settings` には、ユーザーと変更された設定ごとに 1 行が入ります。`value` は値の JSON テキストです（`"dark"`、`true`）。キーと既定値と **既定の設定に戻す** の動きは 4.14 節にあります。行がない設定は既定値になり、保存されている値が正しくない場合は無視されます。ブラウザは最初の 1 画面を描くためだけにコピーを持ちます。正はデータベースなので、設定はコンテナの更新、ブラウザのキャッシュの削除、別のブラウザをまたいでも残ります。

### 4.6 タイムスタンプ
ローカル時刻の文字列で、形式は `%Y-%m-%d %H:%M` です。**タイムゾーンの表記はなく**、分単位までです（`sessions` テーブルは Unix 時刻も 2 つ持ちます）。コンテナ内のタイムゾーンは、既定ではホストと同じです（`docker/docker-compose.yml` がホストの `/etc/localtime` を読み取り専用でマウントします）。`docker/.env` に `TZ` を設定するとそちらが優先され（例：`TZ=UTC`）、どちらもなければイメージは UTC になります。Docker Desktop（Windows、macOS）では、マウントされるのは Docker 自身の仮想マシンのファイル（たいてい UTC）なので、`TZ` を設定してください。イメージにはタイムゾーンのデータベースが含まれているので、`TZ` には任意のタイムゾーンを指定できます。後からタイムゾーンを変えても、保存済みの日時は書き換えません。書き込まれたときのタイムゾーンのままです。

### 4.7 問題の JSON（`questions.data`）
`data` は、問題全体の JSON から `id`、`sheet`、`row` を除いたものです（それぞれ専用の列があります）。主なキー：`kind`（`single`、`multi`、`hotspot`）、`stem`、`options`、`items`、`answer`、`translation`、`zh`（基準の問題に合わせて分割した中国語の文）、`explanation`、`mnemonic`、`note`。4 列形式の問題には、`english` と `en`（英語の文）もあります。

**6 列形式**の問題（v0.7）には、キーがさらに 3 つあり、`english` / `en` はありません。基準の文がすでに英語だからです。

- `"lang": "en"`：基準の文（`stem`、`options`、`items`）の言語。3 列と 4 列形式の問題には `lang` のキーはありません。基準の文は日本語です。
- `"ja"`：英語の問題に合わせて分割した日本語の問題（C 列）。形は `zh` と同じです。C 列が英語の問題と対応していないときはありません（そのとき試験ページは **日本語** のボタンをグレーアウトします）。
- `"explain"`：言語ごとの解説、覚え方、注記。`{"en": {"explanation", "mnemonic", "note"}, "zh": {…}, "ja": {…}}`。答えの列に 3 つのどれもない言語は省きます。

図のある問題（v3.7）には、キーがもう 1 つあります。図のない問題にはこのキーがなく、JSON は v3.6 と同じです。

- `"figures"`：`[{"at": "stem", "lang": "en", "hash": "…", "w": 1080, "h": 1350, "alt": "…"}, …]`。`at` は `stem`（図が A・B・C 列の上にあった）か `explain`（D・E・F 列）、`lang` は `en`、`zh`、`ja` のどれかです。`hash` は `bank_figures` の行を指し、`w` と `h` はピクセル単位の大きさ、`alt` は Excel で付けた図の代替テキストです（なければ省きます）。並びはページに表示する順です：問題、解説の順で、それぞれ英語、中国語、日本語。図が増えた、変わった、なくなった、移った、または代替テキストが変わったときは、次のインポートでその問題が「更新」になります。問題の id と統計は変わりません。

解説を 1 つしか知らないクライアントのために、6 列形式の問題の `explanation`、`mnemonic`、`note` には、E 列にあれば中国語の文、なければ日本語（F 列）、なければ英語（D 列）が入ります。3 列と 4 列形式の問題は、出題停止の問題としてデータベースに残り、その JSON は以前のバージョンとまったく同じです（新しいキーはありません）。パーサーは今もこれらの形式を読みます（インポートがそれを見分けて拒否するためです）。パーサーのゴールデンテストが、その出力をバイト単位で確かめています。

### 4.8 問題集の見える範囲（4.17 節へ移動）
規則（管理者、一般ユーザー、問題集の管理権限を持つユーザー、ユーザーの削除）は 4.17 節にあります。

### 4.9 ダッシュボードのクエリ（v2.5、v2.6、読み取り専用）

`GET /api/dashboard` は何も書き込まず、どのテーブルも変えません。ランキングは `user_stats` と `users` を結合した 1 つの集計です（解答が 1 件以上ある有効なユーザーを、正解数の降順、次に解答数の昇順、次にユーザー ID の順に並べます）。古い記録が 500 件に整理されても残る問題ごとの統計を使うのは、そのためです。v2.6 からは `users.display_name` も読みます：設定済みの名前はそのまま送り、NULL のときはログイン ID を使います（メールアドレスなら、他の閲覧者には伏せた形）。**よく間違える問題** の一覧（v2.6。v2.5 の `attempts` と `attempt_items` を対象にした「よく練習された問題」の集計に代わるもの）は、閲覧者自身の `user_stats` の行（`user_id = 閲覧者 AND attempts > 0`）と `questions`（有効で、持ち主の問題集があるもの）を結合したものだけを、並べ替えなしで 1 回読みます。`user_stats` に未解答の試験項目が入ることはありません。v3.5 からは、コードがこれらの行から、閲覧者の問題集の範囲で、問題集ごとに 1 つの一覧を作ります：問題集は最新の `at`、残っている問題の数、ID の順に並び、それぞれに `wrong > 0` で `streak` が 2 未満の問題（間違いノートと同じ規則）を、`wrong` の降順、`correct` の昇順、`attempts` の降順、次に位置の順に最大 5 問入れます。v3.4 までは、連続正解に関係なく、すべての問題集を合わせた 1 つの一覧でした。返すのは問題の ID と回数だけで、問題文、ユーザー ID、メールのドメインは含みません。

**ランキングのキャッシュ（v3.3）。** 全ユーザーの順位は 1 回だけ計算してバックエンドのメモリーに置き、ホームを開くたびにそこから上位と閲覧者自身の順位を取り出すだけです。次のどれかに当てはまると作り直します：このバックエンドで順位が変わりうる書き込みがあった（結果の保存、進捗のリセット、統計ごとの記録の削除、問題集やシートの削除、ユーザーの変更・無効化・削除、ユーザー名の変更、旧形式の進捗の移行）。`PRAGMA data_version` が変わった（別の接続のコミット。例えばサーバーの横で実行した `reset-password`）。作ってから 60 秒を過ぎた（安全網）。よく間違える問題はキャッシュせず、`idx_questions_bank_of` を通して `user_stats` を読みます（6.21 節）。

### 4.10 ログインのセッションと端末（v3.1）
- **セッション。** `sessions` はログイン中のブラウザーのセッションごとに 1 行です（1 人のユーザーは最大 20 まで。いちばん古いものが削除されます）。`sessions.device_id` がセッションをその端末に結び付けます。v3.1 より前、または古いバイナリで作られたセッションでは NULL で、そのブラウザーの次のリクエストで結び付けられます（アップグレード後の最初の `POST /api/devices/hello` がすべてを結び付けます）。
- **端末。** `devices` はユーザーごと、ブラウザーごとに 1 行です。ブラウザーはランダムなクッキー `xexam_did`（43 文字、32 バイトの乱数の base64url。`HttpOnly`、`SameSite=Strict`、400 日）で見分け、保存するのはその SHA-256 だけです（`cookie_hash`。`user_id` と合わせて一意）。このクッキーは認証情報ではありません。セッションには別に `xexam_session` が必要です。行にはそのブラウザーの事実が入ります：最初に見た時刻、最後のログイン（`signin_*`）と最後のリクエスト（`active_*`）、整形した User-Agent（`ua`、最大 256 文字）、インストールしたアプリとして動いたか（`app`）、報告したタイムゾーン（`tz`）。 ブラウザーは最後にログインしたユーザーのものになります。同じクッキーが別のユーザーでログインすると、ほかのユーザーの端末にあるプッシュ購読（とキューにある行）は削除されます。
- **IP と場所**はログイン情報のスイッチ（ユーザー管理の目）に、`users.last_login_*`・`users.last_active_*` とまったく同じように従います。目が開いている間だけ書き込まれ、場所はそのときの場所の取得元で決まり、**ログイン情報を消去** で空になり（User-Agent は `last_active_ua` と同じく残ります）、外部のルックアップに切り替えたあとの補完は端末も対象にします。
- **状態**は保存しません。*有効* ＝ 期限が未来のセッションがある端末、*ログアウト済み* ＝ そのようなセッションがなく `signed_out_at` が設定されている端末、*期限切れ* ＝ それ以外（セッションが切れた、またはその行が毎時の整理を待っている）。
- **ログアウト。** 明示的なログアウト（本人、管理者、**ほかのすべての端末をログアウト**）は、その端末のセッションと、プッシュの購読およびキューにある通知を削除し、一覧のために端末の行は残して `signed_out_at` を設定します。次のログインで解除されます。期限切れと 20 セッションの上限では端末はログアウトされ**ません**。購読も通知も続きます。自分のパスワードを変えると、ほかのすべての端末がログアウトされます。管理者によるパスワードのリセット、ユーザーの無効化、ロールの変更、コマンドラインの `reset-password` は、そのユーザーのすべての端末をログアウトします。
- **保持。** セッションのない端末は、30 日リクエストがないと削除され、1 人のユーザーが持てる端末の行は最大 20 です（セッションのない最も古い未使用のものから消えます）。どちらも毎時実行されます。その端末が最後に書き込んだ未完了の試験や練習は残ります。アカウントのものだからです（v3.8、4.13 節）。ユーザーを削除すると、その端末も削除されます（4.16 節）。

### 4.11 問題集の分類（v3.1）
- **`bank_categories`** は分類ごとに 1 行です。名前は 1～60 文字で、大文字小文字を区別せず一意。`sort` は分類の中での位置（0～n−1）です。階層は 1 つだけで、編集できるのは管理者だけです（問題集管理のページ）。
- **`banks.category_id`** は問題集の分類で、NULL は未分類です。**`banks.sort`** はグループ内の位置で、配置されると 1～n、**0 は未配置**です。グループは `((sort = 0), sort, id)` の順に並びます。まだ配置されていない問題集（あとから作られたすべての問題集：アプリでの取り込み、コマンドラインの `import`、AI 生成、v3.0 のバイナリ）は、配置済みのものの後ろに `id` 順で来ます。そのため新しい問題集は必ずグループの末尾に入り、どの作成経路も変更する必要がありませんでした。
- **問題集の移動**（分類への移動、並べ替え）では `banks.updated_at` を変えません。この列は内容の時刻で、ライブラリのスタンプに関わるからです。分類を削除すると、その問題集は未分類のグループの末尾に追加され、そのグループは 1～n に振り直され、残りの分類も振り直されます。
- **スタンプ。** `GET /api/banks` の ETag はすべての分類とすべての問題集の位置を含むので、順序だけが変わったときも開いているページが更新されます。ライブラリのスタンプ（`GET /api/bank`、`library` の値）は分類の編集では変わりません。`GET /api/auth/state` には 3 つ目のスタンプ `categories` があります。
- **誰に何が見えるか。** 管理者にはすべての分類が、それ以外のユーザーには自分が見られる問題集を含む分類だけが返ります（4.17 節）。

### 4.12 プッシュ通知（v3.1）
- **テーブル。** `push_subscriptions` は端末ごとに最大 1 行です（`device_id` は一意）。プッシュサービスのアドレス `endpoint` は全ユーザーで一意で、最後に確認した端末に移ります。`p256dh` と `auth` はブラウザーの鍵を正規の base64url にしたもの、`key_id` は購読したときのサーバーの公開鍵の SHA-256 の先頭 16 桁（16 進）です。`push_outbox` はキューであり、7 日間は配信ログでもあります。メッセージごとに 1 行で、`kind`（`remind`、`bank`、`version`、`test`）、まとめるための `topic`、言語に依存しない JSON の `payload`（最大 1024 バイト、暗号文は入らない）、`urgency`、時刻、`state` を持ちます。
- **役割分担。** 配信以外はすべてバックエンドが持ちます。行をキューに入れ（トリガー：未完了の練習や試験のリマインダー、問題集のお知らせ、新しいバージョン、テストボタン）、リースの時点でユーザーの表示言語で本文を作り、暗号化（RFC 8291、`aes128gcm`）し、リクエストのヘッダーに署名（RFC 8292、VAPID、ES256）します。ai-service は状態を持たない配達役です。`POST /internal/ai/push/next` をロングポーリングし、各ジョブをプッシュサービスへ送り、結果を `POST /internal/ai/push/result` で報告します。ブラウザーの鍵も VAPID の秘密鍵も平文も見ません。ai-service がなければ何も配信されず、行は有効期間が過ぎて失効します。サービス間のハートビートは変わりません（[architecture.md](architecture.md) の 5 節）。
- **行の一生。** `queued` → `leased`（120 秒。1 回の呼び出しで最大 20 行）→ `sent`、`failed`、`expired` のいずれか。配信に失敗すると、30 秒、2 分、10 分、1 時間後に再試行されます（最大 20 % のゆらぎ付き。プッシュサービスの `Retry-After` があれば待ち時間をそれに置き換えます）。試行は最大 5 回です。プッシュサービスへの接続そのものができなかったとき（v3.8）は、行は 1 分、その後はだんだん長く、最大 15 分待ち、試行の回数には数えません。5 回目の試行の結果がまったく届かない行（リースが切れても `leased` のまま）は `failed` になります（v3.5）。有効期間はリマインダーが 6 時間、お知らせとバージョンが 3 日、テストが 10 分で、メッセージを最初に送れる時刻から数えます。リースのたびに、バックエンドは購読がまだ有効か（ユーザーが有効、アカウントのスイッチがオン、端末がログアウトしておらず 30 日以内に使われている、サーバーの鍵が現在のもの）と、メッセージにまだ意味があるか（問題集が存在しユーザーに見える。練習を最後に保存したのがその端末で、保存から 3 時間以上たっていて、まだ終わっていない）を確かめ直し、満たさなければ送らずに `expired` にします。 静音時間のために保留された行は、解放時に `expires_at` が少なくとも解放時刻に有効期間を丸ごと足した時刻まで延ばされます。
- **送信時間**（v3.2。固定の静かな時間帯に代わるもの）：通知の種類ごとに、ユーザーのタイムゾーン（設定 `tz`。`auto` のときは端末が報告したゾーン、それもなければサーバーのゾーン）の整時の時間帯があり、`system_settings`（4.15 節）から読みます。その種類の時間帯の外に送る予定のメッセージは、時間帯が始まるまで保留されます（キューに入れるときと、渡すときの 2 回検査）。オフの種類はキューに入らず、すでにキューにある行は期限切れになります。テストはどちらも対象外です（常にオンで終日）。
- **保持。** 毎時：有効期間が過ぎたキューの行は失効し、7 日より古い完了した行は削除され、購読はプッシュサービスが 404 または 410 を返したとき、`expires_at` が過ぎたとき、10 回連続で失敗して 7 日間成功がないとき、端末が 30 日使われなかったとき、そして起動時に `key_id` が現在の鍵でないときに削除されます。
- **VAPID 鍵**はデータディレクトリのファイル `push-vapid.key`（1 行、PKCS#8 鍵の base64url、権限 0600）にあり、最初の起動で作られます。変数 `XEXAM_PUSH_VAPID_KEY` で上書きできます（複数のホストで 1 つの鍵を共有するとき）。**データベースには入らない**ので、移行のバックアップ（`VACUUM INTO`）には含まれず、データディレクトリ全体のコピーには含まれます。そのコピーはデータベースと同じように守ってください。鍵の更新はファイルを削除（または変数を変更）して再起動することです。古い鍵の購読はその起動で削除され、スマートフォンは次にアプリを開いたときにもう一度購読します。
- **v3.0 に戻す**と、ユーザーを再び削除できるようにするために SQL を 1 回実行する必要があります（6.22 節）。

### 4.13 未完了のセッション（v3.1 からはマーカー、v3.8 からはセッション全体）
- **アカウントにつき 1 つの未完了の試験や練習を、どの端末でも。** **`saved_sessions`** の 1 行は、1 人のユーザーの 1 つのセッションです：セッションのキー（のちに `attempts.session_key` として保存されるキー）、種類、何問中何問に答えたか、最後に書き込んだブラウザー（`device_id`）、時間制限付きの試験では残り秒数（`time_left`。時計は試験を開いている間だけ進むので、期限の時刻はありません）、リマインダーの予定（`saved_at`、`remind_at`、`reminders`）。v3.7 まではこれだけで、リマインダーのためのマーカーでした。v3.8 からは、この行にセッションそのものも入ります。
- **`state`** は、ブラウザーが自分のストレージに持つのと同じ JSON です：問題 id、回答、印、消した選択肢、答え合わせ済みの問題、位置、経過時間、モード、シート、言語、制限時間。問題文も答えのキーも入らず、最大 900,000 バイトで、ログには決して出ません。マーカーでは `state` は NULL です。マーカーを作るのは v3.7 以前のページだけで、リマインダーを動かすほかには何もしません。
- **`rev`** は受け付けた書き込みの回数です。どの書き込みも、もとにした版（revision）を伝えます。その間に別の端末が書き込んでいたときは、サーバーが 2 つを合わせて結果を返します：書き込んだ側が変えたものを反映し、触れていないものはそのまま残し、すでに答え合わせした練習の問題は回答を変えません。セッションを見ているだけのウィンドウが、セッションを引き取ることはありません。
- **`ended`** が `finished` か `discarded` の行は、**終わった印**（tombstone）です（`ended_at` がその時刻。状態もリマインダーもありません）。まだコピーを持っている端末に、それがどうなったかを伝えます。`finished` は必ず `discarded` に勝ち、`attempts` に記録があるセッションは、行に何と書いてあっても終了したものとして扱います。
- **セッションが終わるとき**：`POST /api/attempt` が成功したとき（`finished`）。**破棄する** を押したとき、または代わりに新しいものを始めたとき（`discarded`）。状態を持つ未完了のセッションは 1 人のユーザーにつき最大 5 つで、6 つ目ができると、いちばん古いものが `discarded` になります。
- **リマインダー**は最後の保存の 3 時間後に始まり、3 時間ごとに最大 3 回です。送信時間で保留されたものの次は、その解除の 3 時間後になるので、重なりません。時間切れの試験には送りません。保存するたびに予定は最初からになります。届くのは、最後に書き込んだブラウザーだけです。
- **ログアウトしても、端末が削除されても、セッションは変わりません**：アカウントのものだからです。端末の行が削除されると、`device_id` と `remind_at` が NULL になります。ユーザーを削除すると、すべて削除されます。
- **保持**（毎時）：未完了のセッションは最後の保存の 90 日後（v3.7 までは 14 日後）、終わった印は終了の 60 日後に削除されます。1 人のユーザーが持てる終わった印は最大 1,000 です。記録があるのに未完了のまま残った行は、`finished` の終わった印になります。
- `GET /api/auth/state` は `saved`、つまり未完了のセッションのキーと版のダイジェストを返すので、開いているページは別の端末での変更に気づきます。これはインデックスだけから求め、行は読みません。ルートは [api.md](api.md) にあります。

### 4.14 `user_settings` のキー
| キー | 値 | 既定値 | **既定の設定に戻す** | 追加 |
|---|---|---|---|---|
| `theme` | `system`、`light`、`dark` | `system` | 戻す（v3.9 からは既定値を保存） | v0.6 |
| `uiLang` | `en`、`zh`、`ja` | `en` | 戻す（v3.8 からは行を消すだけでなく既定値を保存） | v0.6 |
| `autoAdvance` | 真偽値 | `false` | 戻す | v0.6 |
| `questionLang` | `ja`、`zh`、`en` | `en`（v2.6 より前は `ja`） | そのまま | v2.6 より前 |
| `answerFx` | 真偽値 | `true` | 戻す | v3.0 |
| `push` | 真偽値：このアカウントの通知 | `true` | そのまま | v3.1 |
| `tz` | `auto` または IANA ゾーン名（最大 64 文字） | `auto` | そのまま | v3.1 |
| `handMode` | 真偽値：手書きの見た目。`false` ＝ 通常の文字 | `true` | 戻す（既定値を保存） | v3.9 |

`push` の行がなければ**オン**です。サーバー側のフィルターはどれも「`false` でない」を条件にし、「`true`」を条件にすることはありません。`tz` はプロフィールで、`push` は設定で変更します。*(v3.9)* `handMode` のために新しいスキーマは要りませんでした。v3.8 までは、見た目はブラウザごとに保存されていました。それまでそのブラウザを使っていたユーザーごとに、更新のあとの最初のログインか起動のとき、アカウントにまだ行がなければ、そのブラウザの選択を書き込みます。**既定の設定に戻す** は、`theme`、`uiLang`、`handMode` の既定値を行として書き込み、`autoAdvance` と `answerFx` の行を削除します。v3.8 は `handMode` の行を無視します。`GET /api/settings` の応答は、この順に 8 つのキーを返します。

### 4.15 `meta` と `system_settings` のキー
- **`meta`** にはデータベース全体の印が入り、値が変わるときだけ書き込まれるので、何もないファイルはバイト単位で同じままです。`schema`（スキーマ番号）、`legacy_migrated`、`users_known`、`banks_known`（6.6 節）、v3.1 からは `app_version`（プッシュですでに知らせた最高のバージョン）、`push_imports_seen` と `push_banks_seen`（すでに知らせた最大の `imports.id` と `banks.id`）です。
- **`system_settings`** にはサイト全体のスイッチが入ります。`activity.retention_days`（既定 90、7～3650）、`activity.user_visits`（`0` または `1`、既定 `0`）、`users.signin_info`（`0` または `1`、既定 `0`：目）、`push.enabled`（`0` または `1`、既定 `1`：通知機能。v3.1）、`push.required`（`0` または `1`、既定 `0`：一般ユーザーに通知を必須にする。`push.enabled` がオンの間だけ、同時にオフになる。v3.1。スキーマ変更なし）、`push.kind.<kind>.enabled`（`0` または `1`、既定 `1`）、`push.kind.<kind>.window`（`H-H`。ユーザーのタイムゾーンの整時 `from`-`to`。`from` は 0-23、`to` は 1-24、同じ値は不可、`from` > `to` は日付をまたぐ。既定は `remind` が `8-24`、`bank`・`grant`・`version` が `0-24`。v3.2。スキーマ変更なし。この 4 種類用で、テストは保存されません：常にオンで終日）、`geo.source`（`cloudflare`（既定）または `api`）です。`updated_by` は監査用だけのユーザー id で、外部キーはありません。

### 4.16 削除の順序（子の行から先に）
`bank_figures` と `study_days` のもの（3.6 節）を除いて、すべての外部キーは `ON DELETE NO ACTION` です。そのため、各削除は 1 つのトランザクションの中で、子を先に消してから親を消します。

| 操作 | 順序 |
|---|---|
| ユーザーの削除 | `user_banks`、次にそのユーザーのプッシュの行（購読のアウトボックス、購読、`saved_sessions`）、`sessions`、`devices`、学習の行（`attempt_items`、`attempts`）、`user_stats`、`study_days`、`user_settings`、最後にユーザー |
| 端末のログアウト | その端末の `sessions`、そのプッシュの購読（先にアウトボックス）、そして `signed_out_at` を設定 |
| ユーザーのすべての端末のログアウト | そのユーザーの `sessions`、続いて各端末のプッシュの購読（先にアウトボックス）と `signed_out_at` |
| 端末の削除（30 日未使用でセッションなし） | そのプッシュの購読（先にアウトボックス）、その端末の行の `saved_sessions.device_id` と `remind_at` は NULL に（v3.7 までは行を削除）、`devices` の行 |
| プッシュの購読の削除 | その `push_outbox` の行、次に購読 |
| 分類の削除 | その問題集は未分類になって未分類のグループの末尾に追加され、グループが振り直され、最後に `bank_categories` の行 |
| 問題集またはシートの削除 | 4.2 節のとおり。問題集では、図（`bank_figures`）は `banks` の行より先に消します。`push_outbox` から `banks` への外部キーはありません。削除された問題集のキューにある通知は、送る時点で捨てられます |

### 4.17 誰がどの問題集を見られるか（v0.7）
- **管理者** は、すべての問題集を利用・管理できます。
- **一般ユーザー** が見られるのは、`user_banks` にそのユーザーの分として並んだ問題集（管理者がチェックした既存の問題集）だけです。`users.new_banks = 1`（**今後インポートする問題集も含める**）は行を加えるだけです。問題集が作られるたびに（誰かが新しい問題集としてインポートしたとき、またはコマンドラインの `import` がレガシー問題集を作ったとき）、このフラグを持つユーザー全員に、同じトランザクションでその問題集の行が加わります。既存の問題集を加えることはなく、問題集のチェックを外すと、その行だけが削除されます。新しいユーザーは、行がなく、フラグもオフの状態で始まります。v4 への移行の時点でいたユーザーには、既存のすべての問題集の行とフラグを設定したので、アップグレードで問題集を失った人はいません。
- **問題集の管理権限を持つユーザー**（`users.can_manage_banks = 1`）は、権限がある間、自分が所有する問題集（`banks.owner_id`）も見られ、更新・削除できるのはその問題集だけです。新しい問題集としてインポートした問題集は、インポートしたユーザーのものです。v0.7 より前の問題集と、ログインしたユーザーなしで作られた問題集（コマンドラインの `import`）は、最初の管理者のものです。
- ユーザーを削除すると、そのセッション、端末（プッシュの購読と保存セッションのマーカーを含む）、学習記録（詳細を含む）、統計、学習した日、設定、`user_banks` の行を削除します。そのユーザーが所有していた問題集は、削除した管理者に移ります。その AI チャットとメモは AI のデータベースにあり、AI サービスが次の照合のときに削除します（8.3 節）。

### 4.18 図（v3.7）
`bank_figures` には、問題と解説の図が、ワークブックにあったままの形で入ります。どの図を使うかは `questions.data` に書かれ（4.7 節）、`GET /api/figure` が図を返します（[api.md](api.md) の第 4 節）。

- **問題集ごとに 1 回だけ。** 同じ図を問題集の複数のセルで使っても、保存するのは 1 つです。2 つの問題集に同じ図があれば、それぞれが自分の分を持ちます。
- **図が消えるとき。** インポートとシートの削除のときに、その問題集のどの問題も使わなくなった図を削除します。出題停止の問題も数えるので、その図は残ります。問題集を削除すると、その図も消えます。
- **必要な容量。** データベースは図の大きさの分だけ増えます。幅 1080 ピクセルの簡単な図は約 35 KB なので、1000 枚で約 35 MB です。今後のアップグレードが `backups/` に書くコピーにも図が含まれます。
- **空きディスク容量。** インポートの間、`xexam.db-wal` はそのインポートと同じくらい大きくなります。v3.8 からは、その後の書き込みで 16 MB 以下に縮みます。それまでは、バックエンドを停止するまで大きいままでした。少なくとも、データベースの大きさ（次のアップグレードのコピーの分）と、いちばん大きいワークブックの 2 倍の大きさを合わせた空きを確保してください（その間、図は両方のファイルにあります）。問題集を削除してもファイルはすぐには小さくなりませんが、空いた場所は SQLite が再び使います。v3.8 からは、その場所が 64 MB とファイルの半分をどちらも超えていれば、次の起動でディスクに返します（第 2 節）。

## 5. バックアップと復元

v0.8 からは、バックアップするデータボリュームが **2 つ** あります：`xexam_backend_data`（このデータベース）と `xexam_ai_data`（AI のデータベースとそのキーファイル。8.4 節）です。`xexam_ai_auth` はバックアップ不要です。下のコマンドは `xexam_backend_data` のためのもので、Xexam を停止していれば、AI のボリュームも同じ方法で扱えます。

**Xexam の動作中：バックアップのコマンド（v3.8）。**

```bash
docker compose exec backend xexam-backend backup

# コピーを取り出す（ファイル名はコマンドが表示したものを使う）
docker cp xexam-backend:/data/backups/xexam-manual-20261111-140501.db .
```

データベースの完全なコピーを `/data/backups/xexam-manual-<YYYYmmdd-HHMMSS>.db` に書き出し、`Saved <パス> (<大きさ> MB).` と表示します。だれかが Xexam を使っている間でも実行できます（Docker なしの場合：`xexam-backend backup --data <dir>`）。コピーは、現在のスキーマの、それだけで完結した 1 つのファイルで、コマンドの開始より前に保存されたものがすべて入っています。データベースと同じくらいの空きディスク容量が必要です。古いコピーは決して削除されないので、不要になったものは自分で削除してください。`XEXAM_SQLITE_JOURNAL=delete` では、コピーを作る間、保存は待たされます。失敗したとき（そこにデータベースがない、ディスクがいっぱいなど）は、`No copy was made: …`、またはデータベースがないと表示し、終了コード 1 で終わります。`push-vapid.key` と AI のデータベースはこのコピーに入りません。AI のデータベースには、このようなコマンドはありません（8.4 節）。

**動作中のサーバーの `xexam.db`、`xexam.db-wal`、`xexam.db-shm` を 1 つずつ順にコピーすることは、決してしないでください。** コピーとコピーの間に、SQLite が変更を一方のファイルからもう一方へ移すことがあります。その結果は壊れていることがあり、必要になって初めて気づきます。（このページの以前の版は、この方法を勧めていました。そのようなコピーがあれば、下のとおりに確かめてください。）`xexam.db` だけのコピーでは、最新の変更が抜けることがあります。

**Xexam を停止して：ボリューム全体。** 正常に停止した後は、すべてが `xexam.db` にあり、隣に `-wal` ファイルが残っていても空なので、ファイルをコピーしても安全です。`push-vapid.key` も含めて 2 つのボリュームをバックアップする方法も、これです。

```bash
docker compose stop

# バックアップ：ボリュームを現在のフォルダ内の xexam-data.tgz にまとめる（中身はデータベース全体。.gitignore で無視されるので、コミットしないこと）
docker run --rm -v xexam_backend_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam-data.tgz -C /data .

docker compose start
```

**バックアップの検証**（コピーに対して行い、原本では決して試さないでください）：

```bash
mkdir work && tar xzf xexam-data.tgz -C work
sqlite3 work/xexam.db "PRAGMA integrity_check"      # ok と出力されること
```

バックアップのコマンドで作ったコピーも、同じように確かめます（`sqlite3 xexam-manual-….db "PRAGMA integrity_check"`）。

**復元。** バックアップを置く前に、残っている `-wal` と `-shm` のファイルを削除してください。これらは置き換えるデータベースのもので、SQLite が復元したデータベースに適用してはいけないからです。正常に停止した後は空かなくなっているので、この `rm` で大事なものが消えることはありません。

```bash
docker compose stop
docker run --rm -v xexam_backend_data:/data -v "$PWD:/backup" alpine sh -c 'rm -f /data/xexam.db-wal /data/xexam.db-shm && tar xzf /backup/xexam-data.tgz -C /data'
docker compose start
```

**`backups/` のコピーを 1 つ復元する**（バックアップのコマンドで作ったもの、またはアップグレードの前に作られたもの）。いまのデータベースは置き換えられます：コピーを作った後に保存したものは、すべて失われます。

```bash
docker compose stop
docker run --rm -v xexam_backend_data:/data alpine sh -c 'rm -f /data/xexam.db-wal /data/xexam.db-shm && cp /data/backups/xexam-manual-20261111-140501.db /data/xexam.db && chown 10001:10001 /data/xexam.db'
docker compose start
```

`backups/` のファイルはボリュームの一部なので、ボリュームのバックアップに含まれます。

**PC を替える場合**：新しい PC に新しい `docker-compose.yml` を配置し、一度 `docker compose up -d` を実行してボリュームを作成してから、上記の方法でそこにバックアップを復元します（2 つのデータボリュームの両方）。バックアップファイルにはデータベース全体（パスワードのハッシュを含む）と、AI のキーとそれを復号するキーが入っているので、人に渡さず、コミットもしないでください（`.gitignore` で `*.tgz` は無視されます）。

## 6. スキーマの移行と古いバージョンへの戻し方

`meta.schema` は、そのデータベースのスキーマを示します（v0.4 までは `1`、v0.5 は `2`、v0.6 は `3`、v0.7 と v0.7.5 は `4`、v0.8 は `5`、v0.9 は `6`、v1.1 は `7`、v1.3 は `8`、v1.4 は `9`、v1.6 は `10`、v2.0 は `11`、v2.6 は `12`、v3.1 は `13`、v3.7 は `14`、v3.8 は `15`、v3.9 は `16`。6.12〜6.27 節）。あるバージョンが古いスキーマのデータベースを開くと、そのバージョンのスキーマまで一度に引き上げます。

1. **バックアップ。** データベースに何かデータが入っていれば、SQLite の `VACUUM INTO` で整合性のとれたコピーを、`xexam.db` と同じ場所の `backups/xexam-schema<N>-<YYYYmmdd-HHMMSS>.db` に書き出します。`<N>` は、今回の起動の前にファイルが持っていたスキーマです（既存のファイルは上書きせず、代わりに `-2`、`-3`……を付けます）。段階がいくつ続いても、バックアップは常に **1 つ** です。コピーは古いスキーマの、それだけで完結した 1 つのファイルで、`-wal` ファイルにまだあった変更も含みます。*（v3.8）* コピーは `….db.unfinished` として書き、最後まで書けてディスクに保存されたら名前を変えるので、途中で停止したり電源が切れたりしても、バックアップのように見えるものは残りません。残った書きかけは、次のアップグレードが削除します。アップグレードの後にコピーが 2 つ以上あると、その合計の大きさがログに出ます：`<n> copies of older versions use <size> MB in <dir>; you can delete the ones you no longer need.` `VACUUM INTO` は完全なファイルを書き出すので、アップグレードの前に**データベースと同じくらいの空きディスク容量**を確保してください（スキーマ 11 へのアップグレードはテーブルも作り直すので**約 2 倍**、6.17）。コピーは時間がたっても削除されず（削除されるのは、もう一度失敗したアップグレードが重ねて書いたコピーだけです。6.17）、後で削除したもの（記録、問題集、ユーザー）も残るので、それが問題になるときは古いコピーを自分で削除してください。**コピーを書き出せない場合**（ディスクがいっぱい、権限がないなど）、プログラムは起動せず、何も変更しません。理由はログに出ます。
2. **移行。** **1 つの** `BEGIN IMMEDIATE` トランザクションの中で、古いスキーマから現在のスキーマまでのすべての段階を行い（6.1、6.4、6.5、6.8、6.10、6.12〜6.27、そしてリリース前の v4 のデータベースの変換）、最後に `meta.schema` を設定します。
3. **ジャーナルモード。** その後で初めて、バックエンドはファイルを WAL に切り替えます（2.1 節）。

**時間がかかります。** コピーと移行は、バックエンドが応答を始める前に実行されます。大きなデータベースが遅いディスクにあると、数分かかることがあります。コンテナのヘルスチェックは、v3.8 からこのために 10 分待ちます（[deployment.md](deployment.md) の第 7 節）。

ログにはコピーの名前が出ます：`Upgraded the database to schema 6. A copy of the previous version was saved first: /data/backups/xexam-schema5-….db (restore it if you ever go back to an older version).`（「データベースをスキーマ 6 に更新しました。先に以前のバージョンのコピーを保存しました……（古いバージョンに戻すときは、これを復元してください）」）。新規のデータベースも同じ手順を通ります（バックアップはなく、レガシー問題集も作りません）。そのため、新しいデータベースと移行したデータベースは同じ構造になります。

### 6.1 スキーマ v2（v0.5）

v0.5 以降が、`meta.schema` がないか `1` のデータベースを開くと、バックアップの名前は `xexam-schema1-<YYYYmmdd-HHMMSS>.db` になります（普通のスキーマ 1 のデータベースです）。v2 の段階では、`banks`、`attempt_items`、`settings` と新しいインデックスを作成し、3 つの列を追加します。問題があれば、続けて**レガシー問題集**を作成し、すべてをそこに結び付けます：`name` = 直近のインポートのファイル名から `.xlsx` を除いたもの（インポートがなければ `Question bank`）、`filename` = そのファイル名、`created_at` = いちばん古い `questions.added_at`、`updated_at` = 直近のインポートの日時（インポートがなければ、問題が最後に変更された日時）です。すべての問題とインポートの行に `bank_id` が入り、すべての試験記録の `banks` スナップショットにはこの問題集が入ります。問題 id、統計、試験記録、インポート履歴は変更しません。

### 6.2 v0.4（またはそれ以前）に戻す

v2 のファイルは、v0.4 でも旧 Python 版でも開けます。新しい列は NULL を許すか既定値を持ち、`user_version` も今も 0 だからです。**ただし、問題集が 2 つ以上になったら、古いバージョンを使い続けないでください。** 古いバージョンはデータベース全体を 1 つの問題集として扱うため、次にインポートすると、ほかのすべての問題集の問題を無効化してしまいます。新しいテーブルも無視します。さらに、試験記録を 60 件まで削ってしまいます。スキーマ v3 以降のデータベースには、v0.4 が知らないユーザーもいます。

**ロールバックするときは、代わりにバックアップを復元してください。** プログラムを停止し、`xexam.db` を `backups/` 内の `xexam-schema1-…` のファイルに置き換え（ファイル名を `xexam.db` に変え、隣にある `xexam.db-wal` / `xexam.db-shm` は削除します）、古いバージョンを起動します。移行後に新しいバージョンで行った変更は、このコピーには入っていません。

それでも古いバージョンがファイルに書き込んでしまった場合、v0.5 以降は次の起動時に、古いバージョンが追加した問題をレガシー問題集に結び付けます（6.6）。古いバージョンが保存した試験記録には詳細がなく、問題集のスナップショットも空です。古いバージョンが削った試験の詳細の行は、使われない行として `attempt_items` に残ります（表示されることはありません）。

### 6.3 旧 Python 実装との互換性

v0.4 までは、2 つの実装が**同じファイル、同じスキーマ**を使っていました。当初は合成データを使って、この往復を一通り実際に確かめました（旧 Python でデータベースを作成 → Rust で読み書き → 旧 Python で読み戻し。原本の sha256 は前後で変わらず、`PRAGMA integrity_check` も通りました）。**v2.0（スキーマ 11）からは、この保証をあえて手放しました**：テーブルを外部キー付きで作り直し、旧テーブルを削除したので、旧 Python 版は現在のファイルをもう開けず、新しいデータベースにも旧実装の文はありません。テストが今も守っているのは次の点です。`sample.db`（旧実装が書き出したデータベース）は現在のスキーマに移行され、問題 id、統計、試験記録、インポートはすべてそのまま残ります。そのバックアップは今もスキーマ 1 のままで、中身は元の行とまったく同じです。移行したファイルは、その後に開いて読み取り、閉じても 1 バイトも変わりません。新しいデータベースの `sqlite_master` は、移行したものと同じです。**Python 版に戻す唯一の方法はスキーマ 1 のバックアップです**：それを復元し（6.2）、旧イメージ（`ghcr.io/yumin-space/xexam:v0.2.2`。非公開の GHCR にしかないので、先に `docker login ghcr.io` を実行します）で開きます。

### 6.4 スキーマ v3（v0.6）

`meta.schema` が `2` のとき（バックアップは `xexam-schema2-<YYYYmmdd-HHMMSS>.db`）、または `1` のときは 6.1 と同じトランザクションの中で行います。v3 の段階では、`users`、`sessions`、`user_stats`、`user_settings` を作成し、`attempts.user_id` を追加します。ユーザーがまだいなければ、既定の管理者 `admin`（パスワード `admin`。最初のログインで変更が必要）を作成し、既存のデータをこの管理者のものにします：ユーザーのないすべての試験記録、`stats` のすべての行の `user_stats` へのコピー、`settings` のすべての行の `user_settings` へのコピーです。古い `stats` と `settings` テーブルは、この段階では使われないまま残ります（スキーマ 11 で削除されます。6.17）。

### 6.5 スキーマ v4（v0.7）

`meta.schema` が `3` のとき（バックアップは `xexam-schema3-<YYYYmmdd-HHMMSS>.db`）、または `1` や `2` のときはそれまでの段階と同じトランザクションの中で行います。v4 の段階では：

- `user_banks` とそのインデックスを作成し、`users.new_banks`、`users.can_manage_banks`、`banks.owner_id`、`attempts.kind` を追加します。
- **存在するすべてのユーザー** に、既存のすべての問題集の `user_banks` の行と `new_banks = 1` を設定するので、全員が引き続きすべての問題集を見られ、今後インポートするものも見られます。
- 全員の `can_manage_banks` は `0` のままです（管理者はもともと問題集を管理できます）。
- すべての問題集を **最初の管理者** のものにします：id がいちばん小さい有効な管理者です（有効な管理者がいないときだけ、無効な管理者）。
- `attempts.kind` には埋める値は要りません。既定値の `exam` が、古い記録のどれにも当てはまるからです。
- `meta.users_known` と `meta.banks_known`（6.6 を参照）を書き込みます。v0.8 からは、同じトランザクションで v5 の段階（6.8）が続き、それが `meta.schema` を設定します。

その後、起動は 6.6 の確認、WAL への切り替え（2.1 節）、古い形式の問題の出題停止（4.2 節）と続きます。v0.6 以前のデータベースには 3 列と 4 列形式の問題しかないので、そのすべてが出題停止になります。

**リリース前の v4。** v0.7 のリリース前に作られたビルドは、`users.new_banks` の代わりに `users.all_banks`（1 = 今後のものも含めすべての問題集）を保存していました。`4` と記録されていて、まだこの列があるデータベースは、開いたときに、バックアップ `backups/xexam-schema4-<YYYYmmdd-HHMMSS>.db` を作ってから 1 つのトランザクションで変換されます（v0.8 からは v5 の段階と同じトランザクションで、バックアップも 1 つです）。`all_banks = 1` のユーザーには既存のすべての問題集の行と `new_banks = 1` を設定し、`all_banks = 0` のユーザーは自分の行をそのまま持ち、`new_banks = 0` になります。その後、列 `all_banks` を削除し、`meta.banks_known` を書き込みます。`meta.users_known` はリリース前のビルドが書いたままにするので、その間に古いバージョンが作ったユーザー（このマークより上）は、続いて実行される 6.6 の確認で、アップグレードのときのユーザーと同じく、すべての問題集と `new_banks = 1` を受け取ります。ログには `Converted the question bank access of a database written by a v0.7 pre-release to the released format and upgraded the database to schema 5. A copy of the previous version was saved first: <path>.` と出ます。

### 6.6 起動のたびの確認

起動のたびに、移行の後で、バックエンドはロールバックの後に古いバイナリだけが残しうる行を（読み取りだけで）確認し、見つかればそれぞれ 1 つのトランザクションで直します。直すものがなければ、**何も書き込みません**。古いバージョンは `user_banks` も `users.new_banks` も知らず、そこでは全員がすべての問題集を見られました。

- **古いバージョンが作った問題集**：`meta.banks_known` には、このバージョンが知っている最大の問題集 id が入ります。v4 への移行のときと、このバージョンが問題集を作るたびに書き込みます（問題集 id は再利用しません）。`new_banks = 1` のユーザー全員に、それより大きい id の問題集ごとに行を加えます。このバージョンがその問題集を作った場合と同じです。その後、マークを進めます。この確認を最初に行うので、次の確認が作る問題集がそれらを隠すことはありません。
- **問題集のない問題**（`bank_id` が NULL）と、レガシー問題集があるときの問題集のないインポートの行：レガシー問題集に結び付けます（必要なら作成します）。
- **ユーザーが 1 人もいない**：既定の管理者 `admin` / `admin` をもう一度作成します。**ユーザーのない試験記録**：最初の管理者のものにします。
- **正しい所有者のいない問題集**（NULL、またはもう存在しないユーザー）：最初の管理者のものにします。
- もう存在しないユーザーや問題集の **`user_banks` の行**：削除します。
- **古いバージョンが作ったユーザー**：`meta.users_known` には、このバージョンが知っている最大のユーザー id が入ります。v4 への移行のときと、このバージョンがユーザーを作るたびに書き込みます（ユーザー id は再利用しません）。それより大きい id のユーザーは、ロールバックの後に古いバージョンが `user_banks` の行なしで作ったものです。そうしたユーザーには、アップグレードのときのユーザーと同じく、既存のすべての問題集の行と `new_banks = 1` を設定し、マークを進めます。
- マークがない場合（マークを書かないビルドが最初に開いたデータベース）は、そうした問題集やユーザーを見分けられないので、マークだけを書き込みます。
- **識別用のスタンプのないユーザー**（`uid = ''`、v0.8）：ロールバックの後に v0.7.5 が作ったユーザーにはスタンプがないので、スタンプを設定します。その AI+ はオフです（列の既定値）。

- **古いバージョンが作り直した旧テーブル**（スキーマ 11 以降）：v1.9 のバックエンドは開くたびに v1 の `SCHEMA` を実行するので、ロールバックの後に空の `stats` テーブルを作り直します。空の `stats` や `settings` はもう一度削除されます。行が入っているものは残され、ログに `Warning: the legacy table <t> was re-created by an older version and holds <n> rows; it was kept.` と出ます。
- **`users.uid` のユニークインデックス**：`idx_users_uid` がなく（重複のために作成を見送った場合。6.17）、重複するスタンプがもうなければ、作成します。
- **足りないインデックス**：6.21 の追加のインデックスのどれかがないスキーマ 13 以降のファイルは、それを受け取ります（v3.1）。6.25 の新しいインデックスのどれかがないスキーマ 15 以降のファイルは、それらをすべて作り直して受け取ります（v3.8）。*(v3.4)* スキーマ 8 の `activity_log` のユニークでない 4 つのインデックス（`idx_activity_ts`、`idx_activity_user`、`idx_activity_action`、`idx_activity_prune`）のどれかがないファイルは、新しいデータベースと同じ SQL の文でそれらを受け取ります。v8 のステップは 1 回しか実行されず、後のステップはこのテーブルを作り直さないため、v1.3 のリリース前のビルドがスキーマ 8 に上げたデータベースには `idx_activity_prune` がありませんでした。v3.1.1～v3.3 では、このインデックスを `INDEXED BY` で指定する操作履歴の保存期間の処理が `no such index` で失敗し、50 万行の上限と拒否されたログインの削除が実行されていませんでした。インデックスの追加に失敗した場合は警告をログに書いて起動を続けます。保存期間の処理はインデックスがなくても、遅くなるだけで実行されます。スキーマの変更もバックアップのコピーもなく、そろっているファイルには書き込みません。
- **学習した日**（スキーマ 16、v3.9）：ある日に数えた記録が、実際にあるその日の記録より少ないとき（バージョンを戻したあとに古いバージョンが保存した場合）は、その日を記録から数え直します。どの数字も小さくなることはありません。
- 起動のたびに `foreign_key_check` を丸ごと実行することはしません。強制によって新しい孤児は生まれませんし、記録が増えるほどその検査には時間がかかるからです。最新のファイルには書き込みません。

その後、古い形式の問題を出題停止にします（4.2 節）。

### 6.7 v0.6 に戻す

**バックアップを復元してください**：バックエンドを停止し、`xexam.db` を `backups/xexam-schema3-….db` に置き換え（ファイル名を `xexam.db` に変え、隣にある `xexam.db-wal` / `xexam.db-shm` は削除します）、v0.6 を起動します。移行の後に v0.7 以降で行ったことは、このコピーには入っていません。具体的なコマンドは [migration.md](migration.md) の 2.6 節にあります。

v0.6 はスキーマ 4 のファイルそのものも開けます。新しいテーブルと列を無視し、ファイルを `DELETE` ジャーナルに戻します。ただし、これは緊急のときだけにしてください。v0.6 は v0.7 の規則を知らないので、全員が再びすべての問題集を見られるようになり、問題集をインポートしたり削除したりできるのは管理者だけになり、練習の記録は試験のように見え、6 列形式の問題についても何も知りません。その後で新しいバージョンをもう一度起動すると、v0.6 が残したものを 6.6 が直します：v0.6 がインポートした問題集には所有者が付き、`new_banks = 1` のユーザーに届きます。v0.6 が作ったユーザーには、すべての問題集と `new_banks = 1` が設定され、v0.6 がインポートした問題は出題停止になります（4.2 節）。

### 6.8 スキーマ v5（v0.8）

`meta.schema` が `4` のとき（バックアップは `xexam-schema4-<YYYYmmdd-HHMMSS>.db`）、または `1`、`2`、`3` のときはそれまでの段階と同じトランザクションの中で行います（そのときのバックアップの名前は、その古いスキーマに従います）。v5 の段階では、`users.ai_enabled` と `users.uid` を追加し、すべてのユーザーにランダムなスタンプ（`lower(hex(randomblob(16)))`。v3 の段階が作ったばかりの既定の管理者にも）を設定し、`meta.schema` を `5` にします。全員の AI+ はオフで始まります。ログには `Upgraded the database to schema 5. A copy of the previous version was saved first: …` と出ます。

### 6.9 v0.7.5（または v0.7）に戻す

**バックアップを復元してください**：停止し、`xexam.db` を `backups/xexam-schema4-….db` に置き換え（ファイル名を `xexam.db` に変え、隣にある `xexam.db-wal` / `xexam.db-shm` は削除します）、古い `docker-compose.yml` を元に戻して v0.7.5 を起動します。コマンドは [migration.md](migration.md) の 1.4 節にあります。v0.7.5 は AI のボリュームを使いません。後のアップグレードのために残しておくか、削除してください。

v0.7.5 はスキーマ 5 のファイルそのものも開けます（スキーマ `5` を新しい v4 として読み、2 つの列を無視します）。v0.7.5 が作ったユーザーにはスタンプがなく、AI+ はオフです。v0.8 は次の起動のときにスタンプを設定します（6.6）。これも緊急のときだけにしてください。

### 6.10 スキーマ v6（v0.9）

`meta.schema` が `5` のとき（バックアップは `xexam-schema5-<YYYYmmdd-HHMMSS>.db`）、またはそれより古いスキーマのときは、それまでの段階と同じトランザクションの中で行います（そのときの 1 つのバックアップの名前は、その古いスキーマに従います）。v6 の段階では、`attempts.session_key` と `attempts.started_at` を追加し、既存のすべての記録でこの 2 つを NULL のままにして、`meta.schema` を `6` にします。意味が変わる行はなく、インデックスも作りません。ログには `Upgraded the database to schema 6. A copy of the previous version was saved first: …` と出ます。テストは `v09_ai_study.rs` と、`tests/integration/migrate_check.py` のケース J です（バックアップは `xexam-schema5-…` の 1 つ、2 つの列があって NULL、開き直しても何も書き込まない）。

### 6.11 v0.8 に戻す

メインのデータベースは、戻すときに**復元が不要**です：v0.8 のバックエンドはスキーマ 6 のファイルをそのまま開き（新しいスキーマは現在のものとして扱い、2 つの列は読みません）、保存する記録ではそこが NULL になり、`meta.schema` は `6` のままです。後で v0.9 をもう一度起動すると、スキーマ 6 が見つかるので、新しいバックアップは書き出しません。`backups/xexam-schema5-….db` を復元することもできます（停止し、`xexam.db` を置き換え、`xexam.db-wal` / `xexam.db-shm` があれば削除します）が、アップグレード以降にしたことはすべて失われます。

**AI のデータベースは違います**：v0.8 の ai-service はスキーマ 3 のファイルを拒否する（8.3 節）ので、v0.8 に戻すには AI のバックアップ `backups/xexam-ai-schema2-….db` を復元する必要があり、アップグレード以降に書き込まれたチャット、メモ、設定、使用量の行はすべて失われます。手順のコマンドは [migration.md](migration.md) にあります。

### 6.12 スキーマ v7（v1.1）

主データベースは、v1.1 のバックエンドの最初の起動時に、スキーマ 6 から **スキーマ 7** へ 1 回だけ上がります。その前に `backups/xexam-schema6-<日時>.db` のコピーが 1 つ作られます。列は 4 つ加わります（`database/schema.rs`、`V7_COLUMNS`）：

- `attempts.time_limit`（INTEGER）：制限時間つき試験の制限（秒、60〜36000）。制限時間のない試験、練習、v1.1 より前のすべての記録では NULL。
- `attempts.ended`（TEXT）：`submit`（手動で提出）または `timeUp`（カウントダウンで終了。制限時間つきの試験だけ）。v1.1 が保存するすべての試験に設定され、練習と古い記録では NULL。`ended` が設定された記録で、回答がなく `correct` が 0 の項目は **未完了の問題** です（誤答ではなく、間違いノートにも入りません）。
- `banks.ai_job`（TEXT）：AI で作った問題集のジョブキー（小文字の 16 進 32 文字）。インポートした問題集では NULL。
- `banks.ai_meta`（TEXT）：AI 問題集の JSON 情報（元、作成者、件数、時刻）。インポートした問題集では NULL。

新しい索引は、ジョブキー（ジョブごとに問題集は 1 つ）と、v1.1 の範囲指定の問い合わせを対象にします。v1.0 の問題集と記録は変わりません。


### 6.13 スキーマ v8（v1.3）

メインデータベースはスキーマ 7 から**スキーマ 8** へ、v1.3 のバックエンドの最初の起動時に一度だけ移行します。先にバックアップコピー `backups/xexam-schema7-<日時>.db` が 1 つ書き込まれます。追加のみの変更です。

- `users`：`last_active_at`（TEXT、`YYYY-MM-DD HH:MM:SS`。アップグレード時に `last_login_at` から設定）、`last_login_ip`、`last_login_country`、`last_login_region`、`last_login_city`（TEXT）。後ろの 4 つは、目が開いている間のログインでだけ書かれ（閉じている間はそのままで、応答には出ません）、**記録を消去**で NULL になります。
- `sessions`：`started_at`（INTEGER、UNIX 秒。既存のセッションはアップグレード時刻）、`remember`（INTEGER、既定 1）、`ip`（TEXT、目が開いている間だけ書かれる。閉じている間は非表示）、`ua`（TEXT、ブラウザ、256 文字まで）。
- `activity_log`（新規）：操作履歴の項目ごとに 1 行：`ts`、`last_ts`、`count`（まとめたページ閲覧と拒否されたログイン）、`actor`（`user`、`anon`、`system`）、`user_id`（外部キーなし：項目はアカウントより長く残る）、`username` と `role`（その時点のコピー）、`action`、`object`、`detail`（許可されたキーだけの小さな JSON オブジェクト）、`result`（`ok` か `fail`）、`reason`、`ip`、`country`、`region`、`city`（ログイン情報の目が開いている間だけ書かれる。目が閉じている間は応答に出ない）、`ua`、`source`（`backend` か `ai`）、`src_id`（AI サービスのイベント id。一意なので、重複して届いても無視される）。時刻、ユーザー、操作、`src_id` にインデックスがあります。保存期間は既定 90 日、最大 50 万行ですが、ログインの行（`action = 'auth.signin'`）は上限には数えません。成功したログインは残り、拒否されたもの（`result = 'fail'`）は最後の試行（`last_ts`）の 90 日後に 1 時間ごとの掃除で削除されます（保存期間のクエリは `ts` の部分インデックス `idx_activity_prune` と `(result, last_ts)` の部分インデックス `idx_activity_refused` を使います）。*(v3.4)* v1.3 のリリース前のビルドが上げたデータベースには `idx_activity_prune` がないことがあります。起動時に足りない操作履歴のインデックスを追加します（6.6）。
- `system_settings`（新規）：`key`、`value`、`updated_at`、`updated_by`。キー：`activity.retention_days`（90）、`activity.user_visits`（0）、`users.signin_info`（0。0 の間は新しい記録を作らず、保存済みの IP と所在地は非表示。何も削除しません）。
- 結果の再保存のために `attempts(user_id, session_key)` にインデックス `idx_attempts_session`。

ログの最初の行は `system.migrate` です。v1.2 のバックエンドはスキーマ 8 のファイルをそのまま開きます。新しい列には既定値があり、新しいテーブルは無視され、そのセッションは v1.3 での最初の更新で開始時刻が入ります。

### 6.14 v1.2 へ戻す

復元は不要です（上記参照）。スキーマ 7 のコピーの復元は任意で、それ以降に書き込まれたものは失われ、セッションと操作履歴も失われます。

### 6.15 スキーマ v9（v1.4）

メインデータベースは、v1.4 のバックエンドの最初の起動時に、バックアップコピー `backups/xexam-schema8-<date-time>.db` を 1 つ作ったあとで、スキーマ 8 から**スキーマ 9** へ一度だけ移行します。追加のみの手順で、何も埋め戻しません。

- `users`：`last_active_ip`、`last_active_country`、`last_active_region`、`last_active_city`（TEXT。最後の操作の IP と場所で、`last_active_at` と同時に、最大で 1 分に 1 回、**ログイン情報の目が開いている間だけ**書かれます。**記録を消去**で NULL になり、目が閉じている間は応答で隠されます）と `last_active_ua`（TEXT。最後の操作のクリーニング済み User-Agent、最大 256 文字。目が閉じていても書かれ、操作履歴の `ua` と同じく**記録を消去**では消えません）。場所の列には 2 文字の国コードまたは国名、地域、都市が入り、どれも NULL でありえます。
- `system_settings`：新しいキー `geo.source`（`cloudflare`、未設定のときの既定、または `api`）。記録の場所をどこから得るかを表します（[usage.md](usage.md) の 14.2 節）。
- ほかに変わるものはありません。外部照会の IP ごとのメモリとキューはメモリ上だけにあります。

ログの行は `system.migrate`、`{"from": 8, "to": 9}` です（スキーマ 7 からの移行でも 1 行）。v1.3 のバックエンドはスキーマ 9 のファイルをそのまま開けます（新しい列は無視されます）。

### 6.16 スキーマ v10（v1.6）

メインデータベースは、v1.6 のバックエンドの最初の起動時に、バックアップコピー `backups/xexam-schema9-<date-time>.db` を 1 つ作ったあとで、スキーマ 9 から**スキーマ 10** へ一度だけ移行します。追加のみの手順で、何も埋め戻しません。

- `users`：`can_download_banks`（INTEGER NOT NULL、既定 `0`。`1` = 一般ユーザーが、見られる問題集をダウンロードできる。管理者は保存された値に関係なく常にダウンロードできます）。既存の行はすべて `0` です。
- ほかに変わるものはありません。

ログの行は `system.migrate`、`{"from": 9, "to": 10}` です（より古いスキーマからの移行でも 1 行）。v1.5 のバックエンドはスキーマ 10 のファイルをそのまま開けます（新しい列は無視されます）。戻すときに復元は不要です。

### 6.17 スキーマ v11（v2.0）

メインのデータベースは、v2.0 のバックエンドを初めて起動したときに、バックアップのコピー `backups/xexam-schema10-<日時>.db` を取ってから、スキーマ 10 から**スキーマ 11** へ 1 回だけ移ります（もっと古いスキーマからは、その古いスキーマのバックアップ 1 つだけを取って、そのまま 11 まで進みます）。列、名前、型、値は変わらず、アプリの見た目も変わりません。この段階は整合性のためのものです。サーバーが待ち受けを始める前に、1 つの `BEGIN IMMEDIATE` トランザクションの中で実行され、`foreign_keys` はトランザクションの外でオフにされます（ガードがどんな場合も、エラーのときもオンに戻し、戻せなければ起動に失敗します）。バックアップができるまでは何も書き込みません。

1. **孤児**を数え、決まったルールで片付けます（下の表）。
2. **旧テーブル**：`stats` と `settings` を削除します（その行は v0.6 で最初の管理者にコピー済みで、スキーマ 3 より古いファイルでは同じトランザクションの少し前にコピーされます）。行数はログに出ます。
3. **`users.uid`**：ユニークインデックス `idx_users_uid ON users(uid) WHERE uid <> ''` を作ります（重複の場合は後述）。
4. **9 つのテーブルを作り直します**。順番は `banks`、`questions`、`imports`、`attempts`、`attempt_items`、`sessions`、`user_stats`、`user_settings`、`user_banks` で、それぞれ SQLite の手順に従います：外部キー付きの `new_<テーブル>` を作り、列を明示してすべての行をコピーし、古いテーブルを削除し、名前を付け替え、AUTOINCREMENT のカウンタ（`sqlite_sequence`）を戻し（id は再利用されません。`meta.banks_known` と記録の id はそれに頼っています）、インデックスを作ります（新しい 2 つも含みます）。定義にない列があればアップグレードは止まります（黙って捨てることはありません）。すべてのテーブルの行数を前後で比べ、違えばアップグレードは止まります。
5. ファイル全体に **`PRAGMA foreign_key_check`** を実行します。1 行でも出れば止まります。
6. アクティビティの行 `system.migrate` を 1 つ書き（`{"from":10,"to":11}`。行を削除したときは `"orphansRemoved"` も付きます）、`meta.schema` を `11` にします。

どこで止まっても、トランザクション全体がロールバックされます：ファイルはスキーマ 10 とその内容のまま、バックアップは残り、次の起動でもう一度試します（新しいバックアップも書きます）。*（v3.5）* その起動も失敗したときは、同じスキーマの完全なコピーが前からあれば、今回のコピーを削除します。そのため、再起動を繰り返すコンテナでも、残るコピーは 1 つです。書き終わらなかったコピーも削除します。再試行が成功したあとは、最初のコピーと再試行のコピーの両方が残ります。ai-service も AI データベースのコピーに同じことをします。ログには `cannot open database: the database upgrade stopped (<理由>). Nothing was changed; a copy is kept at <パス>.` と出ます（v3.8 からは、このステップだけでなく、どのステップのエラーでも）。成功したときは `Upgraded the database to schema 11. A copy of the previous version was saved first: <パス> (restore it if you ever go back to an older version).` と出ます。

**孤児のルール。** 削除された行はすべてバックアップに残っています。

| 関係 | ルール | ログの行 |
|---|---|---|
| `attempts.user_id` があるのにユーザーがいない | その記録の `attempt_items`、続いて記録を削除 | `Removed <n> orphaned rows of attempts.user_id (copy in the backup).` |
| `attempt_items.attempt_id` があるのに記録がない | 削除 | `Removed <n> orphaned rows of attempt_items.attempt_id (copy in the backup).`（上の行で削除した記録の項目も数えます） |
| `sessions`、`user_stats`、`user_settings`：ユーザーがいない | 削除 | `Removed <n> orphaned rows of sessions.user_id (copy in the backup).`。`user_stats.user_id`、`user_settings.user_id` も同様 |
| `user_banks`：ユーザーまたは問題集がない | 削除（6.6 の確認と同じルール） | `Removed <n> orphaned rows of user_banks (copy in the backup).` |
| `banks.owner_id` があるのにユーザーがいない | NULL にして、最初の管理者のものにする（管理者がいなければ NULL のまま。あとで 6.6 の確認が扱う） | `Gave <n> banks whose owner no longer exists to the first administrator.` |
| `questions.bank_id`、`imports.bank_id` があるのに問題集がない | NULL にする（内容は残す）。6.6 の確認がレガシー問題集に結び付ける | `Detached <n> questions from a missing bank; they are kept in the legacy bank.`、`Detached <n> import records from a missing bank; they are kept in the legacy bank.` |

許されている NULL（`attempts.user_id`、`questions.bank_id`、`imports.bank_id`、`banks.owner_id`）はそのままです。行が残っていた旧テーブルについては `Removed the unused legacy table <stats|settings> (<n> rows, already copied to the first administrator in v0.6; copy in the backup).` と出ます。空のもの（新しいファイルには両方あります）は行を出さずに削除されます。

**識別用のスタンプの重複。** 2 人のユーザーが同じ空でない `uid` を持っている場合（手で編集したか、ファイルをコピーしたときだけ起こります）、アップグレードは成功しますが、`idx_users_uid` は作られず、`uid` は 1 つも変更されず（新しいスタンプにすると、AI サービスがそのユーザーの AI データを破棄してしまうため。8.3）、ログに `Warning: <n> user identity stamps are shared by more than one user; the unique index on users.uid was not created. Fix the duplicates (see database.md) and restart.` と出ます。直すには、バックエンドを止めてボリュームをコピーし、`sqlite3 xexam.db "SELECT uid, group_concat(username) FROM users WHERE uid <> '' GROUP BY uid HAVING COUNT(*) > 1"` で一覧を出し、新しい識別を与えたいユーザーごとに `UPDATE users SET uid = '' WHERE id = <id>;` を実行します（スタンプが変わるので、そのユーザーの AI データは破棄されます）。次の起動で空の `uid` に新しいランダムなスタンプが付き（6.6）、その次の起動でインデックスが作られます。

**ディスクと時間。** **データベースの約 2 倍**の空きを確保してください（バックアップと、作り直したテーブルとそのログの分）。大きなデータベースでは最初の起動に時間がかかります。大半は `attempt_items` で、すべての行を 1 回コピーするためです。サーバーが待ち受けを始めるのはそのあとです。

テストは `backend/tests/v20_db.rs`（古いすべてのスキーマ、孤児、AUTOINCREMENT の値、スタンプの重複、何も変えずに終わる失敗した作り直し、強制される外部キー、ロールバックへの耐性、新しいファイル）と、`tests/integration/migrate_check.py` のステップ O です。

### 6.18 v1.9 に戻す

**メインのデータベースは復元不要**です。v1.9 のバックエンドはスキーマ 11 のファイルをそのまま開きます（新しいスキーマを現在のものとして扱います）。外部キーは強制されるようになりますが、v1.9 の削除処理は以前から子の行を先に削除しています。起動時に v1 の `SCHEMA` を実行するので空の `stats` テーブルが作り直されますが、v2.0 は次の起動でそれを再び削除します（行が入っていれば残し、警告を出します。6.6）。`backups/xexam-schema10-….db` を復元することもできますが、それ以降に書かれたものはすべて失われます。これが**必要なのは v1.9 より古いバージョンに戻す場合だけ**です。

**AI のデータベースは別です**：v1.9 の ai-service はスキーマ 10 を拒否するので、戻すには AI のバックアップ `backups/xexam-ai-schema9-<日時>.db` を復元し（8.4 節、[migration.md](migration.md)）、アップグレード後に書かれた設定、チャット、メモリー、利用状況の行をすべて失います。

### 6.19 スキーマ v12（v2.6）

メインのデータベースは、v2.6 のバックエンドの最初の起動時に 1 回だけ、バックアップのコピー `backups/xexam-schema11-<日時>.db` を 1 つ作ってから、スキーマ 11 から **スキーマ 12** に上がります（それより古いスキーマからは、その古いスキーマのバックアップ 1 つで直接 12 に上がり、6.17 の v11 の手順が同じトランザクションの中で先に実行されます）。この手順は追加だけです：

- **`users.display_name TEXT`**（NULL 可、既定値なし）：ユーザーが選んだ **ユーザー名** で、他の全員に表示される名前です（ランキング、あいさつ、上部バー、メニュー）。`NULL` = まだ選んでいない。空文字列は保存しません。既存のユーザーはすべて `NULL` になり、次のログインで名前を求められます。それまでそのアカウントは設定を終えることしかできません（[api.md](api.md) の 3 節）。`users.username` は **ログイン ID** のままです（v2.6 から、画面で作るすべてのアカウントではメールアドレス。既存のログイン ID は書き換えません）。
- **`idx_users_display_name`**：`CREATE UNIQUE INDEX … ON users(display_name COLLATE NOCASE) WHERE display_name IS NOT NULL`。設定された名前は、ASCII の英字の大文字・小文字を区別せずに一意です（SQLite の `NOCASE` は A–Z だけをそろえ、他の文字体系はそのまま比べます）。インデックスに加えて、コードは書き込みのトランザクションの中で、新しい表示名が他のユーザーのログイン ID でないこと、新しいログイン ID が他のユーザーの表示名でないことを確かめるので、両者がぶつかることはありません。

この列を書くのは `POST /api/auth/name` と `POST /api/auth/password`（パスワードと一緒に、1 つのトランザクションで）だけで、管理者は書きません。文字列は整えてから保存します（前後の空白を除き、連続する空白を 1 つにし、1〜20 文字、`@`、制御文字、見えない書式文字なし）。ログの行は `{"from": 11, "to": 12}` の `system.migrate` です（1 行。古いスキーマから上げる場合も `"to": 12`。ファイルにデータがあるときだけ）。ログには `Upgraded the database to schema 12. A copy of the previous version was saved first: <path> …` と出ます。他のアップグレードと同じく 1 つのトランザクションで実行され、予期しないことがあれば、バックアップを書いた状態でファイルはスキーマ 11 のまま残ります。

テストは `backend/tests/v26_display_name.rs`（規則、大文字・小文字を区別しない一意性、ログイン ID と名前の排他、設定のゲート、スキーマ 11 のファイルのアップグレード）と `backend/tests/v20_db.rs`（古いすべてのスキーマが 12 で終わること）です。

### 6.20 v2.5 に戻す

v2.5 のバックエンドはスキーマ 12 のファイルをそのまま開きます：新しいスキーマを現在のものとして扱い、`users.display_name` は読まず、新しいインデックスにも触れません（自分で挿入する行ではこの列は `NULL` になります）。したがって戻すときに **復元は要りません**：イメージのタグを変えて起動するだけです。その間に v2.5 で作ったアカウントにはユーザー名がなく、再び v2.6 を動かしたときに名前を求められます。`backups/xexam-schema11-….db` を復元しても戻せて、アップグレード前の状態をそのまま取り戻せますが、それ以降に書かれたもの（記録、アカウント、ユーザー名）はすべて失われます。

### 6.21 スキーマ v13（v3.1）

メインのデータベースは、v3.1 のバックエンドの最初の起動で一度だけ、バックアップのコピー `backups/xexam-schema12-<日時>.db` を作ったあと、スキーマ 12 から**スキーマ 13**に上がります（データのないファイルにはバックアップを作りません。もっと古いスキーマからは、その古いスキーマのバックアップ 1 つだけでスキーマ 13 へ直接上がり、それまでのステップが同じトランザクションの中で先に実行されます）。このステップは追加だけで、1 つのトランザクションの中で次の順に実行されます。

1. テーブル `bank_categories`。
2. 列 `banks.category_id`（`bank_categories(id)` への外部キー。NULL は未分類）と `banks.sort`（既定 0 ＝ まだ未配置）、インデックス `idx_banks_category (category_id, sort)`。
3. テーブル `devices`（`(user_id, cookie_hash)` が一意）、列 `sessions.device_id`（`devices(id)` への外部キー、NULL 可）、インデックス `idx_sessions_device`。
4. テーブル `push_subscriptions`、`saved_sessions`、`push_outbox` とそのインデックス（`idx_saved_sessions_device`、`idx_push_outbox_sub`、部分インデックス `idx_push_outbox_due ON push_outbox(next_at) WHERE state IN ('queued', 'leased')`）。
5. インデックス `idx_questions_sheet` を削除します。`bank_id` なしで `sheet` を絞り込むクエリはなく、`idx_questions_layout (bank_id, sheet, active, seq)` がシートの絞り込みをすべて受け持つからです。
6. `meta.schema` が `13` になります。
7. インデックスが 6 つ加わります：`idx_activity_refused ON activity_log(result, last_ts) WHERE action = 'auth.signin'`（拒否されたログインを 90 日後に 1 時間ごとに削除）、`idx_saved_sessions_remind ON saved_sessions(remind_at) WHERE remind_at IS NOT NULL`（練習のリマインダーの確認）、`idx_activity_action_ts ON activity_log(action, ts)`（操作履歴のまとめの検索）、`idx_devices_cookie ON devices(cookie_hash)`（ブラウザの他ユーザーの購読の削除）、`idx_push_outbox_done ON push_outbox(done_at) WHERE done_at IS NOT NULL`（完了した送信キューの行を 1 時間ごとに削除）、そして v3.3 から `idx_questions_bank_of ON questions(id, bank_id, active, seq)`。「問題の ID → 問題集・有効かどうか」を調べるすべての検索のためのカバリングインデックスで、これらのクエリは大きな `data` 列を読みません：`GET /api/progress` で、ユーザーの統計にある問題がどの問題集のものか（結果を保存するたびにも使います。v3.8 からは自分の統計だけを調べます。それまではすべての問題の ID を読んでいました）、`GET /api/banks` の学習済みの数、ホームのよく間違える問題、結果を保存するときの各問題の問題集、記録の間違えた問題（1 行の検索と管理者の学習済みの数は `INDEXED BY` でインデックスを指定し、クエリプランナーが遅いプランを選ばないようにしています）。`push.enabled` がオフの間は新しい購読を受け付けず（`push.off`）、リマインダーの確認もリマインダーを進めません。すでにスキーマ 13 のデータベースは、足りないものを次の起動で受け取ります（スキーマの変更はありません）。v3.4 からは、同じ起動時の確認でスキーマ 8 の `activity_log` の足りないインデックスも追加します（6.6）。

行は変わりません。どの問題集も `category_id` は NULL、`sort` は 0、どのセッションも `device_id` は NULL になります。スキーマ 13 のファイルを開くたびに、起動時の確認が、v1.9 のバイナリが作り直していた `idx_questions_sheet` を再び削除します。最新のファイルはバイト単位で同じままです（テスト済み）。ログの行は `system.migrate` で `{"from": 12, "to": 13}` です（1 行。ストアの時計の時刻で書かれ、ファイルにデータがあったときだけ。古いスキーマからの場合も `"to": 13`）。ログには `Upgraded the database to schema 13. A copy of the previous version was saved first: <パス> …` と出ます。ほかのアップグレードと同じく 1 つのトランザクションで実行され、想定外のことがあればファイルはスキーマ 12 のままバックアップだけが残ります。新しい設定のキー `push` と `tz`、`meta` の印には移行は要りません（4.14 節、4.15 節）。

テスト：`backend/tests/v31_migrate.rs`（新規のスキーマ 13 のファイルと、スキーマ 12 から上げたファイルが、保存された SQL まで同じであること。バックアップとログの行。2 回目に開いてもバイト単位で同じであること。新しいスキーマ番号のファイルがそのまま開くこと。削除したインデックスが再び削除されること。シートのクエリのプラン。4.16 の削除の順序）、`backend/tests/db_golden.rs`（スキーマのオブジェクトの一覧。スキーマ 16 からは 70 個）、`backend/tests/v33_db.rs`（v3.3：クエリプランが `idx_questions_bank_of` をカバリングインデックスとして使うこと、それがない 13 のファイルが次に開いたときに受け取ること、ランキングのキャッシュがすべての書き込みに追従すること、`PRAGMA cache_size`）、`backend/tests/v34_activity_heal.rs`（v3.4：`idx_activity_prune` のないスキーマ 13 のファイルがそれを取り戻して保存期間の処理が動くこと、追加するインデックスがそれぞれ単独でも戻ること、インデックスがない間も保存期間の処理が動くこと、最新のファイルには書き込まないこと、追加の一覧がスキーマ 8 のスクリプトと一致すること）、`backend/tests/v20_db.rs`（すべての古いスキーマが現在のスキーマになること、外部キーはスキーマ 16 から 19 個）、`tests/integration/migrate_check.py`（CI での、すべての古い形からのアップグレード）。

### 6.22 v3.0 に戻す

v3.0 のバックエンドはスキーマ 13 のファイルをそのまま開けます。新しいスキーマを現行として扱い、新しいテーブルと列を無視し（挿入では既定値のままで、作るセッションの `device_id` は NULL）、分類のない問題集を作り、設定のキー `push` と `tz` は無視します。そのため、戻すのに**復元は要りません**。イメージのタグを変えて起動するだけです。

そのあとで失敗するのは、`devices`、`push_subscriptions`、`saved_sessions` に行があるユーザーの削除です。v3.0 はそれらのテーブルを知らないので先に削除せず、外部キーが拒否します（`FOREIGN KEY constraint failed`。トランザクションはロールバックされ、何も失われません）。次を一度実行してから（バックエンドを止めるか、動いたまま `sqlite3` で）、もう一度削除してください。

```sql
DELETE FROM push_outbox; DELETE FROM push_subscriptions; DELETE FROM saved_sessions;
UPDATE sessions SET device_id = NULL; DELETE FROM devices;
```

`backups/xexam-schema12-….db` を復元しても構いません。アップグレード直前の状態そのものに戻りますが、それ以降に書き込まれたものはすべて失われます。もう一度 v3.1 にするのは普通に開くだけです（ファイルはすでにスキーマ 13）。端末は次のリクエストでまた登録され、スマートフォンは次にアプリを開いたときにまた購読します。AI のデータベースには何も影響しません。

### 6.23 スキーマ v14（v3.7）

メインのデータベースは、v3.7 のバックエンドの最初の起動で一度だけ、バックアップのコピー `backups/xexam-schema13-<日時>.db` を作ったあと、スキーマ 13 から**スキーマ 14**に上がります（データのないファイルにはバックアップを作りません。もっと古いスキーマからは、その古いスキーマのバックアップ 1 つだけを作り、それまでのステップが同じトランザクションの中で先に実行されます）。このステップは、テーブル `bank_figures`（3.1 節）を作り、`meta.schema` を `14` にします。行は変わりません。図は、図のあるワークブックを次にインポートしたときに入ります。ログの行 `system.migrate` は `{"from": 13, "to": 14}` で、ログには `Upgraded the database to schema 14. A copy of the previous version was saved first: <パス> …` と出ます。

テスト：`backend/tests/v37_pictures.rs`（スキーマ 13 と 12 のファイルがバックアップ 1 つで上がること。もう一度開いても図が残ること。v3.6 の文で問題集を削除すると図も消えること。どの図が残り、どの図が消えるか）、`backend/tests/db_golden.rs`、`backend/tests/v20_db.rs`、`tests/integration/migrate_check.py`（CI での、すべての古い形からのアップグレード）。

### 6.24 v3.6 に戻す

v3.6 のバックエンドはスキーマ 14 のファイルをそのまま開けます。新しいテーブルとキー `figures` は無視し、問題を図なしで表示します。そのため、戻すのに**復元は要りません**。イメージのタグを変えて起動するだけです。

- v3.6 で問題集を削除すると、その図も消えます。
- v3.6 でインポートすると、そのファイルの問題は図なしで保存されます。v3.7 に戻ったら、ワークブックをもう一度インポートしてください。そのとき、使われなくなった図も削除されます。
- v3.6 が受け付けるワークブックは 20 MB までです。

`backups/xexam-schema13-….db` を復元しても構いません。アップグレード直前の状態そのものに戻りますが、それ以降に書き込まれたものはすべて失われます。

### 6.25 スキーマ v15（v3.8）

メインのデータベースは、v3.8 のバックエンドの最初の起動で 1 度だけ、スキーマ 14 から**スキーマ 15** に移ります。その前にバックアップのコピー `backups/xexam-schema14-<日時>.db` を 1 つ書き出します（データのないファイルにはバックアップを作りません。さらに古いスキーマからは、その古いスキーマのバックアップが 1 つでき、前のステップを同じトランザクションの中で先に実行します）。このステップは追加だけです。

1. **`saved_sessions` の 4 つの列**（4.13 節）：`rev INTEGER NOT NULL DEFAULT 0 CHECK (rev >= 0)`、`state TEXT`、`ended TEXT CHECK (ended IS NULL OR ended IN ('finished', 'discarded'))`、`ended_at INTEGER`。すでにある行はそのままで、状態のないマーカーです。v3.7 で始めた試験や練習の回答は、始めたブラウザーにまだあります。次にそこで Xexam を開くと、そのブラウザーが送ります。
2. **インデックス `idx_saved_sessions_open`**（`saved_sessions(user_id, session_key, rev) WHERE state IS NOT NULL AND ended IS NULL`）：開いているページがどれも定期的に問い合わせるダイジェストを、行を読まずにここから求めます。
3. **読み取りを速くするインデックス 5 つ。** `idx_questions_bank` は `(bank_id, active, seq)` として作り直すので、問題集の問題が並べ替えなしに順番どおりに出てきます。名前は同じです。新しいのは `idx_user_stats_totals (user_id, attempts, correct)`（ランキングと問題集の一覧の合計）と、`activity_log` の小さな 3 つです：`idx_activity_placeless`（アドレスはあるが所在地のない行）、`idx_activity_anon`（絞り込み「未ログイン」）、`idx_activity_fail`（絞り込み「失敗」）。
4. `meta.schema` が `15` になります。

ログの行 `system.migrate` は `{"from": 14, "to": 15}` となり、ログには `Upgraded the database to schema 15. A copy of the previous version was saved first: <パス> …` と出ます。

テスト：`backend/tests/v38_db.rs`（スキーマ 14、13、12 のファイルが新規のファイルと同じになること、バックアップは 1 つ、マーカーは残ること、v3.7 のバイナリがこのファイルに書くもの、定期的に問い合わせるダイジェストがインデックスだけを読むこと、バックアップのコマンド、途中で止まったコピー、`-wal` ファイルの大きさ）、`backend/tests/v38_saved_sync.rs`（2 台の端末のセッション）、`backend/tests/db_golden.rs`、`backend/tests/v20_db.rs`、`tests/integration/migrate_check.py` のステップ P。

### 6.26 v3.7 に戻すとき

**メインのデータベースは、復元も SQL も要りません。** v3.7 のバックエンドはスキーマ 15 のファイルをそのまま開き、新しい列とインデックスを無視します。v3.7 自身が書く行には既定値が入ります。v3.7 が動いている間、未完了の試験や練習は以前のとおりそのブラウザーにだけあり、v3.7 は自分の規則で `saved_sessions` を片付けます：提出または破棄したセッションの行、削除された端末の行、そして最後の保存から 14 日たったすべての行です。ブラウザーがまだコピーを持っている限り、これで失われるものはありません。v3.8 に戻った後、v3.7 で破棄したセッションが、別のブラウザーからもう一度現れることがあります。そのときはもう一度破棄してください。

**AI のデータベースは、2 つの方法のどちらかが必要です。** v3.7 の ai-service がスキーマ 12 を拒否するためです：コピーを復元するか、新しい 1 つの列を取り除きます（8.2l 節）。どちらも [migration.md](migration.md) に書いてあります。

`backups/xexam-schema14-….db` を復元しても構いません。アップグレード直前の状態そのものに戻りますが、それ以降に書き込まれたものはすべて失われます。

### 6.27 スキーマ v16（v3.9）

メインのデータベースは、v3.9 のバックエンドの最初の起動で 1 度だけ、スキーマ 15 から**スキーマ 16** に移ります。その前にバックアップのコピー `backups/xexam-schema15-<日時>.db` を 1 つ書き出します（データのないファイルにはバックアップを作りません。さらに古いスキーマからは、その古いスキーマのバックアップが 1 つでき、前のステップを同じトランザクションの中で先に実行します）。このステップは、ユーザーと日ごとに 1 行を持つテーブル `study_days` を加え、今ある学習記録から埋めます。保存した記録は、その時刻の日に 1 回だけ数えます。記録がもう保存されていなくても、行は残ります。ログの行 `system.migrate` は `{"from": 15, "to": 16}` となり、ログには `Upgraded the database to schema 16. A copy of the previous version was saved first: <パス> …` と出ます。

アップグレードの前に記録が消えていた日は、取り戻せません。

テスト：`backend/tests/v39_days.rs`（埋めた日、アップグレードしたファイルが新規のファイルと同じになること、v3.8 のバイナリがこのファイルに対して行うこと、保存、削除、問題集やシートの削除、応答に入る日）、`backend/tests/db_golden.rs`、`backend/tests/v20_db.rs`、`tests/integration/migrate_check.py`。

### 6.28 v3.8 に戻すとき

v3.8 のバックエンドはスキーマ 16 のファイルをそのまま開き、このテーブルを無視するので、**復元は要りません**。v3.8 が保存した記録の日は、次に v3.9 が起動したときに加えられます。v3.8 ですべての記録を統計と一緒に削除しても、学習した日は消えません。

`backups/xexam-schema15-….db` を復元しても構いません。アップグレード直前の状態そのものに戻りますが、それ以降に書き込まれたものはすべて失われます。

## 7. 旧 `progress.json`

さらに古いバージョンでは、成績を `progress.json` に保存していました。旧 Python 版と同じく、**起動のたびに**データディレクトリにそのファイルがあるかを確認します。ファイルがあり、かつデータベースにまだ学習記録がなく、移行も行われていない場合に、それをデータベースへ（最初の管理者の記録として）移行します。`meta` の `legacy_migrated` マークによって移行は一度だけになり、すでにある学習記録が上書きされることはありません。
そのため、「まず一度起動してデータボリュームを作成する → `progress.json` をボリュームに置く → 再起動する」という手順が有効です。形式が正しくないファイルは無視され、ログに理由が書かれ、手動で `xexam-backend migrate-progress` を実行できることも案内されます。プログラムが起動できなくなることはありません。
（`tests/integration/migrate_check.py` が、合成データでこれらのケースを、WAL モードと `XEXAM_SQLITE_JOURNAL=delete` の両方で検証しています。）

Docker では、一時的なコンテナを使ってファイルをボリュームに入れます（コマンドは bash でも PowerShell でも動きます）。

```bash
docker compose stop
docker run --rm -v xexam_backend_data:/data -v "${PWD}:/src:ro" alpine sh -c "cp /src/progress.json /data/progress.json && chown 10001:10001 /data/progress.json"
docker compose start
```

ここでは `docker cp` を使っていません。`docker cp` は既定で root として書き込み、コンテナ内のバックエンドは uid 10001 で動いているので、そのファイルを読み取れない場合があります。再起動の後、ログには `Migrated the old study records into the database` と出ます（`docker compose logs backend`）。

> ⚠️ v0.1 からアップグレードする場合：データベースファイルの名前が変わり、新しいバージョンは `xexam.db` だけを読み込みます。データディレクトリに別の `.db` ファイルがあって `xexam.db` がない場合は、起動ログでお知らせします。そのファイルを `xexam.db` に名前変更してから起動してください（古いファイルは削除も読み取りもされません）。

## 8. AI のデータベース（`xexam-ai.db`、v0.8。v3.8 からスキーマ 12）

ai-service は、AI のものをすべて **専用の** SQLite データベースに保存します。このデータベースを開いて移行するのは ai-service だけです。バックエンドはこれを決して読まず、ai-service も `xexam.db` を決して開きません（データの境界。[architecture.md](architecture.md) の 5 節）。

| 実行方法 | 場所 |
|---|---|
| Docker（推奨） | 名前付きボリューム `xexam_ai_data`。`xexam-ai-service` コンテナの `/data` にマウントします（ディレクトリのモード 0700）：`/data/xexam-ai.db`、動作中はその `-wal` / `-shm` のファイル、キーファイル `/data/secret.key` |
| Docker なし | ディレクトリ `XEXAM_AI_DATA`（既定 `./data-ai`） |

### 8.1 接続の設定

メインのデータベースと同じです：`busy_timeout` 5000 ms、`foreign_keys=ON`（ここではスキーマが実際に外部キーを使います。下を参照）、`synchronous=FULL`、WAL モード（`XEXAM_AI_SQLITE_JOURNAL=delete` でロールバックジャーナルのまま。規則は 2.1 節と同じ）、それに加えて **`secure_delete=ON`** と、v3.3 からは 16 MiB のページキャッシュ（`cache_size=-16384`、SQLite の既定は 2 MiB）。接続は 1 つでミューテックスの後ろに置き、書き込みはどれも `BEGIN IMMEDIATE … COMMIT` で行い、ロックは `.await` をまたぎません。起動時のログには `AI database: /data/xexam-ai.db (journal: wal)` と出ます。

### 8.2 AI データベースのテーブル（スキーマ 12）

19 個のテーブルを 3 つの図にしました。すべての列を保存されているとおりに示します（第 3 節と同じ規則：`PK`、`FK`、`UK`。実線は外部キー、点線は外部キーのないソフトな参照です）。AI データベースの外部キーは 9.2 に挙げたとおり `CASCADE` と `SET NULL` を使います。AI データベース全体の関係を 1 枚にしたものは 9.2 にあります。

**チャットと学習**（識別、会話、メモリ、最新の学習評価、共有された回答）

```mermaid
erDiagram
    users {
        INTEGER id PK "メインのデータベースの users.id"
        TEXT stamp "メインのデータベースの users.uid"
        TEXT username "最後に分かったもの"
        INTEGER first_seen_at "unix 秒"
        INTEGER last_seen_at "unix 秒"
        INTEGER function_enabled "1 = 有効、0 = 一時停止（v2）"
        INTEGER free_mode "フリーモード：0 オフ、1 管理者でオン、2 一般ユーザーに与えたもの（v2、2 は v3.6 から）"
        INTEGER features_off
    }
    chats {
        INTEGER id PK "自動採番"
        INTEGER user_id FK "users.id、ON DELETE CASCADE"
        TEXT title "最初のメッセージの冒頭、最大 60（学習用のチャット：その開始時刻）"
        INTEGER created_at "unix 秒"
        INTEGER updated_at "最後のメッセージ、保存期間はここから数える"
        TEXT kind "chat · practice · exam · summary（v3）"
        TEXT ref "セッションのキー、または記録では rID@時刻（chat では NULL）（v3）"
        INTEGER record_id "メインのアプリの記録。表示専用（v3）"
        INTEGER leaf_id
        INTEGER pick_conn
        TEXT pick_model
        TEXT pick_effort
    }
    messages {
        INTEGER id PK "自動採番"
        INTEGER chat_id FK "chats.id、ON DELETE CASCADE"
        TEXT role "user · assistant"
        TEXT content "文章"
        TEXT status "streaming · done · stopped · error"
        TEXT error_code "status = error のときの ai.* のコード"
        INTEGER truncated "1 = モデルの長さの上限"
        TEXT model "assistant のメッセージ"
        INTEGER created_at "unix 秒"
        INTEGER finished_at "unix 秒"
        INTEGER free "1 = フリーモードで書かれた（v2）"
        TEXT kind "chat · hint · explain · summary（v3）"
        TEXT question_id "hint / explain のとき。それ以外は NULL（v3）"
        INTEGER question_no "ユーザーに見えていた番号（v3）"
        TEXT source "practice · result（v3）"
        TEXT lang "返信の言語：en · zh-CN · ja（v3）"
        INTEGER sample_used "summary：送った間違いの数（v3）"
        INTEGER sample_usable "summary：まだ使える間違いの数（v3）"
        INTEGER sample_wrong "summary：記録にある間違いの数（v3）"
        INTEGER parent_id
        TEXT connection
        TEXT reasoning "AI チャットの回答：モデルの思考。前後の空白を除き最大 32 KiB、NULL = なし（v7）"
        INTEGER reasoning_ms "最初の推論から最初の回答テキストまでのミリ秒、NULL = なし（v7）"
        INTEGER reasoning_truncated "1 = 上限で切った（v7）"
        TEXT answer_key "解説の回答：書いた時点の正解、JSON の配列。ほかは NULL（v12）"
    }
    memories {
        INTEGER id PK "自動採番"
        INTEGER user_id FK "users.id、ON DELETE CASCADE"
        TEXT content "1-250000 推定トークン（上限：memoryTokens）。v1.1 以降、この列は最大 2000000 文字（表は 1 回作り直し）"
        TEXT source "manual · chat"
        INTEGER created_at "unix 秒"
        INTEGER updated_at "unix 秒"
    }
    assess_latest {
        INTEGER user_id PK,FK
        TEXT content
        TEXT lang
        TEXT model
        TEXT latest_at
        INTEGER records
        INTEGER answered
        TEXT day
        INTEGER created_at
        INTEGER runs
    }
    study_shared {
        INTEGER id PK
        TEXT question_id
        TEXT content_hash
        TEXT kind
        TEXT lang
        TEXT content
        TEXT model
        TEXT connection
        INTEGER tokens_in
        INTEGER tokens_out
        INTEGER gen
        INTEGER hits
        INTEGER created_at
        INTEGER updated_at
        INTEGER last_hit_at
    }
    users ||--o{ chats : "user_id"
    users ||--o| assess_latest : "user_id"
    users ||--o{ memories : "user_id"
    chats ||--o{ messages : "chat_id"
    messages |o..o{ messages : "parent_id (ソフトな参照、外部キーなし)"
    chats |o..o| messages : "leaf_id (ソフトな参照、外部キーなし)"
    connections |o..o{ chats : "pick_conn (ソフトな参照、外部キーなし)"
```

**接続とモデル**（接続、封印された鍵、モデルのプールとスロット、1 行だけのテーブル：設定、上限、位置情報の照会）

```mermaid
erDiagram
    connections {
        INTEGER id PK
        TEXT name UK
        TEXT provider
        TEXT base_url
        TEXT format
        TEXT gateway_auth
        TEXT status
        TEXT error_code
        INTEGER lists_models
        INTEGER tested_at
        INTEGER rev
        INTEGER sort
        INTEGER created_at
        INTEGER updated_at
        TEXT updated_by
        INTEGER responses
        INTEGER enabled
        TEXT effort_family
    }
    connection_secrets {
        INTEGER connection_id PK,FK
        TEXT name PK
        TEXT key_id
        BLOB nonce
        BLOB ciphertext
        TEXT hint
        INTEGER rev
        INTEGER aad_ver
        INTEGER updated_at
    }
    models {
        INTEGER id PK
        INTEGER connection_id FK
        TEXT model
        INTEGER manual
        TEXT status
        TEXT error_code
        INTEGER usage_option
        INTEGER max_tokens
        INTEGER context
        INTEGER latency_ms
        INTEGER tested_at
    }
    model_slots {
        TEXT slot PK
        INTEGER model_id FK
        INTEGER updated_at
        TEXT updated_by
        TEXT effort
    }
    settings {
        INTEGER id PK "常に 1"
        INTEGER enabled "AI+ 機能のスイッチ"
        INTEGER retention_days "1-3650、既定 90"
        INTEGER updated_at "UNIX 秒"
        TEXT updated_by "管理者のユーザー名"
        INTEGER features_off "全体の機能スイッチのビット"
    }
    limits {
        INTEGER id PK "常に 1"
        INTEGER per_user_running "1-4、既定 1"
        INTEGER global_running "1-64、既定 16"
        INTEGER chats_per_user "10-100000、既定 1000"
        INTEGER messages_per_chat "20-5000、既定 400"
        INTEGER memories_per_user "1-1000、既定 50"
        INTEGER updated_at "unix 秒"
        TEXT updated_by "ユーザー名"
        INTEGER calls_per_minute "1-100、既定 5（v1.0）"
        INTEGER calls_per_hour "1-2000、既定 20（v1.0）"
        INTEGER calls_per_day "1-20000、既定 100（v1.0）"
        INTEGER gen_per_day
        INTEGER gen_admins_exempt
        INTEGER gen_min_source
        INTEGER gen_min_wrong
        INTEGER gen_bank_single
        INTEGER gen_bank_multi
        INTEGER gen_wrong_single
        INTEGER gen_wrong_multi
        INTEGER gen_max_calls
        INTEGER import_max_calls
        INTEGER recognize_max_calls
        INTEGER gen_unlimited
        INTEGER import_unlimited
        INTEGER gen_running
        INTEGER import_max_mb
        INTEGER reply_max_tokens "1-250000、既定 3000：回答の長さ（トークン数、v1.1）"
        INTEGER gen_call_tokens
        INTEGER memory_tokens "50-250000、既定 1000（v1.1。200 のままだった値は 1000 に、ほかの値は schema 6 への移行時に 1 回だけ 1.5 倍にしました）"
        INTEGER calls_admins_exempt
        INTEGER study_share
        INTEGER study_share_days
        INTEGER gen_max_chunks
        INTEGER summary_max_items
        INTEGER import_file_questions
        INTEGER daily_token_budget
        INTEGER pace_on
        INTEGER pace_rpm
        INTEGER pace_tpm
        INTEGER assess_per_day
        INTEGER assess_admins_exempt
    }
    geo_settings {
        INTEGER id PK
        TEXT preset
        TEXT url_template
        TEXT key_header_name
        TEXT key_header_value
        TEXT map_country
        TEXT map_country_code
        TEXT map_region
        TEXT map_city
        TEXT ok_path
        TEXT ok_value
        TEXT error_path
        TEXT message_path
        TEXT key_id
        BLOB key_nonce
        BLOB key_ciphertext
        TEXT key_hint
        INTEGER tested_at
        INTEGER updated_at
        INTEGER updated_by
    }
    connections ||--o{ connection_secrets : "connection_id"
    connections ||--o{ models : "connection_id"
    models |o--o{ model_slots : "model_id"
```

**ジョブと計測**（生成・インポートのジョブ、モデル呼び出しの利用状況、監査キュー、データベースの印）

```mermaid
erDiagram
    tasks {
        INTEGER id PK "自動採番"
        INTEGER user_id FK "users.id、ON DELETE CASCADE、NULL = インスタンス"
        TEXT kind
        TEXT state "queued · running · done · failed · cancelled"
        TEXT payload
        TEXT result
        TEXT error_code
        INTEGER attempts
        INTEGER run_after
        INTEGER created_at
        INTEGER updated_at
        TEXT job_key UK
        INTEGER goal
        INTEGER made
        TEXT phase
        INTEGER charged
        INTEGER seen
        INTEGER started_at
        INTEGER finished_at
        INTEGER charged_at
    }
    gen_items {
        INTEGER task_id PK,FK
        INTEGER no PK
        INTEGER slot
        TEXT data
        INTEGER at
    }
    gen_calls {
        INTEGER id PK
        INTEGER task_id FK
        INTEGER user_id FK
        TEXT purpose
        INTEGER at
        TEXT day
        TEXT provider
        TEXT model
        INTEGER tokens_in
        INTEGER tokens_out
        INTEGER tokens_cached
        INTEGER latency_ms
        INTEGER first_byte_ms
        TEXT status
        TEXT error_code
        INTEGER asked
        INTEGER accepted
        INTEGER truncated
        INTEGER tokens_cache_write
        INTEGER connection_id
        TEXT connection
    }
    usage {
        INTEGER id PK "自動採番"
        INTEGER user_id FK "users.id、ON DELETE SET NULL"
        INTEGER at "unix 秒"
        TEXT day "YYYY-MM-DD、ローカル"
        TEXT kind "chat · verify · models · memory"
        TEXT provider "openai · anthropic · gateway"
        TEXT model "モデルの一覧では ''"
        INTEGER tokens_in "NULL = 報告なし"
        INTEGER tokens_out "NULL = 報告なし"
        INTEGER latency_ms "リクエストから最後のバイトまで"
        INTEGER first_byte_ms "リクエストから最初の文章まで（チャット）"
        TEXT status "ok · stopped · error"
        TEXT error_code "接頭辞なしの ai.up.* のコード"
        INTEGER tokens_cached "プロンプトキャッシュから提供された入力トークン、NULL = 報告なし（v2）"
        TEXT purpose "hint · explain · summary。NULL = AI チャット、またはチャットのない呼び出し（v3）"
        INTEGER tokens_cache_write
        INTEGER connection_id
        TEXT connection
        INTEGER assess
    }
    audit_outbox {
        INTEGER id PK "自動採番"
        INTEGER at "unix 秒"
        TEXT message "監査の行、内容なし"
    }
    meta {
        TEXT key PK "schema = 12 と 1 回限りのフラグ"
        TEXT value
    }
    users |o--o{ tasks : "user_id"
    tasks ||--o{ gen_items : "task_id"
    tasks |o--o{ gen_calls : "task_id"
    users |o--o{ gen_calls : "user_id"
    users |o--o{ usage : "user_id"
    connections |o..o{ usage : "connection_id (ソフトな参照、外部キーなし)"
    connections |o..o{ gen_calls : "connection_id (ソフトな参照、外部キーなし)"
```

- **`settings`**（1 行）は、AI+ 機能のスイッチ `enabled`、`retention_days`、`features_off`（全体の機能スイッチのビット）と、いつ誰が変更したかを持ちます。秘密も接続も持ちません。それらは `connections` と `connection_secrets` にあります（[security.md](security.md) の 11 節）。封印されたキーの `key_id` は、どの暗号化キーで封印したかを示します。**`limits`**（1 行）は AI 設定の安全上限を持ち、それぞれに範囲の `CHECK` があります。これを変えても AI がオフになることはありません。
- **スキーマ 10（v2.0）で廃止されたもの**：`settings` の単一接続だった頃の列、AI のオン・オフの条件だったフィンガープリント（`verified_at`、`verified_fp`）、テーブル `secrets`、`limits` の長さの 5 列。もう読むものはありません（8.2g 節）。
- **`users`** には、ai-service が見たことのあるユーザーだけが入ります（メインのデータベースの id と識別用のスタンプ、最後に分かった名前）。行が書かれるのは、そのユーザーの最初のチャット、メモ、呼び出しのときで、見ただけでは書かれません。**`function_enabled`**（v2、既定 1）は、AI+ 機能のユーザーごとの **一時停止** です：0 は管理者がそのユーザーを一時停止した（AI 設定の **一時停止**）、1 は有効という意味で、行のないユーザーは有効、管理者が 0 になることはありません。これは AI+ 機能の付与（メインのデータベースの `users.ai_enabled`）とは別です：機能をオフにしてもう一度オンにしても一時停止は解除されず、解除するのは **再開** だけです。0 の id が、ハートビートでバックエンドに報告されるものです（[architecture.md](architecture.md) の 5 節）。**`free_mode`**（v2、既定 0）は AI チャットの **フリーモード** で、チャットではなくユーザーの状態です。切り替えられるのは管理者だけです（AI 設定の **AI+ ユーザー**）。0 = オフ、1 = 管理者アカウントでオン、2 = 管理者が一般ユーザーに与えたもの（v3.6、スキーマの変更なし）。管理者では 0 以外のどの値も有効で、一般ユーザーでは 2 だけが有効なので、元管理者に残った 1 は何も起こしません。
- **`chats`**、**`messages`**、**`memories`** がユーザーの内容です。チャットにはモードがありません：ユーザーのフリーモードがオンの間は、古いものも新しいものも、そのユーザーのどのチャットのどのメッセージにもフリーモードで答えます。どのメッセージにも、書かれたときのモードを記録します（**`messages.free`**、v2、既定 0）。そのため、モードが変わったときに履歴からモデルに伝えられます（[architecture.md](architecture.md) の 5 節）。ユーザーの行を削除すると、そのチャット、メッセージ、メモ、タスクも削除されます（`ON DELETE CASCADE`）。その **`usage`** の行は `user_id` を NULL にして残るので、モデルごと、日ごとの合計は正しいままです。`memories.content` は v1.1 以降、最大 2000000 文字（メモの上限の最大値、250000 トークン）まで入り、現在の上限はサービスが確認します。学習用のメッセージ（下記）は `free = 0` で書かれます。
- **`usage`** には、モデルの呼び出し（チャット、テスト、モデルの一覧、メモの作成、v0.9 からは学習用の回答）ごとに 1 行あり、トークン、時間、状態を持ちますが、内容、キー、アドレスは決して持ちません。**`tokens_cached`**（v2）は、入力トークンのうちプロバイダーがプロンプトキャッシュから提供した分です（AI 設定の使用量の **Cached** 列）。NULL はプロバイダーが報告しなかったことを示します。*（v3.8）* モデルが動き始めた後に呼び出しが止められたり途切れたりして、プロバイダーがトークン数を伝えなかったときは、足りない数を推定するので、この呼び出しも統計と 1 日のトークンの予算に数えられます。**`purpose`**（v3）は、学習機能のモデル呼び出しでは `hint`、`explain`、`summary` のいずれかで、AI チャットとチャットのない呼び出しでは NULL です。使用量の **機能別** の表は、チャットの行をこれでまとめます（AI チャット、ヒント、解説、要約。4 行は 0 でも常にあります。`GET /api/ai/admin/usage` は `byPurpose` として返します）。その行は残します（保存期間なし）。小さな行です。**利用者ごとのリクエスト上限（v1.0）** は、この表を読みます（独自のカウンターは持ちません）：利用者の、直近 1 分・直近 1 時間・サーバーのタイムゾーンの 0:00 以降の呼び出しは、その利用者の `chat` と `memory` の行（どの状態も数えます）に、メモリー上で実行中の呼び出しを足したものです。数えるのに既存の `idx_usage_user` を使い、新しいインデックスもテーブルも加えません。フリーモードの AI チャットの呼び出し（v3.6）には `usage` の行がありません：purpose が `free` の `gen_calls` の行になるので、上限はこれを数えず、使用量の統計は AI チャットとして数えます。
- **`tasks`** には、AI 作成と AI インポートのジョブが入ります（v1.1 から。8.2a 節）。終わったジョブは 30 日後に削除されます。
- **`audit_outbox`** は、管理者による消去の監査の行を、バックエンドがシステムログのために受け取るまで持ちます（[security.md](security.md) の 11 節）。
- インデックス：`idx_chats_user (user_id, updated_at)`、`idx_chats_updated (updated_at)`、`idx_messages_chat (chat_id, id)`、`idx_memories_user (user_id, id)`、`idx_tasks_state (state, run_after)`、`idx_usage_day (day)`、`idx_usage_user (user_id, day)`、`idx_usage_model (model, day)`。v3 からは、部分インデックスが 3 つ加わります：`idx_chats_ref`（`(user_id, kind, ref) WHERE ref IS NOT NULL` の一意インデックス。セッションまたは記録ごとに 1 つのチャットを、走査せずに見つけます）、`idx_messages_study`（`(chat_id, question_id, kind, source, role, id) WHERE question_id IS NOT NULL`。1 つの問題の保存済みのヒントや解説）、`idx_messages_streaming`（`(status) WHERE status = 'streaming'`。起動時の修復）。後のスキーマで次が加わりました。`messages`：`idx_messages_parent (chat_id, parent_id, id)`（返信のバージョン）。`tasks`：`idx_tasks_user (user_id, kind, created_at)`、`idx_tasks_charged (user_id, charged_at) WHERE charged = 1`（1 日の上限）と、一意インデックスの `idx_tasks_job (job_key) WHERE job_key IS NOT NULL`（キーごとに 1 つのジョブ）、`idx_tasks_active (user_id, kind) WHERE state IN ('queued', 'running')`（ユーザーと種類ごとに、動いているジョブは 1 つ）。`gen_calls`：`idx_gen_calls_day (day)`、`idx_gen_calls_task (task_id)`、`idx_gen_calls_user (user_id, day)`。`connections`：`idx_connections_name (name COLLATE NOCASE)`（一意。同じ名前の接続は 2 つ作れません）。`study_shared`：`idx_study_shared_key (question_id, content_hash, kind, lang)`（一意。問題文、種類、言語ごとに共有の回答は 1 つ）、`idx_study_shared_used (COALESCE(last_hit_at, updated_at))`（最も長く使われていないものの削除）、`idx_study_shared_stats (last_hit_at, hits)`（使用状況ページの数字。長い本文を読まずに済みます。v12）。`tests/v09_store.rs` は、保存済みの回答の検索、参照によるチャットの検索、修復の件数の数え上げが、一時的な並べ替えなしにこれらを使うことを `EXPLAIN QUERY PLAN` で確かめています。
- 時刻は unix 秒です。`usage.day` だけが統計のためのローカルの日付です（コンテナのタイムゾーン `TZ` での `YYYY-MM-DD`）。

**学習用のチャットとメッセージ（v0.9）。** AI+ の学習機能は、回答を AI チャットと同じテーブルに書き込むので、同じ規則に従います：ユーザーは AI チャットでそれを読んで削除でき、管理者も読んで削除でき（読み取り専用、監査あり）、保存期間で削除されます。

- **セッションまたは記録ごとに 1 つのチャット。** `chats.kind` は、AI チャットでは `chat`（v0.8 以前のすべてのチャット。列の既定値）、1 回の練習のセッションまたは 1 回の試験のヒントと解説では `practice` または `exam`、1 つの記録の AI まとめでは `summary` です。`chats.ref` がその名前です：練習または試験のセッションのキー（小文字の 16 進数 32 桁）、または要約と、セッションのキーなしで保存された記録（v0.9 より前のすべての記録）のチャットでは `r<recordId>@<記録の時刻>`（例：`r42@2026-11-11 21:58`）。`chat` では NULL です。`idx_chats_ref` が `(user_id, kind, ref)` を一意にするので、1 つのセッションを 2 回尋ねても 2 つのチャットはできません。`chats.record_id` はメインのアプリの記録の id で、表示のためだけに持ち、検索のキーには決して使いません（メインのデータベースを復元した後に記録の id が戻ってくることがあり、要約はその記録より長く残るため）。一度だけ設定し、上書きしません。
- **タイトル。** 学習用のチャットに保存されるタイトルは時刻だけで、AI サービスのコンテナのタイムゾーンでの `YYYY-MM-DD HH:MM` です：練習または試験ではセッションの開始（ブラウザーの時計。検証済み）、開始時刻が分からないときは記録自身の時刻、要約では記録の時刻です。ページが表示言語の接尾辞（英語では `-Practice`、`-Exam`、`-AI summary`。中国語では `-练习`、`-考试`、`-AI总结`。日本語では `-練習`、`-試験`、`-AIまとめ`）を付けるので、タイトルは言語を含めて保存されません。セッションのキーなしで保存された記録（v0.8 以前のすべての記録）には、それを作った練習ページのチャットとは別に、記録の時刻をタイトルとする専用のチャットができます。
- **メッセージ。** 1 回尋ねるごとに、ユーザーのメッセージとアシスタントのメッセージが 1 組ずつ加わり、どちらも同じ `kind` を持ちます：`hint`、`explain`、`summary`（AI チャットでは `chat`）。`question_id`、`question_no`（ユーザーに見えていた番号）、`source`（練習のページでは `practice`、結果のページと記録の詳細のページでは `result`）はヒントと解説で設定され、`lang` は返信の言語（`en`、`zh-CN`、`ja`）です。`sample_used`、`sample_usable`、`sample_wrong` は要約だけで設定されます。ヒントや解説のユーザーのメッセージには、モデルに渡した形の問題（問題文、選択肢、記述。最大 4000 文字）が入り、答えのキー、解説、ユーザー自身の回答は**入りません**。要約のユーザーのメッセージは機械用の 1 行（`[AI summary] <記録の時刻> <種類> <使った数>/<使える数>/<間違いの数>`）で、要約の問題文はプロバイダーへのリクエストの中にだけあり、このファイルには決して入りません。アシスタントのメッセージには AI の文が入ります。v3.8 からの解説には、その時点での問題の答えのキーも入る（`answer_key`：`["B"]` のような記号、または `[0,1,0]` のような、記述ごとの選択肢の番号）ので、後でキーが直されたことをページが伝えられます。**そのため、問題文と AI の文はこのデータベースにコピーされます**：管理者はそれを読めますし、ユーザーの問題集へのアクセスが取り消された後や記録が削除された後も、保存期間または削除でそのチャットが消えるまで残ります。
- **保存済みの回答。** (チャット、問題、種類、source) ごとに最も新しいアシスタントのメッセージが、ページに表示される回答です。失敗した、停止した、または差し止められた再生成は、それ自体が 1 つのメッセージとして保存され、ページは最後の良い回答を注記付きで表示し続けます（`GET /api/ai/study/saved` の `lastGood`）。
- **上限に数えられる。** 練習、試験、記録の要約のそれぞれがチャットなので、学習用のチャットは `chats_per_user` に数えられ（それを超える新しいセッションは 409 `ai.chatLimit` で拒否されます。すでに開いているチャットは動き続けます）、1 回尋ねるごとにメッセージが 2 つ加わるので、`messages_per_chat` が 400 なら 1 つのセッションで 200 回まで尋ねられます：次は、管理者が **安全上限** で上限を上げるまで、409 `ai.messageLimit` を返します。AI チャットで学習用のチャットを削除すると、その分の枠が空きます。

### 8.2a スキーマ v5（v1.1）と容量

AI データベースは、新しい ai-service の最初の起動時に、スキーマ 4 から **スキーマ 6** へ 1 回だけ上がります。その前に `backups/xexam-ai-schema4-<日時>.db` のコピーが作られます。追加されるものは次のとおりです：

- 生成とインポートのジョブの管理（`tasks`、種類 `bank_gen`）：`charged` と `charged_at`。ジョブは、利用枠に計上された日に数えられます（生成は開始時、インポートは確定時）。
- `gen_calls.purpose`：生成の呼び出しと、インポートの呼び出し・認識の呼び出しを区別します（`generate`、`plan`、`import`、`recognise`。タスクのないものは `assess` = やり直した学習状況の評価と、v3.6 からの `free` = フリーモードの AI チャットの呼び出し）。
- `users.features_off`（INTEGER、既定 0）：立っているビットは、そのユーザーの機能がオフであることを示します。6 つの機能は、チャット、ヒント、解説、まとめ、生成、インポートです（v1.3 から、ヒントと解説のビットは常に同じ値です：1 つのスイッチです）。
- 生成とインポートの上限（`gen_max_calls` 15、`import_max_calls` 25、`recognize_max_calls` 20（8〜40）、`gen_call_tokens` 20000、`import_max_mb` 20、`import_max_questions` 50（1〜50））。v1.0 の上限の隣に置かれます。

以前の v1.1 開発ビルドで作られ `limits.recognize_max_calls` のないスキーマ 5 のファイルは、開くときにその列が追加されます（冪等な手順で、バージョンは変わらず、バックアップも取りません）。

ファイルの内容はどこにも保存されません。インポートするファイルは処理中だけメモリにあり、ジョブが終わると本文は残りません。

**容量（主データベース）。** 20 問の AI 問題集は約 90 KB で、それを見られる全員の問題集ダウンロードにも同じ量が含まれます。1 日 5 回の生成で年間約 170 MB、20 人が 1 日 3 回ずつ生成すると年間約 2 GB になります。v1.1 では保存する AI 問題集の数に上限はありません。`AI_BANKS_AUTO_SHARE`（既定 `true`）は、新しい AI 問題集をほかの問題集と同じように共有するかを決めます。管理者はユーザー管理で、1 人のユーザーから外せます。

**作成者。** AI 問題集の名前には作成者のユーザー名の先頭 8 文字が入り、ヒントに作成者が表示されます（DR1-13 による例外）。`authorId` がサーバーの外に出ることはありません。


### 8.2b スキーマ v7（v1.3）

AI データベースはスキーマ 6 から**スキーマ 7** へ、v1.3 の ai-service の最初の起動時に一度だけ移行します（1 つのトランザクション、コピーは `backups/xexam-ai-schema6-<日時>.db` の 1 つ）。

- **`connections`**（新規）：`id`、`name`（一意、1〜40 文字）、`provider`（`openai`、`anthropic`、`gateway`）、`base_url`、`format`、`responses`（v1.8）、`gateway_auth`、`status`（`ok` か `broken`）、`error_code`、`lists_models`、`tested_at`、`rev`（保存のたびに +1。キャッシュのキーでありロックでもある）、`sort`、作成と更新の情報。最大 8 行。
- **`connection_secrets`**（新規）：接続の暗号化された `api_key` と `gateway_key`（キー id、24 バイトの nonce、暗号文、末尾数文字のヒント、`aad_ver`。2 は暗号文を接続に結び付けます。移行された行は次の更新まで 1 のままです）。古い `secrets` テーブルはスキーマ 10 で削除されました（8.2g）。
- **`models`**（新規）：プール。テスト済みの（接続、モデル）ごとに 1 行で、`status`、`error_code`、`context`、`latency_ms`、`tested_at`、`manual`、呼び出しの設定を持ちます。**`model_slots`**（新規）：6 行（`default`、`chat`、`study`、`summary`、`generate`、`import`）。それぞれプールのモデルか空を指します（空の機能スロットは既定を使います）。
- **`study_shared`**（新規）：共有されるヒントと解説。**ユーザー id なし**：`question_id`、`content_hash`、`kind`（`hint` か `explain`）、`lang`、`content`、`model`、`connection`、Token 数、`gen`（1 + 置き換え回数）、`hits`、時刻。（`question_id`、`content_hash`、`kind`、`lang`）で一意。最大 5 万行で、使われないものは `study_share_days` の後に削除されます。
- **`gen_items`**（新規）：**実行中**の生成ジョブで採用された問題（`task_id`、`no`、`data`）。ジョブが終わると削除されます。削除された問題の番号は再利用されません。
- `messages`：`reasoning`、`reasoning_ms`、`reasoning_truncated`（下記）、`parent_id` と `connection`（呼び出し時の接続名）。`chats`：`leaf_id`（表示中のブランチ）と `pick_conn`、`pick_model`（フリーモードのチャットの管理者のモデル。外部キーはなく、接続を削除するとそれを指す選択は消去され、存在しない接続を指す選択は起動時に消去されます）。インデックス `idx_messages_parent`。チャットは `parent_id` によるツリーで、表示やモデルへの送信に使われるのは葉から根までの道筋であり、`messages_per_chat` はすべての版を数えます。
- `settings.features_off`（6 つの全体スイッチのビットマスク。ヒントと解説のビットは常に同じ値です）。`usage` と `gen_calls` に `connection_id` と `connection`。
- `limits`：`calls_admins_exempt`（1）、`study_share`（1）、`study_share_days`（180）、`gen_max_chunks`（8）、`summary_max_items`（40）、`import_file_questions`（1〜300。上限 50 だった古い `import_max_questions` はスキーマ 10 で削除された）、`daily_token_budget`（0 = オフ）。

一度だけ実行される文が、6 つのスロット、チャットのツリー（`parent_id` = 1 つ前のメッセージ、`leaf_id` = 最後のメッセージ）、キー付きの接続 1 と既定スロット、`users.features_off` のヒントと解説のビット（片方だけがオフだったユーザーは両方オンになります）、そして [migration.md](migration.md) の「v1.2 → v1.3」の節のとおりの上限を設定します。新しいファイルとアップグレードしたファイルは同じテーブルで終わります。v1.2 の ai-service はスキーマ 7 のファイルを拒否します。戻すにはスキーマ 6 のコピーを復元してください。

**推論の列（v1.3）。** 回答のバージョンごとに 1 行を持つ `messages` の、NULL を許す 3 つの列が、AI チャットの回答の思考を保存します：`reasoning`（テキスト。前後の空白を除き、最大 32 KiB = 32 768 バイト。先頭を残し、文字の境界で切ります）、`reasoning_ms`（最初の推論から最初の回答テキスト、または終わりまでのミリ秒。推論がなければ NULL）、`reasoning_truncated`（`0` / `1`、既定 0。1 = 上限でテキストを切った）。これらはスキーマ 7 のステップに含まれるので、スキーマ 8 も追加のバックアップもありません：スキーマ 7 は v1.3 より前には出ていません。スキーマ 1〜6 からアップグレードしたデータベースは同じトランザクションでこれらを得て、v1.3 の以前のビルドが書いたスキーマ 7 のファイルは、次の起動で得ます。書き込まれるのは AI チャットの回答だけで（ヒント、解説、まとめは推論を破棄します）、モデルに送るコンテキストには決して入らず、メッセージと一緒に削除されます：チャットの削除、**すべてのチャットを削除**、管理者による消去、ユーザーの削除、保存期間の掃除が、その行と一緒にこれらを消します（`secure_delete=ON` が解放されたページを上書きします）。古い回答は NULL で、ブロックは表示されません。`messages.model` と `messages.connection` はすべての回答に保存されたままです（管理者と使用量の統計のため）。管理者以外への応答だけが、それらを省きます。

### 8.2c スキーマ v8（v1.4）

AI データベースは、v1.4 の ai-service の最初の起動時に、スキーマ 7 から**スキーマ 8** へ一度だけ移行します（1 つのトランザクション、コピー `backups/xexam-ai-schema7-<date-time>.db` を 1 つ）。追加のみの手順です。

- **`geo_settings`**（新規）：最大 1 行（`id = 1`）で、外部所在地照会の設定です。`preset`（`ipinfo`、`ipapi`、`ipapico`、`ipwhois`、`ipsb`、`custom`。表示用）、`url_template`（`{ip}` と、必要なら `{key}` を含む）、`key_header_name` と `key_header_value`（キーを運ぶ任意のヘッダー）、フィールドの対応（`map_country`、`map_country_code`、`map_region`、`map_city`、`ok_path`、`ok_value`、`error_path`、`message_path`。ドット区切りのパス）、**暗号化したキー**（`key_id`、`key_nonce`、`key_ciphertext`、`key_hint`。キーがなければ NULL または空。マスターキーと専用の紐付けで暗号化され、返されません）、`tested_at`、`updated_at`、`updated_by`。行は「テストして保存」に通ったあとにだけ存在するため、保存済み = テスト済みです。設定を削除すると行も消えます。アップグレード後、このテーブルは空です。

新しいファイルとアップグレードしたファイルは同じテーブルで終わります。v1.3 の ai-service はスキーマ 8 のファイルを拒否します。戻すにはスキーマ 7 のコピーを復元してください。

### 8.2d 思考の強さ（v1.6。スキーマは 8 のまま）

AI データベースのスキーマ番号は変わりません。v1.6 の ai-service は、起動時に不足している列を自動で追加します（`pragma_table_info` で確認し、あれば何もしません）：

- **`model_slots.effort`**（TEXT。NULL 可）：機能（スロット）ごとの思考の強さ。`<系統>:<レベル>` の形の文字列で（例：`anthropic:high`、`google:MEDIUM`、`responses:none`。系統は `anthropic`、`openai`、`google`、`responses`。`gemma` は v1.9 で廃止、8.2f 節）、NULL = 既定（何も送らない）です。読めない値は NULL として扱われます。設定を変えても、スロットのモデル（`model_id`）には触れません。管理者用のルート `POST /api/ai/admin/models/effort` が書き込み、`ai.settings.effort` がシステムログに記録されます（[api.md](api.md) の 5.10 節）。

接続ごとの「このパラメーターは非対応」の記憶と、構造化出力が拒否されたことの記憶は、メモリ上だけにあり、ai-service を再起動すると消えます。

### 8.2e OpenAI Responses 形式（v1.8。スキーマは変わりません）

`connections` に列が 1 つ加わります：`responses INTEGER NOT NULL DEFAULT 0 CHECK (responses IN (0, 1))`。1 は OpenAI Responses API を使う Gateway の接続を表します。`format` は `openai` のままです。`format` の `CHECK` は `openai` と `anthropic` しか許さず、テーブルは作り直さないからです。列は、足りないときに起動時に追加します（`ALTER TABLE ... ADD COLUMN`。`model_slots.effort` と同じ方法）。**AI のスキーマは 8 のままなので、バックアップのコピーも新しい移行の手順もありません**。新しいファイルとアップグレードしたファイルは、同じテーブルで終わります。Responses の接続を保存すると `format = 'openai', responses = 1` が書かれ、ほかの形式では `responses = 0` が書かれます。`format = 'openai' AND responses = 1` は Responses として読まれます。v1.7 の ai-service はファイルをそのまま開き、この列を読まないので、戻すときに復元は不要ですが、その場合 Responses の接続は OpenAI の chat completions として読まれます。

### 8.2f スキーマ v9（v1.9）

AI データベースは、v1.9 の ai-service の初回起動時に 1 回だけスキーマ 8 から **スキーマ 9** へ移行します。先にバックアップのコピー `backups/xexam-ai-schema8-<日時>.db` を作ります（これまでの各段階と同じ仕組みです）。メインのデータベースは変わりません。

- **`connections.enabled`**（`INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))`）：接続のオン／オフのスイッチです。既存の行はすべてオンで始まります。これまでの列と同じく、起動時に `pragma_table_info` に無ければ追加します。`status` の CHECK は変えず、「無効」は `enabled` から導きます。`connections` は `CASCADE` の子テーブルを持つので作り直しません。
- **`limits.pace_on`、`limits.pace_rpm`、`limits.pace_tpm`**：AI 問題作成と AI インポートのプロバイダーのレート制限に合わせた送信間隔です。`pace_on` は 0 または 1（既定 1）、`pace_rpm` は 1〜10 000（既定 13）、`pace_tpm` は 1 000〜100 000 000（既定 230 000）。値は入力したとおりに使われます。上限 API のキー `paceOn`、`paceRpm`、`paceTpm` に対応します。無制限のスイッチがこれらを変えることはありません。
- **`model_slots` の作り直し**：`slot` の CHECK が `default`、`chat`、`hint`、`explain`、`summary`、`generate`、`import` を許します（7 行。`study` はなくなります）。アップグレードでは `study` の行（モデル、時刻、更新者、思考の強さ）を `hint` と `explain` の両方にコピーしてから、古いテーブルを削除します。新規のファイルは新しいテーブルを直接作るので、どちらも同じ `sqlite_master` になります。`model_slots` を参照するものは無いため、`foreign_keys` をオンのまま作り直します。
- **Gemma を Google に統合**：起動のたびに、保存済みの思考の強さ `gemma:HIGH` と `gemma:true` は `google:HIGH` に、`gemma:MINIMAL` と `gemma:false` は `google:MINIMAL` になり、それ以外の `gemma:` の値は消去（NULL）されます。送られるリクエストは従来と同じです。この処理は `gemma:` の行があるときだけ実行されます。系統は `anthropic`、`openai`、`google`、`responses` の 4 つです。
- **全体のスイッチは独立**：`settings.features_off` のビット 2（ヒント）とビット 4（解説）は常に同じ値には保たれなくなり、起動時に連動させ直すこともありません。`users.features_off` は従来どおり連動します（2 つのうち片方だけオフのユーザーは両方オフになります）。ユーザーのビットを連動させる処理は、全体のビットには触れません。
- **ジョブの待機フラグ**：問題作成やインポートのジョブがプロバイダーの利用枠を待っている間、`tasks.payload` に一時的な `rateWait` フラグが付きます（`updated_at` は更新されません）。ジョブのオブジェクトの `waiting` フィールドがこれです。
- **元に戻す**：v1.8 の ai-service はスキーマ 9 を受け付けません（`written by a newer ai-service`）。停止して、8.4 のとおり `backups/xexam-ai-schema8-<日時>.db` を復元し、v1.8 のイメージを動かしてください。アップグレード後に書かれた設定・チャット・利用状況はコピーに含まれず、失われます。

### 8.2g スキーマ v10（v2.0）

AI のデータベースは、v2.0 の ai-service を初めて起動したときに、バックアップのコピー `backups/xexam-ai-schema9-<日時>.db` を取ってから、スキーマ 9 から**スキーマ 10** へ 1 回だけ移ります（これまでの段階と同じ仕組みです。コピーを書き出せなければサービスは起動せず、何も変更しません）。この段階が行うのは、もうどのコードも読まないものの削除だけです。設定、API の応答、動作は変わりません。**1 つのトランザクション**の中で行います。

- **テーブル `secrets`** を削除します：スキーマ 7 より前のプロバイダーのキーです。v1.2 から動作中のキーは `connection_secrets` にあり、スキーマ 7 への移行で古いキーを接続 1 にコピー済みなので、`secrets` を読むものはありません。ログには `Removed the unused legacy table secrets (<n> rows) and <k> unused columns (copy in the backup).` と、件数だけが出ます（値は決して出しません）。
- **16 個の列**を `ALTER TABLE … DROP COLUMN` で削除します（それぞれ、あるときだけ）：`settings` の 10 列（`provider`、`base_url`、`format`、`gateway_auth`、`model`、`manual_model`、`usage_option`、`max_tokens`、`verified_at`、`verified_fp`：単一接続だった頃のもの）、`limits` の 5 列（`message_chars`、`memory_chars`、`reply_max_chars`、`gen_call_chars`、`import_max_questions`：文字数の長さと、問題数 50 の古い上限）、`chats.free`（スキーマ 2 のリリース前のビルドだけが持っていた列）。そのあと `settings` には `id`、`enabled`、`retention_days`、`updated_at`、`updated_by`、`features_off` が残ります。
- **コミット前の確認**：`settings` と `limits` はそれぞれちょうど 1 行のままでなければならず（そうでなければトランザクションはロールバックされます）、`PRAGMA foreign_key_check` を実行してその件数をログに出します（止めはしません。AI の外部キーは v0.8 から強制されています）。そのあと `meta.schema` を `10` にします。コミットの後、WAL モードでは `wal_checkpoint(TRUNCATE)` を 1 回実行し、`secure_delete` で上書きされた `secrets` の解放ページが `-wal` ファイルからも消えるようにします。

**安全な理由。** これらを今も読む古い段階（スキーマ 7 より前からの古い設定とキーの接続 1 への移し替え、スキーマ 5 と 6 の長さの変換）は、同じトランザクションの前のほうで実行されます。そのため、どんな古いスキーマのファイルでも、接続、キー、既定のモデルが残ったままになります。新しいデータベースも同じ履歴の手順と同じ削除で作られるので、新しいファイルとアップグレードしたファイルの `sqlite_master` は同じです。同じバージョンで足りない列を補う修復は廃止された列を飛ばすので、それらが戻ってくることはありません。meta のフラグ `import_max_50` はもう書かれません（実際の上限は `import_file_questions`）。既存の meta の行は残ります。削除される列を使うユーザー作成のトリガーやビューがあると、アップグレードは分かりやすいメッセージで失敗してロールバックされます。それを取り除いてからもう一度起動してください。

**あえてしないこと。** 新しいインデックスは作りません（`chats WHERE pick_conn = ?` の走査は管理者がたまに行う操作です）。新しい `CHECK` もテーブルの作り直しもしません（`CHECK` には親テーブルや大きなテーブルの作り直しが要ります）。名前の変更もしません。残る不一致は 9.4 にまとめてあります。

**v1.9 に戻す**にはバックアップが必要です：v1.9 の ai-service はスキーマ 10 を拒否します（`written by a newer ai-service`）。停止し、8.4 のとおり `backups/xexam-ai-schema9-<日時>.db` を復元して、v1.9 のイメージを動かします。アップグレード後に書かれた設定、チャット、利用状況は失われます。そのコピーには、これより古いコピーと同じく、古いキーの暗号文が残っています（[security.md](security.md) の 11 節）。

### 8.2h スキーマ v11（v2.1）

AI データベースは、v2.1 の ai-service の最初の起動時に、バックアップのコピー `backups/xexam-ai-schema10-<日時>.db` を 1 つ取ってから、スキーマ 10 から**スキーマ 11** へ 1 回だけ移行します（これまでの手順と同じ仕組み）。この手順は 1 つのトランザクションで、追加と消去だけを行います。

- **`connections.effort_family TEXT NOT NULL DEFAULT 'openai'`**：接続の思考強度ファミリー（`anthropic`、`openai`、`google`、`responses`。コードで検証）。既存の接続は推定されます：プロバイダーが `anthropic`、または形式が `anthropic` のゲートウェイは `anthropic`、Responses 形式は `responses`、それ以外は接続のモデル ID（プール、`model_slots`、`chats.pick_model`）で決めます。`gemini` / `gemma` の ID が過半数なら `google`、それ以外は `openai`（モデルがない場合も `openai`）。ログには接続ごとに ID と推定したファミリーの 1 行が出力され、名前やアドレスは含まれません。
- **`chats.pick_effort TEXT`**：管理者が AI チャットで選んだレベル（NULL = なし）。レベルの文字列だけで、ファミリーは呼び出し時のルートの接続のものです。そのファミリーに属さない値は無視されます。
- **`model_slots.effort` の整理**：保存済みの `<family>:<level>` は、そのファミリーがスロットが実際に使う接続のファミリーと同じ場合だけ残り、そうでなければ NULL にします（NULL = モデルの既定のレベルで、これが送信されます）。その後 `meta.schema` は `11` になります。
- **`limits.pace_rpm` / `limits.pace_tpm` の変換**：送信間隔に隠れた 10 % の余裕がなくなったため、古い既定値（15 / 250 000）のままの行は 13 / 240 000 になり、それ以外の保存値は `floor(値 * 0.9)`（最低 1 リクエスト・1 000 Token / 分）になります。実際のペースは v2.0 と同じです。ログにも記録されます。列の既定値は 13 / 240 000 です。

**v2.0 に戻す**にはバックアップが必要です。v2.0 の ai-service はスキーマ 11 を拒否します。停止し、8.4 のとおり `backups/xexam-ai-schema10-<日時>.db` を復元して v2.0 のイメージを起動してください。アップグレード後の設定、チャット、使用量は失われます。新しい列自体は v2.0 に無害ですが、`chats.pick_effort` は無視されます。

### 8.2i v2.2（スキーマの変更なし）

AI データベースは **スキーマ 11** のままで、メインのデータベースも変わりません。v2.1 との違いは 3 つです。

- **間隔制御の既定値 13 / 230 000**：`limits.pace_rpm` / `limits.pace_tpm` のカラムの既定値は 13 と 230 000 で、古い値の変換で 0.9 を掛けることはなくなりました。スキーマ 9 または 10 から上げたファイルでは、古い既定値（15 / 250 000）のままの値を 13 / 230 000 に移し、それ以外の値は入力どおりに残します。v2.1 が書いたスキーマ 11 のファイルで、値が v2.1 の既定値（13 / 240 000）のままのものは、v2.2 の ai-service の最初の起動で、バックアップのコピー `backups/xexam-ai-schema11-<日時>.db` を取ってから **1 回だけ** 13 / 230 000 に移ります。この手順は `meta` のフラグ `pace_default_230k` で印が付くので 2 回は実行されず、自分で変えた値には触れません。
- **思考の強さの既定**：`model_slots.effort` が NULL のときは既定（強さのパラメーターを送らない）の意味になります。v2.1 ではモデルの既定レベルの意味でした。データの書き換えはありません。
- **`chats.pick_effort`** には、文字列 `default`（どのファミリーでも何も送らない）も入ることがあります。

**v2.1 に戻す**ときは復元が要りません。スキーマが同じだからです。フラグ `pace_default_230k` は v2.1 では無視され、`chats.pick_effort` の `default` も、合わない他の値と同じように無視されます。

### 8.2j v2.5（スキーマの変更なし）

AI のデータベースはスキーマ 11 のままです。ホームのダッシュボードの学習状況の評価は、既存のテーブルに、`ref` が `assess@<YYYY-MM-DD>`（ユーザーのローカルの日付。ユーザーと日ごとに 1 つのチャットで、同じ日の 2 回目はユーザーとアシスタントの 1 組を追加）の `summary` チャットとして保存されます。`title` はその日付、`record_id` は空です。保存されるユーザーメッセージは機械用の行 `[AI assessment] latest=<YYYY-MM-DD HH:MM> 30d <n>r <n>q` で、使用量の用途は `summary` です。`chats.kind`、`messages.kind`、`usage.purpose` の CHECK は列の制約で、`chats` は外部キーから参照されているため、種類を増やすにはテーブルの作り直しが要ります。代わりに、チャットとメッセージを読む SELECT が、`ref` が `assess@` で始まる `kind = 'summary'` をワイヤ上の種類 `assess` に置き換え、記録ごとのまとめの検索はこれらのチャットを見ません。保持期間、ユーザーごとのチャット数の上限、チャットの削除は、他のチャットと同じです。

### 8.2k v2.6（スキーマの変更なし）

AI のデータベースは **スキーマ 11** のままです。v2.6 は起動のたびに、`IF NOT EXISTS` と列の確認によって追加だけを行います（バックアップのコピーもバージョンの変更もなし）：

- **`assess_latest`**（新しいテーブル）：ユーザーごとに 1 行で、最新の **完了した** AI 学習状況の評価です：`user_id`（PK、`REFERENCES users(id) ON DELETE CASCADE`）、`content`、`lang`、`model`（NULL 可）、`latest_at`（評価の対象になった最新の学習記録）、`records`、`answered`、`day`（`YYYY-MM-DD`。リクエストを受け付けた ai-service のローカルの日付）、`created_at`（unix 秒）、`runs`（`day` に成功した回数、既定 1）。回答を終えるのと同じトランザクションで書かれ、それは回答が評価のチャット（`ref` が `assess@` で始まる `summary` チャット）のもので、`done` で終わり、本文があるときだけです。同じ日の実行では `runs` に 1 を足し、新しい日の実行では 1 にします。失敗、停止、空の回答は何も書きません。チャットの削除、「すべて削除」、管理者による消去、保持期間はこれに触れず、ユーザーを削除すると消えます。1 日の上限（`limits.assess_per_day`）は、`day` が今日のときの `runs` と比べます。
- **`usage.assess INTEGER NOT NULL DEFAULT 0 CHECK (assess IN (0, 1))`**：`1` は学習状況の評価の呼び出しを示します。`usage.purpose` の `CHECK` は作り直さないと変えられないので、その呼び出しは `purpose = 'summary'` のままで、機能別の使用量では `assess` として報告します。v2.5 の行は `0` のままで、`summary` に数えられます。
- **`limits.assess_per_day`**（0〜50、既定 3）と **`limits.assess_admins_exempt`**（0 または 1、既定 1）。既存の行には既定値が入ります。
- **`model_slots`** に 8 つ目のスロット `assess` が加わります：テーブルは 1 回だけ作り直され（`slot` の `CHECK` が新しい名前を許す必要があるため。8.2f と同じ手順）、新しい行は `summary` の行のモデル、強さ、`updated_by` をコピーします。
- **機能のビット**：`assess` は `settings.features_off` と `users.features_off` のビット 64 です（既知のビットは 0〜127 になりました）。ビットが立っていなければ許可なので、すべてのユーザーと全体のスイッチは、評価がオンの状態で始まります。

**v2.5 に戻す** ときに復元は要りません：v2.5 はファイル（スキーマ 11）を開き、新しいテーブルと列、`model_slots` の余分な行とビットを無視し、v2.5 が挿入する行には列の既定値が入ります。v2.5 が書いた評価は `assess_latest` にはコピーされません。注意が 1 つあります：全体の **AI 学習状況の評価** のスイッチがオフなら、戻す前にオンにしてください。v2.5 は次に全体のスイッチを変えるとき、保存されたビットを自分の 6 つの機能（0〜63）に切り詰めるので、保存されたビット 64 があるとすべての機能がオフになってしまいます。

### 8.2l スキーマ v12（v3.8）

AI のデータベースは、v3.8 の ai-service の最初の起動で 1 度だけ、スキーマ 11 から**スキーマ 12** に移ります。その前にバックアップのコピー `backups/xexam-ai-schema11-<日時>.db` を 1 つ書き出します。このステップは、列 **`messages.answer_key TEXT`**（8.2 節）と、`study_shared(last_hit_at, hits)` のインデックス `idx_study_shared_stats`（AI 設定にある共有の回答の数字を、本文を読まずに求めます）を加え、`meta.schema` を `12` にします。変わる行はなく、古いメッセージの新しい列はすべて NULL です。さらに古いスキーマのファイルは、そのスキーマのバックアップ 1 つと一緒に、まっすぐ 12 になります。ログには `Upgraded the AI database to schema 12. A copy of the previous version was saved first: <path>.` と出ます。

**v3.7 に戻すとき**：v3.7 の ai-service はスキーマ 12 を拒否し（`has schema 12, written by a newer ai-service`）、起動しません。Xexam のほかの部分は動きます。8.4 のとおりに `backups/xexam-ai-schema11-<日時>.db` を復元する（アップグレード以降に書き込まれた設定、チャット、使用量は失われます）か、すべてを残したまま、ai-service を止めて列を取り除きます。

```sql
ALTER TABLE messages DROP COLUMN answer_key;
UPDATE meta SET value = '11' WHERE key = 'schema';
```

その後は、v3.7 の ai-service がこのファイルを自分のものとして開きます（余分なインデックスは邪魔になりません）。次に v3.8 へ上げるときは、新しいコピーを作る普通のアップグレードです。テストは `ai-service/tests/v38_answer_key.rs`、公開済みのイメージが書いたデータベースのアップグレードは `tests/integration/ai_upgrade_check.py` です（手動で実行。[development.md](development.md) の第 5 節）。

### 8.3 サービスがこれをどう扱うか

- **開くとき**：テーブルを作成し（`IF NOT EXISTS`）、`settings` と `limits` の行を既定値で追加し、新しいデータベースでは `meta.schema` を `12` にします。`meta.schema` が `1` から `11` のデータベースはアップグレードされます（下の「移行」と 8.2a～8.2l を参照）。新しい ai-service が書いたデータベース（`meta.schema` が `12` より大きい）は拒否されます。サービスは 1 行ログを出して起動せず、古いイメージが新しいファイルを開くことはありません。クラッシュや強制終了で `streaming` のまま残った回答は、コード `ai.interrupted` の `error` にされます（該当があるときだけ。`idx_messages_streaming` が見つけます）。
- **保存期間**：起動の 60 秒後、その後は 1 時間ごとに、最後のメッセージが保存期間の日数より古いチャットを、そのメッセージと一緒に削除します（回答の作成中のものは削除しません）。学習用のチャットも、ほかのチャットと同じです。この掃除は **1 回のトランザクションにつき 20 件のチャット** を削除し、20 件がそろうたびに 20 ms の間を置き、ブロッキング用のスレッドで動くので、大きな掃除（保存期間を短くしたとき、サービスを長く止めていたとき）でもデータベースを長くロックすることはなく、作成中の回答は保存され続けます。合計は 1 行のログに出ます。ユーザーによる自分のチャットの全削除、管理者の消去、削除されたユーザーのデータの削除は、これまでどおり 1 つのトランザクションで削除します。メモは保存期間の対象ではありません。
- **メインのアプリとの照合（reconcile）**：起動時（うまくいくまで 30 秒ごとにやり直し）、10 分ごと、管理者が **AI+ ユーザー** を開いたときに、サービスは自分のユーザー id のうちどれがまだあり、どのスタンプを持ち、AI+ 機能の付与を持つかどうかをバックエンドに問い合わせます。なくなった id や、別のスタンプを持つようになった id（メインのデータベースを復元した後に再利用されたユーザー id）のデータは、そのユーザーの回答をすべて止めた後に削除します。そのような本人確認を持つリクエストが届いたときも、すぐに同じことをします。*（v3.8）* メインのデータベースに管理者が 1 人もいないとき（空の、または間違ったデータボリューム）は何も削除せず、ログに多くても 1 時間に 1 回、`the main database has no administrator yet: the AI data is kept` と出ます。
- **実行役のいないジョブ** *（v3.8）*：60 秒ごとに、行はまだ動作中なのに何も処理していない生成やインポートのジョブ（最後の書き込みが失敗したもの）を終わらせます：問題集がすでに保存されていればその問題集で、そうでなければ `ai.gen.interrupted` として、回数には数えずに。それまでは再起動でしか終わりませんでした。
- **削除した内容**：`secure_delete=ON` で解放されたページは上書きされ、ユーザーの内容を削除するたびに、サービスは `PRAGMA wal_checkpoint(TRUNCATE)` を実行します（多くても 10 秒に 1 回）。古いページが `xexam-ai.db-wal` に残らないようにするためです。バックアップとボリュームのスナップショットには、削除したものがまだ残ります。
- **停止**：正常に停止するときは、作成中の回答をそこまでの文章で保存し、その後チェックポイントを実行します。v3.8 からは、このような回答の状態は、だれかが停止を押したことを示す `stopped` ではなく、コード `ai.interrupted`（サービスが再起動した）の `error` です。`usage` の行は `stopped` のままです。
- **移行**：スキーマ v1 が最初のスキーマでした（リリース前の v0.8 のビルド）。**スキーマ v2**（v0.8）が加えたのは 4 つの列です：`users.function_enabled`（既定 1）、`users.free_mode`（既定 0）、`messages.free`（既定 0）、`usage.tokens_cached`（NULL）。**スキーマ v3**（v0.9）が加えるのは **12 の列と 3 つのインデックス** だけです：`chats.kind`（既定 `chat`）、`chats.ref`、`chats.record_id`、`messages.kind`（既定 `chat`）、`messages.question_id`、`messages.question_no`、`messages.source`、`messages.lang`、`messages.sample_used`、`messages.sample_usable`、`messages.sample_wrong`、`usage.purpose`（NULL）、そして `idx_chats_ref`、`idx_messages_study`、`idx_messages_streaming` です。書き換えられる行はなく、意味が変わる行もありません：古いチャットとメッセージはすべて `chat` で、古い使用量の行はどれも purpose を持ちません。同じ追加だけのステップで、新しいデータベースを作ることも古いものをアップグレードすることもできるので、どちらも同じテーブルと同じ `sqlite_master` になります。**古いスキーマのデータベースは、すべて先にコピーします**：`VACUUM INTO` で AI のデータディレクトリの中の `backups/xexam-ai-schema<N>-<YYYYMMDD-HHMMSS>.db` にコピーし（`<N>` はそのデータベースが持っていたスキーマで、v0.8 のデータベースなら `xexam-ai-schema2-…`、v0.9 または v0.9.1 のデータベースなら `xexam-ai-schema3-…`。ディレクトリのモード 0700。時刻はコンテナのローカル時刻。名前が使われていれば `-2`、`-3`… を付けます。空のデータベースもコピーします）、その後 1 つのトランザクションでアップグレードし、コピーの名前を 1 行のログに出します：`Upgraded the AI database to schema 4. A copy of the previous version was saved first: <path>.` コピーを作れないときは、サービスは起動せず、何も変更しません。*（v3.8）* コピーは `….db.unfinished` として書き、確かめ、ディスクに保存されたら名前を変えます。残った書きかけは、次の起動が削除します。v2 の列の一部がないリリース前のビルドのスキーマ 2 のファイルは、同じステップでそれらが追加されます。スキーマ 3 のデータベースを開き直しても何も書き込みません。コピーのために **AI のデータベースと同じくらいの空きディスク容量** を確保してください。コピーは時間がたっても削除されず（削除されるのは、もう一度失敗したアップグレードが重ねて書いたコピーだけです。6.17）、後で削除したチャットやメモも残るので、それが問題になるときは自分で削除してください（[security.md](security.md) の 11 節）。**v0.8 に戻すにはこのコピーが必要です**：v0.8 の ai-service はスキーマ 3 を拒否し（`written by a newer ai-service … restore a backup`）、終了するので、8.4 のとおり `xexam-ai-schema2-….db` を復元してください。アップグレード以降に書き込まれたチャット、メモ、設定、使用量は、そこにはなく失われます。
- **スキーマ 4（v1.0）** が加えるのは **4 つの列** だけです：`limits.calls_per_minute`（既定 5）、`limits.calls_per_hour`（既定 20）、`limits.calls_per_day`（既定 100）、`limits.reply_max_chars`（既定 1000）。それぞれに範囲の `CHECK` が付きます（範囲はアプリケーションの上限の一覧と同じです）。この段階では何も削除しません（`limits.message_chars` は使われないままテーブルに残り、スキーマ 10 で削除されました）。同じトランザクションで 1 回だけ `UPDATE limits SET memory_chars = 200 WHERE memory_chars = 300` を実行し、メモリーの長さの古い既定値を新しい既定値へ移します。管理者が選んだそれ以外の値はそのまま残ります。この処理は新しいデータベースでも、スキーマ 1、2、3 からのアップグレードでも実行され、どちらも同じ `sqlite_master` になり、後の起動では二度と実行されません。スキーマ 1、2、3 からアップグレードしたデータベースは、新しい 4 つの列に既定値を得ます。古い値から導くものはありません。**スキーマ 3 のデータベースのコピー（`backups/xexam-ai-schema3-<日時>.db`）は保管してください**：v0.9.1 の ai-service は、スキーマ 4 を既存のメッセージで拒否するので、戻るにはそのコピーを復元して v0.9.1 のイメージを動かします（8.4 節と [migration.md](migration.md)）。

- **スキーマ 5 から 6（v1.1）**：長さをトークン数に変えます。3 つの列を、それぞれ独自の `CHECK` の範囲つきで追加します：`limits.reply_max_tokens`（1〜250000、既定 3000）、`limits.memory_tokens`（50〜250000、既定 1000）、`limits.gen_call_tokens`（1000〜250000、既定 20000）。`reply_max_chars`、`memory_chars`、`gen_call_chars` はこの段階では表に残ります（スキーマ 10 で削除されました）。同じトランザクションで 1 回だけ：旧既定値のままの値は新しい既定値に、ほかの値は 1.5 倍して範囲内に収めます。`memories` 表は 1 回作り直します（行と id は保持）。1 件のメモは最大 2000000 文字になります。スキーマ 5 から上げるときは、先に `backups/xexam-ai-schema5-<日付時刻>.db` を書き出します。

### 8.4 AI のボリュームのバックアップと復元

ai-service にはバックアップのコマンドがありません。停止してからボリュームをコピーしてください。動作中のサービスの `xexam-ai.db`、`-wal`、`-shm` を 1 つずつ順にコピーすることは、決してしないでください（第 5 節）。その間だけ AI を止めるには、`docker compose stop ai-service` と `docker compose start ai-service` を使います。ほかはすべて動き続けます。

```bash
docker compose stop

# AI のボリュームをバックアップ（AI のデータベースと、保存したキーを復号するキーファイル secret.key の両方。人に渡さないこと）
docker run --rm -v xexam_ai_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam_ai_data.tgz -C /data .

docker compose start
```

復元はメインのボリュームと同じです：停止し、`xexam-ai.db-wal` と `xexam-ai.db-shm` を削除し、展開して、起動します（`docker run --rm -v xexam_ai_data:/data -v "$PWD:/backup" alpine sh -c 'rm -f /data/xexam-ai.db-wal /data/xexam-ai.db-shm && tar xzf /backup/xexam_ai_data.tgz -C /data'`）。AI のボリュームの `backups/` フォルダー（AI のスキーマをアップグレードしたときのコピー）はボリュームの一部であり、そのバックアップにも含まれます。

- `XEXAM_AI_SECRET_KEY` を設定しているときは、キーファイルは使われません：その値は別にバックアップしてください（ボリュームには入っていません）。正しいキーがないと、復元したキーは復号できません。その場合、管理者がキーを入力し直すまで AI はオフのままですが、ほかに失われるものはありません。
- 復元した AI のボリュームと、別の時点のメインのボリュームを組み合わせても問題ありません：もう存在しないユーザーは次の照合で AI データを失い、別のアカウントのものになったユーザー id はスタンプで見分けられます。
- `xexam_ai_auth` はバックアップ不要です：入っているのは `internal.token` だけで、ない場合はバックエンドがもう一度作ります（AI サービスは新しいトークンを自分で読み込みます）。

## 9. 2 つのデータベースのスキーママップ（v3.1）

読み方の手引きです。どんなテーブルがあり、それぞれ何のためのもので、どうつながっているかを示します。メインのデータベースはスキーマ 16、AI のデータベースはスキーマ 12 のものです。テーブル名と列名は保存されているとおりです。第 3 節と 8.2 節はすべての列を描き、この節は各データベースの関係だけを 1 枚に描きます。ここに書いたことでテーブルが変わることはありません。

### 9.1 メインのデータベース `xexam.db`（バックエンド）

| 領域 | テーブル | 補足 |
|---|---|---|
| 問題集 | `bank_categories`（v3.1）、`banks`、`questions`、`imports`、`bank_figures`（v3.7） | 問題集は取り込んだ 1 つのワークブックです。ワークブックから消えた問題は削除ではなく無効化（`active = 0`）されます。問題集が属する分類は最大 1 つです |
| 学習記録と間違いノート | `attempts`、`attempt_items`、`user_stats`、`study_days`（v3.9）、`saved_sessions`（v3.1） | `attempts` はアプリで学習記録（試験または練習）と呼ぶものです。`saved_sessions` には未完了のものが入ります（v3.8 からは回答も一緒に） |
| ユーザーとアクセス | `users`、`sessions`、`devices`（v3.1）、`user_banks`、`user_settings` | セッションは端末に、端末はユーザーに属します |
| 通知 | `push_subscriptions`、`push_outbox`（v3.1） | users → devices → 購読 → アウトボックス |
| システム | `meta`、`system_settings`、`activity_log` | |

スキーマ 11 からメインのデータベースには外部キーがあり、`bank_figures` と `study_days` のもの（`CASCADE`、3.6 節）を除いてすべて `ON DELETE NO ACTION` で、実線で示します（子の行を残してしまう削除は失敗します。コードはこれまでどおり子の行を先に削除します：4.16 節）。点線は、あえて外部キーを付けていない関係です（`attempt_items`、`user_stats`、`system_settings`、`activity_log`、`saved_sessions` の備考を参照）。すべてのテーブルのすべての列は第 3 節にあります。

```mermaid
erDiagram
  users ||--o{ sessions : "user_id"
  users ||--o{ devices : "user_id"
  devices |o--o{ sessions : "device_id"
  devices ||--o| push_subscriptions : "device_id"
  push_subscriptions ||--o{ push_outbox : "subscription_id"
  users |o--o{ attempts : "user_id"
  users ||--o{ user_stats : "user_id"
  users ||--o{ study_days : "user_id"
  users ||--o{ user_settings : "user_id"
  users ||--o{ user_banks : "user_id"
  users ||--o{ saved_sessions : "user_id"
  devices |o--o{ saved_sessions : "device_id"
  users |o--o{ banks : "owner_id"
  bank_categories |o--o{ banks : "category_id"
  banks ||--o{ user_banks : "bank_id"
  banks |o--o{ questions : "bank_id"
  banks |o--o{ imports : "bank_id"
  banks ||--o{ bank_figures : "bank_id"
  attempts ||--o{ attempt_items : "attempt_id"
  attempts |o..o{ saved_sessions : "session_key (ソフトな参照、外部キーなし)"
  questions |o..o{ attempt_items : "question_id (ソフトな参照、外部キーなし)"
  questions |o..o{ user_stats : "question_id (ソフトな参照、外部キーなし)"
  users |o..o{ system_settings : "updated_by (ソフトな参照、外部キーなし)"
  users |o..o{ activity_log : "user_id (ソフトな参照、外部キーなし)"
```

| テーブル | 用途 | キーと関係 | 補足 |
|---|---|---|---|
| `meta` | データベース単位のキーと値：`schema`、`banks_known`、`users_known`、`legacy_migrated` | PK `key` | |
| `bank_categories` | 問題集の分類（1 階層、v3.1） | PK `id`。`name` は大文字小文字を区別せず一意 | 編集できるのは管理者だけ。`sort` は分類の順序 |
| `banks` | 問題集。AI が作った問題集のジョブキーと情報、v3.1 からは分類とその中の位置を含みます | PK `id`。`owner_id` から `users`（NULL 可）。`category_id` から `bank_categories`（NULL 可） | `ai_job` は部分一意インデックス。`idx_banks_owner`、`idx_banks_category (category_id, sort)`。`sort` が 0 ＝ まだ未配置 |
| `questions` | 1 問につき 1 行。問題全体（全言語）は `data` の JSON | PK `id`（テキスト）。`bank_id` から `banks`（NULL 可） | 問題集別とレイアウト別（問題集、シート、active、seq）のインデックス。`idx_questions_sheet` はスキーマ 13 で削除 |
| `imports` | Excel インポートごとの結果の件数 | PK `id`、`bank_id` → `banks`（NULL 可） | スキーマ 11 から `idx_imports_bank` |
| `bank_figures` | 問題集の問題と解説の図。異なる図を 1 回ずつ（v3.7） | PK `(bank_id, hash)`、`bank_id` → `banks`、`ON DELETE CASCADE` | `questions.data` が `hash` で指します。`bytes` は最後の列なので、ほかの列を読むときに図は読みません |
| `attempts` | 学習記録。試験または練習 1 回につき 1 行 | PK `id`、`user_id` → `users`（NULL は持ち主のいない古い記録） | `sheets` と `banks` はあえて JSON のスナップショット。`mode` に `CHECK` はない（古い記録には任意の JSON が入りうる） |
| `attempt_items` | 記録の各問題への回答 | PK `(attempt_id, seq)`、`attempt_id` → `attempts`、`question_id` → `questions`（ゆるい関係、**外部キーなし**） | 問題より記録のほうが長く残ることがあり、レガシーの問題集は問題集ごとに区別しない id を使う |
| `user_stats` | ユーザーと問題ごとの挑戦・正解・不正解・連続正解（間違いノート） | PK `(user_id, question_id)`、`user_id` → `users`、`question_id` はゆるい関係（**外部キーなし**） | スキーマ 11 から `idx_user_stats_question`（問題集の削除は問題で行を探す）。スキーマ 15 から `idx_user_stats_totals`（ユーザーごとの合計） |
| `study_days` | ユーザーと日ごとの記録の数、解答数、正解数（v3.9） | PK `(user_id, day)`、`user_id` → `users`、`ON DELETE CASCADE` | `WITHOUT ROWID`。行は記録より長く残ります |
| `saved_sessions` | ユーザーの未完了の練習や試験 1 つと、その回答（全端末で共有）、リマインダーの予定。終わったものは終わった印として 60 日残る（v3.1、状態は v3.8 から） | PK `(user_id, session_key)`。`user_id` から `users`。`device_id` から `devices`（NULL 可） | `session_key` は後に `attempts.session_key` になるキーで、ソフトな参照（外部キーなし） |
| `users` | アカウント、ロール、権限、AI+ のスイッチ、識別スタンプ `uid`、表示名、最後のログインと最後の操作（IP、場所、User-Agent） | PK `id`。`username` は大文字小文字を区別せず一意 | アカウントのデータとログインのテレメトリが混ざっています。`uid` は空でない値の中で一意（`idx_users_uid`）、`display_name` は設定済みの名前の中で一意（`idx_users_display_name`） |
| `sessions` | ログインのセッション | PK `token_hash`。`user_id` から `users`。`device_id` から `devices`（NULL 可、v3.1） | 時刻は Unix 秒。`device_id` が NULL ＝ v3.1 より前に作成され、次のリクエストで結び付く |
| `devices` | ユーザーごと、ブラウザーごとに 1 行：ランダムなクッキーのハッシュ、ログインと最後の操作の情報、アプリのフラグ、タイムゾーン、ログアウトの時刻（v3.1） | PK `id`。`(user_id, cookie_hash)` が一意。`user_id` から `users` | IP と場所はログイン情報の目に従います。セッションとプッシュの購読は端末にぶら下がります |
| `user_banks` | 一般ユーザーに見える問題集 | PK `(user_id, bank_id)` | |
| `user_settings` | ユーザーごとの画面設定（値は JSON） | PK `(user_id, key)` | |
| `push_subscriptions` | 端末の Web プッシュの購読：アドレス、ブラウザーの鍵、作ったときのサーバーの鍵、状態のカウンター（v3.1） | PK `id`。`device_id` は一意で `devices` へ。`endpoint` は一意 | 端末ごとに最大 1 つ。endpoint は最後に確認した端末に移ります |
| `push_outbox` | プッシュのキューと 7 日間の配信ログ（v3.1） | PK `id`。`subscription_id` から `push_subscriptions` | `idx_push_outbox_due` は部分インデックス（`queued` と `leased` の行）。payload は言語に依存しない JSON |
| `system_settings` | サイト全体のスイッチ（アクティビティの保持、閲覧、サインイン情報、所在地の取得元、通知の 2 つのスイッチ `push.enabled` と `push.required`） | PK `key`、`updated_by` はユーザー ID（**外部キーなし**） | 書き込むだけの監査用の項目。つなぐと、サイトのスイッチを一度でも変更した管理者を削除できなくなる |
| `activity_log` | アクティビティ履歴。ai-service から転送された行も含む | PK `id`、`src_id` は部分ユニーク（重複排除） | `username` と `role` は当時の写しなので、ユーザーを削除しても履歴を読める |

### 9.2 AI データベース `xexam-ai.db`（ai-service）

| 領域 | テーブル | 補足 |
|---|---|---|
| AI 設定 | `settings`（1 行）、`limits`（1 行）、`connections`、`connection_secrets`、`models`、`model_slots`、`geo_settings`（1 行） | `model_slots` は v2.6 から 8 行：`default`、`chat`、`hint`、`explain`、`summary`、`assess`、`generate`、`import` |
| ID | `users` | メインのユーザーの写しと、ユーザーごとの AI の状態 |
| チャットと学習セッション | `chats`、`messages`、`memories`、`assess_latest`（v2.6） | `chats.kind` は `chat`、`practice`、`exam`、`summary` のいずれか。`assess_latest` はユーザーごとの最新の学習状況の評価を、そのチャットとは別に持つ |
| 共有のヒントと解説 | `study_shared` | ユーザー ID なしで、ユーザー間で再利用される |
| AI 問題作成と AI インポート | `tasks`、`gen_items`、`gen_calls` | `tasks.kind` はどちらも `bank_gen`。payload で区別する |
| 利用量の記録 | `usage`（チャット、ヒント、解説、まとめ、学習状況の評価、確認）、`gen_calls`（問題作成とインポート、やり直した評価、v3.6 からはフリーモードの AI チャット） | あえて 2 つに分けている。ユーザーごとの呼び出し上限は `usage` だけを読む |
| システム | `meta`、`audit_outbox` | |

実線は宣言された外部キー、点線はあえて外部キーを付けていない関係です（メッセージの枝、チャットで選んだ接続、利用履歴）。

```mermaid
erDiagram
  users ||--o{ chats : "CASCADE"
  users ||--o| assess_latest : "CASCADE"
  users ||--o{ memories : "CASCADE"
  users |o--o{ tasks : "CASCADE"
  users |o--o{ usage : "SET NULL"
  users |o--o{ gen_calls : "SET NULL"
  chats ||--o{ messages : "CASCADE"
  messages |o..o{ messages : "parent_id (ソフトな参照、外部キーなし)"
  chats |o..o| messages : "leaf_id (ソフトな参照、外部キーなし)"
  connections |o..o{ chats : "pick_conn (ソフトな参照、外部キーなし)"
  tasks ||--o{ gen_items : "CASCADE"
  tasks |o--o{ gen_calls : "SET NULL"
  connections ||--o{ connection_secrets : "CASCADE"
  connections ||--o{ models : "CASCADE"
  models |o--o{ model_slots : "SET NULL"
  connections |o..o{ usage : "connection_id (ソフトな参照、外部キーなし)"
  connections |o..o{ gen_calls : "connection_id (ソフトな参照、外部キーなし)"
```

| テーブル | 用途 | キーと関係 | 補足 |
|---|---|---|---|
| `meta` | `schema`、`secret_rev`、一度きりのフラグ | PK `key` | |
| `settings` | 1 行。AI の総スイッチ `enabled`、`retention_days`、`features_off`（全体の機能スイッチのビット） | PK `id = 1` | スキーマ 10 からは `id`、`enabled`、`retention_days`、`updated_at`、`updated_by`、`features_off` だけが残る |
| `limits` | 1 行。すべての上限（同時実行、チャットとメモリーの大きさ、ユーザーごとの呼び出し上限、回答の長さ、問題作成とインポートの上限、共有キャッシュ、1 日の Token 予算）と、v1.9 からは送信間隔の設定 | PK `id = 1`、各列に範囲の CHECK | 廃止された長さの 5 列はスキーマ 10 で削除された |
| `users` | メインのユーザーの写し（`id` と `stamp` = メインの `uid`）に、`function_enabled`（一時停止）、`free_mode`、`features_off`（ユーザーごとの機能ビット）を足したもの | PK `id`（メインのデータベースが付ける） | `stamp` が違えば別人。その人の AI データは破棄される |
| `chats` | AI チャットの会話（管理者が選んだレベル `pick_effort` を含む）と、練習・試験・記録まとめごとのチャット | PK `id`、`user_id` → `users`（CASCADE） | `leaf_id` と `pick_conn` はあえて外部キーなし |
| `messages` | メッセージとその枝のバージョン。ヒント・解説・まとめも含む | PK `id`、`chat_id` → `chats`（CASCADE） | 一部の列は特定の `kind` でだけ意味を持つ。`answer_key`（v3.8）は `explain` だけ |
| `memories` | ユーザーごとのメモリー | PK `id`、`user_id` → `users`（CASCADE） | |
| `assess_latest` | （v2.6）ユーザーごとの最新の完了した AI 学習状況の評価：本文、言語、モデル、その根拠、日付、その日に成功した回数 | PK `user_id`、`users` へ（CASCADE） | チャットの削除、「すべて削除」、保持期間では消えない |
| `tasks` | バックグラウンドのジョブ：AI 問題作成と AI インポート | PK `id`、`user_id` → `users`（CASCADE） | `job_key` は部分ユニークインデックス |
| `gen_items` | 実行中のジョブで採用された問題（再開用） | PK `(task_id, no)`、`tasks` へ（CASCADE） | |
| `gen_calls` | 問題作成とインポートの各モデル呼び出しと、（タスクなしで）やり直した評価、フリーモードの AI チャットの各呼び出し（Token、時間、結果） | PK `id`、`task_id`、`user_id`（SET NULL） | |
| `usage` | それ以外のモデル呼び出し。Token、時間、状態のみで、内容は持たない | PK `id`、`user_id`（SET NULL） | `assess = 1`（v2.6）は学習状況の評価の呼び出しを示し、その `purpose` は `summary` のまま |
| `audit_outbox` | バックエンドへの送信待ちのアクティビティ行 | PK `id` | 一時的なキュー |
| `connections` | AI の接続：アドレス、形式、ゲートウェイの認証、思考強度ファミリー `effort_family`、状態、オン／オフの `enabled` | PK `id`、`name` は大文字小文字を区別しない一意 | `format` は `openai` と `anthropic` のみ。OpenAI Responses は `openai` に `responses = 1` |
| `connection_secrets` | 接続の暗号化されたキー | PK `(connection_id, name)`、`connections` へ（CASCADE） | |
| `models` | モデルのプール。テスト済みの接続とモデルごとに 1 行 | PK `id`、`connections` へ（CASCADE）、一意 `(connection_id, model)` | |
| `model_slots` | 各機能がプールのどのモデルを使うかと、思考の強さ | PK `slot`、`model_id` → `models`（SET NULL） | |
| `study_shared` | ヒントと解説の共有キャッシュ | PK `id`、一意 `(question_id, content_hash, kind, lang)` | `lang` は `zh`、`messages.lang` は `zh-CN` |
| `geo_settings` | 外部の所在地照会（1 行。テストに通ったときだけ書き込む） | PK `id = 1` | |

### 9.3 2 つのデータベースの間の参照

外部キーは 2 つのファイルをまたげないので、これらの関係は ID とコードで保ちます。

| AI データベース | メインのデータベース | 一貫性を保つもの |
|---|---|---|
| `users.id` + `users.stamp` | `users.id` + `users.uid` | `stamp` が違えば別人。AI のデータは削除される |
| `chats.ref` | `attempts.session_key`（または `r<recordId>@<at>`） | 検索キーとしてのみ使う |
| —（AI のテーブルなし） | `push_outbox` | ai-service はキューにある暗号化済みのジョブを `/internal/ai/push/next` で取りに行き、結果を報告します。何も保存せず、鍵も見ません |
| `chats.ref` | `saved_sessions.session_key` | 同じ 32 桁の 16 進のセッションキーが、練習や試験のチャットと、未完了のセッションの名前になります（検索キーのみ） |
| `chats.record_id` | `attempts.id` | 表示のみで、検索には使わない（復元後は ID が再利用されうる） |
| `messages.question_id`、`study_shared.question_id` | `questions.id` | ゆるい関係。`study_shared.content_hash` が問題の変更を防ぐ |
| `tasks.job_key` | `banks.ai_job` | メインのデータベースの部分ユニークインデックスで、ジョブ 1 つにつき問題集 1 つ |
| `audit_outbox` | `activity_log`（`source = 'ai'`、`src_id`） | `src_id` で重複を排除 |

### 9.4 新しいテーブルと列の決まり

- 時刻は `*_at INTEGER`（UNIX 秒、UTC）、真偽値は `INTEGER NOT NULL DEFAULT x CHECK (col IN (0, 1))`、列挙には `CHECK` を付けます。
- 同じデータベース内を指す ID は `*_id` で外部キーを付け、`ON DELETE` を明記します。付けない場合は理由をコメントに書きます。
- 新しい `updated_by` はユーザー ID、言語コードは `en`、`zh-CN`、`ja` です。
- メインのデータベースの外部キーは `ON DELETE NO ACTION` と明記します：親は子を削除してからでないと削除できません（`CASCADE` も `SET NULL` も使いません。例外は `bank_figures` と `study_days` の 2 つです。3.6 節）。AI のデータベースは 9.2 に書いたとおり `CASCADE` と `SET NULL` を使います。
- 既存の名前と、メインのデータベースの古いテキスト形式の時刻の列はそのままにします。
- **あえて残した不一致**（記録しただけで、v2.0 では変えていません）：メインのデータベースは時刻をテキスト（`YYYY-MM-DD HH:MM:SS`）で、AI のデータベースは UNIX 秒で持ちます。`updated_by` は `system_settings` ではユーザー ID、AI のデータベースではユーザー名（TEXT）です。`study_shared.lang` は `zh`、`messages.lang` は `zh-CN` を使います。名前には歴史的なものがあります（`attempts` はアプリでいう学習記録、`legacy_ids`、`banks.filename`）。
- スキーマ 13 の新しいテーブルも同じ規則に従います。時刻の列はすべて `INTEGER` の Unix 秒、真偽値にはすべて `CHECK (… IN (0, 1))`、列挙にはすべて `CHECK` があり、外部キーはすべて `ON DELETE NO ACTION` と明記されています。
- `bank_figures`（スキーマ 14）の時刻は `questions` や `imports` と同じくテキストで、`CHECK` はありません。書き込むのはインポートだけで、バックエンドが返すのは決まった 3 種類の画像だけだからです。
- `study_days`（スキーマ 16）の日付はテキスト（`YYYY-MM-DD`）で、`attempts.at` の先頭 10 文字です。`CHECK` が、日付の形と各数字の範囲を確かめます。
