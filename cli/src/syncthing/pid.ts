import * as fs from "node:fs/promises";
import { PID_FILE_PATH } from "../config/constants.js";

export async function readPidFrom(pidPath: string): Promise<number | null> {
  try {
    const raw = await fs.readFile(pidPath, "utf-8");
    const pid = parseInt(raw.trim(), 10);
    return Number.isNaN(pid) ? null : pid;
  } catch {
    return null;
  }
}

export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function removePidFileAt(pidPath: string): Promise<void> {
  try {
    await fs.unlink(pidPath);
  } catch {
    // ignore
  }
}

// Backward-compatible wrappers for Syncthing PID
export async function readPid(): Promise<number | null> {
  return readPidFrom(PID_FILE_PATH);
}

export async function removePidFile(): Promise<void> {
  return removePidFileAt(PID_FILE_PATH);
}
