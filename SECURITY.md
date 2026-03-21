# Security

[日本語](SECURITY.ja.md)

## Security Model

quietsync is an **orchestration layer** — it does not implement its own cryptography, authentication, or transport security. Instead, it delegates these responsibilities to battle-tested components:

| Concern | Delegated to | Details |
|---|---|---|
| Network encryption | [Tailscale](https://tailscale.com/) (WireGuard) | All traffic between machines travels over Tailscale's WireGuard tunnels. No public ports are exposed. |
| File transfer encryption | [Syncthing](https://syncthing.net/) (TLS 1.3) | Syncthing encrypts all data in transit using TLS, on top of the WireGuard layer. |
| Device authentication | Syncthing Device IDs | Syncthing uses certificate-based Device IDs. Only explicitly paired devices can exchange data. |
| Network access control | Tailscale ACLs | Tailscale ACLs restrict which devices can communicate. The relay uses a dedicated tag (`tag:quietsync-relay`). |
| Cloud infrastructure | AWS (CDK-managed) | All AWS resources are defined as Infrastructure as Code, auditable in `lib/quietsync-stack.ts`. |

### What quietsync itself does

quietsync's own code is limited to:

- **CLI orchestration** — reading/writing JSON config files and calling the Syncthing REST API on `localhost`
- **AWS infrastructure definition** — CDK stack for EC2, S3, Lambda, CloudWatch
- **EC2 bootstrap script** — installing and configuring Tailscale + Syncthing on the relay instance
- **Lambda function** — rotating Tailscale auth keys via the Tailscale OAuth API

### Trust boundaries

```
┌─────────────────────────────────────────────────────────┐
│ Your AWS Account                                        │
│  ┌──────────────┐  ┌──────────┐  ┌───────────────────┐ │
│  │ EC2 (relay)  │  │ S3       │  │ Secrets Manager   │ │
│  │ - Syncthing  │  │ - certs  │  │ - Tailscale OAuth │ │
│  │ - Tailscale  │  │          │  │                   │ │
│  └──────────────┘  └──────────┘  └───────────────────┘ │
└─────────────────────────────────────────────────────────┘
         ▲ Tailscale VPN (WireGuard)
         │ No public ports
┌────────┴────────┐
│ Your PCs (WSL2) │
│ - Syncthing     │
│ - quietsync CLI │
└─────────────────┘
```

**Trusted:**
- Your AWS account and IAM permissions
- Tailscale coordination server (for key exchange and ACLs)
- Syncthing's cryptographic identity (Device ID = certificate fingerprint)

**Not trusted:**
- The public internet — no inbound ports are open; all traffic goes through Tailscale
- quietsync itself — it has no access to file contents during sync; Syncthing handles all data transfer directly

## Infrastructure Security Details

### Network isolation
- The EC2 security group allows **no inbound traffic**. All connectivity is via Tailscale (outbound-initiated WireGuard tunnels).
- Syncthing is configured to listen only on the Tailscale IP, with global discovery, relaying, and NAT traversal disabled.

### Encryption at rest
- EBS volumes are encrypted (`encrypted: true` in CDK).
- S3 bucket uses server-side encryption (SSE-S3) with versioning enabled.

### Secrets management
- Tailscale OAuth credentials are stored in AWS Secrets Manager (not in code or environment variables).
- Tailscale auth keys are short-lived (48 hours), rotated daily by Lambda, and stored in SSM Parameter Store.
- No static Tailscale auth keys exist.

### Syncthing certificate persistence
- Syncthing certificates (which determine Device ID) are backed up to S3 with versioning.
- This allows EC2 instance replacement without requiring clients to re-pair.
- Certificate files are only accessible to the EC2 instance role.

### Monitoring
- A health check runs every 15 minutes, monitoring disk usage, memory usage, Syncthing process, and Tailscale connectivity.
- CloudWatch Alarms fire if the relay is unhealthy for 30+ minutes or stops reporting.
- Alert notifications are sent via SNS (email).

### EBS snapshots
- Daily EBS snapshots via DLM with 7-generation retention.
- Snapshots inherit the encryption of the source volume.

## Local CLI Security

- The CLI communicates with Syncthing via its REST API on `localhost` only.
- The Syncthing API key is stored in `~/.config/quietsync/local-config.json` with user-only file permissions.
- The CLI performs atomic writes to config files to prevent corruption.

## Network Communications

quietsync does **not** send any data to the developers or any third party. Below is the complete list of network endpoints that each component communicates with:

### CLI (runs on your PC)

| Destination | Purpose | Source |
|---|---|---|
| `localhost:8384` (Syncthing REST API) | Manage folder/device configuration | `cli/src/syncthing/client.ts` |

The CLI makes **no external network requests**. All communication is with the local Syncthing instance.

### Lambda (runs in your AWS account)

| Destination | Purpose | Source |
|---|---|---|
| AWS Secrets Manager API | Read Tailscale OAuth credentials | `lambda/rotate-auth-key/index.mjs` |
| `api.tailscale.com` | Obtain OAuth token and generate auth key | `lambda/rotate-auth-key/index.mjs` |
| AWS SSM Parameter Store API | Store rotated auth key | `lambda/rotate-auth-key/index.mjs` |

### EC2 bootstrap (runs once on instance creation)

| Destination | Purpose | Source |
|---|---|---|
| EC2 Instance Metadata (`169.254.169.254`) | Get region and instance ID | `scripts/user-data.sh` |
| Ubuntu APT repositories | System packages | `scripts/user-data.sh` |
| `tailscale.com/install.sh` | Install Tailscale | `scripts/user-data.sh` |
| `apt.syncthing.net` | Install Syncthing | `scripts/user-data.sh` |
| AWS SSM Parameter Store API | Read Tailscale auth key | `scripts/user-data.sh` |
| AWS S3 API | Backup/restore Syncthing certificates | `scripts/user-data.sh` |
| Tailscale coordination server | Join Tailscale network | `scripts/user-data.sh` |

### EC2 health check (runs every 15 minutes)

| Destination | Purpose | Source |
|---|---|---|
| EC2 Instance Metadata (`169.254.169.254`) | Get region and instance ID | `scripts/user-data.sh` |
| AWS CloudWatch API | Publish health metrics | `scripts/user-data.sh` |

### CDK deploy (runs on your PC, one-time)

| Destination | Purpose | Source |
|---|---|---|
| AWS CloudFormation API | Deploy/update infrastructure | Standard CDK behavior |

You can verify this list by searching the codebase for `fetch(`, `curl`, and `aws ` commands.

## Known Limitations

- **Syncthing GUI exposure**: The Syncthing GUI on the relay listens on the Tailscale IP (not `localhost`). Any device on your Tailscale network can access it. Consider adding Syncthing GUI authentication if your tailnet includes untrusted devices.
- **Single-account trust**: All data is stored in a single AWS account. Compromise of the AWS account means compromise of the relay and certificate backups.
- **No end-to-end encryption**: Files are encrypted in transit and at rest, but are stored unencrypted on the EBS volume. The EC2 instance (and anyone with SSH/SSM access) can read synced files.

## Reporting a Vulnerability

If you discover a security vulnerability in quietsync, please report it responsibly:

1. **Do NOT open a public GitHub issue.**
2. Go to the [Security tab](https://github.com/kr9ly/quietsync/security) of this repository and click **"Report a vulnerability"**.
3. Include:
   - Description of the vulnerability
   - Steps to reproduce
   - Potential impact
4. You will receive an acknowledgment within 48 hours.

For vulnerabilities in Tailscale or Syncthing, please report directly to their respective security teams:
- Tailscale: https://tailscale.com/security
- Syncthing: https://syncthing.net/security
