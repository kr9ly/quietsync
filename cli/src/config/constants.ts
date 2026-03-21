import * as path from "node:path";
import * as os from "node:os";

export const META_FOLDER_ID = "quietsync-meta";
export const DEFAULT_SYNCTHING_URL = "http://localhost:8384";
export const CONFIG_DIR = path.join(os.homedir(), ".config", "quietsync");
export const LOCAL_CONFIG_PATH = path.join(CONFIG_DIR, "local-config.json");
export const DEFAULT_META_PATH = path.join(CONFIG_DIR, "meta");
export const MASTER_CONFIG_FILENAME = "master-config.json";
export const CONFIG_VERSION = 1;
