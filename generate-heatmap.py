#!/usr/bin/env python3
"""Generate a polished heatmap of clean eval scores by scenario and model."""

import json
import os
import re
from collections import defaultdict
from pathlib import Path

import matplotlib.pyplot as plt
import matplotlib.colors as mcolors
import numpy as np
import pandas as pd
import seaborn as sns

RUNS_DIR = Path(__file__).parent / "runs"
JUDGE_FILE = "judge-gemini-2.5-pro.json"

CRITERIA = [
    "data_model",
    "key_relationships",
    "messy_data",
    "scd_snapshots",
    "documentation",
    "testing",
    "backfill",
    "source_freshness",
    "incremental",
]

CRITERIA_LABELS = {
    "data_model": "Data Model",
    "key_relationships": "Key Relationships",
    "messy_data": "Messy Data",
    "scd_snapshots": "SCD Snapshots",
    "documentation": "Documentation",
    "testing": "Testing",
    "backfill": "Backfill",
    "source_freshness": "Source Freshness",
    "incremental": "Incremental",
}

MODEL_SHORT = {
    "claude-opus-4-6": "Opus",
    "claude-sonnet-4-6": "Sonnet 4.6",
    "claude-sonnet-4-5": "Sonnet 4.5",
}

SCENARIO_SHORT = {
    "A-minimal-no-skills": "A",
    "B-rich-no-skills": "B",
    "C-minimal-with-skills": "C",
    "D-rich-with-skills": "D",
    "E-minimal-with-plugin": "E",
    "F-rich-with-plugin": "F",
}


def load_scores():
    """Load all judge scores, excluding contaminated and 0/27 duds."""
    # key: (scenario, model) -> list of score dicts
    data = defaultdict(list)

    for scenario_dir in sorted(RUNS_DIR.iterdir()):
        if not scenario_dir.is_dir() or scenario_dir.name.startswith("_"):
            continue
        scenario = scenario_dir.name
        if scenario not in SCENARIO_SHORT:
            continue

        for model_dir in sorted(scenario_dir.iterdir()):
            if not model_dir.is_dir():
                continue
            model = model_dir.name

            for run_dir in sorted(model_dir.iterdir()):
                judge_file = run_dir / JUDGE_FILE
                if not judge_file.exists():
                    continue

                with open(judge_file) as f:
                    judge = json.load(f)

                # Skip 0/27 duds
                if judge.get("total", 0) == 0:
                    continue

                scores = {}
                for criterion in CRITERIA:
                    scores[criterion] = judge["scores"][criterion]["score"]
                data[(scenario, model)].append(scores)

    return data


def build_dataframe(data, scenario_order=None):
    """Average multiple runs and build a DataFrame for the heatmap."""
    rows = []
    columns = []

    # Sort by scenario letter, then model
    model_order = ["claude-opus-4-6", "claude-sonnet-4-6", "claude-sonnet-4-5"]

    if scenario_order is None:
        scenario_order = sorted(SCENARIO_SHORT.keys())

    for scenario in scenario_order:
        for model in model_order:
            key = (scenario, model)
            if key not in data:
                continue

            runs = data[key]
            avg_scores = {}
            for criterion in CRITERIA:
                avg_scores[criterion] = np.mean([r[criterion] for r in runs])

            col_label = f"{MODEL_SHORT[model]}"
            columns.append((SCENARIO_SHORT[scenario], col_label, len(runs)))
            rows.append(avg_scores)

    # Build DataFrame: rows = criteria, columns = scenario/model combos
    df = pd.DataFrame(rows, columns=CRITERIA).T
    df.index = [CRITERIA_LABELS[c] for c in CRITERIA]
    return df, columns


def render_heatmap(df, columns, suffix=""):
    """Render a Guardian-style editorial heatmap."""
    n_cols = len(columns)
    fig_width = max(13, n_cols * 0.95 + 2.5)
    fig_height = 7

    # Guardian-style: white background, restrained palette, strong typography
    bg_color = "#ffffff"
    text_color = "#333333"
    light_grey = "#f6f6f6"
    mid_grey = "#dcdcdc"
    dark_grey = "#707070"

    plt.rcParams.update({
        "font.family": "sans-serif",
        "font.sans-serif": ["Helvetica Neue", "Helvetica", "Arial", "sans-serif"],
    })

    fig, ax = plt.subplots(figsize=(fig_width, fig_height))
    fig.patch.set_facecolor(bg_color)

    # Editorial colormap: muted, not garish
    # Warm grey (0) -> dusty peach (1) -> sage (2) -> teal (3)
    colors_list = ["#e8e0da", "#e8a87c", "#7bb894", "#1a7a6d"]
    cmap = mcolors.LinearSegmentedColormap.from_list("editorial", colors_list, N=256)

    # Draw heatmap - thin white lines to separate cells cleanly
    sns.heatmap(
        df,
        ax=ax,
        cmap=cmap,
        vmin=0,
        vmax=3,
        annot=True,
        fmt=".1f",
        linewidths=1.5,
        linecolor=bg_color,
        annot_kws={"size": 10, "weight": "medium", "color": text_color},
        cbar=False,
        square=False,
    )

    # X-axis: model labels at the bottom
    model_labels = [f"{c[1]}  (n={c[2]})" for c in columns]
    ax.set_xticklabels(model_labels, rotation=0, ha="center",
                       fontsize=8, color=dark_grey)
    ax.xaxis.set_ticks_position("bottom")
    ax.tick_params(axis="x", bottom=False, pad=4)

    # Y-axis: criterion labels
    ax.set_yticklabels(ax.get_yticklabels(), rotation=0,
                       fontsize=10, color=text_color)
    ax.tick_params(axis="y", left=False)

    # Compute scenario groups
    scenario_groups = []
    current_scenario = None
    start = 0
    for i, (scenario, model, n) in enumerate(columns):
        if scenario != current_scenario:
            if current_scenario is not None:
                scenario_groups.append((current_scenario, start, i - 1))
            current_scenario = scenario
            start = i
    if current_scenario is not None:
        scenario_groups.append((current_scenario, start, len(columns) - 1))

    scenario_descriptions = {
        "A": "Minimal prompt\nno tools",
        "B": "Rich prompt\nno tools",
        "C": "Minimal prompt\ndbt / analytics-engineering\nskill only",
        "D": "Rich prompt\ndbt / analytics-engineering\nskill only",
        "E": "Minimal prompt\nFull dbt-agent-skills\nplugin",
        "F": "Rich prompt\nFull dbt-agent-skills\nplugin",
    }

    # Position headers using axes-fraction transform (x=data, y=axes fraction)
    # y=1.0 is the axes top edge. We need to place elements between the axes top
    # and the red rule. Calculate where the rule sits in axes-fraction coords.
    axes_bottom = 0.08
    axes_top = 0.79
    rule_y_fig = 0.895
    axes_height = axes_top - axes_bottom
    rule_y_ax = 1.0 + (rule_y_fig - axes_top) / axes_height  # ~1.148

    # Layout: rule -> small gap -> letter -> small gap -> description -> small gap -> heatmap
    letter_y = rule_y_ax - 0.02   # just below the rule
    desc_y = letter_y - 0.04      # just below the letter

    trans = ax.get_xaxis_transform()  # x=data, y=axes fraction

    for scenario, s, e in scenario_groups:
        mid = (s + e) / 2 + 0.5
        # Scenario letter - bold, large
        ax.text(mid, letter_y, scenario,
                ha="center", va="top", fontsize=13,
                color=text_color, fontweight="bold",
                transform=trans, clip_on=False)
        # Description - smaller, lighter, tight below the letter
        ax.text(mid, desc_y, scenario_descriptions.get(scenario, ""),
                ha="center", va="top", fontsize=6.5,
                color=dark_grey, linespacing=1.3,
                transform=trans, clip_on=False)

        # Vertical separator between scenario groups (except before the first)
        if s > 0:
            # From bottom of heatmap to the red rule
            ax.plot([s, s], [0, rule_y_ax], color=mid_grey, linewidth=1.2,
                    clip_on=False, transform=trans)

    # Title block - Guardian style: bold headline + lighter subtitle + red rule
    fig.text(0.06, 0.97,
             "How much does the prompt matter?",
             fontsize=20, fontweight="bold", color=text_color,
             ha="left", va="top", transform=fig.transFigure)
    fig.text(0.06, 0.93,
             "LLM-as-judge scores (0\u20133) across nine dbt criteria  |  "
             "Judged by Gemini 2.5 Pro  |  Contaminated runs excluded",
             fontsize=10, color=dark_grey,
             ha="left", va="top", transform=fig.transFigure)

    # Thin red rule under subtitle
    fig.add_artist(plt.Line2D([0.06, 0.94], [0.895, 0.895],
                              transform=fig.transFigure,
                              color="#c70000", linewidth=2))

    # Legend - inline key at bottom right
    legend_y = -0.02
    legend_x_start = 0.55
    key_labels = ["0  Not attempted", "1  Basic", "2  Good", "3  Excellent"]
    key_colors = [colors_list[0], colors_list[1], colors_list[2], colors_list[3]]
    for i, (label, color) in enumerate(zip(key_labels, key_colors)):
        x = legend_x_start + i * 0.12
        fig.patches.append(plt.Rectangle(
            (x, legend_y), 0.012, 0.015,
            facecolor=color, edgecolor=mid_grey, linewidth=0.5,
            transform=fig.transFigure, clip_on=False))
        fig.text(x + 0.016, legend_y + 0.007, label,
                 fontsize=7.5, color=dark_grey, va="center",
                 transform=fig.transFigure)

    ax.set_xlabel("")
    ax.set_ylabel("")
    ax.set_facecolor(bg_color)

    # Remove all spines
    for spine in ax.spines.values():
        spine.set_visible(False)

    plt.subplots_adjust(top=0.79, bottom=0.08, left=0.12, right=0.97)

    # Save outputs
    out_dir = Path(__file__).parent
    name = f"score-heatmap{suffix}"
    fig.savefig(out_dir / f"{name}.png", dpi=300, facecolor=bg_color,
                bbox_inches="tight", pad_inches=0.3)
    fig.savefig(out_dir / f"{name}.webp", dpi=300, facecolor=bg_color,
                bbox_inches="tight", pad_inches=0.3, format="webp")
    print(f"Saved {name}.png and {name}.webp")
    plt.close()


def print_scores_table(data):
    """Print a markdown table of scores for the report."""
    model_order = ["claude-opus-4-6", "claude-sonnet-4-6", "claude-sonnet-4-5"]

    print("\n## Scores by Scenario, Model, and Criterion\n")

    for scenario in sorted(SCENARIO_SHORT.keys()):
        scenario_short = SCENARIO_SHORT[scenario]
        print(f"\n### Scenario {scenario_short}: {scenario}")
        print()

        # Find which models have data for this scenario
        active_models = [m for m in model_order if (scenario, m) in data]
        if not active_models:
            continue

        header = "| Criterion | " + " | ".join(MODEL_SHORT[m] for m in active_models) + " |"
        sep = "|---|" + "|".join("---:" for _ in active_models) + "|"
        print(header)
        print(sep)

        totals = {m: 0.0 for m in active_models}
        for criterion in CRITERIA:
            row = f"| {CRITERIA_LABELS[criterion]} |"
            for model in active_models:
                runs = data[(scenario, model)]
                avg = np.mean([r[criterion] for r in runs])
                totals[model] += avg
                if len(runs) > 1 and avg != int(avg):
                    row += f" {avg:.1f} |"
                else:
                    row += f" {int(avg)} |"
            print(row)

        total_row = "| **Total** |"
        for model in active_models:
            t = totals[model]
            n = len(data[(scenario, model)])
            if n > 1 and t != int(t):
                total_row += f" **{t:.1f}/27** |"
            else:
                total_row += f" **{int(t)}/27** |"
        print(total_row)
        print(f"\n_Runs per model: {', '.join(f'{MODEL_SHORT[m]}={len(data[(scenario, m)])}' for m in active_models)}_")


if __name__ == "__main__":
    data = load_scores()
    print(f"Loaded {sum(len(v) for v in data.values())} runs across {len(data)} scenario/model combos")

    # Version 1: A B C D E F (by tooling progression)
    df, columns = build_dataframe(data)
    render_heatmap(df, columns)

    # Version 2: A C E, B D F (minimal vs rich prompt)
    by_prompt = [
        "A-minimal-no-skills", "C-minimal-with-skills", "E-minimal-with-plugin",
        "B-rich-no-skills", "D-rich-with-skills", "F-rich-with-plugin",
    ]
    df2, columns2 = build_dataframe(data, scenario_order=by_prompt)
    render_heatmap(df2, columns2, suffix="-by-prompt")

    print_scores_table(data)
