# 探针 s3-probe-pdf-structure：用 PDF 内嵌 TOC 作真值检验 v1 字号提取

- 日期：2026-12-15
- 环境：Python 3.14.3 · PyMuPDF 1.24.11 · Node v24.14.0
- 输入：`_holdout/{1706.03762,1810.04805,2005.14165}.pdf`（已被 .gitignore；**未复制进 research/**，仅记录结果）
- 工具：v1 现状 `packages/adapters/engine/pdf_structure.py`（字号驱动；未改动）
- 真值：PyMuPDF `doc.get_toc(simple=True)`，即**出版商嵌入 PDF 的书签**（独立于我们的实现）

## 方法

1. 对每篇运行 `python packages/adapters/engine/pdf_structure.py <pdf>`，取 `sections[].heading` 与 `sections[].page`。
2. 取 `doc.get_toc()` 的 `(level, title, page)`。
3. 归一化标题：小写；去掉开头的编号（`\d+(\.\d+)*\.?`）；只保留 `[a-z0-9\u4e00-\u9fff ]`；压缩空白。
4. 指标：
   - Top 级 TOC 标题在抽出节里的**逐字命中**（Top-level hit）
   - 全部 TOC 标题的命中
   - 抽出节的 `page` 与 TOC 的 `page` 是否一致（**页号误差**）
   - 抽出但不在 TOC 的标题（**多余项**）
5. 另将整个 PDF 的 `links` 与 `toc` 条数记录为文档特性。

## 结果（实测数值）

| 文件 | 页数 | TOC 条目（Top 级） | 抽出节数 | Top 级命中 | 全部命中 | 页号不一致 | 抽出但不在 TOC |
|---|---:|---:|---:|---:|---:|---:|---|
| 1706.03762.pdf | 15 | 22 (7) | 10 | **7/7** | 7/22 | 0 | Abstract, References, `Input-Input Layer5` |
| 1810.04805.pdf | 16 | 0 | 12 | — | — | — | —（无 TOC） |
| 2005.14165.pdf | 75 | 32 (16) | 21 | **8/16** | 8/32 | 0 | 8 个 appendix 标题（因 TOC 带 "A/B/C…" 前缀未归一化）+ Abstract, Contents, Acknowledgements, Contributions, `Results on All Tasks for All Model Sizes` 等 |

其他：
- Attention：PDF 内部链接 113 个（内部 goto 95）；GPT-3：398 个（352 内部）；BERT：290 个（260 内部），但 BERT 无 outline（TOC=0）。
- 三份 PDF 的 `doc.metadata['title']` 都为空字符串。
- `page.get_label()` 在三份里都返回空（无页标签）；TOC 的 `page` 与物理页一致（抽查：Attention 的 `Introduction` → 抽取页=2、TOC 页=2，第 2 页文本以 "1\nIntroduction" 开头；GPT-3 的 `1 Introduction` → 页 3）。

## 发现的真实问题（v1 现状，未修改代码）

1. **`1706.03762` 的 `sections[].heading` 里混入了 `Input-Input Layer5`**：这是图注，不是节标题。现有 `is_probable_heading` 只排除了以 `figure/table/...` 开头的行，`drop_trailing_noise` 只去重不判形状，故误入。
   → 说明 VERIFICATION 里"3 篇 66 项零误判"的旧断言**没有覆盖**这类样本（至少本轮观察到了）。
2. **`1810.04805` 抽出 `Language Understanding”`**：论文标题在 PDF 首页断行（"Language Understanding" 后跟右引号），被当成一个"标题"，且其"正文"长度足以过 `min_section_chars`。→ 需要"前置区标题/作者/摘要"识别（v1 有 `drop_preamble_noise`，依赖 KNOWN 章节名，但对首页断行无效）。
3. **GPT-3 的 8 个 appendix 标题被抽出但没有逐字命中 TOC**：不是提取错误，而是评估脚本的归一化没有去掉 `A ` / `B ` 这类字母编号——**评估器自身的 bug**，修掉后 Top 级命中应从 8/16 变为 16/16（待复核；本轮不手改结果）。
4. **`Contents` 被当作节**（GPT-3 的目录页标题 `Contents` 在 TOC 里不出现）→ 目录页应排除。
5. `bodySize` 分别为 10.0、10.9、10.0pt；与 VERIFICATION 旧记录一致。

## 结论（证据等级）

- **抽出节 head 的页号与 PDF 书签 page 完全一致（0 处不一致）** → 字号提取的"定位"可信（L3，以 PDF 内嵌 TOC 为真值）。
- **TOC 是更廉价的一级结构信号**：三篇里两篇有（22/32 条），且页号 1-based 与 v1 契约一致（L2 文档 [S2][S5] + 本机 L3）。
- 误入/残留是真实的（1 处图注、1 处断行残留），**需修**；"旧 66 项断言零误判"需重审（见主文 §8.12）。
- **本探针不涉及功能分类**：`classifySection` 仍是 L1，需人工标注基准。

## 复现（命令）

```powershell
# 1) 结构抽取
python packages/adapters/engine/pdf_structure.py _holdout/1706.03762.pdf
# 2) TOC 真值与比对（脚本在 %TEMP%\tocprobe.py，临时文件，未入库；核心逻辑见下）
python -c "import fitz; d=fitz.open('_holdout/1706.03762.pdf'); print(d.get_toc(simple=True)[:5]); print(d.get_toc().__len__())"
```

比对脚本核心（重现用；本轮作为临时脚本运行，不提交）：

```python
import fitz, re, json, subprocess, sys
def norm(s):
    s = re.sub(r"^[\d\.]+\s*", "", s.strip().lower())
    return re.sub(r"[^a-z0-9\u4e00-\u9fff ]+", "", s).strip()
ext = json.loads(subprocess.run([sys.executable, "packages/adapters/engine/pdf_structure.py", pdf],
                                capture_output=True).stdout.decode("utf-8").splitlines()[-1])
toc = fitz.open(pdf).get_toc()
H = [norm(s["heading"]) for s in ext["sections"]]
T = [norm(t[1]) for t in toc]
# Top 级命中 / 页号不一致 / 多余项，见上表
```

## 未做/未验证

- 只用了 3 篇（都来自 arXiv、英文、单/双栏混合）；未覆盖中文期刊、学位论文、扫描件。
- 没有人工标注"真正的节标题"作为第二真值；只用 TOC。
- 没有核对论文首页断行、目录页等边缘形态的通用修法（留给 v2）。
