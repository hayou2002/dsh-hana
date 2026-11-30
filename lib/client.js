// dsh-hana — browser half.
//
// 1) showcard: conversation.chat.markdown.fence 的 'hana-card' HOC 层
// 2) settings.section: 统一的记忆/经验设置面板
// 顶层只注册 factory;副作用留在 apply();平铺导出 apply/inject。

window.__ModuleLoader__.load({
  id: 'dsh-hana',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');

    var VERSION = '0.1.0';
    var GLOBAL_KEY = '__DSH_HANA__';
    var FENCE_LANG = 'hana-card';
    var MAX_HEIGHT = 900;
    var SETTINGS_ID = 'dsh-hana';

    var h = React.createElement;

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
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          if (!r.ok) throw new Error((body && body.error) || ('HTTP ' + r.status));
          return body;
        });
      });
    }

    // ────────────────────────── 经验 markdown 解析 ──────────────────────────

    function parseExperience(raw) {
      var text = String(raw || '');
      if (!text.trim()) return [];
      var cats = [], cur = null;
      text.split(/\r?\n/).forEach(function (line) {
        var m = line.match(/^#\s+(.+?)\s*$/);
        if (m) { cur = { name: m[1].trim(), entries: [] }; cats.push(cur); return; }
        if (!cur) return;
        var entry = line.replace(/^\d+\.\s*/, '').trim();
        if (entry) cur.entries.push(entry);
      });
      return cats;
    }

    function serializeExperience(cats) {
      var valid = (cats || []).filter(function (c) { return c && c.name && c.entries && c.entries.length; });
      if (!valid.length) return '';
      return valid.map(function (c) {
        return '# ' + c.name + '\n' + c.entries.map(function (e, i) { return (i + 1) + '. ' + e; }).join('\n');
      }).join('\n\n') + '\n';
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
      var hs = React.useState(240);
      var height = hs[0];
      var setHeight = hs[1];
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
        var id = setTimeout(function () {
          try { var frame = frameRef.current; if (frame && frame.contentWindow) frame.contentWindow.postMessage('hana.card-ping', '*'); } catch (e) {}
        }, 300);
        return function () { clearTimeout(id); };
      }, [srcDoc]);

      return h('div', { style: { width: '100%', borderRadius: 'var(--dsw-radius-md, 8px)', overflow: 'hidden', border: '0.5px solid var(--dsw-alias-border-l2, rgba(0,0,0,0.1))' } },
        h('iframe', { ref: frameRef, srcDoc: srcDoc, sandbox: 'allow-scripts', scrolling: height >= MAX_HEIGHT ? 'auto' : 'no', style: { width: '100%', height: height + 'px', border: '0', display: 'block', background: 'transparent' }, title: props.title || 'Interactive card' }));
    }

    // ────────────────────────── 设置面板 UI ──────────────────────────

    var S = {
      page: { padding: '16px', fontFamily: 'var(--dsw-font-ui, system-ui)', fontSize: '13px', color: 'var(--dsw-alias-label-primary, #1f2328)', height: '100%', overflow: 'auto' },
      tabs: { display: 'flex', gap: '4px', borderBottom: '1px solid var(--dsw-alias-border-l2, #e3e6ea)', marginBottom: '14px', flexWrap: 'wrap' },
      tab: { padding: '6px 12px', cursor: 'pointer', border: 'none', background: 'transparent', color: 'var(--dsw-alias-label-secondary, #555)', borderBottom: '2px solid transparent', fontSize: '13px' },
      tabOn: { color: 'var(--dsw-alias-state-business-primary, #4d7ea8)', borderBottom: '2px solid var(--dsw-alias-state-business-primary, #4d7ea8)' },
      row: { display: 'flex', alignItems: 'center', gap: '12px', padding: '7px 0' },
      label: { width: '150px', flex: '0 0 auto', color: 'var(--dsw-alias-label-secondary, #555)' },
      input: { flex: '1 1 auto', padding: '5px 8px', border: '1px solid var(--dsw-alias-border-l2, #d8dee5)', borderRadius: '6px', background: 'var(--dsw-alias-bg-l1, #fff)', color: 'inherit', fontSize: '13px', fontFamily: 'inherit' },
      inputNarrow: { width: '120px', flex: '0 0 auto', padding: '5px 8px', border: '1px solid var(--dsw-alias-border-l2, #d8dee5)', borderRadius: '6px', background: 'var(--dsw-alias-bg-l1, #fff)', color: 'inherit', fontSize: '13px' },
      btn: { padding: '5px 12px', border: '1px solid var(--dsw-alias-border-l2, #d8dee5)', borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-state-business-primary, #4d7ea8)', cursor: 'pointer', fontSize: '13px' },
      btnDanger: { color: 'var(--dsw-alias-state-danger-primary, #b3261e)' },
      note: { color: 'var(--dsw-alias-label-tertiary, #8a9099)', fontSize: '12px', margin: '4px 0 10px' },
      textarea: { width: '100%', minHeight: '90px', padding: '8px', border: '1px solid var(--dsw-alias-border-l2, #d8dee5)', borderRadius: '6px', background: 'var(--dsw-alias-bg-l1, #fff)', color: 'inherit', fontSize: '12px', fontFamily: 'var(--dsw-font-mono, ui-monospace)', resize: 'vertical' },
      card: { border: '1px solid var(--dsw-alias-border-l2, #e3e6ea)', borderRadius: '8px', padding: '12px 14px', marginBottom: '12px' },
      msg: { fontSize: '12px', color: 'var(--dsw-alias-state-business-primary, #4d7ea8)', minHeight: '18px' },
      pin: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l2, #eef0f2)' },
    };

    function field(label, node) { return h('div', { style: S.row }, h('span', { style: S.label }, label), node); }
    function textInput(value, onChange, narrow) {
      return h('input', { style: narrow ? S.inputNarrow : S.input, value: value == null ? '' : String(value), onChange: function (e) { onChange(e.target.value); } });
    }
    function numInput(value, onChange) {
      return h('input', { style: S.inputNarrow, type: 'number', value: value == null ? '' : String(value), onChange: function (e) { onChange(e.target.value === '' ? '' : Number(e.target.value)); } });
    }
    function check(on, onChange) { return h('input', { type: 'checkbox', checked: !!on, onChange: function (e) { onChange(e.target.checked); } }); }
    function button(text, onClick, danger) { return h('button', { style: danger ? Object.assign({}, S.btn, S.btnDanger) : S.btn, onClick: onClick }, text); }

    function SettingsPage() {
      var st = React.useState(null); var state = st[0]; var setState = st[1];
      var tt = React.useState('memory'); var tab = tt[0]; var setTab = tt[1];
      var mt = React.useState(''); var msg = mt[0]; var setMsg = mt[1];
      var dr = React.useState({}); var draft = dr[0]; var setDraft = dr[1];
      var pinText = React.useState(''); var newPin = pinText[0]; var setNewPin = pinText[1];
      var expText = React.useState(''); var expDraft = expText[0]; var setExpDraft = expText[1];
      var memText = React.useState(null); var memDraft = memText[0]; var setMemDraft = memText[1];

      function load() {
        apiGet('api/dsh-hana/state').then(function (d) {
          setState(d); setDraft(Object.assign({}, d.config));
          setExpDraft(serializeExperience(d.experience || []));
          setMemDraft(Object.assign({}, d.memory || {}));
        }).catch(function (e) { setMsg('加载失败: ' + e.message); });
      }
      React.useEffect(function () { load(); }, []);

      function saveConfig() {
        var patch = {};
        ['memoryEnabled', 'autoCompile', 'provider', 'model', 'turnsPerSummary', 'dailyWindowDays', 'maxMemoryChars', 'showcardEnabled'].forEach(function (k) { if (draft[k] !== undefined) patch[k] = draft[k]; });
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
        apiPut('api/dsh-hana/memory', { sections: memDraft }).then(function (d) {
          setMemDraft(Object.assign({}, d.memory));
          setMsg('汇编记忆已保存');
        }).catch(function (e) { setMsg('保存失败: ' + e.message); });
      }

      function saveExperience() {
        apiPut('api/dsh-hana/experience', { categories: parseExperience(expDraft) }).then(function (d) {
          setExpDraft(serializeExperience(d.experience || []));
          setMsg('经验库已保存');
        }).catch(function (e) { setMsg('保存失败: ' + e.message); });
      }

      if (!state) return h('div', { style: S.page }, h('div', { style: S.note }, msg || '加载中…'));

      var cfg = draft;
      var tabs = [
        ['memory', '记忆'], ['pins', '置顶'], ['compiled', '汇编'], ['facts', '事实'], ['experience', '经验'],
      ];

      var body;
      if (tab === 'memory') {
        body = h('div', null,
          field('记忆总开关', check(cfg.memoryEnabled, function (v) { setDraft(Object.assign({}, draft, { memoryEnabled: v })); })),
          field('自动编译', check(cfg.autoCompile, function (v) { setDraft(Object.assign({}, draft, { autoCompile: v })); })),
          h('div', { style: S.note }, '自动编译会定期用下面的模型把会话整理成记忆;关闭则不消耗任何模型额度。'),
          field('provider', textInput(cfg.provider, function (v) { setDraft(Object.assign({}, draft, { provider: v })); })),
          field('model', textInput(cfg.model, function (v) { setDraft(Object.assign({}, draft, { model: v })); })),
          field('每多少轮摘要', numInput(cfg.turnsPerSummary, function (v) { setDraft(Object.assign({}, draft, { turnsPerSummary: v })); })),
          field('每日窗口(天)', numInput(cfg.dailyWindowDays, function (v) { setDraft(Object.assign({}, draft, { dailyWindowDays: v })); })),
          field('注入上限(字符)', numInput(cfg.maxMemoryChars, function (v) { setDraft(Object.assign({}, draft, { maxMemoryChars: v })); })),
          field('启用 showcard', check(cfg.showcardEnabled, function (v) { setDraft(Object.assign({}, draft, { showcardEnabled: v })); })),
          h('div', { style: { marginTop: '12px' } }, button('保存配置', saveConfig))
        );
      } else if (tab === 'pins') {
        var pins = state.pins || [];
        body = h('div', null,
          h('div', { style: S.note }, '置顶记忆会被注入每次对话的系统提示,永远保留。'),
          pins.length === 0 ? h('div', { style: S.note }, '暂无置顶记忆') : h('div', null, pins.map(function (p) {
            return h('div', { style: S.pin, key: p.id },
              h('span', { style: { flex: '1 1 auto' } }, p.content),
              button('删除', function () { savePins(pins.filter(function (x) { return x.id !== p.id; }).map(function (x) { return x.content; })); }, true));
          })),
          h('div', { style: Object.assign({}, S.row, { marginTop: '10px' }) },
            textInput(newPin, setNewPin),
            button('添加', function () { var v = String(newPin || '').trim(); if (!v) return; savePins(pins.map(function (x) { return x.content; }).concat([v])); setNewPin(''); }))
        );
      } else if (tab === 'compiled') {
        var m = memDraft || {};
        function ta(key) { return h('textarea', { style: S.textarea, value: m[key] || '', onChange: function (e) { var v = e.target.value; setMemDraft(Object.assign({}, m, (function () { var o = {}; o[key] = v; return o; })())); } }); }
        body = h('div', null,
          h('div', { style: S.note }, '这里是由自动编译产出的四段记忆;可手动修订并保存(「本周」每次会自动重新装配)。'),
          h('div', { style: S.card }, h('div', { style: { fontWeight: 500, marginBottom: '6px' } }, '重要事实'), ta('facts')),
          h('div', { style: S.card }, h('div', { style: { fontWeight: 500, marginBottom: '6px' } }, '今天'), ta('today')),
          h('div', { style: S.card }, h('div', { style: { fontWeight: 500, marginBottom: '6px' } }, '本周早些时候'), ta('week')),
          h('div', { style: S.card }, h('div', { style: { fontWeight: 500, marginBottom: '6px' } }, '长期情况'), ta('longterm')),
          button('保存汇编记忆', saveMemory)
        );
      } else if (tab === 'facts') {
        var facts = state.facts || { count: 0, items: [] };
        body = h('div', null,
          h('div', { style: S.note }, '事实库共 ' + facts.count + ' 条(最近 ' + (facts.items || []).length + ' 条展示)。'),
          (facts.items || []).slice().reverse().map(function (f, i) {
            return h('div', { style: S.card, key: i },
              h('div', null, f.fact),
              h('div', { style: S.note }, (f.tags && f.tags.length ? '#' + f.tags.join(' #') + ' · ' : '') + (f.time || f.createdAt || '')));
          }));
      } else {
        body = h('div', null,
          h('div', { style: S.note }, '经验库用 Markdown 维护:# 分类名,下面每行 “1. 内容”。'),
          h('textarea', { style: Object.assign({}, S.textarea, { minHeight: '260px' }), value: expDraft, onChange: function (e) { setExpDraft(e.target.value); } }),
          h('div', { style: { marginTop: '10px' } }, button('保存经验库', saveExperience))
        );
      }

      return h('div', { style: S.page },
        h('div', { style: S.tabs }, tabs.map(function (t) {
          return h('button', { key: t[0], style: Object.assign({}, S.tab, tab === t[0] ? S.tabOn : null), onClick: function () { setTab(t[0]); setMsg(''); } }, t[1]);
        })),
        h('div', { style: S.msg }, msg),
        body,
        h('div', { style: Object.assign({}, S.note, { marginTop: '18px' }) }, '数据目录: ' + ((state.meta && state.meta.root) || ''))
      );
    }

    // ────────────────────────── apply ──────────────────────────

    function apply(ctx) {
      window[GLOBAL_KEY] = { version: VERSION, fence: FENCE_LANG };

      ctx.slots.inject('conversation.chat.markdown.fence', function () {
        return ctx.slots.register(
          { name: 'conversation.chat.markdown.fence', key: FENCE_LANG, id: 'dsh-hana/fence/card' },
          CardFence
        );
      });

      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register(
          {
            name: 'settings.section',
            id: SETTINGS_ID,
            order: 42,
            label: function () { return 'Hana 记忆与卡片'; },
            inject: function () { return {}; },
          },
          SettingsPage
        );
      });

      ctx.effect(function () {
        return function () { if (window[GLOBAL_KEY]) delete window[GLOBAL_KEY]; };
      }, 'dsh-hana: fence + settings + marker');
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    exports.__internals = { VERSION: VERSION, GLOBAL_KEY: GLOBAL_KEY, FENCE_LANG: FENCE_LANG, SETTINGS_ID: SETTINGS_ID, buildDocument: buildDocument, CardFence: CardFence, SettingsPage: SettingsPage, parseExperience: parseExperience, serializeExperience: serializeExperience };
    return module.exports;
  }
});
