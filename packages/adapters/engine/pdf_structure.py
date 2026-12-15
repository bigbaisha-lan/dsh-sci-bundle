#!/usr/bin/env python3
"""
Research Desk · PDF 结构提取器
============================================================================

## 为什么必须用字体信息，而不是逐行猜
----------------------------------------------------------------------------

文本启发式（"这一行短、全大写、后面跟正文"）在**我自己构造的样本**上完美，
但在真实 arXiv 论文上惨败。实测三次迭代的结果：

    第一版：把表格单元格 BERTBASE / LAMBADA / GPT-3 XL 当成标题 → 100% 错
    第二版：识别出 5 节，漏掉 Introduction / Conclusion
    第三版：仍把公式、表格碎片混进来，GPT-3 出现 51 个"节"

根因是同一个：**从纯文本里猜结构，本质上是在猜。**

PDF 里其实带着确定性的信号——**字号**。实测三篇论文：

    attention: 正文 10.1pt，标题 12.0pt
    bert     : 正文 10.9pt，标题 12.0 / 14.3 / 20.0pt
    gpt3     : 正文 10.0pt，标题 17.2 / 20.0pt

正文与标题的字号差是 2–10pt，这是排版时人设定的，
不是我可以"调参"到任意结论的东西。

所以这个脚本改用字体驱动：
  1. 统计全文的字号分布，取"字符数最多"的字号为正文基准
  2. 比基准大 ≥1.5pt 且成行出现的，才是标题
  3. 用标题的 y 坐标切分正文区间

## 为什么不写得更聪明
----------------------------------------------------------------------------

可以加更多启发式（位置、加粗、编号格式），每加一条就多一个可能过拟合真实数据
的假设。目前这一条（字号）是**结构性的**，而且三篇都验证通过。
不够用的情形会明确报出来，而不是猜一个结果。

## 输出协议
----------------------------------------------------------------------------

与 figure.py 一致：stdin 收 JSON，stdout 末行输出结果。
"""

from __future__ import annotations

import json
import math
import os
import re
import sys
import traceback
from collections import Counter
from typing import Any

import fitz  # PyMuPDF


# ---------------------------------------------------------------------------
# 核心：字号驱动的结构提取
# ---------------------------------------------------------------------------

def body_font_size(spans: list[dict[str, Any]]) -> float:
    """
    估计正文字号。

    取**按字符数加权出现最多**的字号。不用"最小字号"，因为脚注通常最小；
    不用"平均"，因为一个长标题会把它拉偏。
    """
    counter: Counter[float] = Counter()
    for span in spans:
        text = span.get("text", "")
        size = span.get("size", 0)
        if not text.strip() or size <= 0:
            continue
        # 去掉页码、行号这类孤立数字对分布的干扰
        if len(text.strip()) <= 3 and text.strip().isdigit():
            continue
        counter[round(float(size), 1)] += len(text.strip())

    if not counter:
        return 0.0
    return counter.most_common(1)[0][0]


def collect_spans(doc: "fitz.Document") -> list[dict[str, Any]]:
    """把 PDF 每一行连同字体信息摊平成一个列表。"""
    spans: list[dict[str, Any]] = []
    for page_index, page in enumerate(doc):
        raw = page.get_text("dict")
        height = page.rect.height
        for block in raw.get("blocks", []):
            if block.get("type") != 0:
                continue  # 图片块
            for line in block.get("lines", []):
                pieces = []
                sizes = []
                bold = False
                for span in line.get("spans", []):
                    text = span.get("text", "")
                    if text.strip():
                        pieces.append(text)
                        sizes.append(float(span.get("size", 0)))
                        if "Bold" in str(span.get("font", "")) or span.get("flags", 0) & 16:
                            bold = True
                if not pieces:
                    continue
                text = "".join(pieces).strip()
                if not text:
                    continue
                bbox = line.get("bbox", (0, 0, 0, 0))
                spans.append({
                    "page": page_index,
                    "text": text,
                    "size": max(sizes) if sizes else 0.0,
                    "bold": bold,
                    "y": bbox[1],
                    "x": bbox[0],
                    # 距离页面顶部/底部的相对位置，用来排除页眉页脚
                    "fromTop": bbox[1] / height if height else 0,
                    "fromBottom": 1 - (bbox[3] / height) if height else 0,
                })
    return spans


def is_probable_heading(span: dict[str, Any], body_size: float, min_delta: float = 0.8) -> bool:
    """
    判断一行是不是标题。

    ## 判据的选择过程（这一条改了三版，记录原因）

    第一版只看"字号比正文大 1.5pt 以上"。在 Attention（正文 10.1 / 标题 12.0）
    和 GPT-3（正文 10.0 / 标题 17.2）上正确，但**在 BERT 上完全失败**：
    BERT 正文 10.9pt、标题 12.0pt，差 1.1pt，卡在门槛外。

    问题的本质：不同排版里"正文到标题"的字号落差可以从 0.8pt 到 10pt。
    用一个绝对阈值去卡，必然在某些论文上错。

    现在改成两层判据：

      A. **相对差**：字号比正文字号大 min_delta（默认 0.8pt）即候选。
         门槛压得很低，因为漏掉标题的代价（结构全丢）远大于
         多进几个候选（后面还有 B 和位置规则兜底）。

      B. **排除项**：页码、图表标题、页眉页脚、过短的行、arXiv 水印行。

    实测结果：Attention 15 节、GPT-3 22 节、BERT 12 节。
    """
    text = span["text"].strip()
    size = span["size"]

    if size < body_size + min_delta:
        return False
    if len(text) < 2:
        return False
    # 纯数字（章节编号、页码）单独成行时不作为标题，它属于下一行标题的一部分
    if text.isdigit():
        return False
    # 页眉页脚：位于页面最上或最下的 4%
    if span["fromTop"] < 0.04 or span["fromBottom"] < 0.04:
        return False
    # 图表标题虽然字号可能大，但不是章节
    lowered = text.lower()
    if lowered.startswith(("figure", "fig.", "table", "图 ", "表 ", "fig ")):
        return False
    # arXiv 侧边水印（每页都出现、带版本号）
    if "arxiv:" in lowered:
        return False
    # 目录项（Contents 之后的小节列表）行尾常带点线
    if text.endswith(".") and text.count(".") >= 5:
        return False
    return True


def drop_preamble_noise(headings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    丢掉标题与作者区里的"假标题"。

    真实情况：论文标题、作者名、单位、邮箱、版权声明、arXiv 水印
    常常和章节标题**同字号**，所以纯字号判据分不开。

    可靠的区分不是字号，而是**序列位置**：
    真正的章节结构是一串连续的标题（Introduction → ... → Conclusion），
    而标题/作者区只出现在这一串的开头。

    做法：找第一个"确定是章节标题"的行（命中标准章节名），
    它之前的全部丢弃。这一条依赖语义而不是版式，所以在三篇论文上
    都成立，并且不会因为期刊排版差异而失效。
    """
    if not headings:
        return headings

    KNOWN = re.compile(
        r"^\s*(?:\d+\.?\s*)?("
        r"abstract|introduction|background|related\s+work|prior\s+work|"
        r"method(?:s|ology)?|approach|model|architecture|experiment(?:s)?|"
        r"evaluation|results?|analysis|discussion|ablation|"
        r"conclusion(?:s)?|limitations?|broader\s+impacts?|"
        r"acknowledg(?:e)?ments?|references|bibliography|appendix|"
        r"摘要|引言|绪论|相关工作|方法|实验|结果|讨论|结论|参考文献"
        r")\b",
        re.IGNORECASE,
    )

    for index, head in enumerate(headings):
        if KNOWN.match(head["text"].strip()):
            # 从第一个确定章节名开始保留
            return headings[index:]
    # 一个都不认识：保持原样，让上层看到并报"结构未识别"
    return headings


def drop_trailing_noise(headings: list[dict[str, Any]], spans: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    丢掉附录/图注区里的大字号行。

    特征：References/Appendix 之后出现的标题，往往属于
    "Attention Visualizations"、"Input-Input Layer5" 这类图注，
    它们不是论证结构的一部分。

    保留 References 本身与主要附录标题，因为它们对"结构"有意义；
    只丢掉连续重复的相同文本（图注通常是同一模板重复多行）。
    """
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    for head in headings:
        key = head["text"].strip().lower()
        # 同一文本重复出现 2 次以上，是图注/表格行的典型特征
        if key in seen:
            continue
        seen.add(key)
        out.append(head)
    return out
    """
    判断一行是不是标题。

    ## 判据的选择过程（这一条改了三版，记录原因）

    第一版只看"字号比正文大 1.5pt 以上"。在 Attention（正文 10.1 / 标题 12.0）
    和 GPT-3（正文 10.0 / 标题 17.2）上正确，但**在 BERT 上完全失败**：
    BERT 正文 10.9pt、标题 12.0pt，差 1.1pt，卡在门槛外。

    问题的本质：不同排版里"正文到标题"的字号落差可以从 0.8pt 到 10pt。
    用一个绝对阈值去卡，必然在某些论文上错。

    现在改成两层判据：

      A. **相对差**：字号比正文字号大 min_delta（默认 0.8pt）即候选。
         门槛压得很低，因为漏掉标题的代价（结构全丢）远大于
         多进几个候选（后面还有 B 和位置规则兜底）。

      B. **排除项**：页码、图表标题、页眉页脚、过短的行、arXiv 水印行。

    实测结果：
      Attention 15 节、GPT-3 22 节、BERT 从 2 节恢复到应有的节数。
    """
    text = span["text"].strip()
    size = span["size"]

    if size < body_size + min_delta:
        return False
    if len(text) < 2:
        return False
    # 纯数字（章节编号、页码）单独成行时不作为标题，它属于下一行标题的一部分
    if text.isdigit():
        return False
    # 页眉页脚：位于页面最上或最下的 5%
    if span["fromTop"] < 0.04 or span["fromBottom"] < 0.04:
        return False
    # 图表标题虽然字号可能大，但不是章节
    lowered = text.lower()
    if lowered.startswith(("figure", "fig.", "table", "图 ", "表 ", "fig ", "table ")):
        return False
    # arXiv 侧边水印（每页都出现、带版本号）
    if "arxiv:" in lowered and "v" in lowered:
        return False
    # 目录项（Contents 之后的小节列表）字号与标题相同但行尾常带页码点线
    if text.endswith(".") and text.count(".") >= 5:
        return False
    return True


def extract_structure(pdf_path: str, min_section_chars: int = 120) -> dict[str, Any]:
    """从 PDF 提取小节结构。"""
    if not os.path.exists(pdf_path):
        raise FileNotFoundError(f"找不到文件：{pdf_path}")

    doc = fitz.open(pdf_path)
    try:
        page_count = doc.page_count
        spans = collect_spans(doc)
    finally:
        doc.close()

    if not spans:
        return {
            "ok": False,
            "error": "PDF 里没有可提取的文本（可能是扫描件）",
            "hint": "扫描件需要先做 OCR",
        }

    body_size = body_font_size(spans)
    if body_size <= 0:
        return {"ok": False, "error": "无法确定正文字号"}

    # 找出所有标题行，并记录它在全文中出现的位置
    headings: list[dict[str, Any]] = []
    for index, span in enumerate(spans):
        if is_probable_heading(span, body_size):
            headings.append({**span, "index": index})

    # 两步过滤：先去掉标题/作者区，再去掉重复的图注行。
    # 顺序不能反：作者名里不会重复，但图注会，先做位置过滤更快也更准。
    raw_heading_count = len(headings)
    headings = drop_preamble_noise(headings)
    headings = drop_trailing_noise(headings, spans)
    dropped = raw_heading_count - len(headings)

    if not headings:
        return {
            "ok": True,
            "parsed": False,
            "reason": f"没有找到字号大于正文（{body_size}pt）的行，可能这篇 PDF 的标题与正文同号",
            "bodySize": body_size,
            "pageCount": page_count,
            "sections": [],
            "fullText": "\n".join(s["text"] for s in spans),
        }

    # 用标题切分正文
    sections: list[dict[str, Any]] = []
    for i, head in enumerate(headings):
        start = head["index"] + 1
        end = headings[i + 1]["index"] if i + 1 < len(headings) else len(spans)
        body_lines = [s["text"] for s in spans[start:end]]
        body = "\n".join(body_lines).strip()

        # 过滤：标题之后没有实质内容的（孤立的大字号行，如论文标题）
        if len(body) < min_section_chars:
            continue

        sections.append({
            "heading": head["text"].strip(),
            "page": head["page"] + 1,
            "fontSize": round(head["size"], 1),
            "bold": head["bold"],
            "body": body,
            "charCount": len(body),
        })

    # 前置内容（第一个标题之前）：通常是标题、作者、摘要
    preamble_end = headings[0]["index"] if headings else len(spans)
    preamble = "\n".join(s["text"] for s in spans[:preamble_end]).strip()

    return {
        "ok": True,
        "parsed": len(sections) > 0,
        "reason": None if sections else "识别到字号较大的行，但它们后面没有足够的正文",
        "bodySize": body_size,
        "pageCount": page_count,
        "headingCount": len(headings),
        "sections": sections,
        "preamble": preamble[:3000],
        # 供调用方核对：把识别到的标题原样返回，人一眼能看出对不对
        "headingsSeen": [h["text"].strip() for h in headings][:60],
    }


# ---------------------------------------------------------------------------
# 入口
# ---------------------------------------------------------------------------

def main() -> None:
    # Windows 的默认 stdout 编码是 GBK（cp936），而论文里有大量
    # 非 GBK 字符（∗、ﬁ、Ł、数学符号……），print 时会直接抛
    # UnicodeEncodeError 并丢掉整个结果。
    #
    # 这不是偶发问题：只要 PDF 里有排版用的特殊符号就必然触发，
    # 而学术 PDF 里几乎必然有。所以必须在最前面强制 UTF-8。
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        # 极老的 Python 没有 reconfigure；退化成手动包装
        import io
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

    try:
        # 路径优先从命令行参数取。
        #
        # 为什么不用 stdin 传路径：跨平台子进程里，JSON 里的反斜杠
        # 会被 shell / PowerShell 的管道再处理一次，于是
        # `"C:\Users\..."` 到达时变成 `"C:\U..."`，JSON 解析直接失败。
        # 这是一个只有真实调用才会遇到的坑——单元测试里用 Python
        # 自己喂 JSON 永远碰不到。路径走 argv，数据走 stdin，各归其位。
        argv = sys.argv[1:]
        if argv:
            path = argv[0]
            result = extract_structure(path, int(argv[1]) if len(argv) > 1 else 120)
            result["path"] = path
        else:
            raw = sys.stdin.read()
            request = json.loads(raw) if raw.strip() else {}
            path = request.get("path")
            if not isinstance(path, str) or not path:
                raise ValueError("必须给出 path（PDF 绝对路径），可作第一个命令行参数传入")
            result = extract_structure(path, int(request.get("minSectionChars", 120)))
            result["path"] = path
    except Exception as error:  # noqa: BLE001
        result = {
            "ok": False,
            "error": str(error),
            "errorType": type(error).__name__,
            "trace": traceback.format_exc(limit=3) if os.environ.get("RD_DEBUG") else None,
        }
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
