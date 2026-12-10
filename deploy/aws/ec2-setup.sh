#!/usr/bin/env bash
# =============================================================================
# One-time AWS EC2 Free Tier (t2.micro / t3.micro) Bootstrap Script
# Tested on Ubuntu 24.04 LTS / 22.04 LTS and Amazon Linux 2023.
# Run as: sudo bash deploy/aws/ec2-setup.sh
# =============================================================================
set -euo pipefail

echo "[1/4] Configuring 2 GB swapfile (prevents OOM on 1 GB RAM Free Tier)..."
if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    if ! grep -q '^/swapfile ' /etc/fstab; then
        echo '/swapfile none swap sw 0 0' >> /etc/fstab
    fi
    echo "Swap enabled: $(free -h | awk '/Swap:/ {print $2}')"
else
    echo "Swapfile already exists, skipping."
fi

echo "[2/4] Installing Docker & Docker Compose plugin..."
if ! command -v docker >/dev/null 2>&1; then
    if [ -f /etc/os-release ] && grep -qi 'amzn' /etc/os-release; then
        dnf update -y
        dnf install -y docker git
        systemctl enable --now docker
        mkdir -p /usr/local/lib/docker/cli-plugins
        COMPOSE_VERSION=$(curl -s https://api.github.com/repos/docker/compose/releases/latest | grep '"tag_name":' | sed -E 's/.*"([^"]+)".*/\1/')
        curl -SL "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-$(uname -m)" \
            -o /usr/local/lib/docker/cli-plugins/docker-compose
        chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
    else
        apt-get update -y
        apt-get install -y ca-certificates curl gnupg git
        curl -fsSL https://get.docker.com | sh
        systemctl enable --now docker
    fi
else
    echo "Docker already installed: $(docker --version)"
fi

echo "[3/4] Adding default user to docker group..."
TARGET_USER="${SUDO_USER:-ubuntu}"
if id "$TARGET_USER" >/dev/null 2>&1; then
    usermod -aG docker "$TARGET_USER" || true
fi

echo "[4/4] Verifying Docker Compose..."
docker compose version

echo ""
echo "EC2 setup complete!"
echo "Next steps:"
echo "  1. Log out and back in (or run: newgrp docker) so docker works without sudo."
echo "  2. cp .env.aws.example .env.aws && nano .env.aws"
echo "  3. bash deploy/aws/deploy.sh"
