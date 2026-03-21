import * as path from "node:path";
import { loadLocalConfig } from "../config/local.js";
import { loadMasterConfig } from "../config/master.js";
import { MasterConfig } from "../config/types.js";
import { MASTER_CONFIG_FILENAME } from "../config/constants.js";
import { CliError, ConfigNotFoundError } from "../errors.js";
import { atomicWriteJson } from "../helpers.js";

interface MasterConfigInitOptions {
  force: boolean;
}

export async function masterConfigInitCommand(
  opts: MasterConfigInitOptions
): Promise<void> {
  const localConfig = await loadLocalConfig();
  const configPath = path.join(
    localConfig.metaFolderPath,
    MASTER_CONFIG_FILENAME
  );

  // 既存の master-config.json の確認
  if (!opts.force) {
    try {
      await loadMasterConfig(localConfig.metaFolderPath);
      throw new CliError(
        `Master config already exists at ${configPath}. Use --force to overwrite.`
      );
    } catch (err) {
      if (err instanceof ConfigNotFoundError) {
        // ファイルが存在しない → 続行
      } else {
        throw err;
      }
    }
  }

  const masterConfig: MasterConfig = {
    version: 1,
    relayDeviceId: localConfig.relayDeviceId,
    relayAddress: localConfig.relayAddress,
    folders: [],
  };

  await atomicWriteJson(configPath, masterConfig);

  console.log(`Master config created: ${configPath}`);
  console.log(
    "\nEdit this file to add folders, then wait for it to sync to the relay."
  );
  console.log("Example folder entry:");
  console.log(`
  {
    "id": "my-project",
    "label": "My Project",
    "stignore": ["node_modules", "dist", ".git"]
  }`);
}

interface MasterConfigAddFolderOptions {
  label?: string;
  stignore?: string;
}

export async function masterConfigAddFolderCommand(
  folderId: string,
  opts: MasterConfigAddFolderOptions
): Promise<void> {
  const localConfig = await loadLocalConfig();
  const configPath = path.join(
    localConfig.metaFolderPath,
    MASTER_CONFIG_FILENAME
  );

  let masterConfig: MasterConfig;
  try {
    masterConfig = await loadMasterConfig(localConfig.metaFolderPath);
  } catch {
    throw new CliError(
      "Master config not found. Run `quietsync master-config init` first."
    );
  }

  // 重複チェック
  if (masterConfig.folders.some((f) => f.id === folderId)) {
    throw new CliError(
      `Folder "${folderId}" already exists in master config.`
    );
  }

  const label = opts.label ?? folderId;
  const stignore = opts.stignore
    ? opts.stignore.split(",").map((s) => s.trim())
    : undefined;

  masterConfig.folders.push({
    id: folderId,
    label,
    ...(stignore ? { stignore } : {}),
  });

  await atomicWriteJson(configPath, masterConfig);

  console.log(`Added folder "${folderId}" to master config.`);
  if (stignore) {
    console.log(`  .stignore: ${stignore.join(", ")}`);
  }
  console.log(
    "The change will sync to the relay shortly. Then run `quietsync add` on each client."
  );
}
