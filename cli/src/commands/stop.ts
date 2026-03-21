import {
  readPid,
  isProcessRunning,
  removePidFile,
  readPidFrom,
  removePidFileAt,
} from "../syncthing/pid.js";
import { MONITOR_PID_FILE_PATH } from "../config/constants.js";

export async function stopCommand(): Promise<void> {
  await stopProcess("Monitor", MONITOR_PID_FILE_PATH);
  await stopSyncthing();
}

async function stopSyncthing(): Promise<void> {
  const pid = await readPid();
  if (pid === null) {
    console.log("Syncthing is not running (no PID file).");
    return;
  }

  if (!isProcessRunning(pid)) {
    console.log("Syncthing is not running (stale PID file). Cleaning up.");
    await removePidFile();
    return;
  }

  process.kill(pid, "SIGTERM");
  console.log(`Syncthing stopped (PID: ${pid}).`);
  await removePidFile();
}

async function stopProcess(name: string, pidPath: string): Promise<void> {
  const pid = await readPidFrom(pidPath);
  if (pid === null) return;

  if (!isProcessRunning(pid)) {
    await removePidFileAt(pidPath);
    return;
  }

  process.kill(pid, "SIGTERM");
  console.log(`${name} stopped (PID: ${pid}).`);
  await removePidFileAt(pidPath);
}
