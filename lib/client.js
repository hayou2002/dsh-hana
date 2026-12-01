// dsh-hana — browser half.
//
// 1) showcard: conversation.chat.markdown.fence 的 'hana-card' HOC 层
// 2) settings.section: 记忆/经验设置面板(视觉与交互对齐「外观插件」dsh-appearance:
//    720 宽居中页面 + 卡片分区 + Row(左标签/说明、右控件) + 宿主 CSS 令牌)
// 顶层只注册 factory;副作用留在 apply();平铺导出 apply/inject。

window.__ModuleLoader__.load({
  id: 'dsh-hana',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;

    var VERSION = '0.1.4';
    var GLOBAL_KEY = '__DSH_HANA__';
    var FENCE_LANG = 'hana-card';
    var MAX_HEIGHT = 900;
    var SETTINGS_ID = 'dsh-hana';
    var CLEANUP_ID = 'dsh-cleanup';

    // ────────────────────────── HTTP ──────────────────────────

    function apiGet(path) {
      return fetch(path, { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          if (!r.ok) throw new Error((body && body.error) || ('HTTP ' + r.status));
          return body;
        });
      });
    }
    function apiPut(path, payload) {
      return fetch(path, {
        method: 'PUT', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          if (!r.ok) throw new Error((body && body.error) || ('HTTP ' + r.status));
          return body;
        });
      });
    }

    // ────────────────────────── showcard 围栏 ──────────────────────────

    function buildDocument(code) {
      var safe = String(code || '');
      return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<style>' +
        ':root{--font-serif:\'EB Garamond\',\'Noto Serif SC\',serif;--font-ui:system-ui,sans-serif;--font-mono:ui-monospace,monospace;' +
        '--bg-card:transparent;--text:#1f2328;--text-light:#454f5b;--text-muted:#6b7280;--border:#d8dee5;' +
        '--accent:#4d7ea8;--accent-hover:#3d688c;--accent-light:rgba(77,126,168,0.08);--accent-rgb:77,126,168;' +
        '--green:#4a6b4a;--danger:#8b2c1f;--bg-muted:rgba(0,0,0,0.04);' +
        '--radius-chat-card:6px;--radius-chat-card-inner:4px;--space-xs:4px;--space-sm:8px;--space-md:16px;--space-lg:24px}' +
        '*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}' +
        'html{background:var(--bg-card,transparent);color:var(--text);scrollbar-width:none;-ms-overflow-style:none}' +
        'html::-webkit-scrollbar,body::-webkit-scrollbar{width:0;height:0}' +
        'body{padding:12px 16px;font-family:var(--font-serif);font-size:14px;line-height:1.65}' +
        'h1{font-size:1.35rem;font-weight:500;line-height:1.25;margin:0 0 .6em}' +
        'h2{font-size:1.1rem;font-weight:500;line-height:1.3;margin:.8em 0 .4em;border-left:2px solid var(--accent);padding-left:8px}' +
        'h3{font-size:.95rem;font-weight:500;line-height:1.35;margin:.6em 0 .3em}' +
        'p{margin:.4em 0}small{font-size:.75rem;color:var(--text-muted)}' +
        'strong{font-weight:500;color:var(--accent)}a{color:var(--accent);text-decoration:none}' +
        'hr{border:none;border-top:.5px solid var(--border);margin:.8em 0}' +
        'table{width:100%;border-collapse:collapse;font-size:.85rem;margin:.6em 0}' +
        'th{text-align:left;font-weight:500;color:var(--text-light);padding:6px 8px;border-bottom:1px solid var(--border)}' +
        'td{padding:5px 8px;border-bottom:.5px solid rgba(0,0,0,.06)}' +
        'ul,ol{padding-left:18px;margin:.4em 0}li{margin:.15em 0}li::marker{color:var(--accent)}' +
        'pre{background:var(--bg-muted);border:.5px solid var(--border);border-radius:4px;padding:8px 12px;overflow-x:auto}' +
        'code{font-family:var(--font-mono);font-size:.82rem}' +
        'blockquote{border-left:2px solid var(--accent);padding:4px 0 4px 12px;color:var(--text-muted);font-style:italic;margin:.5em 0}' +
        'svg{display:block;width:100%;max-width:100%}svg text{font-family:var(--font-serif)}' +
        '.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}' +
        '</style></head><body>' + safe +
        '<script>(function(){var NS="hana.card-resize",last=0;' +
        'function r(){var h=document.documentElement.scrollHeight;if(h!==last){last=h;window.parent.postMessage({type:NS,height:h},"*")}}' +
        'if(document.readyState==="complete")r();else window.addEventListener("load",r);' +
        'try{new ResizeObserver(function(){r()}).observe(document.body)}catch(e){}' +
        'window.addEventListener("message",function(e){if(e.data==="hana.card-ping"){last=0;r()}})})();<' + '/script>' +
        '</body></html>';
    }

    function CardFence(props) {
      if (!props || props.streaming) return props ? props.children : null;
      var code = props.code;
      var srcDoc = React.useMemo(function () { return buildDocument(code); }, [code]);
      var hs = React.useState(240); var height = hs[0]; var setHeight = hs[1];
      var frameRef = React.useRef(null);
      React.useEffect(function () {
        function onMessage(event) {
          var frame = frameRef.current;
          if (!frame || event.source !== frame.contentWindow) return;
          if (!event.data || event.data.type !== 'hana.card-resize') return;
          var n = Number(event.data.height);
          if (Number.isFinite(n) && n > 0) setHeight(Math.min(MAX_HEIGHT, Math.ceil(n) + 2));
        }
        window.addEventListener('message', onMessage);
        return function () { window.removeEventListener('message', onMessage); };
      }, []);
      React.useEffect(function () {
        var id = setTimeout(function () { try { var f = frameRef.current; if (f && f.contentWindow) f.contentWindow.postMessage('hana.card-ping', '*'); } catch (e) {} }, 300);
        return function () { clearTimeout(id); };
      }, [srcDoc]);
      return h('div', { style: { width: '100%', borderRadius: 'var(--dsw-radius-md, 8px)', overflow: 'hidden', border: '0.5px solid var(--dsw-alias-border-l2, rgba(0,0,0,0.1))' } },
        h('iframe', { ref: frameRef, srcDoc: srcDoc, sandbox: 'allow-scripts', scrolling: height >= MAX_HEIGHT ? 'auto' : 'no', style: { width: '100%', height: height + 'px', border: '0', display: 'block', background: 'transparent' }, title: props.title || 'Interactive card' }));
    }

    // ────────────────────────── 设计令牌与原子组件(对齐 dsh-appearance) ──────────────────────────

    var C = {
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      secondary: 'var(--dsw-alias-label-secondary, #55606b)',
      tertiary: 'var(--dsw-alias-label-tertiary, #6b7280)',
      border1: 'var(--dsw-alias-border-l1, #eef0f2)',
      border2: 'var(--dsw-alias-border-l2, #e3e6ea)',
      border3: 'var(--dsw-alias-border-l3, #cfd4da)',
      accent: 'var(--dsw-alias-state-business-primary, #4d7ea8)',
      accentSoft: 'var(--dsw-alias-interactive-bg-active, rgba(77,126,168,0.12))',
      bg1: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      bg2: 'var(--dsw-alias-bg-layer-2, #f6f7f9)',
      cardFill: 'var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #ffffff))',
      danger: 'var(--dsw-alias-state-error-primary, #b3261e)',
      radiusSm: 'var(--dsw-radius-sm, 8px)',
      radiusMd: 'var(--dsw-radius-md, 10px)',
      radiusLg: 'var(--dsw-radius-lg, 12px)',
      font: 'var(--dsw-font-ui, system-ui, -apple-system, "Segoe UI", sans-serif)',
      mono: 'var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace)',
    };

    var S = {
      page: { maxWidth: 720, margin: '0 auto', padding: '4px 0 56px', display: 'flex', flexDirection: 'column', gap: 20, color: C.text, fontSize: 14, lineHeight: 1.6, fontFamily: C.font },
      header: { display: 'flex', flexDirection: 'column', gap: 4 },
      h1: { margin: 0, fontSize: 18, fontWeight: 600, letterSpacing: '-0.01em' },
      lead: { margin: 0, color: C.tertiary, fontSize: 13 },
      notice: { margin: '6px 0 0', fontSize: 12, color: C.accent },
      card: { border: '1px solid ' + C.border2, background: C.cardFill, borderRadius: C.radiusLg, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 14 },
      h2: { margin: 0, fontSize: 14, fontWeight: 600 },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20 },
      rowText: { minWidth: 0, flex: '1 1 auto' },
      rowControl: { flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' },
      label: { fontSize: 13, fontWeight: 500 },
      hint: { fontSize: 12, color: C.tertiary, marginTop: 2 },
      divider: { height: 1, background: C.border1, margin: '2px 0' },
      control: { background: C.bg1, color: C.text, border: '1px solid ' + C.border2, borderRadius: C.radiusSm, padding: '5px 8px', fontSize: 13, fontFamily: 'inherit', minWidth: 160, boxSizing: 'border-box' },
      controlFull: { background: C.bg1, color: C.text, border: '1px solid ' + C.border2, borderRadius: C.radiusSm, padding: '6px 9px', fontSize: 13, fontFamily: 'inherit', width: '100%', minWidth: 0, boxSizing: 'border-box' },
      controlNarrow: { background: C.bg1, color: C.text, border: '1px solid ' + C.border2, borderRadius: C.radiusSm, padding: '5px 8px', fontSize: 13, fontFamily: 'inherit', width: 96, textAlign: 'center', boxSizing: 'border-box', fontVariantNumeric: 'tabular-nums' },
      mono: { fontFamily: C.mono, fontSize: 12 },
      btn: { background: C.bg1, color: C.text, border: '1px solid ' + C.border2, borderRadius: C.radiusSm, padding: '5px 10px', fontSize: 13, fontFamily: 'inherit', cursor: 'pointer' },
      btnPrimary: { background: C.accent, color: '#fff', border: '1px solid ' + C.accent, borderRadius: C.radiusSm, padding: '5px 12px', fontSize: 13, fontFamily: 'inherit', cursor: 'pointer', fontWeight: 500 },
      btnDanger: { background: 'transparent', color: C.danger, border: '1px solid ' + C.border2, borderRadius: C.radiusSm, padding: '4px 10px', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer' },
      iconBtn: { width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: C.tertiary, cursor: 'pointer', borderRadius: 6, fontSize: 14, lineHeight: 1, flex: '0 0 auto' },
      btnRowEnd: { display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end', marginTop: 2 },
      block: { display: 'flex', flexDirection: 'column', gap: 4 },
      field: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
      fieldLabel: { fontSize: 12, fontWeight: 500, color: C.secondary },
      textarea: { width: '100%', boxSizing: 'border-box', minHeight: 92, resize: 'vertical', background: C.bg1, color: C.text, border: '1px solid ' + C.border2, borderRadius: C.radiusSm, padding: 10, fontSize: 12, lineHeight: 1.55, fontFamily: C.mono },
      list: { border: '1px solid ' + C.border2, borderRadius: C.radiusSm, overflow: 'hidden', background: C.bg1 },
      listRow: { display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', borderTop: '1px solid ' + C.border1 },
      listRowFirst: { borderTop: 'none' },
      empty: { padding: '14px 12px', color: C.tertiary, fontSize: 12, textAlign: 'center' },
      addRow: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 2 },
      addRowInput: { flex: '1 1 auto', minWidth: 0 },
      count: { fontSize: 12, color: C.tertiary, flex: '0 0 auto' },
      expCard: { display: 'flex', flexDirection: 'column', gap: 8, padding: 12, border: '1px solid ' + C.border2, borderRadius: C.radiusSm, background: C.bg1 },
      expHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
      foot: { color: C.tertiary, fontSize: 11, fontFamily: C.mono, wordBreak: 'break-all' },
    };

    function Card(props) {
      return h('section', { style: S.card },
        props.title ? h('h2', { style: S.h2 }, props.title) : null,
        props.children);
    }
    /** 行式布局:左侧标题+说明,右侧控件(与外观插件一致)。 */
    function Row(props) {
      return h('div', { style: S.row },
        h('div', { style: S.rowText },
          h('div', { style: S.label }, props.title),
          props.hint ? h('div', { style: S.hint }, props.hint) : null),
        h('div', { style: S.rowControl }, props.children));
    }
    function switchToggle(on, onChange) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': !!on,
        onClick: function () { onChange(!on); },
        style: {
          width: 42, height: 24, borderRadius: 12, border: 'none', cursor: 'pointer',
          position: 'relative', padding: 0, flex: '0 0 auto',
          background: on ? C.accent : C.border3, transition: 'background .16s',
        },
      }, h('span', { style: {
        position: 'absolute', top: 2, left: on ? 20 : 2, width: 20, height: 20,
        borderRadius: '50%', background: '#fff', transition: 'left .16s', boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
      } }));
    }
    function inp(value, onChange, opts) {
      opts = opts || {};
      return h('input', {
        style: opts.full ? S.controlFull : S.control,
        value: value == null ? '' : String(value),
        placeholder: opts.placeholder || '',
        type: opts.type || 'text',
        spellCheck: false,
        onChange: function (e) { onChange(e.target.value); },
        onKeyDown: opts.onKeyDown,
      });
    }
    function numInput(value, onChange) {
      return h('input', {
        type: 'number', style: S.controlNarrow,
        value: value == null ? '' : String(value),
        onChange: function (e) { onChange(e.target.value === '' ? '' : Number(e.target.value)); },
      });
    }
    function btn(text, onClick, primary) {
      return h('button', { type: 'button', style: primary ? S.btnPrimary : S.btn, onClick: onClick }, text);
    }
    function FieldBlock(props) {
      return h('div', { style: S.field },
        h('div', { style: S.fieldLabel }, props.label),
        props.hint ? h('div', { style: S.hint }, props.hint) : null,
        props.children);
    }

    // ────────────────────────── 设置面板 ──────────────────────────

    function SettingsPage() {
      var st = React.useState(null); var state = st[0]; var setState = st[1];
      var md = React.useState(null); var models = md[0]; var setModels = md[1];
      var dr = React.useState({}); var draft = dr[0]; var setDraft = dr[1];
      var me = React.useState(null); var memDraft = me[0]; var setMemDraft = me[1];
      var ec = React.useState([]); var expCats = ec[0]; var setExpCats = ec[1];
      var np = React.useState(''); var newPin = np[0]; var setNewPin = np[1];
      var nc = React.useState(''); var newCat = nc[0]; var setNewCat = nc[1];
      var ms = React.useState(''); var msg = ms[0]; var setMsg = ms[1];
      var sc = React.useState({}); var syncDraft = sc[0]; var setSyncDraft = sc[1];
      var sm = React.useState(''); var syncMsg = sm[0]; var setSyncMsg = sm[1];

      function patchDraft(patch) { var n = Object.assign({}, draft); for (var k in patch) n[k] = patch[k]; setDraft(n); return n; }

      function load() {
        apiGet('api/dsh-hana/state').then(function (d) {
          setState(d); setDraft(Object.assign({}, d.config));
          setMemDraft(Object.assign({}, d.memory || {}));
          setExpCats(JSON.parse(JSON.stringify(d.experience || [])));
          setSyncDraft(Object.assign({}, (d.sync && d.sync.config) || {}));
        }).catch(function (e) { setMsg('加载失败: ' + e.message); });
        apiGet('api/dsh-hana/models').then(function (d) { setModels(d); }).catch(function () { setModels({ providers: [] }); });
      }
      React.useEffect(function () { load(); }, []);

      function saveConfig(extra) {
        var merged = Object.assign({}, draft, extra || {});
        var keys = ['memoryEnabled', 'experienceEnabled', 'autoCompile', 'provider', 'model', 'turnsPerSummary', 'dailyWindowDays', 'maxMemoryChars', 'experienceMaxChars'];
        var patch = {}; keys.forEach(function (k) { if (merged[k] !== undefined) patch[k] = merged[k]; });
        apiPut('api/dsh-hana/config', patch).then(function (d) {
          setState(function (prev) { return Object.assign({}, prev, { config: d.config }); });
          setMsg('配置已保存(即时生效)');
        }).catch(function (e) { setMsg('保存失败: ' + e.message); });
      }
      function toggleConfig(key, value) { patchDraft({ [key]: value }); saveConfig({ [key]: value }); }
      function runCompile() {
        setMsg('整理中…');
        fetch('api/dsh-hana/compile', { method: 'POST', credentials: 'same-origin' })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) throw new Error(b.error || ('HTTP ' + r.status)); return b; }); })
          .then(function (b) {
            var res = (b && b.result) || {};
            setMsg('整理完成: 摘要 ' + (res.summarized || 0) + ' 条' + (res.todayCompiled ? ',今日已更新' : '') + (res.skipped ? '(已是最新)' : ''));
            load();
          })
          .catch(function (e) { setMsg('整理失败: ' + e.message); });
      }
      function savePins(items) {
        apiPut('api/dsh-hana/pins', { items: items }).then(function (d) {
          setState(function (prev) { return Object.assign({}, prev, { pins: d.pins }); });
          setMsg('置顶记忆已保存');
        }).catch(function (e) { setMsg('保存失败: ' + e.message); });
      }
      function saveMemory() {
        apiPut('api/dsh-hana/memory', { sections: memDraft }).then(function (d) { setMemDraft(Object.assign({}, d.memory)); setMsg('汇编记忆已保存'); }).catch(function (e) { setMsg('保存失败: ' + e.message); });
      }
      function saveExperience() {
        var cats = expCats.map(function (c) { return { name: c.name, entries: (c.entries || []).filter(function (x) { return String(x).trim(); }) }; }).filter(function (c) { return c.name && c.entries.length; });
        apiPut('api/dsh-hana/experience', { categories: cats }).then(function (d) { setExpCats(JSON.parse(JSON.stringify(d.experience || []))); setMsg('经验库已保存'); }).catch(function (e) { setMsg('保存失败: ' + e.message); });
      }
      function patchSync(patch) { var n = Object.assign({}, syncDraft); for (var k in patch) n[k] = patch[k]; setSyncDraft(n); }
      function saveSync() {
        var keys = ['endpoint', 'bucket', 'region', 'prefix', 'accessKey', 'secretKey', 'pathStyle', 'enabled'];
        var patch = {}; keys.forEach(function (k) { if (syncDraft[k] !== undefined && syncDraft[k] !== '') patch[k] = syncDraft[k]; });
        apiPut('api/dsh-hana/sync', patch).then(function (d) { setSyncDraft(Object.assign({}, d.config)); setSyncMsg('同步配置已保存'); }).catch(function (e) { setSyncMsg('保存失败: ' + e.message); });
      }
      function doSync(op) {
        setSyncMsg(op === 'push' ? '推送中…' : op === 'pull' ? '拉取中…' : op === 'prune' ? '清理中…' : '合并中…');
        fetch('api/dsh-hana/sync/' + op, { method: 'POST', credentials: 'same-origin' })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) throw new Error(b.error || ('HTTP ' + r.status)); return b; }); })
          .then(function (b) { setSyncMsg(op + ' 完成: ' + JSON.stringify(b.result || {})); })
          .catch(function (e) { setSyncMsg(op + ' 失败: ' + e.message); });
      }

      if (!state) return h('div', { style: S.page }, h('div', { style: S.hint }, msg || '加载中…'));

      var cfg = draft;
      var providers = (models && models.providers) || [];
      var curProv = providers.filter(function (p) { return p.id === cfg.provider; })[0];
      var curModels = (curProv && curProv.models) || [];

      var providerControl;
      if (providers.length) {
        providerControl = h('select', { style: S.control, value: cfg.provider || '', onChange: function (e) {
          var id = e.target.value; var prov = providers.filter(function (p) { return p.id === id; })[0];
          var keepModel = prov && prov.models && prov.models.some(function (m) { return m.id === cfg.model; });
          patchDraft({ provider: id, model: keepModel ? cfg.model : (prov && prov.models && prov.models[0] ? prov.models[0].id : '') });
        } }, providers.map(function (p) { return h('option', { key: p.id, value: p.id }, p.label || p.id); }));
      } else {
        providerControl = inp(cfg.provider, function (v) { patchDraft({ provider: v }); }, { placeholder: 'provider' });
      }
      var modelControl;
      if (curModels.length) {
        modelControl = h('select', { style: S.control, value: cfg.model || '', onChange: function (e) { patchDraft({ model: e.target.value }); } },
          curModels.map(function (m) { return h('option', { key: m.id, value: m.id }, m.name || m.id); }));
      } else {
        modelControl = inp(cfg.model, function (v) { patchDraft({ model: v }); }, { placeholder: 'model' });
      }
      var modelHint = providers.length ? (curModels.length ? '' : '该 provider 未返回可选模型，可手填 model') : '未获取到 DSH 的模型配置，可手填 provider/model';

      var memoryCard = h(Card, { title: '记忆' },
        h(Row, { title: '启用记忆', hint: '注入置顶与长期记忆，并提供记忆工具；关闭后不再读写记忆。' },
          switchToggle(!!cfg.memoryEnabled, function (v) { toggleConfig('memoryEnabled', v); })),
        h('div', { style: S.divider }),
        h(Row, { title: '自动编译', hint: '每轮对话结束自动整理（每 N 轮摘要，会话结束补一次）；关闭则完全不调用模型。' },
          btn('立即整理记忆', runCompile),
          switchToggle(!!cfg.autoCompile, function (v) { toggleConfig('autoCompile', v); })),
        h(Row, { title: '整理模型', hint: modelHint || '用于摘要、归档与事实提炼的模型' },
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' } }, providerControl, modelControl)),
        h(Row, { title: '每多少轮摘要', hint: '新对话累计到该轮数触发一次滚动摘要' },
          numInput(cfg.turnsPerSummary, function (v) { patchDraft({ turnsPerSummary: v }); })),
        h(Row, { title: '每日窗口（天）', hint: '仅保留最近这些天的日记，滚出的折叠进长期记忆' },
          numInput(cfg.dailyWindowDays, function (v) { patchDraft({ dailyWindowDays: v }); })),
        h(Row, { title: '注入上限（字符）', hint: '长期记忆拼进系统提示的最大长度' },
          numInput(cfg.maxMemoryChars, function (v) { patchDraft({ maxMemoryChars: v }); })),
        h('div', { style: S.btnRowEnd }, btn('保存配置', function () { saveConfig(); }, true)));

      var pinsCard = h(Card, { title: '置顶记忆' },
        h('div', { style: S.hint }, '注入每次对话的系统提示，永远保留。'),
        h('div', { style: S.list },
          (state.pins || []).length === 0
            ? h('div', { style: S.empty }, '暂无置顶记忆')
            : (state.pins || []).map(function (p, i) {
                return h('div', { key: p.id, style: Object.assign({}, S.listRow, i === 0 ? S.listRowFirst : null) },
                  h('span', { style: { flex: '1 1 auto', minWidth: 0, lineHeight: 1.5 } }, p.content),
                  h('button', { style: S.iconBtn, title: '删除', onClick: function () { savePins((state.pins || []).filter(function (x) { return x.id !== p.id; }).map(function (x) { return x.content; })); } }, '✕'));
              })),
        h('div', { style: S.addRow },
          h('div', { style: S.addRowInput }, inp(newPin, function (v) { setNewPin(v); }, { full: true, placeholder: '新增一条置顶记忆…', onKeyDown: function (e) { if (e.key === 'Enter') { var v = String(newPin || '').trim(); if (!v) return; savePins((state.pins || []).map(function (x) { return x.content; }).concat([v])); setNewPin(''); } } })),
          btn('添加', function () { var v = String(newPin || '').trim(); if (!v) return; savePins((state.pins || []).map(function (x) { return x.content; }).concat([v])); setNewPin(''); }, true)));

      var memoryDraftCard = h(Card, { title: '汇编记忆' },
        h('div', { style: S.hint }, '自动编译产出的四段记忆，可手动修订（本周每次自动重装）。'),
        ['facts', 'today', 'week', 'longterm'].map(function (key, i) {
          var labels = ['重要事实', '今天', '本周早些时候', '长期情况'];
          return h(FieldBlock, { key: key, label: labels[i] },
            h('textarea', { style: S.textarea, value: (memDraft && memDraft[key]) || '', onChange: function (e) { var v = e.target.value; var n = Object.assign({}, memDraft); n[key] = v; setMemDraft(n); } }));
        }),
        h('div', { style: S.btnRowEnd }, btn('保存汇编记忆', saveMemory)));

      var factsCard = h(Card, { title: '事实库' },
        h('div', { style: S.hint }, '共 ' + ((state.facts && state.facts.count) || 0) + ' 条，最近若干条如下：'),
        h('div', { style: S.list },
          (state.facts && state.facts.items && state.facts.items.length)
            ? state.facts.items.slice().reverse().map(function (f, i) {
                return h('div', { key: i, style: Object.assign({}, S.listRow, i === 0 ? S.listRowFirst : null) },
                  h('span', { style: { flex: '1 1 auto', minWidth: 0, lineHeight: 1.5 } }, f.fact),
                  h('span', { style: S.count }, (f.tags && f.tags.length ? '#' + f.tags.join(' #') + '  ' : '') + (f.time || f.createdAt || '')));
              })
            : h('div', { style: S.empty }, '暂无事实')));

      var expCard = h(Card, { title: '经验库' },
        h(Row, { title: '启用经验库', hint: '提供 recall_experience / record_experience 工具并注入分类索引；模型会在对话中主动 recall/record，不必等你说“记住”。' },
          switchToggle(!!cfg.experienceEnabled, function (v) { toggleConfig('experienceEnabled', v); })),
        h('div', { style: S.divider }),
        h('div', { style: S.hint }, '按分类维护，自动生成索引（experience.md）。'),
        (expCats.length === 0) ? h('div', { style: S.empty }, '暂无经验分类（下方输入名称即可新增）') : null,
        expCats.map(function (cat, ci) {
          return h('div', { key: ci, style: S.expCard },
            h('div', { style: S.expHead },
              h('span', { style: S.label }, cat.name),
              h('button', { style: S.btnDanger, onClick: function () { var n = expCats.slice(); n.splice(ci, 1); setExpCats(n); } }, '删除')),
            h('textarea', { style: S.textarea, value: (cat.entries || []).join('\n'), onChange: function (e) {
              var n = expCats.slice(); n[ci] = { name: cat.name, entries: e.target.value.split('\n').map(function (x) { return x.replace(/^\d+\.\s*/, '').trim(); }).filter(Boolean) }; setExpCats(n);
            } }));
        }),
        h('div', { style: S.addRow },
          h('div', { style: S.addRowInput }, inp(newCat, function (v) { setNewCat(v); }, { full: true, placeholder: '新分类名称…' })),
          btn('新增分类', function () { var v = String(newCat || '').trim(); if (!v) return; setExpCats(expCats.concat([{ name: v, entries: [] }])); setNewCat(''); }),
          btn('保存经验库', saveExperience, true)));

      var tk = (state.ticker) || {};
      var th = tk.health || {};
      function fmtTime(iso) { try { return iso ? new Date(iso).toLocaleString() : '暂无'; } catch (e) { return iso; } }
      var statusLines = [];
      if (tk.error) {
        statusLines.push('调度器启动失败：' + tk.error);
      } else if (!tk.resolved) {
        statusLines.push('调度器注入尚未就绪（agents 服务未就绪），请稍后点右侧刷新。');
      } else if (!tk.ready) {
        statusLines.push('调度器已注入但引擎为空，请重启桌面版或查看 ticker-status.json。');
      } else {
        statusLines.push('自动整理：' + (cfg.autoCompile ? '运行中（每轮对话结束按阈值摘要，会话结束补一次）' : '已关闭'));
        statusLines.push('上次成功：' + fmtTime(th.lastSuccessAt));
        if (th.failStreak) statusLines.push('连续失败：' + th.failStreak + ' 次');
        if (th.lastError) statusLines.push('最近错误：' + th.lastError);
      }
      statusLines.push('经验分类 ' + ((state.experience || []).length) + ' 个 · 事实 ' + ((state.facts && state.facts.count) || 0) + ' 条');
      var statusCard = h(Card, { title: '运行状态' },
        statusLines.map(function (line, i) { return h('div', { key: i, style: S.hint }, line); }),
        h('div', { style: S.btnRowEnd }, btn('刷新状态', function () { load(); })));

      var syncCard = h(Card, { title: '云同步（S3）' },
        h('div', { style: S.hint }, '增量同步（哈希对象 + 索引）：只上传变化的内容，push 后自动回收已删除/旧版本对象；「清理远端」可一次性清掉历史遗留的孤儿对象，避免云端越积越多。'),
        h(FieldBlock, { label: 'Endpoint' }, inp(syncDraft.endpoint, function (v) { patchSync({ endpoint: v }); }, { full: true, placeholder: 'https://s3.example.com' })),
        h('div', { style: S.divider }),
        h(FieldBlock, { label: 'Bucket' }, inp(syncDraft.bucket, function (v) { patchSync({ bucket: v }); }, { full: true })),
        h(FieldBlock, { label: 'Region' }, inp(syncDraft.region, function (v) { patchSync({ region: v }); }, { full: true, placeholder: 'us-east-1' })),
        h(FieldBlock, { label: '前缀' }, inp(syncDraft.prefix, function (v) { patchSync({ prefix: v }); }, { full: true, placeholder: 'hana' })),
        h(FieldBlock, { label: 'AccessKey' }, inp(syncDraft.accessKey, function (v) { patchSync({ accessKey: v }); }, { full: true })),
        h(FieldBlock, { label: 'SecretKey' }, inp(syncDraft.secretKey, function (v) { patchSync({ secretKey: v }); }, { full: true, type: 'password', placeholder: syncDraft.secretSet ? '(已保存，留空则不改)' : '' })),
        h(Row, { title: 'Path-style', hint: '兼容 MinIO 等需要路径风格寻址的对象存储' },
          switchToggle(syncDraft.pathStyle !== false, function (v) { patchSync({ pathStyle: v }); })),
        h('div', { style: S.btnRowEnd },
          btn('保存配置', saveSync, true),
          btn('推送', function () { doSync('push'); }),
          btn('拉取', function () { doSync('pull'); }),
          btn('合并', function () { doSync('merge'); }),
          btn('清理远端', function () { doSync('prune'); })),
        h('div', { style: S.hint }, syncMsg || ('上次同步：' + ((state.sync && state.sync.lastSyncAt) || '从未'))));

      return h('div', { style: S.page },
        h('header', { style: S.header },
          h('h1', { style: S.h1 }, 'hana经验与记忆'),
          h('p', { style: S.lead }, '分层长期记忆（置顶 / 今日 / 长期 / 事实）与内联交互卡片。'),
          msg ? h('p', { style: S.notice }, msg) : null),
        statusCard,
        memoryCard,
        pinsCard,
        memoryDraftCard,
        factsCard,
        expCard,
        syncCard,
        h('div', { style: S.foot }, '数据目录：' + ((state.meta && state.meta.root) || '')));
    }

    // ────────────────────────── 存储与清理 设置分区 ──────────────────────────

    function apiPost(path, payload) {
      return fetch(path, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          if (!r.ok) throw new Error((body && body.error) || ('HTTP ' + r.status));
          return body;
        });
      });
    }

    function selectNumber(value, choices, suffix, onChange) {
      return h('select', {
        style: S.control, value: String(value == null ? '' : value),
        onChange: function (e) { onChange(Number(e.target.value)); },
      }, choices.map(function (n) {
        return h('option', { key: n, value: String(n) }, String(n) + suffix);
      }));
    }

    function fmtAge(days) {
      if (days == null) return '';
      if (days <= 0) return '今天';
      return days + ' 天前';
    }

    function CleanupPage() {
      var st = React.useState(null); var state = st[0]; var setState = st[1];
      var ms = React.useState(''); var msg = ms[0]; var setMsg = ms[1];
      var sr = React.useState(false); var showRecords = sr[0]; var setShowRecords = sr[1];
      var sa = React.useState(false); var showArchived = sa[0]; var setShowArchived = sa[1];
      var bs = React.useState(false); var busy = bs[0]; var setBusy = bs[1];
      var as1 = React.useState(''); var aSearch = as1[0]; var setASearch = as1[1];
      var aw = React.useState(''); var aWs = aw[0]; var setAWs = aw[1];
      var as2 = React.useState('size'); var aSort = as2[0]; var setASort = as2[1];
      var rq = React.useState(''); var rSearch = rq[0]; var setRSearch = rq[1];
      var rw = React.useState(''); var rWs = rw[0]; var setRWs = rw[1];
      var sa1 = React.useState({}); var selA = sa1[0]; var setSelA = sa1[1];
      var sr1 = React.useState({}); var selR = sr1[0]; var setSelR = sr1[1];
      var as1 = React.useState(''); var aSearch = as1[0]; var setASearch = as1[1];
      var aw = React.useState(''); var aWs = aw[0]; var setAWs = aw[1];
      var as2 = React.useState('size'); var aSort = as2[0]; var setASort = as2[1];
      var rq = React.useState(''); var rSearch = rq[0]; var setRSearch = rq[1];
      var rw = React.useState(''); var rWs = rw[0]; var setRWs = rw[1];
      var sa1 = React.useState({}); var selA = sa1[0]; var setSelA = sa1[1];
      var sr1 = React.useState({}); var selR = sr1[0]; var setSelR = sr1[1];

      function load() {
        apiGet('api/dsh-cleanup/state').then(function (d) { setState(d); })
          .catch(function (e) { setMsg('加载失败: ' + e.message); });
      }
      React.useEffect(function () { load(); }, []);

      function saveConfig(patch) {
        setState(function (prev) { return prev ? Object.assign({}, prev, { config: Object.assign({}, prev.config, patch) }) : prev; });
        apiPut('api/dsh-cleanup/config', patch)
          .then(function (d) { setState(function (prev) { return Object.assign({}, prev, { config: d.config }); }); setMsg('已保存'); })
          .catch(function (e) { setMsg('保存失败: ' + e.message); });
      }

      function doPost(path, payload, okText) {
        setBusy(true); setMsg('处理中…');
        apiPost(path, payload)
          .then(function (b) { setBusy(false); setMsg(okText + (b && b.count != null ? '(共 ' + b.count + ' 项)' : '')); load(); })
          .catch(function (e) { setBusy(false); setMsg('操作失败: ' + e.message); });
      }

      function matchItem(it, q, ws) {
        if (ws && it.workspace !== ws) return false;
        if (q) { var s = String((it.name || '') + ' ' + (it.workspace || '') + ' ' + it.id).toLowerCase(); if (s.indexOf(String(q).toLowerCase()) < 0) return false; }
        return true;
      }
      function wsOptions(list) { var seen = {}; var out = []; (list || []).forEach(function (it) { var w = it.workspace || ''; if (w && !seen[w]) { seen[w] = 1; out.push(w); } }); return out; }
      function toggleSel(map, setter, id) { var n = Object.assign({}, map); if (n[id]) delete n[id]; else n[id] = true; setter(n); }
      function setAllSel(setter, ids) { var n = {}; (ids || []).forEach(function (id) { n[id] = true; }); setter(n); }
      function selectedIds(map) { return Object.keys(map).filter(function (k) { return map[k]; }); }
      function batchArchive(action) {
        var ids = selectedIds(selA);
        if (!ids.length) { setMsg('请先选择归档对话'); return; }
        if (action === 'delete' && !window.confirm('删除所选 ' + ids.length + ' 个归档对话?将移入回收站。')) return;
        setBusy(true); setMsg(action === 'restore' ? '批量恢复中…' : '批量删除中…');
        apiPost('api/dsh-cleanup/archive/batch', { action: action, ids: ids }).then(function (b) {
          setBusy(false); setSelA({}); setMsg((action === 'restore' ? '已恢复 ' : '已删除 ') + ((b && b.count) || 0) + ' 个'); load();
        }).catch(function (e) { setBusy(false); setMsg('批量操作失败: ' + e.message); });
      }
      function batchDeleteRecords() {
        var ids = selectedIds(selR);
        if (!ids.length) { setMsg('请先选择过程记录'); return; }
        if (!window.confirm('删除所选 ' + ids.length + ' 个过程记录?将移入回收站。')) return;
        setBusy(true); setMsg('批量清理中…');
        apiPost('api/dsh-cleanup/records/delete-batch', { ids: ids }).then(function (b) {
          setBusy(false); setSelR({}); setMsg('已清理 ' + ((b && b.count) || 0) + ' 个过程记录'); load();
        }).catch(function (e) { setBusy(false); setMsg('批量清理失败: ' + e.message); });
      }

      if (!state) return h('div', { style: S.page }, h('div', { style: S.hint }, msg || '加载中…'));
      var cfg = state.config || {};
      var choices = state.choices || {};
      var rChoices = choices.retentionChoices || [7, 14, 30, 60, 90, 180];
      var aChoices = choices.autoDeleteChoices || [30, 90, 180, 365];

      var mainCard = h(Card, { title: null },
        h('div', { style: S.hint }, '定期清理过期的过程记录,任务结果和交付物会保留。'),
        h(Row, { title: '完整过程保留期限', hint: '定期清理过期的过程记录,任务结果和交付物会保留。' },
          selectNumber(cfg.retentionDays, rChoices, ' 天', function (v) { saveConfig({ retentionDays: v }); })),
        h('div', { style: S.divider }),
        h(Row, { title: '过程记录', hint: '查看子代理与工作流过程记录的占用,清理过期记录。' + (state.recordsBytesText ? '当前占用 ' + state.recordsBytesText + ',共 ' + state.recordsCount + ' 个。' : '') },
          btn(showRecords ? '收起过程记录' : '查看过程记录', function () { setShowRecords(!showRecords); })),
        h('div', { style: S.divider }),
        h(Row, { title: '归档对话', hint: '查看已归档的聊天、恢复需要继续的对话,或永久删除不再需要的记录。' + (state.archivedCount ? '当前 ' + state.archivedCount + ' 个。' : '') },
          btn(showArchived ? '收起归档对话' : '查看归档对话', function () { setShowArchived(!showArchived); })),
        h('div', { style: S.divider }),
        h(Row, { title: '自动删除归档对话', hint: '超过所选天数的归档会话会被永久删除,无法恢复。' },
          selectNumber(cfg.autoDeleteArchivedDays, aChoices, '', function (v) { saveConfig({ autoDeleteArchivedDays: v }); }))
      );

      var recordsCard = null;
      if (showRecords) {
        var recsAll = state.records || [];
        var recs = recsAll.filter(function (r) { return matchItem(r, rSearch, rWs); });
        var rWsList = wsOptions(recsAll);
        var rSel = selectedIds(selR);
        recordsCard = h(Card, { title: '过程记录占用' },
          h('div', { style: S.hint }, (state.sessionsAvailable === false ? '会话服务未就绪,暂无法统计。' : '共 ' + state.recordsCount + ' 个过程记录,占用 ' + (state.recordsBytesText || '0 B') + ';超过 ' + (cfg.retentionDays || 0) + ' 天的有 ' + state.expiredRecordsCount + ' 个。')),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            h('input', { style: Object.assign({}, S.control, { minWidth: 150, flex: '1 1 auto' }), value: rSearch, placeholder: '按对话名称/工作区搜索…', onChange: function (e) { setRSearch(e.target.value); } }),
            h('select', { style: S.control, value: rWs, onChange: function (e) { setRWs(e.target.value); } },
              [h('option', { key: '', value: '' }, '全部工作区')].concat(rWsList.map(function (w) { return h('option', { key: w, value: w }, w); }))),
            h('span', { style: S.count }, '已选 ' + rSel.length),
            btn('全选', function () { setAllSel(setSelR, recs.map(function (r) { return r.id; })); }),
            btn('清空', function () { setSelR({}); }),
            h('button', { type: 'button', style: S.btnDanger, onClick: batchDeleteRecords }, '批量清理所选')),
          h('div', { style: S.list },
            recs.length === 0 ? h('div', { style: S.empty }, '无匹配的过程记录') :
              recs.map(function (r, i) {
                return h('div', { key: r.id, style: Object.assign({}, S.listRow, i === 0 ? S.listRowFirst : null) },
                  h('input', { type: 'checkbox', checked: !!selR[r.id], onChange: function () { toggleSel(selR, setSelR, r.id); }, style: { marginTop: 3 } }),
                  h('div', { style: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 } },
                    h('div', { style: { fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (r.name || '过程记录')),
                    h('div', { style: { fontSize: 12, color: C.tertiary } },
                      h('span', {}, (r.workspace || '未知工作区')),
                      h('span', { style: Object.assign({}, S.mono, { color: C.tertiary, marginLeft: 8 }) }, String(r.id).slice(0, 16)),
                      r.expired ? h('span', { style: { color: C.danger, marginLeft: 8, fontSize: 12 } }, '已过期') : null)),
                  h('span', { style: S.count }, (r.sizeText || '') + (r.ageDays != null ? ' · ' + fmtAge(r.ageDays) : '')));
              })),
          h('div', { style: S.btnRowEnd },
            btn('清理过期记录(' + state.expiredRecordsCount + ')', function () {
              if (state.expiredRecordsCount === 0) { setMsg('没有过期的过程记录'); return; }
              if (!window.confirm('将把 ' + state.expiredRecordsCount + ' 个过期过程记录移入回收站(~/.dsh/hana/cleanup/trash),确定吗?')) return;
              doPost('api/dsh-cleanup/records/purge', {}, '已清理过期过程记录');
            })));
      }

      var archivedCard = null;
      if (showArchived) {
        var archAll = state.archived || [];
        var arch = archAll.filter(function (a) { return matchItem(a, aSearch, aWs); });
        arch.sort(function (x, y) {
          if (aSort === 'name') return String(x.name || '').localeCompare(String(y.name || ''));
          if (aSort === 'age') return (y.ageDays || 0) - (x.ageDays || 0);
          if (aSort === 'size-asc') return (x.sizeBytes || 0) - (y.sizeBytes || 0);
          return (y.sizeBytes || 0) - (x.sizeBytes || 0);
        });
        var aWsList = wsOptions(archAll);
        var aSel = selectedIds(selA);
        archivedCard = h(Card, { title: '归档对话' },
          h('div', { style: S.hint }, '共 ' + state.archivedCount + ' 个归档对话,占用 ' + (state.archivedBytesText || '0 B') + ';超过 ' + (cfg.autoDeleteArchivedDays || 0) + ' 天的有 ' + state.expiredArchivedCount + ' 个。'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            h('input', { style: Object.assign({}, S.control, { minWidth: 150, flex: '1 1 auto' }), value: aSearch, placeholder: '按对话名称/工作区搜索…', onChange: function (e) { setASearch(e.target.value); } }),
            h('select', { style: S.control, value: aWs, onChange: function (e) { setAWs(e.target.value); } },
              [h('option', { key: '', value: '' }, '全部工作区')].concat(aWsList.map(function (w) { return h('option', { key: w, value: w }, w); }))),
            h('select', { style: S.control, value: aSort, onChange: function (e) { setASort(e.target.value); } },
              [h('option', { key: 'size', value: 'size' }, '大小 ↓'), h('option', { key: 'size-asc', value: 'size-asc' }, '大小 ↑'), h('option', { key: 'age', value: 'age' }, '时间'), h('option', { key: 'name', value: 'name' }, '名称')]),
            h('span', { style: S.count }, '已选 ' + aSel.length),
            btn('全选', function () { setAllSel(setSelA, arch.map(function (a) { return a.id; })); }),
            btn('清空', function () { setSelA({}); }),
            btn('批量恢复', function () { batchArchive('restore'); }),
            h('button', { type: 'button', style: S.btnDanger, onClick: function () { batchArchive('delete'); } }, '批量删除')),
          h('div', { style: S.list },
            arch.length === 0 ? h('div', { style: S.empty }, '无匹配的归档对话') :
              arch.map(function (a, i) {
                return h('div', { key: a.id, style: Object.assign({}, S.listRow, i === 0 ? S.listRowFirst : null) },
                  h('input', { type: 'checkbox', checked: !!selA[a.id], onChange: function () { toggleSel(selA, setSelA, a.id); }, style: { marginTop: 3 } }),
                  h('div', { style: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 } },
                    h('div', { style: { fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (a.name || '未命名对话')),
                    h('div', { style: { fontSize: 12, color: C.tertiary } },
                      h('span', {}, (a.workspace || '未知工作区')),
                      h('span', { style: Object.assign({}, S.mono, { color: C.tertiary, marginLeft: 8 }) }, String(a.id).slice(0, 16)),
                      !a.exists ? h('span', { style: { color: C.tertiary, marginLeft: 8, fontSize: 12 } }, '记录缺失') : null)),
                  h('span', { style: { display: 'flex', gap: 8, alignItems: 'center', flex: '0 0 auto' } },
                    h('span', { style: S.count }, (a.sizeText || '') + (a.ageDays != null ? ' · ' + fmtAge(a.ageDays) : '')),
                    btn('恢复', function () { doPost('api/dsh-cleanup/archive/restore', { id: a.id }, '已恢复'); }),
                    h('button', { type: 'button', style: S.btnDanger, onClick: function () {
                      if (!window.confirm('永久删除归档对话「' + (a.name || a.id) + '」?将移入回收站。')) return;
                      doPost('api/dsh-cleanup/archive/delete', { id: a.id }, '已删除');
                    } }, '删除')));
              })),
          h('div', { style: S.btnRowEnd },
            btn('清理超期归档(' + state.expiredArchivedCount + ')', function () {
              if (state.expiredArchivedCount === 0) { setMsg('没有超期的归档对话'); return; }
              if (!window.confirm('将把 ' + state.expiredArchivedCount + ' 个超期归档对话移入回收站,确定吗?')) return;
              doPost('api/dsh-cleanup/archive/purge', {}, '已清理超期归档');
            })));
      }

      return h('div', { style: S.page },
        h('header', { style: S.header },
          h('h1', { style: S.h1 }, '存储与清理'),
          h('p', { style: S.lead }, '管理子代理与工作流过程记录的占用、归档对话的保留与清理。'),
          msg ? h('p', { style: S.notice }, msg) : null),
        mainCard,
        recordsCard,
        archivedCard,
        h('div', { style: S.foot }, '数据目录:' + (state.sessionsRoot || '') + (busy ? '  · 处理中…' : '')));
    }

    // ────────────────────────── apply ──────────────────────────

    function apply(ctx) {
      window[GLOBAL_KEY] = { version: VERSION, fence: FENCE_LANG };
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({ name: 'settings.section', id: SETTINGS_ID, order: 42, label: function () { return 'hana经验与记忆'; }, inject: function () { return {}; } }, SettingsPage);
      });
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({ name: 'settings.section', id: CLEANUP_ID, order: 43, label: function () { return '存储与清理'; }, inject: function () { return {}; } }, CleanupPage);
      });
      ctx.effect(function () { return function () { if (window[GLOBAL_KEY]) delete window[GLOBAL_KEY]; }; }, 'dsh-hana: fence + settings + marker');
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    exports.__internals = { VERSION: VERSION, GLOBAL_KEY: GLOBAL_KEY, FENCE_LANG: FENCE_LANG, SETTINGS_ID: SETTINGS_ID, CLEANUP_ID: CLEANUP_ID, buildDocument: buildDocument, CardFence: CardFence, SettingsPage: SettingsPage, CleanupPage: CleanupPage };
    return module.exports;
  }
});
