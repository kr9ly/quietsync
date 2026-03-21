import * as path from "node:path";
import * as os from "node:os";

export const META_FOLDER_ID = "quietsync-meta";
export const DEFAULT_SYNCTHING_URL = "http://localhost:8384";
export const CONFIG_DIR = path.join(os.homedir(), ".quietsync");
export const LOCAL_CONFIG_PATH = path.join(CONFIG_DIR, "local-config.json");
export const DEFAULT_META_PATH = path.join(CONFIG_DIR, "meta");
export const MASTER_CONFIG_FILENAME = "master-config.json";
export const CONFIG_VERSION = 1;
export const PID_FILE_PATH = path.join(CONFIG_DIR, "syncthing.pid");
export const LOG_FILE_PATH = path.join(CONFIG_DIR, "syncthing.log");
export const MONITOR_PID_FILE_PATH = path.join(CONFIG_DIR, "monitor.pid");
export const MONITOR_LOG_FILE_PATH = path.join(CONFIG_DIR, "monitor.log");
