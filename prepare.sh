#!/usr/bin/env bash
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "========================================"
echo "Prepare: fix data → judge → dashboard"
echo "========================================"
echo ""

# 1. Regenerate all summary.json (with fixed model_actual)
echo "── Step 1: Regenerate summaries ──"
./eval.sh regenerate-summaries
echo ""

# 2. Run judge on all runs
echo "── Step 2: Judge all runs ──"
./judge.sh all
echo ""

# 3. Build manifest + start dashboard
echo "── Step 3: Dashboard ──"
./dashboard.sh
