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
- **柔軟なストレージバックエンド** — EBS（低レイテンシ、シンプル）とS3（大容量で低コスト、暗号化強制）を選択可能
- **Infrastructure as Code** — AWSスタック全体をCDKで管理（`npx cdk deploy`）
- **自己修復** — EBSの日次スナップショット、`--force` による安全なリレー再構築（旧デバイスの自動削除、ファイル削除なし）
- **ヘルスモニタリング** — ディスク/メモリ/プロセスを15分ごとにチェック、CloudWatch Alarm、メールアラート
- **コンフリクト検出** — `quietsync conflicts` でSyncthingのコンフリクトファイルを一覧表示
- **Tailscale auth keyローテーション** — LambdaがOAuth経由で毎日キーを更新、静的シークレット不要
- **テレメトリなし、外部送信なし** — 開発者や第三者にデータを一切送信しない（[ネットワーク通信先の完全なリスト](SECURITY.ja.md#ネットワーク通信)）

## コスト

ストレージモードによってコストが変わります。固定費（EC2 t4g.nano, CloudWatch, Lambda等）は両モードとも約$4.0/月です。全て us-east-1 の料金です。

### EBSモード（デフォルト）

| ストレージ | EBS ($0.08/GB) | スナップショット* | 合計 |
|---|---|---|---|
| 30 GB（デフォルト） | $2.4 | 約$0.75 | **約$7.2/月** |
| 100 GB | $8.0 | 約$2.5 | **約$14.5/月** |
| 500 GB | $40.0 | 約$12.5 | **約$56.5/月** |
| 1 TB | $80.0 | 約$25.0 | **約$109/月** |

\* EBSスナップショットは増分保存です。日次変更率約10%・7世代保持での見積もり。

### S3モード

| ストレージ | S3 ($0.023/GB) | API呼び出し** | 合計 |
|---|---|---|---|
| 30 GB | $0.69 | 約$0.5 | **約$5.2/月** |
| 100 GB | $2.3 | 約$1 | **約$7.3/月** |
| 500 GB | $11.5 | 約$3 | **約$18.5/月** |
| 1 TB | $23.0 | 約$5 | **約$32/月** |

\*\* S3 API呼び出しコストはファイル数と同期頻度に依存します。中程度の利用を想定した見積もりです。スナップショット不要 — S3は標準で99.999999999%の耐久性を提供します。

### コスト比較一覧

| ストレージ | EBSモード | S3モード | 削減率 |
|---|---|---|---|
| 30 GB | 約$7.2 | 約$5.2 | 28% |
| 100 GB | 約$14.5 | 約$7.3 | 50% |
| 500 GB | 約$56.5 | 約$18.5 | 67% |
| 1 TB | 約$109 | 約$32 | 71% |

### 誰のためのツール？

quietsyncは最安のストレージではありません — プロジェクトファイル同期において**暗号的に保証されたデータ主権**を必要とする開発者のために設計されています。各カテゴリとの位置付け（S3モードの料金）:

| カテゴリ | 一般的なコスト (1 TB) | 誰が鍵を持つか？ | 検証可能か？ |
|---|---|---|---|
| **quietsync（S3モード）** | **約$32/月** | **自分だけ** | はい — オープンソース、セルフホスト |
| 商用クラウドストレージ | 約$7–12/月 | プロバイダー | いいえ |
| E2E暗号化クラウドストレージ | 約$10/月 | プロバイダーが「ゼロ知識」を主張 | まちまち — ソース公開状況に依存 |
| セルフホスト（VPS + Syncthing） | 約$30–50/月 | 自分だけ | はい — ただし手動構築・手動メンテナンス |

**結論:** quietsyncはセルフホストと同等のコストで、自動化されたインフラ管理（`cdk deploy`）を提供します。商用やE2E暗号化サービスはより安価ですが、データや暗号化の主張について第三者を信頼する必要があります。quietsyncでは、暗号鍵は自分のPCにのみ存在します — これはポリシーではなく、暗号の仕組みによって強制されます。

## 前提条件

- CDKブートストラップ済みのAWSアカウント（CDKブートストラップにはAdministratorAccess推奨）
- [Tailscale](https://login.tailscale.com/start) アカウント（無料プラン可）
- 各クライアントPCにSyncthingがインストール済み
- Node.js 18+

## セットアップ

### 1. Tailscaleの準備

[Tailscale](https://login.tailscale.com/start) アカウントを作成します（未作成の場合）。

Tailscale ACLに `tagOwners` を追加します。[Access controls](https://login.tailscale.com/admin/acls/file) ページでJSON editorに切り替え、トップレベルのJSONオブジェクトに以下を追加してください（既存の `tagOwners` テンプレートがコメントアウトされている場合はそれを有効化）:

```json
"tagOwners": {
  "tag:quietsync-relay": ["autogroup:admin"]
}
```

[Tailscale Admin Console](https://login.tailscale.com/admin/settings/oauth)（Tailnet Settings > Trust credentials）でOAuthクライアントを作成。必要なスコープ:
- **Devices Core:** Write
- **Auth keys:** Write

タグに `tag:quietsync-relay` を設定。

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

# EBSモード（デフォルト）
npx cdk deploy -c alertEmail=you@example.com

# またはS3モード（低コスト、暗号化強制）
npx cdk deploy -c alertEmail=you@example.com -c storageType=s3
```

デプロイ後、初回のauth keyローテーションを実行:
```bash
aws lambda invoke --function-name <RotationFunctionName from output> /dev/stdout
```

EC2リレーのセットアップ完了まで数分待ちます。

### 3. 最初のPCのセットアップ

最初のPCにTailscaleとSyncthingをインストールし、以下を実行:

```bash
# Tailscaleの認証（ブラウザログイン、初回のみ）
sudo tailscale up

# quietsync CLIのインストール
cd cli && npm install && npm run build && npm link

# Syncthingを起動（quietsyncが管理）
quietsync start

# quietsyncのセットアップ（リレー情報はAWSから自動取得）
quietsync setup --aws-profile <profile> --aws-region <region>
```

`.bashrc` に追加して自動起動を設定:
```bash
echo 'quietsync start' >> ~/.bashrc
```

### 4. フォルダの接続

```bash
# フォルダを接続（マスター設定に自動登録 + ローカルパスにマッピング）
quietsync attach my-project ~/projects/my-project --stignore "node_modules,dist,.git"

# 同期状態を確認
quietsync status
```

### 5. 追加PCの接続

追加の各PCで:

```bash
sudo tailscale up
cd cli && npm install && npm run build && npm link

quietsync start

# リレーに接続（マスター設定は自動同期）
quietsync connect --aws-profile <profile> --aws-region <region>

# マスター設定の同期を待ってからフォルダを接続
quietsync status
quietsync attach my-project ~/work/my-project
```

このマシンでも `.bashrc` に `quietsync start` を追加してください。

## ストレージモード

quietsyncはEC2リレーのストレージバックエンドとして2つのモードをサポートしています。デプロイ時に `-c storageType=ebs`（デフォルト）または `-c storageType=s3` で選択します。

### EBSモード（デフォルト）

```bash
npx cdk deploy                          # 30GBデフォルト
npx cdk deploy -c volumeSizeGb=100      # カスタムサイズ
```

SyncthingのデータをEC2インスタンスに接続されたEBS gp3ボリュームに直接保存します。

- **パフォーマンス:** 低レイテンシ、ネイティブファイルシステム — Syncthingにとって最適な同期速度
- **障害復旧:** 自動EBSスナップショット（日次、デフォルト7世代）
- **暗号化:** オプション（master configで `"encryption": true`）
- **推奨用途:** 小〜中規模のデータ（約100 GBまで）、同期速度を重視するユーザー

### S3モード

```bash
npx cdk deploy -c storageType=s3
```

Syncthingのデータを専用S3バケットに保存し、[mountpoint-s3](https://github.com/awslabs/mountpoint-for-amazon-s3)（AWS公式S3 FUSEクライアント）でEC2インスタンスにマウントします。

- **パフォーマンス:** メタデータ操作（ファイル一覧、リネーム等）のレイテンシがEBSより高い。特に小ファイルが多い場合に同期が遅くなる。大ファイルのスループットは同等。
- **障害復旧:** スナップショット不要 — S3は99.999999999%（イレブンナイン）の耐久性をネイティブに提供
- **暗号化:** 常に必須（CLIが `"encryption": true` を強制）。S3はEBSより広いアクセス面を持つため（API経由でアクセス可能）、データ保護のため暗号化が義務付けられています。
- **推奨用途:** 大容量データ（100 GB以上）、コスト重視のデプロイ、検閲耐性を重視するユーザー

### 比較

| | EBSモード | S3モード |
|---|---|---|
| ストレージコスト | $0.08/GB/月 | $0.023/GB/月 |
| スナップショット | 必要（自動構成） | 不要 |
| 1 TBでのコスト | 約$109/月 | 約$32/月 |
| 同期レイテンシ | 低い | 高め（FUSEオーバーヘッド） |
| ファイル一覧速度 | 高速 | 低速（S3 API呼び出し） |
| 大ファイルスループット | 高速 | 同等 |
| 暗号化 | オプション | **必須** |
| ルートボリューム | 設定可能（デフォルト30 GB） | 固定8 GB（OS専用） |
| 耐久性 | 99.999%（EBS）+ スナップショット | 99.999999999%（S3） |

> **注意:** 既存のデプロイメントでストレージモードを変更するには手動のデータ移行が必要です。初回デプロイ前にストレージモードを選択してください。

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
- パスワードはローカルの `~/.quietsync/local-config.json` にのみ保存される

### 暗号化の有効化

セットアップ時またはコネクト時にパスワードを設定:

```bash
quietsync setup --encryption-password "your-secret-password" --aws-profile ...
```

またはフォルダ接続時に設定（未設定なら対話的に入力を求められる）:
```bash
quietsync attach my-project ~/projects/my-project
```

> **警告:** 暗号化パスワードを紛失し、全てのクライアントPCも失われた場合、リレー上のデータは**復元不可能**です。各クライアントPCのローカルファイルは平文のまま保持されるため影響を受けません。

## CLIコマンド

| コマンド | 説明 |
|---|---|
| `quietsync start` | Syncthingをバックグラウンドで起動（冪等、`.bashrc` に追加可能） |
| `quietsync stop` | quietsyncが管理するSyncthingを停止 |
| `quietsync setup` | 最初のマシンをセットアップ（リレー情報取得、マスター設定作成） |
| `quietsync connect` | 追加マシンを接続（リレー情報取得、マスター設定は自動同期） |
| `quietsync attach <id> <path>` | フォルダをローカルディレクトリに接続（未登録なら自動登録） |
| `quietsync detach <id>` | フォルダをこのマシンから切断（ローカルファイルは保持） |
| `quietsync status` | 全フォルダの同期状態を表示 |
| `quietsync recover` | 全フォルダマッピングをSyncthingに再登録（障害復旧） |
| `quietsync conflicts` | 全フォルダのコンフリクトファイルを一覧表示 |

### 主要なオプション

| オプション | 対象コマンド | 説明 |
|---|---|---|
| `--aws-profile <profile>` | `setup`, `connect` | SSMアクセス用のAWSプロファイル名 |
| `--aws-region <region>` | `setup`, `connect` | AWSリージョン |
| `--encryption-password <pw>` | `setup`, `connect`, `attach` | リレー側暗号化パスワードの設定 |
| `--stignore <patterns>` | `attach` | 新規フォルダのカンマ区切り.stignoreパターン |
| `--label <label>` | `attach` | 新規フォルダの表示名 |
| `--force` | `setup`, `connect`, `attach`, `detach` | 再初期化（旧リレーデバイスの削除、フォルダデバイスリストの更新） |

## 障害復旧

### EBSモード

| シナリオ | 復旧方法 | クライアント側の対応 |
|---|---|---|
| EBS破損 | 日次スナップショットから復元 | なし |
| EC2インスタンス喪失 | `cdk deploy`（新規Device ID） | 各PCで `quietsync setup --force` または `connect --force` |

### S3モード

| シナリオ | 復旧方法 | クライアント側の対応 |
|---|---|---|
| EC2インスタンス喪失 | `cdk deploy`（新規Device ID、データはS3に保持） | 各PCで `quietsync setup --force` または `connect --force` |
| S3データバケット喪失 | データ喪失、クライアントPCから再同期 | `quietsync recover` |

`--force` はローカルSyncthingから旧リレーデバイスを自動削除し、全フォルダのデバイスリストを新リレーに更新します。Syncthingは新Device IDを初回接続として扱い、ファイル削除ではなくマージを行うため、ファイル削除の伝播を防ぎます。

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
│       ├── commands/             # start, stop, setup, connect, attach, detach, recover, status, conflicts
│       ├── config/               # マスター/ローカル設定管理
│       ├── syncthing/            # Syncthing REST APIクライアント
│       ├── aws/                  # AWS SSM連携
│       └── helpers.ts            # ユーティリティ（アトミック書き込み、パスワードプロンプト）
├── cdk.json
└── package.json
```

## セキュリティ

セキュリティモデル、信頼境界、インフラの詳細、ネットワーク通信先の完全なリストについては [SECURITY.ja.md](SECURITY.ja.md) を参照してください。

脆弱性を報告する場合は、公開Issueではなく [Security タブ](https://github.com/kr9ly/quietsync/security) を使用してください。

## ライセンス

MIT
