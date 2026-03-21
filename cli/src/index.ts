#!/usr/bin/env node
import { Command } from "commander";
import { setupCommand } from "./commands/setup.js";
import { connectCommand } from "./commands/connect.js";
import { statusCommand } from "./commands/status.js";
import { attachCommand } from "./commands/add.js";
import { detachCommand } from "./commands/remove.js";
import { recoverCommand } from "./commands/sync.js";
import { conflictsCommand } from "./commands/conflicts.js";
import { startCommand } from "./commands/start.js";
import { stopCommand } from "./commands/stop.js";
import { CliError } from "./errors.js";
import { DEFAULT_SYNCTHING_URL } from "./config/constants.js";

const program = new Command();

program
  .name("quietsync")
  .description("Manage Syncthing folder synchronization across machines")
  .version("0.1.0");

program
  .command("setup")
  .description(
    "Set up quietsync on the first machine (fetches relay info, creates master config)"
  )
  .option("--api-key <key>", "Syncthing API key (auto-detected by default)")
  .option("--url <url>", "Syncthing URL", DEFAULT_SYNCTHING_URL)
  .option(
    "--encryption-password <password>",
    "Password for relay-side encryption (stored locally only)"
  )
  .option("--aws-profile <profile>", "AWS profile name")
  .option("--aws-region <region>", "AWS region")
  .option("--force", "Reinitialize even if already configured", false)
  .action(setupCommand);

program
  .command("connect")
  .description(
    "Connect an additional machine (fetches relay info, master config syncs from relay)"
  )
  .option("--api-key <key>", "Syncthing API key (auto-detected by default)")
  .option("--url <url>", "Syncthing URL", DEFAULT_SYNCTHING_URL)
  .option(
    "--encryption-password <password>",
    "Password for relay-side encryption (stored locally only)"
  )
  .option("--aws-profile <profile>", "AWS profile name")
  .option("--aws-region <region>", "AWS region")
  .option("--force", "Reinitialize even if already configured", false)
  .action(connectCommand);

program
  .command("status")
  .description("Show sync status of all folders")
  .action(statusCommand);

program
  .command("attach")
  .description("Attach a folder to a local directory (registers in master config if new)")
  .argument("<folder-id>", "Folder ID")
  .argument("<local-path>", "Local directory path")
  .option("--label <label>", "Display name for new folder (defaults to folder ID)")
  .option(
    "--stignore <patterns>",
    "Comma-separated .stignore patterns for new folder (e.g. node_modules,dist,.git)"
  )
  .option(
    "--encryption-password <password>",
    "Password for relay-side encryption (if not set in local config)"
  )
  .option("--force", "Overwrite existing mapping", false)
  .action(attachCommand);

program
  .command("detach")
  .description("Detach a folder from this machine (local files are preserved)")
  .argument("<folder-id>", "Folder ID to detach")
  .option("--force", "Detach even if not in local config", false)
  .action(detachCommand);

program
  .command("recover")
  .description("Re-register all folder mappings in Syncthing (for disaster recovery)")
  .action(recoverCommand);

program
  .command("conflicts")
  .description("List all sync conflict files across mapped folders")
  .action(conflictsCommand);

program
  .command("start")
  .description("Start Syncthing in the background (idempotent, safe for .bashrc)")
  .action(startCommand);

program
  .command("stop")
  .description("Stop the Syncthing instance started by quietsync")
  .action(stopCommand);

program.parseAsync().catch((err: unknown) => {
  if (err instanceof CliError) {
    console.error(`Error: ${err.message}`);
    process.exit(err.exitCode);
  }
  console.error("Unexpected error:", err);
  process.exit(1);
});
