import { SyncthingClient } from "../syncthing/client.js";
import { loadLocalConfig, removeMapping } from "../config/local.js";
import { CliError } from "../errors.js";

interface RemoveOptions {
  force: boolean;
}

export async function detachCommand(
  folderId: string,
  opts: RemoveOptions
): Promise<void> {
  const localConfig = await loadLocalConfig();
  const client = new SyncthingClient(
    localConfig.syncthingUrl,
    localConfig.syncthingApiKey
  );

  const mapping = localConfig.mappings.find((m) => m.folderId === folderId);
  if (!mapping && !opts.force) {
    throw new CliError(
      `Folder "${folderId}" not found in local mappings. Use --force to remove from Syncthing anyway.`
    );
  }

  // Syncthingから削除
  const existing = await client.getFolder(folderId);
  if (existing) {
    await client.deleteFolder(folderId);
    console.log(`Removed from Syncthing: ${folderId}`);
  } else {
    console.log(`Folder "${folderId}" was not in Syncthing.`);
  }

  // ローカル設定から削除
  if (mapping) {
    await removeMapping(folderId);
    console.log(`Local data at ${mapping.localPath} was preserved.`);
  }
}
