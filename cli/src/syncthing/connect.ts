import { SyncthingClient } from "./client.js";
import { extractApiKey } from "./config-path.js";
import { DEFAULT_SYNCTHING_URL } from "../config/constants.js";
import { CliError } from "../errors.js";

export async function connectSyncthing(
  url?: string,
  apiKey?: string
): Promise<SyncthingClient> {
  const resolvedApiKey = apiKey ?? (await extractApiKey());
  if (!resolvedApiKey) {
    throw new CliError(
      "Could not auto-detect Syncthing API key. Is Syncthing running?"
    );
  }
  return new SyncthingClient(url ?? DEFAULT_SYNCTHING_URL, resolvedApiKey);
}
