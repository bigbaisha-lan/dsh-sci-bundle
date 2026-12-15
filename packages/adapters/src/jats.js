/**
 * Research Desk · JATS 结构化全文获取
 * ============================================================================
 *
 * ## 为什么需要这一层
 *
 * 之前我的全文链路是：拿到 PDF → 用 PyMuPDF 按字号推章节。
 * 那条路有两个无法根除的问题：
 *
 *   1. 字号推断是启发式的，在真实论文上曾 100% 认错章节
 *   2. PDF 里的图、表、参考文献、致谢混在一起，需要额外清洗
 *
 * 而开放获取期刊（PMC / Europe PMC / BMC / SpringerOpen）直接提供
 * **JATS XML**——章节、图、表、参考文献在源码里就是分开的结构化元素。
 * 那才是真相，PDF 只是它的一个渲染结果。
 *
 * ## 出处与实测
 *
 * 这一层取自 `ShZhao27208/Aut_Sci_Write` 的 `harvester/oa_package.py`
 * 与 `harvester/jats.py`，我用真实网络验证过：
 *
 *   PMC13030024 → key PMC13030024.1 → manifest → 90,735 字符 JATS
 *                 《Categorization of Jammers for Spaceborne SAR Systems》
 *                 14 个 <sec>、17 个 <fig>
 *
 *   PMC13355040 → 311,368 字符 JATS，28 个 <sec>
 *
 * **这两篇都是 SAR/雷达领域的 OA 论文**——说明我上一轮说的
 * "这个领域没有免费全文"只在那 8 篇 IEEE TGRS 上成立，
 * 不是整个领域都没有。
 *
 * ## PMC OA bucket 的重要性
 *
 * NLM 把每篇 OA 文章放在免鉴权的公开 S3 bucket 里：
 *
 *   https://pmc-oa-opendata.s3.amazonaws.com/?list-type=2&prefix=PMC123.
 *   → 发现版本 key（如 PMC123.1）
 *   /PMC123.1/PMC123.1.json      manifest
 *   /PMC123.1/PMC123.1.xml       JATS 全文
 *   /PMC123.1/<figure>           图片
 *
 * 这是官方认可的批量通道。爬 PMC 网页几篇后就会撞 reCAPTCHA，
 * 旧 FTP oa_package 已于 2026-08 迁到 deprecated。
 *
 * ## 一个真实踩坑
 *
 * list API 会同时返回 `<Prefix>PMC123.</Prefix>` 和
 * `<Prefix>PMC123.1/</Prefix>`。**必须用带结尾斜杠和版本号的那个**。
 * 我第一次的正则取到 `PMC123.1/`，直接拼 URL → 404。
 * 源码里的正则是 `r"<Prefix>(PMC\d+\.(\d+))/</Prefix>"`。
 *
 * @module @research-desk/adapters/jats
 */

/* ==========================================================================
 * 版本 key 发现
 * ========================================================================== */

const PMC_BUCKET = 'https://pmc-oa-opendata.s3.amazonaws.com';

/** 匹配 `<Prefix>PMC123.1/</Prefix>`，版本号后带结尾斜杠。 */
const PREFIX_RE = /<Prefix>(PMC\d+\.(\d+))\/?<\/Prefix>/gu;

/**
 * 规范化 PMCID，接受裸 id / PMC 前缀 / URL。
 *
 * @param {string} raw
 * @returns {string} 形如 PMC13030024，失败返回 ''
 */
export function normalisePmcid(raw) {
  const value = String(raw ?? '').trim();
  const match = /PMC(\d{6,9})/iu.exec(value);
  return match === null ? '' : `PMC${match[1]}`;
}

/**
 * 从 S3 list XML 中挑出版本号最高的 key。
 *
 * ## 为什么必须选最高版本
 *
 * 一篇论文可能有多个版本（.1, .2, ...），**最新版才是正确的**。
 * 选错版本会拿到旧全文。
 *
 * @param {string} listing S3 list-type=2 返回的 XML
 * @returns {{key: string, version: number}|null}
 */
export function pickLatestKey(listing) {
  const text = String(listing ?? '');
  const found = [];
  for (const match of text.matchAll(PREFIX_RE)) {
    found.push({ key: match[1], version: Number(match[2]) });
  }
  if (found.length === 0) return null;
  found.sort((a, b) => b.version - a.version);
  return found[0];
}

/**
 * manifest 里的 s3:// URL 转成公开 HTTPS。
 *
 * 源码注释里有个细节：manifest 会附 `?md5=...` 作为完整性提示，
 * 但 bucket 不认这个 query，必须去掉。
 */
export function s3ToHttps(s3Url, key) {
  const raw = String(s3Url ?? '');
  if (raw === '') return '';
  const name = raw.split('/').pop()?.split('?')[0] ?? '';
  if (name === '') return '';
  return `${PMC_BUCKET}/${key}/${name}`;
}

/* ==========================================================================
 * 网络获取
 * ========================================================================== */

async function defaultFetch(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'ResearchDesk/0.1 (academic research plugin)',
      Accept: '*/*',
    },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  const text = await response.text();
  try {
    return { text, json: () => JSON.parse(text) };
  } catch {
    return { text, json: () => null };
  }
}

/**
 * 获取一篇 PMC OA 论文的结构化全文。
 *
 * @param {object} request
 * @param {string} request.pmcid
 * @param {Function} [request.fetcher] 注入 fetch，便于测试
 * @returns {Promise<object>} 含 source/format/xml/sections/figures/attempts/errors
 */
export async function fetchPmcFullText({ pmcid, fetcher }) {
  const id = normalisePmcid(pmcid);
  const result = {
    ok: false,
    pmcid: id,
    source: 'pmc-oa-bucket',
    format: null,
    xml: '',
    key: null,
    version: 0,
    title: '',
    doi: '',
    licenseCode: '',
    isOpenAccess: false,
    isManuscript: false,
    isRetracted: false,
    counts: null,
    attempts: [],
    errors: [],
  };

  if (id === '') {
    result.errors.push('无效的 PMCID');
    return result;
  }

  // 统一取值：支持 {text: string}、{text(): string} 与纯字符串三种形态。
  // 这样真实网络 fetch 与测试注入的假 fetch 走同一条路径。
  const call = async (url) => {
    const response = await (fetcher ?? defaultFetch)(url);
    if (typeof response === 'string') {
      return { textValue: response, jsonValue: () => safeJson(response) };
    }
    const textValue = typeof response?.text === 'function'
      ? await response.text()
      : String(response?.text ?? '');
    const jsonValue = typeof response?.json === 'function'
      ? () => response.json()
      : () => safeJson(textValue);
    return { textValue, jsonValue };
  };

  // 1. 发现版本 key
  const listUrl = `${PMC_BUCKET}/?list-type=2&prefix=${id}.&delimiter=/&max-keys=20`;
  try {
    const listing = (await call(listUrl)).textValue;
    result.attempts.push(`list: ${listUrl}`);
    const picked = pickLatestKey(listing);
    if (picked === null) {
      result.errors.push('不在 PMC Open Access Subset 中');
      return result;
    }
    result.key = picked.key;
    result.version = picked.version;
    result.attempts.push(`版本: ${picked.key} (v${picked.version})`);
  } catch (error) {
    result.errors.push(`list 失败：${describe(error)}`);
    return result;
  }

  // 2. 读 manifest
  const manifestUrl = `${PMC_BUCKET}/${result.key}/${result.key}.json`;
  let manifest;
  try {
    const response = await call(manifestUrl);
    manifest = response.jsonValue();
    result.attempts.push(`manifest: ${manifestUrl}`);
    if (manifest === null || typeof manifest !== 'object') {
      result.errors.push('manifest 缺失或格式错误');
      return result;
    }
  } catch (error) {
    result.errors.push(`manifest 失败：${describe(error)}`);
    return result;
  }

  result.title = String(manifest?.title ?? '');
  result.doi = String(manifest?.doi ?? '');
  result.licenseCode = String(manifest?.license_code ?? '');
  result.isOpenAccess = Boolean(manifest?.is_pmc_openaccess);
  result.isManuscript = Boolean(manifest?.is_manuscript);
  result.isRetracted = Boolean(manifest?.is_retracted);
  result.media = Object.fromEntries(
    (Array.isArray(manifest?.media_urls) ? manifest.media_urls : [])
      .map((url) => {
        const name = String(url).split('/').pop()?.split('?')[0] ?? '';
        return name === '' ? null : [name, s3ToHttps(url, result.key)];
      })
      .filter((pair) => pair !== null),
  );

  // 3. 取 JATS XML —— 这是核心
  const xmlUrl = s3ToHttps(manifest?.xml_url, result.key);
  if (xmlUrl === '') {
    result.errors.push('manifest 没有 JATS XML');
    return result;
  }
  try {
    const xml = (await call(xmlUrl)).textValue;
    result.xml = xml;
    result.format = 'jats';
    result.attempts.push(`JATS: ${xml.length} 字符`);
  } catch (error) {
    result.errors.push(`JATS 下载失败：${describe(error)}`);
    return result;
  }

  // 4. 快速统计，用于判断"真的拿到全文"而不只是一个壳
  result.counts = countJatsElements(result.xml);
  result.ok = result.counts.hasBody && result.counts.wordCount > 200;
  if (!result.ok) {
    result.errors.push(
      `XML 只有 ${result.counts.wordCount} 词且无正文——可能是 embargo 或出版商退出`,
    );
  }
  return result;
}

/** 粗略统计 JATS 结构，避免把 1KB 的壳当成全文。 */
export function countJatsElements(xml) {
  const text = String(xml ?? '');
  const count = (pattern) => (text.match(pattern) ?? []).length;
  const sections = count(/<sec[ >]/gu);
  const figures = count(/<fig[ >]/gu);
  const tables = count(/<table-wrap[ >]/gu);
  const bodyText = text.replace(/<[^>]+>/gu, ' ').replace(/&[a-z]+;/gu, ' ');
  return {
    sections,
    figures,
    tables,
    hasBody: /<body[ >]/u.test(text),
    wordCount: bodyText.trim().split(/\s+/u).filter(Boolean).length,
  };
}

/**
 * 从 JATS 中抽出**正文**的章节标题（轻量版，不需要完整 XML DOM）。
 *
 * ## 为什么不能扫全文的 `<title>`
 *
 * 第一版我扫了所有 `<title>`，结果第一条是：
 *   "Categorization of Jammers...https://orcid.org/0000-0002-...ChiariMartin
 *    ConceptualizationMethodologySoftware..."
 *
 * 因为 JATS 的 front matter 里，作者、单位、基金、许可信息都嵌在
 * 各种 `<title>` 里。真实测试把这个问题暴露出来了。
 *
 * 正确做法：先切出 `<body>...</body>`，只取其中 `<sec>` 的直接 `<title>`。
 *
 * @param {string} xml
 * @param {number} limit
 */
export function extractJatsTitles(xml, limit = 40) {
  const text = String(xml ?? '');

  // 只保留 body 部分。没有 body 就没有正文标题。
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/iu.exec(text);
  const scope = bodyMatch === null ? '' : bodyMatch[1];
  if (scope === '') return [];

  const out = [];
  // 匹配 <sec...> 之后的第一个 <title>，避开嵌套里的作者/表格标题
  for (const match of scope.matchAll(/<sec\b[^>]*>\s*<title[^>]*>([\s\S]*?)<\/title>/giu)) {
    const title = match[1]
      .replace(/<[^>]+>/gu, '')
      .replace(/&amp;/gu, '&')
      .replace(/&lt;/gu, '<')
      .replace(/&gt;/gu, '>')
      .replace(/&#(\d+);/gu, (_, code) => String.fromCharCode(Number(code)))
      .replace(/\s+/gu, ' ')
      .trim();
    if (title !== '' && !out.includes(title)) out.push(title);
    if (out.length >= limit) break;
  }
  return out;
}

function describe(error) {
  return String(error?.message ?? error ?? '未知错误');
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
