#!/bin/sh
# Usage: without-git-env.sh <command> [args…]
# Runs the command with no GIT_* variable: a git hook sets GIT_DIR and more for its own repository,
# and a test that runs git with them acts on that repository (issue #182).
for name in $(env | sed -n 's/^\(GIT_[A-Za-z0-9_]*\)=.*/\1/p'); do
  unset "$name"
done
exec "$@"
