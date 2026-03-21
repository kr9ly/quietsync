README.md (英語) と README.ja.md (日本語) を生成・更新してください。

## 手順

1. まずプロジェクトの現在の状態を把握するために、以下のファイルを読み取ってください:
   - `lib/quietsync-stack.ts` — インフラ構成
   - `cli/src/index.ts` — CLIコマンド定義
   - `cli/src/commands/` — 各コマンドの実装
   - `cli/src/config/` — 設定管理
   - `scripts/user-data.sh` — EC2ブートストラップ
   - `lambda/` — Lambda関数
   - `package.json` — プロジェクト情報
   - `cdk.json` — CDK設定

2. 読み取った内容を元に、以下の構成でREADMEを生成してください:

### README構成

- **プロジェクト名 + 一行説明**
- **言語切り替えリンク** (英語版に `[日本語](README.ja.md)`、日本語版に `[English](README.md)`)
- **アーキテクチャ図** (mermaid記法の ```mermaid コードブロックで記述。GitHub上でネイティブレンダリングされる)
- **What is this? / これは何?** — 他ツールとの比較
- **Features / 特徴** — 機能一覧
- **Cost / コスト** — AWSリソースごとの月額目安
- **Prerequisites / 前提条件**
- **Setup / セットアップ** — Tailscale準備、CDKデプロイ、クライアント初期化、フォルダ追加
- **CLI Commands / CLIコマンド** — コマンド一覧テーブル
- **Master Config / マスター設定** — 設定ファイルの説明とJSON例
- **Disaster Recovery / 障害復旧** — シナリオ別の復旧手順テーブル
- **Project Structure / プロジェクト構成** — ディレクトリツリー
- **License**

## ルール

- README.md は英語で書く
- README.ja.md は日本語で書く（技術用語・コマンド・コード例はそのまま）
- コードベースの実態に基づいて正確に記述する（推測で書かない）
- CLIコマンドはソースコードから正確に拾う
- コスト表は現在のリソース構成を反映する
- Project Structure はファイル構成の実態を反映する
- 既存の README.md がある場合、構成やスタイルを尊重しつつ内容を最新化する
