SECURITY.md (英語) と SECURITY.ja.md (日本語) を生成・更新してください。

## 手順

1. まずプロジェクトの現在の状態を把握するために、以下のファイルを読み取ってください:
   - `lib/quietsync-stack.ts` — インフラ構成（セキュリティグループ、暗号化設定、IAMロール等）
   - `cli/src/syncthing/client.ts` — Syncthing APIクライアント（ネットワーク通信）
   - `cli/src/config/constants.ts` — CLI設定パス
   - `cli/src/config/local.ts` — ローカル設定管理
   - `lambda/rotate-auth-key/index.mjs` — Lambda関数（外部API通信）
   - `scripts/user-data.sh` — EC2ブートストラップ（ネットワーク通信）

2. 読み取った内容を元に、以下の構成でSECURITY.mdを生成してください:

### SECURITY.md構成

- **言語切り替えリンク** (英語版に `[日本語](SECURITY.ja.md)`、日本語版に `[English](SECURITY.md)`)
- **Security Model / セキュリティモデル** — quietsyncがオーケストレーション層であること、セキュリティ責務の委譲先テーブル
- **What quietsync itself does / quietsync自体がやっていること** — コードの責務範囲
- **Trust boundaries / 信頼境界** — mermaid図 + Trusted/Not trusted リスト
- **Infrastructure Security Details / インフラストラクチャのセキュリティ詳細**:
  - Network isolation / ネットワーク分離
  - Encryption at rest / 保存時の暗号化
  - Secrets management / シークレット管理
  - Syncthing certificate persistence / Syncthing証明書の永続化
  - Monitoring / モニタリング
  - EBS snapshots / EBSスナップショット
- **Local CLI Security / ローカルCLIのセキュリティ**
- **Network Communications / ネットワーク通信** — コンポーネント別の通信先完全リスト（通信先・目的・ソースファイル）
- **Known Limitations / 既知の制限事項**
- **Reporting a Vulnerability / 脆弱性の報告** — GitHub Private vulnerability reportingへの案内

## ルール

- SECURITY.md は英語で書く
- SECURITY.ja.md は日本語で書く（技術用語・コマンド・コード例はそのまま）
- コードベースの実態に基づいて正確に記述する（推測で書かない）
- ネットワーク通信先リストはソースコード内の `fetch(`、`curl`、`aws ` コマンドを網羅的に検索して作成する
- 各通信先にはソースファイルへの参照を付ける
- インフラのセキュリティ設定は `lib/quietsync-stack.ts` のコードから正確に読み取る
- 図はmermaid記法（```mermaid コードブロック）で作成する
- 脆弱性報告先はGitHub Security タブ (https://github.com/kr9ly/quietsync/security) を案内する
- 既存のSECURITY.mdがある場合、構成やスタイルを尊重しつつ内容を最新化する
