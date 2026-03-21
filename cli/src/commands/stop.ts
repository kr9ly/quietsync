import { readPid, isProcessRunning, removePidFile } from "../syncthing/pid.js";

export async function stopCommand(): Promise<void> {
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
