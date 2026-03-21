export class CliError extends Error {
  constructor(
    message: string,
    public readonly exitCode: number = 1
  ) {
    super(message);
    this.name = "CliError";
  }
}

export class SyncthingApiError extends CliError {
  constructor(
    public readonly statusCode: number,
    public readonly responseBody: string
  ) {
    super(`Syncthing API error (${statusCode}): ${responseBody}`);
    this.name = "SyncthingApiError";
  }
}

export class ConfigNotFoundError extends CliError {
  constructor(path: string, hint?: string) {
    super(
      `Config not found: ${path}${hint ? `\nHint: ${hint}` : ""}`
    );
    this.name = "ConfigNotFoundError";
  }
}

export class ConfigParseError extends CliError {
  constructor(path: string, cause: unknown) {
    super(`Failed to parse config: ${path} (${cause})`);
    this.name = "ConfigParseError";
  }
}

export class FolderConflictError extends CliError {
  constructor(folderId: string, existingPath: string, requestedPath: string) {
    super(
      `Folder "${folderId}" already exists in Syncthing with path "${existingPath}" (requested: "${requestedPath}"). Use --force or remove first.`
    );
    this.name = "FolderConflictError";
  }
}

export class SyncthingNotRunningError extends CliError {
  constructor(url: string) {
    super(`Cannot connect to Syncthing at ${url}. Is it running?`);
    this.name = "SyncthingNotRunningError";
  }
}
