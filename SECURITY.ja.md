# セキュリティ

[English](SECURITY.md)

## セキュリティモデル

quietsyncは**オーケストレーション層**であり、独自の暗号化・認証・トランスポートセキュリティは実装していません。これらの責務は実績のあるコンポーネントに委譲しています:

| 関心事 | 委譲先 | 詳細 |
|---|---|---|
| ネットワーク暗号化 | [Tailscale](https://tailscale.com/) (WireGuard) | マシン間の全トラフィックはTailscaleのWireGuardトンネルを経由。公開ポートなし。 |
| ファイル転送の暗号化 | [Syncthing](https://syncthing.net/) (TLS 1.3) | SyncthingがWireGuard層の上でTLSによる暗号化を実施。 |
| デバイス認証 | Syncthing Device ID | Syncthingは証明書ベースのDevice IDを使用。明示的にペアリングされたデバイスのみがデータを交換可能。 |
| ネットワークアクセス制御 | Tailscale ACL | Tailscale ACLがデバイス間の通信を制限。リレーには専用タグ（`tag:quietsync-relay`）を使用。 |
| クラウドインフラ | AWS (CDK管理) | 全AWSリソースはInfrastructure as Codeで定義。`lib/quietsync-stack.ts` で監査可能。 |

### quietsync自体がやっていること

quietsync自体のコードは以下に限定されます:

- **CLIオーケストレーション** — JSON設定ファイルの読み書きと、`localhost` 上のSyncthing REST APIの呼び出し
- **AWSインフラ定義** — EC2, S3, Lambda, CloudWatch用のCDKスタック
- **EC2ブートストラップスクリプト** — リレーインスタンスへのTailscale + Syncthingのインストールと設定
- **Lambda関数** — Tailscale OAuth API経由でのauth keyローテーション

### 信頼境界

```
┌─────────────────────────────────────────────────────────┐
│ あなたのAWSアカウント                                     │
│  ┌──────────────┐  ┌──────────┐  ┌───────────────────┐ │
│  │ EC2 (relay)  │  │ S3       │  │ Secrets Manager   │ │
│  │ - Syncthing  │  │ - 証明書  │  │ - Tailscale OAuth │ │
│  │ - Tailscale  │  │          │  │                   │ │
│  └──────────────┘  └──────────┘  └───────────────────┘ │
└─────────────────────────────────────────────────────────┘
         ▲ Tailscale VPN (WireGuard)
         │ 公開ポートなし
┌────────┴────────┐
│ あなたのPC (WSL2)│
│ - Syncthing     │
│ - quietsync CLI │
└─────────────────┘
```

**信頼するもの:**
- あなたのAWSアカウントとIAM権限
- Tailscaleコーディネーションサーバー（鍵交換とACL用）
- Syncthingの暗号的アイデンティティ（Device ID = 証明書のフィンガープリント）

**信頼しないもの:**
- パブリックインターネット — インバウンドポートは開いておらず、全トラフィックはTailscale経由
- quietsync自体 — 同期中のファイル内容にはアクセスせず、全データ転送はSyncthingが直接処理

## インフラストラクチャのセキュリティ詳細

### ネットワーク分離
- EC2セキュリティグループは**インバウンドトラフィックを許可しない**。全ての接続はTailscale（アウトバウンド起点のWireGuardトンネル）経由。
- SyncthingはTailscale IPのみでリッスンし、グローバルディスカバリ・リレー・NATトラバーサルは無効化。

### 保存時の暗号化
- EBSボリュームは暗号化済み（CDKで `encrypted: true`）。
- S3バケットはサーバーサイド暗号化（SSE-S3）とバージョニングを有効化。

### シークレット管理
- Tailscale OAuthクレデンシャルはAWS Secrets Managerに保存（コードや環境変数には含まない）。
- Tailscale auth keyは短命（48時間）で、Lambdaにより毎日ローテーションされ、SSM Parameter Storeに保存。
- 静的なTailscale auth keyは存在しない。

### Syncthing証明書の永続化
- Syncthing証明書（Device IDを決定する）はバージョニング付きでS3にバックアップ。
- クライアントの再ペアリングなしにEC2インスタンスの置き換えが可能。
- 証明書ファイルはEC2インスタンスロールのみがアクセス可能。

### モニタリング
- 15分ごとにヘルスチェックを実行し、ディスク使用率・メモリ使用率・Syncthingプロセス・Tailscale接続を監視。
- リレーが30分以上unhealthyまたはレポート停止でCloudWatch Alarmが発火。
- SNS（メール）経由でアラート通知。

### EBSスナップショット
- DLMによる日次EBSスナップショット（7世代保持）。
- スナップショットはソースボリュームの暗号化を継承。

## ローカルCLIのセキュリティ

- CLIは `localhost` 上のSyncthing REST APIのみと通信。
- Syncthing APIキーは `~/.config/quietsync/local-config.json` にユーザー専用のファイル権限で保存。
- CLIは設定ファイルへのアトミック書き込みを行い、破損を防止。

## ネットワーク通信

quietsyncは開発者やいかなる第三者にも**データを送信しません**。各コンポーネントが通信するエンドポイントの完全なリストは以下の通りです:

### CLI（あなたのPC上で実行）

| 通信先 | 目的 | ソース |
|---|---|---|
| `localhost:8384` (Syncthing REST API) | フォルダ/デバイス設定の管理 | `cli/src/syncthing/client.ts` |

CLIは**外部へのネットワークリクエストを一切行いません**。全ての通信はローカルのSyncthingインスタンスとの間で行われます。

### Lambda（あなたのAWSアカウント内で実行）

| 通信先 | 目的 | ソース |
|---|---|---|
| AWS Secrets Manager API | Tailscale OAuthクレデンシャルの読み取り | `lambda/rotate-auth-key/index.mjs` |
| `api.tailscale.com` | OAuthトークン取得とauth key生成 | `lambda/rotate-auth-key/index.mjs` |
| AWS SSM Parameter Store API | ローテーション済みauth keyの保存 | `lambda/rotate-auth-key/index.mjs` |

### EC2ブートストラップ（インスタンス作成時に1回実行）

| 通信先 | 目的 | ソース |
|---|---|---|
| EC2インスタンスメタデータ (`169.254.169.254`) | リージョンとインスタンスIDの取得 | `scripts/user-data.sh` |
| Ubuntu APTリポジトリ | システムパッケージ | `scripts/user-data.sh` |
| `tailscale.com/install.sh` | Tailscaleのインストール | `scripts/user-data.sh` |
| `apt.syncthing.net` | Syncthingのインストール | `scripts/user-data.sh` |
| AWS SSM Parameter Store API | Tailscale auth keyの読み取り | `scripts/user-data.sh` |
| AWS S3 API | Syncthing証明書のバックアップ/復元 | `scripts/user-data.sh` |
| Tailscaleコーディネーションサーバー | Tailscaleネットワークへの参加 | `scripts/user-data.sh` |

### EC2ヘルスチェック（15分ごとに実行）

| 通信先 | 目的 | ソース |
|---|---|---|
| EC2インスタンスメタデータ (`169.254.169.254`) | リージョンとインスタンスIDの取得 | `scripts/user-data.sh` |
| AWS CloudWatch API | ヘルスメトリクスの送信 | `scripts/user-data.sh` |

### CDKデプロイ（あなたのPC上で1回実行）

| 通信先 | 目的 | ソース |
|---|---|---|
| AWS CloudFormation API | インフラのデプロイ/更新 | CDK標準動作 |

このリストは、コードベース内の `fetch(`、`curl`、`aws ` コマンドを検索することで検証できます。

## 既知の制限事項

- **Syncthing GUIの露出**: リレー上のSyncthing GUIはTailscale IP（`localhost` ではない）でリッスン。Tailscaleネットワーク上の任意のデバイスからアクセス可能。tailnetに信頼できないデバイスが含まれる場合は、Syncthing GUIの認証を追加することを推奨。
- **単一アカウントへの信頼**: 全データは単一のAWSアカウントに保存。AWSアカウントの侵害はリレーと証明書バックアップの侵害を意味する。
- **エンドツーエンド暗号化なし**: ファイルは転送時と保存時に暗号化されるが、EBSボリューム上では暗号化されずに保存される。EC2インスタンス（およびSSH/SSMアクセスを持つ人）は同期ファイルを読み取り可能。

## 脆弱性の報告

quietsyncにセキュリティ脆弱性を発見した場合は、責任ある開示をお願いします:

1. **公開のGitHub Issueは作成しないでください。**
2. このリポジトリの [Security タブ](https://github.com/kr9ly/quietsync/security) から **"Report a vulnerability"** をクリックしてください。
3. 以下の情報を含めてください:
   - 脆弱性の説明
   - 再現手順
   - 想定される影響
4. 48時間以内に受領を確認します。

TailscaleまたはSyncthingの脆弱性については、それぞれのセキュリティチームに直接報告してください:
- Tailscale: https://tailscale.com/security
- Syncthing: https://syncthing.net/security
