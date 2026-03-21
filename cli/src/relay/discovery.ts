import * as childProcess from "node:child_process";
import { CliError } from "../errors.js";

export interface RelayInfo {
  deviceId: string;
  address: string;
  syncthingApiKey: string;
}

/**
 * Tailscale ネットワーク上の quietsync-relay を自動検出し、
 * ディスカバリーエンドポイントからリレー情報を取得する。
 */
export async function discoverRelay(): Promise<RelayInfo> {
  const relayIp = findRelayIp();
  return fetchRelayInfo(relayIp);
}

/**
 * 指定した IP のディスカバリーエンドポイントからリレー情報を取得する。
 */
export async function fetchRelayInfo(relayIp: string): Promise<RelayInfo> {
  const url = `http://${relayIp}:8385/relay-info`;
  let resp: Response;
  try {
    resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new CliError(
      `Cannot reach relay discovery endpoint at ${url}. Is the relay running?`
    );
  }

  if (!resp.ok) {
    throw new CliError(
      `Relay discovery returned ${resp.status}. The relay may still be starting up.`
    );
  }

  const data = (await resp.json()) as Record<string, unknown>;
  const deviceId = data.deviceId as string | undefined;
  const address = data.address as string | undefined;
  const syncthingApiKey = data.syncthingApiKey as string | undefined;

  if (!deviceId || !address || !syncthingApiKey) {
    throw new CliError("Relay discovery returned incomplete data.");
  }

  return { deviceId, address, syncthingApiKey };
}

/**
 * `tailscale status --json` から quietsync-relay の Tailscale IP を検出する。
 */
function findRelayIp(): string {
  let output: string;
  try {
    output = childProcess.execFileSync("tailscale", ["status", "--json"], {
      encoding: "utf-8",
      timeout: 10000,
    });
  } catch {
    throw new CliError(
      "Failed to run 'tailscale status'. Is Tailscale installed and running?"
    );
  }

  const status = JSON.parse(output) as TailscaleStatus;

  // Peer の中から quietsync-relay を探す
  for (const [, peer] of Object.entries(status.Peer ?? {})) {
    if (peer.HostName === "quietsync-relay") {
      const ip = peer.TailscaleIPs?.[0];
      if (ip) return ip;
    }
  }

  throw new CliError(
    'No "quietsync-relay" found on your Tailscale network. Is the relay deployed and connected to Tailscale?'
  );
}

interface TailscaleStatus {
  Peer?: Record<
    string,
    {
      HostName?: string;
      TailscaleIPs?: string[];
    }
  >;
}
