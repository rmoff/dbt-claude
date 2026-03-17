#!/usr/bin/env bash
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Parse arguments
PREPARE_ONLY=false
PORT=8080
for arg in "$@"; do
    case "$arg" in
        --prepare-only) PREPARE_ONLY=true ;;
        *)              PORT="$arg" ;;
    esac
done

# ── Parse validation.log into JSON counts ──
parse_validation() {
    local logfile="$1"
    local pass=0 fail=0 warn=0 skip=0
    if [ -f "$logfile" ]; then
        pass="$(grep -c '^PASS ' "$logfile" 2>/dev/null)" || pass=0
        fail="$(grep -c '^FAIL ' "$logfile" 2>/dev/null)" || fail=0
        warn="$(grep -c '^WARN ' "$logfile" 2>/dev/null)" || warn=0
        skip="$(grep -c '^SKIP ' "$logfile" 2>/dev/null)" || skip=0
    fi
    printf '{"pass":%d,"fail":%d,"warn":%d,"skip":%d}' "$pass" "$fail" "$warn" "$skip"
}


# ── Collect all judge files (multi-judge support) ──
collect_judges() {
    local dir="$1"
    local judges_json="{"
    local first=true

    # Find all judge-*.json files excluding *-output*
    for judge_file in "$dir"/judge*.json; do
        [ -f "$judge_file" ] || continue
        local basename="$(basename "$judge_file")"
        # Skip output files
        [[ "$basename" =~ -output ]] && continue

        # Extract tag from filename
        local tag="default"
        if [[ "$basename" =~ ^judge-(.+)\.json$ ]]; then
            tag="${BASH_REMATCH[1]}"
        fi

        # Parse judge data and include file path for detail fetching
        if command -v jq &>/dev/null; then
            local total max
            total="$(jq -r '.total // 0' "$judge_file" 2>/dev/null)"
            max="$(jq -r '.max // 27' "$judge_file" 2>/dev/null)"
            if [ -n "$total" ] && [ "$total" != "null" ]; then
                $first || judges_json="${judges_json},"
                first=false
                # Include tier subtotals if present
                local tier_fields=""
                local ft
                ft="$(jq -r '.foundation_total // empty' "$judge_file" 2>/dev/null)"
                if [ -n "$ft" ]; then
                    tier_fields=",\"foundation_total\":${ft},\"foundation_max\":15,\"advanced_total\":$(jq -r '.advanced_total // 0' "$judge_file"),\"advanced_max\":12"
                fi
                judges_json="${judges_json}\"${tag}\":{\"total\":${total},\"max\":${max},\"path\":\"${judge_file}\"${tier_fields}}"
            fi
        fi
    done

    judges_json="${judges_json}}"

    if [ "$judges_json" = "{}" ]; then
        echo "null"
    else
        echo "$judges_json"
    fi
}

# ── Helper: add to set (space-separated string) ──
set_add() {
    local current="$1" val="$2"
    case " $current " in
        *" $val "*) echo "$current" ;;  # already present
        *) echo "$current $val" ;;
    esac
}

# Build V2 manifest with dimension metadata
# Use simple variables instead of associative arrays (bash 3.2 compat)
run_entries=()
dim_prompt_vals=""
dim_skills_vals=""
dim_model_vals=""
dim_run_vals=""

for model_dir in runs/*/*/ runs/_contaminated/*/*/; do
    [ -d "$model_dir" ] || continue

    # Detect contaminated runs (under runs/_contaminated/)
    contaminated=false
    if [[ "$model_dir" == runs/_contaminated/* ]]; then
        contaminated=true
        # Extract config and model from path: runs/_contaminated/<config>/<model>/
        config="$(echo "$model_dir" | cut -d/ -f3)"
        model="$(echo "$model_dir" | cut -d/ -f4)"
        # Skip partial matches (e.g. runs/_contaminated/config/ without model)
        [ -z "$model" ] && continue
    else
        # Extract config and model from path: runs/<config>/<model>/
        config="$(echo "$model_dir" | cut -d/ -f2)"
        model="$(echo "$model_dir" | cut -d/ -f3)"
        # Skip directories starting with _ (e.g. _contaminated scanned via normal glob)
        [[ "$config" == _* ]] && continue
    fi

    # Check if run subdirectories exist
    run_dirs=("${model_dir}"run-*/)
    if [ -d "${run_dirs[0]}" ]; then
        # Multi-run layout: iterate each run-* subdirectory
        for run_dir in "${run_dirs[@]}"; do
            [ -d "$run_dir" ] || continue

            # Extract run number from directory name
            run_name="$(basename "$run_dir")"
            run_num="${run_name#run-}"

            jsonl="${run_dir}output.jsonl"
            summary="${run_dir}summary.json"
            meta="${run_dir}run-meta.json"

            # Read dimensions from run-meta.json if available, else regex-parse dir name
            if [ -f "$meta" ] && command -v jq &>/dev/null; then
                prompt="$(jq -r '.prompt // empty' "$meta" 2>/dev/null)"
                skills="$(jq -r '.skills // empty' "$meta" 2>/dev/null)"
            else
                # Fallback: regex parse config name like "A-minimal-no-skills"
                prompt="$(echo "$config" | sed -n 's/^[A-Z]-\(minimal\|rich\)-.*/\1/p')"
                skills_raw="$(echo "$config" | sed -n 's/^[A-Z]-.*-\(no-skills\|with-skills\)$/\1/p')"
                if [ "$skills_raw" = "with-skills" ]; then
                    skills="analytics-engineering"
                else
                    skills="none"
                fi
            fi

            # Track dimension values
            [ -n "$prompt" ] && dim_prompt_vals="$(set_add "$dim_prompt_vals" "$prompt")"
            [ -n "$skills" ] && dim_skills_vals="$(set_add "$dim_skills_vals" "$skills")"
            [ -n "$model" ]  && dim_model_vals="$(set_add "$dim_model_vals" "$model")"
            [ -n "$run_num" ] && dim_run_vals="$(set_add "$dim_run_vals" "$run_num")"

            # Build summary_path
            summary_path=""
            [ -f "$summary" ] && summary_path="$summary"

            # Parse validation
            validation="$(parse_validation "${run_dir}validation.log")"

            # Collect all judge files
            judges_data="$(collect_judges "$run_dir")"

            # Collect entry with run dimension
            contam_field=""
            if [ "$contaminated" = true ]; then
                contam_field=',"contaminated":true'
            fi
            run_entries+=("$(printf '{"id":"%s/%s/run-%s","path":"%s","summary_path":"%s","dimensions":{"prompt":"%s","skills":"%s","model":"%s","run":"%s"},"validation":%s,"judges":%s%s}' \
                "$config" "$model" "$run_num" "$jsonl" "$summary_path" "$prompt" "$skills" "$model" "$run_num" "$validation" "$judges_data" "$contam_field")")
        done
    else
        # Single-run layout: process the model directory directly
        jsonl="${model_dir}output.jsonl"
        summary="${model_dir}summary.json"
        meta="${model_dir}run-meta.json"

        # Read dimensions from run-meta.json if available, else regex-parse dir name
        if [ -f "$meta" ] && command -v jq &>/dev/null; then
            prompt="$(jq -r '.prompt // empty' "$meta" 2>/dev/null)"
            skills="$(jq -r '.skills // empty' "$meta" 2>/dev/null)"
        else
            # Fallback: regex parse config name like "A-minimal-no-skills"
            prompt="$(echo "$config" | sed -n 's/^[A-Z]-\(minimal\|rich\)-.*/\1/p')"
            skills_raw="$(echo "$config" | sed -n 's/^[A-Z]-.*-\(no-skills\|with-skills\)$/\1/p')"
            if [ "$skills_raw" = "with-skills" ]; then
                skills="analytics-engineering"
            else
                skills="none"
            fi
        fi

        # Track dimension values
        [ -n "$prompt" ] && dim_prompt_vals="$(set_add "$dim_prompt_vals" "$prompt")"
        [ -n "$skills" ] && dim_skills_vals="$(set_add "$dim_skills_vals" "$skills")"
        [ -n "$model" ]  && dim_model_vals="$(set_add "$dim_model_vals" "$model")"

        # Build summary_path
        summary_path=""
        [ -f "$summary" ] && summary_path="$summary"

        # Parse validation
        validation="$(parse_validation "${model_dir}validation.log")"

        # Collect all judge files
        judges_data="$(collect_judges "$model_dir")"

        # Collect entry (no run dimension for single runs)
        contam_field=""
        if [ "$contaminated" = true ]; then
            contam_field=',"contaminated":true'
        fi
        run_entries+=("$(printf '{"id":"%s/%s","path":"%s","summary_path":"%s","dimensions":{"prompt":"%s","skills":"%s","model":"%s"},"validation":%s,"judges":%s%s}' \
            "$config" "$model" "$jsonl" "$summary_path" "$prompt" "$skills" "$model" "$validation" "$judges_data" "$contam_field")")
    fi
done

# Format dimension values as JSON array
format_dim_values() {
    local vals="$1"
    local first=true
    echo -n '['
    for v in $(echo "$vals" | tr ' ' '\n' | sort); do
        [ -z "$v" ] && continue
        $first || echo -n ','
        first=false
        echo -n "\"$v\""
    done
    echo -n ']'
}

# Write V2 manifest
{
    echo '{'
    echo '  "version": 2,'
    echo '  "dimensions": {'
    echo -n '    "prompt": {"label":"Prompt","values":'
    format_dim_values "$dim_prompt_vals"
    echo '},'
    echo -n '    "skills": {"label":"Skills","values":'
    format_dim_values "$dim_skills_vals"
    echo '},'
    echo -n '    "model": {"label":"Model","values":'
    format_dim_values "$dim_model_vals"
    echo '}'
    # Add run dimension if any multi-run experiments exist
    if [ -n "$dim_run_vals" ]; then
        echo ','
        echo -n '    "run": {"label":"Run","values":'
        format_dim_values "$dim_run_vals"
        echo '}'
    fi
    echo '  },'
    echo '  "runs": ['
    rfirst=true
    for entry in "${run_entries[@]}"; do
        $rfirst || echo ','
        rfirst=false
        echo -n "    $entry"
    done
    echo ''
    echo '  ]'
    echo '}'
} > runs/manifest.json

echo "Manifest: runs/manifest.json (${#run_entries[@]} runs)"

if [ "$PREPARE_ONLY" = true ]; then
    echo "Prepare-only mode — manifest built, not starting server."
    exit 0
fi

# Build sessions index from ~/.claude/projects/
# Detect stat flavour (GNU vs BSD)
if stat --version >/dev/null 2>&1; then
    get_size() { stat --printf '%s' "$1"; }
    get_date() { stat --printf '%y' "$1" | cut -c1-16; }
else
    get_size() { stat -f '%z' "$1"; }
    get_date() { stat -f '%Sm' -t '%Y-%m-%d %H:%M' "$1"; }
fi

echo "[" > sessions-index.json
sfirst=true
for projdir in ~/.claude/projects/*/; do
    [ -d "$projdir" ] || continue
    proj="$(basename "$projdir")"
    for f in "$projdir"*.jsonl; do
        [ -f "$f" ] || continue
        fname="$(basename "$f")"
        fsize="$(get_size "$f")"
        fdate="$(get_date "$f")"
        $sfirst || echo "," >> sessions-index.json
        sfirst=false
        printf '  {"project":"%s","file":"%s","size":%s,"date":"%s"}\n' \
            "$proj" "$fname" "$fsize" "$fdate" >> sessions-index.json
    done
done
echo "]" >> sessions-index.json

# Symlink so HTTP server can serve session files
ln -sfn ~/.claude/projects claude-sessions

echo "Dashboard: http://localhost:${PORT}/eval-dashboard-v2"
open "http://localhost:${PORT}/eval-dashboard-v2" 2>/dev/null
python3 -m http.server "$PORT"
