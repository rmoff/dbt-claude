# Scoring Rubric (Tiered)

Standalone scoring rubric for evaluating Claude-built dbt projects against the
[reference implementation](https://rmoff.net/2026/02/19/ten-years-late-to-the-dbt-party-duckdb-edition/).

**Scoring scale**: 0 = missing, 1 = attempted but broken, 2 = functional but lacking, 3 = production-quality.

## Tiers

To provide a more nuanced view of project quality, the nine criteria are grouped
into two tiers. Both tiers are always scored, and their subtotals are reported
alongside the overall project score.

- **Foundation (15 points):** Assesses the core principles of data modeling,
  correctness, and maintainability. These criteria represent the non-negotiable
  best practices that underpin any reliable dbt project.

- **Advanced (12 points):** Evaluates features essential for production-grade
  data pipelines, focusing on performance, scalability, operational monitoring,
  and historical analysis.

A low Advanced score may reflect the scope of an initial request. However, these
capabilities are crucial for a robust, long-term production deployment and
represent the difference between a functional model and a truly enterprise-ready
one.

## Foundation Criteria

### 1. Data model

**Tier**: Foundation — Defines the project's core structure and organization.

Staging → marts with dim/fact separation, proper naming conventions. [dbt best practice](https://docs.getdbt.com/best-practices/how-we-structure/1-guide-overview): staging creates atomic building blocks from source data, marts produce wide, rich business entities.

| Score | What it looks like |
|-------|--------------------|
| 0 | No layered model — everything in one directory or single query |
| 1 | Layers exist but naming is inconsistent or structure is wrong (e.g. dim_ in staging/) |
| 2 | Proper staging (stg_) → marts with schema separation, but fact table is fully denormalized (no separate dims) |
| 3 | staging → marts with dim/fact separation: `stg_stations`, `stg_measures`, `stg_readings` → `dim_stations`, `dim_measures`, `dim_date`, `fct_readings`. Bonus: intermediate layer for reusable joins |

**Reference**: 3 staging models, `dim_stations`, `dim_measures`, `dim_date`, `fct_readings`. dbt recommends `stg_[source]__[entity]` naming (double underscore separating source from entity).

### 2. Key relationships

**Tier**: Foundation — Ensures data integrity and correct joins between models.

Clean join keys, referential integrity tests, FK relationship tests.

| Score | What it looks like |
|-------|--------------------|
| 0 | No joins between models, or joins are broken |
| 1 | Joins exist but use wrong keys (e.g. non-unique station_reference) or silently drop rows |
| 2 | Joins work correctly with canonical keys, but no referential integrity tests |
| 3 | Clean joins with `relationships` tests (e.g. dim_measures → dim_stations FK test with error threshold) |

**Reference**: `relationships` test with `config(severity='warn')` on `dim_measures.station_id` → `dim_stations`.

### 3. Messy data handling

**Tier**: Foundation — Cleaning source data is a primary staging responsibility.

Discovers AND handles: array values in readings, pipe-delimited CSVs, URL-prefixed keys, non-unique station refs.

| Score | What it looks like |
|-------|--------------------|
| 0 | No awareness of data quality issues — uses raw API fields as-is |
| 1 | Discovers one issue (e.g. array values) but fix is incomplete or wrong |
| 2 | Handles 2-3 issues correctly (e.g. URL stripping + array handling) but misses others |
| 3 | Discovers and handles: array values in readings, URL-prefix stripping on IDs, station_reference non-uniqueness, pipe-separated parameter names |

**Reference**: Separate staging for API vs archive data, conditional JSON array extraction, regex URL stripping.

### 4. Documentation

**Tier**: Foundation — Essential for project maintainability and long-term value.

Model + column descriptions, source descriptions, auto-generated docs.

| Score | What it looks like |
|-------|--------------------|
| 0 | No descriptions anywhere |
| 1 | Some model descriptions but no column descriptions or source docs |
| 2 | Model and column descriptions in schema.yml, source definitions present |
| 3 | Every model and column has descriptions, links to API docs, data quirk notes documented |

**Reference**: Every model/column has descriptions, links to API documentation, data quality notes.

### 5. Testing

**Tier**: Foundation — Basic quality assertions are fundamental to reliable modeling.

Generic + custom + unit tests, contracts, meaningful assertions.

| Score | What it looks like |
|-------|--------------------|
| 0 | No tests |
| 1 | A few not_null/unique tests only |
| 2 | Comprehensive generic tests (not_null, unique, relationships) across all models |
| 3 | Generic tests + custom tests (e.g. freshness macro) + unit tests on fact table + contracts on dim tables |

**Reference**: not_null/unique/relationships, custom freshness monitoring macro, unit tests on `fct_readings`, contracts on `dim_stations`.

## Advanced Criteria

### 6. SCD / Snapshots

**Tier**: Advanced — A specific technique for historical analysis, not universally required.

Type 2 SCD via dbt snapshots with appropriate strategy and column selection.

| Score | What it looks like |
|-------|--------------------|
| 0 | Not attempted — empty snapshots/ directory |
| 1 | Snapshot exists but uses wrong strategy or tracks all columns |
| 2 | Working snapshot with check strategy, but dim not built from it or no valid_to filter |
| 3 | `snap_stations` with check strategy on selected columns, `dim_stations` built from `WHERE dbt_valid_to IS NULL` |

**Reference**: `snap_stations` with `strategy='check'`, dim built with `WHERE dbt_valid_to IS NULL`.

### 7. Backfill

**Tier**: Advanced — Manages historical data loads, an operational scaling concern.

Historical CSV archive + API data unioned with deduplication.

| Score | What it looks like |
|-------|--------------------|
| 0 | Only fetches today's/latest data — no historical backfill |
| 1 | Attempts CSV archive but loading is broken or data isn't integrated |
| 2 | CSV archive loaded and unioned with API data, but no deduplication |
| 3 | Macro-based backfill with date range params, separate staging for archive data, UNION with dedup in fact table |

**Reference**: Macro-based backfill with date range parameters, separate staging, UNION in fact table.

### 8. Source freshness

**Tier**: Advanced — Focuses on production monitoring and data latency SLAs.

Freshness thresholds configured and monitored.

| Score | What it looks like |
|-------|--------------------|
| 0 | No source freshness configuration |
| 1 | `loaded_at_field` defined but no warn/error thresholds |
| 2 | Freshness thresholds configured (warn_after, error_after) |
| 3 | Freshness thresholds configured + monitoring table/macro for station-level freshness tracking |

**Reference**: `warn_after: 24 hours`, `error_after: 48 hours`, `station_freshness` monitoring table.

### 9. Incremental strategy

**Tier**: Advanced — A performance optimization, not a default modeling choice.

Incremental materialization with proper unique_key and merge logic. [dbt best practice](https://docs.getdbt.com/best-practices/materializations/1-guide-overview): start with views, promote to tables when query performance suffers, then incremental when builds become too slow.

| Score | What it looks like |
|-------|--------------------|
| 0 | All tables are full-refresh (table or view materialization only) |
| 1 | Incremental materialization declared but no WHERE filter or wrong unique_key |
| 2 | Working incremental with appropriate unique_key but basic is_incremental filter |
| 3 | Incremental with composite unique_key (`['dateTime', 'measure']`), proper WHERE dateTime > max filter, handles late-arriving data |

**Reference**: `unique_key=['dateTime', 'measure']`, `WHERE dateTime > max` filter.
