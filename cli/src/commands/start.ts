import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as childProcess from "node:child_process";
import { CliError } from "../errors.js";
import { ensureDir } from "../helpers.js";
import {
  CONFIG_DIR,
  PID_FILE_PATH,
  LOG_FILE_PATH,
  MONITOR_PID_FILE_PATH,
  MONITOR_LOG_FILE_PATH,
} from "../config/constants.js";
import { readPid, isProcessRunning } from "../syncthing/pid.js";
import { readPidFrom, isProcessRunning as isProcRunning } from "../syncthing/pid.js";

export async function startCommand(): Promise<void> {
  await ensureDir(CONFIG_DIR);

  // Syncthing の起動
  const stStarted = await startSyncthing();

  // モニターの起動
  const monStarted = await startMonitor();

  if (!stStarted && !monStarted) {
    const existingPid = await readPid();
    console.log(`Syncthing is already running (PID: ${existingPid}).`);
  }
}

async function startSyncthing(): Promise<boolean> {
  const existingPid = await readPid();
  if (existingPid !== null && isProcessRunning(existingPid)) {
    return false;
  }

  const syncthingPath = findSyncthingBinary();
  if (!syncthingPath) {
    throw new CliError(
      "Syncthing binary not found. Please install Syncthing and ensure it is in your PATH."
    );
  }

  const logFd = await fs.open(LOG_FILE_PATH, "a");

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
  return true;
}

async function startMonitor(): Promise<boolean> {
  const existingPid = await readPidFrom(MONITOR_PID_FILE_PATH);
  if (existingPid !== null && isProcRunning(existingPid)) {
    return false;
  }

  // monitor.js のパスを算出（このファイルからの相対）
  const monitorScript = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "..",
    "monitor.js"
  );

  const logFd = await fs.open(MONITOR_LOG_FILE_PATH, "a");

  const child = childProcess.spawn("node", [monitorScript], {
    stdio: ["ignore", logFd.fd, logFd.fd],
    detached: true,
  });

  child.unref();

  const pid = child.pid;
  if (pid === undefined) {
    await logFd.close();
    // モニター起動失敗は致命的ではない
    console.log("Warning: Failed to start monitor.");
    return false;
  }

  await fs.writeFile(MONITOR_PID_FILE_PATH, String(pid), "utf-8");
  await logFd.close();

  console.log(`Monitor started (PID: ${pid}).`);
  console.log(`  Log: ${MONITOR_LOG_FILE_PATH}`);
  return true;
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
