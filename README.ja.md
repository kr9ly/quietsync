# quietsync

[![CI](https://github.com/kr9ly/quietsync/actions/workflows/ci.yml/badge.svg)](https://github.com/kr9ly/quietsync/actions/workflows/ci.yml)

[English](README.md)

> **⚠️ このプロジェクトは開発初期段階であり、作者によるドッグフーディングがまだ完了していません。プロダクション環境での使用は避けてください。**

複数マシン間のセキュアなセルフホスト型ファイル同期 — マシンが同時にオンラインでなくても動作します。

```mermaid
graph LR
  subgraph "PC-A (WSL2)"
    A[Syncthing<br>+ quietsync]
  end
  subgraph "AWS EC2 (常時起動)"
    R[Syncthing<br>+ Tailscale<br>+ EBS gp3]
  end
  subgraph "PC-B (WSL2)"
    B[Syncthing<br>+ quietsync]
  end

  A <-->|Tailscale VPN<br>WireGuard| R
  R <-->|Tailscale VPN<br>WireGuard| B
```

## これは何？

quietsyncは、クラウド同期サービスとセルフホストソリューションのギャップを埋めます:

- **Dropbox/Google Driveと違い** — データは自分のAWSアカウント内に留まる
- **素のSyncthingと違い** — マシンが同時にオンラインでなくても動作（EC2リレーがデータを保持）
- **Gitと違い** — あらゆるファイルタイプを自動同期、手動コミット不要
- **rsyncと違い** — 双方向同期とコンフリクト検出

## 特徴

- **非同期同期** — EC2リレーが常にデータを保持し、次にオンラインになったマシンが取得可能
- **ゼロトラストネットワーキング** — Tailscale (WireGuard) + Syncthing (TLS) の二重暗号化、公開ポートなし
- **リレー側暗号化（検閲耐性）** — Syncthingの Untrusted Device 機能によるオプションのエンドツーエンド暗号化。リレーは暗号化されたデータのみを保存し、AWSレベルの検閲や法的開示要請からデータを保護
- **Infrastructure as Code** — AWSスタック全体をCDKで管理（`npx cdk deploy`）
- **宣言的フォルダ管理** — マスター設定でフォルダを定義、各PCがローカルパスにマッピング
- **自己修復** — Syncthing証明書をS3にバックアップ（再構築してもDevice IDを維持）、EBSの日次スナップショット
- **ヘルスモニタリング** — ディスク/メモリ/プロセスを15分ごとにチェック、CloudWatch Alarm、メールアラート
- **コンフリクト検出** — `quietsync conflicts` でSyncthingのコンフリクトファイルを一覧表示
- **Tailscale auth keyローテーション** — LambdaがOAuth経由で毎日キーを更新、静的シークレット不要
- **テレメトリなし、外部送信なし** — 開発者や第三者にデータを一切送信しない（[ネットワーク通信先の完全なリスト](SECURITY.ja.md#ネットワーク通信)）

## コスト

デフォルトの30GBストレージでの基本コスト（us-east-1）:

| リソース | 月額 |
|---|---|
| EC2 t4g.nano | 約$3.1 |
| EBS gp3 30GB | 約$2.4 |
| EBSスナップショット（7世代） | 約$0.75 |
| CloudWatchカスタムメトリクス | 約$0.90 |
| S3, Lambda, SNS | 約$0 |
| **合計** | **約$7.2/月** |

### ストレージサイズ別コスト

コストはEBSボリュームサイズに応じて変動します。デプロイ時に `-c volumeSizeGb=<サイズ>` で設定可能です。

| ストレージ | EBS | スナップショット* | 合計（固定費込み） |
|---|---|---|---|
| 30 GB（デフォルト） | $2.4 | 約$0.75 | **約$7.2/月** |
| 100 GB | $8.0 | 約$2.5 | **約$14.5/月** |
| 500 GB | $40.0 | 約$12.5 | **約$56.5/月** |
| 1 TB | $80.0 | 約$25.0 | **約$109/月** |

\* EBSスナップショットは増分保存です。実際のコストは日次変更量に依存します。上記は日次変更率約10%・7世代保持での見積もりです。固定費（EC2, CloudWatch等）は約$4.0/月です。

## 前提条件

- CDKブートストラップ済みのAWSアカウント
- [Tailscale](https://tailscale.com/) アカウント（無料プラン可）
- 各クライアントPCにSyncthingがインストール済み
- Node.js 18+

## セットアップ

### 1. Tailscaleの準備

[Tailscale Admin Console](https://login.tailscale.com/admin/settings/keys)（Settings > OAuth clients、スコープ: `devices:write`）でOAuthクライアントを作成。

Tailscale ACLに追加:
```json
"tagOwners": {
  "tag:quietsync-relay": ["autogroup:admin"]
}
```

認証情報をAWSに保存:
```bash
aws secretsmanager create-secret \
  --name "quietsync/tailscale-oauth" \
  --secret-string '{"client_id":"...","client_secret":"..."}'
```

### 2. インフラのデプロイ

```bash
git clone <repo>
cd quietsync
npm install
npx cdk deploy -c alertEmail=you@example.com
```

デプロイ後、初回のauth keyローテーションを実行:
```bash
aws lambda invoke --function-name <RotationFunctionName from output> /dev/stdout
```

### 3. クライアントPCの初期化

各PCにTailscaleとSyncthingをインストールし、以下を実行:

```bash
# Tailscaleの認証（ブラウザログイン、初回のみ）
sudo tailscale up

# quietsync CLIのインストール
cd cli && npm install && npm run build && npm link

# リレーのDevice IDを取得（EC2セットアップログまたはSyncthing GUIから）
# quietsyncの初期化
quietsync init <RELAY-DEVICE-ID> --relay-address tcp://100.x.x.x:22000
```

マスター設定でリレー側暗号化が有効な場合、初期化時にパスワードを設定:
```bash
quietsync init <RELAY-DEVICE-ID> --relay-address tcp://100.x.x.x:22000 \
  --encryption-password "your-secret-password"
```

### 4. フォルダの追加

メタフォルダが同期されたら（`quietsync status` で確認）:

```bash
# 利用可能なフォルダを確認
quietsync status

# フォルダをローカルパスにマッピング
quietsync add my-project ~/projects/my-project

# 各PCで異なるローカルパスを使用可能
# PC-A: quietsync add my-project ~/projects/my-project
# PC-B: quietsync add my-project ~/work/my-project
```

暗号化が有効でパスワード未設定の場合、対話的に入力を求められます。明示的に渡すこともできます:
```bash
quietsync add my-project ~/projects/my-project --encryption-password "your-secret-password"
```

## リレー側暗号化

quietsyncは、Syncthingの [Untrusted (Encrypted)](https://docs.syncthing.net/users/untrusted.html) デバイス機能を使ったオプションのエンドツーエンド暗号化をサポートしています。有効にすると、EC2リレーは暗号化されたデータのみを保存します — インスタンスにrootアクセスがあってもファイルを読むことはできません。

以下から保護します:

- AWSレベルのデータ検閲
- AWSアカウントを対象とした法的開示要請（召喚状等）
- アカウント停止によるデータ漏洩

### 仕組み

```mermaid
graph LR
  subgraph "クライアントPC（信頼済み）"
    F["平文ファイル"]
    S["Syncthing<br>（パスワードで暗号化）"]
    F --> S
  end
  subgraph "EC2リレー（非信頼）"
    E["暗号化blob<br>（receiveEncrypted）"]
  end
  subgraph "別のPC（信頼済み）"
    S2["Syncthing<br>（パスワードで復号）"]
    F2["平文ファイル"]
    S2 --> F2
  end

  S -->|"暗号化転送"| E
  E -->|"暗号化転送"| S2
```

- 暗号化パスワードは各クライアントPCで設定され、リレーには送信されない
- 暗号鍵はフォルダID + パスワードから導出される
- 全クライアントPCで**同じパスワード**を使用する必要がある
- パスワードはローカルの `~/.config/quietsync/local-config.json` にのみ保存される

### 暗号化の有効化

リレー上の master-config.json に `"encryption": true` を設定:

```json
{
  "version": 1,
  "relayDeviceId": "...",
  "relayAddress": "tcp://100.x.x.x:22000",
  "encryption": true,
  "folders": [...]
}
```

各クライアントPCでパスワードを設定:

```bash
# 初期化時に設定
quietsync init <RELAY-DEVICE-ID> --encryption-password "your-secret-password"

# または add 時に設定（未設定なら対話的に入力を求められる）
quietsync add my-project ~/projects/my-project
```

> **警告:** 暗号化パスワードを紛失し、全てのクライアントPCも失われた場合、リレー上のデータは**復元不可能**です。各クライアントPCのローカルファイルは平文のまま保持されるため影響を受けません。

## CLIコマンド

| コマンド | 説明 |
|---|---|
| `quietsync init <device-id>` | このマシンで初期化（初回のみ） |
| `quietsync status` | 全フォルダの同期状態を表示 |
| `quietsync add <id> <path>` | フォルダをローカルディレクトリにマッピング |
| `quietsync remove <id>` | フォルダマッピングを削除（ローカルデータは保持） |
| `quietsync sync` | 全マッピングをSyncthing設定と同期 |
| `quietsync conflicts` | 全フォルダのコンフリクトファイルを一覧表示 |

### 主要なオプション

| オプション | 対象コマンド | 説明 |
|---|---|---|
| `--encryption-password <pw>` | `init`, `add` | リレー側暗号化パスワードの設定 |
| `--relay-address <addr>` | `init` | リレーのSyncthingアドレス (`tcp://ip:port`) |
| `--api-key <key>` | `init` | Syncthing APIキー（デフォルトは自動検出） |
| `--force` | `init`, `add`, `remove` | 既存設定の上書き |

## マスター設定

マスター設定（`master-config.json`）は全同期フォルダを定義し、EC2リレー上に置かれます。専用のSyncthingメタフォルダ経由でクライアントに配布されます。

```json
{
  "version": 1,
  "relayDeviceId": "XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX",
  "relayAddress": "tcp://100.x.x.x:22000",
  "encryption": true,
  "folders": [
    {
      "id": "my-project",
      "label": "My Project",
      "stignore": ["node_modules", "dist", ".next"]
    }
  ]
}
```

| フィールド | 型 | 説明 |
|---|---|---|
| `version` | number | 設定バージョン（現在 `1`） |
| `relayDeviceId` | string | EC2リレーのSyncthing Device ID |
| `relayAddress` | string | リレーのSyncthingリッスンアドレス |
| `encryption` | boolean? | リレー側暗号化の有効化（デフォルト: `false`） |
| `folders[].id` | string | フォルダの一意識別子 |
| `folders[].label` | string | 表示名 |
| `folders[].description` | string? | 任意の説明 |
| `folders[].stignore` | string[]? | `.stignore` ファイルのパターン |

## 障害復旧

| シナリオ | 復旧方法 | クライアント側の対応 |
|---|---|---|
| EBS破損 | 日次スナップショットから復元 | なし |
| EC2インスタンス喪失 | `cdk deploy` — 証明書はS3から復元、同一Device ID | なし（自動再接続） |
| S3 + スナップショット喪失 | `cdk deploy` — 新規Device ID | `quietsync init --force` |

## プロジェクト構成

```
quietsync/
├── bin/quietsync.ts              # CDKアプリエントリポイント
├── lib/quietsync-stack.ts        # AWSインフラ（EC2, S3, Lambda, DLM, CloudWatch）
├── lambda/rotate-auth-key/
│   └── index.mjs                 # Tailscale auth keyローテーション
├── scripts/
│   └── user-data.sh              # EC2ブートストラップ（Tailscale + Syncthing + ヘルスチェック）
├── cli/
│   └── src/
│       ├── index.ts              # CLIエントリ（commander）
│       ├── commands/             # init, status, add, remove, sync, conflicts
│       ├── config/               # マスター/ローカル設定管理
│       ├── syncthing/            # Syncthing REST APIクライアント
│       └── helpers.ts            # ユーティリティ（アトミック書き込み、パスワードプロンプト）
├── cdk.json
└── package.json
```

## セキュリティ

セキュリティモデル、信頼境界、インフラの詳細、ネットワーク通信先の完全なリストについては [SECURITY.ja.md](SECURITY.ja.md) を参照してください。

脆弱性を報告する場合は、公開Issueではなく [Security タブ](https://github.com/kr9ly/quietsync/security) を使用してください。

## ライセンス

MIT
