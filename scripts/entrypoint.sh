#!/bin/sh
set -eu
cd /app

# Hosty can mount an empty root-owned data directory or a library from dev.
if [ "$(id -u)" = 0 ]; then
  test "$HOSTY_APP_DATA_DIR" = /app/data
  if ! setpriv --reuid=10001 --regid=10001 --clear-groups test -w /app/data; then
    chown 10001:10001 /app/data
  fi
  for path in /app/data/library.sqlite* /app/data/objects; do
    if [ -e "$path" ]; then
      find "$path" -xdev -uid 0 -exec chown -h 10001:10001 {} +
    fi
  done
  exec setpriv --reuid=10001 --regid=10001 --clear-groups --no-new-privs /usr/local/bin/mockups
fi
exec /usr/local/bin/mockups
