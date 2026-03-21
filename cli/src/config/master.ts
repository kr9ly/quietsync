import * as fs from "node:fs/promises";
import * as path from "node:path";
import { MasterConfig } from "./types.js";
import { MASTER_CONFIG_FILENAME } from "./constants.js";
import { ConfigNotFoundError, ConfigParseError } from "../errors.js";
import { atomicWriteJson } from "../helpers.js";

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
      "Run `quietsync setup` first, or wait for the meta folder to sync."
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

export async function saveMasterConfig(
  metaFolderPath: string,
  config: MasterConfig
): Promise<void> {
  const filePath = path.join(metaFolderPath, MASTER_CONFIG_FILENAME);
  await atomicWriteJson(filePath, config);
}
