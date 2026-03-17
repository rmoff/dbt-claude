#!/usr/bin/env bash
set -euo pipefail

usage() {
    cat <<'EOF'
Usage: ./run.sh [OPTIONS] [-- CLAUDE_ARGS...]

Run Claude Code in a Docker container with Vertex AI auth.

Options:
  --in-place        Modify the working tree directly (skip worktree isolation)
  --worktree <path> Reuse an existing worktree instead of creating a new one
  --verify          After Claude exits, screenshot the dashboard and re-run
                    Claude to self-check (max 3 iterations, print mode only)
  --timeout <secs>  Kill the Docker container after N seconds (default: none)
  --no-sessions     Don't persist session JSONL to the host
  -h, --help        Show this help

All other arguments are forwarded to `claude` inside the container.

Worktree isolation (default):
  When run inside a git repo, run.sh creates an isolated worktree so Claude
  can't modify your working tree. On exit:
    - No changes: worktree and branch are cleaned up automatically
    - Changes made: auto-committed, with instructions to review/merge/discard
  Use --in-place to skip this and work directly on the current tree.

Session capture:
  By default, Claude Code session JSONL is persisted to the host at
  ~/.claude/projects/docker-<encoded-cwd>/ so sessions from Docker runs
  appear in the dashboard alongside native sessions. Use --no-sessions
  to disable this.

Verify mode (--verify):
  After Claude finishes, takes a Playwright screenshot of eval-dashboard.html
  served from the worktree, then re-runs Claude with the screenshot asking
  it to self-check. Repeats up to 3 times or until Claude makes no changes.
  Requires: npx playwright (with chromium browser installed)

Environment variables:
  ANTHROPIC_VERTEX_PROJECT_ID   GCP project (required)

Examples:
  ./run.sh                                  # Interactive (worktree by default)
  ./run.sh --print -p "explain this project" # One-shot prompt (worktree)
  ./run.sh --in-place                        # Modify working tree directly
  ./run.sh --worktree .claude/worktrees/claude-20260304-150000  # Reuse worktree
  ./run.sh --verify -p "fix the dashboard"  # With screenshot self-check
  ./run.sh --no-sessions                     # Skip session capture
  ./run.sh --model claude-opus-4-6 -p "review" # Specific model
EOF
    exit 0
}

ADC_FILE="$HOME/.config/gcloud/application_default_credentials.json"

if [ ! -f "$ADC_FILE" ]; then
    echo "ADC credentials not found at $ADC_FILE"
    echo "Run: gcloud auth application-default login"
    exit 1
fi

# Parse run.sh flags (consume them, don't pass to claude)
IN_PLACE=false
CAPTURE_SESSIONS=true
EXISTING_WORKTREE=""
VERIFY=false
TIMEOUT=""
CLAUDE_ARGS=()
SKIP_NEXT=false
ARGS=("$@")
for i in "${!ARGS[@]}"; do
    if [ "$SKIP_NEXT" = true ]; then
        SKIP_NEXT=false
        continue
    fi
    arg="${ARGS[$i]}"
    case "$arg" in
        --in-place)     IN_PLACE=true ;;
        --no-sessions)  CAPTURE_SESSIONS=false ;;
        --verify)       VERIFY=true ;;
        --timeout)
            TIMEOUT="${ARGS[$((i+1))]}"
            SKIP_NEXT=true
            ;;
        --worktree)
            EXISTING_WORKTREE="${ARGS[$((i+1))]}"
            SKIP_NEXT=true
            ;;
        -h|--help)      usage ;;
        *)              CLAUDE_ARGS+=("$arg") ;;
    esac
done

# Use -it for interactive mode, -i only for print mode (no TTY needed)
DOCKER_FLAGS="-it"
PRINT_MODE=false
for arg in "${CLAUDE_ARGS[@]}"; do
    if [ "$arg" = "--print" ] || [ "$arg" = "-p" ]; then
        DOCKER_FLAGS="-i"
        PRINT_MODE=true
        break
    fi
done

if [ "$VERIFY" = true ] && [ "$PRINT_MODE" = false ]; then
    echo "Warning: --verify only works in print mode (-p). Ignoring."
    VERIFY=false
fi

# Default to worktree isolation when in a git repo (unless --in-place)
USE_WORKTREE=false
if [ "$IN_PLACE" = false ] && git rev-parse --show-toplevel >/dev/null 2>&1; then
    USE_WORKTREE=true
fi

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || echo "")"

# Determine workspace directory
if [ -n "$EXISTING_WORKTREE" ]; then
    # Reuse existing worktree
    USE_WORKTREE=true
    WORKTREE_DIR="$EXISTING_WORKTREE"
    WORKSPACE="$(cd "$WORKTREE_DIR" && pwd)"
    WORKTREE_BRANCH="$(cd "$WORKSPACE" && git rev-parse --abbrev-ref HEAD)"
    WORKTREE_NAME="$(basename "$WORKTREE_DIR")"

    MAIN_GIT_DIR="$REPO_ROOT/.git"
    WORKTREE_DOCKER_FLAGS="-v $MAIN_GIT_DIR:$MAIN_GIT_DIR"

    echo "Reusing worktree: $WORKTREE_DIR (branch: $WORKTREE_BRANCH)"

    # Cleanup: auto-commit but don't remove worktree
    cleanup() {
        echo ""
        echo "=== Worktree results ==="
        echo "Branch: $WORKTREE_BRANCH"
        echo "Path:   $WORKTREE_DIR"

        CHANGES=$(cd "$WORKSPACE" && git diff --stat HEAD 2>/dev/null)
        NEW_FILES=$(cd "$WORKSPACE" && git ls-files --others --exclude-standard 2>/dev/null)

        if [ -z "$CHANGES" ] && [ -z "$NEW_FILES" ]; then
            echo "No new changes."
        else
            (
                cd "$WORKSPACE"
                git add -A
                git commit -m "Claude worktree: $WORKTREE_NAME (iteration)" --no-gpg-sign
            ) >/dev/null 2>&1

            COMMITTED=$(cd "$WORKSPACE" && git diff --stat HEAD~1 2>/dev/null)
            echo ""
            [ -n "$COMMITTED" ] && echo "$COMMITTED"
            echo ""
            echo "To review:  cd $WORKTREE_DIR && git diff HEAD~1"
            echo "To apply:   git merge $WORKTREE_BRANCH"
            echo "To discard: git worktree remove --force $WORKTREE_DIR && git branch -D $WORKTREE_BRANCH"
        fi
    }
    trap cleanup EXIT
elif [ "$USE_WORKTREE" = true ]; then
    WORKTREE_NAME="claude-$(date +%Y%m%d-%H%M%S)"
    WORKTREE_DIR=".claude/worktrees/$WORKTREE_NAME"
    WORKTREE_BRANCH="worktree/$WORKTREE_NAME"

    echo "Creating worktree: $WORKTREE_DIR (branch: $WORKTREE_BRANCH)"
    git worktree add "$WORKTREE_DIR" -b "$WORKTREE_BRANCH"
    WORKSPACE="$(cd "$WORKTREE_DIR" && pwd)"

    # Worktrees use a .git file that points back to the main repo's .git dir
    # using an absolute host path. Mount the main .git dir at the same absolute
    # path inside the container so the reference resolves correctly.
    MAIN_GIT_DIR="$REPO_ROOT/.git"
    WORKTREE_DOCKER_FLAGS="-v $MAIN_GIT_DIR:$MAIN_GIT_DIR"

    # Clean up worktree on exit
    cleanup() {
        echo ""
        echo "=== Worktree results ==="
        echo "Branch: $WORKTREE_BRANCH"
        echo "Path:   $WORKTREE_DIR"

        # Check for any changes (staged, unstaged, or new files)
        CHANGES=$(cd "$WORKSPACE" && git diff --stat HEAD 2>/dev/null)
        NEW_FILES=$(cd "$WORKSPACE" && git ls-files --others --exclude-standard 2>/dev/null)

        if [ -z "$CHANGES" ] && [ -z "$NEW_FILES" ]; then
            echo "No changes made. Cleaning up worktree."
            git worktree remove "$WORKTREE_DIR" 2>/dev/null || true
            git branch -d "$WORKTREE_BRANCH" 2>/dev/null || true
        else
            # Auto-commit all changes so the branch is mergeable
            (
                cd "$WORKSPACE"
                git add -A
                git commit -m "Claude worktree: $WORKTREE_NAME" --no-gpg-sign
            ) >/dev/null 2>&1

            # Show summary from the committed diff
            COMMITTED=$(cd "$WORKSPACE" && git diff --stat HEAD~1 2>/dev/null)
            echo ""
            [ -n "$COMMITTED" ] && echo "$COMMITTED"
            echo ""
            echo "To review:  cd $WORKTREE_DIR && git diff HEAD~1"
            echo "To apply:   git merge $WORKTREE_BRANCH"
            echo "To discard: git worktree remove --force $WORKTREE_DIR && git branch -D $WORKTREE_BRANCH"
        fi
    }
    trap cleanup EXIT
else
    WORKSPACE="$(pwd)"
fi

# Session JSONL capture: mount host's project session dir into the container
# so Claude Code sessions persist after the container exits.
# Encodes the host path the same way Claude Code does (/ → -) with a docker- prefix.
SESSIONS_DOCKER_FLAGS=""
if [ "$CAPTURE_SESSIONS" = true ]; then
    if [ "$USE_WORKTREE" = true ]; then
        HOST_PROJECT_PATH="$REPO_ROOT"
    else
        HOST_PROJECT_PATH="$(pwd)"
    fi
    ENCODED_PATH="$(echo "$HOST_PROJECT_PATH" | sed 's|/|-|g')"
    SESSIONS_HOST_DIR="$HOME/.claude/projects/docker-${ENCODED_PATH}"
    mkdir -p "$SESSIONS_HOST_DIR"
    SESSIONS_DOCKER_FLAGS="-v $SESSIONS_HOST_DIR:/home/claude/.claude/projects/-workspace"
fi

# In worktree+print mode, log Claude's output so progress is visible on the host
LOG_FILE=""
if [ "$USE_WORKTREE" = true ] && [ "$DOCKER_FLAGS" = "-i" ]; then
    LOG_FILE="${WORKSPACE}/.claude-run.log"
    echo "Log: tail -f ${WORKTREE_DIR}/.claude-run.log"
fi

# ── Run Claude in Docker ──
run_claude() {
    local timeout_cmd=""
    if [ -n "$TIMEOUT" ]; then
        # Use gtimeout (Homebrew coreutils) or timeout
        if command -v gtimeout >/dev/null 2>&1; then
            timeout_cmd="gtimeout --signal=KILL ${TIMEOUT}s"
        elif command -v timeout >/dev/null 2>&1; then
            timeout_cmd="timeout ${TIMEOUT}s"
        else
            echo "Warning: timeout command not found, running without timeout"
        fi
    fi
    $timeout_cmd docker run $DOCKER_FLAGS --rm --shm-size=256m \
        -v "$ADC_FILE":/tmp/adc.json:ro \
        -v "$WORKSPACE":/workspace \
        ${WORKTREE_DOCKER_FLAGS:-} \
        ${SESSIONS_DOCKER_FLAGS:-} \
        -e CLAUDE_CODE_USE_VERTEX=1 \
        -e CLOUD_ML_REGION=global \
        -e ANTHROPIC_VERTEX_PROJECT_ID="${ANTHROPIC_VERTEX_PROJECT_ID:?Set ANTHROPIC_VERTEX_PROJECT_ID}" \
        -e GOOGLE_APPLICATION_CREDENTIALS=/tmp/adc.json \
        dbt-claude \
        "${CLAUDE_ARGS[@]}" \
        ${LOG_FILE:+2>&1 | tee "$LOG_FILE"}
}

# ── Screenshot verify loop ──
if [ "$VERIFY" = true ]; then
    SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
    VERIFY_SCRIPT="$SCRIPT_DIR/verify-screenshot.js"

    if [ ! -f "$VERIFY_SCRIPT" ]; then
        echo "Error: verify-screenshot.js not found at $VERIFY_SCRIPT"
        exit 1
    fi

    # Disable the cleanup trap during the verify loop — we'll run it at the end
    trap - EXIT

    # Initial Claude run
    echo "=== Initial Claude run ==="
    run_claude || true

    # Auto-commit after initial run so worktree is clean for next iteration
    if [ "$USE_WORKTREE" = true ]; then
        (
            cd "$WORKSPACE"
            git add -A
            git diff --cached --quiet || git commit -m "Claude worktree: $WORKTREE_NAME (initial)" --no-gpg-sign
        ) >/dev/null 2>&1
    fi

    # Extract the original prompt from CLAUDE_ARGS for the fix prompt
    ORIGINAL_PROMPT=""
    CAPTURE_NEXT=false
    for arg in "${CLAUDE_ARGS[@]}"; do
        if [ "$CAPTURE_NEXT" = true ]; then
            ORIGINAL_PROMPT="$arg"
            break
        fi
        if [ "$arg" = "-p" ]; then
            CAPTURE_NEXT=true
        fi
    done

    MAX_VERIFY=3
    for iteration in $(seq 1 $MAX_VERIFY); do
        echo ""
        echo "=== Verify iteration $iteration/$MAX_VERIFY ==="

        # Take screenshot
        SCREENSHOT_PATH="${WORKSPACE}/verify-screenshot-${iteration}.png"
        echo "Taking screenshot..."
        if ! node "$VERIFY_SCRIPT" "$WORKSPACE" "$SCREENSHOT_PATH" 2>/dev/null; then
            echo "Screenshot failed, skipping verify loop."
            break
        fi

        echo "Screenshot saved: $SCREENSHOT_PATH"

        # Build fix prompt — include original task + screenshot path
        FIX_PROMPT="You previously made changes to eval-dashboard.html for this task:

${ORIGINAL_PROMPT}

A screenshot of the current result is at: /workspace/verify-screenshot-${iteration}.png

Please review the screenshot. Does it look correct for the task described above? If there are any issues, fix them. If everything looks good, make no changes and just say 'Looks good, no changes needed.'"

        # Re-run Claude with fix prompt in same worktree
        # Override -p arg with fix prompt
        SAVED_ARGS=("${CLAUDE_ARGS[@]}")
        CLAUDE_ARGS=()
        for arg in "${SAVED_ARGS[@]}"; do
            if [ "$arg" != "-p" ] && [ "$arg" != "$ORIGINAL_PROMPT" ]; then
                CLAUDE_ARGS+=("$arg")
            fi
        done
        CLAUDE_ARGS+=("-p" "$FIX_PROMPT")

        echo "Re-running Claude for self-check..."
        run_claude || true

        # Check if Claude made any changes
        CHANGES=$(cd "$WORKSPACE" && git diff --stat 2>/dev/null)
        NEW_FILES=$(cd "$WORKSPACE" && git ls-files --others --exclude-standard 2>/dev/null)

        if [ -z "$CHANGES" ] && [ -z "$NEW_FILES" ]; then
            echo "No changes made — Claude is satisfied."
            break
        else
            echo "Claude made fixes. Committing..."
            (
                cd "$WORKSPACE"
                git add -A
                git commit -m "Claude worktree: $WORKTREE_NAME (verify $iteration)" --no-gpg-sign
            ) >/dev/null 2>&1
        fi

        # Restore original args for next iteration
        CLAUDE_ARGS=("${SAVED_ARGS[@]}")
    done

    # Re-enable cleanup trap
    trap cleanup EXIT
    # Force cleanup to run now with final state
    cleanup
    trap - EXIT
else
    # Standard single run
    run_claude
fi
