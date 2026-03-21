#!/usr/bin/env node
import { Command } from "commander";
import { initCommand } from "./commands/init.js";
import { statusCommand } from "./commands/status.js";
import { addCommand } from "./commands/add.js";
import { removeCommand } from "./commands/remove.js";
import { syncCommand } from "./commands/sync.js";
import { conflictsCommand } from "./commands/conflicts.js";
import {
  masterConfigInitCommand,
  masterConfigAddFolderCommand,
} from "./commands/master-config.js";
import { relayInfoCommand } from "./commands/relay-info.js";
import { CliError } from "./errors.js";
import { DEFAULT_SYNCTHING_URL } from "./config/constants.js";

const program = new Command();

program
  .name("quietsync")
  .description("Manage Syncthing folder synchronization across machines")
  .version("0.1.0");

program
  .command("init")
  .description("Initialize quietsync on this machine")
  .argument("<relay-device-id>", "Syncthing device ID of the EC2 relay")
  .option("--api-key <key>", "Syncthing API key (auto-detected by default)")
  .option("--url <url>", "Syncthing URL", DEFAULT_SYNCTHING_URL)
  .option("--relay-address <addr>", "Relay Syncthing address (tcp://ip:port)")
  .option(
    "--encryption-password <password>",
    "Password for relay-side encryption (stored locally only)"
  )
  .option("--aws-profile <profile>", "AWS profile for relay registration")
  .option("--aws-region <region>", "AWS region for relay registration")
  .option("--force", "Reinitialize even if already configured", false)
  .action(initCommand);

program
  .command("status")
  .description("Show sync status of all folders")
  .action(statusCommand);

program
  .command("add")
  .description("Add a folder mapping")
  .argument("<folder-id>", "Folder ID from master config")
  .argument("<local-path>", "Local directory path")
  .option(
    "--encryption-password <password>",
    "Password for relay-side encryption (if not set in local config)"
  )
  .option("--force", "Overwrite existing mapping", false)
  .action(addCommand);

program
  .command("remove")
  .description("Remove a folder mapping")
  .argument("<folder-id>", "Folder ID to remove")
  .option("--force", "Remove even if not in local config", false)
  .action(removeCommand);

program
  .command("sync")
  .description("Reconcile all mappings with Syncthing configuration")
  .action(syncCommand);

program
  .command("conflicts")
  .description("List all sync conflict files across mapped folders")
  .action(conflictsCommand);

const masterConfig = program
  .command("master-config")
  .description("Manage the master configuration");

masterConfig
  .command("init")
  .description("Create a new master-config.json in the meta folder")
  .option("--force", "Overwrite existing master config", false)
  .action(masterConfigInitCommand);

masterConfig
  .command("add-folder")
  .description("Add a folder to the master config")
  .argument("<folder-id>", "Unique folder identifier")
  .option("--label <label>", "Display name (defaults to folder ID)")
  .option(
    "--stignore <patterns>",
    "Comma-separated .stignore patterns (e.g. node_modules,dist,.git)"
  )
  .action(masterConfigAddFolderCommand);

program
  .command("relay-info")
  .description("Get relay Device ID and address from AWS SSM")
  .option("--profile <profile>", "AWS profile name")
  .option("--region <region>", "AWS region")
  .action(relayInfoCommand);

program.parseAsync().catch((err: unknown) => {
  if (err instanceof CliError) {
    console.error(`Error: ${err.message}`);
    process.exit(err.exitCode);
  }
  console.error("Unexpected error:", err);
  process.exit(1);
});
