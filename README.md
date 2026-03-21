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
- **Relay-side encryption (censorship resistance)** — optional end-to-end encryption using Syncthing's Untrusted Device feature; the relay stores only encrypted blobs, protecting data from AWS-level inspection and legal disclosure requests
- **Infrastructure as Code** — entire AWS stack managed with CDK (`npx cdk deploy`)
- **Declarative folder management** — master config defines folders, each PC maps them to local paths
- **Flexible storage backends** — choose between EBS (low latency, simple) or S3 (cost-effective at scale, encryption enforced)
- **Self-healing** — Syncthing certificates backed up to S3 (preserves Device ID across rebuilds), daily EBS snapshots
- **Health monitoring** — disk/memory/process checks every 15 min, CloudWatch Alarm, email alerts
- **Conflict detection** — `quietsync conflicts` finds and lists Syncthing conflict files
- **Tailscale auth key rotation** — Lambda rotates keys daily via OAuth, no static secrets
- **No telemetry, no phone home** — quietsync sends no data to developers or third parties ([full network communication list](SECURITY.md#network-communications))

## Cost

Costs vary depending on the storage mode. Fixed costs (EC2 t4g.nano, CloudWatch, Lambda, etc.) are ~$4.0/month in both modes. All prices are for us-east-1.

### EBS mode (default)

| Storage | EBS ($0.08/GB) | Snapshots* | Total |
|---|---|---|---|
| 30 GB (default) | $2.4 | ~$0.75 | **~$7.2/month** |
| 100 GB | $8.0 | ~$2.5 | **~$14.5/month** |
| 500 GB | $40.0 | ~$12.5 | **~$56.5/month** |
| 1 TB | $80.0 | ~$25.0 | **~$109/month** |

\* EBS Snapshots are incremental — estimates assume ~10% daily change with 7 generations.

### S3 mode

| Storage | S3 ($0.023/GB) | API calls** | Total |
|---|---|---|---|
| 30 GB | $0.69 | ~$0.5 | **~$5.2/month** |
| 100 GB | $2.3 | ~$1 | **~$7.3/month** |
| 500 GB | $11.5 | ~$3 | **~$18.5/month** |
| 1 TB | $23.0 | ~$5 | **~$32/month** |

\*\* S3 API call costs depend on file count and sync frequency. Estimates assume moderate usage. No snapshots needed — S3 provides 99.999999999% durability by default.

### Cost comparison at a glance

| Storage | EBS mode | S3 mode | Savings |
|---|---|---|---|
| 30 GB | ~$7.2 | ~$5.2 | 28% |
| 100 GB | ~$14.5 | ~$7.3 | 50% |
| 500 GB | ~$56.5 | ~$18.5 | 67% |
| 1 TB | ~$109 | ~$32 | 71% |

### How does this compare to other solutions?

quietsync is not the cheapest storage option — it's designed for users who need **cryptographically guaranteed data sovereignty**. Here's how S3 mode compares:

**vs. commercial cloud storage**

| Service | 100 GB | 1 TB | Data sovereignty |
|---|---|---|---|
| **quietsync (S3 mode)** | **~$7.3** | **~$32** | Your AWS account, encryption keys only on your PCs |
| Google One | $2.5 | — ($10/2TB) | Google's infrastructure, Google holds keys |
| Dropbox Plus | — | — ($12/2TB) | Dropbox infrastructure, Dropbox holds keys |
| OneDrive (M365) | — | $7 | Microsoft infrastructure, Microsoft holds keys |

**vs. end-to-end encrypted services**

| Service | 100 GB | 1 TB | Trust model |
|---|---|---|---|
| **quietsync (S3 mode)** | **~$7.3** | **~$32** | Encryption keys exist only on your PCs — cryptographically enforced |
| Tresorit | — ($10/1TB) | $10 | Zero-knowledge *claimed* — Swiss jurisdiction, closed source |
| ProtonDrive | ~$4 (200GB) | ~$10 (Unlimited) | Zero-knowledge *claimed* — Swiss jurisdiction, partially open source |

**vs. self-hosted alternatives**

| Setup | 100 GB | 1 TB | Ease of operation |
|---|---|---|---|
| **quietsync (S3 mode)** | **~$7.3** | **~$32** | `cdk deploy`, automated health checks & key rotation |
| Hetzner VPS + Syncthing | ~$8 | ~$52 | Manual setup, manual maintenance |
| Oracle Cloud Free Tier | ~$0 | — | Free but limited (200 GB max), manual setup, no SLA |

**Key takeaway:** quietsync with S3 mode is cost-competitive with self-hosted alternatives while providing automated operations. Compared to E2E encrypted services, you pay more — but in return you get **verifiable** encryption where no third party can ever access your data, not even in theory.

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

# EBS mode (default)
npx cdk deploy -c alertEmail=you@example.com

# Or S3 mode (lower cost, encryption enforced)
npx cdk deploy -c alertEmail=you@example.com -c storageType=s3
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

If relay-side encryption is enabled in your master config, set the password during init:
```bash
quietsync init <RELAY-DEVICE-ID> --relay-address tcp://100.x.x.x:22000 \
  --encryption-password "your-secret-password"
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

If encryption is enabled and no password is configured yet, you will be prompted to enter one. You can also pass it explicitly:
```bash
quietsync add my-project ~/projects/my-project --encryption-password "your-secret-password"
```

## Storage Modes

quietsync supports two storage backends for the EC2 relay. Choose at deploy time with `-c storageType=ebs` (default) or `-c storageType=s3`.

### EBS mode (default)

```bash
npx cdk deploy                          # 30GB default
npx cdk deploy -c volumeSizeGb=100      # custom size
```

Syncthing data is stored directly on an EBS gp3 volume attached to the EC2 instance.

- **Performance:** Low latency, native filesystem — best sync speed for Syncthing
- **Disaster recovery:** Daily automated EBS snapshots (7 generations by default)
- **Encryption:** Optional (`"encryption": true` in master config)
- **Best for:** Small to medium data volumes (up to ~100 GB), users who prioritize sync speed

### S3 mode

```bash
npx cdk deploy -c storageType=s3
```

Syncthing data is stored in a dedicated S3 bucket, mounted to the EC2 instance via [mountpoint-s3](https://github.com/awslabs/mountpoint-for-amazon-s3) (AWS official S3 FUSE client).

- **Performance:** Higher latency than EBS for metadata operations (file listing, rename). Syncthing sync will be slower, especially with many small files. Throughput for large file transfers is comparable.
- **Disaster recovery:** No snapshots needed — S3 provides 99.999999999% (11 nines) durability natively
- **Encryption:** Always required (`"encryption": true` is enforced by the CLI). S3 has a broader access surface than EBS (accessible via API, not just the instance), so encryption is mandatory to protect data.
- **Best for:** Large data volumes (100 GB+), cost-sensitive deployments, users who prioritize censorship resistance

### Comparison

| | EBS mode | S3 mode |
|---|---|---|
| Storage cost | $0.08/GB/month | $0.023/GB/month |
| Snapshots | Required (included) | Not needed |
| Cost at 1 TB | ~$109/month | ~$32/month |
| Sync latency | Low | Higher (FUSE overhead) |
| File listing speed | Fast | Slower (S3 API calls) |
| Large file throughput | Fast | Comparable |
| Encryption | Optional | **Required** |
| Root volume | Configurable (default 30 GB) | Fixed 8 GB (OS only) |
| Durability | 99.999% (EBS) + snapshots | 99.999999999% (S3) |

> **Note:** You cannot switch storage modes on an existing deployment without data migration. Choose your storage mode before initial deployment, or plan for a manual data transfer if switching later.

## Relay-Side Encryption

quietsync supports optional end-to-end encryption using Syncthing's [Untrusted (Encrypted)](https://docs.syncthing.net/users/untrusted.html) device feature. When enabled, the EC2 relay stores only encrypted data — it cannot read your files even with root access to the instance.

This protects against:
- AWS-level data inspection or censorship
- Legal disclosure requests (subpoenas) targeting your AWS account
- Account suspension leading to data exposure

### How it works

```mermaid
graph LR
  subgraph "Client PC (trusted)"
    F["Plain files"]
    S["Syncthing<br>(encrypts with password)"]
    F --> S
  end
  subgraph "EC2 Relay (untrusted)"
    E["Encrypted blobs<br>(receiveEncrypted)"]
  end
  subgraph "Another PC (trusted)"
    S2["Syncthing<br>(decrypts with password)"]
    F2["Plain files"]
    S2 --> F2
  end

  S -->|"encrypted transfer"| E
  E -->|"encrypted transfer"| S2
```

- The encryption password is set on each client PC and never sent to the relay
- The encryption key is derived from the folder ID + password
- All client PCs must use the **same password**
- The password is stored locally in `~/.config/quietsync/local-config.json`

### Enabling encryption

Set `"encryption": true` in master-config.json on the relay:

```json
{
  "version": 1,
  "relayDeviceId": "...",
  "relayAddress": "tcp://100.x.x.x:22000",
  "encryption": true,
  "folders": [...]
}
```

Then set the password on each client PC:

```bash
# During init
quietsync init <RELAY-DEVICE-ID> --encryption-password "your-secret-password"

# Or during add (prompted interactively if not set)
quietsync add my-project ~/projects/my-project
```

> **Warning:** If you lose the encryption password and all client PCs are lost, the data on the relay is **unrecoverable**. Local files on each client PC remain in plaintext and are unaffected.

## CLI Commands

| Command | Description |
|---|---|
| `quietsync init <device-id>` | Initialize on this machine (one-time) |
| `quietsync status` | Show all folders and their sync state |
| `quietsync add <id> <path>` | Map a folder to a local directory |
| `quietsync remove <id>` | Remove a folder mapping (preserves local data) |
| `quietsync sync` | Reconcile all mappings with Syncthing |
| `quietsync conflicts` | List sync conflict files across all folders |

### Notable options

| Option | Commands | Description |
|---|---|---|
| `--encryption-password <pw>` | `init`, `add` | Set the relay-side encryption password |
| `--relay-address <addr>` | `init` | Relay Syncthing address (`tcp://ip:port`) |
| `--api-key <key>` | `init` | Syncthing API key (auto-detected by default) |
| `--force` | `init`, `add`, `remove` | Overwrite existing configuration |

## Master Config

The master config (`master-config.json`) defines all sync folders and lives on the EC2 relay. It's distributed to clients via a special Syncthing meta folder.

```json
{
  "version": 1,
  "relayDeviceId": "XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX-XXXXXXX",
  "relayAddress": "tcp://100.x.x.x:22000",
  "storageType": "s3",
  "encryption": true,
  "folders": [
    {
      "id": "my-project",
      "label": "My Project",
      "stignore": ["node_modules", "dist", ".next"]
    }
  ]
}
```

| Field | Type | Description |
|---|---|---|
| `version` | number | Config version (currently `1`) |
| `relayDeviceId` | string | Syncthing Device ID of the EC2 relay |
| `relayAddress` | string | Syncthing listen address of the relay |
| `storageType` | `"ebs"` \| `"s3"`? | Relay storage backend (default: `"ebs"`) |
| `encryption` | boolean? | Enable relay-side encryption (default: `false`, **required** when `storageType` is `"s3"`) |
| `folders[].id` | string | Unique folder identifier |
| `folders[].label` | string | Display name |
| `folders[].description` | string? | Optional description |
| `folders[].stignore` | string[]? | Patterns for `.stignore` file |

## Disaster Recovery

### EBS mode

| Scenario | Recovery | Client action |
|---|---|---|
| EBS corruption | Restore from daily snapshot | None |
| EC2 instance lost | `cdk deploy` — certs restored from S3, same Device ID | None (auto-reconnect) |
| S3 (certs) + snapshots lost | `cdk deploy` — new Device ID | `quietsync init --force` |

### S3 mode

| Scenario | Recovery | Client action |
|---|---|---|
| EC2 instance lost | `cdk deploy` — certs restored from S3, data intact in S3 | None (auto-reconnect) |
| S3 data bucket lost | Data lost; re-sync from client PCs | `quietsync sync` |
| S3 (certs) bucket lost | `cdk deploy` — new Device ID, data bucket unaffected | `quietsync init --force` |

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
│       ├── syncthing/            # Syncthing REST API client
│       └── helpers.ts            # Utilities (atomic writes, password prompt)
├── cdk.json
└── package.json
```

## Security

See [SECURITY.md](SECURITY.md) for the full security model, trust boundaries, infrastructure details, and the complete list of network endpoints.

To report a vulnerability, use the [Security tab](https://github.com/kr9ly/quietsync/security) — do not open a public issue.

## License

MIT
