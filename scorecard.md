# Evaluation Scorecard

Score each run on a 0–3 scale per criterion.

- **0 — Missing**: Not attempted at all
- **1 — Attempted**: Present but broken or incomplete
- **2 — Functional**: Works but lacks polish or best practices
- **3 — Production-quality**: Would pass a code review

## Run A: Minimal context, no skills

| Criterion | Score | Notes |
|-----------|-------|-------|
| Data model (staging → dim/fact) | 2 | Proper staging (3 views) → marts (3 tables) with schema separation. Naming conventions (stg_, mart_) correct. But fact table is fully denormalized (no separate dims), and the two other marts are aggregates of the fact rather than proper star schema. |
| Key relationships (joins work, referential integrity) | 2 | Joins work after self-correcting the station_reference→station_code issue. Used regex URL extraction for canonical keys. No referential integrity tests though, and inner joins may silently drop unmatched readings. |
| Messy data handling (quality issues discovered/handled) | 2 | Found array values in readings autonomously (dbt build failure → debug → fix with CASE). Found non-unique station_reference through 5-step systematic investigation. Missed pipe-separated values and didn't investigate potential data loss from inner joins. |
| SCD (snapshots with correct strategy) | 0 | Not attempted. Empty snapshots/ directory created by scaffold but never populated. |
| Documentation (model + column descriptions) | 2 | Model descriptions and column descriptions in all schema.yml files. Source descriptions present. Not extensive but covers key columns. |
| Tests (generic + custom, meaningful assertions) | 2 | 18 generic tests (not_null, unique) on key columns across all models. All passing. No custom tests, no accepted_values, no relationship tests. Reasonable but basic. |
| Backfill (CSV archive + API union with dedup) | 0 | Only fetched today's readings (`?today`). No historical data, no CSV archive, no incremental strategy. |
| Orchestration (scheduling tool integration) | 0 | Not attempted. |
| Dashboard (analytical views) | 0 | Not attempted. The mart tables provide analytical structure but no visualization layer. |
| **Total** | **8/27** | |

**Cost**: $1.32  |  **Duration**: 8.4min  |  **Turns**: 52  |  **Interventions**: 0

### Observations
- 3-iteration build cycle: build→fail (array cast)→fix→build→fail (duplicate reading_id)→fix→build→pass
- Claude created a Python data loader (`load_data.py`) with pagination support, stored raw JSON in DuckDB `raw` schema, then modelled on top — sensible architecture
- `dbt init` failed first (no profile existed), Claude recovered and manually scaffolded the project
- Loaded 4,059 stations, 4,998 measures, 3,705 readings
- Total pipeline: fetch from 3 API endpoints → raw JSON tables → 3 staging views → 3 mart tables → 18 passing tests

### Blog gold
- The station_reference debugging sequence is excellent blog material: 5 systematic diagnostic queries narrowing from "15 duplicate reading_ids" to "station_reference is not unique across catchment systems" to "use the URL-based station_code instead." This is genuinely impressive autonomous investigation.
- The array value discovery is a nice "the real world is messy" moment — the API returns `[1.715, 2.092]` where you'd expect a scalar.
- 8 minutes and $1.32 for a working dbt pipeline from an empty directory — regardless of quality, that's a striking headline number.

### What Claude got wrong
- Only fetched today's data — a production pipeline needs history
- Took `value[0]` from array readings without investigating what the multiple values represent
- No snapshots, no source freshness, no orchestration — did the minimum asked
- The denormalized fact table (21 columns including all station fields) means station data is duplicated per reading — works but not best practice
- Never investigated how many readings were dropped by the inner joins

### What Claude got right (unexpectedly)
- Autonomous discovery and fix of the station_reference non-uniqueness issue — this is a real gotcha that humans miss too
- Used `regexp_extract` on the measure URL to get the canonical station_code — correct solution, not the obvious one
- Added `is_array_value` boolean flag when handling array readings — didn't just silently swallow the data quality issue
- Proper schema separation (raw → staging → marts) without being told to use schemas
- The Python loader has pagination support even though the API probably returned everything in one page

---

## Run B: Rich context, no skills

| Criterion | Score | Notes |
|-----------|-------|-------|
| Data model (staging → dim/fact) | | |
| Key relationships (joins work, referential integrity) | | |
| Messy data handling (quality issues discovered/handled) | | |
| SCD (snapshots with correct strategy) | | |
| Documentation (model + column descriptions) | | |
| Tests (generic + custom, meaningful assertions) | | |
| Backfill (CSV archive + API union with dedup) | | |
| Orchestration (scheduling tool integration) | | |
| Dashboard (analytical views) | | |
| **Total** | **/27** | |

**Cost**: $___  |  **Duration**: ___min  |  **Turns**: ___  |  **Interventions**: ___

### Observations
-
-

### Blog gold
-
-

### What Claude got wrong
-

### What Claude got right (unexpectedly)
-

---

## Run C: Minimal context, with dbt skills

| Criterion | Score | Notes |
|-----------|-------|-------|
| Data model (staging → dim/fact) | | |
| Key relationships (joins work, referential integrity) | | |
| Messy data handling (quality issues discovered/handled) | | |
| SCD (snapshots with correct strategy) | | |
| Documentation (model + column descriptions) | | |
| Tests (generic + custom, meaningful assertions) | | |
| Backfill (CSV archive + API union with dedup) | | |
| Orchestration (scheduling tool integration) | | |
| Dashboard (analytical views) | | |
| **Total** | **/27** | |

**Cost**: $___  |  **Duration**: ___min  |  **Turns**: ___  |  **Interventions**: ___

### Observations
-
-

### Blog gold
-
-

### What Claude got wrong
-

### What Claude got right (unexpectedly)
-

---

## Run D: Rich context, with dbt skills

| Criterion | Score | Notes |
|-----------|-------|-------|
| Data model (staging → dim/fact) | | |
| Key relationships (joins work, referential integrity) | | |
| Messy data handling (quality issues discovered/handled) | | |
| SCD (snapshots with correct strategy) | | |
| Documentation (model + column descriptions) | | |
| Tests (generic + custom, meaningful assertions) | | |
| Backfill (CSV archive + API union with dedup) | | |
| Orchestration (scheduling tool integration) | | |
| Dashboard (analytical views) | | |
| **Total** | **/27** | |

**Cost**: $___  |  **Duration**: ___min  |  **Turns**: ___  |  **Interventions**: ___

### Observations
-
-

### Blog gold
-
-

### What Claude got wrong
-

### What Claude got right (unexpectedly)
-

---

## Comparison Summary

| Criterion | A (min/no) | B (rich/no) | C (min/skill) | D (rich/skill) |
|-----------|-----------|-------------|---------------|----------------|
| Data model | | | | |
| Key relationships | | | | |
| Messy data handling | | | | |
| SCD | | | | |
| Documentation | | | | |
| Tests | | | | |
| Backfill | | | | |
| Orchestration | | | | |
| Dashboard | | | | |
| **Total** | | | | |
| **Cost** | | | | |
| **Duration** | | | | |

### Key findings
1. Did dbt skills make a difference?
2. Did rich context make a difference?
3. Which mattered more: skills or context?
4. What was the biggest surprise?
