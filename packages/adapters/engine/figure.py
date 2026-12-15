#!/usr/bin/env python3
"""
Research Desk · 期刊级图表引擎
============================================================================

功能四的另一半：**按期刊规格出图**。

## 为什么是一个固定脚本，而不是"让模型写 Python"

模型写 python 出图有三个无法回避的问题：

1. **不可复现**：同一份数据两次生成可能得到不同代码，图不一致。
2. **规格会丢**：Nature 要求图内文字 Arial 5–7pt、单栏 89mm、
   PDF 里字体必须可编辑。模型每次都会漏掉其中几条。
3. **安全边界**：让模型生成任意 python 再执行，等于把沙箱打开。

所以这里的做法是：**模型只决定"画什么类型的图、用哪些列"**，
而这个脚本负责"怎么画成合规的图"。规格写在代码里，不靠每次提醒。

## 支持的图型

每种图型对应学术论文里最常见的一类"证据形态"：

   line       —— 趋势 / 随时间或参数变化
   scatter    —— 相关性 / 分组对比
   bar        —— 类别比较（含误差棒）
   hist       —— 分布
   box        —— 分组分布
   heatmap    —— 矩阵 / 二维关系
   radar      —— 多维评价（谨慎使用，视觉上容易误导）

## 输入协议

stdin 收一个 JSON：

    {
      "chart": "line",
      "data": {"x": [...], "y": [...], "series": {"A": [...], "B": [...]}},
      "labels": {"x": "...", "y": "...", "title": "..."},
      "journal": "nature",
      "output": "/abs/path/figure.pdf",
      "width_mm": null,
      "options": {"logy": false, "grid": true}
    }

stdout 只输出末尾一行 JSON（其余是日志），
这与 sciwork 的引擎协议一致：调用方解析末行，不用管中间的噪声。

## 为什么 stdout 最后一行的约定很重要

matplotlib 会往 stdout 打各种警告（字体缺失、后端选择）。
如果调用方按整体 JSON 解析，一条 warning 就会让整次调用失败。
"末行是结果"把噪声和结果分开，且不要求把 stderr 重定向——
这在跨平台子进程调用里少了一半的坑。
"""

from __future__ import annotations

import json
import math
import os
import sys
import traceback
from typing import Any

# 必须在 import pyplot 之前设定后端，否则在无显示环境下会崩
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.ticker import MaxNLocator  # noqa: E402

MM_PER_INCH = 25.4


# ---------------------------------------------------------------------------
# 期刊规格
# ---------------------------------------------------------------------------
#
# 这些数值来自各刊的官方作者指南（sciwork 的期刊档案整理）。
# 只保留"出图必须遵守"的几项：宽度、字号范围、DPI、字体族、PDF 字体嵌入。
#
# 刻意不做的：不追求覆盖所有期刊。给几个常见刊 + 一个安全默认，
# 并明确告知"用前核对目标刊最新要求"——比假装权威更有用。

JOURNALS: dict[str, dict[str, Any]] = {
    "nature": {
        "single_mm": 89, "double_mm": 183, "max_height_mm": 247,
        "min_font_pt": 5, "max_font_pt": 7, "label_pt": 8,
        "font_family": "sans-serif", "dpi": 300, "color_mode": "rgb",
        "note": "文字必须无衬线，5–7pt；分图标签 8pt 粗体小写；PDF 需嵌入字体（fonttype 42）。",
    },
    "science": {
        "single_mm": 55, "double_mm": 120, "max_height_mm": 235,
        "min_font_pt": 5, "max_font_pt": 8, "label_pt": 8,
        "font_family": "sans-serif", "dpi": 300, "color_mode": "rgb",
        "note": "Science 栏宽比 Nature 窄，单栏 55mm；注意不要用小于 5pt 的字。",
    },
    "cell": {
        "single_mm": 85, "double_mm": 178, "max_height_mm": 234,
        "min_font_pt": 6, "max_font_pt": 8, "label_pt": 8,
        "font_family": "sans-serif", "dpi": 300, "color_mode": "rgb",
        "note": "Cell 字号下限是 6pt，比 Nature 严。",
    },
    "ieee-trans": {
        "single_mm": 88, "double_mm": 181, "max_height_mm": 235,
        "min_font_pt": 8, "max_font_pt": 10, "label_pt": 9,
        "font_family": "serif", "dpi": 600, "color_mode": "rgb",
        "note": "IEEE 期刊常用 Times 系衬线体，字号 8–10pt，线条图 600dpi。",
    },
    "plos-one": {
        "single_mm": 83, "double_mm": 173, "max_height_mm": 233,
        "min_font_pt": 8, "max_font_pt": 12, "label_pt": 9,
        "font_family": "sans-serif", "dpi": 300, "color_mode": "rgb",
        "note": "PLOS 要求字号 8–12pt，比多数刊宽松。",
    },
    "mdpi": {
        "single_mm": 85, "double_mm": 174, "max_height_mm": 234,
        "min_font_pt": 8, "max_font_pt": 10, "label_pt": 9,
        "font_family": "sans-serif", "dpi": 300, "color_mode": "rgb",
        "note": "MDPI 字号 8–10pt。",
    },
    "chinese-core-journal": {
        "single_mm": 80, "double_mm": 170, "max_height_mm": 230,
        "min_font_pt": 7, "max_font_pt": 9, "label_pt": 8,
        "font_family": "sans-serif", "dpi": 600, "color_mode": "rgb",
        "note": "中文核心期刊（GB/T 7714 体系）通常要求图中文字 7pt 以上、宋体或黑体。",
    },
    # 安全默认：不确定目标刊时用这个，不会因为太窄或字太小而被打回
    "generic": {
        "single_mm": 85, "double_mm": 170, "max_height_mm": 240,
        "min_font_pt": 7, "max_font_pt": 9, "label_pt": 8,
        "font_family": "sans-serif", "dpi": 300, "color_mode": "rgb",
        "note": "通用默认值；投稿前请核对目标刊的最新作者指南。",
    },
}


def configure_style(spec: dict[str, Any], font_size: float, pdf_safe: bool) -> None:
    """把期刊规格落到 matplotlib 的 rcParams 上。"""
    plt.rcParams.update({
        "font.family": spec["font_family"],
        # 中文字重问题：很多环境下默认字体没有中文字形，会变成方框。
        # 这里给一组常见回退，让中文图不至于全变豆腐块。
        "font.sans-serif": ["Arial", "Helvetica", "DejaVu Sans",
                            "Microsoft YaHei", "SimHei", "Noto Sans CJK SC"],
        "font.serif": ["Times New Roman", "Times", "DejaVu Serif", "SimSun"],
        "font.size": font_size,
        "axes.labelsize": font_size,
        "axes.titlesize": font_size + 1,
        "xtick.labelsize": font_size - 0.5,
        "ytick.labelsize": font_size - 0.5,
        "legend.fontsize": font_size - 0.5,
        "axes.linewidth": 0.8,
        "xtick.direction": "in",
        "ytick.direction": "in",
        "xtick.major.width": 0.8,
        "ytick.major.width": 0.8,
        "figure.dpi": 100,
        "savefig.dpi": spec["dpi"],
        # 这条是 Nature 明确要求的：PDF 里字体必须可编辑（TrueType 42）
        "pdf.fonttype": 42 if pdf_safe else 3,
        "ps.fonttype": 42 if pdf_safe else 3,
        # 只保留右、上边框在需要时由各图型自己控制
        "axes.unicode_minus": False,
    })


# ---------------------------------------------------------------------------
# 数据整形
# ---------------------------------------------------------------------------

def as_floats(values: Any) -> list[float]:
    """把任意数值序列转成 float，非数值变 NaN（而不是丢弃，保持长度对齐）。"""
    out: list[float] = []
    for value in values if isinstance(values, (list, tuple)) else []:
        try:
            if value is None or value == "":
                out.append(float("nan"))
            else:
                out.append(float(value))
        except (TypeError, ValueError):
            out.append(float("nan"))
    return out


def series_of(data: dict[str, Any]) -> dict[str, list[float]]:
    """
    取多序列数据。

    支持两种写法：
      {"series": {"A": [...], "B": [...]}}   显式命名
      {"y": [...]}                           单序列
    """
    series = data.get("series")
    if isinstance(series, dict) and series:
        return {str(name): as_floats(values) for name, values in series.items()}
    y = as_floats(data.get("y", []))
    return {"": y} if y else {}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


# ---------------------------------------------------------------------------
# 各图型
# ---------------------------------------------------------------------------

def draw_line(ax, data, labels, options) -> list[str]:
    warnings: list[str] = []
    x = as_floats(data.get("x", []))
    series = series_of(data)

    if not series:
        raise ValueError("line chart needs data.y or data.series")

    if not x:
        # 没有给 x 就按序号，这是最常见的省事写法
        length = max(len(v) for v in series.values())
        x = list(range(1, length + 1))
        warnings.append("data.x 缺失，横轴用序号代替")

    for name, ys in series.items():
        if len(ys) != len(x):
            # 长度不一致是最常见的输入错误，必须说清楚而不是硬画
            raise ValueError(
                f"序列 '{name or 'y'}' 有 {len(ys)} 个点，但 x 有 {len(x)} 个；两者必须等长"
            )
        ax.plot(x, ys, label=name or None, linewidth=1.2,
                marker=options.get("marker", "o") if len(x) <= 30 else None,
                markersize=3)

    if options.get("logy"):
        ax.set_yscale("log")
    if options.get("logx"):
        ax.set_xscale("log")
    # 图例：默认放在"数据最空"的角落，而不是固定 upper left。
    # 固定位置会在数据恰好落在左上角时被遮挡——这是最容易被审稿人挑出的问题。
    if len(series) > 1:
        ax.legend(frameon=False, loc=options.get("legend_loc", "best"),
                  handlelength=1.6, borderaxespad=0.2)
    return warnings


def draw_scatter(ax, data, labels, options) -> list[str]:
    x = as_floats(data.get("x", []))
    series = series_of(data)
    if not x:
        raise ValueError("散点图需要 data.x")
    for name, ys in series.items():
        if len(ys) != len(x):
            raise ValueError(f"序列 '{name or 'y'}' 与 x 长度不一致（{len(ys)} vs {len(x)}）")
        ax.scatter(x, ys, label=name or None, s=options.get("size", 18),
                   alpha=options.get("alpha", 0.8), edgecolors="none")
    if len(series) > 1:
        ax.legend(frameon=False)

    # 可选拟合线：研究里经常需要趋势，但**不画统计结论**
    if options.get("fitline") and len(x) >= 2:
        ys = list(series.values())[0]
        pairs = [(a, b) for a, b in zip(x, ys) if not (math.isnan(a) or math.isnan(b))]
        if len(pairs) >= 2:
            xs2 = [p[0] for p in pairs]
            ys2 = [p[1] for p in pairs]
            n = len(pairs)
            mx = sum(xs2) / n
            my = sum(ys2) / n
            denom = sum((v - mx) ** 2 for v in xs2)
            if denom > 0:
                slope = sum((a - mx) * (b - my) for a, b in pairs) / denom
                intercept = my - slope * mx
                ax.plot([min(xs2), max(xs2)],
                        [slope * min(xs2) + intercept, slope * max(xs2) + intercept],
                        linestyle="--", linewidth=1, color="0.35")
    return []


def draw_bar(ax, data, labels, options) -> list[str]:
    x = as_floats(data.get("x", []))
    series = series_of(data)
    categories = data.get("categories")

    if not series:
        raise ValueError("柱状图需要 data.y 或 data.series")

    if isinstance(categories, list) and categories:
        positions = list(range(len(categories)))
        names = list(series.keys())
        width = 0.8 / max(1, len(names))
        for index, (name, ys) in enumerate(series.items()):
            offset = (index - (len(names) - 1) / 2) * width
            ax.bar([p + offset for p in positions], ys, width=width,
                   label=name or None, **({"yerr": as_floats(data["error"])} if data.get("error") else {}))
        ax.set_xticks(positions)
        ax.set_xticklabels([str(c) for c in categories],
                           rotation=options.get("rotate", 0),
                           ha="right" if options.get("rotate") else "center")
        if len(names) > 1:
            ax.legend(frameon=False)
    else:
        positions = x if x else list(range(len(list(series.values())[0])))
        for name, ys in series.items():
            ax.bar(positions, ys, label=name or None, width=options.get("width", 0.7),
                   **({"yerr": as_floats(data["error"])} if data.get("error") else {}))
        if len(series) > 1:
            ax.legend(frameon=False)

    ax.yaxis.set_major_locator(MaxNLocator(nbins=5))
    return []


def draw_hist(ax, data, labels, options) -> list[str]:
    series = series_of(data)
    if not series:
        raise ValueError("直方图需要 data.y 或 data.series")
    for name, ys in series.items():
        clean = [v for v in ys if not math.isnan(v)]
        if clean:
            ax.hist(clean, bins=options.get("bins", 20),
                    alpha=0.65 if len(series) > 1 else 0.85,
                    label=name or None, edgecolor="white", linewidth=0.4)
    if len(series) > 1:
        ax.legend(frameon=False)
    return []


def draw_box(ax, data, labels, options) -> list[str]:
    series = series_of(data)
    if not series:
        raise ValueError("箱线图需要 data.series")
    clean = {name: [v for v in ys if not math.isnan(v)] for name, ys in series.items()}
    clean = {k: v for k, v in clean.items() if v}
    if not clean:
        raise ValueError("箱线图的数据全是空值")
    ax.boxplot(list(clean.values()), labels=list(clean.keys()) if any(clean) else None,
               widths=0.55, showfliers=options.get("showfliers", True))
    ax.set_xticklabels(list(clean.keys()), rotation=options.get("rotate", 0))
    return []


def draw_heatmap(ax, data, labels, options) -> list[str]:
    matrix = data.get("matrix")
    if not isinstance(matrix, list) or not matrix:
        raise ValueError("热图需要 data.matrix（二维数组）")
    rows = [as_floats(r) for r in matrix]
    widths = {len(r) for r in rows}
    if len(widths) > 1:
        raise ValueError(f"热图每行长度必须一致，实际有 {sorted(widths)} 种长度")

    image = ax.imshow(rows, aspect="auto", cmap=options.get("cmap", "viridis"))

    xlabels = data.get("xlabels")
    ylabels = data.get("ylabels")
    if isinstance(xlabels, list) and xlabels:
        ax.set_xticks(range(len(xlabels)))
        ax.set_xticklabels([str(v) for v in xlabels], rotation=options.get("rotate", 45), ha="right")
    if isinstance(ylabels, list) and ylabels:
        ax.set_yticks(range(len(ylabels)))
        ax.set_yticklabels([str(v) for v in ylabels])

    bar = ax.figure.colorbar(image, ax=ax, fraction=0.046, pad=0.04)
    if labels.get("cbar"):
        bar.set_label(labels["cbar"])
    bar.outline.set_linewidth(0.5)
    return []


def draw_radar(ax, data, labels, options) -> list[str]:
    """
    雷达图。

    学术上争议较大（面积随轴顺序变化、容易夸大差异），
    所以强制要求轴标签，并在结果里附一条提醒。
    """
    series = series_of(data)
    axes_labels = data.get("axes") or data.get("categories")
    if not isinstance(axes_labels, list) or len(axes_labels) < 3:
        raise ValueError("雷达图需要至少 3 个轴标签（data.axes）")
    if not series:
        raise ValueError("雷达图需要 data.series")

    count = len(axes_labels)
    angles = [n / count * 2 * math.pi for n in range(count)]
    angles += angles[:1]

    ax.remove()
    ax = plt.subplot(111, polar=True)
    ax.set_theta_offset(math.pi / 2)
    ax.set_theta_direction(-1)

    for name, values in series.items():
        if len(values) != count:
            raise ValueError(f"序列 '{name}' 有 {len(values)} 个值，但轴有 {count} 个")
        closed = values + values[:1]
        ax.plot(angles, closed, linewidth=1.2, label=name or None)
        ax.fill(angles, closed, alpha=0.12)

    ax.set_xticks(angles[:-1])
    ax.set_xticklabels([str(a) for a in axes_labels])
    if len(series) > 1:
        ax.legend(loc="upper right", bbox_to_anchor=(1.25, 1.1), frameon=False)

    return ["雷达图的面积会随轴的排列顺序变化；如果差异不大，考虑改用条形图"]


DRAWERS = {
    "line": draw_line,
    "scatter": draw_scatter,
    "bar": draw_bar,
    "hist": draw_hist,
    "box": draw_box,
    "heatmap": draw_heatmap,
    "radar": draw_radar,
}


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------

def render(request: dict[str, Any]) -> dict[str, Any]:
    chart = str(request.get("chart", "line")).lower()
    require(chart in DRAWERS, f"不支持的图型 '{chart}'；可用：{', '.join(DRAWERS)}")

    data = request.get("data") or {}
    require(isinstance(data, dict), "data 必须是一个对象")
    labels = request.get("labels") or {}
    options = request.get("options") or {}

    journal_id = str(request.get("journal") or "generic").lower()
    spec = JOURNALS.get(journal_id) or JOURNALS["generic"]
    unknown_journal = journal_id not in JOURNALS

    output = request.get("output")
    require(isinstance(output, str) and output.strip() != "", "必须给出 output 路径")

    # 宽度：调用方显式给就用，否则按 "单栏还是双栏" 选期刊规格
    width_mm = request.get("width_mm")
    if width_mm is None:
        width_mm = spec["double_mm"] if options.get("double") else spec["single_mm"]
    try:
        width_mm = float(width_mm)
    except (TypeError, ValueError):
        raise ValueError(f"width_mm 必须是数字，收到 {width_mm!r}")
    require(20 <= width_mm <= 400, f"width_mm 超出合理范围（20–400mm），收到 {width_mm}")

    height_mm = request.get("height_mm")
    if height_mm is None:
        height_mm = float(options.get("height_mm") or width_mm * 0.75)
    try:
        height_mm = float(height_mm)
    except (TypeError, ValueError):
        raise ValueError(f"height_mm 必须是数字，收到 {height_mm!r}")
    require(15 <= height_mm <= float(spec["max_height_mm"]),
            f"图高 {height_mm}mm 超过 {journal_id} 的上限 {spec['max_height_mm']}mm")

    # 字号：落在期刊允许区间内。太小出版时看不清，太大喧宾夺主。
    font_size = float(options.get("font_size") or spec["min_font_pt"])
    font_size = max(float(spec["min_font_pt"]), min(float(spec["max_font_pt"]), font_size))

    extension = os.path.splitext(output)[1].lower() or ".pdf"
    require(extension in {".pdf", ".png", ".svg", ".eps", ".tif", ".tiff"},
            f"不支持的输出格式 '{extension}'")

    configure_style(spec, font_size, pdf_safe=extension in {".pdf", ".eps"})

    fig, ax = plt.subplots(figsize=(width_mm / MM_PER_INCH, height_mm / MM_PER_INCH))
    warnings: list[str] = []
    if unknown_journal:
        warnings.append(f"未知期刊 '{journal_id}'，已使用通用规格；请核对目标刊要求")

    warnings.extend(DRAWERS[chart](ax, data, labels, options))

    # 轴标签
    if labels.get("x"):
        ax.set_xlabel(str(labels["x"]))
    if labels.get("y"):
        ax.set_ylabel(str(labels["y"]))
    if labels.get("title"):
        ax.set_title(str(labels["title"]))

    if options.get("grid"):
        ax.grid(True, linewidth=0.4, alpha=0.35, linestyle=":")

    # Nature 系刊要求去掉上、右边框（数据墨比最大化）
    if options.get("despine", True):
        for side in ("top", "right"):
            ax.spines[side].set_visible(False)

    fig.tight_layout(pad=0.4)

    out_dir = os.path.dirname(output)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    save_kwargs: dict[str, Any] = {"dpi": spec["dpi"], "bbox_inches": "tight"}
    if extension in {".pdf", ".eps"}:
        save_kwargs["transparent"] = False
    fig.savefig(output, **save_kwargs)
    plt.close(fig)

    require(os.path.exists(output), "保存后目标文件不存在")

    # 规格合规自检：把"应该满足"的条件在结果里报出来，
    # 让人能看到这张图是按什么标准生成的
    return {
        "ok": True,
        "chart": chart,
        "journal": journal_id if not unknown_journal else "generic",
        "output": output,
        "bytes": os.path.getsize(output),
        "size_mm": {"width": round(width_mm, 1), "height": round(height_mm, 1)},
        "spec": {
            "font_size_pt": font_size,
            "allowed_font_pt": [spec["min_font_pt"], spec["max_font_pt"]],
            "dpi": spec["dpi"],
            "font_family": spec["font_family"],
            "pdf_fonttype": 42 if extension in {".pdf", ".eps"} else None,
            "note": spec["note"],
        },
        "warnings": warnings,
    }


def main() -> None:
    try:
        raw = sys.stdin.read()
        request = json.loads(raw) if raw.strip() else {}
        result = render(request)
    except Exception as error:  # noqa: BLE001
        # 失败也要输出结构化结果，否则调用方只能看到一个异常堆栈
        result = {
            "ok": False,
            "error": str(error),
            "errorType": type(error).__name__,
            "trace": traceback.format_exc(limit=3) if os.environ.get("RD_DEBUG") else None,
        }
    # 末行是结果：调用方解析最后一行即可，中间可以有任意日志/警告
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
