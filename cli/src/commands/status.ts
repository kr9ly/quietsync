import { SyncthingClient } from "../syncthing/client.js";
import { loadLocalConfig } from "../config/local.js";
import { loadMasterConfig } from "../config/master.js";
import { scanConflictFiles } from "./conflicts.js";

export async function statusCommand(): Promise<void> {
  const localConfig = await loadLocalConfig();
  const client = new SyncthingClient(
    localConfig.syncthingUrl,
    localConfig.syncthingApiKey
  );

  // マスター設定を読み込み
  let masterConfig;
  try {
    masterConfig = await loadMasterConfig(localConfig.metaFolderPath);
  } catch {
    console.log(
      "Warning: Master config not yet available. Is the meta folder synced?\n"
    );
    return;
  }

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
      status = "NOT MAPPED";
      pathDisplay = "(run: quietsync add)";
    } else if (!inSyncthing) {
      status = "NOT SYNCED";
      pathDisplay = `${localPath} (run: quietsync sync)`;
    } else {
      // コンフリクトファイルをファイルシステムから検出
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
      `\n⚠ ${totalConflicts} conflict(s) detected. Run \`quietsync conflicts\` for details.`
    );
  }

  console.log("");
}
