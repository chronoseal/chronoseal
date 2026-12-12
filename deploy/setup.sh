#!/bin/sh
# Prepares a fresh Ubuntu 24.04 server: swap, Docker, firewall, nightly database backups,
# and the random keys. Run once as root from the cloned repository: sh deploy/setup.sh
set -eu
cd "$(dirname "$0")"

if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io docker-compose-v2 docker-buildx git openssl ufw unattended-upgrades
systemctl enable --now docker

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

repo=$(cd .. && pwd)
cat > /etc/cron.d/chronoseal-backup <<CRON
30 3 * * * root sh $repo/deploy/backup.sh >/dev/null 2>&1
CRON

sh ./init-env.sh
