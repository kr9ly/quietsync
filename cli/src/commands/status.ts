import { loadLocalConfig } from "../config/local.js";
import { loadMasterConfig, saveMasterConfig } from "../config/master.js";
import { DEFAULT_META_PATH } from "../config/constants.js";
import { scanConflictFiles } from "./conflicts.js";
import { connectSyncthing } from "../syncthing/connect.js";
import { discoverRelay } from "../relay/discovery.js";
import { removeOldRelayDevices } from "../syncthing/cleanup.js";

export async function statusCommand(): Promise<void> {
  const localConfig = await loadLocalConfig();
  const client = await connectSyncthing();

  // マスター設定を読み込み
  let masterConfig;
  try {
    masterConfig = await loadMasterConfig(DEFAULT_META_PATH);
  } catch {
    console.log(
      "Warning: Master config not yet available. Is the meta folder synced?\n"
    );
    return;
  }

  // リレーの接続状態を確認し、Device IDが変わっていたら自動復旧
  await checkRelayConnection(client, masterConfig);

  // Syncthing上のフォルダ一覧
  const stFolders = await client.getFolders();
  const stFolderMap = new Map(stFolders.map((f) => [f.id, f]));

  // ローカルマッピングをMapに
  const localMap = new Map(
    localConfig.mappings.map((m) => [m.folderId, m.localPath])
  );

  // ステータス表示
  console.log(`Relay Device: ${masterConfig.relayDeviceId}`);
  console.log(`Relay Address: ${masterConfig.relayAddress}\n`);

  console.log("Folders:");
  console.log("-".repeat(90));
  console.log(
    `${"ID".padEnd(25)} ${"Label".padEnd(20)} ${"Status".padEnd(15)} Path`
  );
  console.log("-".repeat(90));

  let totalConflicts = 0;

  for (const folder of masterConfig.folders) {
    const localPath = localMap.get(folder.id);
    const inSyncthing = stFolderMap.has(folder.id);

    let status: string;
    let pathDisplay: string;

    if (!localPath) {
      status = "NOT ATTACHED";
      pathDisplay = "(run: quietsync attach)";
    } else if (!inSyncthing) {
      status = "NOT SYNCED";
      pathDisplay = `${localPath} (run: quietsync recover)`;
    } else {
      const conflicts = await scanConflictFiles(localPath);
      if (conflicts.length > 0) {
        status = `CONFLICT(${conflicts.length})`;
        totalConflicts += conflicts.length;
      } else {
        status = "OK";
      }
      pathDisplay = localPath;
    }

    console.log(
      `${folder.id.padEnd(25)} ${folder.label.padEnd(20)} ${status.padEnd(15)} ${pathDisplay}`
    );
  }

  // 孤立フォルダ
  const masterIds = new Set(masterConfig.folders.map((f) => f.id));
  const orphaned = localConfig.mappings.filter(
    (m) => !masterIds.has(m.folderId)
  );

  if (orphaned.length > 0) {
    console.log("\nOrphaned (in local config but not in master):");
    for (const m of orphaned) {
      console.log(`  ${m.folderId} → ${m.localPath}`);
    }
  }

  if (totalConflicts > 0) {
    console.log(
      `\n${totalConflicts} conflict(s) detected. Run \`quietsync conflicts\` for details.`
    );
  }

  console.log("");
}

import { SyncthingClient } from "../syncthing/client.js";
import { MasterConfig } from "../config/types.js";

async function checkRelayConnection(
  client: SyncthingClient,
  masterConfig: MasterConfig
): Promise<void> {
  let relayInfo;
  try {
    relayInfo = await discoverRelay();
  } catch {
    console.log("Warning: Cannot reach relay. It may be offline.\n");
    return;
  }

  if (relayInfo.deviceId === masterConfig.relayDeviceId) return;

  // Device IDが変わっている → リレーが再構築された → 自動復旧
  console.log("Relay has been rebuilt (new Device ID detected). Reconnecting...");

  const devices = await client.getDevices();
  await removeOldRelayDevices(client, devices, relayInfo.deviceId);

  // 新リレーをローカルSyncthingに追加
  if (!devices.some((d) => d.deviceID === relayInfo.deviceId)) {
    await client.putDevice({
      deviceID: relayInfo.deviceId,
      name: "quietsync-relay",
      addresses: [relayInfo.address],
    });
  }

  // リレー側にこのPCを登録
  const relayIp = relayInfo.address.replace("tcp://", "").replace(/:.*$/, "");
  const relayClient = new SyncthingClient(
    `http://${relayIp}:8384`,
    relayInfo.syncthingApiKey
  );
  try {
    const localStatus = (await client.getSystemStatus()) as { myID?: string };
    if (localStatus.myID) {
      const hostname = (await import("node:os")).hostname();
      await relayClient.putDevice({
        deviceID: localStatus.myID,
        name: hostname,
        addresses: ["dynamic"],
        autoAcceptFolders: true,
      });
    }
  } catch {
    // リレーへの登録失敗は致命的ではない
  }

  // master configを更新
  masterConfig.relayDeviceId = relayInfo.deviceId;
  masterConfig.relayAddress = relayInfo.address;
  await saveMasterConfig(DEFAULT_META_PATH, masterConfig);

  console.log("Reconnected to new relay automatically.\n");
}
