import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { fromIni } from "@aws-sdk/credential-providers";
import { CliError } from "../errors.js";

interface RelayInfoOptions {
  profile?: string;
  region?: string;
}

export async function relayInfoCommand(
  opts: RelayInfoOptions
): Promise<void> {
  const clientConfig: Record<string, unknown> = {};
  if (opts.region) {
    clientConfig.region = opts.region;
  }
  if (opts.profile) {
    clientConfig.credentials = fromIni({ profile: opts.profile });
  }

  const client = new SSMClient(clientConfig);

  let deviceId: string;
  let relayAddress: string;

  try {
    const deviceIdResp = await client.send(
      new GetParameterCommand({ Name: "/quietsync/relay-device-id" })
    );
    deviceId = deviceIdResp.Parameter?.Value ?? "";
  } catch {
    throw new CliError(
      "Relay Device ID not found in SSM. Is the relay deployed and setup complete?"
    );
  }

  try {
    const addressResp = await client.send(
      new GetParameterCommand({ Name: "/quietsync/relay-address" })
    );
    relayAddress = addressResp.Parameter?.Value ?? "";
  } catch {
    throw new CliError(
      "Relay address not found in SSM. Is the relay deployed and setup complete?"
    );
  }

  console.log(`Relay Device ID: ${deviceId}`);
  console.log(`Relay Address:   ${relayAddress}`);
  console.log(
    `\nTo initialize this machine:\n  quietsync init ${deviceId} --relay-address ${relayAddress}`
  );
}
