import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";

export function resolveAbsolutePath(input: string): string {
  if (input.startsWith("~")) {
    input = path.join(os.homedir(), input.slice(1));
  }
  return path.resolve(input);
}

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function atomicWriteJson(
  filePath: string,
  data: unknown
): Promise<void> {
  const dir = path.dirname(filePath);
  await ensureDir(dir);
  const tmp = path.join(dir, `.tmp-${crypto.randomUUID()}`);
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf-8");
  await fs.rename(tmp, filePath);
}

export async function promptPassword(message: string): Promise<string> {
  const stdin = process.stdin;
  const wasRaw = stdin.isRaw;
  if (stdin.isTTY) stdin.setRawMode(true);

  let password = "";
  process.stdout.write(message);

  return new Promise<string>((resolve) => {
    stdin.on("data", function handler(chunk: Buffer) {
      const ch = chunk.toString();
      if (ch === "\r" || ch === "\n") {
        stdin.removeListener("data", handler);
        if (stdin.isTTY) stdin.setRawMode(wasRaw ?? false);
        process.stdout.write("\n");
        resolve(password);
      } else if (ch === "\u007f" || ch === "\b") {
        if (password.length > 0) {
          password = password.slice(0, -1);
        }
      } else if (ch === "\u0003") {
        // Ctrl+C
        if (stdin.isTTY) stdin.setRawMode(wasRaw ?? false);
        process.exit(1);
      } else {
        password += ch;
      }
    });
  });
}
