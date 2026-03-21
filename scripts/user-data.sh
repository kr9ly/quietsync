#!/bin/bash
set -euo pipefail

LOG_FILE="/var/log/quietsync-relay-setup.log"
exec > >(tee -a "$LOG_FILE") 2>&1
echo "=== Setup started at $(date) ==="

# CERT_BUCKET, STORAGE_TYPE are injected by CDK UserData
: "${CERT_BUCKET:?CERT_BUCKET must be set}"
: "${STORAGE_TYPE:=ebs}"

# --- System update ---
apt-get update -y
apt-get upgrade -y

# --- Install AWS CLI v2 (for SSM Parameter Store / S3) ---
apt-get install -y jq unzip
curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-aarch64.zip" -o /tmp/awscliv2.zip
unzip -q /tmp/awscliv2.zip -d /tmp
/tmp/aws/install
rm -rf /tmp/awscliv2.zip /tmp/aws

# --- Get region from instance metadata (IMDSv2) ---
TOKEN=$(curl -s -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 300")
REGION=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/placement/region)

# --- Install Tailscale (APT repository with GPG signature verification) ---
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg | tee /usr/share/keyrings/tailscale-archive-keyring.gpg >/dev/null
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.tailscale-keyring.list | tee /etc/apt/sources.list.d/tailscale.list >/dev/null
apt-get update -y
apt-get install -y tailscale

# Retrieve auth key from SSM Parameter Store
TAILSCALE_AUTH_KEY=$(aws ssm get-parameter \
  --name "/quietsync/tailscale-auth-key" \
  --with-decryption \
  --region "$REGION" \
  --query "Parameter.Value" \
  --output text)

# Start Tailscale with auth key
systemctl enable --now tailscaled
tailscale up --authkey="$TAILSCALE_AUTH_KEY" --hostname="quietsync-relay"

# --- Install Syncthing ---
curl -fsSL https://syncthing.net/release-key.gpg | gpg --dearmor -o /usr/share/keyrings/syncthing-archive-keyring.gpg
echo "deb [signed-by=/usr/share/keyrings/syncthing-archive-keyring.gpg] https://apt.syncthing.net/ syncthing stable" \
  > /etc/apt/sources.list.d/syncthing.list
apt-get update -y
apt-get install -y syncthing

# --- Install mountpoint-s3 (S3 storage mode only) ---
if [ "$STORAGE_TYPE" = "s3" ]; then
  : "${DATA_BUCKET:?DATA_BUCKET must be set when STORAGE_TYPE=s3}"
  curl -fsSL "https://s3.amazonaws.com/mountpoint-s3-release/latest/arm64/mount-s3.deb" -o /tmp/mount-s3.deb
  apt-get install -y /tmp/mount-s3.deb
  rm -f /tmp/mount-s3.deb
fi

# --- Create syncthing user ---
useradd -m -s /bin/bash syncthing || true  # already exists on re-provision

# --- Syncthing data directory ---
SYNC_DATA_DIR="/home/syncthing/sync-data"

if [ "$STORAGE_TYPE" = "s3" ]; then
  mkdir -p "$SYNC_DATA_DIR"

  # systemd mount unit for mountpoint-s3
  SYNCTHING_UID=$(id -u syncthing)
  SYNCTHING_GID=$(id -g syncthing)
  cat > /etc/systemd/system/home-syncthing-sync\\x2ddata.mount << MOUNTUNIT
[Unit]
Description=Mountpoint-S3 mount for Syncthing data
After=network-online.target
Wants=network-online.target

[Mount]
What=${DATA_BUCKET}
Where=${SYNC_DATA_DIR}
Type=fuse.mount-s3
Options=--allow-other,--uid=${SYNCTHING_UID},--gid=${SYNCTHING_GID},--dir-mode=0755,--file-mode=0644,--region=${REGION}

[Install]
WantedBy=multi-user.target
MOUNTUNIT

  systemctl daemon-reload
  systemctl enable --now home-syncthing-sync\\x2ddata.mount

  # Verify mount succeeded
  if ! mountpoint -q "$SYNC_DATA_DIR"; then
    echo "ERROR: Failed to mount S3 bucket to $SYNC_DATA_DIR" >&2
    exit 1
  fi
  echo "S3 bucket ${DATA_BUCKET} mounted at ${SYNC_DATA_DIR}"
else
  mkdir -p "$SYNC_DATA_DIR"
fi

# Save storage config for health check
echo "STORAGE_TYPE=${STORAGE_TYPE}" > /etc/quietsync-env

# --- Syncthing certificate restore/generate ---
SYNCTHING_STATE_DIR="/home/syncthing/.local/state/syncthing"
mkdir -p "$SYNCTHING_STATE_DIR"

CERT_RESTORED=false
# Try to restore certificates from S3 (preserves Device ID)
if aws s3 cp "s3://${CERT_BUCKET}/syncthing/cert.pem" "${SYNCTHING_STATE_DIR}/cert.pem" --region "$REGION" 2>/dev/null \
   && aws s3 cp "s3://${CERT_BUCKET}/syncthing/key.pem" "${SYNCTHING_STATE_DIR}/key.pem" --region "$REGION" 2>/dev/null; then
  echo "Certificates restored from S3. Device ID will be preserved."
  CERT_RESTORED=true
else
  echo "No existing certificates in S3. Will generate new ones."
fi

chown -R syncthing:syncthing /home/syncthing

# Generate config (uses existing certs if restored, generates new ones if not)
su - syncthing -c "syncthing generate"

# If certs were newly generated, back them up to S3
if [ "$CERT_RESTORED" = false ]; then
  echo "Backing up new certificates to S3..."
  aws s3 cp "${SYNCTHING_STATE_DIR}/cert.pem" "s3://${CERT_BUCKET}/syncthing/cert.pem" --region "$REGION"
  aws s3 cp "${SYNCTHING_STATE_DIR}/key.pem" "s3://${CERT_BUCKET}/syncthing/key.pem" --region "$REGION"
  echo "Certificates backed up to S3."
fi

# Log the Device ID for reference
DEVICE_ID=$(su - syncthing -c "syncthing --device-id")
echo "Syncthing Device ID: $DEVICE_ID"

# --- Configure Syncthing to listen only on Tailscale interface ---
SYNCTHING_CONFIG="${SYNCTHING_STATE_DIR}/config.xml"

sleep 2

TAILSCALE_IP=$(tailscale ip -4)
sed -i "s|<address>127.0.0.1:8384</address>|<address>${TAILSCALE_IP}:8384</address>|" "$SYNCTHING_CONFIG"
sed -i "s|<listenAddress>default</listenAddress>|<listenAddress>tcp://${TAILSCALE_IP}:22000</listenAddress>|" "$SYNCTHING_CONFIG"

# Disable global discovery and relaying (Tailscale handles connectivity)
sed -i 's|<globalAnnounceEnabled>true</globalAnnounceEnabled>|<globalAnnounceEnabled>false</globalAnnounceEnabled>|' "$SYNCTHING_CONFIG"
sed -i 's|<relaysEnabled>true</relaysEnabled>|<relaysEnabled>false</relaysEnabled>|' "$SYNCTHING_CONFIG"
sed -i 's|<natEnabled>true</natEnabled>|<natEnabled>false</natEnabled>|' "$SYNCTHING_CONFIG"

chown syncthing:syncthing "$SYNCTHING_CONFIG"

# --- Create systemd service for Syncthing ---
cat > /etc/systemd/system/syncthing.service << 'UNIT'
[Unit]
Description=Syncthing - File Synchronization
Documentation=man:syncthing(1)
After=network.target tailscaled.service
Wants=tailscaled.service

[Service]
User=syncthing
Group=syncthing
ExecStart=/usr/bin/syncthing serve --no-browser --no-restart
Restart=on-failure
RestartSec=10
SuccessExitStatus=3 4
RestartForceExitStatus=3 4

# Security hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=false
ReadWritePaths=/home/syncthing
PrivateTmp=true
ProtectKernelTunables=true
ProtectControlGroups=true

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload

# S3モード: Syncthingのマウント依存を追加
if [ "$STORAGE_TYPE" = "s3" ]; then
  mkdir -p /etc/systemd/system/syncthing.service.d
  cat > /etc/systemd/system/syncthing.service.d/s3-mount.conf << 'DROPIN'
[Unit]
RequiresMountsFor=/home/syncthing/sync-data
After=home-syncthing-sync\x2ddata.mount
Requires=home-syncthing-sync\x2ddata.mount
DROPIN
  systemctl daemon-reload
fi

systemctl enable --now syncthing

# Wait for Syncthing API to be ready, then set default folder path for auto-accept
SYNCTHING_API_KEY=$(grep -oP '<apikey>\K[^<]+' "$SYNCTHING_CONFIG")
for i in $(seq 1 30); do
  if curl -sf -H "X-API-Key: $SYNCTHING_API_KEY" "http://${TAILSCALE_IP}:8384/rest/system/status" >/dev/null 2>&1; then
    curl -s -X PATCH \
      -H "X-API-Key: $SYNCTHING_API_KEY" \
      -H "Content-Type: application/json" \
      -d "{\"path\": \"${SYNC_DATA_DIR}\"}" \
      "http://${TAILSCALE_IP}:8384/rest/config/defaults/folder"
    echo "Default folder path set to ${SYNC_DATA_DIR}"
    break
  fi
  sleep 2
done

# --- Health check (systemd timer, 15分ごと) ---
install -m 755 /dev/stdin /usr/local/bin/quietsync-relay-health-check << 'HEALTHSCRIPT'
#!/bin/bash
set -uo pipefail

source /etc/quietsync-env 2>/dev/null || true

TOKEN=$(curl -s -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
REGION=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/placement/region)
INSTANCE_ID=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/instance-id)

HEALTHY=1
ISSUES=""

# Check 1: ディスク使用率
DISK_USAGE=$(df / --output=pcent | tail -1 | tr -d ' %')
if [ "$DISK_USAGE" -gt 85 ]; then
  HEALTHY=0
  ISSUES="${ISSUES}disk=${DISK_USAGE}% "
fi

# Check 1b: S3マウント (S3モードのみ)
if [ "${STORAGE_TYPE:-ebs}" = "s3" ]; then
  if ! mountpoint -q /home/syncthing/sync-data; then
    HEALTHY=0
    ISSUES="${ISSUES}s3mount=unmounted "
  fi
fi

# Check 2: メモリ使用率
MEM_TOTAL=$(grep MemTotal /proc/meminfo | awk '{print $2}')
MEM_AVAIL=$(grep MemAvailable /proc/meminfo | awk '{print $2}')
MEM_USAGE=$(( (MEM_TOTAL - MEM_AVAIL) * 100 / MEM_TOTAL ))
if [ "$MEM_USAGE" -gt 85 ]; then
  HEALTHY=0
  ISSUES="${ISSUES}memory=${MEM_USAGE}% "
fi

# Check 3: Syncthing プロセス
if ! systemctl is-active --quiet syncthing; then
  HEALTHY=0
  ISSUES="${ISSUES}syncthing=down "
fi

# Check 4: Tailscale 接続
if ! tailscale status --json 2>/dev/null | grep -q '"BackendState":"Running"'; then
  HEALTHY=0
  ISSUES="${ISSUES}tailscale=disconnected "
fi

# メトリクス送信
aws cloudwatch put-metric-data \
  --namespace "QuietSync" \
  --metric-name "RelayHealthy" \
  --value "$HEALTHY" \
  --unit "None" \
  --dimensions "InstanceId=${INSTANCE_ID}" \
  --region "$REGION"

aws cloudwatch put-metric-data \
  --namespace "QuietSync" \
  --metric-data "[
    {\"MetricName\":\"DiskUsagePercent\",\"Value\":${DISK_USAGE},\"Unit\":\"Percent\",\"Dimensions\":[{\"Name\":\"InstanceId\",\"Value\":\"${INSTANCE_ID}\"}]},
    {\"MetricName\":\"MemoryUsagePercent\",\"Value\":${MEM_USAGE},\"Unit\":\"Percent\",\"Dimensions\":[{\"Name\":\"InstanceId\",\"Value\":\"${INSTANCE_ID}\"}]}
  ]" \
  --region "$REGION"

if [ "$HEALTHY" -eq 0 ]; then
  echo "UNHEALTHY: ${ISSUES}" | logger -t quietsync-relay-health
else
  echo "HEALTHY: disk=${DISK_USAGE}% mem=${MEM_USAGE}%" | logger -t quietsync-relay-health
fi
HEALTHSCRIPT

cat > /etc/systemd/system/quietsync-relay-health.service << 'UNIT'
[Unit]
Description=Sync Relay Health Check
After=network.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/quietsync-relay-health-check
UNIT

cat > /etc/systemd/system/quietsync-relay-health.timer << 'UNIT'
[Unit]
Description=Run health check every 15 minutes

[Timer]
OnBootSec=5min
OnUnitActiveSec=15min
AccuracySec=1min

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now quietsync-relay-health.timer

# --- Publish relay info to SSM Parameter Store ---
SYNCTHING_API_KEY=$(grep -oP '<apikey>\K[^<]+' "$SYNCTHING_CONFIG")

aws ssm put-parameter \
  --name "/quietsync/relay-device-id" \
  --value "$DEVICE_ID" \
  --type "String" \
  --overwrite \
  --region "$REGION"

aws ssm put-parameter \
  --name "/quietsync/relay-address" \
  --value "tcp://${TAILSCALE_IP}:22000" \
  --type "String" \
  --overwrite \
  --region "$REGION"

aws ssm put-parameter \
  --name "/quietsync/relay-syncthing-api-key" \
  --value "$SYNCTHING_API_KEY" \
  --type "SecureString" \
  --overwrite \
  --region "$REGION"

# --- Discovery endpoint for CLI clients ---
mkdir -p /opt/quietsync
cat > /opt/quietsync/relay-info.json << RELAYINFO
{
  "deviceId": "${DEVICE_ID}",
  "address": "tcp://${TAILSCALE_IP}:22000",
  "syncthingApiKey": "${SYNCTHING_API_KEY}"
}
RELAYINFO

install -m 755 /dev/stdin /usr/local/bin/quietsync-discovery << 'DISCOVERY'
#!/usr/bin/env python3
"""Minimal HTTP server that serves relay info on port 8385 (Tailscale only)."""
import http.server
import sys

RELAY_INFO_PATH = "/opt/quietsync/relay-info.json"
BIND_ADDR = sys.argv[1] if len(sys.argv) > 1 else "0.0.0.0"

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/relay-info":
            self.send_error(404)
            return
        try:
            with open(RELAY_INFO_PATH, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except FileNotFoundError:
            self.send_error(503, "Relay info not ready")

    def log_message(self, format, *args):
        pass  # suppress access logs

http.server.HTTPServer((BIND_ADDR, 8385), Handler).serve_forever()
DISCOVERY

cat > /etc/systemd/system/quietsync-discovery.service << UNIT
[Unit]
Description=QuietSync Relay Discovery Endpoint
After=network.target tailscaled.service syncthing.service
Wants=tailscaled.service

[Service]
ExecStart=/usr/local/bin/quietsync-discovery ${TAILSCALE_IP}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now quietsync-discovery

echo "=== Setup completed at $(date) ==="
echo "Tailscale IP: $TAILSCALE_IP"
echo "Syncthing Device ID: $DEVICE_ID"
echo "Syncthing GUI: http://${TAILSCALE_IP}:8384"
echo "Discovery endpoint: http://${TAILSCALE_IP}:8385/relay-info"
