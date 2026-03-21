import { SyncthingClient } from "../syncthing/client.js";
import {
  loadLocalConfig,
  addMapping,
  saveLocalConfig,
} from "../config/local.js";
import { loadMasterConfig, saveMasterConfig } from "../config/master.js";
import { CliError, FolderConflictError } from "../errors.js";
import { resolveAbsolutePath, ensureDir, promptPassword } from "../helpers.js";

interface AddOptions {
  label?: string;
  stignore?: string;
  encryptionPassword?: string;
  force: boolean;
}

export async function attachCommand(
  folderId: string,
  localPath: string,
  opts: AddOptions
): Promise<void> {
  const localConfig = await loadLocalConfig();
  const masterConfig = await loadMasterConfig(localConfig.metaFolderPath);
  const client = new SyncthingClient(
    localConfig.syncthingUrl,
    localConfig.syncthingApiKey
  );

  // S3モードでは暗号化が必須
  if (masterConfig.storageType === "s3" && !masterConfig.encryption) {
    throw new CliError(
      'S3 storage mode requires encryption to be enabled. Set "encryption": true in master-config.json.'
    );
  }

  // マスターにフォルダが存在するか確認、なければ登録
  let masterFolder = masterConfig.folders.find((f) => f.id === folderId);
  if (!masterFolder) {
    const label = opts.label ?? folderId;
    const stignore = opts.stignore
      ? opts.stignore.split(",").map((s) => s.trim())
      : undefined;

    masterFolder = {
      id: folderId,
      label,
      ...(stignore ? { stignore } : {}),
    };
    masterConfig.folders.push(masterFolder);
    await saveMasterConfig(localConfig.metaFolderPath, masterConfig);
    console.log(`Folder "${folderId}" registered in master config.`);
  }

  // パスを正規化
  const absPath = resolveAbsolutePath(localPath);

  // 既存マッピングの確認
  const existingMapping = localConfig.mappings.find(
    (m) => m.folderId === folderId
  );
  if (existingMapping && !opts.force) {
    throw new CliError(
      `Folder "${folderId}" already mapped to "${existingMapping.localPath}". Use --force to overwrite.`
    );
  }

  // Syncthingでの競合確認
  const existingFolder = await client.getFolder(folderId);
  if (existingFolder && existingFolder.path !== absPath && !opts.force) {
    throw new FolderConflictError(folderId, existingFolder.path, absPath);
  }

  // ローカルディレクトリを作成
  await ensureDir(absPath);

  // .stignore を配置
  if (masterFolder.stignore && masterFolder.stignore.length > 0) {
    const { writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const stignorePath = join(absPath, ".stignore");
    try {
      await writeFile(stignorePath, masterFolder.stignore.join("\n") + "\n", {
        flag: "wx",
      });
    } catch {
      // 既に存在する場合はスキップ
    }
  }

  // 暗号化パスワードの解決
  let encryptionPassword: string | undefined;
  if (masterConfig.encryption) {
    encryptionPassword =
      opts.encryptionPassword ?? localConfig.encryptionPassword;

    if (!encryptionPassword) {
      encryptionPassword = await promptPassword(
        "Encryption is enabled. Enter password: "
      );
      if (!encryptionPassword) {
        throw new CliError(
          "Encryption password is required when encryption is enabled."
        );
      }
    }

    if (!localConfig.encryptionPassword) {
      localConfig.encryptionPassword = encryptionPassword;
      await saveLocalConfig(localConfig);
    }
  }

  // Syncthingにフォルダを追加/更新
  const relayDevice: { deviceID: string; encryptionPassword?: string } = {
    deviceID: masterConfig.relayDeviceId,
  };
  if (encryptionPassword) {
    relayDevice.encryptionPassword = encryptionPassword;
  }

  await client.putFolder({
    id: folderId,
    label: masterFolder.label,
    path: absPath,
    devices: [relayDevice],
    type: "sendreceive",
    rescanIntervalS: 60,
    fsWatcherEnabled: true,
  });

  // ローカル設定を更新
  await addMapping(folderId, absPath);

  console.log(`Added: ${folderId} → ${absPath}`);
  console.log("Syncthing will begin syncing shortly.");
}
