import * as fs from "node:fs/promises";
import { SyncthingClient } from "../syncthing/client.js";
import { extractApiKey } from "../syncthing/config-path.js";
import { saveLocalConfig } from "../config/local.js";
import { LocalConfig } from "../config/types.js";
import {
  CONFIG_VERSION,
  DEFAULT_META_PATH,
  LOCAL_CONFIG_PATH,
  META_FOLDER_ID,
} from "../config/constants.js";
import { CliError } from "../errors.js";
import { ensureDir } from "../helpers.js";

interface InitOptions {
  apiKey?: string;
  url: string;
  force: boolean;
  relayAddress?: string;
  encryptionPassword?: string;
  awsProfile?: string;
  awsRegion?: string;
}

async function fetchRelayApiKey(
  profile?: string,
  region?: string
): Promise<string | null> {
  try {
    const { SSMClient, GetParameterCommand } = await import(
      "@aws-sdk/client-ssm"
    );
    const { fromIni } = await import("@aws-sdk/credential-providers");

    const clientConfig: Record<string, unknown> = {};
    if (region) clientConfig.region = region;
    if (profile) clientConfig.credentials = fromIni({ profile });

    const client = new SSMClient(clientConfig);
    const resp = await client.send(
      new GetParameterCommand({
        Name: "/quietsync/relay-syncthing-api-key",
        WithDecryption: true,
      })
    );
    return resp.Parameter?.Value ?? null;
  } catch {
    return null;
  }
}

export async function initCommand(
  relayDeviceId: string,
  opts: InitOptions
): Promise<void> {
  // 既存設定の確認
  if (!opts.force) {
    try {
      await fs.access(LOCAL_CONFIG_PATH);
      throw new CliError(
        `Already initialized (${LOCAL_CONFIG_PATH} exists). Use --force to reinitialize.`
      );
    } catch (err) {
      if (err instanceof CliError) throw err;
      // ファイルが存在しない → 続行
    }
  }

  // API key の取得
  const apiKey = opts.apiKey ?? (await extractApiKey());
  if (!apiKey) {
    throw new CliError(
      "Could not auto-detect Syncthing API key. Provide it with --api-key."
    );
  }

  const syncthingUrl = opts.url;
  const client = new SyncthingClient(syncthingUrl, apiKey);

  // Syncthing接続確認
  await client.getSystemStatus();
  console.log("Connected to Syncthing.");

  // このPCのDevice IDを取得
  const localStatus = (await client.getSystemStatus()) as {
    myID?: string;
  };
  const localDeviceId = localStatus.myID;

  // Relay デバイスをローカルSyncthingに追加
  const relayAddress = opts.relayAddress ?? `tcp://${relayDeviceId}:22000`;
  const devices = await client.getDevices();
  const relayExists = devices.some((d) => d.deviceID === relayDeviceId);
  if (!relayExists) {
    await client.putDevice({
      deviceID: relayDeviceId,
      name: "quietsync-relay",
      addresses: [relayAddress],
    });
    console.log(`Relay device added: ${relayDeviceId}`);
  } else {
    console.log("Relay device already configured.");
  }

  // リレー側にこのPCを登録（auto-accept有効）
  if (localDeviceId) {
    console.log("Registering this device on the relay...");
    const relayApiKey = await fetchRelayApiKey(
      opts.awsProfile,
      opts.awsRegion
    );

    if (relayApiKey) {
      const relayTailscaleIp = relayAddress
        .replace("tcp://", "")
        .replace(/:.*$/, "");
      const relayClient = new SyncthingClient(
        `http://${relayTailscaleIp}:8384`,
        relayApiKey
      );

      try {
        const hostname = (await import("node:os")).hostname();
        await relayClient.putDevice({
          deviceID: localDeviceId,
          name: hostname,
          addresses: ["dynamic"],
          autoAcceptFolders: true,
        });
        console.log(`This device registered on relay (auto-accept enabled).`);
      } catch (err) {
        console.log(
          `Warning: Could not register on relay. You may need to accept this device manually on the relay's Syncthing GUI.`
        );
      }
    } else {
      console.log(
        "Relay API key not found in SSM. Skipping relay device registration."
      );
      console.log(
        "  Pass --aws-profile and --aws-region if your AWS credentials are not default."
      );
    }
  }

  // メタフォルダのセットアップ
  const metaFolderPath = DEFAULT_META_PATH;
  await ensureDir(metaFolderPath);

  const existingMeta = await client.getFolder(META_FOLDER_ID);
  if (!existingMeta) {
    await client.putFolder({
      id: META_FOLDER_ID,
      label: "QuietSync Meta",
      path: metaFolderPath,
      devices: [{ deviceID: relayDeviceId }],
      type: "sendreceive",
      rescanIntervalS: 60,
      fsWatcherEnabled: true,
    });
    console.log(`Meta folder configured: ${metaFolderPath}`);
  } else {
    console.log("Meta folder already configured in Syncthing.");
  }

  // ローカル設定ファイルの作成
  const localConfig: LocalConfig = {
    version: CONFIG_VERSION,
    syncthingApiKey: apiKey,
    syncthingUrl,
    metaFolderPath,
    relayDeviceId,
    relayAddress,
    ...(opts.encryptionPassword
      ? { encryptionPassword: opts.encryptionPassword }
      : {}),
    mappings: [],
  };
  await saveLocalConfig(localConfig);

  console.log(`\nInitialization complete.`);
  console.log(`  Local config: ${LOCAL_CONFIG_PATH}`);
  console.log(`  Meta folder:  ${metaFolderPath}`);
  console.log(
    `\nThe meta folder will sync shortly. Once synced, run \`quietsync status\` to see available folders.`
  );
}
