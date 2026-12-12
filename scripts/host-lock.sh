#!/bin/sh
# Usage: host-lock.sh <lock-dir> <command> [args…]
# Runs the command while holding a lock shared by every worktree of the host (issue #412), so only
# one full suite runs at a time: several at once exhaust the host's ephemeral ports.
lock="$1"
shift
waiting=''
until mkdir "$lock" 2>/dev/null; do
  holder=$(cat "$lock/pid" 2>/dev/null || true)
  # shortcut: two waiters that both find a dead holder may both run, harmless; a real mutex if it bites.
  if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then
    rm -rf "$lock"
    continue
  fi
  if [ -z "$waiting" ]; then
    echo "host-lock: waiting for another run (pid ${holder:-?}) to release $lock" >&2
    waiting=1
  fi
  sleep 2
done
echo $$ > "$lock/pid"
trap 'rm -rf "$lock"' EXIT
trap 'exit 130' INT TERM HUP
"$@"
