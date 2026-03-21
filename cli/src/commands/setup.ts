import * as fs from "node:fs/promises";
import * as path from "node:path";
import { SyncthingClient } from "../syncthing/client.js";
import { extractApiKey } from "../syncthing/config-path.js";
import { saveLocalConfig } from "../config/local.js";
import { LocalConfig, MasterConfig } from "../config/types.js";
import {
  CONFIG_VERSION,
  DEFAULT_META_PATH,
  LOCAL_CONFIG_PATH,
  META_FOLDER_ID,
  MASTER_CONFIG_FILENAME,
} from "../config/constants.js";
import { CliError } from "../errors.js";
import { ensureDir, atomicWriteJson } from "../helpers.js";
import { fetchRelayInfo, AwsOptions } from "../aws/ssm.js";

interface SetupOptions extends AwsOptions {
  apiKey?: string;
  url: string;
  encryptionPassword?: string;
  force: boolean;
}

export async function setupCommand(opts: SetupOptions): Promise<void> {
  // 既存設定の確認
  if (!opts.force) {
    try {
      await fs.access(LOCAL_CONFIG_PATH);
      throw new CliError(
        `Already initialized (${LOCAL_CONFIG_PATH} exists). Use --force to reinitialize.`
      );
    } catch (err) {
      if (err instanceof CliError) throw err;
    }
  }

  // SSMからリレー情報を取得
  console.log("Fetching relay info from AWS SSM...");
  const relayInfo = await fetchRelayInfo(opts);
  console.log(`  Relay Device ID: ${relayInfo.deviceId}`);
  console.log(`  Relay Address:   ${relayInfo.address}`);

  // ローカルSyncthing接続
  const apiKey = opts.apiKey ?? (await extractApiKey());
  if (!apiKey) {
    throw new CliError(
      "Could not auto-detect Syncthing API key. Provide it with --api-key."
    );
  }

  const syncthingUrl = opts.url;
  const client = new SyncthingClient(syncthingUrl, apiKey);
  await client.getSystemStatus();
  console.log("Connected to local Syncthing.");

  // このPCのDevice IDを取得
  const localStatus = (await client.getSystemStatus()) as { myID?: string };
  const localDeviceId = localStatus.myID;

  // リレーデバイスをローカルSyncthingに追加
  const devices = await client.getDevices();
  const relayExists = devices.some((d) => d.deviceID === relayInfo.deviceId);
  if (!relayExists) {
    await client.putDevice({
      deviceID: relayInfo.deviceId,
      name: "quietsync-relay",
      addresses: [relayInfo.address],
    });
    console.log("Relay device added to local Syncthing.");
  } else {
    console.log("Relay device already configured.");
  }

  // リレー側にこのPCを登録（auto-accept有効）
  if (localDeviceId) {
    const relayTailscaleIp = relayInfo.address
      .replace("tcp://", "")
      .replace(/:.*$/, "");
    const relayClient = new SyncthingClient(
      `http://${relayTailscaleIp}:8384`,
      relayInfo.syncthingApiKey
    );

    try {
      const hostname = (await import("node:os")).hostname();
      await relayClient.putDevice({
        deviceID: localDeviceId,
        name: hostname,
        addresses: ["dynamic"],
        autoAcceptFolders: true,
      });
      console.log("This device registered on relay (auto-accept enabled).");
    } catch {
      console.log(
        "Warning: Could not register on relay. You may need to accept this device manually."
      );
    }
  }

  // メタフォルダのセットアップ
  const metaFolderPath = DEFAULT_META_PATH;
  await ensureDir(metaFolderPath);

  const existingMeta = await client.getFolder(META_FOLDER_ID);
  if (!existingMeta) {
    await client.putFolder({
      id: META_FOLDER_ID,
      label: "QuietSync Meta",
      path: metaFolderPath,
      devices: [{ deviceID: relayInfo.deviceId }],
      type: "sendreceive",
      rescanIntervalS: 60,
      fsWatcherEnabled: true,
    });
    console.log("Meta folder configured.");
  } else {
    console.log("Meta folder already configured.");
  }

  // master-config.json の生成（setup固有）
  const masterConfigPath = path.join(metaFolderPath, MASTER_CONFIG_FILENAME);
  try {
    await fs.access(masterConfigPath);
    if (!opts.force) {
      console.log("Master config already exists (keeping existing).");
    }
  } catch {
    const masterConfig: MasterConfig = {
      version: 1,
      relayDeviceId: relayInfo.deviceId,
      relayAddress: relayInfo.address,
      folders: [],
    };
    await atomicWriteJson(masterConfigPath, masterConfig);
    console.log("Master config created.");
  }

  // ローカル設定ファイルの作成
  const localConfig: LocalConfig = {
    version: CONFIG_VERSION,
    syncthingApiKey: apiKey,
    syncthingUrl,
    metaFolderPath,
    relayDeviceId: relayInfo.deviceId,
    relayAddress: relayInfo.address,
    ...(opts.encryptionPassword
      ? { encryptionPassword: opts.encryptionPassword }
      : {}),
    mappings: [],
  };
  await saveLocalConfig(localConfig);

  console.log(`\nSetup complete!`);
  console.log(`  Local config: ${LOCAL_CONFIG_PATH}`);
  console.log(`  Meta folder:  ${metaFolderPath}`);
  console.log(
    `\nNext steps:\n  quietsync master-config add-folder <id> --stignore "node_modules,.git"\n  quietsync add <id> <local-path>`
  );
}
