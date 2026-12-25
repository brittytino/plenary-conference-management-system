#!/bin/sh
# Writes .env for Docker Compose. Usage: ./docker/setup.sh [domain]
set -eu
cd "$(dirname "$0")/.."
if [ -e .env ]; then echo ".env already exists. Edit it, or move it away to start over." >&2; exit 1; fi
domain="${1:-}"
if [ -z "$domain" ]; then
  printf 'Domain for the site, such as conference.example.org (empty to try it on this computer): '
  read -r domain
fi
case "$domain" in *[!a-zA-Z0-9.-]*) echo "Enter only the domain, without https://" >&2; exit 1 ;; esac
secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
if [ -n "$domain" ]; then address="$domain"; url="https://$domain"; else address=":80"; url="http://localhost"; fi
token="$(secret)"
umask 077
cat > .env <<ENV
# Web address. Point the domain's DNS at this server before you start.
SITE_ADDRESS=$address
SITE_URL=$url

# Created for you. Keep them private.
POSTGRES_PASSWORD=$(secret)
SETUP_TOKEN=$token

# Email through any mail server. Special characters in the password must be URL-encoded.
# SMTP_URL=smtps://user:password@smtp.example.org:465
# EMAIL_FROM=Conference <hello@example.org>

# Online payments. Fill in one or both. Without them, people pay by UPI or bank transfer.
# RAZORPAY_KEY_ID=
# RAZORPAY_KEY_SECRET=
# STRIPE_SECRET_KEY=
ENV
echo
echo "Saved .env. Next:"
if [ -e Dockerfile ]; then echo "  docker compose up -d --build"; else echo "  docker compose up -d"; fi
echo "Then open $url and enter this setup token: $token"
