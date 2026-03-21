# quietsync

[![CI](https://github.com/kr9ly/quietsync/actions/workflows/ci.yml/badge.svg)](https://github.com/kr9ly/quietsync/actions/workflows/ci.yml)

[日本語](README.ja.md)

> **⚠️ This project is in early development and has not yet been validated through dogfooding by the author. Do not use in production.**

Secure, self-hosted file sync across multiple machines — works even when they're never online at the same time.

```mermaid
graph LR
  subgraph "PC-A (WSL2)"
    A[Syncthing<br>+ quietsync]
  end
  subgraph "AWS EC2 (always-on)"
    R[Syncthing<br>+ Tailscale<br>+ EBS gp3]
  end
  subgraph "PC-B (WSL2)"
    B[Syncthing<br>+ quietsync]
  end

  A <-->|Tailscale VPN<br>WireGuard| R
  R <-->|Tailscale VPN<br>WireGuard| B
```

## What is this?

quietsync bridges the gap between cloud sync services and self-hosted solutions:

- **Unlike Dropbox/Google Drive** — your data stays in your own AWS account
- **Unlike plain Syncthing** — works when machines aren't online simultaneously (EC2 relay holds data)
- **Unlike Git** — syncs all file types automatically, no manual commits
- **Unlike rsync** — bidirectional sync with conflict detection

## Features

- **Asynchronous sync** — EC2 relay ensures data is always available for the next machine that comes online
- **Zero-trust networking** — Tailscale (WireGuard) + Syncthing (TLS) double encryption, no public ports
- **Infrastructure as Code** — entire AWS stack managed with CDK (`npx cdk deploy`)
- **Declarative folder management** — master config defines folders, each PC maps them to local paths
- **Self-healing** — Syncthing certificates backed up to S3 (preserves Device ID across rebuilds), daily EBS snapshots
- **Health monitoring** — disk/memory/process checks every 15 min, CloudWatch Alarm, email alerts
- **Conflict detection** — `quietsync conflicts` finds and lists Syncthing conflict files
- **Tailscale auth key rotation** — Lambda rotates keys daily via OAuth, no static secrets
- **No telemetry, no phone home** — quietsync sends no data to developers or third parties ([full network communication list](SECURITY.md#network-communications))

## Cost

| Resource | Monthly |
|---|---|
| EC2 t4g.nano | ~$3.1 |
| EBS gp3 30GB | ~$2.4 |
| EBS Snapshots (7 generations) | ~$0.75 |
| CloudWatch custom metrics | ~$0.90 |
| S3, Lambda, SNS | ~$0 |
| **Total** | **~$7.2/month** |

## Prerequisites

- AWS account with CDK bootstrapped
- [Tailscale](https://tailscale.com/) account (free tier)
- Syncthing installed on each client PC
- Node.js 18+

## Setup

### 1. Tailscale preparation

Create an OAuth client in [Tailscale Admin Console](https://login.tailscale.com/admin/settings/keys) (Settings > OAuth clients, scope: `devices:write`).

Add to your Tailscale ACL:
```json
"tagOwners": {
  "tag:quietsync-relay": ["autogroup:admin"]
}
```

Store credentials in AWS:
```bash
aws secretsmanager create-secret \
  --name "quietsync/tailscale-oauth" \
  --secret-string '{"client_id":"...","client_secret":"..."}'
```

### 2. Deploy infrastructure

```bash
git clone <repo>
cd quietsync
npm install
npx cdk deploy -c alertEmail=you@example.com
```

After deploy, trigger initial auth key rotation:
```bash
aws lambda invoke --function-name <RotationFunctionName from output> /dev/stdout
```

### 3. Initialize client PCs

On each PC, install Tailscale and Syncthing, then:

```bash
# Authenticate Tailscale (browser login, one-time)
sudo tailscale up

# Install quietsync CLI
cd cli && npm install && npm run build && npm link

# Get the relay's Device ID (from EC2 setup log or Syncthing GUI)
# Initialize quietsync
quietsync init <RELAY-DEVICE-ID> --relay-address tcp://100.x.x.x:22000
```

### 4. Add folders

Once the meta folder syncs (check via `quietsync status`):

```bash
# See available folders
quietsync status

# Map a folder to a local path
quietsync add my-project ~/projects/my-project

# Each PC can use different local paths
# PC-A: quietsync add my-project ~/projects/my-project
# PC-B: quietsync add my-project ~/work/my-project
```

## CLI Commands

| Command | Description |
|---|---|
| `quietsync init <device-id>` | Initialize on this machine (one-time) |
| `quietsync status` | Show all folders and their sync state |
| `quietsync add <id> <path>` | Map a folder to a local directory |
| `quietsync remove <id>` | Remove a folder mapping (preserves local data) |
| `quietsync sync` | Reconcile all mappings with Syncthing |
| `quietsync conflicts` | List sync conflict files across all folders |

## Master Config

The master config (`master-config.json`) defines all sync folders and lives on the EC2 relay. It's distributed to clients via a special Syncthing meta folder.

```json
{
  "version": 1,
  "relayDeviceId": "XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX",
  "relayAddress": "tcp://100.x.x.x:22000",
  "folders": [
    {
      "id": "my-project",
      "label": "My Project",
      "stignore": ["node_modules", "dist", ".next"]
    }
  ]
}
```

## Disaster Recovery

| Scenario | Recovery | Client action |
|---|---|---|
| EBS corruption | Restore from daily snapshot | None |
| EC2 instance lost | `cdk deploy` — certs restored from S3, same Device ID | None (auto-reconnect) |
| S3 + snapshots lost | `cdk deploy` — new Device ID | `quietsync init --force` |

## Project Structure

```
quietsync/
├── bin/quietsync.ts              # CDK app entry
├── lib/quietsync-stack.ts        # AWS infrastructure (EC2, S3, Lambda, DLM, CloudWatch)
├── lambda/rotate-auth-key/
│   └── index.mjs                 # Tailscale auth key rotation
├── scripts/
│   └── user-data.sh              # EC2 bootstrap (Tailscale + Syncthing + health check)
├── cli/
│   └── src/
│       ├── index.ts              # CLI entry (commander)
│       ├── commands/             # init, status, add, remove, sync, conflicts
│       ├── config/               # Master/local config management
│       └── syncthing/            # Syncthing REST API client
├── cdk.json
└── package.json
```

## Security

See [SECURITY.md](SECURITY.md) for the full security model, trust boundaries, infrastructure details, and the complete list of network endpoints.

To report a vulnerability, use the [Security tab](https://github.com/kr9ly/quietsync/security) — do not open a public issue.

## License

MIT
