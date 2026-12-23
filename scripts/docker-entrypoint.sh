#!/bin/sh
set -eu

mkdir -p /app/data
chown node:node /app/data
chmod 700 /app/data
for name in servers.enc server.enc encryption.key audit.log; do
  file="/app/data/$name"
  if [ -f "$file" ] && [ ! -L "$file" ]; then
    chown node:node "$file"
    chmod 600 "$file"
  fi
done

exec node --import /app/drop-privileges.mjs "$@"
