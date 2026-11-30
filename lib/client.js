// dsh-hana — browser half.
//
// 1) showcard: conversation.chat.markdown.fence 的 'hana-card' HOC 层
// 2) settings.section: 统一的记忆/经验设置面板(参照 openhanako 的分区布局)
// 顶层只注册 factory;副作用留在 apply();平铺导出 apply/inject。

window.__ModuleLoader__.load({
  id: 'dsh-hana',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;

    var VERSION = '0.1.0';
    var GLOBAL_KEY = '__DSH_HANA__';
    var FENCE_LANG = 'hana-card';
    var MAX_HEIGHT = 900;
    var SETTINGS_ID = 'dsh-hana';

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

    // ────────────────────────── 设计令牌与原子组件 ──────────────────────────

    var C = {
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      sub: 'var(--dsw-alias-label-secondary, #55606b)',
      mute: 'var(--dsw-alias-label-tertiary, #8a9099)',
      border: 'var(--dsw-alias-border-l2, #e3e6ea)',
      borderStrong: 'var(--dsw-alias-border-l3, #cfd4da)',
      accent: 'var(--dsw-alias-state-business-primary, #4d7ea8)',
      accentSoft: 'var(--dsw-alias-state-business-primary-light, rgba(77,126,168,0.1))',
      bg: 'var(--dsw-alias-bg-l1, #ffffff)',
      bgSoft: 'var(--dsw-alias-bg-l2, #f6f7f9)',
      danger: 'var(--dsw-alias-state-danger-primary, #b3261e)',
      radius: 'var(--dsw-radius-md, 8px)',
      font: 'var(--dsw-font-ui, system-ui)',
    };
    var S = {
      page: { padding: '20px 24px 40px', fontFamily: C.font, fontSize: '13px', color: C.text, height: '100%', overflow: 'auto', boxSizing: 'border-box' },
      section: { marginBottom: '30px' },
      secHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', marginBottom: '10px' },
      secTitle: { fontSize: '15px', fontWeight: 600, color: C.text, margin: 0 },
      body: { display: 'flex', flexDirection: 'column', gap: '10px' },
      sub: { marginBottom: '18px' },
      subHeader: { display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '8px' },
      subTitle: { fontSize: '13px', fontWeight: 600, color: C.sub },
      hint: { fontSize: '12px', color: C.mute, fontWeight: 400 },
      card: { background: C.bg, border: '1px solid ' + C.border, borderRadius: C.radius, padding: '14px 16px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' },
      row: { display: 'flex', alignItems: 'center', gap: '12px' },
      label: { width: '132px', flex: '0 0 auto', color: C.sub, fontSize: '13px' },
      input: { flex: '1 1 auto', padding: '6px 10px', border: '1px solid ' + C.borderStrong, borderRadius: '7px', background: C.bg, color: C.text, fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' },
      inputNarrow: { width: '120px', flex: '0 0 auto', padding: '6px 10px', border: '1px solid ' + C.borderStrong, borderRadius: '7px', background: C.bg, color: C.text, fontSize: '13px', boxSizing: 'border-box' },
      select: { flex: '1 1 auto', padding: '6px 10px', border: '1px solid ' + C.borderStrong, borderRadius: '7px', background: C.bg, color: C.text, fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' },
      btn: { padding: '6px 14px', border: '1px solid ' + C.borderStrong, borderRadius: '7px', background: C.bg, color: C.accent, cursor: 'pointer', fontSize: '13px', fontFamily: 'inherit' },
      btnPrimary: { padding: '6px 14px', border: 'none', borderRadius: '7px', background: C.accent, color: '#fff', cursor: 'pointer', fontSize: '13px', fontFamily: 'inherit' },
      btnDanger: { padding: '6px 10px', border: '1px solid ' + C.border, borderRadius: '7px', background: 'transparent', color: C.danger, cursor: 'pointer', fontSize: '12px' },
      iconBtn: { width: '28px', height: '28px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: C.mute, cursor: 'pointer', borderRadius: '6px', fontSize: '15px', lineHeight: 1 },
      pinRow: { display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', borderBottom: '1px solid ' + C.border },
      list: { border: '1px solid ' + C.border, borderRadius: C.radius, overflow: 'hidden', background: C.bg },
      empty: { padding: '16px', textAlign: 'center', color: C.mute, fontSize: '12px' },
      textarea: { width: '100%', minHeight: '84px', padding: '9px 10px', border: '1px solid ' + C.borderStrong, borderRadius: '7px', background: C.bg, color: C.text, fontSize: '12px', fontFamily: 'var(--dsw-font-mono, ui-monospace)', resize: 'vertical', boxSizing: 'border-box', lineHeight: 1.55 },
      msg: { fontSize: '12px', color: C.accent, minHeight: '16px', marginBottom: '8px' },
      foot: { marginTop: '20px', color: C.mute, fontSize: '11px' },
    };

    function switchToggle(on, onChange) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': !!on,
        onClick: function () { onChange(!on); },
        style: { width: '40px', height: '23px', borderRadius: '12px', border: 'none', cursor: 'pointer', position: 'relative', padding: 0, flex: '0 0 auto', background: on ? C.accent : C.borderStrong, transition: 'background .16s' },
      }, h('span', { style: { position: 'absolute', top: '2px', left: on ? '19px' : '2px', width: '19px', height: '19px', borderRadius: '50%', background: '#fff', transition: 'left .16s', boxShadow: '0 1px 2px rgba(0,0,0,0.25)' } }));
    }
    function field(label, node) { return h('div', { style: S.row }, h('span', { style: S.label }, label), node); }
    function inp(value, onChange, narrow) { return h('input', { style: narrow ? S.inputNarrow : S.input, value: value == null ? '' : String(value), onChange: function (e) { onChange(e.target.value); } }); }
    function numInp(value, onChange) { return h('input', { style: S.inputNarrow, type: 'number', value: value == null ? '' : String(value), onChange: function (e) { onChange(e.target.value === '' ? '' : Number(e.target.value)); } }); }
    function btn(text, onClick, primary) { return h('button', { style: primary ? S.btnPrimary : S.btn, onClick: onClick }, text); }
    function subsection(title, hint, children) {
      return h('div', { style: S.sub }, h('div', { style: S.subHeader }, h('span', { style: S.subTitle }, title), hint ? h('span', { style: S.hint }, hint) : null), children);
    }
    function sectionFrame(title, context, children) {
      return h('section', { style: S.section }, h('div', { style: S.secHeader }, h('h2', { style: S.secTitle }, title), context || null), children);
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

      function patchDraft(patch) { var n = Object.assign({}, draft); for (var k in patch) n[k] = patch[k]; setDraft(n); }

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

      function saveConfig() {
        var keys = ['memoryEnabled', 'autoCompile', 'provider', 'model', 'turnsPerSummary', 'dailyWindowDays', 'maxMemoryChars', 'showcardEnabled'];
        var patch = {}; keys.forEach(function (k) { if (draft[k] !== undefined) patch[k] = draft[k]; });
        apiPut('api/dsh-hana/config', patch).then(function (d) {
          setState(function (prev) { return Object.assign({}, prev, { config: d.config }); });
          setMsg('配置已保存(即时生效)');
        }).catch(function (e) { setMsg('保存失败: ' + e.message); });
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
        setSyncMsg(op === 'push' ? '推送中…' : op === 'pull' ? '拉取中…' : '合并中…');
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
        providerControl = h('select', { style: S.select, value: cfg.provider || '', onChange: function (e) {
          var id = e.target.value; var prov = providers.filter(function (p) { return p.id === id; })[0];
          var keepModel = prov && prov.models && prov.models.some(function (m) { return m.id === cfg.model; });
          patchDraft({ provider: id, model: keepModel ? cfg.model : (prov && prov.models && prov.models[0] ? prov.models[0].id : '') });
        } }, providers.map(function (p) { return h('option', { key: p.id, value: p.id }, p.label || p.id); }));
      } else { providerControl = inp(cfg.provider, function (v) { patchDraft({ provider: v }); }); }

      var modelControl;
      if (curModels.length) {
        modelControl = h('select', { style: S.select, value: cfg.model || '', onChange: function (e) { patchDraft({ model: e.target.value }); } },
          curModels.map(function (m) { return h('option', { key: m.id, value: m.id }, m.name || m.id); }));
      } else { modelControl = inp(cfg.model, function (v) { patchDraft({ model: v }); }); }
      var modelHint = providers.length ? (curModels.length ? '' : '该 provider 未返回可选模型,可手填 model') : '未获取到 DSH 的模型配置,可手填 provider/model';

      // 记忆分区
      var memorySection = sectionFrame('记忆', switchToggle(!(!cfg.memoryEnabled), function (v) { patchDraft({ memoryEnabled: v }); saveConfig(); }),
        h('div', { style: S.body },
          h('div', { style: S.card },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' } },
              h('span', { style: S.subTitle }, '自动编译'),
              switchToggle(!!cfg.autoCompile, function (v) { patchDraft({ autoCompile: v }); })),
            h('div', { style: S.hint }, '定期把会话整理成记忆。关闭则完全不调用模型。'),
            h('div', { style: { height: '10px' } }),
            field('provider', providerControl),
            h('div', { style: { height: '8px' } }),
            field('model', modelControl),
            modelHint ? h('div', { style: Object.assign({}, S.hint, { marginTop: '4px' }) }, modelHint) : null,
            h('div', { style: { height: '8px' } }),
            field('每多少轮摘要', numInp(cfg.turnsPerSummary, function (v) { patchDraft({ turnsPerSummary: v }); })),
            h('div', { style: { height: '8px' } }),
            field('每日窗口(天)', numInp(cfg.dailyWindowDays, function (v) { patchDraft({ dailyWindowDays: v }); })),
            h('div', { style: { height: '8px' } }),
            field('注入上限(字符)', numInp(cfg.maxMemoryChars, function (v) { patchDraft({ maxMemoryChars: v }); })),
            h('div', { style: { height: '8px' } }),
            field('启用 showcard', switchToggle(!!cfg.showcardEnabled, function (v) { patchDraft({ showcardEnabled: v }); })),
            h('div', { style: { marginTop: '12px' } }, btn('保存配置', saveConfig, true))),

          subsection('置顶记忆', '注入每次对话的系统提示,永远保留',
            h('div', null,
              h('div', { style: S.list }, (state.pins || []).length === 0
                ? h('div', { style: S.empty }, '暂无置顶记忆')
                : (state.pins || []).map(function (p) {
                    return h('div', { style: S.pinRow, key: p.id },
                      h('span', { style: { flex: '1 1 auto' } }, p.content),
                      h('button', { style: S.iconBtn, title: '删除', onClick: function () { savePins((state.pins || []).filter(function (x) { return x.id !== p.id; }).map(function (x) { return x.content; })); } }, '✕'));
                  })),
              h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
                inp(newPin, setNewPin),
                h('button', { style: S.btnPrimary, onClick: function () { var v = String(newPin || '').trim(); if (!v) return; savePins((state.pins || []).map(function (x) { return x.content; }).concat([v])); setNewPin(''); } }, '添加')))),

          subsection('汇编记忆', '自动编译产出的四段记忆,可手动修订(本周每次自动重装)',
            h('div', null,
              ['facts', 'today', 'week', 'longterm'].map(function (key, i) {
                var labels = ['重要事实', '今天', '本周早些时候', '长期情况'];
                return h('div', { key: key, style: { marginBottom: '10px' } },
                  h('div', { style: Object.assign({}, S.hint, { marginBottom: '4px' }) }, labels[i]),
                  h('textarea', { style: S.textarea, value: (memDraft && memDraft[key]) || '', onChange: function (e) { var v = e.target.value; var n = Object.assign({}, memDraft); n[key] = v; setMemDraft(n); } }));
              }),
              btn('保存汇编记忆', saveMemory))),

          subsection('事实库', '共 ' + ((state.facts && state.facts.count) || 0) + ' 条,最近若干条如下',
            h('div', { style: S.list }, (state.facts && state.facts.items && state.facts.items.length)
              ? state.facts.items.slice().reverse().map(function (f, i) {
                  return h('div', { style: S.pinRow, key: i },
                    h('span', { style: { flex: '1 1 auto' } }, f.fact),
                    h('span', { style: S.hint }, (f.tags && f.tags.length ? '#' + f.tags.join(' #') + '  ' : '') + (f.time || f.createdAt || '')));
                })
              : h('div', { style: S.empty }, '暂无事实')))
        )
      );

      // 经验分区
      var expSection = sectionFrame('经验', null,
        h('div', { style: S.body },
          subsection('经验库', '按分类维护,自动生成索引(experience.md)',
            h('div', null,
              (expCats.length === 0) ? h('div', { style: Object.assign({}, S.hint, { marginBottom: '8px' }) }, '暂无经验分类') : null,
              expCats.map(function (cat, ci) {
                return h('div', { style: Object.assign({}, S.card, { marginBottom: '10px' }), key: ci },
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' } },
                    h('span', { style: S.subTitle }, cat.name),
                    h('button', { style: S.btnDanger, onClick: function () { var n = expCats.slice(); n.splice(ci, 1); setExpCats(n); } }, '删除')),
                  h('textarea', { style: S.textarea, value: (cat.entries || []).join('\n'), onChange: function (e) {
                    var n = expCats.slice(); n[ci] = { name: cat.name, entries: e.target.value.split('\n').map(function (x) { return x.replace(/^\d+\.\s*/, '').trim(); }).filter(Boolean) }; setExpCats(n);
                  } }));
              }),
              h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
                inp(newCat, setNewCat),
                h('button', { style: S.btn, onClick: function () { var v = String(newCat || '').trim(); if (!v) return; setExpCats(expCats.concat([{ name: v, entries: [] }])); setNewCat(''); } }, '新增分类'),
                h('button', { style: S.btnPrimary, onClick: saveExperience }, '保存经验库'))))
      ));

      var syncSection = sectionFrame('云同步(S3)', null,
        h('div', { style: S.body },
          subsection('连接', '增量同步:只上传变化的文件(哈希寻址),云端按前缀保存 index 与 objects',
            h('div', { style: S.card },
              field('Endpoint', inp(syncDraft.endpoint, function (v) { patchSync({ endpoint: v }); })),
              h('div', { style: { height: '8px' } }),
              field('Bucket', inp(syncDraft.bucket, function (v) { patchSync({ bucket: v }); })),
              h('div', { style: { height: '8px' } }),
              field('Region', inp(syncDraft.region, function (v) { patchSync({ region: v }); })),
              h('div', { style: { height: '8px' } }),
              field('前缀', inp(syncDraft.prefix, function (v) { patchSync({ prefix: v }); })),
              h('div', { style: { height: '8px' } }),
              field('AccessKey', inp(syncDraft.accessKey, function (v) { patchSync({ accessKey: v }); })),
              h('div', { style: { height: '8px' } }),
              field('SecretKey', h('input', { type: 'password', style: S.input, placeholder: syncDraft.secretSet ? '(已保存,留空则不改)' : '', onChange: function (e) { patchSync({ secretKey: e.target.value }); } })),
              h('div', { style: { height: '8px' } }),
              field('Path-style', switchToggle(syncDraft.pathStyle !== false, function (v) { patchSync({ pathStyle: v }); })),
              h('div', { style: { marginTop: '12px', display: 'flex', gap: '8px', flexWrap: 'wrap' } },
                btn('保存配置', saveSync, true),
                btn('推送', function () { doSync('push'); }),
                btn('拉取', function () { doSync('pull'); }),
                btn('合并', function () { doSync('merge'); })))),
          subsection('状态', '', h('div', { style: S.hint }, syncMsg || ('上次同步: ' + ((state.sync && state.sync.lastSyncAt) || '从未'))))
        )
      );

      return h('div', { style: S.page },
        memorySection,
        expSection,
        syncSection,
        h('div', { style: S.msg }, msg),
        h('div', { style: S.foot }, '数据目录: ' + ((state.meta && state.meta.root) || '')));
    }

    // ────────────────────────── apply ──────────────────────────

    function apply(ctx) {
      window[GLOBAL_KEY] = { version: VERSION, fence: FENCE_LANG };
      ctx.slots.inject('conversation.chat.markdown.fence', function () {
        return ctx.slots.register({ name: 'conversation.chat.markdown.fence', key: FENCE_LANG, id: 'dsh-hana/fence/card' }, CardFence);
      });
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({ name: 'settings.section', id: SETTINGS_ID, order: 42, label: function () { return 'Hana 记忆与卡片'; }, inject: function () { return {}; } }, SettingsPage);
      });
      ctx.effect(function () { return function () { if (window[GLOBAL_KEY]) delete window[GLOBAL_KEY]; }; }, 'dsh-hana: fence + settings + marker');
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    exports.__internals = { VERSION: VERSION, GLOBAL_KEY: GLOBAL_KEY, FENCE_LANG: FENCE_LANG, SETTINGS_ID: SETTINGS_ID, buildDocument: buildDocument, CardFence: CardFence, SettingsPage: SettingsPage };
    return module.exports;
  }
});