import { SyncthingApiError, SyncthingNotRunningError } from "../errors.js";

export interface SyncthingFolderDevice {
  deviceID: string;
  encryptionPassword?: string;
}

export interface SyncthingFolderConfig {
  id: string;
  label: string;
  path: string;
  devices: SyncthingFolderDevice[];
  type?: string;
  rescanIntervalS?: number;
  fsWatcherEnabled?: boolean;
}

export interface SyncthingDeviceConfig {
  deviceID: string;
  name?: string;
  addresses: string[];
  autoAcceptFolders?: boolean;
}

export class SyncthingClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string
  ) {}

  private async request<T>(
    method: string,
    path: string,
    body?: unknown
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let resp: Response;
    try {
      resp = await fetch(url, {
        method,
        headers: {
          "X-API-Key": this.apiKey,
          ...(body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new SyncthingNotRunningError(this.baseUrl);
    }

    if (!resp.ok) {
      const text = await resp.text();
      throw new SyncthingApiError(resp.status, text);
    }

    const contentType = resp.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      return (await resp.json()) as T;
    }
    return (await resp.text()) as unknown as T;
  }

  async getSystemStatus(): Promise<Record<string, unknown>> {
    return this.request("GET", "/rest/system/status");
  }

  async getFolders(): Promise<SyncthingFolderConfig[]> {
    return this.request("GET", "/rest/config/folders");
  }

  async getFolder(id: string): Promise<SyncthingFolderConfig | null> {
    try {
      return await this.request("GET", `/rest/config/folders/${encodeURIComponent(id)}`);
    } catch (err) {
      if (err instanceof SyncthingApiError && err.statusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  async putFolder(config: SyncthingFolderConfig): Promise<void> {
    await this.request("PUT", `/rest/config/folders/${encodeURIComponent(config.id)}`, config);
  }

  async deleteFolder(id: string): Promise<void> {
    await this.request("DELETE", `/rest/config/folders/${encodeURIComponent(id)}`);
  }

  async getDevices(): Promise<SyncthingDeviceConfig[]> {
    return this.request("GET", "/rest/config/devices");
  }

  async putDevice(config: SyncthingDeviceConfig): Promise<void> {
    await this.request("PUT", `/rest/config/devices/${encodeURIComponent(config.deviceID)}`, config);
  }

  async deleteDevice(deviceID: string): Promise<void> {
    await this.request("DELETE", `/rest/config/devices/${encodeURIComponent(deviceID)}`);
  }

  async getConnections(): Promise<Record<string, unknown>> {
    return this.request("GET", "/rest/system/connections");
  }

  /** フォルダのDB状態を取得（コンフリクト数等） */
  async getFolderStatus(id: string): Promise<FolderStatus> {
    return this.request("GET", `/rest/db/status?folder=${encodeURIComponent(id)}`);
  }

  /** フォルダ内のコンフリクト一覧を取得 */
  async getFolderConflicts(id: string): Promise<ConflictEntry[]> {
    // Syncthing API: /rest/db/localchanged returns conflict files
    const resp = await this.request<{ files: ConflictEntry[] }>(
      "GET",
      `/rest/db/localchanged?folder=${encodeURIComponent(id)}`
    );
    return resp.files ?? [];
  }
}

export interface FolderStatus {
  globalFiles: number;
  localFiles: number;
  needFiles: number;
  state: string;
  stateChanged: string;
  receiveOnlyTotalItems: number;
}

export interface ConflictEntry {
  name: string;
  type: string;
  size: number;
  modified: string;
}
