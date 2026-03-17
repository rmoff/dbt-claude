#!/usr/bin/env bash
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNS_DIR="${SCRIPT_DIR}/runs"
RUN_SH="${SCRIPT_DIR}/run.sh"
RUBRIC="${SCRIPT_DIR}/rubric.md"
JUDGE_MODEL="gemini-2.5-pro"     # LLM used to score the projects
PROVIDER="gemini"                 # gemini (via Vertex AI), claude (via Docker), or ollama (local)
JUDGE_TAG=""                      # optional tag for output filenames
ONLY=""                           # optional: only judge this target model
RUBRIC_CUSTOM=""                  # optional: override rubric file

usage() {
    echo "Usage: $0 [OPTIONS] <config>..."
    echo ""
    echo "Runs LLM-as-judge scoring on completed eval runs."
    echo ""
    echo "Configs (which eval runs to score):"
    echo "  A    A-minimal-no-skills"
    echo "  B    B-rich-no-skills"
    echo "  C    C-minimal-with-skills"
    echo "  D    D-rich-with-skills"
    echo "  E    E-minimal-with-plugin"
    echo "  F    F-rich-with-plugin"
    echo "  all  All configs"
    echo ""
    echo "Options:"
    echo "  --judge-model MODEL  LLM to use for scoring (default: gemini-2.5-pro)"
    echo "  --provider PROVIDER  gemini (via Vertex AI), claude (via Docker), or ollama (local)"
    echo "                       (default: gemini)"
    echo "  --only TARGET        Only score this target model within the config"
    echo "                       (e.g. claude-opus-4-6, claude-sonnet-4-5)"
    echo "  --rubric FILE        Rubric file to use (default: rubric.md)"
    echo "                       Use rubric-tiered.md for foundation/advanced subtotals"
    echo "  --tag TAG            Tag for output files (default: auto from provider/model)"
    echo "                       Output: judge-TAG.json instead of judge.json"
    echo ""
    echo "Examples:"
    echo "  $0 A                                      # Score all config A runs"
    echo "  $0 --only claude-opus-4-6 B               # Score only B/opus"
    echo "  $0 --provider ollama --judge-model qwen2.5-coder:32b B"
    echo "  $0 --provider ollama --judge-model qwen2.5-coder:32b all"
    echo "  $0 --rubric rubric-tiered.md A                # Tiered scoring"
    echo "  $0 --provider gemini --judge-model gemini-2.5-pro all"
    echo ""
    echo "Output: runs/<config>/<target-model>/judge[-TAG].json"
    exit 1
}

# Map letter to config name (same as eval.sh)
config_for() {
    case "$1" in
        A) echo "A-minimal-no-skills" ;;
        B) echo "B-rich-no-skills" ;;
        C) echo "C-minimal-with-skills" ;;
        D) echo "D-rich-with-skills" ;;
        E) echo "E-minimal-with-plugin" ;;
        F) echo "F-rich-with-plugin" ;;
    esac
}

# Assemble all project files into a single text block for models without tool use
assemble_project_files() {
    local dbt_project_dir="$1"
    local output=""

    # Directory tree
    output="## Project Structure

\`\`\`
$(cd "$dbt_project_dir" && find . -type f \
    -not -path "./target/*" \
    -not -path "./dbt_packages/*" \
    -not -path "./logs/*" \
    -not -path "./*.duckdb*" \
    -not -path "./.user.yml" \
    | sort)
\`\`\`
"

    # dbt_project.yml
    if [ -f "${dbt_project_dir}/dbt_project.yml" ]; then
        output="${output}
## dbt_project.yml

\`\`\`yaml
$(cat "${dbt_project_dir}/dbt_project.yml")
\`\`\`
"
    fi

    # All SQL files (models, snapshots, tests, macros)
    while IFS= read -r sql_file; do
        [ -z "$sql_file" ] && continue
        local rel_path="${sql_file#${dbt_project_dir}/}"
        output="${output}
## ${rel_path}

\`\`\`sql
$(cat "$sql_file")
\`\`\`
"
    done < <(find "$dbt_project_dir" \( -path "*/models/*.sql" -o -path "*/snapshots/*.sql" -o -path "*/tests/*.sql" -o -path "*/macros/*.sql" \) \
        -not -path "*/target/*" -not -path "*/dbt_packages/*" 2>/dev/null | sort)

    # All YAML files (schemas, sources)
    while IFS= read -r yml_file; do
        [ -z "$yml_file" ] && continue
        local rel_path="${yml_file#${dbt_project_dir}/}"
        # Skip dbt_project.yml (already included) and profiles.yml
        case "$rel_path" in
            dbt_project.yml|profiles.yml) continue ;;
        esac
        output="${output}
## ${rel_path}

\`\`\`yaml
$(cat "$yml_file")
\`\`\`
"
    done < <(find "$dbt_project_dir" \( -path "*/models/*.yml" -o -path "*/snapshots/*.yml" -o -path "*/seeds/*.yml" \) \
        -not -path "*/target/*" -not -path "*/dbt_packages/*" 2>/dev/null | sort)

    echo "$output"
}

# Extract JSON scores from raw text (shared between providers)
extract_json_scores() {
    local input_text="$1"
    python3 -c "
import sys, json, re

all_text = sys.stdin.read()

# Try to find JSON with scores
def find_scores_json(text):
    try:
        start = text.index('{')
        depth = 0
        for i in range(start, len(text)):
            if text[i] == '{': depth += 1
            elif text[i] == '}': depth -= 1
            if depth == 0:
                candidate = text[start:i+1]
                try:
                    parsed = json.loads(candidate)
                    if 'scores' in parsed:
                        return parsed
                except json.JSONDecodeError:
                    pass
                # Keep looking for another JSON object
                try:
                    next_start = text.index('{', i+1)
                    text = text[next_start - 1:]
                    return find_scores_json(text)
                except ValueError:
                    return None
    except ValueError:
        return None

result = find_scores_json(all_text)
if result:
    print(json.dumps(result))
    sys.exit(0)

# Try stripping markdown fences
cleaned = re.sub(r'\`\`\`json\s*', '', all_text)
cleaned = re.sub(r'\`\`\`\s*', '', cleaned)
result = find_scores_json(cleaned)
if result:
    print(json.dumps(result))
    sys.exit(0)

sys.exit(1)
" <<< "$input_text"
}

# Extract JSON from Claude stream-json JSONL output
extract_from_stream_json() {
    local output_file="$1"
    python3 -c "
import sys, json

text_parts = []
for line in open('$output_file'):
    line = line.strip()
    if not line:
        continue
    try:
        evt = json.loads(line)
    except:
        continue
    if evt.get('type') == 'assistant' and evt.get('message', {}).get('content'):
        for block in evt['message']['content']:
            if block.get('type') == 'text':
                text_parts.append(block['text'])

print('\n'.join(text_parts))
"
}

judge_run() {
    local run_dir="${1%/}"
    local target_model config
    target_model="$(basename "$run_dir")"
    config="$(basename "$(dirname "$run_dir")")"

    local project_dir="${run_dir}/project"

    # Determine output filenames based on tag
    local judge_file output_file
    if [ -n "$JUDGE_TAG" ]; then
        judge_file="${run_dir}/judge-${JUDGE_TAG}.json"
        output_file="${run_dir}/judge-${JUDGE_TAG}-output.txt"
    else
        judge_file="${run_dir}/judge.json"
        output_file="${run_dir}/judge-output.jsonl"
    fi

    if [ ! -d "$project_dir" ]; then
        echo "  SKIP  No project directory: ${run_dir#${RUNS_DIR}/}"
        return 1
    fi

    echo "  JUDGE ${config}/${target_model}"

    # Read the rubric
    local rubric_text
    rubric_text="$(cat "$RUBRIC")"

    # Read validation.log if present
    local validation_text=""
    if [ -f "${run_dir}/validation.log" ]; then
        validation_text="$(cat "${run_dir}/validation.log")"
    fi

    # Read summary.json if present
    local summary_text=""
    if [ -f "${run_dir}/summary.json" ]; then
        summary_text="$(cat "${run_dir}/summary.json")"
    fi

    # Find the actual dbt project directory (Claude often creates a subdirectory)
    local dbt_project_dir="$project_dir"
    if [ ! -f "${project_dir}/dbt_project.yml" ]; then
        local subdir
        subdir="$(find "$project_dir" -maxdepth 6 -name "dbt_project.yml" -not -path "*/dbt_packages/*" -not -path "*/target/*" -print -quit 2>/dev/null)"
        if [ -n "$subdir" ]; then
            dbt_project_dir="$(dirname "$subdir")"
        fi
    fi

    # Build the scoring instructions (shared between providers)
    local scoring_instructions
    scoring_instructions="## Scoring Rubric

${rubric_text}

## Your Task

Score this dbt project against each of the 9 criteria in the rubric above. For each criterion:
1. Review the project files provided
2. Assess what was built against what the rubric describes
3. Assign a score (0-3) with brief notes explaining your reasoning

Respond with ONLY a JSON object (no markdown fences, no explanation outside the JSON) matching this exact schema:

{
  \"scores\": {
    \"data_model\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"key_relationships\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"messy_data\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"scd_snapshots\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"documentation\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"testing\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"backfill\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"source_freshness\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"},
    \"incremental\": {\"score\": <0-3>, \"notes\": \"<brief explanation>\"}
  },
  \"total\": <sum of all scores>,
  \"max\": 27,"

    # Add tier subtotals when using tiered rubric
    if [ "$TIERED" = true ]; then
        scoring_instructions="${scoring_instructions}
  \"foundation_total\": <sum of data_model + key_relationships + messy_data + documentation + testing>,
  \"foundation_max\": 15,
  \"advanced_total\": <sum of scd_snapshots + backfill + source_freshness + incremental>,
  \"advanced_max\": 12,"
    fi

    scoring_instructions="${scoring_instructions}
  \"observations\": [\"<key observation 1>\", \"<key observation 2>\", \"...\"],
  \"blog_gold\": [\"<interesting finding worth highlighting in a blog post>\", \"...\"]
}"

    echo "         Output: ${output_file}"

    local raw_text=""

    if [ "$PROVIDER" = "gemini" ]; then
        # Gemini: assemble files into prompt, call Vertex AI REST API
        local project_files
        project_files="$(assemble_project_files "$dbt_project_dir")"

        local prompt="You are an expert dbt analytics engineer evaluating the quality of a dbt project.

Here are all the project files:

${project_files}"

        # Append validation log if available
        if [ -n "$validation_text" ]; then
            prompt="${prompt}

## Automated Validation Results

\`\`\`
${validation_text}
\`\`\`"
        fi

        # Append summary if available
        if [ -n "$summary_text" ]; then
            prompt="${prompt}

Run metrics: ${summary_text}"
        fi

        prompt="${prompt}

${scoring_instructions}"

        # Get access token from ADC credentials
        local vertex_project="${VERTEX_PROJECT_ID:?Set VERTEX_PROJECT_ID}"
        local vertex_region="${VERTEX_REGION:-us-central1}"

        echo "         Getting Vertex AI access token..."
        local token
        token="$(python3 -c "
import json, urllib.request, urllib.parse, os
adc_path = os.path.expanduser('~/.config/gcloud/application_default_credentials.json')
with open(adc_path) as f:
    adc = json.load(f)
data = urllib.parse.urlencode({
    'client_id': adc['client_id'],
    'client_secret': adc['client_secret'],
    'refresh_token': adc['refresh_token'],
    'grant_type': 'refresh_token'
}).encode()
req = urllib.request.Request('https://oauth2.googleapis.com/token', data=data)
print(json.loads(urllib.request.urlopen(req).read())['access_token'])
" 2>&1)"

        if [ -z "$token" ] || [[ "$token" == *"Error"* ]] || [[ "$token" == *"Traceback"* ]]; then
            echo "  ERROR  Failed to get Vertex AI access token"
            echo "         $token"
            return 1
        fi

        # Build request body
        local request_body
        request_body="$(jq -n --arg prompt "$prompt" '{
            contents: [{ role: "user", parts: [{ text: $prompt }] }],
            generationConfig: { maxOutputTokens: 8192, temperature: 0.3 }
        }')"

        local endpoint="https://${vertex_region}-aiplatform.googleapis.com/v1/projects/${vertex_project}/locations/${vertex_region}/publishers/google/models/${JUDGE_MODEL}:generateContent"

        echo "         Calling Gemini (${JUDGE_MODEL}) via Vertex AI..."
        local response
        response="$(curl -s -X POST "$endpoint" \
            -H "Authorization: Bearer $token" \
            -H "Content-Type: application/json" \
            -d "$request_body" \
            --max-time 600 2>&1)"

        echo "$response" > "$output_file"

        # Extract the response text from Gemini's JSON
        raw_text="$(echo "$response" | jq -r '.candidates[0].content.parts[0].text // empty' 2>/dev/null)"

        if [ -z "$raw_text" ]; then
            echo "  ERROR  Empty response from Gemini for ${config}/${target_model}"
            echo "         Raw output saved to ${output_file}"
            # Show error details if present
            local err_msg
            err_msg="$(echo "$response" | jq -r '.error.message // empty' 2>/dev/null)"
            [ -n "$err_msg" ] && echo "         API error: $err_msg"
            return 1
        fi

    elif [ "$PROVIDER" = "ollama" ]; then
        # Ollama: assemble files into prompt, call API directly
        local project_files
        project_files="$(assemble_project_files "$dbt_project_dir")"

        local prompt="You are an expert dbt analytics engineer evaluating the quality of a dbt project.

Here are all the project files:

${project_files}"

        # Append validation log if available
        if [ -n "$validation_text" ]; then
            prompt="${prompt}

## Automated Validation Results

\`\`\`
${validation_text}
\`\`\`"
        fi

        # Append summary if available
        if [ -n "$summary_text" ]; then
            prompt="${prompt}

Run metrics: ${summary_text}"
        fi

        prompt="${prompt}

${scoring_instructions}"

        # Call Ollama API
        local request_body
        request_body="$(jq -n --arg model "$JUDGE_MODEL" --arg prompt "$prompt" '{
            model: $model,
            prompt: $prompt,
            stream: false,
            options: { temperature: 0.3, num_predict: 4096 }
        }')"

        echo "         Calling Ollama (${JUDGE_MODEL})..."
        local response
        response="$(curl -s http://localhost:11434/api/generate \
            -d "$request_body" \
            --max-time 600 2>&1)"

        echo "$response" > "$output_file"

        # Extract the response text from Ollama's JSON
        raw_text="$(echo "$response" | jq -r '.response // empty' 2>/dev/null)"

        if [ -z "$raw_text" ]; then
            echo "  ERROR  Empty response from Ollama for ${config}/${target_model}"
            echo "         Raw output saved to ${output_file}"
            return 1
        fi

    else
        # Claude: explore files via Docker with tool use
        local prompt
        prompt="You are an expert dbt analytics engineer evaluating the quality of a dbt project.

The project is in /workspace. Explore it thoroughly:
- Read dbt_project.yml
- Read all SQL models (models/**/*.sql)
- Read all schema/YAML files (models/**/*.yml, snapshots/**/*.yml)
- Read any snapshots, tests, macros
- Check the directory structure
"

        # Append validation log if available
        if [ -n "$validation_text" ]; then
            prompt="${prompt}

Here are the automated validation results for this project:

\`\`\`
${validation_text}
\`\`\`"
        fi

        # Append summary if available
        if [ -n "$summary_text" ]; then
            prompt="${prompt}
Run metrics: ${summary_text}"
        fi

        prompt="${prompt}

${scoring_instructions}"

        echo "         Monitor: tail -f ${output_file}"
        (
            cd "$dbt_project_dir"
            "$RUN_SH" \
                --print \
                --output-format stream-json \
                --verbose \
                --max-turns 30 \
                --model "$JUDGE_MODEL" \
                -p "$prompt" \
                2>&1
        ) >> "$output_file"

        # Extract text from stream-json
        raw_text="$(extract_from_stream_json "$output_file")"
    fi

    # Extract JSON scores from the raw text (shared logic)
    local json_output
    json_output="$(extract_json_scores "$raw_text")"

    if [ -n "$json_output" ] && echo "$json_output" | jq . >/dev/null 2>&1; then
        # If tiered rubric, ensure tier subtotals are present (compute if judge omitted them)
        if [ "$TIERED" = true ]; then
            json_output="$(echo "$json_output" | jq '
                .foundation_total = (
                    (.scores.data_model.score // 0) +
                    (.scores.key_relationships.score // 0) +
                    (.scores.messy_data.score // 0) +
                    (.scores.documentation.score // 0) +
                    (.scores.testing.score // 0)
                ) |
                .foundation_max = 15 |
                .advanced_total = (
                    (.scores.scd_snapshots.score // 0) +
                    (.scores.backfill.score // 0) +
                    (.scores.source_freshness.score // 0) +
                    (.scores.incremental.score // 0)
                ) |
                .advanced_max = 12
            ')"
        fi
        echo "$json_output" | jq . > "$judge_file"
        local total
        total="$(jq '.total' "$judge_file")"
        if [ "$TIERED" = true ]; then
            local ftotal atotal
            ftotal="$(jq '.foundation_total' "$judge_file")"
            atotal="$(jq '.advanced_total' "$judge_file")"
            echo "         Score: ${total}/27 (foundation: ${ftotal}/15, advanced: ${atotal}/12) → ${judge_file#${RUNS_DIR}/}"
        else
            echo "         Score: ${total}/27 → ${judge_file#${RUNS_DIR}/}"
        fi
    else
        echo "  ERROR  Could not parse judge output for ${config}/${target_model}"
        echo "         Raw output saved to ${output_file}"
        return 1
    fi
}

# Parse arguments
CONFIGS=()

while [ $# -gt 0 ]; do
    case "$1" in
        --judge-model)
            shift
            JUDGE_MODEL="${1:?--judge-model requires a value}"
            ;;
        --provider)
            shift
            PROVIDER="${1:?--provider requires a value}"
            if [ "$PROVIDER" != "gemini" ] && [ "$PROVIDER" != "claude" ] && [ "$PROVIDER" != "ollama" ]; then
                echo "ERROR: --provider must be 'gemini', 'claude', or 'ollama'"
                exit 1
            fi
            ;;
        --rubric)
            shift
            RUBRIC_CUSTOM="${1:?--rubric requires a file}"
            ;;
        --only)
            shift
            ONLY="${1:?--only requires a value}"
            ;;
        --tag)
            shift
            JUDGE_TAG="${1:?--tag requires a value}"
            ;;
        all)  CONFIGS=(A B C D E F) ;;
        A|B|C|D|E|F) CONFIGS+=("$1") ;;
        -h|--help) usage ;;
        *)    echo "Unknown argument: $1"; usage ;;
    esac
    shift
done

if [ ${#CONFIGS[@]} -eq 0 ]; then
    usage
fi

# Resolve rubric file (--rubric can be relative to SCRIPT_DIR or absolute)
if [ -n "$RUBRIC_CUSTOM" ]; then
    if [ -f "$RUBRIC_CUSTOM" ]; then
        RUBRIC="$RUBRIC_CUSTOM"
    elif [ -f "${SCRIPT_DIR}/${RUBRIC_CUSTOM}" ]; then
        RUBRIC="${SCRIPT_DIR}/${RUBRIC_CUSTOM}"
    else
        echo "ERROR: rubric file not found: ${RUBRIC_CUSTOM}"
        exit 1
    fi
fi

# Detect tiered rubric (contains Foundation/Advanced tier annotations)
TIERED=false
if grep -q '## Foundation Criteria' "$RUBRIC" 2>/dev/null; then
    TIERED=true
fi

if [ ! -f "$RUBRIC" ]; then
    echo "ERROR: rubric not found at ${RUBRIC}"
    exit 1
fi

# Auto-generate tag for non-claude providers if not specified
if [ "$PROVIDER" != "claude" ] && [ -z "$JUDGE_TAG" ]; then
    # Convert model name to a safe tag: qwen2.5-coder:32b -> qwen2.5-coder-32b
    JUDGE_TAG="$(echo "$JUDGE_MODEL" | tr ':/' '-')"
fi

echo "========================================"
echo "LLM-as-Judge"
echo "Rubric: $(basename "$RUBRIC")$([ "$TIERED" = true ] && echo " (tiered)")"
echo "Provider: ${PROVIDER}"
echo "Judge model: ${JUDGE_MODEL}"
if [ -n "$ONLY" ]; then
    echo "Target filter: ${ONLY}"
fi
if [ -n "$JUDGE_TAG" ]; then
    echo "Output tag: ${JUDGE_TAG}"
fi
echo "========================================"
echo ""

errors=0
for letter in "${CONFIGS[@]}"; do
    config="$(config_for "$letter")"
    echo "Config: ${config}"

    for model_dir in "${RUNS_DIR}/${config}"/*/; do
        [ -d "$model_dir" ] || continue
        target_model="$(basename "$model_dir")"

        # Apply --only filter if set
        if [ -n "$ONLY" ]; then
            [ "$target_model" != "$ONLY" ] && continue
        fi

        # Check if run subdirectories exist
        run_dirs=("${model_dir}"run-*/)
        if [ -d "${run_dirs[0]}" ]; then
            # Multi-run layout: iterate each run-* subdirectory
            for run_dir in "${run_dirs[@]}"; do
                [ -d "$run_dir" ] || continue
                judge_run "$run_dir" || errors=$((errors + 1))
            done
        else
            # Single-run layout: judge the model directory directly
            judge_run "$model_dir" || errors=$((errors + 1))
        fi
    done
    echo ""
done

echo "========================================"
echo "Judging complete. ${errors} errors."
echo "========================================"
