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
- **Flexible storage backends** — choose between EBS (low latency, simple) or S3 (cost-effective at scale, encryption enforced)
- **Infrastructure as Code** — entire AWS stack managed with CDK (`npx cdk deploy`)
- **Self-healing** — daily EBS snapshots, safe relay rebuild via `--force` (automatic old device cleanup, no file deletion)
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

### Who is this for?

quietsync is not the cheapest storage option — it's designed for developers who need **cryptographically guaranteed data sovereignty** for project file synchronization. Here's how it positions against different categories (S3 mode pricing):

| Category | Typical cost (1 TB) | Who holds the keys? | Verifiable? |
|---|---|---|---|
| **quietsync (S3 mode)** | **~$32/month** | **Only you** | Yes — open source, self-hosted |
| Commercial cloud storage | ~$7–12/month | The provider | No |
| E2E encrypted cloud storage | ~$10/month | Provider claims "zero-knowledge" | Varies — depends on source availability |
| Self-hosted (VPS + Syncthing) | ~$30–50/month | Only you | Yes — but manual setup and maintenance |

**Key takeaway:** quietsync is cost-competitive with self-hosted alternatives while providing automated infrastructure management (`cdk deploy`). Commercial and E2E encrypted services are cheaper, but require trusting a third party with your data or their encryption claims. With quietsync, encryption keys exist only on your PCs — this is enforced by cryptography, not by policy.

## Prerequisites

- AWS account with CDK bootstrapped (AdministratorAccess recommended for CDK bootstrap)
- [Tailscale](https://login.tailscale.com/start) account (free tier)
- Syncthing installed on each client PC
- Node.js 18+

## Setup

### 1. Tailscale preparation

Create a [Tailscale](https://login.tailscale.com/start) account if you don't have one.

Add a `tagOwners` entry to your Tailscale ACL. Go to the [Access controls](https://login.tailscale.com/admin/acls/file) page, switch to JSON editor, and add the following to the top-level JSON object (uncomment the existing `tagOwners` template if present):

```json
"tagOwners": {
  "tag:quietsync-relay": ["autogroup:admin"]
}
```

Create an OAuth client in [Tailscale Admin Console](https://login.tailscale.com/admin/settings/oauth) (Tailnet Settings > Trust credentials). Required scopes:
- **Devices Core:** Write
- **Auth keys:** Write

Set the tag to `tag:quietsync-relay`.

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

Wait a few minutes for the EC2 relay to complete its setup.

### 3. Set up the first PC

On the first PC, install Tailscale and Syncthing, then:

```bash
# Authenticate Tailscale (browser login, one-time)
sudo tailscale up

# Install quietsync CLI
cd cli && npm install && npm run build && npm link

# Start Syncthing (managed by quietsync)
quietsync start

# Set up quietsync (fetches relay info from AWS automatically)
quietsync setup --aws-profile <profile> --aws-region <region>
```

Add `quietsync start` to your `.bashrc` for automatic startup:
```bash
echo 'quietsync start' >> ~/.bashrc
```

### 4. Attach folders

```bash
# Attach a folder (registers in master config and maps to local path)
quietsync attach my-project ~/projects/my-project --stignore "node_modules,dist,.git"

# Check sync status
quietsync status
```

### 5. Connect additional PCs

On each additional PC:

```bash
sudo tailscale up
cd cli && npm install && npm run build && npm link

quietsync start

# Connect to the relay (master config syncs automatically)
quietsync connect --aws-profile <profile> --aws-region <region>

# Wait for master config to sync, then attach folders
quietsync status
quietsync attach my-project ~/work/my-project
```

Add `quietsync start` to your `.bashrc` on this machine as well.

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
- The password is stored locally in `~/.quietsync/local-config.json`

### Enabling encryption

Set the password during setup or connect:

```bash
quietsync setup --encryption-password "your-secret-password" --aws-profile ...
```

Or when attaching a folder (prompted interactively if not set):
```bash
quietsync attach my-project ~/projects/my-project
```

> **Warning:** If you lose the encryption password and all client PCs are lost, the data on the relay is **unrecoverable**. Local files on each client PC remain in plaintext and are unaffected.

## CLI Commands

| Command | Description |
|---|---|
| `quietsync start` | Start Syncthing in the background (idempotent, safe for `.bashrc`) |
| `quietsync stop` | Stop the Syncthing instance managed by quietsync |
| `quietsync setup` | Set up the first machine (fetches relay info, creates master config) |
| `quietsync connect` | Connect an additional machine (fetches relay info, syncs master config) |
| `quietsync attach <id> <path>` | Attach a folder to a local directory (auto-registers if new) |
| `quietsync detach <id>` | Detach a folder from this machine (local files are preserved) |
| `quietsync status` | Show all folders and their sync state |
| `quietsync recover` | Re-register all folder mappings in Syncthing (disaster recovery) |
| `quietsync conflicts` | List sync conflict files across all folders |

### Notable options

| Option | Commands | Description |
|---|---|---|
| `--aws-profile <profile>` | `setup`, `connect` | AWS profile name for SSM access |
| `--aws-region <region>` | `setup`, `connect` | AWS region |
| `--encryption-password <pw>` | `setup`, `connect`, `attach` | Set the relay-side encryption password |
| `--stignore <patterns>` | `attach` | Comma-separated .stignore patterns for new folders |
| `--label <label>` | `attach` | Display name for new folders |
| `--force` | `setup`, `connect`, `attach`, `detach` | Reinitialize (removes old relay device, updates folder device lists) |

## Disaster Recovery

### EBS mode

| Scenario | Recovery | Client action |
|---|---|---|
| EBS corruption | Restore from daily snapshot | None |
| EC2 instance lost | `cdk deploy` (new Device ID) | `quietsync setup --force` or `connect --force` on each PC |

### S3 mode

| Scenario | Recovery | Client action |
|---|---|---|
| EC2 instance lost | `cdk deploy` (new Device ID, data intact in S3) | `quietsync setup --force` or `connect --force` on each PC |
| S3 data bucket lost | Data lost; re-sync from client PCs | `quietsync recover` |

`--force` automatically removes the old relay device from local Syncthing and updates all folder device lists to the new relay. This prevents file deletion propagation — Syncthing treats the new Device ID as a first-time connection and merges files instead of syncing deletions.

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
│       ├── commands/             # start, stop, setup, connect, attach, detach, recover, status, conflicts
│       ├── config/               # Master/local config management
│       ├── syncthing/            # Syncthing REST API client
│       ├── aws/                  # AWS SSM integration
│       └── helpers.ts            # Utilities (atomic writes, password prompt)
├── cdk.json
└── package.json
```

## Security

See [SECURITY.md](SECURITY.md) for the full security model, trust boundaries, infrastructure details, and the complete list of network endpoints.

To report a vulnerability, use the [Security tab](https://github.com/kr9ly/quietsync/security) — do not open a public issue.

## License

MIT
