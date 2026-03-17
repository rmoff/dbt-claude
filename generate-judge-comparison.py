#!/usr/bin/env python3
"""Generate Guardian-style visualizations comparing judge models."""

import json
from collections import defaultdict
from pathlib import Path

import matplotlib.pyplot as plt
import matplotlib.colors as mcolors
import matplotlib.patches as mpatches
import numpy as np
import seaborn as sns

RUNS_DIR = Path(__file__).parent / "runs"

CRITERIA = [
    "data_model", "key_relationships", "messy_data", "scd_snapshots",
    "documentation", "testing", "backfill", "source_freshness", "incremental",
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

# Guardian palette
BG = "#ffffff"
TEXT = "#1a1a1a"
DARK_GREY = "#707070"
MID_GREY = "#bdbdbd"
LIGHT_GREY = "#f0f0f0"
GUARDIAN_RED = "#c70000"

JUDGE_COLORS = {
    "Opus":   "#052962",  # Guardian dark blue
    "Qwen":   "#c70000",  # Guardian red
    "Gemini": "#22874b",  # Guardian green
    "Sonnet": "#999999",  # Grey (fewer data points)
}

plt.rcParams.update({
    "font.family": "sans-serif",
    "font.sans-serif": ["Helvetica Neue", "Helvetica", "Arial", "sans-serif"],
})


def load_all_scores():
    """Load all non-contaminated judge JSON files."""
    data = []
    for judge_file in sorted(RUNS_DIR.rglob("judge*.json")):
        # Skip contaminated
        if "_contaminated" in str(judge_file):
            continue
        parts = judge_file.relative_to(RUNS_DIR).parts
        scenario, model, run = parts[0], parts[1], parts[2]
        fname = parts[3]

        if fname == "judge.json":
            judge = "Sonnet"
        elif fname == "judge-sonnet.json":
            judge = "Sonnet"
        elif "opus" in fname:
            judge = "Opus"
        elif "qwen" in fname:
            judge = "Qwen"
        elif "gemini" in fname:
            judge = "Gemini"
        else:
            continue

        with open(judge_file) as f:
            j = json.load(f)

        if j.get("total", 0) == 0:
            continue

        scores = {k: v["score"] for k, v in j["scores"].items()}
        data.append({
            "scenario": scenario, "model": model, "run": run,
            "judge": judge, "scores": scores, "total": j["total"],
        })
    return data


def guardian_header(fig, title, subtitle, rule_y=0.91):
    """Add Guardian-style title block with red rule."""
    fig.text(0.08, 0.98, title,
             fontsize=20, fontweight="bold", color=TEXT,
             ha="left", va="top")
    fig.text(0.08, 0.94, subtitle,
             fontsize=10, color=DARK_GREY, ha="left", va="top")
    fig.add_artist(plt.Line2D(
        [0.08, 0.92], [rule_y, rule_y],
        transform=fig.transFigure,
        color=GUARDIAN_RED, linewidth=2))


def add_legend(fig, handles, ncol=None):
    """Add a boxed legend anchored below the figure."""
    if ncol is None:
        ncol = len(handles)
    leg = fig.legend(
        handles=handles,
        loc="lower center", bbox_to_anchor=(0.50, -0.02),
        ncol=ncol, frameon=True, fontsize=9,
        handlelength=1.2, handletextpad=0.4, columnspacing=1.5,
        edgecolor=MID_GREY, facecolor=BG, borderpad=0.8,
    )
    leg.get_frame().set_linewidth(0.8)
    for text in leg.get_texts():
        text.set_color(DARK_GREY)


def render_criterion_heatmap(data):
    """Heatmap: judges (columns) x criteria (rows) for scenario D."""
    d_data = [d for d in data
              if d["scenario"] == "D-rich-with-skills"
              and d["model"] == "claude-opus-4-6"]

    judge_order = ["Opus", "Qwen", "Gemini"]
    judge_avgs = {}
    judge_ns = {}
    for judge in judge_order:
        entries = [d for d in d_data if d["judge"] == judge]
        if not entries:
            continue
        judge_ns[judge] = len(entries)
        judge_avgs[judge] = {}
        for c in CRITERIA:
            judge_avgs[judge][c] = np.mean([e["scores"][c] for e in entries])

    active_judges = [j for j in judge_order if j in judge_avgs]

    # Build matrix
    matrix = np.zeros((len(CRITERIA), len(active_judges)))
    for j_idx, judge in enumerate(active_judges):
        for c_idx, c in enumerate(CRITERIA):
            matrix[c_idx, j_idx] = judge_avgs[judge][c]

    fig, ax = plt.subplots(figsize=(7, 6.5))
    fig.patch.set_facecolor(BG)

    colors_list = ["#e8e0da", "#e8a87c", "#7bb894", "#1a7a6d"]
    cmap = mcolors.LinearSegmentedColormap.from_list("editorial", colors_list, N=256)

    sns.heatmap(
        matrix, ax=ax, cmap=cmap, vmin=0, vmax=3,
        annot=True, fmt=".1f",
        linewidths=2, linecolor=BG,
        annot_kws={"size": 12, "weight": "medium", "color": TEXT},
        cbar=False, square=False,
    )

    col_labels = [f"{j}\n(n={judge_ns[j]})" for j in active_judges]
    ax.set_xticklabels(col_labels, rotation=0, ha="center",
                       fontsize=10, color=TEXT)
    ax.xaxis.set_ticks_position("bottom")
    ax.tick_params(axis="x", bottom=False, pad=8)

    row_labels = [CRITERIA_LABELS[c] for c in CRITERIA]
    ax.set_yticklabels(row_labels, rotation=0, fontsize=10, color=TEXT)
    ax.tick_params(axis="y", left=False)

    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.set_xlabel("")
    ax.set_ylabel("")

    guardian_header(fig,
                    "Same project, three judges",
                    "Average criterion scores on Scenario D (rich prompt + skills)  |  "
                    "Claude Opus 4.6 subject  |  Score 0\u20133")

    plt.subplots_adjust(top=0.84, bottom=0.06, left=0.19, right=0.95)
    save(fig, "judge-comparison-heatmap")


def render_dot_strip(data):
    """Dot strip chart: each trial as a dot, grouped by criterion and coloured by judge."""
    d_data = [d for d in data
              if d["scenario"] == "D-rich-with-skills"
              and d["model"] == "claude-opus-4-6"]

    judge_order = ["Opus", "Qwen", "Gemini"]
    d_data = [d for d in d_data if d["judge"] in judge_order]
    active_judges = sorted(set(d["judge"] for d in d_data),
                           key=lambda j: judge_order.index(j))

    fig, ax = plt.subplots(figsize=(10, 7))
    fig.patch.set_facecolor(BG)

    y_positions = list(range(len(CRITERIA) - 1, -1, -1))

    for d in d_data:
        j_idx = active_judges.index(d["judge"])
        for c_idx, c in enumerate(CRITERIA):
            y = y_positions[c_idx]
            score = d["scores"][c]
            # Jitter within judge band
            jitter = (np.random.random() - 0.5) * 0.12
            x = score + (j_idx - len(active_judges) / 2) * 0.06 + jitter
            ax.scatter(x, y, c=JUDGE_COLORS[d["judge"]],
                       s=40, alpha=0.55, edgecolors="none", zorder=3)

    # Horizontal gridlines
    for y in y_positions:
        ax.axhline(y, color=LIGHT_GREY, linewidth=0.8, zorder=1)

    # Vertical score markers
    for score in range(4):
        ax.axvline(score, color=MID_GREY, linewidth=0.4, linestyle=":", zorder=1)

    ax.set_yticks(y_positions)
    ax.set_yticklabels([CRITERIA_LABELS[c] for c in CRITERIA],
                       fontsize=11, color=TEXT)
    ax.set_xticks([0, 1, 2, 3])
    ax.set_xticklabels(["0\nNot attempted", "1\nBasic", "2\nGood", "3\nExcellent"],
                       fontsize=9, color=DARK_GREY)
    ax.set_xlim(-0.4, 3.4)
    ax.set_ylim(-0.6, len(CRITERIA) - 0.4)

    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.tick_params(left=False, bottom=False)

    handles = [mpatches.Patch(color=JUDGE_COLORS[j], label=j) for j in active_judges]
    add_legend(fig, handles)

    guardian_header(fig,
                    "Where do judges agree \u2014 and where don\u2019t they?",
                    "Every trial plotted as a dot  |  "
                    "Scenario D, 3 runs  |  Colour = judge model")

    plt.subplots_adjust(top=0.84, bottom=0.12, left=0.18, right=0.95)
    save(fig, "judge-comparison-dots")


def render_run_ranking(data):
    """Slope chart showing how each judge ranks the three D runs."""
    d_data = [d for d in data
              if d["scenario"] == "D-rich-with-skills"
              and d["model"] == "claude-opus-4-6"]

    judge_order = ["Opus", "Qwen", "Gemini"]
    runs = ["run-1", "run-2", "run-3"]

    fig, ax = plt.subplots(figsize=(8, 5.5))
    fig.patch.set_facecolor(BG)

    # Compute average total per judge per run
    judge_run_avg = {}
    for judge in judge_order:
        entries = [d for d in d_data if d["judge"] == judge]
        if not entries:
            continue
        for run in runs:
            run_entries = [d for d in entries if d["run"] == run]
            if run_entries:
                judge_run_avg[(judge, run)] = np.mean([d["total"] for d in run_entries])

    x_pos = {r: i for i, r in enumerate(runs)}

    for judge in judge_order:
        xs = []
        ys = []
        for run in runs:
            key = (judge, run)
            if key in judge_run_avg:
                xs.append(x_pos[run])
                ys.append(judge_run_avg[key])

        if len(xs) < 2:
            continue

        ax.plot(xs, ys, color=JUDGE_COLORS[judge], linewidth=2.5,
                marker="o", markersize=8, markeredgecolor=BG, markeredgewidth=1.5,
                zorder=3, label=judge)

        # Label endpoints
        for x, y in zip(xs, ys):
            ax.annotate(f"{y:.1f}",
                        (x, y), textcoords="offset points",
                        xytext=(12, 0), fontsize=9, color=JUDGE_COLORS[judge],
                        fontweight="medium", va="center")

    # Horizontal gridlines
    for y in range(14, 26, 2):
        ax.axhline(y, color=LIGHT_GREY, linewidth=0.8, zorder=1)

    ax.set_xticks(range(len(runs)))
    ax.set_xticklabels(["Run 1", "Run 2", "Run 3"],
                       fontsize=12, color=TEXT, fontweight="medium")
    ax.set_ylabel("Total score (/27)", fontsize=10, color=DARK_GREY)
    ax.set_ylim(14, 25)
    ax.set_xlim(-0.3, 2.6)

    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.tick_params(left=False, bottom=False)

    handles = [mpatches.Patch(color=JUDGE_COLORS[j], label=j) for j in judge_order
               if any((j, r) in judge_run_avg for r in runs)]
    add_legend(fig, handles)

    guardian_header(fig,
                    "Judges agree on quality, not on ranking",
                    "Average total score per run  |  "
                    "Scenario D (rich prompt + skills)  |  "
                    "Opus and Qwen rank the runs in opposite order")

    plt.subplots_adjust(top=0.84, bottom=0.10, left=0.10, right=0.88)
    save(fig, "judge-comparison-slopes")


def render_consistency_bars(data):
    """Bar chart: intra-judge consistency (spread across trials on same project)."""
    d_data = [d for d in data
              if d["scenario"] == "D-rich-with-skills"
              and d["model"] == "claude-opus-4-6"]

    judge_order = ["Opus", "Gemini", "Qwen"]
    runs = ["run-1", "run-2", "run-3"]

    fig, axes = plt.subplots(1, 3, figsize=(13, 5.5), sharey=True)
    fig.patch.set_facecolor(BG)

    for ax_idx, judge in enumerate(judge_order):
        ax = axes[ax_idx]
        entries = [d for d in d_data if d["judge"] == judge]

        bar_data = []
        for run in runs:
            run_entries = [d for d in entries if d["run"] == run]
            totals = sorted([d["total"] for d in run_entries])
            bar_data.append(totals)

        x = np.arange(len(runs))
        width = 0.22
        all_totals = []

        for i, run in enumerate(runs):
            totals = bar_data[i]
            all_totals.extend(totals)
            n = len(totals)
            for j, t in enumerate(totals):
                offset = (j - (n - 1) / 2) * width
                ax.bar(i + offset, t, width * 0.85,
                       color=JUDGE_COLORS[judge],
                       alpha=min(0.4 + 0.6 * j / max(n - 1, 1), 1.0),
                       edgecolor=BG, linewidth=0.5, zorder=3)
                ax.text(i + offset, t + 0.3, f"{int(t)}",
                        ha="center", va="bottom", fontsize=8,
                        color=DARK_GREY)

            spread = max(totals) - min(totals)
            ax.annotate(f"\u0394{spread}",
                        (i, max(totals) + 1.2),
                        ha="center", fontsize=7.5, color=JUDGE_COLORS[judge],
                        fontweight="medium")

        # Overall SD in panel title
        sd = np.std(all_totals)

        ax.set_xticks(x)
        ax.set_xticklabels(["Run 1", "Run 2", "Run 3"],
                           fontsize=10, color=TEXT)
        ax.set_ylim(14, 27)
        ax.set_title(f"{judge}  (sd={sd:.1f})", fontsize=13, fontweight="bold",
                     color=JUDGE_COLORS[judge], pad=10)

        for spine in ax.spines.values():
            spine.set_visible(False)
        ax.tick_params(left=False, bottom=False)

        # Light gridlines
        for y in range(15, 30, 5):
            ax.axhline(y, color=LIGHT_GREY, linewidth=0.6, zorder=1)

    axes[0].set_ylabel("Total score (/27)", fontsize=9, color=DARK_GREY)

    guardian_header(fig,
                    "Opus is the most consistent judge",
                    "Three independent trials on each of three runs  |  "
                    "\u0394 = spread (max \u2212 min)  |  "
                    "sd = standard deviation across all trials")

    plt.subplots_adjust(top=0.80, bottom=0.10, left=0.06, right=0.97, wspace=0.08)
    save(fig, "judge-comparison-consistency")


def render_gemini_vs_sonnet(data):
    """Paired lollipop chart: Gemini vs Sonnet across all scenarios."""
    # Find paired entries
    by_key = defaultdict(dict)
    for d in data:
        key = (d["scenario"], d["model"], d["run"])
        if d["judge"] == "Sonnet":
            by_key[key]["Sonnet"] = d
        elif d["judge"] == "Gemini":
            by_key[key]["Gemini"] = d

    pairs = [(k, v) for k, v in sorted(by_key.items())
             if "Sonnet" in v and "Gemini" in v
             and v["Sonnet"]["total"] > 0 and v["Gemini"]["total"] > 0]

    fig, ax = plt.subplots(figsize=(9, 6))
    fig.patch.set_facecolor(BG)

    model_short = {
        "claude-opus-4-6": "Opus",
        "claude-sonnet-4-6": "Son 4.6",
        "claude-sonnet-4-5": "Son 4.5",
    }
    scenario_short = {
        "A-minimal-no-skills": "A",
        "B-rich-no-skills": "B",
        "C-minimal-with-skills": "C",
        "D-rich-with-skills": "D",
    }

    labels = []
    for i, (key, judges) in enumerate(pairs):
        scen = scenario_short.get(key[0], key[0][:1])
        mod = model_short.get(key[1], key[1])
        labels.append(f"{scen} / {mod}")

    y = np.arange(len(pairs))

    for i, (key, judges) in enumerate(pairs):
        s_total = judges["Sonnet"]["total"]
        g_total = judges["Gemini"]["total"]
        low, high = min(s_total, g_total), max(s_total, g_total)

        # Connecting line
        ax.plot([s_total, g_total], [i, i],
                color=MID_GREY, linewidth=1.5, zorder=2)

        # Dots
        ax.scatter(s_total, i, color=JUDGE_COLORS["Sonnet"],
                   s=70, zorder=4, edgecolors=BG, linewidths=1)
        ax.scatter(g_total, i, color=JUDGE_COLORS["Gemini"],
                   s=70, zorder=4, edgecolors=BG, linewidths=1)

        # Delta label
        delta = g_total - s_total
        if delta != 0:
            ax.text(high + 0.5, i, f"+{delta:.0f}" if delta > 0 else f"{delta:.0f}",
                    fontsize=8, color=JUDGE_COLORS["Gemini"] if delta > 0 else JUDGE_COLORS["Sonnet"],
                    va="center", fontweight="medium")

    ax.set_yticks(y)
    ax.set_yticklabels(labels, fontsize=10, color=TEXT)
    ax.set_xlabel("Total score (/27)", fontsize=10, color=DARK_GREY)
    ax.set_xlim(4, 28)
    ax.invert_yaxis()

    # Gridlines
    for x in range(5, 30, 5):
        ax.axvline(x, color=LIGHT_GREY, linewidth=0.6, zorder=1)

    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.tick_params(left=False, bottom=False)

    handles = [
        mpatches.Patch(color=JUDGE_COLORS["Sonnet"], label="Sonnet (judge)"),
        mpatches.Patch(color=JUDGE_COLORS["Gemini"], label="Gemini (judge)"),
    ]
    add_legend(fig, handles)

    guardian_header(fig,
                    "Gemini scores higher than Sonnet on 9 of 11 projects",
                    "Paired comparison across scenarios A\u2013D  |  "
                    "Average gap: +2.4 points  |  "
                    "Biggest gaps on rich-prompt scenarios")

    plt.subplots_adjust(top=0.84, bottom=0.10, left=0.14, right=0.92)
    save(fig, "judge-comparison-gemini-vs-sonnet")


def save(fig, name):
    out_dir = Path(__file__).parent
    fig.savefig(out_dir / f"{name}.webp", dpi=300, facecolor=BG,
                bbox_inches="tight", pad_inches=0.3, format="webp")
    fig.savefig(out_dir / f"{name}.svg", facecolor=BG,
                bbox_inches="tight", pad_inches=0.3, format="svg")
    print(f"Saved {name}.webp and {name}.svg")
    plt.close(fig)


def render_self_eval_bias(data):
    """Grouped bar chart: Opus vs Gemini vs Qwen per criterion on D-scenario."""
    d_data = [d for d in data
              if d["scenario"] == "D-rich-with-skills"
              and d["model"] == "claude-opus-4-6"]

    judges = ["Opus", "Gemini", "Qwen"]
    judge_avgs = {}
    judge_totals = {}
    for judge in judges:
        entries = [d for d in d_data if d["judge"] == judge]
        judge_avgs[judge] = {c: np.mean([e["scores"][c] for e in entries]) for c in CRITERIA}
        judge_totals[judge] = np.mean([e["total"] for e in entries])

    fig, ax = plt.subplots(figsize=(10, 5.5))
    fig.patch.set_facecolor(BG)

    y = np.arange(len(CRITERIA))
    n_judges = len(judges)
    bar_h = 0.25

    for j_idx, judge in enumerate(judges):
        offset = (j_idx - (n_judges - 1) / 2) * bar_h
        vals = [judge_avgs[judge][c] for c in CRITERIA]
        bars = ax.barh(y + offset, vals, bar_h * 0.9,
                       color=JUDGE_COLORS[judge], alpha=0.85,
                       edgecolor=BG, linewidth=0.5, zorder=3)
        for bar, val in zip(bars, vals):
            ax.text(val + 0.04, bar.get_y() + bar.get_height() / 2,
                    f"{val:.1f}", va="center", fontsize=8,
                    color=JUDGE_COLORS[judge], fontweight="medium")

    ax.set_yticks(y)
    ax.set_yticklabels([CRITERIA_LABELS[c] for c in CRITERIA],
                       fontsize=10, color=TEXT)
    ax.set_xlim(0, 3.5)
    ax.set_xticks([0, 1, 2, 3])
    ax.set_xticklabels(["0", "1", "2", "3"], fontsize=9, color=DARK_GREY)
    ax.invert_yaxis()

    for x in [1, 2, 3]:
        ax.axvline(x, color=LIGHT_GREY, linewidth=0.6, zorder=1)

    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.tick_params(left=False, bottom=False)

    ax.set_xlabel("Average score (0\u20133)", fontsize=9, color=DARK_GREY, labelpad=6)

    handles = [
        mpatches.Patch(color=JUDGE_COLORS[j], alpha=0.85,
                       label=f"{j} (avg {judge_totals[j]:.1f}/27)")
        for j in judges
    ]
    add_legend(fig, handles)

    opus_avg = judge_totals["Opus"]
    ext_avg = np.mean([judge_totals["Gemini"], judge_totals["Qwen"]])
    guardian_header(fig,
                    "Claude judges are stricter on Claude\u2019s own work",
                    f"Scenario D, all runs  |  "
                    f"Opus averages {opus_avg:.1f}/27 vs "
                    f"Gemini {judge_totals['Gemini']:.1f} and Qwen {judge_totals['Qwen']:.1f}  |  "
                    "No evidence of self-favouring bias")

    plt.subplots_adjust(top=0.84, bottom=0.12, left=0.18, right=0.92)
    save(fig, "judge-comparison-self-eval")


if __name__ == "__main__":
    data = load_all_scores()
    print(f"Loaded {len(data)} judgements")

    render_criterion_heatmap(data)
    render_dot_strip(data)
    render_run_ranking(data)
    render_consistency_bars(data)
    # render_gemini_vs_sonnet(data)  # Sonnet excluded from judge comparison
    render_self_eval_bias(data)

    print("\nDone. All charts saved.")
