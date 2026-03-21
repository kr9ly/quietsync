import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

function getSyncthingConfigDir(): string {
  const platform = os.platform();
  if (platform === "linux") {
    return (
      process.env.SYNCTHING_CONFIG_DIR ??
      path.join(os.homedir(), ".local", "state", "syncthing")
    );
  }
  if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Syncthing");
  }
  if (platform === "win32") {
    return path.join(process.env.LOCALAPPDATA ?? "", "Syncthing");
  }
  return path.join(os.homedir(), ".config", "syncthing");
}

export function getSyncthingConfigPath(): string {
  return path.join(getSyncthingConfigDir(), "config.xml");
}

/** Syncthing config.xmlからAPI keyを抽出する */
export async function extractApiKey(): Promise<string | null> {
  const configPath = getSyncthingConfigPath();
  try {
    const xml = await fs.readFile(configPath, "utf-8");
    const match = xml.match(/<apikey>([^<]+)<\/apikey>/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}
