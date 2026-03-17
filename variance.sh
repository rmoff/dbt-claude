#!/usr/bin/env bash
# Run judge multiple times to measure scoring variance
# Usage: ./variance.sh [--trials N] [--local] [--claude] [--scenario A,B,...] [other judge.sh flags]
set -uo pipefail

# Parse our flags, collect the rest for judge.sh
TRIALS=3
USE_LOCAL=false
USE_CLAUDE=false
SCENARIOS="all"
JUDGE_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --trials)   shift; TRIALS="${1:?--trials requires a value}" ;;
    --local)    USE_LOCAL=true ;;
    --claude)   USE_CLAUDE=true ;;
    --scenario) shift; SCENARIOS="${1:?--scenario requires a value}" ;;
    *)          JUDGE_ARGS+=("$1") ;;
  esac
  shift
done

# Build scenario args for judge.sh
SCENARIO_ARGS=()
if [ "$SCENARIOS" = "all" ]; then
  SCENARIO_ARGS=(all)
else
  # Split comma-separated: A,B -> A B
  IFS=',' read -ra SCENARIO_ARGS <<< "$SCENARIOS"
fi

pids=()
failed=0

# Gemini trials (always, parallel)
for trial in $(seq 1 "$TRIALS"); do
  echo "=== Gemini judge trial $trial/$TRIALS (background) ==="
  ./judge.sh --tag gemini-trial-$trial "${JUDGE_ARGS[@]}" "${SCENARIO_ARGS[@]}" &
  pids+=($!)
done

# Claude trials (optional, parallel)
if [ "$USE_CLAUDE" = true ]; then
  for trial in $(seq 1 "$TRIALS"); do
    echo "=== Opus judge trial $trial/$TRIALS (background) ==="
    ./judge.sh --provider claude --judge-model claude-opus-4-6 --tag opus-trial-$trial "${JUDGE_ARGS[@]}" "${SCENARIO_ARGS[@]}" &
    pids+=($!)
  done
fi

# Ollama trials (optional, sequential in a subshell so it runs concurrently with others)
if [ "$USE_LOCAL" = true ]; then
  (
    for trial in $(seq 1 "$TRIALS"); do
      echo "=== Qwen judge trial $trial/$TRIALS ==="
      ./judge.sh --provider ollama --judge-model qwen2.5-coder:32b --tag qwen-trial-$trial "${JUDGE_ARGS[@]}" "${SCENARIO_ARGS[@]}"
    done
  ) &
  pids+=($!)
fi

# Wait for everything
for pid in "${pids[@]}"; do
  wait "$pid" || failed=$((failed + 1))
done

echo "=== All trials complete (${failed} failed) ==="
echo "Done. Analyze with: jq '.total' runs/*/*/run-*/judge-*.json"
