import { loadLocalConfig } from "../config/local.js";
import { loadMasterConfig } from "../config/master.js";
import { DEFAULT_META_PATH } from "../config/constants.js";
import { CliError } from "../errors.js";
import { ensureDir } from "../helpers.js";
import { connectSyncthing } from "../syncthing/connect.js";

export async function recoverCommand(): Promise<void> {
  const localConfig = await loadLocalConfig();
  const masterConfig = await loadMasterConfig(DEFAULT_META_PATH);
  const client = await connectSyncthing();

  // S3モードでは暗号化が必須
  if (masterConfig.storageType === "s3" && !masterConfig.encryption) {
    throw new CliError(
      'S3 storage mode requires encryption to be enabled. Set "encryption": true in master-config.json.'
    );
  }

  // 暗号化が有効な場合、パスワードの存在を確認
  const encryptionPassword = masterConfig.encryption
    ? localConfig.encryptionPassword
    : undefined;
  if (masterConfig.encryption && !encryptionPassword) {
    throw new CliError(
      "Encryption is enabled but no password is set. Run `quietsync attach` with --encryption-password to set it."
    );
  }

  const stFolders = await client.getFolders();
  const stFolderMap = new Map(stFolders.map((f) => [f.id, f]));
  const masterMap = new Map(masterConfig.folders.map((f) => [f.id, f]));

  let changes = 0;

  for (const mapping of localConfig.mappings) {
    const stFolder = stFolderMap.get(mapping.folderId);
    const masterFolder = masterMap.get(mapping.folderId);

    if (!masterFolder) {
      console.log(
        `Warning: "${mapping.folderId}" is in local config but not in master. Consider detaching.`
      );
      continue;
    }

    if (!stFolder) {
      await ensureDir(mapping.localPath);

      const relayDevice: { deviceID: string; encryptionPassword?: string } = {
        deviceID: masterConfig.relayDeviceId,
      };
      if (encryptionPassword) {
        relayDevice.encryptionPassword = encryptionPassword;
      }

      await client.putFolder({
        id: mapping.folderId,
        label: masterFolder.label,
        path: mapping.localPath,
        devices: [relayDevice],
        type: "sendreceive",
        rescanIntervalS: 60,
        fsWatcherEnabled: true,
      });
      console.log(`Recovered: ${mapping.folderId} → ${mapping.localPath}`);
      changes++;
    } else if (stFolder.path !== mapping.localPath) {
      console.log(
        `Warning: "${mapping.folderId}" path mismatch. Syncthing: ${stFolder.path}, Local config: ${mapping.localPath}`
      );
    }
  }

  if (changes === 0) {
    console.log(
      "All mappings are already registered in Syncthing. Nothing to recover."
    );
  } else {
    console.log(`\n${changes} folder(s) recovered in Syncthing.`);
  }
}
