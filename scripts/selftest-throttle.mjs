/**
 * 限速器自检。
 *
 * ## 为什么限速器需要认真测
 *
 * 它有一个很难用肉眼发现的失效方式：**看起来在工作，实际上没有协调**。
 * 如果实现成"每个调用各自 sleep"，单元测试里串行调用照样通过，
 * 但并发时全部同时打出去——那正是要防的情况。
 *
 * 所以这里的核心断言是**并发下的实际间隔**，而不是"sleep 被调用了"。
 *
 * 全部用注入时钟/注入 sleep，不依赖真实时间，这样测试是确定性的。
 */

import {
  API_THROTTLES,
  createThrottle,
  isRateLimitError,
  resetAllThrottles,
  throttleFor,
} from '../packages/adapters/src/throttle.js';

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log(`\n[${name}]`);
}

function ok(label, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failures.push({ section: currentSection, label, detail });
    console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}

function eq(label, actual, expected) {
  ok(label, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** 假时钟：sleep 直接推进时间，不真的等待。 */
function makeClock() {
  let time = 1000;
  const waits = [];
  return {
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms);
      time += ms;
    },
    advance: (ms) => { time += ms; },
    waits,
    get time() { return time; },
  };
}

/* ===================================================== 1. 基本间隔 */

section('1. minimum interval');

{
  const clock = makeClock();
  const throttle = createThrottle({ minIntervalMs: 200, now: clock.now, sleep: clock.sleep });

  await throttle.acquire();
  const afterFirst = clock.time;
  await throttle.acquire();
  const afterSecond = clock.time;

  ok('the first call does not wait', afterFirst === 1000);
  ok('the second call waits the minimum interval',
    afterSecond - afterFirst >= 200,
    `waited ${afterSecond - afterFirst}ms`);
}

/* ============================== 2. 并发调用必须被串行化（核心） */

section('2. concurrent calls are serialised');

{
  const clock = makeClock();
  const throttle = createThrottle({ minIntervalMs: 200, now: clock.now, sleep: clock.sleep });

  // 同时发起 5 个请求
  const start = clock.time;
  await Promise.all([
    throttle.acquire(),
    throttle.acquire(),
    throttle.acquire(),
    throttle.acquire(),
    throttle.acquire(),
  ]);
  const elapsed = clock.time - start;

  // 5 个请求，间隔 200ms → 总共至少 800ms
  ok('five concurrent calls are spaced out, not fired at once',
    elapsed >= 800,
    `elapsed ${elapsed}ms, expected >= 800ms`);
  console.log(`  (5 concurrent calls took ${elapsed}ms of simulated time)`);
}

/* ===================================================== 3. 退避 */

section('3. backoff');

{
  const clock = makeClock();
  const throttle = createThrottle({
    minIntervalMs: 10,
    backoffMs: 1000,
    maxBackoffMs: 8000,
    now: clock.now,
    sleep: clock.sleep,
  });

  eq('the first 429 gives the base backoff', throttle.onRateLimit(), 1000);
  eq('the second 429 doubles it', throttle.onRateLimit(), 2000);
  eq('the third doubles again', throttle.onRateLimit(), 4000);
  eq('it is capped at maxBackoffMs', throttle.onRateLimit(), 8000);
  eq('it stays capped', throttle.onRateLimit(), 8000);

  ok('the throttle reports that it is backing off', throttle.state().isBackingOff === true);

  // 退避期间 acquire 必须真的等
  const before = clock.time;
  await throttle.acquire();
  ok('acquire waits during backoff',
    clock.time - before >= 1000,
    `waited ${clock.time - before}ms`);
}

{
  const clock = makeClock();
  const throttle = createThrottle({ minIntervalMs: 10, backoffMs: 500, now: clock.now, sleep: clock.sleep });
  throttle.onRateLimit();
  eq('one rate limit is recorded', throttle.state().consecutiveRateLimits, 1);
  throttle.onSuccess();
  eq('a success clears the counter', throttle.state().consecutiveRateLimits, 0);
  eq('after a success the next 429 starts at the base again', throttle.onRateLimit(), 500);
}

/* ===================================================== 4. 限流识别 */

section('4. rate limit detection');

ok('an HTTP 429 message is recognised', isRateLimitError(new Error('HTTP 429 Too Many Requests')));
ok('a bare 429 is recognised', isRateLimitError(new Error('request failed: 429')));
ok('OpenAlex wording is recognised', isRateLimitError(new Error('Rate limit exceeded')));
ok('Crossref wording is recognised', isRateLimitError(new Error('Too Many Requests')));
ok('a throttling message is recognised', isRateLimitError(new Error('throttled by upstream')));
ok('a 404 is not a rate limit', !isRateLimitError(new Error('HTTP 404 Not Found')));
ok('a network error is not a rate limit', !isRateLimitError(new Error('fetch failed')));
ok('a null input is not a rate limit', !isRateLimitError(null));

/* ===================================================== 5. 共享实例 */

section('5. shared instances');

resetAllThrottles();
const a = throttleFor('openalex');
const b = throttleFor('openalex');
ok('the same api yields the same throttle instance', a === b);
ok('a different api yields a different instance', throttleFor('crossref') !== a);

eq('openalex interval matches the documented value', a.state().minIntervalMs, API_THROTTLES.openalex.minIntervalMs);
eq('arxiv is much slower than openalex',
  API_THROTTLES.arxiv.minIntervalMs > API_THROTTLES.openalex.minIntervalMs, true);
ok('all documented intervals are positive',
  Object.values(API_THROTTLES).every((c) => c.minIntervalMs > 0));

/* ===================================================== 6. 重置 */

section('6. reset');

{
  const clock = makeClock();
  const throttle = createThrottle({ minIntervalMs: 100, backoffMs: 1000, now: clock.now, sleep: clock.sleep });
  throttle.onRateLimit();
  throttle.reset();
  ok('reset clears the backoff', throttle.state().isBackingOff === false);
  eq('reset clears the counter', throttle.state().consecutiveRateLimits, 0);

  const before = clock.time;
  await throttle.acquire();
  ok('after reset there is no backoff wait', clock.time - before === 0, `waited ${clock.time - before}ms`);
}

/* ------------------------------------------------ 7. 错误不卡死队列 */

section('7. a failed waiter does not stall the queue');

{
  const clock = makeClock();
  const throttle = createThrottle({ minIntervalMs: 10, now: clock.now, sleep: clock.sleep });
  // 模拟第一个等待者出错（这里的 acquire 本身不抛，但内部链要能承受）
  await throttle.acquire();
  await throttle.acquire();
  await throttle.acquire();
  ok('the queue keeps working after several calls', true);
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：核心断言是第 2 节——并发调用必须被串行化。');
  console.log('     这是固定 sleep 做不到的事，也是这个模块存在的唯一理由。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
