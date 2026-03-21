import * as fs from "node:fs/promises";
import { PID_FILE_PATH } from "../config/constants.js";

export async function readPid(): Promise<number | null> {
  try {
    const raw = await fs.readFile(PID_FILE_PATH, "utf-8");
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

export async function removePidFile(): Promise<void> {
  try {
    await fs.unlink(PID_FILE_PATH);
  } catch {
    // ignore
  }
}
