[English](../en/deployment.md) | **日本語** | [简体中文](../zh-CN/deployment.md)

# デプロイ

> 新しいアーキテクチャ：`nginx`（外部に公開されるのはこれだけ）+ `backend`（Rust、プライベートネットワーク内、インターネット接続なし）+ SQLite（名前付きボリューム `xexam_backend_data`）、そして v0.8 からは `ai-service`（Rust、プライベートネットワークに加えて外向きのインターネット接続、ボリューム `xexam_ai_data` に専用の SQLite）。構成図は [architecture.md](architecture.md)、セキュリティ境界は [security.md](security.md) を参照してください。

## 1. 前提

- Docker（Compose v2 を含む）が入ったマシン。x86（amd64）でも ARM（arm64）でも構いません。
  - arm64 イメージは CI 上の GitHub のネイティブ ARM ランナーで**ビルドして起動する**ところまで検証済みです（`/api/info` が `aarch64` と正しいバージョンを返し、Nginx の `/healthz` も正常でした）。ただし、**CI の外の ARM サーバーで本格的なデプロイとして動かしたことはまだありません**。
  - バックエンドと ai-service は、ビルドマシン上で zig を使って aarch64 版をクロスコンパイルしています（エミュレーションは使いません）。
    zig のリンカーは、rustc が aarch64 向けに既定で付ける `--fix-cortex-a53-843419` を受け付けないため、aarch64 のバイナリには Cortex-A53 コア向けのこのエラッタ回避策が**含まれていません**。
    Oracle Cloud の Ampere A1 は Ampere Altra（Wikipedia によれば Arm Neoverse N1 コア）を使っており、Cortex-A53 ではないため影響を受けません。
    Cortex-A53 コアのボード（一部の古い開発ボード）で動かす場合は、このイメージを使わず、先に知らせてください。
- `/etc/localtime` のあるホスト（一般的な Linux ディストリビューションにはどれもあります）。ない場合は 3.1 節を参照してください。
- 図の入った大きなワークブックをインポートするなら、メモリは最低 1 GB、できれば 2 GB（第 6 節の v3.7 の注意点）。

## 2. 起動

### 公開済みのイメージを pull する（推奨）

必要なのは、リポジトリの `docker/` フォルダにある [`docker-compose.yml`](../../docker/docker-compose.yml) というこの 1 つのファイルだけです。専用のフォルダにダウンロードして（例：`curl -fLO https://raw.githubusercontent.com/Yumin-Space/xexam/main/docker/docker-compose.yml`）、そのフォルダでコマンドを実行します。このファイルは 3 つのイメージを Docker Hub（`docker.io/yuminspace/xexam-backend`、`docker.io/yuminspace/xexam-ai-service`、`docker.io/yuminspace/xexam-frontend`）から pull します。そこでは公開されているので、`docker login` は必要ありません。同じタグは、公開のミラーとして `ghcr.io/yumin-space/` にもあります（こちらもログインは不要です）。

```bash
# docker login は不要です：イメージは Docker Hub で公開されています
docker compose up -d
```

`docker compose up -d` で **3 つのコンテナ**が pull されて起動します：`xexam-frontend`（Nginx、外部に公開されるのはこれだけ）、`xexam-backend`（Rust、プライベートネットワーク内、インターネット接続なし）、`xexam-ai-service`（Rust、AI サービス、イメージ `xexam-ai-service`：プライベートネットワークに加えて `egress`。AI プロバイダーに届くための外向きのインターネット接続）です。フロントエンドはバックエンドが healthy になるとすぐに起動します。ai-service は待たず、Xexam は ai-service がなくても動きます。次に、ブラウザで <http://localhost:8765> を開き、`admin` / `admin` でログインします。すぐに自分のパスワードを設定するよう求められます（第 10 節）。メニュー（右上の三本線のボタン）を開いて **Question banks** を選び、Excel ファイル（6 列形式。[usage.md](usage.md) の第 12 節を参照）をインポートします。画面は最初は英語で表示されます。**Settings** やログインページで日本語または中国語に切り替えられます（日本語表示では、この 2 つはそれぞれ **問題集の管理**、**設定** です）。

### ソースからビルドする（コードを変更するとき）

```bash
git clone git@github.com:Yumin-Space/xexam.git
cd xexam
docker compose -f docker/docker-compose.build.yml up -d --build
```

初回のビルドには数分かかります（Rust とフロントエンドをコンパイルするため）。2 回目以降はキャッシュが効きます。クローンしたリポジトリでは、compose ファイルと `.env` は `docker/` にあり、`docker/docker-compose.build.yml` はリポジトリのルートをビルドコンテキストにします。以下のコマンドは、リポジトリのルートで `-f docker/docker-compose.build.yml` を付けて実行してください（例：`docker compose -f docker/docker-compose.build.yml logs -f`）。

フロントエンドのイメージには 3 つの更新履歴（`docs/en/changelog.md`、`docs/ja/changelog.md`、`docs/zh-CN/changelog.md`）が必要です。**Xexam について** のページにそれが表示され、フロントエンドに組み込まれるためです。そのため `nginx/Dockerfile` はこれらをビルド段階にコピーし、`.dockerignore` は `docs/` をビルドコンテキストから外したうえで、この 3 つのファイルだけを戻します。完成したイメージに入るのはビルドした静的ファイルだけです。

以下のコマンドでは Compose の**サービス**の名前 `backend`、`ai-service`、`frontend` を使います。コンテナの名前は `xexam-backend`、`xexam-ai-service`、`xexam-frontend` です。素の `docker` コマンド（`docker logs`、`docker exec`）では、こちらの名前を使います。`docker/docker-compose.build.yml` は `ai-service/Dockerfile` をイメージ `xexam-ai-service:local` としてビルドします。

| 操作 | コマンド |
|---|---|
| 状態を見る | `docker compose ps`（3 つのコンテナがすべて `healthy` になっているはずです） |
| ログを見る | `docker compose logs -f`（バックエンドだけなら `docker compose logs -f backend`、ai-service だけなら `docker compose logs -f ai-service`。第 9 節を参照） |
| 停止 / 再起動 | `docker compose stop` / `docker compose start` |
| 最新バージョンに更新 | `docker compose pull && docker compose up -d`（ソースからビルドした場合：`git pull && docker compose -f docker/docker-compose.build.yml up -d --build`）。古いバージョンから更新する場合は、先に第 6 節を読んでください |
| バージョンとアーキテクチャ | <http://localhost:8765/api/info>、またはアプリで：メニューのバージョンの項目、たとえば **Xexam v0.9.1**（「Xexam について」のページ） |

> ⚠️ `docker compose down -v` は実行しないでください。`-v` を付けると 2 つのデータボリュームが削除されます：`xexam_backend_data`（問題集、アカウント、すべての学習記録）と `xexam_ai_data`（AI 設定とキー、チャットとメモ）です。

**`docker/docker-compose.yml` と `docker/docker-compose.build.yml` は、同じプロジェクト名（`xexam`）、同じボリューム（`xexam_backend_data`、`xexam_ai_data`、`xexam_ai_auth`）、同じコンテナ名を使います**。そのため、両者を同時に実行することはできません。切り替える前に `docker compose stop` を実行してください。データは共通です。詳しくは [migration.md](migration.md) を参照してください。

## 3. 設定（`.env`）

`docker-compose.yml` と同じ場所に `.env` を作成します。クローンしたリポジトリでは `docker/.env` です。リポジトリのルートから `-f docker/...` を付けて実行しても、Compose はこのファイルを読みます（以前にクローンしたリポジトリでルートに `.env` がある場合は、`docker/` に移動してください）。コミットされず、イメージにも含まれません。テンプレートは [`.env.example`](../../docker/.env.example) です：

| 変数 | 既定 | 役割 |
|---|---|---|
| `XEXAM_BIND` | `127.0.0.1:8765` | ホスト側で公開する「アドレス:ポート」で、Nginx に対応します。`IP:ポート番号` の形式で指定する必要があります。`0.0.0.0:8765` = LAN 内から接続可能。⚠️ ポート番号だけを書くと、すべてのネットワークインターフェースで公開されます |
| `XEXAM_BACKEND_PORT`、`XEXAM_AI_PORT` | `8765`、`8766` | *（v2.2）* バックエンドと ai-service が Docker のプライベートネットワーク内で使うポートです（ホストには公開されません）。ポートごとに値は 1 つで、サービスがそのポートで待ち受け、Nginx（バックエンドについては ai-service も）がそこへ接続するので、変更した値はすべての側で有効になります。1 台構成の compose ファイルだけが使います（マシンごとのファイルは、それぞれの変数でポートを指定します） |
| `XEXAM_ALLOWED_HOSTS` | 空 | アクセスを許可するドメイン / IP。カンマ / スペース / セミコロン区切り。IPv6 アドレスは角括弧付きでもなしでも書けます（v3.8。角括弧なしではポートを付けられません） |
| `XEXAM_ALLOWED_ORIGINS` | 空 | プロキシが Host をオリジンサーバーのアドレスに書き換える場合：公開ドメイン（`https://` を含む）を指定します |
| `XEXAM_ALLOW_ANY_HOST` | `0` | `1` = Host を検査しません（前段にすでに認証がある場合のみ） |
| `XEXAM_PARSE_TIMEOUT_SECS` | `30` | Excel 1 ファイルの解析にかける最大時間（秒）：1〜80。それより大きい値は 80 として扱い、起動時に警告を 1 回出します（v3.8）。Nginx がアップロードを 90 秒で打ち切るためです |
| `XEXAM_SQLITE_JOURNAL` | （未設定：WAL） | `delete` にすると、WAL ではなく SQLite の従来のロールバックジャーナルのままになります。データボリュームがネットワークファイルシステムや、Docker Desktop にバインドマウントした Windows のフォルダにある場合にだけ設定します。それ以外の値は WAL を意味します。[database.md](database.md) の 2.1 節を参照 |
| `XEXAM_COOKIE_SECURE` | （未設定） | `1` = セッションの Cookie に常に `Secure` を付けます。ブラウザが常に HTTPS で Xexam に届く場合（たとえば Cloudflare Tunnel 経由）だけ設定してください。未設定なら、`Secure` はリクエストごとに決まります（第 10 節） |
| `XEXAM_LOG` | （未設定：`info`） | バックエンドのログのフィルターで、`docker compose logs backend` とシステムログのページの両方に効きます。例：`debug`、`warn`。空やスペースだけなら `info` です。フィルターとして正しくない値の場合も `info` になり、ログの最初に、問題を示す警告が 1 行出ます |
| `TZ` | （未設定：ホストのタイムゾーン） | データベース内のタイムスタンプ、ホームの「今日」（v3.9）、AI の使用量の統計の日付のタイムゾーン。v1.0 からは、利用者ごとの AI リクエスト上限の 1 日分の 0:00 のリセット（ai-service）も含みます。compose ファイルがホストの `/etc/localtime` をバックエンドと ai-service にマウントするので、別のタイムゾーン（例：`UTC`）を使うときだけ設定します |
| `XEXAM_AI_SECRET_KEY` | （未設定：AI ボリューム内のキーファイル） | AI プロバイダーのキーを暗号化するキー：32 バイトを 16 進数 64 桁か base64 で（`openssl rand -base64 32`）。3.2 節 |
| `XEXAM_INTERNAL_TOKEN` | （未設定：ai_auth ボリューム内のランダムなトークン） | バックエンドと ai-service が共有するトークンで、両方に同じ値を使います：空白を含まない表示可能な ASCII 文字で 32 文字以上（`openssl rand -hex 32`）。3.3 節 |
| `XEXAM_AI_LOG` | （未設定：`info`） | ai-service のログのフィルターで、`docker compose logs ai-service` とシステムログに送る行に効きます。規則は `XEXAM_LOG` と同じです（空なら `info`、正しくない値なら警告を 1 回出して `info`） |
| `XEXAM_AI_SQLITE_JOURNAL` | （未設定：WAL） | `delete` = AI のデータベースでロールバックジャーナルを使います。`XEXAM_SQLITE_JOURNAL` と同じく特殊なストレージのためです |
| `XEXAM_AI_USER_AGENT_NAME` | （未設定：`xexam-ai-service/<バージョン>`） | *(v1.8、既定は v1.9 で変更)* ai-service が AI プロバイダーやゲートウェイに送る `User-Agent`。未設定・空・空白のみなら `xexam-ai-service/<バージョン>` を送ります。`none`（大文字小文字は問いません）なら `User-Agent` ヘッダーをまったく送りません（v1.8 の動作。上流にアプリ名もバージョンも分かりません）。それ以外の印字可能な ASCII（256 文字まで）はそのまま送ります。たとえば自分のゲートウェイで見分けるための名前です。不正な値は起動時に警告を 1 回出して無視し（値は表示しません）、既定を送ります。スタック内のバックエンドへのリクエストと外部の IP 所在地照会には影響しません（どちらも常に `xexam-ai-service/<バージョン>` を名乗ります） |
| `XEXAM_TRUSTED_PROXIES` | `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16` | *（v1.3、既定値は v1.4 で変更、frontend コンテナ）* `CF-Connecting-IP` と位置ヘッダーを Nginx が信じるプロキシのアドレスまたはネットワーク（書き方は 3.5 節）。空欄または空 = 既定値、`none` = 誰も信頼しない |
| `XEXAM_REAL_IP_HEADER` | `CF-Connecting-IP` | *（v1.3）* 訪問者のアドレスを持つヘッダー：`CF-Connecting-IP`、`X-Forwarded-For`、`X-Real-IP` |
| `XEXAM_BEHIND_PROXY` | バックエンドのイメージでは `1` | *（v1.3）* 同梱の Nginx の内側にいることをバックエンドに伝え、`X-Real-IP` と `X-Geo-*` を信じさせます。イメージで設定済みなので変更しないでください。単独起動（Docker も Nginx もなし）では未設定のままにし、代わりに接続元アドレスを記録します（3.5 節） |
| `TUNNEL_TOKEN` | 未設定 | *（v1.3）* 任意の `cloudflared` サービスのトークン（`docker compose --profile tunnel up -d`） |
| `XEXAM_AI_BACKEND_URL` | `http://backend:8765`（イメージ内） | *（ai-service。メインのバックエンドのアドレス）* `http://` または `https://` にホストと任意のポート。末尾の `/` は 1 つまで。パス、クエリ、フラグメント、ユーザー名は不可。別のマシンに分けるときだけ必要です（12 節） |
| `XEXAM_FRONTEND_PEERS` | （未設定：どのピアでも可） | *(v1.9。バックエンドと ai-service)* このサービスを使えるフロントエンドのマシンのアドレス（IPv4、IPv6、CIDR）。区切りはカンマ、`，`、`、`、セミコロン、空白。未設定なら従来どおりどのピアでも可。設定すると、ループバック以外でリストにないものは `404 not found` になり、`X-Real-IP` と `X-Geo-*` はリストのピアからだけ信用します。`/0`、`0.0.0.0`、`::` は拒否され、不正な項目は警告を出して飛ばされ、有効な項目が 1 つもなければ警告を出してループバックだけになります。12 節 |
| `XEXAM_INTERNAL_TOKEN_REQUIRED` | （未設定：オフ） | *(v1.9。バックエンドと ai-service)* `1` または `true` なら、`XEXAM_INTERNAL_TOKEN` が設定されていて有効でない限り、共有ボリュームのランダムなトークンに切り替えずにサービスが起動しません（終了コード 1）。マシンごとの compose ファイルでは常にオンです |
| `XEXAM_BACKEND_UPSTREAM` | `http://backend:8765` | *(v1.9。frontend コンテナ)* Nginx がバックエンドを探す場所：`http://` または `https://` にホスト（名前、IPv4、`[IPv6]`）と任意のポート 1〜65535。パスは不可。不正な値だと、変数名を示すメッセージを出してコンテナが停止します |
| `XEXAM_AI_UPSTREAM` | `http://ai-service:8766` | *(v1.9。frontend コンテナ)* Nginx が ai-service を探す場所。形式は同じです |
| `XEXAM_NGINX_RESOLVER` | `127.0.0.11` | *(v1.9。frontend コンテナ)* 上の 2 つの名前を引くために Nginx が使う DNS サーバー：IPv4 または IPv6（そのまま、または括弧付き）、任意の `:port`、区切りは空白またはカンマ。既定は Docker 自身のリゾルバーです |
| `XEXAM_BACKEND_BIND`、`XEXAM_AI_BIND` | マシンごとのファイルでは必須 | *(v1.9)* バックエンド（`10.0.0.2:8765`）または ai-service（`10.0.0.3:8766`）が、そのマシンで公開するプライベートな `アドレス:ポート`。`0.0.0.0` は不可（12 節） |
| `XEXAM_PUSH_SUBJECT` | （未設定：自動で決まる） | *(v3.1、バックエンド)* 署名付きヘッダー（VAPID の `sub`）でプッシュサービスに見える連絡先：`mailto:…` または `https://…`、空白を含まない表示可能な ASCII で 200 バイトまで。例：`https://xexam.example.com`。未設定のときは、設定済みの `https` のホストから決め、なければ起動時に警告を出して `mailto:admin@localhost` を使います（これを拒否するプッシュサービスもあります）。3.6 節 |
| `XEXAM_PUSH_VAPID_KEY` | （未設定：ファイル `push-vapid.key`） | *(v3.1、バックエンド)* プッシュサーバーの秘密鍵：PKCS#8 鍵の base64url、1 行。未設定のときは、バックエンドが最初の起動でデータディレクトリに `push-vapid.key` を作ります。複数のホストで 1 つの鍵を使うときに設定します。正しくない値のときは警告を出してプッシュをオフにし、ファイルには決して切り替えません。3.6 節 |

v0.9 では変数も compose の変更も加わりません。`.env` を変更したら、`docker compose up -d` を実行します（必要に応じてコンテナが再作成されます）。compose ファイルは、`XEXAM_ALLOWED_HOSTS`、`XEXAM_ALLOWED_ORIGINS`、`XEXAM_ALLOW_ANY_HOST`、`XEXAM_PARSE_TIMEOUT_SECS` を常に渡します（`.env` で設定していなければ上の既定値で）。バックエンドには `TZ`、`XEXAM_SQLITE_JOURNAL`、`XEXAM_COOKIE_SECURE`、`XEXAM_LOG`、`XEXAM_PUSH_SUBJECT`、`XEXAM_PUSH_VAPID_KEY`、`XEXAM_INTERNAL_TOKEN` を、AI サービスには `TZ`、`XEXAM_AI_SECRET_KEY`、`XEXAM_INTERNAL_TOKEN`、`XEXAM_AI_LOG`、`XEXAM_AI_SQLITE_JOURNAL`、`XEXAM_AI_USER_AGENT_NAME` を、`.env` で設定したときだけ渡します（`XEXAM_LOG=` のように後ろに何もない行は、空の値として渡されます）。Host / Origin の設定は AI のルートにも適用されます：Nginx が AI のリクエストを渡す前に、バックエンドがそれをすべて確認します。`XEXAM_BIND` は Compose 自身が、公開するポートに使います。`xexam-backend --help` と `xexam-ai-service --help` で、それぞれのプログラムが読むすべての変数が表示されます。

残りはイメージ自身が設定し、compose ファイルはそれを変えません：

| イメージ | 変数 |
|---|---|
| `xexam-backend` | `XEXAM_DATA=/data`、`XEXAM_HOST=0.0.0.0`、`XEXAM_PORT=8765`、`XEXAM_VERSION_FILE=/VERSION`、`XEXAM_BEHIND_PROXY=1`、`XEXAM_LINK_DIR=/link`（`internal.token` を書き込む場所。Docker を使わない場合の既定は、データディレクトリの中の `link`） |
| `ai-service` | `XEXAM_AI_DATA=/data`、`XEXAM_AI_HOST=0.0.0.0`、`XEXAM_AI_PORT=8766`、`XEXAM_AI_BACKEND_URL=http://backend:8765`（http または https）、`XEXAM_LINK_DIR=/link`、`XEXAM_VERSION_FILE=/VERSION` |

### 3.1 タイムゾーン

バックエンドは、タイムゾーンの表記のないローカル時刻を書き込みます（[database.md](database.md) の 4.6 節）。ai-service は使用量の統計をローカルの日付ごとに数えます。compose ファイルは、ホストの `/etc/localtime` を読み取り専用で、ボリュームの長い書き方でバックエンドのコンテナと xexam-ai-service のコンテナにマウントします。

```yaml
      - type: bind
        source: /etc/localtime
        target: /etc/localtime
        read_only: true
        bind:
          create_host_path: false
```

そのため、タイムスタンプはホストのタイムゾーンに従います。`.env` の `TZ` はそれより優先されます。`create_host_path: false` により、`/etc/localtime` のないホストでは、Compose はイメージのファイルの上にマウントできない空のフォルダをそこに作る代わりに、エラー（"bind source path does not exist"）で止まります。**そのようなホストでは、`docker-compose.yml` からこの 6 行を（バックエンドと AI サービスの両方で）削除し、`.env` で `TZ` を設定してください**（例：`TZ=UTC`）。そうしないと、コンテナが起動しません。マウントも `TZ` もなければ、イメージは UTC を使います。

Docker Desktop（Windows、macOS）では、ホストの `/etc/localtime` はお使いのパソコンのファイルではなく Docker 自身の仮想マシンのファイルで、その仮想マシンはたいてい UTC で動いています。マウントは機能しますが、パソコンのタイムゾーンにかかわらず、日時も、それに従うホームの「今日」（v3.9）も UTC になります。使いたいタイムゾーンを `.env` の `TZ` に設定してください。

後からタイムゾーンを変えても、保存済みの日時は書き換えません。書き込まれたときのタイムゾーンのままです。

AI チャットにある AI+ の学習用チャットのタイトル（練習や試験の開始時刻、記録の時刻）は、ai-service が自分のコンテナのタイムゾーンで書くので、同じ設定に従います。

### 3.2 AI の暗号化キー（`XEXAM_AI_SECRET_KEY`）

ai-service は、**AI 設定** で入力したプロバイダーのキーを暗号化して保存します（[security.md](security.md) の 11 節）。それを暗号化するキーは、次の 2 つのどちらかから来ます。

- **未設定（既定）**：ai-service は最初の起動時に、専用のボリューム `xexam_ai_data` にキーファイル `/data/secret.key` を作り（32 バイトのランダム値、モード 0600）、`Created a new AI key file /data/secret.key` とログに出します。2 回目以降の起動では `AI encryption key: /data/secret.key` と出ます。この場合、そのボリュームのバックアップには、暗号化したキーと、それを開くキーの両方が入ります。
- **`.env` の `XEXAM_AI_SECRET_KEY`**：32 バイトを 16 進数 64 桁か base64 で書きます。例：`openssl rand -base64 32` の出力。このときキーファイルは使われず、AI のボリュームのコピーだけではキーを復号できません。ログには `AI encryption key: from XEXAM_AI_SECRET_KEY` と出ます。この値は、サーバーの外の安全な場所に保管してください。

うまくいかないときと、その見え方（どの場合も AI はオフのままで、Xexam のほかの部分は動きます）：

| 状況 | ログの行 | 対処 |
|---|---|---|
| `XEXAM_AI_SECRET_KEY` が設定されているが、16 進数や base64 の 32 バイトではない | `XEXAM_AI_SECRET_KEY is not a valid key (expected 32 bytes as 64 hex digits or base64); AI is off` | 値を直して `docker compose up -d` を実行します（ファイルに切り替わることはありません） |
| キーファイルが壊れている | `The AI key file /data/secret.key is not valid; AI is off. Move it out of the AI data volume and restart the ai-service container to create a new one, then enter the AI keys again` | 行に書かれているとおりにします |
| キーファイルが空（以前の起動で書けなかった） | `The AI key file /data/secret.key is empty (an earlier start could not write it); creating a new one` | 何もする必要はありません：新しいキーが自動で作られます（v3.8）。以前に別のキーで保存した AI キーは入力し直してください |
| キーが変わったか失われた（別の `XEXAM_AI_SECRET_KEY`、新しいキーファイル、キーなしで復元したデータベース） | `The saved AI keys cannot be decrypted: the AI encryption key was changed or lost. AI is off until an administrator enters the keys again` | **AI 設定** でキーを入力し直し、テストして、有効にします |

キーファイルから `XEXAM_AI_SECRET_KEY` に（またはその逆に）切り替えると、キーが変わったものとして扱われます：その後で AI のキーを入力し直してください。ほかに失われるものはありません。チャットとメモはこのキーで暗号化されていません。

### 3.3 内部トークン（`XEXAM_INTERNAL_TOKEN`）

バックエンドと ai-service は、1 つの秘密である **内部トークン** を共有します：バックエンドはこれで、Nginx が ai-service に渡す「誰からの要求か」を示す短い文に署名し、ai-service はバックエンドを呼び出すとき（自分の状態の報告であるハートビートも含みます）にこれで認証します（[architecture.md](architecture.md) の 5 節）。

- **未設定（既定）**：`xexam-backend serve` は、ボリューム `xexam_ai_auth` に `/link/internal.token` がなければ作り（32 バイトのランダム値、43 文字、モード 0600）、`AI link: /link/internal.token` とログに出します。ai-service は同じボリュームを読み取り専用でマウントしてこれを読み、`AI link: connected to the main service` とログに出します。何もする必要はありません。
- **`.env` の `XEXAM_INTERNAL_TOKEN`**：空白を含まない表示可能な ASCII 文字で 32 文字以上。例：`openssl rand -hex 32` の出力。compose ファイルはこの 1 行を両方のサービスに渡すので、両者は常に同じ値を受け取ります。このときバックエンドはファイルを書かず、`AI link: using XEXAM_INTERNAL_TOKEN` とログに出します。値の前後の空白は無視されます。
- 規則に合わない値では、**両方の** サービスで接続がオフになり、次のどちらかの行が出ます：`XEXAM_INTERNAL_TOKEN is too short (at least 32 characters); AI link off` または `XEXAM_INTERNAL_TOKEN may contain only printable ASCII characters without spaces; AI link off`。直すまで、AI チャットは使えません（`ai.backendDown`）。
- 2 つのサービスの値が一致しないとき（たとえば、この compose ファイルを使わずに動かしていて、片方にだけトークンを設定したとき）、ai-service は `AI link: the main service refused the internal token (XEXAM_INTERNAL_TOKEN must be the same for both services)` とログに出し、有効な文なしで届いたリクエストは `refused a request without a valid identity (requests must come through Nginx; XEXAM_INTERNAL_TOKEN must be the same for both services)` で拒否します（多くても 1 分に 1 回）。
- **別々のマシン（v1.9）**：共有の `ai_auth` ボリュームがないため、トークンは両方のマシンの環境変数に（同じ値で）設定する必要があります。`XEXAM_INTERNAL_TOKEN_REQUIRED=1` にすると、ランダムなトークンを使う代わりに、設定がなければ各サービスが起動を拒否します。マシンごとの compose ファイルはどちらも設定済みです。トークンがないと `XEXAM_INTERNAL_TOKEN_REQUIRED=1 but XEXAM_INTERNAL_TOKEN is not set: set the same value (at least 32 printable ASCII characters, e.g. openssl rand -hex 32) on the backend and ai-service machines` を出して起動が止まります。メッセージに値は含まれません。
- トークンを変えるには：両方のサービスを停止し、ai_auth ボリュームを空にするか（`docker run --rm -v xexam_ai_auth:/link alpine rm -f /link/internal.token`）、`XEXAM_INTERNAL_TOKEN` を変えて、もう一度起動します。ai-service は、新しいトークンを数秒以内に自分でも読み込みます。

### 3.4 AI プロバイダー（`.env` ではなくアプリで設定）

プロバイダー、そのアドレス、キー、モデルは、管理者が **AI 設定**（[usage.md](usage.md) の第 17 節）で選び、AI のデータベースに保存されます。それらに接続するのは `xexam-ai-service` コンテナだけで、ネットワーク `egress` を通り、HTTPS を使います（Mozilla のルート証明書を組み込んだ rustls。プロキシの変数 `HTTP_PROXY` / `HTTPS_PROXY` は無視し、リダイレクトには従いません）。

| AI 設定のプロバイダー | アドレス | リクエスト | 認証 |
|---|---|---|---|
| **OpenAI 互換 API**（既定） | 最初は `https://api.openai.com/v1`。OpenAI の chat completions API を持つどのサーバーでも可、ローカルのものも含む（通常は `/v1` で終わる） | `GET {address}/models`（モデルの一覧）、`"stream": true` 付きの `POST {address}/chat/completions` | `Authorization: Bearer <API キー>`。キーを保存していなければヘッダーなし（ローカルのサーバー） |
| **Anthropic** | `https://api.anthropic.com`（末尾の `/v1` は保存時に取り除く） | `GET {address}/v1/models?limit=1000`、`"stream": true` 付きの `POST {address}/v1/messages` | `x-api-key: <API キー>` と `anthropic-version: 2023-06-01` |
| **Cloudflare AI Gateway** | Gateway のアドレス。例：`https://ai-gateway.example.com/<route>`（`…/openai` または `…/anthropic`）。**API 形式** は OpenAI、OpenAI Responses、Anthropic のいずれかで、アドレスの最後の部分から自動で入る（OpenAI Responses は手動のみ） | 選んだ形式と同じで、そのアドレスの下（OpenAI Responses：`GET {address}/models`、`"stream": true` 付きの `POST {address}/responses`） | **Gateway の API キー** を **Gateway の認証方式** で送る：`bearer` → `Authorization: Bearer <キー>`、`x-api-key` → `x-api-key: <キー>`、`cf-aig-authorization` → `cf-aig-authorization: Bearer <キー>`。さらに、Gateway が必要とする場合だけ、**プロバイダーのキー** を形式に応じて送る（OpenAI と OpenAI Responses は `Authorization: Bearer`、Anthropic は `x-api-key`） |

- **自分のキーを持ち込む（BYOK）**：Gateway 自体がプロバイダーのキーを持っているときは、**プロバイダーのキー** を空のままにします。両方のキーが必要なときは、方式 `cf-aig-authorization` を選んでください：`bearer`（OpenAI 形式または OpenAI Responses 形式）や `x-api-key`（Anthropic 形式）では 2 つのキーが同じヘッダーを必要とするので、AI 設定はその組み合わせを拒否します。
- **送られるもの**：モデル、システムプロンプト（英語：分かりやすく答える、ユーザーが書いた言語で返す、それに日付とユーザーのメモ）、そのチャットのそれまでのメッセージ（新しいものから、32 000 文字まで）、新しいメッセージ。temperature などのサンプリングの設定は送りません。OpenAI 形式では `stream_options.include_usage` でトークン数を求め、Anthropic 形式では `max_tokens` は 8192 です。**テスト** の間にプロバイダーがどちらかを拒否した場合、テストはそれなしで（または 4096 で）もう一度試し、うまくいったほうを残します。OpenAI Responses 形式には `stream_options` がなく（トークン数は最後のイベントで届きます）、通常のチャットでは回答の上限を `max_output_tokens` で指定しますが、Responses 接続の **テスト** はトークンの上限も使用量のオプションも送りません。
- **バックグラウンドのジョブは回答全体を受け取る** *（v2.4）*：AI 作成と AI インポートは、OpenAI 互換の接続（OpenAI 形式の Cloudflare AI Gateway も含む）に回答全体を一度に求めます：`"stream": false`、`stream_options` なし、`Accept: application/json`。一部のサービスは、ストリームの回答を終了理由なしに途中で切りますが、回答全体を受け取ればそれを避けられます。このような回答を待つ時間は、下の最初のバイトの制限ではなく回答全体の制限で、それでもストリームで答えるサーバーはストリームとして読み取ります。このリクエストがタイムアウトしたとき、またはプロキシが HTTP 504 か 524 を返したとき（たとえばデータの流れない時間が長い応答を切るプロキシ）は、その接続とモデルのバックグラウンドのジョブは 6 時間ストリームを使い、その後また回答全体を求めます（v3.8。それまでは AI サービスが再起動するまで）。AI チャットと学習の補助は常にストリームを使い（サービスが知らせずに回答を途中で切ったときは、途中で切れたという印が付きます。v3.8）、Anthropic と OpenAI Responses の形式はどの機能でもストリームです。
- **制限時間**：接続 10 秒、回答の最初のバイトまで 120 秒、データのない状態は最大 120 秒、回答全体で 10 分（そこまでの文章は残ります）。モデルの一覧は 30 秒。テストは全体で最大 90 秒。
- プロバイダーの **エラー** は、その文のままでは決して表示しません：固定のコード（`ai.up.auth`、`ai.up.quota`、`ai.up.rateLimit` など。[api.md](api.md) の 5 節）になり、ページがそれを翻訳します。設定が原因で失敗したテスト（キー、利用枠、モデル、拒否されたリクエスト、読み取れない応答）では AI がオフになりますが、一時的な失敗ではオフになりません。AI を使っている間は、プロバイダーが 3 回続けて HTTP 401 で答えると、その接続を使えないものとします。403 で失敗するのは、その 1 つの回答だけです（v3.8）。
- **自分のネットワークにあるプロバイダー**（たとえばローカルのモデルサーバー）は `http://` で使えます。xexam-ai-service のコンテナがそのアドレスに届く必要があります。ホストが `localhost`、`127.0.0.1`、`[::1]`、ドットのない名前でない限り、AI 設定はキーが暗号化されずに送られると警告します。

### 3.5 実際のクライアントアドレスと所在地（v1.3）

プロキシの内側では、すべての接続がプロキシから来るため、レート制限、ログインの記録、**IP 列**はどれも 1 つのアドレスしか示しません。そこで Nginx はヘッダーから訪問者のアドレスを読みますが、**信頼するプロキシからの接続のときだけ**です。それ以外の相手ではヘッダーを無視し、接続元のアドレスを使います。バックエンドと AI サービスが読むのは Nginx が設定した `X-Real-IP` と `X-Geo-*` だけで（*v1.6*：Nginx は `X-Geo-*` を AI サービスにも、信頼するプロキシからの場合だけ渡すので、Cloudflare モードでは AI サービスが書くシステムログの行にも Cloudflare の場所が付きます）、Nginx はリクエストごとにこれらを上書きするため、クライアントが偽装することはできません。単独で起動したバックエンド（`xexam-backend serve`。Docker も Nginx も使わない、たとえば LAN 内）には前段の Nginx がありません。接続が同じマシン（ループバックアドレス）からでない限りこれらのヘッダーを無視し、**接続元アドレス**を記録し（LAN の訪問者は LAN のアドレスで表示）、所在地は表示しません。所在地を出せるのは Nginx 経由の Cloudflare だけだからです。イメージは `XEXAM_BEHIND_PROXY=1` を設定しているので、上の動作は変わりません。

- **同梱のトンネルを使う場合**（`docker compose --profile tunnel up -d`）：`cloudflared` は frontend と同じ専用の Docker ネットワーク `tunnel` 上の固定アドレス `172.31.254.2`（`172.16.0.0/12` の内側なので、既定値に含まれます）にあります。`TUNNEL_TOKEN` とトンネルのパブリックホスト名 `http://frontend:8080` のほかに設定はありません。
- **ホストや、閉じたプライベートネットワーク（例：`10.x`）内の別のマシンで動く `cloudflared`**：もう設定は要りません。既定値がプライベートの範囲を信頼し、ホストからの接続は `public` ネットワークのゲートウェイ `172.31.255.1`（`172.16.0.0/12` の内側）として見えます。
- **直接または LAN からのアクセス**：アドレスは接続元のものです。ただし接続自体がプライベートの範囲から来た場合は、ヘッダーが主張するアドレスになります（下の警告を参照）。
- **範囲を狭めるとき**：その範囲の他のマシンが公開ポートに届き、それらを信頼できない場合は、`.env` に `XEXAM_TRUSTED_PROXIES=10.0.0.0/8` と書くか、プロキシ自身のアドレスだけにします（例：`172.31.254.2` なら v1.3 の動作で、同梱のトンネルのみ）。
- ⚠️ **トレードオフ**：信頼する範囲のマシンで公開ポートに届くものは、記録とアドレスごとのレート制限の中で自分のアドレスと所在地を偽装できます（アカウントごとのログインロックアウトは引き続き働き、ほかは変わりません）。ネットワークにポートを出す必要がなければ `XEXAM_BIND` を `127.0.0.1` のままにするか、値を狭めてください。
- **空欄でも構いません**：デプロイ時に `XEXAM_TRUSTED_PROXIES` の入力を求められたら、記入しても空欄のままでも大丈夫です。未設定、空、空白だけ、引用符だけ（`""`、`“”`、`''`）はすべて既定値になります。値や項目を囲む引用符は無視されます（frontend のログに情報行が 1 行出ます）。
- **`none`**（大文字小文字は問わず、引用符も可）は意図的に誰も信頼しません。アドレスは常に接続元のもので、所在地は表示されません。アドレスと一緒に書いた `none` は不正な項目としてスキップされるだけです。

受け付ける書き方（区切りは緩やか、項目は標準の書き方のみ）：

| 内容 | 受け付けるもの |
|---|---|
| 区切り | カンマ（半角 `,` または全角 `，`）、`、`、セミコロン（`;` または `；`）、スペース、タブ、改行 |
| 1 台のマシン | 正確なアドレス：`10.1.1.1` または IPv6 アドレス（`10.0.0.0` だけならそのアドレス 1 つ） |
| ネットワーク | 標準の CIDR：`10.0.0.0/8`、`fd00::/8` |
| 受け付けない | ワイルドカード（`10.1.1.*`）、省略形（`10.1`、ネットワークとしての `10.1.0.0`）、全角数字、文字列 |
| 不正な項目 | スキップされ、frontend コンテナのログ（`docker compose logs frontend`）に項目ごとに警告が 1 行出ます。有効な項目は残ります。有効な項目が 1 つもなければ誰も信頼しません |
| 拒否 | すべてを信頼してしまうもの：`/0`、`0.0.0.0`、`::` |

例：`10.0.0.0/8，10.1.1.1` はネットワーク `10.0.0.0/8` とマシン `10.1.1.1` を信頼します。

**所在地。** 所在地は Cloudflare が付けるヘッダーから取ります。国（`CF-IPCountry`）は既定でオンです。地域と市には Cloudflare の **Managed Transform > Add visitor location headers** が必要です。Cloudflare がなければヘッダーからの所在地はありません。下の外部照会を使うか、Xexam はアドレスだけを表示します。緯度、経度、郵便番号のヘッダーは転送しません。所在地はおおよそのもの（訪問者のネットワークの所在地で、多くはプロバイダーのもので、本人のものではありません）です。

**Cloudflare なしの場合：外部所在地照会（v1.4）。** **ユーザー管理**の**ログイン IP と所在地**ブロックで、**所在地の取得元**を **Cloudflare のリクエストヘッダー**（既定。どこにもデータを送信しません）から**外部照会 API** に切り替えられます（[usage.md](usage.md) の 14.2 節）。切り替えると、目が開いている間、ログインに成功したとき、およびユーザーの最終アクティブのアドレスが変わったときに、Xexam がサービス（ipinfo、ip-api、ipapi.co、ipwho.is、ip.sb、または独自の URL テンプレート）に訪問者の IP を問い合わせます。**訪問者の IP はそのサービスに送信されます。** 呼び出しは **`xexam-ai-service` コンテナ**が行います。インターネットに出られるネットワーク（`egress`）に接続しているのはこのコンテナだけで、バックエンドは設計上、内部ネットワークだけにいて外には出られないためです。したがって ai-service が動いていて（サービスに届く）必要がありますが、ほかには何も要りません。AI+ 機能はオフでよく、AI プロバイダーの設定も不要で、照会は AI の上限にも利用状況にも数えられません。バックエンドが ai-service を呼ぶことはなく、ai-service が内部トークンのリンクでバックエンドに未処理のアドレスを尋ね、場所を送り返します。設定はアプリ内で行い（キーは `XEXAM_AI_SECRET_KEY` で暗号化して保存されます。3.2 節）、`.env` には書きません。新しい環境変数はなく、`docker-compose.yml` や Nginx の変更も不要です。訪問者の IP 自体は、これまでどおり上の信頼プロキシの規則で決まります。このモードでは Cloudflare の所在地ヘッダーは無視され、Cloudflare モードでは外部サービスに接続しません。

**ai-service のログの行の所在地（v1.6）。** Nginx は Cloudflare の所在地のヘッダー（`X-Geo-Country`、`X-Geo-Region`、`X-Geo-City`）を ai-service にも渡します。信頼するプロキシからのものだけで（バックエンドと同じ規則、同じ map です。クライアントが送った値が通ることはありません）、そのため ai-service が書く**システムログ**の行（AI 設定の操作）にも、Cloudflare モードでは所在地が付きます。外部 API モードでは、代わりにそのアドレスの照会済みの結果を使います。取得元を外部 API に切り替えたとき、または外部 API を使っている間にそのサービスの設定を保存したとき、バックエンドは所在地のない古い記録の所在地を調べます（異なるアドレスごとに 1 回、1 分に 30 件。頻度制限の応答があると 15 分休みます）。これには ai-service が動いている必要があり、目を閉じるか取得元を Cloudflare に戻すと止まります（[usage.md](usage.md) の 14.2 節）。

**目のボタン。** アドレスと所在地は、**ユーザー**ページの目のボタン（既定は非表示）が開いている間だけ記録されます。非表示の間は新しい記録を作らず、保存済みのものもどのルートからも返りません（データベースには残ります）。目を開くと再び表示されます。隣の赤い**記録を消去**ボタンで保存済みの情報を消去できます。[security.md](security.md) の 5.1 節を参照してください。

### 3.6 通知：プッシュの鍵と連絡先（v3.1）

通知が動くのに設定は要りません。バックエンドが最初の起動でプッシュの鍵を作り、ユーザーが設定で通知をオンにします。特別な場合のための任意の変数が 2 つあり、知っておくことがいくつかあります。

- **プッシュの鍵**は P-256 の鍵ペアです。バックエンドは秘密鍵の側を 1 行（PKCS#8 鍵の base64url）で、データディレクトリ（Docker では `/data`）の `push-vapid.key` に権限 0600 で書き、公開鍵の側にブラウザーが購読します。**データベースには入っていない**ので、`backups/` 以下のバックアップには含まれませんが、データボリューム全体のコピーには含まれます。そのコピーはデータベースと同じように守ってください。`xexam.db` だけを復元すると、バックエンドは新しい鍵を作り、すべてのスマートフォンは次にアプリを開いたときにもう一度購読します。
- **複数のホスト、または鍵を明示する場合**：バックエンドを一度起動し、`push-vapid.key` の行を、共有したいすべてのホストの `XEXAM_PUSH_VAPID_KEY` にコピーします（使い捨てのバックエンドを起動するか、P-256 の PKCS#8 鍵を作れる任意のツールで作れます）。変数が設定されている間、ファイルは読み書きされません。解釈できない値のときは、ファイルに切り替えず、起動時に警告を出してプッシュをオフにします。2 つのホストが別々の鍵になってはいけないからです。
- **鍵の更新**：`push-vapid.key` を削除して（または変数を変えて）バックエンドを再起動します。その起動で、古い鍵で作られた購読はすべて削除され、スマートフォンは次にアプリを開いたときにそれに気づいてもう一度購読します（その間にユーザーが通知をブロックしていなければ、ユーザーがすることはありません）。
- **連絡先**（`XEXAM_PUSH_SUBJECT`）は、署名付きのすべてのリクエストに入る連絡先で、プッシュサービスが不審な送信元について運営者に連絡できるようにするものです。自分の `mailto:` のアドレスか `https:` のアドレス（たとえば `https://xexam.example.com`）を使ってください。未設定のときは `XEXAM_ALLOWED_ORIGINS` と `XEXAM_ALLOWED_HOSTS`（IP アドレスでない、ドットを含む最初の名前）から決め、なければ `mailto:admin@localhost` を使い、警告をログに出します。これを拒否するプッシュサービスもあるからです。
- **配信には xexam-ai-service のコンテナーが必要**で、ネットワーク `egress`（インターネットへの出口）にもつながっている必要があります。プッシュサービスと話すのは ai-service だけだからです：`fcm.googleapis.com`、`updates.push.services.mozilla.com`、`web.push.apple.com`、`*.push.apple.com`、`*.notify.windows.com`。外向きの通信を制限している場合は、これらを 443 番ポートで許可してください。それ以外は要りません。変数もポートも要らず、バックエンドは引き続きインターネットに出られません。ai-service がなければ、キューにある通知は有効期間が過ぎて失効し、設定は管理者に配信されていないことを伝えます。
- **https が必要です**。ブラウザーはインストールと通知に https を求めます（第 4 節）。

## 4. スマートフォン、別のパソコン、インターネットから Xexam を開く

既定では、Xexam はローカルマシン（`127.0.0.1`）にのみバインドされるため、<http://localhost:8765> を開けるのは Docker を動かしているマシンだけです。Xexam には自分のログイン機能がありますが、ポートに届く人は誰でもログインページまでたどり着くので、必要な範囲だけ開いてください。

### SSH で別のパソコンから開く（設定不要）

Xexam が、SSH でログインできるサーバー、NAS、仮想マシンで動いている場合は、ご自身のパソコンで次を実行します。

```bash
ssh -L 8765:127.0.0.1:8765 user@server
```

この SSH 接続を開いている間は、ご自身のパソコンのブラウザで <http://localhost:8765> を開けます。サーバー側では何も変わらず、ポートも開きません。

### 同じネットワーク内のスマートフォンやパソコン

これは**信頼できるネットワーク**（自宅の Wi-Fi など）でのみ行ってください。公共のネットワークや共有のネットワークでは行わないでください：

1. Docker を動かしているマシンの LAN 内 IP アドレスを調べます（多くは `192.168.x.x` か `10.x.x.x`）。Windows では `ipconfig` を実行して「IPv4 アドレス」の行を見ます。macOS では `ipconfig getifaddr en0`、Linux では `hostname -I`（通常は最初のアドレス）を実行します。
2. そのアドレスを使って、`.env` に 2 行を書きます：

   ```ini
   XEXAM_BIND=0.0.0.0:8765
   XEXAM_ALLOWED_HOSTS=192.168.1.20      # Docker を動かしているマシンの LAN 内 IP
   ```

3. `docker compose up -d` を実行し、スマートフォン（iPhone では Safari、iOS 15.4 以降）またはもう 1 台のパソコンのブラウザで、そのアドレスとポート 8765（ここでは `http://192.168.1.20:8765`）を開きます。

そのネットワークの外からは、Cloudflare Tunnel（下記）を使ってください。ルーターでポートを転送することは決してしないでください。

### Cloudflare Tunnel でインターネットからアクセスする

想定するシナリオ：Xexam を LAN 内で動かしていて、`cloudflared`（Cloudflare のトンネルクライアント）も同じ LAN 内のいずれかのマシン上にあり（Xexam と同じマシンでなくても構いません）、自分のドメイン名で外から Xexam にアクセスし、**Cloudflare Access** で保護する場合です。バックエンドはもともと外部に公開されていないので、トンネルの向き先は **Nginx**（`XEXAM_BIND` で公開したポート）だけで済みます。

```mermaid
sequenceDiagram
    autonumber
    actor U as あなた（外出先）
    participant CF as Cloudflare<br/>（ドメイン + Access）
    participant T as cloudflared<br/>（LAN 内）
    participant X as Xexam<br/>（LAN 内 ホストIP:8765）

    U->>CF: https://xexam.your-domain.com を開く
    CF-->>U: ログインを要求（Cloudflare Access）
    U->>CF: 認証を通過
    CF->>T: トンネル経由でリクエストを転送
    T->>X: HTTP リクエスト（Host はあなたのドメイン名のまま、または ホストIP:8765 に書き換えられる）
    X->>X: Host が許可リストにあるか確認し、書き込みリクエストでは Origin も確認
    X-->>U: ページ / データ（同じ経路で返る）
    Note over U,X: POST リクエスト（アップロード、試験の提出）が付ける Origin は https://xexam.your-domain.com です<br/>バックエンドはホスト名だけを比較するので、ブロックされません
```

必要な作業は 3 つです：

1. **cloudflared から Nginx に接続できるようにします。** 同じマシン上なら既定のバインドのままにして、トンネルの向き先を `http://localhost:8765` にします。LAN 内の別のマシンなら、`.env` に `XEXAM_BIND=0.0.0.0:8765`（または `192.168.1.20:8765` のような具体的な LAN の IP）と `XEXAM_ALLOWED_HOSTS=xexam.your-domain.com` を設定し、`docker compose up -d` を実行します。
2. Zero Trust ダッシュボードの **Public Hostname**（Networks → Tunnels → お使いのトンネル → Public Hostname）：Subdomain / Domain は `xexam` / `your-domain.com`、Service Type は `HTTP`（HTTPS ではありません）、URL は `host-IP:8765`（例：`192.168.1.20:8765`）。
3. **Cloudflare Access のポリシー** で、**自分と招待した人だけ**を許可します。ポリシーを設定していないドメイン名は、全世界に公開しているのと同じです。

バックエンドが受け取る Host は、トンネルによって変わります（`.env`）：

| トンネルの動作 | 設定 |
|---|---|
| Host がそのままあなたのドメイン名として転送される | `XEXAM_ALLOWED_HOSTS=xexam.your-domain.com` |
| `httpHostHeader` を設定していて、Host が `192.168.1.20:8765` に書き換えられる | `XEXAM_ALLOWED_HOSTS=192.168.1.20` + `XEXAM_ALLOWED_ORIGINS=https://xexam.your-domain.com`（ブラウザの `Origin` は公開ドメイン名のままなので、別途許可する必要があります） |
| 不明 | まず 1 行目のとおりに設定します。拒否（403）されると、ページに、サーバーが受け取った `Host` / `Origin` と、それをどのオプションに入れるべきかが表示されます。それを追加して、もう一度 `docker compose up -d` を実行してください。同じ理由は `docker compose logs backend` と **システムログ** にも出ます |
| ドメイン名を列挙したくなく、前段に Access がある | `XEXAM_ALLOW_ANY_HOST=1`（`Host` をもう検査しません。書き込みリクエストの `Origin` 検査とログインは引き続き有効です） |

Nginx は、ブラウザ（またはトンネル）から届いた `Host` を**そのまま**バックエンドに渡し、`X-Forwarded-*` を空にします。バックエンドが読むのは実際の `Host` だけです。

**レート制限は訪問者ごとに数えます。** Nginx はクライアントのアドレスごとにリクエスト数を制限します：`/api/` は 1 秒あたり 30 リクエストでバースト 120、`/api/upload` は 1 秒あたり 1 リクエストでバースト 5（v3.7 から同時に 4 つまで、全アドレスの合計で 6 つまで）、`/api/figure`（図、v3.7）は 1 秒あたり 60 リクエストでバースト 120、`/api/ai/` は 1 秒あたり 30 でバースト 120 です（[security.md](security.md) の第 9 節）。同梱のトンネルや、プライベートネットワークのプロキシの後ろでは、これは訪問者自身のアドレスなので（3.5 節）、訪問者どうしが相手の制限を使い切ることはありません。制限を共有するのは、`XEXAM_TRUSTED_PROXIES` が `none` のとき、プロキシが信頼する範囲の外にあるとき、`XEXAM_REAL_IP_HEADER` に書いたヘッダーをプロキシが送らないときだけです。また、1 つの家庭や会社の回線の後ろにいる人たちは 1 つのアドレスを共有します。ページを 1 回開くと約 10 リクエスト、システムログのページを開いていると 2 秒ごとに 1 リクエストなので、制限には十分に余裕があります。それでも制限に達した場合、ページは読み込みをやり直し、その後 **リクエストが多すぎます** と表示します（[usage.md](usage.md) の第 19 節）。AI の回答の開始は、代わりにセッションごとに制限されます（1 分に 20 回、バースト 10。回答を始めるものはすべて合わせて数えます：AI チャット、ヒント、解説、要約、学習状況の評価）。多くの問題で続けざまに **AI 解析** をクリックすると、これに達することがあります。そのときはページが数秒待つように伝えます。

**リクエストの大きさと、何も流れない接続（v3.8）。** Nginx が受け付けるのは、普通のリクエストで 64 KB、終わった試験や未完了の試験で 1 MB、AI のリクエストで 256 KB、AI のファイルのインポートで 20 MB、Excel のアップロードで 80 MB です（[security.md](security.md) の第 9 節）。Xexam の前にあるプロキシに変更は要りません。何も流れない接続は 120 秒開いたままにします。cloudflared の 90 秒より長くしてあります。

**トンネルを通した AI チャットと学習支援。** AI チャットと AI+ の学習支援（ヒント、解説、要約）の回答は、server-sent events のストリーム（`text/event-stream`）として届きます。Nginx はこれをバッファせずに渡し、cloudflared もこの種類の内容をバッファしません。また ai-service は、プロバイダーが黙っている間 15 秒ごとに keep-alive のコメントを送り、Cloudflare の約 100 秒の無通信の上限を十分に下回ります。そのため、ネットワークの外からでも文章は少しずつ表示されます。それでも接続が切れた場合（スリープしたスマートフォン、トンネルの再接続）も、回答は書かれて保存され続け、ページは再び Xexam に届いたときにそれを読み込みます。AI 設定のリクエストには時間がかかるものが 1 つあります：**テスト** はモデルの回答を 1 つ待ちます（AI サービスは 90 秒以内に答え、Nginx は最大 100 秒待ちます）。Cloudflare は、そのようなリクエストを約 100 秒で、独自のエラーページとともに終わらせることがあります。それでもテストは AI サービスの中で最後まで行われるので、AI 設定を再読み込みして結果を確認してください。

忘れてはいけないこと：

- ⚠️ **Xexam 自身のログインが、ポートの唯一の鍵です。** `XEXAM_BIND=0.0.0.0:…` や `XEXAM_ALLOW_ANY_HOST=1` を設定すると、ポートに接続できる人は誰でもログインページまでたどり着き、パスワードを試せます（ロックが回を重ねるごとに長くなるので時間はかかりますが、弱いパスワードは弱いままです）。cloudflared だけがこのポートに接続できるようにし、ルーターでポートフォワーディングをしないでください。Linux では、ホストのファイアウォール（ufw、firewalld）は Docker が公開したポートを止められません。`DOCKER-USER` チェーンを使うか、`XEXAM_BIND` に具体的な LAN の IP を指定してください。最も確実なのは、cloudflared と Xexam を同じマシンに置き、既定の `127.0.0.1` のままにすることです。
- 初回ログインで既定の `admin` のパスワードを変更し、ユーザーごとに別々のパスワードを設定してください。
- Cloudflare Access の後ろでは、ログインが 2 回あります（Access、次に Xexam）。Access のログインの有効期限が切れると、アップロードや提出が失敗し、ログインの有効期限が切れている可能性がある、というメッセージが表示されます。ページを再読み込みして、ログインし直してください。途中まで進めた試験や練習はブラウザに保存されているので、失われません。v3.8 からは、接続が戻るとすぐにサーバーにも保存されます。

どこまで検証したか（ありのままに書きます）：

- 移行の際に、本物の Chrome + HTTPS リバースプロキシを使って、**旧 Python 版**に対し、Host の 2 つのケース（Host を保持 / Host を書き換え）でブラウザ操作の一連の流れを検証しました。そのスクリプトは旧 Python コードに依存していたため、旧コードとともに削除しました。
- **新しいスタック**については、`tests/integration/stack_check.py` がリクエストヘッダー単位の検査で「Nginx を通った後でも、Host / Origin ガードが引き続き有効で、`X-Forwarded-*` は信頼されない」ことを確認し、`nginx_check.py` が Host がそのまま透過されることを確認し、レート制限を検査します。
- 本物の Cloudflare では**テストしていません**。初めて公開するときは、上の表の「不明」の行に従い、ページに表示される 403 のメッセージを確認してください。

### スマートフォンでのインストールと通知（v3.1）

- **アプリのインストールと通知には https が必要です。** どちらもブラウザーが提供するのは安全なコンテキストだけです。`https://` のアドレス（たとえば Cloudflare Tunnel 経由、第 4 節）か `localhost` です。`http://192.168.x.x` で開くと、Xexam はこれまでどおり動きますが、設定の **アプリとしてインストール** と **この端末で有効にする** は無効になって理由が表示され、ホームのスマートフォン向けガイドは出ません。
- **iPhone と iPad**：iOS 16.4 以降が必要で、通知は Safari または Chrome からホーム画面に追加したアプリでしか動きません（ガイドが図で手順を示します）。ホーム画面アプリは Safari とは別の**自分のクッキーとストレージ**を持つので、そこでもう一度ログインすると、ログイン中の端末の一覧に 2 台目ができます（v3.8 からは、Safari の未完了の練習もアプリで続けられます。アカウントのものだからです）。Cloudflare Access の内側では、アプリで **もう一度 Access にログイン** し、そのあとでもう一度 Xexam にログインします。
- **Cloudflare Access の内側では**、アップグレード後に 2 つを確かめてください。**インストール** のアイコン（または **ホーム画面に追加**）が出ること、そしてテスト通知が届くことです。ブラウザーは状況によって `/manifest.webmanifest` やアイコンを Access のクッキーなしで取得することがあります。インストールのアイコンが出ない場合は、静的なパス `/manifest.webmanifest`、`/icon-*.png`、`/apple-touch-icon.png`、`/badge-96.png` だけに、アクション **Bypass** の Access ポリシーを追加してください。**`/api/` は決して Bypass にしないでください**（`/sw.js` とサイトのそれ以外も同様です）。これらのパスにデータはありません。
- **Android**（Chrome など）：ブラウザー自身がインストールを提案し、設定の **Xexam をインストール** とガイドの **インストール** はそれを使います。Samsung Internet と Firefox では、ブラウザーのメニューで「インストール」または「ホーム画面に追加」を選びます。
- **確認**：設定 → **通知** → **この端末で有効にする**、次に **テストを送信**。1 分たっても何も届かない場合は、xexam-ai-service のコンテナーが動いていないか、プッシュサービスに届いていません（`docker compose logs ai-service`）。配達役がつながっていないときは、設定が管理者にそう伝えます。
- **Nginx**：フロントエンドのイメージは、専用の `location` ブロックで `/sw.js`（`Cache-Control: no-cache`、専用のセキュリティヘッダーとページと同じ Content-Security-Policy）と `/manifest.webmanifest`（`application/manifest+json`、`no-cache`）を配信します。イメージの Nginx 設定を自分のものに置き換えている場合は、同等の `location = /sw.js` と `location = /manifest.webmanifest` のブロックを 2 つ加え、それぞれにヘッダーを書いてください（独自の `add_header` を持つ `location` は何も継承しません）。

## 5. データ

- 場所：名前付きボリューム `xexam_backend_data` → コンテナ内の `/data/xexam.db`。更新、再作成、コンテナの削除をしても失われません。データベースには、問題集、アカウント、学習記録、v3.8 からは未完了の試験と練習、設定が保存されます。
- バックエンドの動作中は、データベースの隣に SQLite の `xexam.db-wal` と `xexam.db-shm` があります（WAL モード、v0.7 から）。正常に停止すると、バックエンドがすべてを `xexam.db` に書き写し、`xexam.db-wal` を空にします。この 2 つのファイルは空のまま残ることがありますが、害はありません。
- ボリュームには、スキーマ移行の前に書き出したコピー（第 6 節）と、バックアップのコマンドのコピー（下記）を入れた `/data/backups/` フォルダもできることがあります。プログラムが削除するのは、書き終わらなかったコピーと、もう一度失敗したアップグレードが重ねて書いたコピーだけです（v3.5）。それ以外は、自分で削除するまで残ります。中身を見るには：`docker run --rm -v xexam_backend_data:/data alpine ls -l /data /data/backups`。
- **`push-vapid.key`**（v3.1）は、バックエンドのボリュームの `xexam.db` の隣にあります。プッシュサーバーの秘密鍵です（3.6 節）。`xexam.db` にも `backups/` にも**入っておらず**、ボリューム全体のコピーには含まれるので、そのコピーはデータベースと同じように守ってください。
- **AI サービスのデータ**（v0.8）は、専用の名前付きボリューム `xexam_ai_data` → `xexam-ai-service` コンテナ内の `/data` にあります：`xexam-ai.db`（AI 設定、暗号化したプロバイダーのキー、安全上限、チャット、メモ、使用量の統計。WAL モードで、その `-wal` / `-shm` のファイルを伴う）とキーファイル `secret.key`（3.2 節）。v0.9 からは、そのチャットに AI+ の学習機能の練習、試験、記録の要約のチャットも加わり、問題文と AI の回答を含みます。また、ボリュームには、AI のスキーマをアップグレードする前に書き出したコピーのフォルダー `/data/backups/` ができます（第 6 節）。バックエンドはこれを決してマウントせず、ai-service も `xexam_backend_data` を決してマウントしません。
- **ai_auth ボリューム** `xexam_ai_auth` → `/link` には `internal.token` だけが入ります（3.3 節）。バックエンドは読み書きできる形で、ai-service は読み取り専用でマウントします。
- **Xexam の動作中のバックアップ**（v3.8、メインのデータベース）：`docker compose exec backend xexam-backend backup`。だれかが Xexam を使っている間でも、完全なコピー `/data/backups/xexam-manual-<日時>.db` を書き出します。`docker cp xexam-backend:/data/backups/<ファイル> .` で取り出してください。データベースと同じくらいの空きが必要で、古いコピーは自動では削除されません。`XEXAM_SQLITE_JOURNAL=delete` では、コピーを作る間、保存は待たされます。このコピーに `push-vapid.key` と AI のデータは入りません。確かめ方と復元の方法は [database.md](database.md) の第 5 節にあります。
- **すべてのバックアップ**：Xexam を停止し（`docker compose stop`）、**2 つのデータボリュームの両方** をまとめてから、もう一度起動します。コマンドは [database.md](database.md) の第 5 節と 8.4 節にあります。AI のデータベースにはバックアップのコマンドがないので、方法はこれだけです。ボリュームのバックアップには `backups/` も含まれます。
- ⚠️ **Xexam の動作中に `xexam.db`、`xexam.db-wal`、`xexam.db-shm` を 1 つずつ順にコピーしないでください**（`xexam-ai.db` も同じです）。コピーが壊れていることがあり、必要になって初めて気づきます。ファイルをコピーして安全なのは、コンテナが停止している間だけです。v3.7 までのこのページは、そのコピーを勧めていました。バックアップのスクリプトがこの方法なら、上のコマンドに変えてください。
- `xexam_ai_data` のバックアップには、保存した AI のキーを復号するキーファイルが入っています：キーと同じように人に渡さないか、キーがボリュームに入らないよう `XEXAM_AI_SECRET_KEY` を設定してください。削除したチャットは、それより前に作ったバックアップに残ります。`xexam_ai_auth` はバックアップ不要です：空ならバックエンドが新しいトークンを書き込みます。
- Docker を使わずにバックエンドを直接実行する（開発）：[development.md](development.md) を参照してください。

## 6. アップグレード

どのアップグレードも `docker compose pull && docker compose up -d` です（指示がある場合は新しい `docker-compose.yml` を使います。例外は v1.4 へのアップグレードで、ボリューム名が変わり、先に古いデータをコピーする必要があります。下の最初の項目を参照）。新しいバックエンドは、初回の起動時に `/data/backups/` にコピーを書き出してから、データベースをそのスキーマに移行します。このコピーを書き出せない場合（ディスクがいっぱい、権限がないなど）、エラーで終了し、データベースは変更されません。Docker が再起動を繰り返し、起動のたびにもう一度試みます。Nginx は healthy なバックエンドを待つため、起動しません。理由は `docker compose logs backend` で確認できます。**このような更新の後の最初の起動は、数分かかることがあります**。大きなデータベースが遅いディスクにあるときで、コピーと移行がバックエンドの応答より先に実行されるためです。終わったことは `docker compose logs -f backend` で分かります。ヘルスチェックは v3.8 からこのために 10 分待ちます（それまでは約 105 秒）。最後までフロントエンドが起動しなかったときは、`docker compose up -d` をもう一度実行してください。移行のない起動は遅くなりません。先にご自身でもボリュームをバックアップしてください（第 5 節）。ボリュームの外にもコピーがあるほうが安全です。

ai-service も自分のデータベースに同じことをします：v0.9 の ai-service は、最初の起動で、**AI のボリュームの** `/data/backups/`（`xexam-ai-schema<N>-<日時>.db`）にコピーを書き出してから `xexam-ai.db` をアップグレードし（スキーマ 3）、コピーを書き出せないときは起動しません（Xexam のほかの部分は動き続けます。理由は `docker compose logs ai-service` に出ます）。**それぞれのデータベースと同じくらいの空きディスク容量を確保してください**（コピーは完全なファイルです）。また、これらのコピーは時間がたっても削除されず（削除されるのは、もう一度失敗したアップグレードが重ねて書いたコピーだけです）、後で削除したもの（記録、問題集、チャット）も残ることを知っておいてください。それが問題になるときは、古いコピーを自分で削除してください。

**v0.6 以前からの場合は、先に 6 列形式のワークブックを用意してください。** v0.7 からは 6 列形式しかインポートできず、バックエンドは起動のたびに、以前の版の 3 列・4 列形式からインポートした問題をすべて出題停止にします（問題集、学習記録、統計は残ります）。v0.6 以前の問題集はどれもこれらの形式なので、アップグレードの後は、各問題集を 6 列形式のファイルで更新するまで何も練習できません（[usage.md](usage.md) の 13.5 節）。

手順のチェックリスト、その後の確認、ロールバックは [migration.md](migration.md) にあります。

- **v3.8 から v3.9 へ**（migration.md の「v3.8 → v3.9」の節）：3 つのイメージすべてについて `docker compose pull && docker compose up -d`。新しい変数も、`docker-compose.yml` の変更もありません。メインのデータベースはスキーマ 15 から 16 に上がり（バックアップは `xexam_backend_data` の `xexam-schema15-<日時>.db`）、AI のデータベースはスキーマ 12 のままです。v3.8 に戻すときも復元は要りません。
- **v3.7 から v3.8 へ**（migration.md の「v3.7 → v3.8」の節）：3 つのイメージすべてについて `docker compose pull && docker compose up -d`。新しい変数も `docker-compose.yml` の変更もありません。メインのデータベースはスキーマ 14 から 15 へ（バックアップは `xexam_backend_data` の `xexam-schema14-<日時>.db`）、AI のデータベースはスキーマ 11 から 12 へ（バックアップは `xexam_ai_data` の `xexam-ai-schema11-<日時>.db`）移ります。v3.7 に戻すとき：メインのデータベースは復元が不要で、AI のデータベースはコピーか 2 行の SQL が必要です。
- **v3.6 から v3.7 へ**（migration.md の「v3.6 → v3.7」の節）：`docker compose pull && docker compose up -d`。新しい変数も、`docker-compose.yml` の変更もありません。メインのデータベースはスキーマ 13 から 14 に上がります（バックアップは `xexam_backend_data` の `xexam-schema13-<日時>.db`）。AI のデータベースはスキーマ 11 のままです。自分のリバースプロキシがあれば、80 MB のアップロードを許可してください。v3.6 に戻すときも復元は要りません。
- **v3.5 から v3.6 へ**（migration.md の「v3.5 → v3.6」の節）：`docker compose pull && docker compose up -d`。スキーマの変更も、新しい変数も、`docker-compose.yml` の変更もありません。
- **v3.1（または v3.1.1〜v3.4）から v3.5 へ**（migration.md の「v3.1 → v3.5」の節）：`docker compose pull && docker compose up -d`。スキーマの変更も新しい変数もありません。`.env` で `XEXAM_PUSH_SUBJECT` か `XEXAM_PUSH_VAPID_KEY` を設定している場合（古いファイルはバックエンドに渡しません）と、付属の `cloudflared` を使っている場合（新しいバージョンになります）は、新しい `docker-compose.yml` も取得してください。
- **v1.9 から v2.0 へ**（migration.md の「v1.9 → v2.0」の節）：`docker compose pull && docker compose up -d`。compose の変更も新しい変数もありません。データベースの整理で、見た目は変わりません：メインのデータベースはスキーマ 10 から 11 へ（バックアップは `xexam_backend_data` の `xexam-schema10-<日時>.db`）、AI データベースはスキーマ 9 から 10 へ（バックアップは `xexam_ai_data` の `xexam-ai-schema9-<日時>.db`）移ります。メインのデータベースの約 2 倍の空き容量を確保してください。学習記録が多いと最初の起動に時間がかかることがあります。v1.9 に戻すには AI のコピーの復元が必要で、メインのデータベースは不要です。
- **v1.5 から v1.6 へ**（migration.md の「v1.5 → v1.6」の節）：`docker compose pull && docker compose up -d` だけで、compose の変更も新しい変数もありません。メインのデータベースはスキーマ 9 から 10 へ（バックアップは `xexam_backend_data` の `xexam-schema9-<日時>.db`）移り、AI のデータベースはスキーマ 8 のままです（列が 1 つ加わり、バックアップはありません）。一般ユーザーは、管理者が **問題集をダウンロード** にチェックを付けるまで、問題集をダウンロードできません。v1.5 に戻すときも復元は不要です。
- **v1.3（またはそれ以前の版）から v1.4 へ**（migration.md の「v1.3 → v1.4」の節）：**Docker ボリュームの名前が変わります**（`xexam_data` → `xexam_backend_data`、`xexam_link` → `xexam_ai_auth`。マウントパスと変数は変わりません）。そのため `docker compose pull && docker compose up -d` だけでは、Xexam は**空のデータベース**で起動します。新しい `docker-compose.yml` を取り込み、`docker compose pull`、`docker compose down`、`docker run --rm -v xexam_data:/from:ro -v xexam_backend_data:/to alpine sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'`（Portainer では `xexam_data` の中身を同じ方法で `xexam_backend_data` にコピー）、`docker compose up -d` の順に実行します。古いボリュームは手動で削除するまで手つかずのまま残ります。`xexam_link` は不要です（新しいトークンが作られます）。これはそれ以前のどの版にも当てはまり、その版自身の項目の手順に加えて行います。
- **v1.2 から v1.3 へ**（migration.md の「v1.2 → v1.3」の節）：新しい `docker-compose.yml` を推奨します（実際のクライアントアドレス、任意の `cloudflared` サービス）。メインデータベースはスキーマ 7 から 8（バックアップ `xexam-schema7-<日時>.db`）、AI データベースはスキーマ 6 から 7（バックアップ `xexam-ai-schema6-<日時>.db`）に移行します。24 時間以上操作していない管理者はログインし直します。
- **v1.0 から v1.1 へ**（migration.md の「v1.0 → v1.1」の節）：`docker compose pull && docker compose up -d`。compose ファイル、ボリューム、変数は変更しません。主データベースはスキーマ 6 から 7 へ（バックアップ `xexam-schema6-<日付時刻>.db`、ボリューム `xexam_data`）、AI データベースはスキーマ 4 から 6 へ（バックアップ `xexam-ai-schema4-<日付時刻>.db`、ボリューム `xexam_ai_data`）。トークン単位の既定の長さ（回答 3000、メモリー 1000、呼び出し 20000）と新しい呼び出し上限は、アップグレード直後から適用されます。戻すには両方のデータベースのコピーを復元し、v1.0 のイメージを起動します。
- **v0.9.1 から v1.0 へ**（migration.md の 0.9.1 → 1.0 の部分）：`docker compose pull && docker compose up -d` だけで、compose の変更も新しい変数もありません。メインのデータベースは変わりません（スキーマ 6）。AI のデータベースはスキーマ 3 から 4 に（バックアップは `xexam_ai_data` の `xexam-ai-schema3-<日時>.db`。書き込む前に作られ、コピーは空きディスク容量に収まる必要があります）。新しい利用者ごとの AI リクエスト上限（1 分に 5 回、1 時間に 20 回、1 日に 100 回）と回答の長さ（1000 文字）は、管理者を含めてすぐに適用されます。戻るには AI のコピーを復元し、v0.9.1 のイメージを動かします。メインのデータベースは復元の必要がありません。
- **v0.8 から**（migration.md の「v0.8 → v0.9」の節）：`docker compose pull && docker compose up -d` だけで、compose の変更も新しい変数もありません。メインのデータベースはスキーマ 5 から 6 に（バックアップは `xexam_data` の `xexam-schema5-<日時>.db`）、AI のデータベースはスキーマ 2 から 3 に（バックアップは `xexam_ai_data` の `xexam-ai-schema2-<日時>.db`）移ります。ほかはそのままです。AI+ の学習機能は、AI+ 機能を持つアカウントにすぐ表示され、設定するものはありません。戻すとき：メインのデータベースは復元が不要で、AI のデータベースは必要です（下記）。
- **v0.7.5 または v0.7 から**（migration.md の第 1 節）：**新しい `docker-compose.yml` を取得してください**（サービス `ai-service`、3 つ目のイメージ `xexam-ai-service`、ボリューム `xexam_ai_data` と `xexam_ai_auth`、ネットワーク `egress`）。スキーマ v4 → v6、バックアップ `xexam-schema4-<日時>.db`。AI のデータベースは新しく作られます（スキーマ 3）。AI は管理者が設定するまでオフのままです。古い compose ファイルのままでも、AI 以外はすべて動きます：**AI 設定** は開き、ai-service が動いていないと表示し（新しい compose ファイルを使うようにという案内付き）、ユーザー管理の AI+ 機能のスイッチは隠れます。
- **v0.6 から**（migration.md の第 2 節）：スキーマ v3 → v6、バックアップ `xexam-schema3-<日時>.db`、WAL モード、その後に古い形式の問題の出題停止。新しい `docker-compose.yml` も取得してください。新しいファイルでは ai-service が加わり、決まった既定のタイムゾーンを設定しなくなり（ホストに従います。3.1 節）、コンテナのログを制限し（第 8 節）、`.env` で設定されていれば `XEXAM_SQLITE_JOURNAL`、`XEXAM_COOKIE_SECURE`、`XEXAM_LOG`、AI の変数を渡します。これまでのタイムスタンプがホストとは別のタイムゾーンで書かれていた場合は、新しい記録も同じタイムゾーンで続くように、そのタイムゾーンを `.env` の `TZ` に設定してください。追加しなければならない変数はありません。
- **v0.5 または v0.5.1 から**（migration.md の第 3 節）：スキーマ v2 → v6 を一度に、バックアップ `xexam-schema2-<日時>.db`。ログインが新しく加わります：`admin` / `admin` でログインしてください。これまでのデータはすべてこのアカウントのものになります。
- **v0.4 から**（migration.md の第 4 節）：スキーマ v1 → v6 を一度に、バックアップ `xexam-schema1-<日時>.db`。v0.5.1 から、イメージは `ghcr.io` ではなく Docker Hub（`docker.io/yuminspace/…`、公開、ログイン不要）から取得します。お使いの `docker-compose.yml` を新しいファイルに差し替えてください（または、その 2 つの `image:` の行を `docker.io/yuminspace/xexam-backend:latest` と `docker.io/yuminspace/xexam-frontend:latest` に変更します）。ソースからビルドする場合、compose ファイルは `docker/` に移ったので、リポジトリのルートにある `.env` は `docker/.env` に移動してください。

アップグレードの後、`/api/info` には取得したバージョンが表示されます（`"version": "…"`）。2 回目以降の起動では移行は行われません。古い形式の問題の出題停止も、出題停止にするものが残っていなければ何も書き込みません。**ロールバック**とは、`backups/` のコピーを復元して古いイメージを動かすことです（v0.9 から v0.8 へは、コピーが必要なのは AI のデータベースだけです：v0.8 のバックエンドはスキーマ 6 のメインのデータベースをそのまま開きますが、v0.8 の ai-service はスキーマ 3 の AI のデータベースを拒否し、復元するとアップグレード以降に AI が書いたものはすべて失われます）。移行済みのデータベースで古いバージョンを動かすのは、緊急のときだけにしてください。具体的なコマンドは [migration.md](migration.md)、背景は [database.md](database.md) の第 6 節にあります。

### v3.8 の注意点：バックアップ、ディスク、時計

- **バックアップのスクリプトを変えてください**。動作中のサーバーのデータベースのファイルをコピーしている場合です（第 5 節）。
- **使われていない場所はディスクに戻ります**：`xexam.db` の使われていない場所が 64 MB とファイルの半分をどちらも超えていると（図のある問題集を削除した後など）、バックエンドは起動時、応答を始める前に、ファイルを 1 回圧縮します。残るデータの約 2 倍の空きが必要です。足りなければログに警告が出て、すべてこれまでどおり動きます（[database.md](database.md) の第 2 節）。
- **古いコピー**：アップグレードの後、`/data/backups/` にコピーが 2 つ以上あると、その合計の大きさがバックエンドのログに出ます。自動で削除されるものはありません。
- **時計**（サービスを別々のマシンに置くときだけ。第 12 節）：バックエンドと ai-service のマシンの時刻の差は、60 秒以内でなければなりません。それを超えると、AI のリクエストはすべて 503 `ai.backendDown` で終わります。v3.8 からは、ai-service のログが原因を示します：`refused an identity statement because of its time (off by <n> s): the clocks of the backend and ai-service machines must agree`。
- **フロントエンドのイメージの Nginx の設定を自分のものに置き換えている場合**：新しいボディの上限を取り入れてください。とくに `/api/attempt` と `/api/study/saved` の 1 MB の location と、全体の上限が 20 MB より小さいときは `/_ai_auth` の `client_max_body_size 0` です。

### v3.7 の注意点：大きなアップロード、メモリ、ディスク

- **Xexam の前のリバースプロキシ**は、`/api/upload` で 80 MB の本文を許可する必要があります。許可しないと、大きなワークブックは Xexam に届く前に 413 で拒否されます（Nginx なら `client_max_body_size 80m;`）。Xexam の中の Nginx は設定済みです。Cloudflare は Free と Pro のプランで 100 MB まで許可します。
- **メモリ。** Nginx は、アップロードの間、本文を `/tmp`（メモリ上の tmpfs）に置きます。続いてバックエンドがファイルを読み、確定するか、取り消すか、30 分たつまで図を保持します。開いているプレビュー全部で約 192 MB まで使うことがあります。約 80 MB のワークブック 1 つで 3 つのコンテナの合計が約 250 MB、同時に 2 つなら約 560 MB です。これは 1 台のマシンでの試験にもとづく目安で、環境によって変わります。小さなワークブックなら、ずっと少なくて済みます。
- **フロントエンドのコンテナの `/tmp`** には、compose ファイルで大きさの上限を付けていないので、マシンのメモリの半分まで使うことがあります。上限を付ける場合は、同時に行われるアップロード 1 つにつき 80 MB を見込んでください。Nginx が同時に受け付けるのは 1 つのアドレスから 4 つまで、全アドレスの合計で 6 つまでなので、その分は 480 MB あれば足ります。AI でのファイルのインポート 1 件につき、さらに 20 MB を見込んでください。
- **ディスク。** 図は `xexam.db` に入るので、データベースと `backups/` のコピーは、図の大きさの分だけ増えます（[database.md](database.md) の 4.18 節）。

### v3.4 の注意点：3 つのイメージをそろえて更新する

- **3 つのイメージは同じバージョンに**：`xexam-frontend`、`xexam-backend`、`xexam-ai-service` は同じリリースのものを取得して起動してください（`docker compose pull && docker compose up -d` でそうなります）。v3.4 にはスキーマの変更も新しい変数もありません。
- **新しい ai-service と古いバックエンドの組み合わせ**：AI インポートや AI 問題作成で管理者が選んだ分類は、新しい問題集と一緒にバックエンドへ送られます。v3.4 より前のバックエンドはこのキーを拒否するので、ai-service は INFO 行を 1 行書き、キーを外して保存し直します。問題集は未分類で作られます。選んだ分類を使うにはバックエンドも更新してください。
- **初期のリリースから使っているデータベースのアクティビティログ**：v3.1.1～v3.3 のバックエンドのログに `no such index: idx_activity_prune` を含む `activity log retention failed` の行が出ていた場合、そのデータベースにはこのインデックスがありません。v3.4 は最初の起動で足りないアクティビティログのインデックスをすべて追加し（スキーマの変更もバックアップのコピーもなし）、1 時間ごとの整理がまた動きます。最初の整理では、50 万行の上限を超えた行と 90 日より古い拒否されたサインインがまとめて削除されることがあります（ログには `activity log: removed <n> old rows`）。[database.md](database.md) の 6.6 節。

### v1.1 の注意点：インポートのアップロード、メモリ、設定

- **アップロードの経路**：Nginx は `/api/ai/import/upload` だけで 20 MB までの本文を受け付け、`/api/ai/` のほかの部分は小さい上限のままです。前段のリバースプロキシも同じサイズをこの経路で許可しなければ、アップロードは Xexam に届く前に 413 で拒否されます。
- **メモリ**：ai-service は 20 MB のアップロードを同時に最大 4 件（ユーザーごとに 1 件）と、抽出の子プロセス 1 つを保持することがあります。子プロセスは 768 MiB でウォッチドッグに止められます。子プロセスは同じバイナリなので、イメージは変わりません。
- **一時ファイル**：Nginx は要求の間、アップロードの本文を tmpfs（RAM）の一時ディレクトリに保持します。抽出の子プロセスは `/tmp` で動きます。これは compose ファイルでは tmpfs です。
- **設定**：新しい環境変数はありません。インポートのサイズ、1 回のインポート問題数、呼び出しの上限は **AI 設定 › AI 問題集** で設定します。
- **タイムゾーン**：1 日の生成枠は、ai-service のタイムゾーン（その `TZ` 設定。例 `TZ=UTC`）の 0:00 にリセットされます。


## 7. ヘルスチェックと停止

- `xexam-frontend`：`GET /healthz`（Host の許可リストを経由しません）。`xexam-backend`：`xexam-backend healthcheck`（コンテナ内で自分自身に `Host: 127.0.0.1` を付けてアクセスします）。`ai-service`：`xexam-ai-service healthcheck`（127.0.0.1 で自分の `GET /healthz` に問い合わせます。バックエンドもプロバイダーも必要ありません。30 秒ごと）。バックエンドのチェックには 10 分の開始期間があります（v3.8）：大きなデータベースのアップグレードはポートを開く前に実行されるので、この間の失敗は数えず、最初に成功した時点で終わります。バックエンドが healthy になってから Nginx と ai-service が起動します（`depends_on`）。Nginx は ai-service を待ちません。
- バックエンドが落ちたり再起動したりしても、Nginx は終了しません。`/api/` が一時的に JSON の 502（`后端暂时连不上`。「バックエンドに一時的に接続できません」）を返すだけで、バックエンドが復旧すれば自動的に元に戻ります。その間、AI のリクエストには 503 `ai.backendDown` が返ります。
- ai-service がない、停止している、または正常でないときは、`/api/ai/*` が JSON の 502 `ai.unavailable` を返し、AI チャットはメニューから消え（アドレスを直接開いても、AI は今は使えないとしか表示しません。ai-service が接続されていないと分かるのは管理者だけです）、ユーザー管理の AI+ 機能のスイッチは消え（オン・オフの切り替えは 409 `ai.serviceOff` で拒否され、何も変わりません。保存済みのスイッチは保たれます）、**AI 設定** は原因を示す状態パネルとともに開きます。バックエンドが知る仕組み：ai-service が 25 秒ごとに報告します（ハートビート。[architecture.md](architecture.md) の 5 節）。報告が 60 秒ないと、ai-service は接続されていないとみなされ、正常に停止されたときはすぐにそうなります。パネルは 10 秒ごとに再確認し、ai-service が戻った（起動するとすぐ報告します）少し後に、ページは自動的に元に戻ります。それ以外はすべて常に動きます。
- `docker compose stop`：バックエンドは 8 秒以内に正常終了します（Docker は最大 15 秒待ちます）。インポートのトランザクションは、コミットが完了するかロールバックされるかのどちらかになります。そのあと WAL のチェックポイントを実行するので、すべてが `xexam.db` に入り、`xexam.db-wal` は空になります（ログには `WAL checkpoint at shutdown: everything is in xexam.db, the -wal file is empty` と出ます）。クラッシュや `docker kill` の後は `-wal` ファイルが残りますが、SQLite が次の起動時にそれを適用するので、コミット済みのものは失われません。
- ai-service の `docker compose stop`：作成中の回答はすべて終わり、そこまでの文章と一緒に 8 秒以内に保存されます（v3.8 からは、サービスが再起動したとチャットに表示されます。それまでは **停止しました** でした）。その後、最後の「stopping」の報告を送り（バックエンドはすぐに停止中と表示します）、最後のログの行を送り（それぞれ最大 2 秒）、データベースのチェックポイントを実行します。クラッシュで途切れた回答は、次の起動時に中断されたものとして記録されます。

## 8. リソースとイメージ

| | |
|---|---|
| `xexam-frontend` | nginx-unprivileged + 静的ファイル（「Xexam について」のページの更新履歴もその一部）。ポート 8080 で待ち受け。ルートファイルシステムは読み取り専用 |
| `xexam-backend` | 静的リンクされた単一の実行ファイル + tzdata（予備として UTC の `/etc/localtime`）+ `/VERSION`。uid 10001。ルートファイルシステムは読み取り専用で、書き込めるのは `/data`、`/link`、`/tmp` だけ |
| `ai-service` | 静的リンクされた単一の実行ファイル + tzdata + `/VERSION`。uid 10001。ルートファイルシステムは読み取り専用で、書き込めるのは自分の `/data` と `/tmp` だけ（`/link` は読み取り専用）。ネットワーク内の 8766 で待ち受け、公開するポートはなし |
| ネットワーク | `internal`（バックエンド、ai-service、Nginx。外部ネットワークにはアクセスできません）、`public`（Nginx だけ）、`tunnel`（Nginx と任意の `cloudflared`）、`egress`（ai-service と `cloudflared`：外向きのインターネット接続） |
| コンテナのログ | 各コンテナでログドライバー `json-file` を `max-size: 10m`、`max-file: 3` で使うので、Docker が残すログはコンテナごとに最大およそ 30 MB です（制限がないと、Docker はコンテナのログをいつまでも残します） |

## 9. ログ：システムログのページと `docker compose logs`

バックエンドが記録したログを読む場所は 2 つあります。どちらも同じ `XEXAM_LOG`（既定は `info`）で絞り込んだ同じ行を表示します。ai-service は自分のコンテナのログ（`docker compose logs ai-service`。`XEXAM_AI_LOG` で絞り込み）に書き、さらにその行をバックエンドに送ります。システムログでは、それらの行が接頭辞 `AI: ` 付きで表示されます（バックエンドの `docker compose logs backend` には出ません）。

| | **システムログ**（メニュー、管理者のみ） | `docker compose logs backend` |
|---|---|---|
| 場所 | アプリの中、ページ `#/logs`。開いている間は 2 秒ごとに読む（読み込みに失敗すると間隔が延び、最長 10 秒ごと） | サーバー上 |
| 量 | バックエンドが前回起動してからの最新 **2000** 行 | Docker がまだ残しているものすべて：10 MB のファイル最大 3 つ、再起動をまたいで |
| 再起動の後 | 空に戻る（メモリ上にだけあり、データベースには残しません） | 残る |
| ほかに | レベルの絞り込み、検索、**一時停止** / **再開**、**最新へ移動** | Nginx のアクセスログとエラーログ：`docker compose logs frontend`（v0.9 から、アクセスログは各リクエストのパスをクエリ文字列なしで表示します） |

Compose のサービスの名前は `backend`（コンテナは `xexam-backend`）なので、ページの説明のとおり、サーバー上の compose ファイルのあるフォルダで `docker compose logs backend` を実行します。Compose を使わない場合は `docker logs xexam-backend` です。クローンしたリポジトリのルートから実行するときは、`-f docker/docker-compose.yml`（または `-f docker/docker-compose.build.yml`）を付けてください。

ログに含まれるもの：起動時の行（バージョン、データディレクトリ、ジャーナルモード、許可したホスト、AI との接続、既定のパスワードについての注意、アップグレードの行、古い Excel 形式のために出題停止にした問題）、ユーザー名によるログインとアカウントの変更（`user "admin" signed in`、`user "admin" updated user "alex"`。ログインで入力された、アカウントのない名前は決して記録しません）、拒否したアップロードと書き込み、警告とエラーです。パスワード、セッションのトークン、Cookie の値、確認コード、問題文は決して含みません。Host / Origin の確認で拒否したリクエスト、ログインの失敗、アカウントのないユーザー名のロックは、1 回記録したあとは多くても 1 分に 1 回まとめて記録するので、ログインせずに 2000 行からほかの行を押し出すことは誰にもできません。詳細：[security.md](security.md) の第 8 節。

ai-service の行：その起動（`Xexam AI service 0.9.1 listening on 0.0.0.0:8766`、`AI database: /data/xexam-ai.db (journal: wal)`、暗号化キーの出どころ）、接続（`AI link: connected to the main service` は接続ごとに 1 回書かれ、切れたときは `AI link: lost the main service`。そのため長い障害でも、再試行のたびに 1 行ではなく、1 組の行で済みます）、管理者による AI 設定と安全上限のすべての変更、テスト、**AI+ 機能** のスイッチ、管理者による一時停止と再開（行は今も `AI function turned off for user "sam" by admin "admin"`、と `… turned on …` と書かれます）、AI のデータベースのスキーマのアップグレード（バックアップのコピーの名前付き：`Upgraded the AI database to schema 3. A copy of the previous version was saved first: …`。スキーマ 1 または 2 のデータベースのすべてで出ます。開き直しても何も書き込みません）、保存期間の合計（`AI retention: deleted N chats older than D days`）、答えを挙げてしまったために差し止めたヒント（`AI hint withheld because it gave the answer away (user "sam")`。1 分に最大 1 行で、その後 `N more AI hints were withheld since the last report`。文は決して含みません）、バックエンドの学習用ルートの読み取れなかった応答（`AI link: an answer of /internal/ai/question could not be read`。1 分に最大 1 行）、失敗した AI の呼び出し（`AI call failed for user "sam": ai.up.rateLimit (HTTP 429)`。理由ごとに 1 分に最大 1 行）、保存期間、削除されたユーザーのデータの削除、そして管理者がユーザーの AI データを表示または消去したときの監査の行です。キー、内部トークン、プロンプト、回答、チャットのタイトル、メモの内容、問題文、セッションのキー、記録の時刻は決して含みません。ハートビートは行を書きません。バックエンドに届かない間、ai-service は最大 500 行を保持して後から送ります。捨てなければならない行があったときは、`<n> AI log lines were dropped while the main service was unreachable` から始めます。監査の行は決して捨てません。

## 10. 初回起動、アカウント、復旧

- インストールまたはアップグレードの後、Xexam を開いて `admin` / `admin` でログインし、すぐに自分のパスワードを設定してください。それまでは、このページを開ける人なら誰でも既定のパスワードを使えます。既定のパスワードのままの管理者がいる間は、ログインページにそのアカウントの名前が出て、バックエンドの起動のたびに注意が出力されます（`docker compose logs backend`）。
- ほかの人は **ユーザー管理**（メニュー、管理者のみ）で追加し、それぞれが使える問題集を選びます。**問題集を管理できる** 権限を持つユーザーは、問題集をインポートし、自分の問題集を更新・削除できます。
- **AI** はインストールの後はオフです：**AI 設定** で設定し（3.4 節と [usage.md](usage.md) の第 17 節）、その後、AI チャットを使ってよいユーザーの **AI+ 機能** を **ユーザー管理** でオンにします（これらのスイッチが表示されるのは、ai-service が接続されていて、AI 設定で AI+ 機能がオンの間だけです）。新規インストールでは、AI 設定の状態の行は **接続が未設定** で始まります。フリーモード（ユーザーごとに、管理者だけがオンにできます）は **AI 設定** の **AI+ ユーザー** にあり、ここでの設定は要りません。
- **パスワードが分からなくなったとき**：`docker compose exec backend xexam-backend reset-password admin`（Compose を使わない場合：`docker exec xexam-backend xexam-backend reset-password admin`）で新しい仮パスワードが表示されます。アカウントは有効になり、すべての場所でログアウトされ、次のログインで新しいパスワードの設定を求められます。サーバーの動作中でも使えます。
- **パスワードの間違いでロックされたとき**：ログインのロックはバックエンドのメモリ上にあるので、`reset-password`（別のプロセス）では解除できません。ほかの管理者がユーザー管理で **ロック解除** を押すか、バックエンドを再起動します：`docker compose restart backend`。
- Cloudflare Access の背後では 2 回ログインします（Access、次に Xexam）。自宅のネットワークの HTTP でも使えます。セッションの Cookie に `Secure` が付くのは、ページを `https://` で開いたときだけです。`XEXAM_COOKIE_SECURE=1`（第 3 節）は常に `Secure` を付けます。ブラウザが常に HTTPS で Xexam に接続する場合にだけ設定してください。

## 11. リリース

`main` にプッシュすると、[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) がまずバージョン、更新履歴、ドキュメントの検査を行い、続いて 5 グループの検査（フロントエンド、バックエンド、ai-service、Nginx と全スタック、arm64）を実行します。すべて通過した場合にだけ、`xexam-frontend`、`xexam-backend`、`xexam-ai-service` の 3 つのイメージ（amd64 + arm64）を Docker Hub（`docker.io/yuminspace/`、公開）と、公開のミラーとして `ghcr.io/yumin-space/` に公開します。タグはどちらも `latest`、`v<CODE_VERSION>`、`sha-<コミット>` で、対応する GitHub Release も作成します（そのリリースノートには、Docker Hub からの pull コマンドが最初に載ります）。最後にリリースを記録します：`VERSION` の `RELEASE_VERSION` と README のリリースバッジを、ボットが `main` に（早送りできるときは `dev` にも）コミットします。`dev` へのプッシュと `main` へのプルリクエストでは、同じ検査を行うだけで、公開はしません。詳しくは [development.md](development.md) の第 8 節を参照してください。

Docker Hub には、リポジトリのシークレット `DOCKERHUB_USERNAME` と `DOCKERHUB_TOKEN`（**Read & Write** の権限を持つアクセストークン）の 2 つが必要で、必要に応じてリポジトリ変数 `DOCKERHUB_NAMESPACE` も設定できます。シークレットがない場合や、`docker/docker-compose.yml` がその名前空間の Docker Hub のイメージを指していない場合、公開ジョブは何もプッシュせずに止まります。ghcr.io では、新しいイメージ名を初めて公開するとき（たとえば v0.8 の `xexam-ai-service`）に、GitHub のパッケージ設定で、このリポジトリを **Manage Actions access** に追加し、ロールとして **Admin** を選んでください。そうしないとプッシュが拒否されます（`permission_denied: write_package`）。Docker Hub のトークンは、3 つのリポジトリのすべてに書き込めなければなりません。

## 12. サービスを別々のマシンで動かす（v1.9）

既定では 3 つのサービスは 1 台のホストで動きます。フロントエンド、バックエンド、ai-service を別々のマシンに置きたい場合（たとえばフロントエンドを小さな外向けのマシンに、データベースをより信頼できるマシンに）は、マシンごとの compose ファイルを使います。1 台で動かす場合は何も変わらず、[`docker-compose.yml`](../../docker/docker-compose.yml) は従来どおりです。

```
ブラウザー ──> フロントエンドのマシン（Nginx、公開側）
                ├─ /api/    ──> バックエンドのマシン    （XEXAM_BACKEND_UPSTREAM。例：http://10.0.0.2:8765）
                └─ /api/ai/ ──> まずバックエンドに確認（/internal/ai/auth）、次に ai-service のマシン（XEXAM_AI_UPSTREAM。例：http://10.0.0.3:8766）
ai-service のマシン ──> バックエンドのマシン   （XEXAM_AI_BACKEND_URL：状態の報告と必要な確認）
```

バックエンドが ai-service を呼ぶことはありません。フロントエンドがすべての AI リクエストの確認をバックエンドに頼み、ai-service がバックエンドに状態を報告します。そのため ai-service はバックエンドのマシンに届く必要がありますが、バックエンドのマシンは ai-service のアドレスを知る必要がありません。2 つのデータベースは別々のままで、`xexam_backend_data` はバックエンドのマシンだけに、`xexam_ai_data` は ai-service のマシンだけにマウントされます。

### 12.1 手順

1. **プライベートなアドレスを決めます。** たとえばフロントエンド `10.0.0.1`、バックエンド `10.0.0.2`、ai-service `10.0.0.3`。VPN、VLAN、閉じた LAN などのプライベートネットワーク上に置くか、`Host` ヘッダーをそのまま保つ TLS 終端をバックエンドと ai-service の前に置いて、`https://` の上流を使います。
2. **トークンを 1 回だけ決めます**：`openssl rand -hex 32`。バックエンドと ai-service のマシンの `XEXAM_INTERNAL_TOKEN` に同じ値を入れます。
3. **バックエンドのマシン**：[`docker-compose.backend.yml`](../../docker/docker-compose.backend.yml) と、`XEXAM_BACKEND_BIND=10.0.0.2:8765`、`XEXAM_FRONTEND_PEERS=10.0.0.1`、`XEXAM_INTERNAL_TOKEN=...`、`XEXAM_ALLOWED_HOSTS=<ブラウザーが使うホスト名>` を書いた `.env` を用意します（Nginx は Host をそのまま転送し、確認はここで行います）。`docker compose -f docker-compose.backend.yml up -d`。
4. **ai-service のマシン**：[`docker-compose.ai-service.yml`](../../docker/docker-compose.ai-service.yml) に、`XEXAM_AI_BIND=10.0.0.3:8766`、`XEXAM_AI_BACKEND_URL=http://10.0.0.2:8765`、`XEXAM_FRONTEND_PEERS=10.0.0.1`、同じ `XEXAM_INTERNAL_TOKEN` を設定します。
5. **フロントエンドのマシン**：[`docker-compose.frontend.yml`](../../docker/docker-compose.frontend.yml) に、`XEXAM_BACKEND_UPSTREAM=http://10.0.0.2:8765` と `XEXAM_AI_UPSTREAM=http://10.0.0.3:8766`（どちらも必須）、いつもの `XEXAM_BIND`、前段にプロキシやトンネルがあるときは `XEXAM_TRUSTED_PROXIES`（3.5 節）を設定します。`XEXAM_NGINX_RESOLVER` は、上流が Docker のリゾルバーで引けないホスト名のときだけ設定します。
6. 各マシンに必要なのは、`.env` のそのマシン用の行だけです。[`.env.example`](../../docker/.env.example) に、すべてをコメント付きでまとめたブロックがあります。必須の値がないと、`docker compose` は変数名を示すメッセージを出して止まります。

### 12.2 セキュリティの注意

- **プライベートなアドレスに bind し、`0.0.0.0` にはしない。** `XEXAM_BACKEND_BIND` と `XEXAM_AI_BIND` は必須で、そのマシンのプライベートなアドレスにします。Docker は `ufw` や `firewalld` を迂回してポートを公開するため、ホストのファイアウォールでは公開したポートを守れません。守るのはピアのリストです。
- **両方のサービスに `XEXAM_FRONTEND_PEERS`。** これがないと、ポートに届くどのマシンも `X-Real-IP` や `X-Geo-*` を偽装でき、`/internal/ai/auth` にも届いてしまいます。設定すると、それ以外のピアは `404` になり、転送されたヘッダーはリストのアドレスからだけ信用されます。拒否は 1 分に 1 回程度、パスだけ（クエリは含めず）でログに出ます：`refused a request from <ip>: the address is not in XEXAM_FRONTEND_PEERS`。Docker Desktop やユーザーランドプロキシでは、本当のピアの代わりに Docker のゲートウェイのアドレスが見えることがあります。拒否の行にそのアドレスが出たら、それもリストに加えてください。
- **TLS を足さない限り、マシン間の通信は素の `http://` です。** プライベートネットワークの中に留めるか、バックエンドと ai-service の前で TLS を終端し（`Host` ヘッダーを保つリバースプロキシ）、`XEXAM_BACKEND_UPSTREAM`、`XEXAM_AI_UPSTREAM`、`XEXAM_AI_BACKEND_URL` に `https://` を使ってください。
- **許可するホストはバックエンドのマシンで。** Host / Origin の確認はバックエンドのマシンのバックエンドで行われます。4 節と同じように、そこに `XEXAM_ALLOWED_HOSTS`（必要なら `XEXAM_ALLOWED_ORIGINS`）を設定してください。
- **トークン**は両方のマシンで必須です（ファイルでは `XEXAM_INTERNAL_TOKEN_REQUIRED=1`）。パスワードと同じように扱ってください。ai-service はこれで学習データを読めるので（[security.md](security.md) の 11 節）、信頼できるマシンでだけ動かしてください。
- **時計**：両方のマシンの時刻を合わせておいてください（NTP）。60 秒を超えてずれると、AI のリクエストはすべて拒否されます（第 6 節の v3.8 の注意点）。
- **制限**：この構成でもバックエンドのマシンは、ほかのマシンと同じようにインターネットへの外向きの接続ができます（任意の IP 所在地照会のため）。AI プロバイダーと通信するのは ai-service だけです。
- **通知（v3.1）** は既存のリンクを使います。ai-service は `XEXAM_AI_BACKEND_URL` を通じて、出来上がったプッシュのジョブをバックエンドから取りに行きます（`/internal/ai/push/next` と `/push/result`、内部トークン付き）。そのため新しく設定することはありません。ジョブには暗号化された本文と署名済みのヘッダーが入り、鍵は入りません。プッシュの鍵（`push-vapid.key` または `XEXAM_PUSH_VAPID_KEY`）はバックエンドのマシンに残り、ai-service を動かすマシンには、プッシュサービスへのインターネット接続が必要です（3.6 節）。ほかは変わりません。

### 12.3 データボリュームの移動

1 台構成の既存の環境を移すには：停止し、5 節のとおりバックアップし、新しいマシンに**空の**ボリュームを作り（ターゲットのボリュームに余計なファイルがあると混ざります）、`xexam_backend_data` をバックエンドのマシンに、`xexam_ai_data`（`xexam-ai.db`、`secret.key`、`backups/` を含みます）を ai-service のマシンにコピーしてから、3 台を起動します。`xexam_ai_auth` はもう要りません（トークンは環境変数から来ます）。`XEXAM_AI_SECRET_KEY` を設定していた場合は、ai-service のマシンにも設定してください。

### 12.4 確認

- 各マシンで `docker compose -f <ファイル> config -q` を実行すると、ファイルと必須の値を確認できます。
- アプリを開いてサインインし、管理者として **AI 設定** を開きます。状態の報告がバックエンドに届くと AI サービスは接続済みと表示されます（ai-service のログに `AI link: connected to the main service`）。
- フロントエンドのマシンだけがバックエンドと通信しているあいだは、バックエンドのログに `refused a request from` の行は出ません。
