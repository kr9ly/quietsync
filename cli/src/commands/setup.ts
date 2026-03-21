import * as fs from "node:fs/promises";
import * as path from "node:path";
import { SyncthingClient } from "../syncthing/client.js";
import { removeOldRelayDevices } from "../syncthing/cleanup.js";
import { connectSyncthing } from "../syncthing/connect.js";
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
  url?: string;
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
  const client = await connectSyncthing(opts.url, opts.apiKey);
  console.log("Connected to local Syncthing.");

  // このPCのDevice IDを取得
  const localStatus = (await client.getSystemStatus()) as { myID?: string };
  const localDeviceId = localStatus.myID;

  // --force時: 旧リレーデバイスの削除とフォルダのデバイスリスト更新
  const devices = await client.getDevices();
  if (opts.force) {
    await removeOldRelayDevices(client, devices, relayInfo.deviceId);
  }

  // リレーデバイスをローカルSyncthingに追加
  if (!devices.some((d) => d.deviceID === relayInfo.deviceId)) {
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
  await registerOnRelay(relayInfo, localDeviceId);

  // メタフォルダのセットアップ
  await ensureDir(DEFAULT_META_PATH);
  if (!(await client.getFolder(META_FOLDER_ID))) {
    await client.putFolder({
      id: META_FOLDER_ID,
      label: "QuietSync Meta",
      path: DEFAULT_META_PATH,
      devices: [{ deviceID: relayInfo.deviceId }],
      type: "sendreceive",
      rescanIntervalS: 60,
      fsWatcherEnabled: true,
    });
    console.log("Meta folder configured.");
  } else {
    console.log("Meta folder already configured.");
  }

  // master-config.json の生成・更新
  const masterConfigPath = path.join(DEFAULT_META_PATH, MASTER_CONFIG_FILENAME);
  let masterExists = false;
  try {
    await fs.access(masterConfigPath);
    masterExists = true;
  } catch {
    // file doesn't exist
  }

  if (!masterExists) {
    const masterConfig: MasterConfig = {
      version: 1,
      relayDeviceId: relayInfo.deviceId,
      relayAddress: relayInfo.address,
      folders: [],
    };
    await atomicWriteJson(masterConfigPath, masterConfig);
    console.log("Master config created.");
  } else if (opts.force) {
    // --force時: リレー情報を更新（フォルダ定義は保持）
    const raw = await fs.readFile(masterConfigPath, "utf-8");
    const existing = JSON.parse(raw) as MasterConfig;
    existing.relayDeviceId = relayInfo.deviceId;
    existing.relayAddress = relayInfo.address;
    await atomicWriteJson(masterConfigPath, existing);
    console.log("Master config updated with new relay info.");
  } else {
    console.log("Master config already exists (keeping existing).");
  }

  // ローカル設定ファイルの作成
  const localConfig: LocalConfig = {
    version: CONFIG_VERSION,
    ...(opts.encryptionPassword
      ? { encryptionPassword: opts.encryptionPassword }
      : {}),
    mappings: [],
  };
  await saveLocalConfig(localConfig);

  console.log(`\nSetup complete!`);
  console.log(`  Local config: ${LOCAL_CONFIG_PATH}`);
  console.log(`  Meta folder:  ${DEFAULT_META_PATH}`);
  console.log(`\nNext steps:`);
  console.log(`  1. quietsync start`);
  console.log(`  2. quietsync attach <folder-id> <local-path> --stignore "node_modules,.git"`);
  console.log(`\nTip: Add "quietsync start" to your .bashrc for automatic startup.`);
}

async function registerOnRelay(
  relayInfo: { deviceId: string; address: string; syncthingApiKey: string },
  localDeviceId: string | undefined
): Promise<void> {
  if (!localDeviceId) return;

  const relayIp = relayInfo.address.replace("tcp://", "").replace(/:.*$/, "");
  const relayClient = new SyncthingClient(
    `http://${relayIp}:8384`,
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
