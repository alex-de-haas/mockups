#!/bin/sh
set -eu

# This disposable container has no network access or credentials for a real Core.
image=${1:?expected a local Mockups image}
container=$(docker run --pull=never --detach --network none \
  --tmpfs /app/data:rw,mode=0755 \
  -e HOSTY_APP_ID=haas.mockups \
  -e HOSTY_APP_SERVICE_TOKEN=smoke-only \
  -e HOSTY_CORE_ORIGIN=http://core.invalid \
  -e HOSTY_CORE_PUBLIC_ORIGIN=http://core.invalid \
  -e HOSTY_PUBLIC_ORIGIN_HTTP=http://mockups.invalid \
  "$image")
cleanup() {
  docker rm -f "$container" >/dev/null
}
trap cleanup EXIT

attempt=0
until docker exec "$container" curl -fs http://127.0.0.1:3000/healthz >/dev/null; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    docker logs "$container"
    exit 1
  fi
  sleep 1
done

docker exec "$container" sh -ec '
  grep -Eq "^Uid:[[:space:]]+10001[[:space:]]" /proc/1/status
  test -s /app/data/library.sqlite
  test ! -e /app/src
  test ! -e /app/node_modules
  test ! -e /app/target
  origin=http://127.0.0.1:3000
  curl -fsS "$origin/" | grep -q "/assets/.*\.js"
  for file in dist/assets/*.js dist/assets/*.css; do
    curl -fsS "$origin/${file#dist/}" -o /dev/null
  done
  test "$(curl -sS -o /dev/null -w "%{http_code}" "$origin/api/catalog")" = 401
'
