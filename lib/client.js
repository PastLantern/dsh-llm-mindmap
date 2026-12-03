window.__ModuleLoader__.load({
  id: 'dsh-llm-mindmap',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react');
    const id = 'dsh-llm-mindmap';
    const SAFE_ID = /^[a-zA-Z0-9_-]{1,100}$/;
    const CHANNEL = 'llm-mindmap-updates';
    const url = (sessionId, panel = false, nonce = '') => '/llm-mindmap?' + new URLSearchParams({
      ...(sessionId ? { sessionId } : {}), ...(panel ? { panel: '1' } : {}), ...(nonce ? { _v: nonce } : {}),
    });
    async function request(endpoint, params, body) {
      const response = await fetch('/llm-mindmap/api/' + endpoint + '?' + new URLSearchParams(params), body === undefined ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const value = await response.json();
      if (!response.ok) throw Object.assign(new Error(value.error), { status: response.status });
      return value;
    }
    const broadcast = data => { try { const channel = new BroadcastChannel(CHANNEL); channel.postMessage(data); channel.close(); } catch { /* 旧浏览器 */ } };
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    /* 最近打开的主会话（不是追问会话）：追问会话的「返回主对话」、左侧栏导图都用它 */
    const MAIN_KEY = 'llm-mindmap:lastMain';
    let lastMain = null;
    try { lastMain = JSON.parse(localStorage.getItem(MAIN_KEY) || 'null'); } catch { lastMain = null; }
    const mainListeners = new Set();
    const rememberMain = sessionId => {
      if (!SAFE_ID.test(sessionId ?? '') || sessionId === lastMain) return;
      lastMain = sessionId;
      try { localStorage.setItem(MAIN_KEY, JSON.stringify(sessionId)); } catch { /* 无痕模式 */ }
      mainListeners.forEach(fn => fn(sessionId));
    };

    /* ---------- 和 Harness 顶栏协调的小部件：透明底、继承文字颜色，悬停时浅底 ---------- */
    function Mark({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('circle', { cx: 5, cy: 12, r: 2.2 }), h('circle', { cx: 19, cy: 5, r: 2.2 }), h('circle', { cx: 19, cy: 19, r: 2.2 }),
        h('path', { d: 'M7 12h4c2 0 3-7 6-7M11 12c2 0 3 7 6 7' }));
    }
    function Back({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'm15 6-6 6 6 6' }));
    }
    function Ghost({ title, onClick, children, style, disabled }) {
      const [hover, setHover] = useState(false);
      return h('button', {
        type: 'button', title, 'aria-label': title, onClick, disabled,
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false), onFocus: () => setHover(true), onBlur: () => setHover(false),
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 8px', border: 0, borderRadius: 6,
          background: hover && !disabled ? 'color-mix(in srgb, currentColor 10%, transparent)' : 'transparent',
          color: 'inherit', font: 'inherit', fontSize: 13, lineHeight: 1, cursor: disabled ? 'default' : 'pointer', whiteSpace: 'nowrap',
          opacity: disabled ? 0.5 : 1, ...style,
        },
      }, children);
    }
    const badge = count => h('span', {
      style: { minWidth: 16, height: 16, padding: '0 4px', borderRadius: 8, fontSize: 10.5, fontWeight: 600, lineHeight: '16px', textAlign: 'center', background: '#d97706', color: '#fff', fontVariantNumeric: 'tabular-nums' },
    }, count > 99 ? '99+' : String(count));

    /* ---------- 侧栏里的导图页 ----------
       Harness 的右侧栏按会话各有一套标签，换会话就会换一个导图页、重新加载。
       所以导图页只有一个：iframe 放在插件自己的一层里，盖在当前可见的那个侧栏占位上，
       换会话时只告诉它“现在是哪个会话”，页面不重新加载，也不会动。 */
    function createSeat(go) {
      const CSS_ID = 'dsh-llm-mindmap/seat.css';
      let style = document.head.querySelector(`style[data-plugin-css="${CSS_ID}"]`);
      if (!style) {
        style = document.createElement('style');
        style.setAttribute('data-plugin', 'dsh-llm-mindmap');
        style.setAttribute('data-plugin-css', CSS_ID);
        document.head.append(style);
      }
      style.textContent = '.dsh-lmm-seat{position:fixed;background:var(--dsw-alias-bg-base,#fff)}.dsh-lmm-seat[hidden]{display:none}.dsh-lmm-seat iframe{display:block;width:100%;height:100%;border:0}';
      const bootNonce = String(Date.now());
      document.body.querySelectorAll(':scope > [data-dsh-llm-mindmap-seat]').forEach(el => el.remove());
      const layer = document.createElement('section');
      layer.setAttribute('data-dsh-llm-mindmap-seat', '');
      layer.className = 'dsh-lmm-seat';
      layer.hidden = true;
      layer.innerHTML = '<iframe title="伴学导图"></iframe>';
      document.body.append(layer);
      const frame = layer.querySelector('iframe');
      const spots = new Map();
      let current = null;
      let told;
      let raf = 0;
      let last = '';
      /* 'layer'：一份导图盖在侧栏上；'inline'：盖不上时退回每个侧栏各放一份（换会话会重新加载，但会回到原位置） */
      let mode = 'layer';
      try { if (localStorage.getItem('llm-mindmap:seat') === 'inline') mode = 'inline'; } catch { /* 无痕模式 */ }
      const modeListeners = new Set();
      let checking = false;
      let misses = 0;
      let raised = false;
      let confirmed = false;
      let firstPut = 0;
      const setMode = (next, reason) => {
        if (mode === next) return;
        mode = next;
        console.info('[dsh-llm-mindmap] 侧栏导图改为直接嵌入：' + reason);
        layer.hidden = true;
        frame.removeAttribute('src');
        modeListeners.forEach(fn => fn(mode));
      };
      /* 确认导图层真的露在最上面：侧栏中心点那一格应该是导图的 iframe */
      const onTop = rect => {
        if (typeof document.elementFromPoint !== 'function') return true;
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(rect.height / 2, 120));
        return hit === frame || hit === layer || (hit && layer.contains?.(hit));
      };
      const tell = () => {
        const sessionId = current ? spots.get(current) ?? null : null;
        told = sessionId;
        frame.contentWindow?.postMessage({ type: 'llm-mindmap/session', sessionId }, location.origin);
      };
      frame.addEventListener('load', tell);
      const shown = el => {
        if (!el || !el.isConnected) return null;
        if (typeof el.checkVisibility === 'function') { if (!el.checkVisibility({ checkVisibilityCSS: true })) return null; }
        else if (el.offsetParent === null) return null;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return null;
        const vw = window.innerWidth || 1e9;
        const vh = window.innerHeight || 1e9;
        if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return null;
        if (getComputedStyle(el).visibility === 'hidden') return null;
        return r;
      };
      // 和侧栏同层：取占位外层里最大的 z-index 再加一，这样盖得住侧栏，又不会盖住弹出菜单
      const layerZ = el => {
        let z = 1;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const cs = getComputedStyle(p);
          if (cs.position !== 'static') { const v = parseInt(cs.zIndex, 10); if (!Number.isNaN(v)) z = Math.max(z, v + 1); }
        }
        return z;
      };
      const tick = () => {
        raf = 0;
        if (mode !== 'layer') { layer.hidden = true; return; }
        let pick = null;
        let rect = null;
        if (document.visibilityState === 'visible') {
          for (const el of spots.keys()) { const r = shown(el); if (r) { pick = el; rect = r; } }
        }
        if (!pick) {
          if (!layer.hidden) layer.hidden = true;
          last = '';
          // 侧栏明明有尺寸，导图层却一直找不到它：3 秒后改为直接嵌入
          if (!confirmed && firstPut && Date.now() - firstPut > 3000 && document.visibilityState === 'visible') {
            for (const el of spots.keys()) {
              const r = el?.isConnected ? el.getBoundingClientRect() : null;
              if (r && r.width >= 4 && r.height >= 4) { setMode('inline', '没能定位到侧栏'); return; }
            }
          }
        } else {
          if (pick !== current) { current = pick; raised = false; layer.style.zIndex = String(layerZ(pick)); checking = true; misses = 0; }
          if (!frame.getAttribute('src')) frame.src = url(spots.get(pick), true, bootNonce);
          const key = [rect.left, rect.top, rect.width, rect.height].map(Math.round).join(',');
          if (key !== last) {
            last = key;
            Object.assign(layer.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
            checking = true; misses = 0;
          }
          if (layer.hidden) { layer.hidden = false; checking = true; misses = 0; }
          if (told !== (spots.get(pick) ?? null)) tell();
          if (checking) {
            if (onTop(rect)) { checking = false; confirmed = true; }
            else if (++misses === 20 && !raised) { raised = true; misses = 0; layer.style.zIndex = '2147483000'; }
            else if (raised && misses >= 40) { setMode('inline', '导图层被页面其他部分挡住了'); return; }
          }
        }
        if (spots.size) raf = requestAnimationFrame(tick);
      };
      const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
      const onWindowMessage = event => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
        const { type, sessionId: target } = event.data ?? {};
        if (type === 'llm-mindmap/open-thread' && SAFE_ID.test(target ?? '')) void Promise.resolve(go(target)).catch(() => {});
      };
      window.addEventListener('message', onWindowMessage);
      document.addEventListener('visibilitychange', wake);
      return {
        go,
        nonce: () => bootNonce,
        mode: () => mode,
        onMode(fn) { modeListeners.add(fn); return () => modeListeners.delete(fn); },
        put(el, sessionId) { if (!el) return; if (!firstPut) firstPut = Date.now(); spots.set(el, sessionId ?? null); wake(); },
        drop(el) { if (!el) return; spots.delete(el); if (current === el) current = null; wake(); },
        dispose() {
          if (raf) { cancelAnimationFrame(raf); raf = 0; }
          window.removeEventListener('message', onWindowMessage);
          document.removeEventListener('visibilitychange', wake);
          frame.removeEventListener('load', tell);
          spots.clear();
          modeListeners.clear();
          current = null;
          layer.remove();
        },
      };
    }
    let seat = null;
    function MindMapPane({ sessionId }) {
      const ref = useRef(null);
      const frame = useRef(null);
      const [mode, setMode] = useState(() => seat.mode());
      const [src] = useState(() => url(sessionId, true, seat.nonce()));
      useEffect(() => seat.onMode(setMode), []);
      useEffect(() => {
        if (mode !== 'layer') return undefined;
        const el = ref.current;
        seat.put(el, sessionId);
        return () => seat.drop(el);
      }, [sessionId, mode]);
      // 直接嵌入时：告诉页面当前会话，接住页面发来的「打开追问会话」
      useEffect(() => {
        if (mode !== 'inline') return undefined;
        frame.current?.contentWindow?.postMessage({ type: 'llm-mindmap/session', sessionId: sessionId ?? null }, location.origin);
        const onMessage = event => {
          if (event.origin !== location.origin || !frame.current || event.source !== frame.current.contentWindow) return;
          const { type, sessionId: target } = event.data ?? {};
          if (type === 'llm-mindmap/open-thread' && SAFE_ID.test(target ?? '')) void Promise.resolve(seat.go(target)).catch(() => {});
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
      }, [sessionId, mode]);
      const box = { display: 'block', width: '100%', height: '100%', minHeight: 400, border: 0 };
      if (mode === 'inline') {
        return h('iframe', {
          ref: frame, title: '伴学导图', src, style: box,
          onLoad: () => frame.current?.contentWindow?.postMessage({ type: 'llm-mindmap/session', sessionId: sessionId ?? null }, location.origin),
        });
      }
      return h('div', { ref, style: box });
    }
    function TabTitle({ useTabInfo }) {
      const info = typeof useTabInfo === 'function' ? useTabInfo() : null;
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } }, h(Mark, { size: 15 }), info?.tab?.title ?? '伴学导图');
    }
    function GuideIcon({ className }) {
      return h('svg', { className, width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('circle', { cx: 5, cy: 12, r: 2.2 }), h('circle', { cx: 19, cy: 5, r: 2.2 }), h('circle', { cx: 19, cy: 19, r: 2.2 }),
        h('path', { d: 'M7 12h4c2 0 3-7 6-7M11 12c2 0 3 7 6 7' }));
    }

    function usePending(sessionId) {
      const [count, setCount] = useState(0);
      useEffect(() => {
        let alive = true;
        const load = () => {
          if (document.visibilityState !== 'visible') return;
          request('revision', sessionId ? { sessionId } : {}).then(value => { if (alive) setCount(value.pending ?? 0); }).catch(() => {});
        };
        load();
        const timer = setInterval(load, 6000);
        const channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = load;
        document.addEventListener('visibilitychange', load);
        return () => { alive = false; clearInterval(timer); channel.close(); document.removeEventListener('visibilitychange', load); };
      }, [sessionId]);
      return count;
    }

    function useThread(sessionId) {
      const [info, setInfo] = useState(null);
      useEffect(() => {
        let alive = true;
        setInfo(null);
        if (sessionId) request('session/thread', { sessionId }).then(value => {
          if (!alive) return;
          setInfo(value.thread);
          if (!value.thread) rememberMain(sessionId);
        }).catch(() => {});
        return () => { alive = false; };
      }, [sessionId]);
      return info;
    }

    /* ---------- 会话顶栏：一个图标按钮；在追问会话里多显示来源和「回到原会话」 ---------- */
    function MindMapEntry({ sessionId, open, jump }) {
      const pending = usePending(sessionId);
      const thread = useThread(sessionId);
      const [error, setError] = useState('');
      const where = thread ? [thread.nodeTitle, thread.section ? '§' + thread.section.num : '', thread.problemTitle].filter(Boolean).join(' › ') : '';
      // 原会话优先；旧版本留下的追问没记原会话，就回最近打开的主会话
      const origin = thread?.originSessionId && thread.originSessionId !== sessionId ? thread.originSessionId : null;
      const fallback = lastMain && lastMain !== sessionId ? lastMain : null;
      const target = origin || fallback;
      const back = async () => {
        setError('');
        try { await jump(target); } catch {
          if (origin && fallback && fallback !== origin) { try { await jump(fallback); return; } catch { /* 都不在了 */ } }
          setError('原来的会话已经不在了');
        }
      };
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 2, minWidth: 0 } },
        thread ? h('span', {
          title: (thread.archived ? '这一轮已归档 · ' : '') + where + (thread.quote ? `\n「${thread.quote}」` : ''),
          style: { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: 380, padding: '0 6px', fontSize: 12.5, opacity: 0.75 },
        },
        h('span', { style: { whiteSpace: 'nowrap' } }, thread.archived ? '追问（已归档）' : '追问自'),
        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, where + (thread.quote ? ` 「${thread.quote}」` : ''))) : null,
        thread && target ? h(Ghost, { title: origin ? '回到发起这条追问的会话' : '回到最近打开的主会话', onClick: back }, h(Back, null), '返回主对话') : null,
        error ? h('span', { role: 'alert', style: { fontSize: 12, opacity: 0.8, padding: '0 4px' } }, error) : null,
        h(Ghost, { title: pending ? `伴学导图 · ${pending} 条待审` : '伴学导图', onClick: open, style: { padding: pending ? '0 6px 0 7px' : '0 7px' } },
          h(Mark, null), pending ? badge(pending) : null));
    }

    /* ---------- 聊天里的提案卡片 ---------- */
    const decisionLabels = { pending: '待审', accepted: '已收录', rejected: '已驳回' };
    const proposalFields = {
      append_note_block: ['blockTitle', 'content'], upsert_node: ['title', 'summary'],
      promote_block: ['targetTitle', 'targetSummary'], attach_problem: ['title', 'canonicalQuestion'],
      append_variant: ['variantTitle', 'answerNotes'],
    };
    const line = 'color-mix(in srgb, currentColor 16%, transparent)';

    function ProposalCard({ sessionId, vaultId, proposalId }) {
      const [snapshot, setSnapshot] = useState(null);
      const [draft, setDraft] = useState(null);
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      const requestKey = 'proposals/' + proposalId;
      const status = snapshot?.proposal.status;
      useEffect(() => {
        let alive = true;
        const refresh = async () => {
          try {
            const next = await request(requestKey, { sessionId, vaultId });
            if (alive) setSnapshot(previous => !previous || next.revision >= previous.revision ? next : previous);
          } catch (error) {
            if (alive && error.status !== 404) setError(error.message);
          }
        };
        const channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = () => void refresh();
        void refresh();
        const timer = status === 'pending' ? setInterval(refresh, 2500) : null;
        return () => { alive = false; clearInterval(timer); channel.close(); };
      }, [sessionId, vaultId, proposalId, status]);
      if (!snapshot) return null;
      const proposal = snapshot.proposal;
      const [titleKey, contentKey] = proposalFields[proposal.kind];
      const title = proposal.payload[titleKey] || '伴学导图提案';

      async function review(decision) {
        if (busy || status !== 'pending') return;
        setBusy(true);
        setError('');
        try {
          const answer = await request(requestKey + '/' + decision, { sessionId, vaultId }, {
            expectedRevision: snapshot.revision, ...(draft && decision === 'accept' ? { edits: draft } : {}),
          });
          setSnapshot({ revision: answer.revision, proposal: answer.result });
          if (decision === 'accept' && draft && Object.keys(draft).some(key => answer.result.payload[key] !== draft[key])) {
            setError('提案已在别处收录，你的修改没有生效，可以复制后自己补上。');
          } else setDraft(null);
          broadcast({ vaultId, proposalId });
        } catch (error) {
          if (error.status === 409) {
            const current = await request(requestKey, { sessionId, vaultId });
            setSnapshot(current);
            setError(current.proposal.status === 'pending' ? '内容刚更新过，你的修改还在，再点一次就行。' : '这条提案已经处理过了。');
          } else setError(error.message);
        } finally {
          setBusy(false);
        }
      }

      const field = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '6px 8px', border: '1px solid ' + line, borderRadius: 6, background: 'transparent', color: 'inherit', font: 'inherit' };
      return h('section', {
        'data-mindmap-proposal': proposalId, 'data-vault-id': vaultId, 'data-status': status,
        style: { border: '1px solid ' + line, borderRadius: 10, padding: '10px 12px', marginBlock: 8, maxWidth: 620, overflowWrap: 'anywhere', fontSize: 13.5 },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, opacity: 0.75 } }, h(Mark, { size: 14 }), '伴学导图提案', h('span', { role: 'status', style: { marginLeft: 'auto' } }, decisionLabels[status])),
      h('strong', { style: { display: 'block', margin: '6px 0 4px', fontSize: 14 } }, title),
      h('p', { style: { margin: '0 0 6px', opacity: 0.8 } }, proposal.rationale),
      proposal.payload[contentKey] && !draft ? h('p', { style: { margin: 0, whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto' } }, proposal.payload[contentKey]) : null,
      draft ? h('div', { style: { display: 'grid', gap: 8 } },
        h('label', null, '标题', h('input', { 'aria-label': '提案标题', value: draft[titleKey], readOnly: status !== 'pending', style: field, onChange: event => setDraft({ ...draft, [titleKey]: event.target.value }) })),
        h('label', null, '正文', h('textarea', { 'aria-label': '提案正文', value: draft[contentKey], rows: 5, readOnly: status !== 'pending', style: field, onChange: event => setDraft({ ...draft, [contentKey]: event.target.value }) }))) : null,
      error ? h('p', { role: 'alert', style: { margin: '6px 0 0' } }, error) : null,
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8, marginLeft: -6 } },
        status === 'pending' ? [
          h(Ghost, { key: 'accept', disabled: busy, onClick: () => void review('accept'), style: { fontWeight: 600 } }, draft ? '确认收录' : '收录'),
          h(Ghost, { key: 'edit', disabled: busy, onClick: () => setDraft(draft ? null : { [titleKey]: proposal.payload[titleKey] ?? '', [contentKey]: proposal.payload[contentKey] ?? '' }) }, draft ? '取消修改' : '修改后收录'),
          h(Ghost, { key: 'reject', disabled: busy, onClick: () => void review('reject') }, '驳回'),
        ] : null,
        h('a', { href: url(sessionId) + '&vaultId=' + encodeURIComponent(vaultId) + '&view=proposals', target: '_blank', rel: 'noopener', style: { alignSelf: 'center', fontSize: 12.5, color: 'inherit', opacity: 0.7, marginLeft: 6 } }, '在伴学导图中查看')));
    }

    /* ---------- 每轮回答下面：「存到导图」 ---------- */
    function SaveTurn({ sessionId, turn, throughSeq, openMap }) {
      const [state, setState] = useState('');
      const save = async () => {
        setState('busy');
        try {
          const { text } = await request('session/turn-text', { sessionId, turn, throughSeq });
          if (!text?.trim()) { setState('empty'); return; }
          localStorage.setItem('llm-mindmap:pendingDraft', JSON.stringify({ sessionId, text, at: Date.now() }));
          broadcast({ type: 'llm-mindmap/draft' });
          openMap();
          setState('done');
          setTimeout(() => setState(''), 4000);
        } catch {
          setState('error');
        }
      };
      const label = { busy: '正在读取…', done: '已在伴学导图里打开草稿', empty: '这一轮没有可保存的文字', error: '没读到这一轮的回答' }[state] || '存到导图';
      return h(Ghost, { title: '把这条回答整理成提案，确认后写进伴学导图', onClick: save, disabled: state === 'busy', style: { height: 26, fontSize: 12.5, opacity: 0.7, marginLeft: -8 } }, h(Mark, { size: 14 }), label);
    }

    function ProposalTurn({ sessionId, turn, seq, openMap }) {
      const [refs, setRefs] = useState([]);
      const turnNumber = turn?.turn;
      const throughSeq = turn?.end?.seq ?? seq;
      const valid = Number.isSafeInteger(turnNumber) && Number.isSafeInteger(throughSeq);
      useEffect(() => {
        let alive = true;
        if (valid) {
          request('session/proposals', { sessionId, turn: turnNumber, throughSeq })
            .then(result => { if (alive) setRefs(result.proposals); }).catch(() => {});
        }
        return () => { alive = false; };
      }, [sessionId, turnNumber, throughSeq]);
      if (!valid) return null;
      return h('div', { style: { display: 'grid', gap: 2, justifyItems: 'start' } },
        ...refs.map(ref => h(ProposalCard, { key: ref.proposalId, sessionId, ...ref })),
        h(SaveTurn, { key: 'save', sessionId, turn: turnNumber, throughSeq, openMap }));
    }

    function apply(ctx) {
      const open = () => ctx.sidebarRight.openTab('llm-mindmap');
      /* 跳到另一个会话：Harness 新打开的会话默认不带右侧栏，对话会铺满全屏；
         跳过去以后把导图侧栏重新打开，导图停在原来的笔记上。 */
      const go = async (target, { keepSidebar = true } = {}) => {
        await ctx.uiWorkspace.openSession(target);
        if (!keepSidebar) return;
        try { open(); } catch { /* 侧栏还没准备好 */ }
        await sleep(300);
        try { open(); } catch { /* 忽略 */ }
      };
      const jump = target => go(target);
      ctx.effect(() => ctx.locale.register('llmMindmap', {
        zh: { title: '伴学导图', guide: '知识导图、按节编号的笔记和划词追问' },
        en: { title: 'Learning mind map', guide: 'Mind map, numbered notes and quote follow-ups' },
      }));
      const t = ctx.locale.bind('llmMindmap');
      seat = createSeat(go);
      ctx.effect(() => () => {
        seat?.dispose();
        seat = null;
      });
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id, kind: 'llm-mindmap', priority: 'builtin',
        title: () => t('title'), keepMounted: true,
        // 右侧栏「+」菜单里的入口
        guide: [{ id: 'llm-mindmap', order: 30, title: () => t('title'), description: () => t('guide'), icon: GuideIcon }],
      }));
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title', key: id,
      }, TabTitle)));
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab', key: id,
        inject: sessionId => ({ sessionId }),
      }, MindMapPane)));
      ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
        name: 'conversation.session.header.actions', id, order: 16,
        inject: sessionId => ({ sessionId, open, jump }),
      }, MindMapEntry)));
      ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
        name: 'conversation.chat.turnTail', id: 'llm-mindmap-proposals',
        inject: sessionId => ({ sessionId, openMap: open }),
      }, ProposalTurn)));
      // 全屏导图页开在别的标签里：它发来的「打开追问会话」由这里跳转
      ctx.effect(() => {
        const channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = event => {
          const data = event.data ?? {};
          if (data.type === 'llm-mindmap/open-thread' && SAFE_ID.test(data.sessionId ?? '')) void go(data.sessionId).catch(() => {});
        };
        return () => channel.close();
      });
    }

    return { apply, inject: ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace'] };
  },
});
