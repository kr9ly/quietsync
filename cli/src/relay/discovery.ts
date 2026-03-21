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
 * 同名のデバイスが複数ある場合は、実際に応答するものを採用する。
 */
export async function discoverRelay(): Promise<RelayInfo> {
  const candidateIps = findRelayIps();

  // 全候補に並行リクエスト、最初に成功したものを返す
  const result = await Promise.any(
    candidateIps.map((ip) => fetchRelayInfo(ip))
  ).catch(() => {
    throw new CliError(
      "No reachable quietsync-relay found. Is the relay running and connected to Tailscale?"
    );
  });

  return result;
}

/**
 * 指定した IP のディスカバリーエンドポイントからリレー情報を取得する。
 */
export async function fetchRelayInfo(relayIp: string): Promise<RelayInfo> {
  const url = `http://${relayIp}:8385/relay-info`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });

  if (!resp.ok) {
    throw new Error(`Discovery returned ${resp.status}`);
  }

  const data = (await resp.json()) as Record<string, unknown>;
  const deviceId = data.deviceId as string | undefined;
  const address = data.address as string | undefined;
  const syncthingApiKey = data.syncthingApiKey as string | undefined;

  if (!deviceId || !address || !syncthingApiKey) {
    throw new Error("Incomplete relay info");
  }

  return { deviceId, address, syncthingApiKey };
}

/**
 * `tailscale status --json` から全ての quietsync-relay の IPv4 を収集する。
 */
function findRelayIps(): string[] {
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
  const ips: string[] = [];

  for (const [, peer] of Object.entries(status.Peer ?? {})) {
    if (peer.HostName === "quietsync-relay") {
      // IPv4 のみ使用（IPv6 の fd7a:... は除外）
      const ipv4 = peer.TailscaleIPs?.find((ip) => !ip.includes(":"));
      if (ipv4) ips.push(ipv4);
    }
  }

  if (ips.length === 0) {
    throw new CliError(
      'No "quietsync-relay" found on your Tailscale network. Is the relay deployed and connected to Tailscale?'
    );
  }

  return ips;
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
