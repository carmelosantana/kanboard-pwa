#!/usr/bin/env bash
# iPhone prototype over HTTPS: a throwaway Kanboard (Harbor + Pwa) behind a Cloudflare quick tunnel.
# No account, no Mac. The tunnel URL is public while it is up, so run `up` only while someone is testing,
# and `down` straight after. See iphone-checklist.md.
#   Test/device/iphone-tunnel.sh up     # fresh stack, random admin password, demo data, tunnel; prints the URL
#   Test/device/iphone-tunnel.sh local  # the same stack without the tunnel (http://localhost:8086)
#   Test/device/iphone-tunnel.sh down   # remove the tunnel and the stack, with its volumes
set -euo pipefail

cd "$(dirname "$0")/../.."
COMPOSE=(docker compose -f Test/e2e/docker-compose.e2e.yml)
CONTAINER=kb-e2e-pwa
TUNNEL=kb-e2e-pwa-tunnel
# Pinned release (github.com/cloudflare/cloudflared/releases). Bump on purpose, never :latest.
CLOUDFLARED_IMAGE="${CLOUDFLARED_IMAGE:-cloudflare/cloudflared:2026.11.2}"
RUN_DIR=Test/device/.run
PASSWORD_FILE="$RUN_DIR/admin-password"
ORIGIN=http://127.0.0.1:8086

stack_up() {
    "${COMPOSE[@]}" down -v >/dev/null 2>&1 || true
    "${COMPOSE[@]}" up -d root >/dev/null 2>&1
    for _ in $(seq 1 60); do
        [[ "$(curl -s -o /dev/null -w '%{http_code}' "$ORIGIN/")" == 302 ]] && break
        sleep 1
    done

    mkdir -p "$RUN_DIR"
    chmod 700 "$RUN_DIR"
    (umask 077 && head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24 > "$PASSWORD_FILE")
    local password
    password="$(cat "$PASSWORD_FILE")"
    # Kanboard keeps the admin hash in the users table; replace admin/admin before anything is reachable.
    printf '%s' "$password" | docker exec -i "$CONTAINER" php -r '
        $db = new PDO("sqlite:/var/www/app/data/db.sqlite");
        $hash = password_hash(stream_get_contents(STDIN), PASSWORD_BCRYPT);
        $db->prepare("UPDATE users SET password = ? WHERE username = ?")->execute([$hash, "admin"]);'

    local auth project
    auth="admin:$password"
    project="$(curl -s -u "$auth" -H 'Content-Type: application/json' "$ORIGIN/jsonrpc.php" \
        -d '{"jsonrpc":"2.0","id":1,"method":"createProject","params":{"name":"Phone Demo"}}' | sed -n 's/.*"result":\([0-9]*\).*/\1/p')"
    [[ -n "$project" ]] || { echo "seeding failed" >&2; exit 1; }
    for title in "Try the board on your phone" "Tick a subtask" "Go offline and back"; do
        curl -s -u "$auth" -H 'Content-Type: application/json' "$ORIGIN/jsonrpc.php" \
            -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"createTask\",\"params\":{\"title\":\"$title\",\"project_id\":$project}}" >/dev/null
    done
    echo "stack: $ORIGIN (user admin, password in $PASSWORD_FILE)"
}

tunnel_up() {
    docker rm -f "$TUNNEL" >/dev/null 2>&1 || true
    docker run -d --name "$TUNNEL" --network host "$CLOUDFLARED_IMAGE" \
        tunnel --no-autoupdate --url "$ORIGIN" >/dev/null
    local url=""
    for _ in $(seq 1 60); do
        url="$(docker logs "$TUNNEL" 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | head -1 || true)"
        [[ -n "$url" ]] && break
        sleep 1
    done
    [[ -n "$url" ]] || { echo "no tunnel URL; see: docker logs $TUNNEL" >&2; exit 1; }
    echo "image: $CLOUDFLARED_IMAGE ($(docker image inspect "$CLOUDFLARED_IMAGE" --format '{{index .RepoDigests 0}}'))"
    echo "open on the iPhone: $url"
    echo "when done: Test/device/iphone-tunnel.sh down"
}

case "${1:-}" in
    up) stack_up; tunnel_up ;;
    local) stack_up ;;
    down)
        docker rm -f "$TUNNEL" >/dev/null 2>&1 || true
        "${COMPOSE[@]}" down -v >/dev/null 2>&1 || true
        rm -rf "$RUN_DIR"
        echo "tunnel and stack removed"
        ;;
    *) echo "usage: $0 up|local|down" >&2; exit 2 ;;
esac
