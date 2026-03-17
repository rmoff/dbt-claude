#!/usr/bin/env bash
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNS_DIR="${SCRIPT_DIR}/runs"
PROMPTS_DIR="${SCRIPT_DIR}/prompts"
SKILLS_DIR="${SCRIPT_DIR}/skills"
RUN_SH="${SCRIPT_DIR}/run.sh"

MODEL="claude-sonnet-4-6"
RUN_NUM=""

cleanup() {
    echo ""
    echo "Caught interrupt — cleaning up..."
    # Kill all child processes (background run_eval subshells)
    kill -- -$$ 2>/dev/null
    # Stop any Docker containers from this eval
    docker ps -q --filter ancestor=dbt-claude 2>/dev/null | xargs -r docker stop 2>/dev/null
    echo "Stopped."
    exit 130
}
trap cleanup INT TERM

usage() {
    echo "Usage: $0 [--sequential] [--model MODEL] [--run N] [A|B|C|D|E|F|all]"
    echo "       $0 regenerate-summaries"
    echo ""
    echo "Scenarios:"
    echo "  A    Minimal context, no dbt skills"
    echo "  B    Rich context, no dbt skills"
    echo "  C    Minimal context, with dbt skills (single hardcoded skill)"
    echo "  D    Rich context, with dbt skills (single hardcoded skill)"
    echo "  E    Minimal context, with dbt plugin (full dbt-agent-skills package)"
    echo "  F    Rich context, with dbt plugin (full dbt-agent-skills package)"
    echo "  all  Run all six (parallel by default)"
    echo ""
    echo "Commands:"
    echo "  regenerate-summaries  Re-extract all summary.json files from existing output.jsonl"
    echo ""
    echo "Options:"
    echo "  --sequential    Run 'all' sequentially instead of in parallel"
    echo "  --model MODEL   Claude model to use (default: claude-sonnet-4-6)"
    echo "                  Examples: claude-sonnet-4-6, claude-opus-4-6"
    echo "  --run N         Run number for multi-run experiments (optional)"
    echo "                  Output: runs/<scenario>/<model>/run-N/ instead of runs/<scenario>/<model>/"
    echo ""
    echo "Output structure:"
    echo "  runs/<scenario>/<model>/project/    The dbt project Claude built"
    echo "  runs/<scenario>/<model>/output.jsonl Full transcript"
    echo "  runs/<scenario>/<model>/summary.json Cost, tokens, duration, model"
    echo "  runs/<scenario>/<model>/validation.log  Automated checks"
    echo ""
    echo "With --run N:"
    echo "  runs/<scenario>/<model>/run-N/project/    The dbt project Claude built"
    echo "  runs/<scenario>/<model>/run-N/output.jsonl Full transcript"
    echo "  runs/<scenario>/<model>/run-N/summary.json Cost, tokens, duration, model"
    echo "  runs/<scenario>/<model>/run-N/validation.log  Automated checks"
    exit 1
}

regenerate_summaries() {
    echo "Regenerating summary.json files from existing output.jsonl..."
    local count=0
    local errors=0
    for dir in "${RUNS_DIR}"/*/*/; do
        [ -d "$dir" ] || continue
        local jsonl="${dir}output.jsonl"
        local summary="${dir}summary.json"
        [ -f "$jsonl" ] || continue

        # Extract requested model from the run-meta or directory name
        local model_dir
        model_dir="$(basename "$dir")"

        echo -n "  ${dir#${RUNS_DIR}/} ... "
        extract_summary "$jsonl" "$summary" "$model_dir"

        if [ -f "$summary" ] && ! grep -q '"error"' "$summary" 2>/dev/null; then
            local actual
            actual="$(jq -r '.model_actual // "?"' "$summary" 2>/dev/null)"
            echo "OK (model_actual: ${actual})"
            count=$((count + 1))
        else
            echo "ERROR"
            errors=$((errors + 1))
        fi
    done
    echo ""
    echo "Regenerated ${count} summary files (${errors} errors)"
}

extract_summary() {
    local jsonl_file="$1"
    local summary_file="$2"
    local requested_model="$3"

    # Extract the result line (last line with type "result") for cost/token/duration data
    # stream-json format puts the result summary as the final JSON object
    if command -v jq &> /dev/null; then
        grep '"type"' "$jsonl_file" | grep '"result"' | tail -1 | jq --arg requested "$requested_model" '{
            model_requested: $requested,
            model_actual: (.modelUsage | to_entries | sort_by(.value.costUSD) | last | .key // "unknown"),
            cost_usd: .total_cost_usd,
            duration_ms: .duration_ms,
            input_tokens: .usage.input_tokens,
            output_tokens: .usage.output_tokens,
            cache_read_tokens: .usage.cache_read_input_tokens,
            cache_creation_tokens: .usage.cache_creation_input_tokens,
            num_turns: .num_turns
        }' > "$summary_file" 2>/dev/null || echo '{"error": "could not parse result from JSONL"}' > "$summary_file"
    else
        echo '{"note": "install jq to extract summary metrics"}' > "$summary_file"
    fi
}

# Map letter to scenario config
scenario_for() {
    case "$1" in
        A) echo "A-minimal-no-skills" ;;
        B) echo "B-rich-no-skills" ;;
        C) echo "C-minimal-with-skills" ;;
        D) echo "D-rich-with-skills" ;;
        E) echo "E-minimal-with-plugin" ;;
        F) echo "F-rich-with-plugin" ;;
    esac
}

run_eval() {
    local run_letter="$1"
    local scenario
    scenario="$(scenario_for "$run_letter")"
    if [ -z "$scenario" ]; then
        echo "Unknown scenario: $run_letter"
        return 1
    fi

    local prompt_file skill
    case "$scenario" in
        A-minimal-no-skills)   prompt_file="minimal.md"; skill="none" ;;
        B-rich-no-skills)      prompt_file="rich.md";    skill="none" ;;
        C-minimal-with-skills) prompt_file="minimal.md"; skill="analytics-engineering" ;;
        D-rich-with-skills)    prompt_file="rich.md";    skill="analytics-engineering" ;;
        E-minimal-with-plugin) prompt_file="minimal.md"; skill="dbt-plugin" ;;
        F-rich-with-plugin)    prompt_file="rich.md";    skill="dbt-plugin" ;;
    esac

    # Structure: runs/<scenario>/<model>/ (or runs/<scenario>/<model>/run-N/ if --run is set)
    local run_dir="${RUNS_DIR}/${scenario}/${MODEL}"
    if [ -n "$RUN_NUM" ]; then
        run_dir="${run_dir}/run-${RUN_NUM}"
    fi
    local project_dir="${run_dir}/project"
    local output_file="${run_dir}/output.jsonl"
    local summary_file="${run_dir}/summary.json"

    # Write run-meta.json with dimension values
    mkdir -p "$run_dir"
    local prompt_label
    case "$prompt_file" in
        minimal.md) prompt_label="minimal" ;;
        rich.md)    prompt_label="rich" ;;
        *)          prompt_label="$prompt_file" ;;
    esac
    if [ -n "$RUN_NUM" ]; then
        cat > "${run_dir}/run-meta.json" <<META
{"prompt": "${prompt_label}", "skills": "${skill}", "run": ${RUN_NUM}}
META
    else
        cat > "${run_dir}/run-meta.json" <<META
{"prompt": "${prompt_label}", "skills": "${skill}"}
META
    fi

    # Check for existing run
    if [ -d "$project_dir" ] && [ "$(ls -A "$project_dir" 2>/dev/null)" ]; then
        echo "WARNING: ${project_dir} already exists and is not empty."
        echo "Delete it first if you want a fresh run:"
        echo "  rm -rf ${run_dir}"
        return 1
    fi

    # Create fresh project directory
    mkdir -p "$project_dir"

    # Set up skills/plugin
    local extra_args=()
    if [ "$skill" = "dbt-plugin" ]; then
        # Use the full dbt-agent-skills plugin (8 skills + reference guides)
        extra_args+=(--plugin-dir /opt/dbt-agent-skills/skills/dbt)
    elif [ "$skill" != "none" ]; then
        # Copy single hardcoded skill file
        mkdir -p "${project_dir}/.claude/skills/${skill}"
        cp "${SKILLS_DIR}/${skill}/SKILL.md" "${project_dir}/.claude/skills/${skill}/SKILL.md"
    fi

    # Read the prompt
    local prompt
    prompt="$(cat "${PROMPTS_DIR}/${prompt_file}")"

    # Write synthetic user prompt event (not emitted by Claude Code's stream-json)
    local prompt_json
    prompt_json=$(python3 -c "import json,sys; print(json.dumps({'type':'user','message':{'role':'user','content':sys.stdin.read()},'synthetic':True}))" <<< "$prompt")
    echo "$prompt_json" > "$output_file"

    # cd into project dir so run.sh mounts it as /workspace
    # Use a subshell to avoid pushd/popd races in parallel mode
    (
        cd "$project_dir"

        "$RUN_SH" \
            --in-place \
            --print \
            --output-format stream-json \
            --verbose \
            --max-turns 100 \
            --model "$MODEL" \
            ${extra_args[@]+"${extra_args[@]}"} \
            -p "$prompt" \
            2>&1
    ) >> "$output_file"

    local claude_exit=$?

    # Extract summary metrics (includes model info)
    extract_summary "$output_file" "$summary_file" "$MODEL"

    # Run validation
    if [ -x "${SCRIPT_DIR}/validate.sh" ]; then
        "${SCRIPT_DIR}/validate.sh" "$project_dir" > "${run_dir}/validation.log" 2>&1
    fi

    return $claude_exit
}

print_run_header() {
    local run_letter="$1"
    local scenario
    scenario="$(scenario_for "$run_letter")"
    local prompt_file skill
    case "$scenario" in
        A-minimal-no-skills)   prompt_file="minimal.md"; skill="none" ;;
        B-rich-no-skills)      prompt_file="rich.md";    skill="none" ;;
        C-minimal-with-skills) prompt_file="minimal.md"; skill="analytics-engineering" ;;
        D-rich-with-skills)    prompt_file="rich.md";    skill="analytics-engineering" ;;
        E-minimal-with-plugin) prompt_file="minimal.md"; skill="dbt-plugin" ;;
        F-rich-with-plugin)    prompt_file="rich.md";    skill="dbt-plugin" ;;
    esac
    echo "========================================"
    echo "Scenario: ${scenario}"
    echo "Prompt: ${prompt_file}"
    echo "Skills: ${skill}"
    echo "Model: ${MODEL}"
    if [ -n "$RUN_NUM" ]; then
        echo "Run: ${RUN_NUM}"
        echo "Output: runs/${scenario}/${MODEL}/run-${RUN_NUM}/"
    else
        echo "Output: runs/${scenario}/${MODEL}/"
    fi
    echo "========================================"
}

print_run_result() {
    local run_letter="$1"
    local exit_code="$2"
    local scenario
    scenario="$(scenario_for "$run_letter")"
    local run_dir="${RUNS_DIR}/${scenario}/${MODEL}"
    local summary_file="${run_dir}/summary.json"
    local validation_log="${run_dir}/validation.log"

    echo ""
    echo "========================================"
    if [ "$exit_code" -eq 0 ]; then
        echo "DONE  Scenario ${scenario} [${MODEL}]"
    else
        echo "FAIL  Scenario ${scenario} [${MODEL}] (exit code ${exit_code})"
    fi
    echo "========================================"

    if [ -f "$summary_file" ]; then
        echo "Summary: $(cat "$summary_file")"
    fi

    if [ -f "$validation_log" ]; then
        echo ""
        cat "$validation_log"
    fi

    echo ""
    echo "  Project: ${run_dir}/project"
    echo "  Output:  ${run_dir}/output.jsonl"
    echo "  Summary: ${summary_file}"
    echo ""
}

run_sequential() {
    local letters=("$@")
    for letter in "${letters[@]}"; do
        print_run_header "$letter"
        echo "Starting Claude (this may take a while)..."
        echo ""
        run_eval "$letter"
        print_run_result "$letter" $?
    done
}

run_parallel() {
    local letters=("$@")
    local pids=()
    local pid_to_letter=()

    for letter in "${letters[@]}"; do
        print_run_header "$letter"
        echo "Starting in background..."
        echo ""

        run_eval "$letter" &
        local pid=$!
        pids+=("$pid")
        pid_to_letter+=("$letter")
    done

    echo "========================================"
    echo "All runs launched. Waiting for completion..."
    echo "========================================"
    echo ""
    echo "Monitor progress:"
    for i in "${!pids[@]}"; do
        local letter="${pid_to_letter[$i]}"
        local scenario
        scenario="$(scenario_for "$letter")"
        if [ -n "$RUN_NUM" ]; then
            echo "  Scenario ${letter}: wc -l runs/${scenario}/${MODEL}/run-${RUN_NUM}/output.jsonl"
        else
            echo "  Scenario ${letter}: wc -l runs/${scenario}/${MODEL}/output.jsonl"
        fi
    done
    echo ""

    # Wait for each and collect exit codes
    local failed=0
    for i in "${!pids[@]}"; do
        local letter="${pid_to_letter[$i]}"
        local pid="${pids[$i]}"
        local exit_code=0
        wait "$pid" || exit_code=$?
        print_run_result "$letter" "$exit_code"
        if [ "$exit_code" -ne 0 ]; then
            failed=$((failed + 1))
        fi
    done

    echo "========================================"
    echo "All runs complete. ${failed} failed."
    echo "========================================"
}

# Parse arguments
SEQUENTIAL=false
LETTERS=()

while [ $# -gt 0 ]; do
    case "$1" in
        --sequential) SEQUENTIAL=true ;;
        --model)
            shift
            MODEL="${1:?--model requires a value}"
            ;;
        --run)
            shift
            RUN_NUM="${1:?--run requires a value}"
            ;;
        regenerate-summaries) regenerate_summaries; exit 0 ;;
        all)          LETTERS=(A B C D E F) ;;
        A|B|C|D|E|F)  LETTERS+=("$1") ;;
        -h|--help)    usage ;;
        *)            echo "Unknown argument: $1"; usage ;;
    esac
    shift
done

if [ ${#LETTERS[@]} -eq 0 ]; then
    usage
fi

# Single run: always sequential (no point parallelising one thing)
if [ ${#LETTERS[@]} -eq 1 ]; then
    run_sequential "${LETTERS[@]}"
# Multiple runs: parallel by default
elif [ "$SEQUENTIAL" = true ]; then
    run_sequential "${LETTERS[@]}"
else
    run_parallel "${LETTERS[@]}"
fi
