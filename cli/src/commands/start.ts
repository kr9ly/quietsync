import * as fs from "node:fs/promises";
import * as childProcess from "node:child_process";
import { CliError } from "../errors.js";
import { ensureDir } from "../helpers.js";
import {
  CONFIG_DIR,
  PID_FILE_PATH,
  LOG_FILE_PATH,
} from "../config/constants.js";
import { readPid, isProcessRunning } from "../syncthing/pid.js";

export async function startCommand(): Promise<void> {
  // 既に起動中か確認
  const existingPid = await readPid();
  if (existingPid !== null && isProcessRunning(existingPid)) {
    console.log(`Syncthing is already running (PID: ${existingPid}).`);
    return;
  }

  // syncthing バイナリの検索
  const syncthingPath = findSyncthingBinary();
  if (!syncthingPath) {
    throw new CliError(
      "Syncthing binary not found. Please install Syncthing and ensure it is in your PATH."
    );
  }

  await ensureDir(CONFIG_DIR);

  // ログファイルを開く
  const logFd = await fs.open(LOG_FILE_PATH, "a");

  // バックグラウンドで起動
  const child = childProcess.spawn(
    syncthingPath,
    ["serve", "--no-browser", "--no-default-folder"],
    {
      stdio: ["ignore", logFd.fd, logFd.fd],
      detached: true,
    }
  );

  child.unref();

  const pid = child.pid;
  if (pid === undefined) {
    await logFd.close();
    throw new CliError("Failed to start Syncthing.");
  }

  await fs.writeFile(PID_FILE_PATH, String(pid), "utf-8");
  await logFd.close();

  console.log(`Syncthing started (PID: ${pid}).`);
  console.log(`  Log: ${LOG_FILE_PATH}`);
}

function findSyncthingBinary(): string | null {
  try {
    return childProcess.execFileSync("which", ["syncthing"], {
      encoding: "utf-8",
    }).trim();
  } catch {
    return null;
  }
}
