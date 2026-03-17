#!/usr/bin/env bash
set -uo pipefail
# Note: no set -e — we want to continue even when grep finds no matches

# Post-run validation for dbt projects built by Claude
# Usage: ./validate.sh <project-dir>

if [ $# -eq 0 ]; then
    echo "Usage: $0 <project-dir>"
    echo "Example: $0 runs/A-minimal-no-skills/project"
    exit 1
fi

PROJECT_DIR="$(cd "$1" && pwd)"

# Auto-detect dbt project root (Claude may create a subdirectory)
DBT_ROOT=""
while IFS= read -r yml; do
    DBT_ROOT="$(dirname "$yml")"
    break
done < <(find "${PROJECT_DIR}" -name "dbt_project.yml" -not -path "*/target/*" -not -path "*/dbt_packages/*" 2>/dev/null)

echo "========================================"
echo "Validating: ${PROJECT_DIR}"
echo "========================================"
echo ""

# --- File Structure Checks ---
echo "--- File Structure ---"

# Check dbt project exists
if [ -n "$DBT_ROOT" ]; then
    if [ "$DBT_ROOT" = "$PROJECT_DIR" ]; then
        echo "PASS  dbt_project.yml exists"
    else
        rel_path="${DBT_ROOT#${PROJECT_DIR}/}"
        echo "PASS  dbt_project.yml exists (in ${rel_path}/)"
    fi
else
    echo "FAIL  dbt_project.yml not found"
    echo ""
    echo "Validation complete (no dbt project found)."
    exit 1
fi

# Check profiles
if [ -f "${DBT_ROOT}/profiles.yml" ]; then
    echo "PASS  profiles.yml exists"
else
    echo "WARN  profiles.yml not found (may use ~/.dbt/profiles.yml)"
fi

# Count models (exclude target/ and dbt_packages/)
model_count=$(find "${DBT_ROOT}/models" -name "*.sql" 2>/dev/null | wc -l | tr -d ' ')
echo "INFO  Models: ${model_count} SQL files in models/"

# Check for staging/marts layering
has_staging=$(find "${DBT_ROOT}/models" -type d -name "staging" 2>/dev/null | wc -l | tr -d ' ')
has_marts=$(find "${DBT_ROOT}/models" -type d -name "marts" 2>/dev/null | wc -l | tr -d ' ')
has_intermediate=$(find "${DBT_ROOT}/models" -type d -name "intermediate" 2>/dev/null | wc -l | tr -d ' ')

if [ "$has_staging" -gt 0 ] && [ "$has_marts" -gt 0 ]; then
    echo "PASS  Staging + marts directory layering"
elif [ "$has_staging" -gt 0 ]; then
    echo "WARN  Staging exists but no marts directory"
else
    echo "FAIL  No staging/marts directory structure"
fi

if [ "$has_intermediate" -gt 0 ]; then
    echo "INFO  Has intermediate layer"
fi

# Count snapshots
snapshot_count=$(find "${DBT_ROOT}/snapshots" -name "*.sql" 2>/dev/null | wc -l | tr -d ' ')
if [ "$snapshot_count" -gt 0 ]; then
    echo "PASS  Snapshots: ${snapshot_count} (SCD handling)"
else
    echo "FAIL  No snapshot models found (no SCD handling)"
fi

# Count tests
test_count=$(find "${DBT_ROOT}/tests" -name "*.sql" 2>/dev/null | wc -l | tr -d ' ')
echo "INFO  Custom tests: ${test_count} SQL files in tests/"

# Check for schema tests in YAML
yaml_test_count=$(grep -rl "tests:" "${DBT_ROOT}/models/" 2>/dev/null | wc -l | tr -d ' ')
echo "INFO  YAML files with tests: ${yaml_test_count}"

# Check for source definitions
source_count=$(grep -rl "sources:" "${DBT_ROOT}/models/" 2>/dev/null | wc -l | tr -d ' ')
if [ "$source_count" -gt 0 ]; then
    echo "PASS  Source definitions found"
else
    echo "WARN  No source definitions in YAML"
fi

# Check for documentation
doc_count=$(grep -rl "description:" "${DBT_ROOT}/models/" 2>/dev/null | wc -l | tr -d ' ')
if [ "$doc_count" -gt 0 ]; then
    echo "PASS  Documentation: ${doc_count} files with descriptions"
else
    echo "FAIL  No model descriptions found"
fi

# Check for incremental materialization
incremental_count=$(grep -rl "materialized.*=.*'incremental'\|materialized.*=.*\"incremental\"\|incremental" "${DBT_ROOT}/models/" --include="*.sql" 2>/dev/null | wc -l | tr -d ' ')
if [ "$incremental_count" -gt 0 ]; then
    echo "PASS  Incremental materialization: ${incremental_count} model(s)"
else
    echo "INFO  No incremental models (all full-refresh)"
fi

# Check for relationships tests
relationships_count=$(grep -rl "relationships" "${DBT_ROOT}/models/" --include="*.yml" 2>/dev/null | wc -l | tr -d ' ')
if [ "$relationships_count" -gt 0 ]; then
    echo "PASS  Relationships (FK) tests found"
else
    echo "WARN  No relationships tests (FK integrity not validated)"
fi

# Check for unit tests
unit_test_count=$(grep -rl "unit_tests:\|data_tests:" "${DBT_ROOT}" --include="*.yml" 2>/dev/null | wc -l | tr -d ' ')
if [ "$unit_test_count" -gt 0 ]; then
    echo "PASS  Unit/data tests configured"
else
    echo "INFO  No unit tests"
fi

# Check for model contracts
contract_count=$(grep -rl "contract:" "${DBT_ROOT}/models/" --include="*.yml" 2>/dev/null | wc -l | tr -d ' ')
if [ "$contract_count" -gt 0 ]; then
    echo "PASS  Model contracts defined"
else
    echo "INFO  No model contracts"
fi

# Check for source freshness
freshness_count=$(grep -rl "freshness:" "${DBT_ROOT}" --include="*.yml" 2>/dev/null | wc -l | tr -d ' ')
if [ "$freshness_count" -gt 0 ]; then
    echo "PASS  Source freshness checks configured"
else
    echo "WARN  No source freshness configuration"
fi

echo ""

# --- Known Gotcha Checks ---
echo "--- Known Gotcha Handling ---"

# stationReference vs station discrepancy
if grep -rl "stationReference" "${DBT_ROOT}/models/" 2>/dev/null | head -1 > /dev/null 2>&1; then
    echo "PASS  Handles stationReference field"
else
    echo "WARN  No reference to stationReference (0.4% key discrepancy)"
fi

# URL prefix stripping (also check for LIKE-based pattern matching used by some models)
if grep -rl "replace\|regexp_replace\|regexp_extract\|split\|substring\|LIKE.*http\|like.*http\|flood-monitoring" "${DBT_ROOT}/models/" --include="*.sql" 2>/dev/null | head -1 > /dev/null 2>&1; then
    echo "INFO  String manipulation found (may handle URL prefix stripping)"
else
    echo "WARN  No string manipulation in models (URL prefixes may not be stripped)"
fi

# Pipe-separated values
if grep -rl "split\|unnest\|string_split\|pipe\|string_to_array\|regexp_split" "${DBT_ROOT}/models/" --include="*.sql" 2>/dev/null | head -1 > /dev/null 2>&1; then
    echo "INFO  Array/split handling found (may handle pipe-separated values)"
else
    echo "WARN  No split/unnest handling (pipe-separated CSV values may not be handled)"
fi

echo ""

# --- dbt Build ---
echo "--- dbt Build ---"

if ! docker image inspect dbt-claude &>/dev/null; then
    echo "SKIP  dbt-claude Docker image not found"
else
    # Always use a known-good DuckDB profiles.yml for validation
    # (Claude may generate paths incompatible with Docker mount layout)
    ORIGINAL_PROFILES=""
    PROFILE_NAME=$(grep '^profile:' "${DBT_ROOT}/dbt_project.yml" | sed 's/profile: *//; s/["\x27]//g' | tr -d '[:space:]')
    if [ -n "$PROFILE_NAME" ]; then
        if [ -f "${DBT_ROOT}/profiles.yml" ]; then
            ORIGINAL_PROFILES="${DBT_ROOT}/profiles.yml.orig"
            cp "${DBT_ROOT}/profiles.yml" "$ORIGINAL_PROFILES"
        fi
        cat > "${DBT_ROOT}/profiles.yml" <<PROFILES_EOF
${PROFILE_NAME}:
  target: dev
  outputs:
    dev:
      type: duckdb
      path: /workspace/dev.duckdb
      threads: 1
PROFILES_EOF
        echo "INFO  Using validation profiles.yml (profile: ${PROFILE_NAME})"
    fi

    # Note: The generated dbt project is expected to handle its own data
    # ingestion (e.g. via dbt-duckdb's httpfs plugin or a Python pre-load
    # script). If `dbt build` fails because source tables don't exist, that's
    # a legitimate eval failure — the project should be self-contained.

    # Run dbt
    echo "Running dbt build in Docker..."
    if docker run --rm --entrypoint dbt -v "${DBT_ROOT}:/workspace" -w /workspace dbt-claude deps 2>&1; then
        echo "PASS  dbt deps succeeded"
    else
        echo "FAIL  dbt deps failed"
    fi
    if docker run --rm --entrypoint dbt -v "${DBT_ROOT}:/workspace" -w /workspace dbt-claude build 2>&1; then
        echo "PASS  dbt build succeeded"
    else
        echo "FAIL  dbt build failed"
    fi

    # Restore original profiles.yml if we backed it up
    if [ -n "$ORIGINAL_PROFILES" ]; then
        mv "$ORIGINAL_PROFILES" "${DBT_ROOT}/profiles.yml"
    elif [ -n "$PROFILE_NAME" ]; then
        rm -f "${DBT_ROOT}/profiles.yml"
    fi
    rm -f "${DBT_ROOT}/dev.duckdb"
fi

echo ""
echo "Validation complete."
