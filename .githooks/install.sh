#!/usr/bin/env bash
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
git -C "$ROOT" config core.hooksPath .githooks
chmod +x "$ROOT/.githooks/pre-commit" "$ROOT/.agents/hooks/guard_external_query.py"
echo "✓ 已启用仓库钩子：core.hooksPath = .githooks"
