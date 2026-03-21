import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { fromIni } from "@aws-sdk/credential-providers";
import { CliError } from "../errors.js";

export interface AwsOptions {
  awsProfile?: string;
  awsRegion?: string;
}

export interface RelayInfo {
  deviceId: string;
  address: string;
  syncthingApiKey: string;
}

function createSSMClient(opts: AwsOptions): SSMClient {
  const config: Record<string, unknown> = {};
  if (opts.awsRegion) config.region = opts.awsRegion;
  if (opts.awsProfile) config.credentials = fromIni({ profile: opts.awsProfile });
  return new SSMClient(config);
}

async function getParameter(
  client: SSMClient,
  name: string,
  decrypt = false
): Promise<string> {
  try {
    const resp = await client.send(
      new GetParameterCommand({ Name: name, WithDecryption: decrypt })
    );
    const value = resp.Parameter?.Value;
    if (!value) throw new Error("Empty value");
    return value;
  } catch {
    throw new CliError(
      `SSM parameter "${name}" not found. Is the relay deployed and setup complete?`
    );
  }
}

export async function fetchRelayInfo(opts: AwsOptions): Promise<RelayInfo> {
  const client = createSSMClient(opts);

  const [deviceId, address, syncthingApiKey] = await Promise.all([
    getParameter(client, "/quietsync/relay-device-id"),
    getParameter(client, "/quietsync/relay-address"),
    getParameter(client, "/quietsync/relay-syncthing-api-key", true),
  ]);

  return { deviceId, address, syncthingApiKey };
}
