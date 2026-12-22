/**
 * Argument Ledger · Web client
 * ============================================================================
 * One keyed toolview for `rd_status` under `tool.call.toolview`. The result
 * node carries `block.meta.rd_status` (written by the tool's presentationMeta),
 * so the view reads structured data directly; if that is missing it parses the
 * rendered text; if neither parses it shows the original text. It never hides
 * content and never reads other plugins' DOM or internal modules.
 *
 * @module argument-ledger-bundle/client
 */

window.__ModuleLoader__.load({
  id: 'argument-ledger-bundle',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'research-desk';

    const DICT = {
      en: {
        'view.title': 'Argument Ledger · ledger status',
        'view.caption': 'evidence and argument state',
        'tile.sources': 'Sources',
        'tile.passages': 'Passages',
        'tile.claims': 'Claims',
        'tile.gaps': 'Gaps',
        'block.roles': 'Argument roles',
        'role.foundation': 'Foundation',
        'role.support': 'Support',
        'role.dispute': 'Dispute',
        'role.limitation': 'Limitation',
        'role.unset': 'Unset',
        'block.depth': 'Reading depth',
        'depth.stub': 'Metadata only',
        'depth.indexed': 'Abstract',
        'depth.read': 'Read',
        'depth.evidence': 'As evidence',
        'block.attention': 'Needs attention',
        'att.unsourced': 'Claims with no evidence',
        'att.unresolved': 'Gaps awaiting ruling',
        'att.unsigned': 'Claims awaiting signature',
        'att.orphans': 'Passages not used',
        'line.tension': 'Tension',
        'line.readiness': 'Ready to draft',
        'line.next': 'Next action',
        'line.problems': 'Integrity problems',
        'fallback.empty': '(status result has no readable content)',
      },
      zh: {
        'view.title': '论证台 · 台账体检',
        'view.caption': '证据与论证状态',
        'tile.sources': '来源',
        'tile.passages': '段落',
        'tile.claims': '主张',
        'tile.gaps': '缺口',
        'block.roles': '论证角色',
        'role.foundation': '奠基',
        'role.support': '支持',
        'role.dispute': '相左',
        'role.limitation': '方法局限',
        'role.unset': '未标注',
        'block.depth': '阅读深度',
        'depth.stub': '仅有元数据',
        'depth.indexed': '有摘要',
        'depth.read': '已读',
        'depth.evidence': '作为证据',
        'block.attention': '待办',
        'att.unsourced': '无证据主张',
        'att.unresolved': '待裁缺口',
        'att.unsigned': '待签主张',
        'att.orphans': '未用材料',
        'line.tension': '张力',
        'line.readiness': '能否开写',
        'line.next': '下一步',
        'line.problems': '完整性问题',
        'fallback.empty': '（状态结果没有可读内容）',
      },
    };

    /* -------------------------------------------------------------- helpers */

    function textOf(block) {
      if (block === null || typeof block !== 'object') return null;
      const candidate = Array.isArray(block.content) ? block.content : null;
      if (candidate !== null) {
        const joined = candidate
          .map((item) => (typeof item === 'string' ? item : item?.text))
          .filter((t) => typeof t === 'string' && t !== '')
          .join('\n');
        if (joined !== '') return joined;
      }
      return null;
    }

    function parseStatusText(text) {
      if (typeof text !== 'string') return null;
      const head = /来源\s*(\d+)[^\d]+段落\s*(\d+)[^\d]+主张\s*(\d+)[^\d]+缺口\s*(\d+)/u.exec(text);
      if (head === null) return null;
      const att = /无证据主张\s*(\d+)[^\d]+待裁缺口\s*(\d+)[^\d]+待签主张\s*(\d+)[^\d]+未用材料\s*(\d+)/u.exec(text);
      const tension = /张力：([^\n]+)/u.exec(text);
      const readiness = /能否开写：([^\n]+)/u.exec(text);
      const next = /下一步：([^\n]+)/u.exec(text);
      const integrityMatch = /证据完整性：段落完整\s*(\d+)\s*\/\s*旧记录\s*(\d+)\s*\/\s*摘要不符\s*(\d+)；人签证据摘要过期\s*(\d+)/u.exec(text);
      const problems = [];
      let integrity = undefined;
      if (integrityMatch !== null) {
        integrity = {
          passages: { intact: +integrityMatch[1], legacy: +integrityMatch[2], modified: +integrityMatch[3] },
          signedClaims: { stale: +integrityMatch[4] },
        };
        if (integrity.passages.modified > 0 || integrity.signedClaims.stale > 0) {
          problems.push({ message: `证据完整性告警：段落摘要不符 ${integrity.passages.modified} 段，人签证据摘要过期 ${integrity.signedClaims.stale} 条` });
        }
      }
      return {
        counts: { sources: +head[1], passages: +head[2], claims: +head[3], gaps: +head[4] },
        attention: att === null ? null : { unsourced: +att[1], unresolved: +att[2], unsigned: +att[3], orphans: +att[4] },
        tension: tension === null ? null : tension[1].trim(),
        readiness: readiness === null ? null : readiness[1].trim(),
        nextAction: next === null ? null : { reason: next[1].trim() },
        ...(integrity ? { integrity } : {}),
        problems,
      };
    }

    function readStatus(block, phase) {
      if (phase !== 'result') return null;
      const meta = block?.meta;
      if (meta !== null && typeof meta === 'object' && meta.rd_status !== null && typeof meta.rd_status === 'object') {
        return meta.rd_status;
      }
      const text = textOf(block);
      return text === null ? null : parseStatusText(text);
    }

    /* --------------------------------------------------------------- styles */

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
        flex: '1 1 78px',
        minWidth: '70px',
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
      line: { fontSize: '11.5px', marginBottom: '3px' },
      note: {
        padding: '8px 10px',
        borderRadius: '6px',
        fontSize: '11.5px',
        background: 'var(--dsw-alias-surface-sunken, rgba(127,127,127,0.07))',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
    };

    // Artwork-like role colors; tokens used for surfaces/text so light/dark keeps contrast.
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

    /* ------------------------------------------------------------ components */

    function Tile({ label, value }) {
      return h('div', { style: S.tile },
        h('div', { style: S.tileLabel }, label),
        h('div', { style: S.tileValue }, String(value)));
    }

    function Segmented({ segments, t }) {
      const total = segments.reduce((sum, s) => sum + (s.value || 0), 0);
      return h('div', null,
        h('div', { style: S.track },
          total === 0
            ? h('div', { style: { width: '100%', height: '100%', background: COLOR.unset } })
            : segments.filter((s) => (s.value || 0) > 0).map((s, i) => h('div', {
              key: i,
              title: `${s.label} ${s.value}`,
              style: { width: `${((s.value || 0) / total) * 100}%`, height: '100%', background: s.color },
            }))),
        h('div', { style: S.legend },
          segments.map((s, i) => h('span', { key: i },
            h('span', { style: { ...S.dot, background: s.color } }),
            `${s.label} ${s.value || 0}`))));
    }

    function StatusView({ block, phase, t }) {
      const data = readStatus(block, phase);

      // Preparation/start phases stay quiet; the generic row already shows progress.
      if (phase === 'preparing' || phase === 'start') return null;

      // Could not parse: show the original text rather than swallowing it.
      if (data === null) {
        const text = textOf(block);
        return h('div', { style: S.wrap }, text === null ? t('fallback.empty') : text);
      }

      const counts = data.counts ?? {};
      const att = data.attention ?? null;
      const byRole = data.byRole ?? null;
      const byLevel = data.byLevel ?? null;

      return h('div', { style: S.wrap },
        h('div', { style: S.head },
          h('span', { style: S.title }, t('view.title')),
          h('span', { style: S.caption }, t('view.caption'))),

        h('div', { style: S.row },
          h(Tile, { label: t('tile.sources'), value: counts.sources ?? 0 }),
          h(Tile, { label: t('tile.passages'), value: counts.passages ?? 0 }),
          h(Tile, { label: t('tile.claims'), value: counts.claims ?? 0 }),
          h(Tile, { label: t('tile.gaps'), value: counts.gaps ?? 0 })),

        byRole === null ? null : h('div', { style: S.block },
          h('div', { style: S.blockTitle }, t('block.roles')),
          h(Segmented, {
            t,
            segments: [
              { label: t('role.foundation'), value: byRole.foundation || 0, color: COLOR.foundation },
              { label: t('role.support'), value: byRole.support || 0, color: COLOR.support },
              { label: t('role.dispute'), value: byRole.dispute || 0, color: COLOR.dispute },
              { label: t('role.limitation'), value: byRole.limitation || 0, color: COLOR.limitation },
              { label: t('role.unset'), value: byRole.unset || 0, color: COLOR.unset },
            ],
          })),

        byLevel === null ? null : h('div', { style: S.block },
          h('div', { style: S.blockTitle }, t('block.depth')),
          h(Segmented, {
            t,
            segments: [
              { label: t('depth.stub'), value: byLevel.stub || 0, color: COLOR.stub },
              { label: t('depth.indexed'), value: byLevel.indexed || 0, color: COLOR.indexed },
              { label: t('depth.read'), value: byLevel.read || 0, color: COLOR.read },
              { label: t('depth.evidence'), value: byLevel.evidence || 0, color: COLOR.evidence },
            ],
          })),

        att === null ? null : h('div', { style: S.block },
          h('div', { style: S.blockTitle }, t('block.attention')),
          h('div', { style: S.line },
            `${t('att.unsourced')} ${att.unsourced ?? 0} · ${t('att.unresolved')} ${att.unresolved ?? 0} · ${t('att.unsigned')} ${att.unsigned ?? 0} · ${t('att.orphans')} ${att.orphans ?? 0}`)),

        typeof data.tension === 'string' && data.tension !== ''
          ? h('div', { style: S.line }, `${t('line.tension')}：${data.tension}`)
          : null,
        typeof data.readiness === 'string' && data.readiness !== ''
          ? h('div', { style: S.line }, `${t('line.readiness')}：${data.readiness}`)
          : null,
        data.nextAction !== null && typeof data.nextAction?.reason === 'string'
          ? h('div', { style: S.note }, `${t('line.next')}：${data.nextAction.reason}`)
          : null,
        Array.isArray(data.problems) && data.problems.length > 0
          ? h('div', { style: S.note }, `${t('line.problems')}：${data.problems.length}\n${data.problems.slice(0, 5).map((p) => `· ${p.message ?? p}`).join('\n')}`)
          : null);
    }

    /* ------------------------------------------------------------ register */

    return {
      inject: ['slots'],
      apply(ctx) {
        // Register the dictionary for the namespace; a missing locale service
        // must not stop the view (t falls back to a local identity).
        const locale = ctx.get?.('locale');
        let t = (key) => DICT.en[key] ?? key;
        let disposeLocale;
        if (locale !== undefined && typeof locale.register === 'function') {
          try {
            // Register once through ctx.effect; capture the disposer only if
            // register() returned one (do not register the same namespace twice).
            const register = () => locale.register(NS, DICT);
            disposeLocale = typeof ctx.effect === 'function'
              ? ctx.effect(register, 'research-desk: locale')
              : register();
            const bound = typeof locale.bind === 'function' ? locale.bind(NS) : null;
            if (bound !== null) t = bound;
          } catch (error) {
            console.warn('research-desk: locale dictionary not registered', error);
          }
        }
        // ctx.effect already owns disposal; nothing further to do here.
        const View = (props) => h(StatusView, { block: props.block, phase: props.phase, t: props.t ?? t });
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'rd_status',
          locale: NS,
        }, View));
      },
    };
  },
});
