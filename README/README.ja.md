[English](../README.md) | **日本語** | [简体中文](README.zh-CN.md)

<!-- The release badge shows RELEASE_VERSION from VERSION, the last published release. Do not edit it by hand: the release job of .github/workflows/ci.yml writes it (scripts/set-release-version.py) after the images and the GitHub Release are published. GitHub rounds an image's corners only when it has both width and height, so every badge carries its exact size (in px, from shields.io). -->
<p>
  <a href="../../../releases/latest"><img width="145" height="28" alt="リリース v3.9.1" src="https://img.shields.io/badge/release-v3.9.1-green?style=for-the-badge"></a>
</p>

<p align="center">
  <img width="120" height="120" alt="Xexam のロゴ" src="../frontend/public/icon.svg">
</p>

<p align="center">
  <a href="https://hub.docker.com/r/yuminspace/xexam-frontend"><img width="360" height="28" alt="Docker image yuminspace/xexam-frontend" src="https://img.shields.io/badge/Docker%20Image-yuminspace%2Fxexam--frontend-blue?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-frontend"><img width="150" height="28" alt="Docker stars" src="https://img.shields.io/docker/stars/yuminspace/xexam-frontend?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-frontend"><img width="148" height="28" alt="Docker pulls" src="https://img.shields.io/docker/pulls/yuminspace/xexam-frontend?style=for-the-badge"></a>
</p>
<p align="center">
  <a href="https://hub.docker.com/r/yuminspace/xexam-backend"><img width="352" height="28" alt="Docker image yuminspace/xexam-backend" src="https://img.shields.io/badge/Docker%20Image-yuminspace%2Fxexam--backend-blue?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-backend"><img width="150" height="28" alt="Docker stars" src="https://img.shields.io/docker/stars/yuminspace/xexam-backend?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-backend"><img width="148" height="28" alt="Docker pulls" src="https://img.shields.io/docker/pulls/yuminspace/xexam-backend?style=for-the-badge"></a>
</p>
<p align="center">
  <a href="https://hub.docker.com/r/yuminspace/xexam-ai-service"><img width="369" height="28" alt="Docker image yuminspace/xexam-ai-service" src="https://img.shields.io/badge/Docker%20Image-yuminspace%2Fxexam--ai--service-blue?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-ai-service"><img width="150" height="28" alt="Docker stars" src="https://img.shields.io/docker/stars/yuminspace/xexam-ai-service?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-ai-service"><img width="148" height="28" alt="Docker pulls" src="https://img.shields.io/docker/pulls/yuminspace/xexam-ai-service?style=for-the-badge"></a>
</p>

# Xexam

Xexam は、ブラウザで使うセルフホスト型の問題演習アプリです。ご自身の Excel 問題集をインポートして試験や練習に使い、間違えた問題を復習できます。管理者が AI プロバイダーを接続し、**AI+ 機能** を付与すれば、ユーザーは **AI チャット** で AI モデルに質問できるほか、学習中の AI サポートも使えます：練習中の AI ヒント、練習中と結果ページでの各問題の AI 解説、間違えた問題の AI まとめ、ホームの短い AI 学習状況の評価。途中の試験や練習はアカウントに保存されるので、スマートフォンで始めてパソコンで続けられます。ホームには、学習した日、ランキング、よく間違える問題が並びます。見た目は 2 つあり、ペン画の付いた手書きの見た目とすっきりした通常の見た目を、ボタン 1 つで切り替えられます。パソコンでもスマートフォン（iPhone）でも使えます。

> **作者より（v3.0）** 3.0 から、Xexam はもうそれほど真面目ではありません。「死ぬほど楽しむ」時代の始まりです。知識を苦痛の記録にするのではなく、知識を吸収する快感と楽しさを味わいましょう。

<p align="center">
  <img src="../docs/ja/screenshots/readme/desktop-home.png" alt="ホーム：学習した日、試験・練習、各ページのタイル、ランキング、よく間違える問題" width="100%">
</p>
<p align="center">
  <img src="../docs/ja/screenshots/readme/desktop-result.png" alt="赤ペンの丸とバツが付いた結果ページ" width="49%">
  <img src="../docs/ja/screenshots/readme/desktop-ai-chat.png" alt="AI チャット" width="49%">
</p>
<p align="center">
  <img src="../docs/ja/screenshots/readme/phone-home.png" alt="スマートフォンのホーム" width="24%">
  <img src="../docs/ja/screenshots/readme/phone-quiz.png" alt="スマートフォンの試験ページ" width="24%">
  <img src="../docs/ja/screenshots/readme/phone-result.png" alt="スマートフォンの結果ページ" width="24%">
  <img src="../docs/ja/screenshots/readme/phone-ai-chat.png" alt="スマートフォンの AI チャット" width="24%">
</p>
<p align="center">
  <img src="../docs/ja/screenshots/readme/phone-fx-right.png" alt="スマートフォンの練習で正解：紙吹雪が舞い上がる" width="24%">
  <img src="../docs/ja/screenshots/readme/phone-fx-wrong.png" alt="スマートフォンの練習で不正解：画面に 2 本の爪あと" width="24%">
</p>

## AI 機能のハイライト

**自分の AI プロバイダーをつなぐだけで、Xexam は頼れる学習パートナーに変わります。新しい問題を書き、難しい問題では一緒に考え、あなたの弱点を教えてくれます。**

- **AI で問題作成**：単一選択・複数選択の問題が 30 問以上ある問題集をチェックするだけで、まったく新しい 20 問の問題集ができあがります。どの問題も英語・中国語・日本語で書かれ、答えと解説付きです（単一選択 14 問、複数選択 6 問）。問題集の管理権限を持つユーザーと管理者が、**試験・練習** からも **問題集の管理** からも始められます。
- **AI 間違い練習**：間違いをそのまま練習に変えます。同じユーザーなら、**試験・練習** の **間違いノート** モードでボタンを 1 つ押すだけで、あなたが間違えた問題（10 問以上必要）をもとに新しい 20 問を作ります。
- **AI インポート**：PDF、Word、Excel、PowerPoint、Markdown、TXT、CSV のファイル（既定で最大 20 MB）を渡すだけです。中にある問題はそのまま問題集に（既定で最大 100 問）、ノートやスライドのような学習資料からは、その内容をもとに 20 問を作ります。確認するまで何も保存されません。ファイルは AI プロバイダーに送られ、メモリ上で読むだけで、ディスクには保存されません。
- 練習中の **AI ヒント** と **AI 解説**：ワンタップで、問題の下に **AI+ パネル** が開きます。**AI ヒント** は答えを明かさずに、解き方とその背景にある知識のポイントを示します。**AI 解説** は正解と、それが正しい理由、ほかの選択肢が間違いである理由を伝えます。試験の最中には、AI に関するものは何も表示されません。
- 振り返りの **AI 解説** と **AI まとめ**：結果ページと学習記録のすべての問題に専用の **AI 解説** があります（正解と、ほかの選択肢がなぜ間違いなのか）。**AI まとめ** は記録の間違えた問題を読み、弱い知識のポイント、注意すべき点、次に同じような問題へどう取り組むかをまとめます。
- ホームの **AI 学習状況の評価**：あなたの学び方についての短く前向きなメモと、具体的な次の一歩です。使うのは直近 30 日間の学習記録の数字だけで、問題そのものは見ません。
- **AI チャット**：どんな学習の疑問にも応える本格的なチャットページです。回答は書かれるそばから表示され、ページを閉じても書き続けられます。チャットは保存され、どの回答も **再生成** でき、前の質問を **編集** して送り直し、`‹ 2/3 ›` で版を切り替えられます。推論モデルの思考は折りたためるブロックに表示され、**メモリー** には、AI がその後のチャットで参考にする短いメモが残ります。AI ヒント、AI 解説、AI まとめもすべて AI チャットに保存されるので、そのまま会話を続けられます。AI はいつも **設定** で選んだ言語で答えます。
- **プロバイダーもルールも自分で**（管理者向け、**AI 設定**）：OpenAI 互換 API、Anthropic、Cloudflare AI Gateway を接続できます。接続は保存する前に必ずテストされ、モデルは一覧から選ぶだけで、キーは暗号化して保存されます。機能ごとにモデルと思考の強さを選び、機能ごとにオン・オフを切り替えられます。ユーザーごとの **AI+ 機能**（付与は **ユーザー管理** で）を **一時停止**・**再開** し、使える機能をチェックし、ユーザーごとのリクエスト上限（既定で 1 分 5 回、1 時間 20 回、1 日 100 回）を決め、呼び出しと Token を **AI 使用量** でユーザー別・モデル別・機能別・期間別に追えます。
- **プライバシーも最初から**：AI は専用のデータベースを持つ専用のコンテナ `xexam-ai-service` で動きます。学習機能が問題を送るのはそのボタンを押したときだけで、**AI ヒント** のリクエストに答えが含まれることはありません。使用量の統計に残るのは数字だけで、質問や回答の内容は残りません。管理者がチャットとメモリーを閲覧・削除できることは、AI チャットがすべてのユーザーに伝えます。

AI 機能はすべて任意で、管理者がプロバイダーを接続し、AI+ をオンにして、ユーザーに **AI+ 機能** を付与するまではオフのままです。詳しい使い方：[docs/ja/usage.md](../docs/ja/usage.md)（第 2.1、5.1、6.1、7.1、13.8、13.9、16、17 節）。

---

リポジトリには**問題は含まれていません**。Xexam が提供するのは、問題をインポートし、整理し、練習するための機能だけです。問題集はご自身の Excel ファイルであり、コミットされません（`.gitignore` で除外済み）。スクリーンショットには架空のデモ用問題集を使っており、実際の試験の内容ではありません。

| | |
|---|---|
| 現在のバージョン | **v3.9.1**（[更新履歴](../docs/ja/changelog.md)、またはリポジトリの [Releases](../../../releases) ページを参照。アプリでは：メニュー → **Xexam v3.9.1**） |
| イメージ | 3 つ。Docker Hub（公開、ログイン不要）：`docker.io/yuminspace/xexam-frontend`、`docker.io/yuminspace/xexam-backend`、`docker.io/yuminspace/xexam-ai-service`。タグは `latest` / `v3.9.1` / `sha-<コミット>`（`sha-` のタグは問題の調査用）。ミラー：`ghcr.io/yumin-space/xexam-frontend`、`ghcr.io/yumin-space/xexam-backend`、`ghcr.io/yumin-space/xexam-ai-service`（公開、タグは同じ） |
| CPU アーキテクチャ | `linux/amd64`、`linux/arm64`（同じタグの中から自動的に適切なものが選ばれます） |
| ポート | `8765`（既定ではローカルマシンのみにバインド） |
| ライセンス | [MIT](../LICENSE) |

---

## 目次

- [AI 機能のハイライト](#ai-機能のハイライト)
- [できること](#できること)
- [クイックスタート](#クイックスタート)
- [環境設定](#環境設定)
- [アップグレード](#アップグレード)
- [ドキュメント](#ドキュメント)
- [ライセンス](#ライセンス)
- [更新履歴](#更新履歴)

---

## できること

- **1 つのアカウントを、すべての端末で**（v3.8）：途中の試験や練習は、ログインしているどの端末でも同じです。どの端末からでも続けられ、終えるか破棄すると、すべての端末から消えます。学習記録、間違いノート、設定も自動でそろいます。接続のないときに終えた結果は、接続が戻るとすぐに送信されます。
- **2 つの見た目**（v3.9）：白黒のペン画の付いた手書きの見た目か、すっきりした通常の見た目。画面の色はどちらも同じです（v3.9.1）。**Aa** で切り替えられ、選んだほうはアカウントに保存されて、どの端末でも同じになります。
- **ホーム**：学習した日と、練習がすぐに始まる 2 つのボタン（前回と同じような練習と、間違えた問題の練習。v3.9）、ランキング、よく間違える問題が並びます。
- **試験**：提出するまでは採点されません。提出すると、得点と、間違えた問題（またはすべての問題）ごとに、あなたの回答、正解、解説、覚え方が表示されます。問題の間を自由に移動でき、あとで見直したい問題に印を付けたり、保存して中断し、あとでどの端末からでも続けたりできます。
- **練習**：答えるたびにすぐ答え合わせをして、正解と解説を表示します。正解なら紙吹雪が舞い、不正解なら 2 本の爪痕が少しの間だけ残ります（設定の **正誤エフェクト**、既定はオン）。
- **自分の問題集**：インポートした Excel ブックは、それぞれが独立した問題集になり、ブック内の各ワークシートは、選んで出題できる問題グループになります。ブックは 6 列形式で書きます：問題と答えを英語で、必要なら中国語と日本語でも書きます。保存する前に、インポートで何が変わるかをプレビューで確認できます。2 通りに読める答えは、推測せずに一覧で示します。
- **図**（v3.7）：問題と解説に図を付けられます。Excel ブックで、対応するセルの上に図を置くだけです。使えない図とその理由は、プレビューに表示されます。タップすると全画面で見られ、解説の図は解答と一緒にだけ表示されます。Excel と Word のダウンロードにも図が入ります。
- **問題集の分類**（v3.1）：管理者は問題集を 1 階層の分類にまとめられ、新しい問題集の分類はそれを作るときに選べます。選択画面、絞り込み、ユーザーの問題集アクセスにグループが表示され、分類がなければ何も変わりません。
- **3 つの言語**：画面は英語・中国語・日本語で使え、問題、答え、解説はどれも **English**、**中文**、**日本語** に切り替えられます。
- **学習記録と間違いノート**：試験と練習はすべて回答と一緒に残ります。間違えた問題は、2 回続けて正解するまで、間違いノート（v3.9 から、行を開いて読む一覧）に残ります。試験・練習の **前回と同じ** を押すと、前回のシートがもう一度選ばれます。
- **1 つの Xexam を複数人で**：全員がログインして使い、学習記録と設定は人ごとに分かれます。どのユーザーがどの問題集を見られるか、誰が問題集をインポートできるか（問題集の管理権限）は管理者が決め、管理者は **システムログ** も確認できます。
- **ログイン中の端末**（v3.1）：設定にログインしたすべてのブラウザーが並び、どれでもログアウトできます。管理者もユーザーの端末をログアウトできます。
- **AI チャット**（任意。管理者が設定するまではオフ）：管理者は **AI 設定** で OpenAI 互換 API、Anthropic、Cloudflare AI Gateway のいずれかを接続し、テストして **AI+ 機能** をオンにし、使ってよいユーザーごとに **ユーザー管理** で **AI+ 機能** を付与します。**AI 設定** では、機能を取り上げずに、ユーザーの **AI+ 機能** を **一時停止** したり **再開** したりできます。回答は書かれるそばから表示され（推論モデルが働いている間は **思考中…** と表示）、ページを閉じても書き続けられます。AI は **設定** で選んだ言語で答えます。チャットは保存され（既定では 90 日後に自動で削除）、**メモリー** には、AI がその後のチャットで参考にする短いメモが残ります。**フリーモード**（管理者が **AI 設定** → **AI+ ユーザー** でユーザーごとにオンにします）では、学習アシスタントの指示なしに、回数制限なくモデルと直接話せます。管理者は使用量の統計を見られ、AI+ 機能を持つユーザーのチャットとメモを閲覧・削除できます。このことは AI チャットがすべてのユーザーに伝えます。AI は専用のデータベースを持つ専用のコンテナ `xexam-ai-service` で動き、プロバイダーのキーは暗号化して保存されます。
- **学習中の AI サポート**（**AI+ 機能** のあるユーザー向け。試験の最中は何も表示されません）：練習では、問題の下の **AI+ パネル** に **AI ヒント**（答えを言わずに解き方を示します）と **AI 解説**（答えとその理由）が表示されます。結果ページと学習記録の詳細ページでは **AI 解説**、学習記録と **試験・練習** では間違えた問題の **AI まとめ** があります。回答は **AI チャット** に保存され、AI パネルからは、どのページへも移動しません。ユーザーごとに、AI リクエストの 1 分・1 時間・1 日あたりの上限があり、管理者が設定します。
- **AI 問題集**（**AI+ 機能** と対応する機能のあるユーザー向け）：**AI で問題作成** はチェックした問題集から 20 問の新しい問題集を、英語・中国語・日本語で答えと解説付きで作ります。**AI 間違い練習** は間違えた問題から新しい 20 問を作ります。**AI インポート** は PDF、Word、Excel、PowerPoint、Markdown、TXT、CSV のファイルを読み込み、中に問題があればそのまま問題集に（既定で最大 100 問）、学習資料なら そこから 20 問を作ります。ファイルはメモリー上で読むだけで、保存されません。AI 問題集にはどれも、出どころを示す **AI+** バッジが付きます。
- **通知とインストール**（v3.1）：Xexam をスマートフォンにインストールでき（ホームのガイドが手順を案内します。iPhone は iOS 16.4 以降が必要）、練習や試験が未完了のときのリマインダー、使っている問題集が新しくなった・更新されたときのお知らせ、Xexam が更新されたときのお知らせが届きます。通知は種類ごとの送信時間にだけ、あなたのタイムゾーンで送られます（v3.2。リマインダーは既定で 8:00～24:00）。Xexam の `https` のアドレスと xexam-ai-service のコンテナーが必要です。管理者はユーザー管理の **ユーザー通知** タブで 2 つのスイッチ、**通知機能**（機能全体）と **通知を必須にする**（インストール済みのスマホアプリが最初に許可を求めます）を使えます。管理者自身は制限されません。
- **ブラウザーのタブではなくアプリとして**（v3.3）：スマートフォン、タブレット、パソコンにインストールした Xexam は履歴を 1 件だけ持ち、1 階層ずつ戻ります。iPhone・iPad では下の階層のページで左端からスワイプ、Android では戻るボタン（開いているものを先に閉じ、試験・練習中は保存して中断）、デスクトップのウィンドウでは Alt+←・Cmd+[・マウスの戻るボタン。ブラウザーの「進む」もゴムのような跳ね返りもありません。
- **選択肢を線で消す**（v3.4）：試験でも練習でも、単一選択・複数選択の問題の各選択肢の最後にある小さな青い **ab** を押すと、その選択肢を線で消せます。もう一度押すと元に戻ります（キーボードでは `Shift`+`A`–`H`）。自分用の印で、答えではなく採点もされず、**保存して中断** しても残ります。
- **スマートフォンを優先**：どのページも、スマートフォンの幅で横にスクロールせずに使えます。アイコンのボタンは、押し続けると名前が表示されます。タッチ領域は 44 px 以上です。フッターの中央には、プロジェクトへのリンク付きの 1 行があり、問題と回答がいちばん多くの場所を使います。パソコンのページは、広い画面では中央に寄せられます。

各ページの使い方、練習と結果での AI サポート、AI チャットと AI 設定、Excel の形式、インポートの規則：[docs/ja/usage.md](../docs/ja/usage.md)。

---

## クイックスタート

必要なのは、**Docker**（Compose v2 を含む）が入ったマシン（Windows / macOS / Linux のいずれでも、**x86 でも ARM でも**構いません）とブラウザです。

**1. [`docker-compose.yml`](../docker/docker-compose.yml) をダウンロードします**（このリポジトリの `docker/` フォルダにあります）。新しいフォルダ（例：`xexam`）に保存してください。必要なファイルはこれだけです。いちばん簡単なのは、GitHub でこのファイルを開いて **Download raw file** をクリックする方法です。コマンドラインなら次のとおりです。

```bash
curl -fLO https://raw.githubusercontent.com/Yumin-Space/xexam/main/docker/docker-compose.yml
```

Windows PowerShell では、`curl` の代わりに `curl.exe` と入力します。イメージは公開されているので、pull するのにアカウントも `docker login` も必要ありません。

**2. 起動します。** `docker-compose.yml` があるフォルダで、次を実行します。

```bash
docker compose up -d
```

このコマンドで 3 つのイメージが pull され、**3 つのコンテナ** が起動します：`xexam-frontend`（Nginx、外部から接続できるのはこれだけ）、`xexam-backend`（Rust、インターネットに接続できないプライベートネットワーク内）、`xexam-ai-service`（Rust、AI サービス。インターネットに接続できる唯一のコンテナで、接続するのは管理者が設定した AI プロバイダーを呼び出すときだけです）。25 秒ごとにバックエンドへ報告するので、Xexam は AI が使えるかどうかを把握します。`ai-service` がなくても Xexam は動き、AI チャットが使えないだけで、**AI 設定** には ai-service が動いていないと表示されます。

**3. ログインします。** 同じマシンのブラウザで <http://localhost:8765> を開き、ユーザー名 `admin`、パスワード `admin` でログインします。すると、自分のパスワードを設定するよう求められます。すぐに設定してください。それまでは、このページを開ける人なら誰でも既定のパスワードを使えてしまいます。

**4. 問題集をインポートして、試験を受けます。** メニュー（右上の三本線のボタン）を開いて **Question banks** を選び、Excel ブックをインポートしてから、インポートの完了メッセージにある **Start an exam** を押します（またはメニューで **Exam & practice** を選びます）：[最初の試験](../docs/ja/usage.md#1-最初の試験) を参照してください。画面は最初は英語で表示されます。**Settings** → **Language** で中国語や日本語に切り替えられます（日本語では、これらは **問題集の管理**、**試験を始める**、**試験・練習**、**設定** → **言語** と表示されます）。

**5. AI チャット（任意）。** AI は設定するまでオフです：メニュー → **AI 設定**（ai-service が接続されているかが表示されます）でプロバイダーを選び、そのアドレスとキーを入力し、一覧からモデルを選んで **テスト** し、**AI+ 機能** をオンにします。管理者はすぐに AI チャットを使えます。ほかのユーザーは、**ユーザー管理** でそのユーザーの **AI+ 機能** をオンにすると使えます（そのスイッチは、ai-service が接続されていて AI+ 機能がオンの間だけ表示されます）。手順は [docs/ja/usage.md の第 17 節](../docs/ja/usage.md#17-ai-設定) にあります。

| 操作 | コマンド |
|---|---|
| 最新バージョンに更新 | `docker compose pull` の後に `docker compose up -d`（先に [アップグレード](#アップグレード) を読んでください） |
| 特定のバージョンに固定 | `docker-compose.yml` 内の 3 つのイメージの `:latest` をすべて `:v3.9.1` に変更してから、`docker compose up -d` を実行 |
| 状態を確認 | `docker compose ps`（3 つのコンテナがすべて `healthy` になっていれば正常） |
| 停止 / 再起動 | `docker compose stop` / `docker compose start` |
| ログを見る | `docker compose logs -f backend` と `docker compose logs -f ai-service`（管理者はメニューの **システムログ** でも見られます。AI サービスの行も表示されます） |
| 動いているバージョンとアーキテクチャを確認 | ブラウザで <http://localhost:8765/api/info> を開く |

> ⚠️ **`docker compose down -v` は実行しないでください**：`-v` を付けると 2 つのデータボリュームも一緒に削除されます。`xexam_backend_data`（問題集、ユーザー、学習記録、設定）と `xexam_ai_data`（AI 設定、暗号化したキーとそのキーファイル、チャットとメモ）です。

- **スマートフォンや別のパソコンから**、または **Cloudflare Tunnel でインターネットから** 開く：[docs/ja/deployment.md](../docs/ja/deployment.md) の第 4 節。
- **ソースからイメージをビルドする**（コードを変更するとき）：クローンしたリポジトリで `docker compose -f docker/docker-compose.build.yml up -d --build`。[docs/ja/deployment.md](../docs/ja/deployment.md) の第 2 節を参照してください。
- **バックアップ**：`docker compose exec backend xexam-backend backup` で、Xexam を動かしたまま、メインのデータベースの完全なコピーを作れます（v3.8）。AI のデータも含めてすべてを残すには、Xexam を停止して 2 つのデータボリュームをまとめます。コマンドは [docs/ja/database.md](../docs/ja/database.md) の第 5 節にあります。AI のボリュームには、保存した AI のキーを復号するキーファイルも入っているので、そのバックアップはキーそのものと同じように大切に保管してください。

---

## 環境設定

既定のままなら、何も設定せずに 1 台のパソコンで使えます。変更したいときは、`docker-compose.yml` と同じ場所に `.env` ファイルを作成し（クローンしたリポジトリでは `docker/.env`。テンプレートは [`.env.example`](../docker/.env.example)）、もう一度 `docker compose up -d` を実行してください。compose ファイル自体を編集する必要はありません。

| `.env` の変数名 | 既定 | 役割 |
|---|---|---|
| `XEXAM_BIND` | `127.0.0.1:8765` | 待ち受けるアドレスとポート。`IP:ポート番号` の形式で書きます。既定では本機からのみ接続できます。`0.0.0.0:8765` = ネットワーク内の他のマシンからも接続できます。⚠️ ポート番号だけ（例：`8766`）= すべてのネットワークインターフェースから接続できます |
| `XEXAM_ALLOWED_HOSTS` | 空 | Xexam を開くのに使ってよいドメイン名 / IP。カンマ、スペース、セミコロンのいずれかで区切ります。例：`xexam.example.com,192.168.1.20` |
| `XEXAM_ALLOWED_ORIGINS` | 空 | リバースプロキシが Host をオリジンサーバーのアドレスに書き換える場合にのみ必要です。公開ドメインを `https://` 付きで指定します |
| `XEXAM_ALLOW_ANY_HOST` | `0` | `1` = Host を検査しなくなります（前段にすでに認証がある場合にのみ） |
| `XEXAM_PARSE_TIMEOUT_SECS` | `30` | Excel 1 ファイルの解析にかける最大時間（秒、1〜80） |
| `XEXAM_SQLITE_JOURNAL` | 未設定（WAL） | `delete` = SQLite の従来の DELETE ジャーナルのまま。データボリュームが特殊なストレージ（ネットワークファイルシステムや、Docker にバインドマウントした Windows のフォルダ）にある場合にだけ使います |
| `XEXAM_COOKIE_SECURE` | 未設定 | `1` = セッションの Cookie に常に `Secure` を付けます。Xexam に常に HTTPS で接続する場合にだけ使います |
| `XEXAM_LOG` | 未設定（`info`） | バックエンドのログのフィルター。例：`debug`。空なら `info` |
| `TZ` | 未設定（ホストのタイムゾーン） | Xexam が表示する日時、ホームの「今日」、AI の使用量の統計の日付のタイムゾーン。例：`TZ=UTC` |
| `XEXAM_AI_SECRET_KEY` | 未設定（AI ボリューム内のキーファイル） | 保存した AI プロバイダーのキーを暗号化するキー。32 バイトを 16 進数 64 桁か base64 で書きます。例：`openssl rand -base64 32` の出力。設定するとキーを AI ボリュームから切り離せるので、そのボリュームのコピーだけではキーを復号できません。変更したり失ったりすると、AI のキーを **AI 設定** で入力し直す必要があります |
| `XEXAM_INTERNAL_TOKEN` | 未設定（ai_auth ボリューム内のランダムな Token） | バックエンドと AI サービスが共有する Token。compose ファイルは同じ値を両方に渡します。空白を含まない表示可能な ASCII 文字で 32 文字以上。例：`openssl rand -hex 32` の出力。AI サービス自身のバックエンドへの呼び出し（状態の報告など）の認証にも使われます。この規則に合わない値では AI チャットがオフになります：**AI 設定** には ai-service が接続できないと表示され、ログの行がその理由を伝えます |
| `XEXAM_AI_LOG` | 未設定（`info`） | AI サービスのログのフィルター。`XEXAM_LOG` と同じです |
| `XEXAM_AI_SQLITE_JOURNAL` | 未設定（WAL） | `delete` = AI のデータベースを従来の DELETE ジャーナルのままにします。`XEXAM_SQLITE_JOURNAL` と同じです |
| `XEXAM_TRUSTED_PROXIES` | `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16`（プライベートネットワーク） | `CF-Connecting-IP` と位置ヘッダーを Nginx が信じるプロキシ。レート制限、IP 列、場所が訪問者のものになります。既定値は閉じたプライベートネットワーク向けで、ホストや別のプライベートなマシンの `cloudflared` に設定は要りません。範囲を狭める（例：`172.31.254.2` で同梱の `cloudflared` のみ）か、`none` と書くと誰も信頼しません。空欄や空の値は既定値になります（[deployment](../docs/ja/deployment.md) の 3.5 節） |
| `XEXAM_REAL_IP_HEADER` | `CF-Connecting-IP` | 訪問者のアドレスを持つヘッダー：`CF-Connecting-IP`、`X-Forwarded-For`、`X-Real-IP` |
| `TUNNEL_TOKEN` | 未設定 | 任意の同梱 `cloudflared` サービスのトークン（`docker compose --profile tunnel up -d`） |

compose ファイルがホストの `/etc/localtime` をバックエンドと AI サービスにマウントするので、日時はホストのタイムゾーンに従います。このファイルのないホストや、仮想マシンがたいてい UTC で動いている Docker Desktop（Windows、macOS）では、[docs/ja/deployment.md](../docs/ja/deployment.md) の 3.1 節を読んでください。すべてのオプションの説明は、同じドキュメントの第 3 節にあります。AI プロバイダー、そのアドレス、キー、モデルはここではなく、アプリの **AI 設定** で設定します。

---

## アップグレード

どのアップグレードでも、ポートは同じままです。`docker compose pull` の後に `docker compose up -d`。**v1.3 以前から v1.4 へのアップグレードでは、ボリュームの名前が変わり**（`xexam_data` → `xexam_backend_data`、`xexam_link` → `xexam_ai_auth`）、古いデータをコピーするまで Xexam は空のデータベースで起動します：1. `docker compose down`、2. `docker run --rm -v xexam_data:/from:ro -v xexam_backend_data:/to alpine sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'`、3. `docker compose up -d`（Portainer では、`xexam_data` の中身を同じ方法で `xexam_backend_data` にコピーします）。古いボリュームは、手動で削除するまで残ります。**v3.7 以前から** のアップグレードでは、最初の起動時に、2 つのデータベースがそれぞれコピーを作ってから変換されます。データベースが大きいと数分かかることがあります。v3.8 からの場合、コピーを作ってから変換されるのはメインのデータベースだけで、学習した日のための新しいテーブルが 1 つ加わります。3 つのイメージはそろえて更新し、Xexam を開いたままの端末ではページを再読み込みしてください。先にバックアップを取ってください。各バージョンの手順、バックアップコピー、ロールバックは [docs/ja/migration.md](../docs/ja/migration.md) にあります。

---

## ドキュメント

| ドキュメント | 内容 |
|---|---|
| [使い方](../docs/ja/usage.md) | すべてのページ、試験と練習、学習記録、設定、Excel の形式、インポート、ユーザーとログイン、システムログ、AI チャットと AI 設定、iPhone |
| [デプロイ](../docs/ja/deployment.md) | 起動、環境設定、タイムゾーン、スマートフォンと LAN からのアクセス、Cloudflare Tunnel、AI プロバイダー、バックアップ、ヘルスチェック、ログ、復旧 |
| [移行とロールバック](../docs/ja/migration.md) | すべてのアップグレードの方法と、その確認とロールバック |
| [データベース](../docs/ja/database.md) | メインのデータベースと AI のデータベースのテーブル、問題 id、バックアップと復元、スキーマの移行 |
| [セキュリティ](../docs/ja/security.md) | 脅威モデル、Host / Origin ガード、ログインとロック、権限、アップロードの検査、Nginx の制限。AI サービス：本人の確認、暗号化したキー、管理者に見えるもの |
| [アーキテクチャ](../docs/ja/architecture.md) | フロントエンド、Nginx、バックエンド、AI サービスの組み合わせ方、データの境界、ディレクトリ構成、リクエストの流れ |
| [API](../docs/ja/api.md)（[OpenAPI](../docs/en/openapi.yaml)、英語のみ） | すべてのエンドポイント、AI のルートとそのイベントストリーム、呼び出せる人、エラー |
| [開発](../docs/ja/development.md) | ビルドとテスト（バックエンド、AI サービス、フロントエンド）、スクリーンショットとアイコンのツール、CI とリリース |

---

## ライセンス

Xexam は [MIT ライセンス](../LICENSE) で公開されています。Copyright (c) 2026 Yumin-Space.

このライセンスの対象は、このリポジトリ内のソフトウェアです。リポジトリに試験問題は含まれていません。インポートする問題集はご自身のファイルであり、それを使用してよいかどうかの確認はご自身の責任で行ってください。

---

## 更新履歴

バージョンごとの変更点（新しい順）は [docs/ja/changelog.md](../docs/ja/changelog.md) にあります。
