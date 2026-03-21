import * as fs from "node:fs/promises";
import * as path from "node:path";
import { loadLocalConfig } from "../config/local.js";
import { loadMasterConfig } from "../config/master.js";
import { DEFAULT_META_PATH } from "../config/constants.js";

const CONFLICT_PATTERN = /\.sync-conflict-\d{8}-\d{6}-[A-Z0-9]{7}\./;

export interface ConflictFile {
  conflictPath: string;
  originalPath: string;
  relativePath: string;
}

/** ディレクトリを再帰的にスキャンして .sync-conflict-* ファイルを検出 */
export async function scanConflictFiles(dirPath: string): Promise<ConflictFile[]> {
  const conflicts: ConflictFile[] = [];
  try {
    await walkDir(dirPath, dirPath, conflicts);
  } catch {
    // ディレクトリが存在しない等
  }
  return conflicts;
}

async function walkDir(
  basePath: string,
  currentPath: string,
  results: ConflictFile[]
): Promise<void> {
  const entries = await fs.readdir(currentPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentPath, entry.name);

    // .stfolder, .stversions, .stignore はスキップ
    if (entry.name.startsWith(".st")) continue;
    // node_modules等の重いディレクトリもスキップ
    if (entry.name === "node_modules" || entry.name === ".git") continue;

    if (entry.isDirectory()) {
      await walkDir(basePath, fullPath, results);
    } else if (CONFLICT_PATTERN.test(entry.name)) {
      const relativePath = path.relative(basePath, fullPath);
      // コンフリクトファイル名からオリジナルファイル名を復元
      const originalName = entry.name.replace(
        /\.sync-conflict-\d{8}-\d{6}-[A-Z0-9]{7}/,
        ""
      );
      const originalPath = path.join(path.dirname(fullPath), originalName);
      results.push({
        conflictPath: fullPath,
        originalPath,
        relativePath,
      });
    }
  }
}

export async function conflictsCommand(): Promise<void> {
  const localConfig = await loadLocalConfig();

  let masterConfig;
  try {
    masterConfig = await loadMasterConfig(DEFAULT_META_PATH);
  } catch {
    console.log(
      "Warning: Master config not yet available. Is the meta folder synced?\n"
    );
    return;
  }

  const localMap = new Map(
    localConfig.mappings.map((m) => [m.folderId, m.localPath])
  );

  let totalConflicts = 0;

  for (const folder of masterConfig.folders) {
    const localPath = localMap.get(folder.id);
    if (!localPath) continue;

    const conflicts = await scanConflictFiles(localPath);
    if (conflicts.length === 0) continue;

    totalConflicts += conflicts.length;
    console.log(`\n${folder.label} (${folder.id}):`);
    console.log(`  Path: ${localPath}`);

    for (const c of conflicts) {
      console.log(`  CONFLICT: ${c.relativePath}`);
      console.log(`    Original: ${c.originalPath}`);
    }
  }

  if (totalConflicts === 0) {
    console.log("No conflicts detected.");
  } else {
    console.log(`\n${totalConflicts} conflict(s) found.`);
    console.log(
      "Resolve by comparing the conflict file with the original, then delete the .sync-conflict-* file."
    );
  }
}
