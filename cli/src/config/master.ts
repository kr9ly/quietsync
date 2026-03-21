import * as fs from "node:fs/promises";
import * as path from "node:path";
import { MasterConfig } from "./types.js";
import { MASTER_CONFIG_FILENAME } from "./constants.js";
import { ConfigNotFoundError, ConfigParseError } from "../errors.js";

export async function loadMasterConfig(
  metaFolderPath: string
): Promise<MasterConfig> {
  const filePath = path.join(metaFolderPath, MASTER_CONFIG_FILENAME);
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf-8");
  } catch {
    throw new ConfigNotFoundError(
      filePath,
      "Run `quietsync init` first, or wait for the meta folder to sync."
    );
  }

  try {
    const config = JSON.parse(raw) as MasterConfig;
    if (!config.version || !Array.isArray(config.folders)) {
      throw new Error("Invalid structure");
    }
    return config;
  } catch (err) {
    throw new ConfigParseError(filePath, err);
  }
}
