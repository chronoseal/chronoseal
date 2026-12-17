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
apt-get install -y docker.io docker-compose-v2 docker-buildx git openssl unattended-upgrades
systemctl enable --now docker

# Firewall: only SSH, HTTP and HTTPS. Some cloud images (Oracle Cloud's Ubuntu, for example) already
# ship iptables rules that reject everything else; open the web ports there instead of adding ufw.
if [ -f /etc/iptables/rules.v4 ] && command -v netfilter-persistent >/dev/null; then
  for p in "tcp 80" "tcp 443" "udp 443"; do
    set -- $p
    iptables -C INPUT -p "$1" --dport "$2" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p "$1" --dport "$2" -j ACCEPT
  done
  netfilter-persistent save
else
  apt-get install -y ufw
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 443/udp
  ufw --force enable
fi

repo=$(cd .. && pwd)
cat > /etc/cron.d/chronoseal-backup <<CRON
30 3 * * * root sh $repo/deploy/backup.sh >/dev/null 2>&1
CRON

sh ./init-env.sh
