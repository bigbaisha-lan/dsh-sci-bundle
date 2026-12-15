/**
 * Research Desk · Web 客户端
 * ============================================================================
 * 给台账状态工具的结果加一个可视化视图。
 *
 * ## 为什么不做成独立页面/标签页（这是查过契约后的决定）
 *
 * 最初我想挂一个 `plugins.tab` 标签页展示台账。查了
 * `dsh-client-ui-plugin-manager` 的 `slot-contract.ts` 之后发现，
 * 那个槽位的 props 只有三样东西：
 *
 *     install(target)        安装某个版本
 *     update(target)         更新到某个版本
 *     openPackage(name)      打开某个插件的详情页
 *
 * **没有任何业务数据通道**。也就是说，一个挂在 Plugins 页的标签页
 * 拿不到我们 Host 侧的台账服务——它只能拿这几个安装相关的回调。
 *
 * `practices.md` 也明确写着：不要 `require` 宿主的 Client 包，
 * 不要读别的插件的 DOM。所以"客户端自己去读台账文件"这条路不存在。
 *
 * 正确的做法是走 **`tool.call.toolview`**：它按工具名 keyed，
 * owner props 里带 `block`（工具的入参与结果）和 `session`。
 * 数据来自 Session 日志——符合"Session 日志是唯一事实来源"这条原则。
 *
 * ## 它显示什么
 *
 * 把 `rd_ledger_status` 的文本结果渲染成结构化的体检视图：
 * 规模、论证张力、阅读深度、能不能开写。
 *
 * 保守原则：**解析失败就原样显示文本**，绝不因为解析不了而吞掉内容。
 * 一个"看起来坏了"的视图，比"悄悄不显示"好得多。
 *
 * @module @research-desk/bundle/client
 */

window.__ModuleLoader__.load({
  id: '@research-desk/bundle',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /* ------------------------------------------------------------------ 样式 */

    // 只引用宿主主题令牌（--dsw-alias-* / --dsh-*），不写死颜色。
    // 写死颜色在深色主题下会不可读，而令牌改名最多是外观退化，不会坏掉。
    const S = {
      wrap: {
        margin: '6px 0',
        padding: '12px 14px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.22))',
        background: 'var(--dsw-alias-surface-sunken, rgba(127,127,127,0.05))',
        fontFamily: 'inherit',
        fontSize: '12px',
        lineHeight: 1.6,
      },
      head: { display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '10px' },
      title: { fontSize: '12px', fontWeight: 600 },
      caption: { fontSize: '11px', opacity: 0.6 },
      row: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' },
      tile: {
        flex: '1 1 84px',
        minWidth: '78px',
        padding: '7px 9px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.18))',
      },
      tileLabel: { fontSize: '10px', opacity: 0.6 },
      tileValue: { fontSize: '17px', fontWeight: 600, fontVariantNumeric: 'tabular-nums', marginTop: '1px' },
      block: { marginBottom: '10px' },
      blockTitle: { fontSize: '11px', fontWeight: 600, opacity: 0.82, marginBottom: '5px' },
      track: {
        display: 'flex',
        height: '7px',
        borderRadius: '4px',
        overflow: 'hidden',
        background: 'var(--dsw-alias-surface-sunken, rgba(127,127,127,0.14))',
      },
      legend: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '5px', fontSize: '10.5px', opacity: 0.76 },
      dot: { display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', marginRight: '4px' },
      verdict: { marginTop: '6px', fontSize: '11.5px' },
      note: {
        padding: '8px 10px',
        borderRadius: '6px',
        fontSize: '11.5px',
        background: 'var(--dsw-alias-surface-sunken, rgba(127,127,127,0.07))',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
    };

    const COLOR = {
      foundation: '#4a7fbf',
      support: '#3f9d5a',
      dispute: '#c2483f',
      limitation: '#b8860b',
      unset: 'rgba(127,127,127,0.34)',
      stub: 'rgba(127,127,127,0.34)',
      indexed: '#8a8f98',
      read: '#4a7fbf',
      evidence: '#3f9d5a',
    };

    /* -------------------------------------------------------- 结果解析 */

    /**
     * 从 ToolResultNode 里取出文本。
     *
     * 结构可能随版本变化，所以这里逐层兜底而不是假设一条路径。
     * 拿不到文本时返回 null，由调用方退化成"不渲染自定义视图"。
     */
    function textOf(block) {
      const candidates = [
        block?.result?.content,
        block?.content,
        block?.result?.output,
        block?.output,
      ];
      for (const candidate of candidates) {
        if (Array.isArray(candidate)) {
          const joined = candidate
            .map((item) => (typeof item === 'string' ? item : item?.text))
            .filter((t) => typeof t === 'string')
            .join('\n');
          if (joined.trim() !== '') return joined;
        }
        if (typeof candidate === 'string' && candidate.trim() !== '') return candidate;
      }
      return null;
    }

    /**
     * 解析 `rd_ledger_status` 的文本输出。
     *
     * 它长这样（见 packages/host/research-tools.js 的 renderLibraryStatus）：
     *
     *     来源 12 · 段落 340 · 主张 8
     *
     *     阅读深度：
     *       仅有元数据 3 · 有摘要 5 · 已读 3 · 作为证据 1
     *
     *     论证角色：
     *       奠基 2 · 支持 6 · 相左 1 · 方法局限 0 · 未标注 3
     *
     *     张力：单向——…
     *     能否开写：不行 —— 3 篇里有 0 篇被真正读过
     *
     * 解析失败返回 null（不是抛出），由调用方退化成原样显示。
     */
    function parseStatus(text) {
      if (typeof text !== 'string') return null;

      const totals = /来源\s*(\d+)\s*·\s*段落\s*(\d+)\s*·\s*主张\s*(\d+)/u.exec(text);
      if (totals === null) return null;

      const depthLine = /阅读深度：\s*\n?\s*仅有元数据\s*(\d+)\s*·\s*有摘要\s*(\d+)\s*·\s*已读\s*(\d+)\s*·\s*作为证据\s*(\d+)/u.exec(text);
      const roleLine = /论证角色：\s*\n?\s*奠基\s*(\d+)\s*·\s*支持\s*(\d+)\s*·\s*相左\s*(\d+)\s*·\s*方法局限\s*(\d+)/u.exec(text);
      const tension = /张力：([^\n]+)/u.exec(text);
      const readiness = /能否开写：([^\n]+)/u.exec(text);

      return {
        sources: Number(totals[1]),
        passages: Number(totals[2]),
        claims: Number(totals[3]),
        depth: depthLine === null ? null : {
          stub: Number(depthLine[1]),
          indexed: Number(depthLine[2]),
          read: Number(depthLine[3]),
          evidence: Number(depthLine[4]),
        },
        role: roleLine === null ? null : {
          foundation: Number(roleLine[1]),
          support: Number(roleLine[2]),
          dispute: Number(roleLine[3]),
          limitation: Number(roleLine[4]),
        },
        tension: tension === null ? null : tension[1].trim(),
        readiness: readiness === null ? null : readiness[1].trim(),
      };
    }

    /* -------------------------------------------------------------- 组件 */

    function Tile({ label, value }) {
      return h('div', { style: S.tile },
        h('div', { style: S.tileLabel }, label),
        h('div', { style: S.tileValue }, String(value)));
    }

    function Segmented({ segments }) {
      const total = segments.reduce((sum, s) => sum + (s.value || 0), 0);
      return h('div', null,
        h('div', { style: S.track },
          total === 0
            ? h('div', { style: { width: '100%', height: '100%', background: COLOR.unset } })
            : segments
              .filter((s) => (s.value || 0) > 0)
              .map((s, i) => h('div', {
                key: i,
                title: `${s.label} ${s.value}`,
                style: { width: `${((s.value || 0) / total) * 100}%`, height: '100%', background: s.color },
              }))),
        h('div', { style: S.legend },
          segments.map((s, i) => h('span', { key: i },
            h('span', { style: { ...S.dot, background: s.color } }),
            `${s.label} ${s.value || 0}`))));
    }

    function LedgerView({ block }) {
      const text = textOf(block);
      const data = text === null ? null : parseStatus(text);

      // 解析不出来：原样显示。绝不吞内容。
      if (data === null) {
        return text === null ? null : h('div', { style: S.note }, text);
      }

      return h('div', { style: S.wrap },
        h('div', { style: S.head },
          h('span', { style: S.title }, '研究台 · 台账体检'),
          h('span', { style: S.caption }, '证据与论证状态')),

        h('div', { style: S.row },
          h(Tile, { label: '来源', value: data.sources }),
          h(Tile, { label: '段落', value: data.passages }),
          h(Tile, { label: '主张', value: data.claims })),

        data.role === null ? null : h('div', { style: S.block },
          h('div', { style: S.blockTitle }, '论证角色'),
          h(Segmented, {
            segments: [
              { label: '奠基', value: data.role.foundation, color: COLOR.foundation },
              { label: '支持', value: data.role.support, color: COLOR.support },
              { label: '相左', value: data.role.dispute, color: COLOR.dispute },
              { label: '局限', value: data.role.limitation, color: COLOR.limitation },
            ],
          }),
          data.tension === null ? null : h('div', { style: S.verdict }, data.tension)),

        data.depth === null ? null : h('div', { style: S.block },
          h('div', { style: S.blockTitle }, '阅读深度'),
          h(Segmented, {
            segments: [
              { label: '仅有元数据', value: data.depth.stub, color: COLOR.stub },
              { label: '有摘要', value: data.depth.indexed, color: COLOR.indexed },
              { label: '已读', value: data.depth.read, color: COLOR.read },
              { label: '作为证据', value: data.depth.evidence, color: COLOR.evidence },
            ],
          })),

        data.readiness === null ? null : h('div', { style: S.note }, `能否开写：${data.readiness}`));
    }

    /* ---------------------------------------------------------------- 注册 */

    return {
      inject: ['slots'],
      apply(ctx) {
        // 按工具名 keyed 注册。key 拼错就不会渲染——
        // 所以这里两个 key 都注册，且与 Host 侧的工具名严格一致。
        //
        // 为什么是两个：
        //   rd_library_status  产出体检报告（规模/张力/深度/能否开写）
        //                       → 这个视图正是为它设计的
        //   rd_ledger_status   产出核心台账状态（待办计数）
        //                       → 格式不同，解析不出结构化字段时会原样显示，
        //                         所以注册它不会更差，只是不总能用上图形
        //
        // 不做"猜哪个工具叫什么"的事：两个名字都是 Host 侧注册的常量。
        for (const toolName of ['rd_library_status', 'rd_ledger_status']) {
          ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
            name: 'tool.call.toolview',
            key: toolName,
          }, LedgerView));
        }
      },
    };
  },
});
