import * as fs from "node:fs/promises";
import { LocalConfig } from "./types.js";
import { LOCAL_CONFIG_PATH } from "./constants.js";
import { ConfigNotFoundError, ConfigParseError } from "../errors.js";
import { atomicWriteJson } from "../helpers.js";

export async function loadLocalConfig(): Promise<LocalConfig> {
  let raw: string;
  try {
    raw = await fs.readFile(LOCAL_CONFIG_PATH, "utf-8");
  } catch {
    throw new ConfigNotFoundError(
      LOCAL_CONFIG_PATH,
      "Run `quietsync init` first."
    );
  }

  try {
    return JSON.parse(raw) as LocalConfig;
  } catch (err) {
    throw new ConfigParseError(LOCAL_CONFIG_PATH, err);
  }
}

export async function saveLocalConfig(config: LocalConfig): Promise<void> {
  await atomicWriteJson(LOCAL_CONFIG_PATH, config);
}

export async function addMapping(
  folderId: string,
  localPath: string
): Promise<LocalConfig> {
  const config = await loadLocalConfig();
  const existing = config.mappings.find((m) => m.folderId === folderId);
  if (existing) {
    existing.localPath = localPath;
  } else {
    config.mappings.push({ folderId, localPath });
  }
  await saveLocalConfig(config);
  return config;
}

export async function removeMapping(
  folderId: string
): Promise<LocalConfig> {
  const config = await loadLocalConfig();
  config.mappings = config.mappings.filter((m) => m.folderId !== folderId);
  await saveLocalConfig(config);
  return config;
}
