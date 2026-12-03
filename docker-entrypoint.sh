#!/bin/sh
# Starts as root only to make the data folder writable, then runs the app as
# PUID:PGID (default 1000:1000, the image's "node" user). A bind-mounted
# ./data that Docker created as root works without any manual chown.
set -e

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

if [ "$(id -u)" != "0" ]; then
  # Started with --user / user: already unprivileged, nothing to fix.
  exec "$@"
fi

data_dir="$(dirname "${TESN_DB_PATH:-/data/tesn.db}")"
mkdir -p "$data_dir"
if [ "$(stat -c %u:%g "$data_dir")" != "$PUID:$PGID" ]; then
  echo "tesn: giving $data_dir to $PUID:$PGID"
  chown -R "$PUID:$PGID" "$data_dir"
fi

# Shared with ErsatzTV: never chown it, only say if it can't be written.
if [ -d /remote_streams ] && ! setpriv --reuid="$PUID" --regid="$PGID" --clear-groups test -w /remote_streams; then
  echo "tesn: /remote_streams is not writable by $PUID:$PGID; \"Write remote stream\" will fail until it is"
fi

export HOME=/home/node
exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups -- "$@"
