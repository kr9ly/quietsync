import { SyncthingClient, SyncthingDeviceConfig } from "./client.js";

/**
 * 旧リレーデバイスをローカルSyncthingから削除し、
 * フォルダのデバイスリストを新リレーに差し替える。
 * 障害復旧（--force）時に使用。
 */
export async function removeOldRelayDevices(
  client: SyncthingClient,
  devices: SyncthingDeviceConfig[],
  newRelayDeviceId: string
): Promise<void> {
  const oldRelayDevices = devices.filter(
    (d) => d.name === "quietsync-relay" && d.deviceID !== newRelayDeviceId
  );
  if (oldRelayDevices.length === 0) return;

  const folders = await client.getFolders();

  for (const old of oldRelayDevices) {
    for (const folder of folders) {
      const oldEntry = folder.devices.find((d) => d.deviceID === old.deviceID);
      if (oldEntry) {
        folder.devices = folder.devices.filter(
          (d) => d.deviceID !== old.deviceID
        );
        if (!folder.devices.some((d) => d.deviceID === newRelayDeviceId)) {
          folder.devices.push({
            deviceID: newRelayDeviceId,
            ...(oldEntry.encryptionPassword
              ? { encryptionPassword: oldEntry.encryptionPassword }
              : {}),
          });
        }
        await client.putFolder(folder);
        console.log(`  Updated folder "${folder.label}" device list.`);
      }
    }

    await client.deleteDevice(old.deviceID);
    console.log(`Removed old relay device: ${old.deviceID.slice(0, 7)}...`);
  }
}
