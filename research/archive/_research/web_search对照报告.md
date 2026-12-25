# web_search 到底是什么，替代做到没有

> 实测时间：2026-11-17
> 原始数据：`_research/web-search-parity.json`
> 复现脚本：`scripts/probe_websearch_parity.py`

## 一、web_search 的官方契约（不是我的推测）

从 `cordis_inspect_query` 的 `Tool.listTools` 拿到**真实定义**：

```json
{
  "name": "web_search",
  "description": "Search the web for current information.
                  Returns an optional summary answer and a list of source URLs.",
  "parameters": {
    "queries": { "type": "array", "description": "1–10 search queries; their results are merged." }
  }
}
```

**它承诺三件事：**

| # | 承诺 | 含义 |
|---|---|---|
| 1 | **summary answer** | 返回一段总结性答案，不只是链接列表 |
| 2 | **source URLs** | 返回来源链接 |
| 3 | **1–10 查询结果合并** | 一次调用可合并多个查询的结果 |

第 1 条是最难替代的，也是我上一轮**完全没有考虑**的。
"帮我查一下 X，然后告诉我答案"——那需要一个模型去读网页并综合。

## 二、它为什么挂了

```
DeepSeek API error (HTTP 402): Insufficient Balance
endpoint: https://api.deepseek.com/v1/tools/search
```

不是网络问题，是**端点欠费**。要恢复必须由使用者处理凭据
（`web-deepseek-api.searchBaseURL` / `searchApiKeyEnv`）——这不该由我决定。

## 三、替代方案的逐条实测（这是关键部分）

### 3.1 我先前的结论是错的，必须纠正

上一轮我写"**DuckDuckGo HTML/Lite 在代理下可用（14282B）**"、"Startpage 可用（22106B）"。

**我把 HTTP 200 当成了可用。这是错的。**

实测真相：

```
DuckDuckGo  HTTP 202 · 14286B · 结果数 0
  → 正文："Unfortunately, bots use DuckDuckGo too.
          Please complete the following challenge...
          Select all squares containing a duck"

Startpage   HTTP 200 · 22097B · 结果数 0
  → 正文："Verifying your request... Loading...
          Anubis could not load its JavaScript."
```

**两者返回的都是反爬验证页。`result` 类出现次数为 0。**

这正是我在这个项目里反复强调的原则：**状态码不是证据，内容才是。**
我自己却犯了这个错。

### 3.2 唯一返回真实结果的引擎，质量也不可用

Bing 是唯一给出实质内容的：

```
查询 "AI agent literature review PRISMA"  →  9 条
  · AI工具集官网 | 1000+ AI工具集合…            ai-bot.cn
  · What is artificial intelligence (AI)? - IBM  ibm.com
  · Making AI helpful for everyone - Google AI   developers.google.cn
  · Kimi AI 官网：K3.1 Pro 上线…                  kimi.com

查询 "polarimetric SAR anti-jamming review"  →  10 条
  · Baidu - 百度一下，你就知道                   baidu.com
  · Baidu - 百度一下，你就知道                   sp1.baidu.com
  · Baidu - 百度一下，你就知道                   global.baidu.com
  · 百度地图                                     map.baidu.com
```

**查极化 SAR 抗干扰返回四个百度首页。这不是"质量差"，是"完全无关"。**

原因：国内 Bing 有强合规过滤 + 对专业术语的召回极差，
加上 "SAR" 被当作拼音/其他缩写处理。

### 3.3 逐条对照官方三承诺

| 承诺 | Bing | DuckDuckGo | Startpage | 结论 |
|---|---|---|---|---|
| 1. summary answer | ❌ 只给链接+摘要片段 | ❌ 无结果 | ❌ 无结果 | **无人做到** |
| 2. source URLs | ✅ 19 条（但无关） | ❌ 0 条 | ❌ 0 条 | 仅 Bing，质量不可用 |
| 3. 多查询合并 | 可自行循环拼 | — | — | 可实现 |

**结论：没有免费替代能做到 web_search 的承诺。**
不是"稍差一点"，是**三条里只勉强做到半条**（返回 URL，但 URL 无关）。

## 四、web_fetch 的作用（使用者提到这点，是对的）

`web_fetch` 定义：

```json
{ "name": "web_fetch",
  "description": "Fetch the content of a specific HTTP(S) URL and return it decoded to text." }
```

**`web_fetch` 完全免费、可用、没有配额问题。** 本轮它成功抓取了：

- GitHub API 与 raw 源码（`api.github.com`, `raw.githubusercontent.com`）
- Crossref / OpenAlex / arXiv / Europe PMC 学术 API
- IEEE 页面（但正文为空，付费墙）
- 抖音搜索页（200 但空 body）

**关键区别：**

| | web_search | web_fetch |
|---|---|---|
| 输入 | 关键词 | **一个确切的 URL** |
| 是否解决"找到哪个 URL" | 是 | **否** |
| 是否解决"读这个 URL 的内容" | 部分（片段） | **是（全文）** |

**所以 web_fetch 不能替代 web_search 的"发现"环节，但它能替代"阅读"环节，而且做得更好。**

这就是我实际在用的路径：**用学术 API 做发现，用 web_fetch 做阅读。**
两条腿都不依赖 web_search。

## 五、那到底该怎么补

按"能不能真做到"排序：

### 方案 A：学术场景根本不需要 web_search（推荐）

我的四个功能里，**只有"找某篇论文/某个仓库/某个学者说了什么"需要发现能力**，
而这类发现在学术场景有**专用索引**，比通用搜索强得多：

| 要发现什么 | 用什么 | 本轮实测 |
|---|---|---|
| 论文 | OpenAlex / Crossref / arXiv / Europe PMC | ✅ 全部可用 |
| 论文的引用关系 | OpenAlex `cites:` / `referenced_works` | ✅ 可用 |
| 期刊 | ISSN 定向检索 | ✅ 可用 |
| 代码仓库 | GitHub API | ✅ 可用 |
| 网页正文 | web_fetch | ✅ 可用 |
| 视频 | yt-dlp + 字幕 | ✅ YouTube 可用；B 站需 ASR |

**缺的只有"通用网页发现"和"总结性答案"。**

### 方案 B：如果要通用网页发现

| 选项 | 能否做到 | 代价 |
|---|---|---|
| 修好 DeepSeek 端点 | ✅ 三条全做到 | **需使用者恢复余额** |
| 付费搜索 API（Brave/Tavily/Serper） | ✅ 三条全做到 | 要花钱、要 key |
| 自托管 SearXNG | 部分（取决于底层引擎） | 要常驻服务；公共实例本轮全部失败 |
| Bing 直抓 | ❌ 质量不可用 | 免费但没用 |

### 方案 C："summary answer" 由我自己产生

`sources → 读完 → 我总结` 这条链路我本来就能做：
`web_fetch` 拿页面 + 我读 + 我写总结。

**缺的只是第一步"给我 URL"**，而这一步在学术场景用专用 API 已解决。

## 六、诚实的结论

1. **web_search 的承诺是"总结 + 来源 + 多查询合并"，没有免费替代能做到。**
2. **我上一轮说 DDG/Startpage 可用是错的**——那是反爬验证页，我误把 200 当可用。
3. **Bing 能返回 URL，但内容完全无关**，不可用于科研。
4. **web_fetch 免费可用，且是"阅读"环节的最佳工具**，但不解决"发现"。
5. **学术场景的"发现"有专用索引替代，且更好**；只有通用网页发现是真缺口。
6. **要真正补上通用网页发现，最直接的路是恢复 DeepSeek 搜索端点余额**，
   这需要使用者操作，我不代为决定。
