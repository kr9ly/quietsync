/**
 * バックグラウンドモニター: 定期的にリレーの死活監視と自動復旧を行う。
 * `quietsync start` から detached プロセスとして起動される。
 */
import { connectSyncthing } from "./syncthing/connect.js";
import { discoverRelay } from "./relay/discovery.js";
import { removeOldRelayDevices } from "./syncthing/cleanup.js";
import { loadMasterConfig, saveMasterConfig } from "./config/master.js";
import { DEFAULT_META_PATH } from "./config/constants.js";
import { SyncthingClient } from "./syncthing/client.js";

const CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5分

async function checkAndReconnect(): Promise<void> {
  // ローカルSyncthingに接続できなければスキップ
  let client: SyncthingClient;
  try {
    client = await connectSyncthing();
  } catch {
    return;
  }

  // master configが読めなければスキップ（まだsetup前かも）
  let masterConfig;
  try {
    masterConfig = await loadMasterConfig(DEFAULT_META_PATH);
  } catch {
    return;
  }

  // リレーのディスカバリーに接続できなければスキップ（リレーがオフラインかも）
  let relayInfo;
  try {
    relayInfo = await discoverRelay();
  } catch {
    return;
  }

  // Device IDが一致していれば何もしない
  if (relayInfo.deviceId === masterConfig.relayDeviceId) return;

  // Device IDが変わっている → 自動復旧
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] Relay rebuild detected. Reconnecting...`);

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

  console.log(`[${timestamp}] Reconnected to new relay (${relayInfo.deviceId.slice(0, 7)}...).`);
}

async function main(): Promise<void> {
  // 起動直後は少し待つ（Syncthingの起動完了を待つ）
  await sleep(30_000);

  while (true) {
    try {
      await checkAndReconnect();
    } catch (err) {
      const timestamp = new Date().toISOString();
      console.error(`[${timestamp}] Monitor error:`, err);
    }
    await sleep(CHECK_INTERVAL_MS);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main();
