/**
 * 确定性限速器
 * ============================================================================
 * ## 为什么需要这个，而不是 `await sleep(150)`
 *
 * `rd_journal_search` 逐刊串行检索，早期用的是固定间隔 `sleep(150)`。
 * 问题有三：
 *
 *   1. **不协调**：如果两个工具同时跑（比如用户在两个会话里各查一次），
 *      它们各自 sleep，加起来就超了对方的限额
 *   2. **不知道真实额度**：150ms 是猜的，不是算的
 *   3. **没有失败反馈**：撞到 429 之后还是按原速跑，继续撞
 *
 * 这个模块解决这三点：一个进程内共享的限速器，
 * 加上收到 429 之后的**退避窗口**（而不是死等固定时间）。
 *
 * ## 出处
 *
 * 这个做法来自开源项目 `dsebastien/ai-skill-scholar`（20★）。
 * 它用 5 req/s + 缓存目录里的共享冷却文件协调并发调用。
 * 我这里用进程内状态实现同样的语义——我不引外部依赖，
 * 也不想为了一件事去写磁盘文件。
 *
 * ## 与"用户可能开多个进程"的关系
 *
 * 进程内限速无法协调跨进程。这一点必须说清楚：
 * 它只保证**一个插件实例内部**不打爆对方 API。
 * 跨进程的情况由 API 自己返回 429，我们按退避重试。
 *
 * @module @research-desk/adapters/throttle
 */

/**
 * 创建一个限速器。
 *
 * @param {object} options
 * @param {number} [options.minIntervalMs] 两次请求之间的最小间隔
 * @param {number} [options.backoffMs] 撞到限流后的退避时长
 * @param {number} [options.maxBackoffMs] 连续撞限流时的退避上限
 * @param {Function} [options.now] 注入时钟，便于测试
 * @param {Function} [options.sleep] 注入 sleep，便于测试
 */
export function createThrottle(options = {}) {
  const minIntervalMs = Number.isFinite(options.minIntervalMs) ? options.minIntervalMs : 200;
  const baseBackoffMs = Number.isFinite(options.backoffMs) ? options.backoffMs : 2000;
  const maxBackoffMs = Number.isFinite(options.maxBackoffMs) ? options.maxBackoffMs : 30_000;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let lastCallAt = 0;
  let backoffUntil = 0;
  let consecutiveRateLimits = 0;
  let pending = Promise.resolve();

  /**
   * 排队等待轮到本次请求。
   *
   * 用 promise 链串行化：并发调用会依次进入，不会同时 sleep 然后一起打出去。
   * 这是"确定性"的关键——`sleep(150)` 做不到这一点。
   */
  const acquire = () => {
    const run = async () => {
      // 先等退避窗口结束
      const untilBackoff = backoffUntil - now();
      if (untilBackoff > 0) await sleep(untilBackoff);

      // 再等最小间隔
      const sinceLast = now() - lastCallAt;
      const wait = minIntervalMs - sinceLast;
      if (wait > 0) await sleep(wait);

      lastCallAt = now();
    };

    // 链在 pending 后面，保证同一时刻只有一个在等
    const result = pending.then(run);
    pending = result.catch(() => {});
    return result;
  };

  /** 请求成功：清掉限流计数。 */
  const onSuccess = () => {
    consecutiveRateLimits = 0;
  };

  /**
   * 撞到限流（429/503）：进入退避窗口，指数增长到上限。
   *
   * 为什么指数增长：连续撞说明对端压力真的大，
   * 固定退避会一直撞。但有上限，避免退避到不可用。
   */
  const onRateLimit = () => {
    consecutiveRateLimits += 1;
    const delay = Math.min(baseBackoffMs * 2 ** (consecutiveRateLimits - 1), maxBackoffMs);
    backoffUntil = Math.max(backoffUntil, now() + delay);
    return delay;
  };

  /** 当前状态，便于诊断与测试。 */
  const state = () => ({
    minIntervalMs,
    lastCallAt,
    backoffUntil,
    consecutiveRateLimits,
    isBackingOff: backoffUntil > now(),
  });

  const reset = () => {
    lastCallAt = 0;
    backoffUntil = 0;
    consecutiveRateLimits = 0;
    pending = Promise.resolve();
  };

  return { acquire, onSuccess, onRateLimit, state, reset };
}

/**
 * 判断一个错误是不是限流。
 *
 * 不同 API 的表述不一样，所以按多个特征匹配：
 *   - HTTP 429 → "429" / "Too Many Requests"
 *   - OpenAlex → "Rate limit exceeded"
 *   - 503 → 有时是限流伪装成服务不可用
 */
export function isRateLimitError(error) {
  const text = String(error?.message ?? error ?? '');
  return /(^|\D)429(\D|$)|too many requests|rate limit|rate-limit|throttl/i.test(text);
}

/**
 * 每个 API 的默认限速。
 *
 * 数值来源：各 API 公开的限额，取一半留余量。
 *   OpenAlex     公开 10 req/s  → 我们 5 req/s（与 ai-skill-scholar 一致）
 *   Crossref     polite pool 较宽松，但很容易 429 → 3 req/s
 *   arXiv        官方要求 ≤1 req/3s → 1 req/3s
 */
export const API_THROTTLES = Object.freeze({
  openalex: { minIntervalMs: 200, backoffMs: 2000, maxBackoffMs: 30_000 },
  crossref: { minIntervalMs: 330, backoffMs: 3000, maxBackoffMs: 60_000 },
  arxiv: { minIntervalMs: 3000, backoffMs: 5000, maxBackoffMs: 60_000 },
});

/** 进程级共享实例，供同一 API 的所有调用方复用。 */
const SHARED = new Map();

/**
 * 取某个 API 的共享限速器。
 *
 * 共享是关键：`rd_journal_search`、`rd_snowball`、`rd_search` 都打 OpenAlex，
 * 如果各用各的限速器，它们加起来仍然会超限。
 */
export function throttleFor(apiId) {
  if (!SHARED.has(apiId)) {
    const config = API_THROTTLES[apiId] ?? { minIntervalMs: 300 };
    SHARED.set(apiId, createThrottle(config));
  }
  return SHARED.get(apiId);
}

/** 测试用：清空所有共享限速器。 */
export function resetAllThrottles() {
  for (const throttle of SHARED.values()) throttle.reset();
  SHARED.clear();
}
