/** マスター定義 - EC2上で管理され、メタフォルダ経由で全クライアントに同期 */
export interface MasterConfig {
  version: number;
  relayDeviceId: string;
  relayAddress: string; // e.g. "tcp://100.x.x.x:22000"
  storageType?: "ebs" | "s3"; // リレーのストレージバックエンド（デフォルト: "ebs"）
  encryption?: boolean; // true = リレー上のファイルを暗号化（Syncthing Untrusted Device）
  folders: MasterFolder[];
}

export interface MasterFolder {
  id: string;
  label: string;
  description?: string;
  stignore?: string[];
}

/** ローカルマッピング - 各PC固有の設定 */
export interface LocalConfig {
  version: number;
  syncthingApiKey: string;
  syncthingUrl: string;
  metaFolderPath: string;
  relayDeviceId: string;
  relayAddress: string;
  encryptionPassword?: string; // リレー暗号化パスワード（全フォルダ共通）
  mappings: FolderMapping[];
}

export interface FolderMapping {
  folderId: string;
  localPath: string;
}
