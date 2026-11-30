// dsh-hana — browser half.
//
// 顶层只注册 factory;副作用留在 apply()。平铺导出 apply/inject,不要 default。
//
// showcard:注册 conversation.chat.markdown.fence 的 'hana-card' HOC 层,
// 把围栏内容渲染成 sandboxed iframe(交互 HTML/SVG)。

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

    // 与 host 的 lib/showcard/document.js 保持同构的最小包壳。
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
      // 流式中先显示原始代码块,settle 后再换成卡片(与官方 math 层一致)
      if (!props || props.streaming) return props ? props.children : null;
      var code = props.code;
      var srcDoc = React.useMemo(function () { return buildDocument(code); }, [code]);
      var heightState = React.useState(240);
      var height = heightState[0];
      var setHeight = heightState[1];
      var frameRef = React.useRef(null);

      React.useEffect(function () {
        function onMessage(event) {
          var frame = frameRef.current;
          if (!frame || event.source !== frame.contentWindow) return;
          if (!event.data || event.data.type !== 'hana.card-resize') return;
          var h = Number(event.data.height);
          if (Number.isFinite(h) && h > 0) setHeight(Math.min(MAX_HEIGHT, Math.ceil(h) + 2));
        }
        window.addEventListener('message', onMessage);
        return function () { window.removeEventListener('message', onMessage); };
      }, []);

      React.useEffect(function () {
        var id = setTimeout(function () {
          try {
            var frame = frameRef.current;
            if (frame && frame.contentWindow) frame.contentWindow.postMessage('hana.card-ping', '*');
          } catch (e) { /* ignore */ }
        }, 300);
        return function () { clearTimeout(id); };
      }, [srcDoc]);

      return React.createElement(
        'div',
        { style: { width: '100%', borderRadius: 'var(--dsw-radius-md, 8px)', overflow: 'hidden', border: '0.5px solid var(--dsw-alias-border-l2, rgba(0,0,0,0.1))' } },
        React.createElement('iframe', {
          ref: frameRef,
          srcDoc: srcDoc,
          sandbox: 'allow-scripts',
          scrolling: height >= MAX_HEIGHT ? 'auto' : 'no',
          style: { width: '100%', height: height + 'px', border: '0', display: 'block', background: 'transparent' },
          title: props.title || 'Interactive card'
        })
      );
    }

    function apply(ctx) {
      window[GLOBAL_KEY] = { version: VERSION, fence: FENCE_LANG };

      ctx.slots.inject('conversation.chat.markdown.fence', function () {
        return ctx.slots.register(
          { name: 'conversation.chat.markdown.fence', key: FENCE_LANG, id: 'dsh-hana/fence/card' },
          CardFence
        );
      });

      ctx.effect(function () {
        return function () {
          if (window[GLOBAL_KEY]) delete window[GLOBAL_KEY];
        };
      }, 'dsh-hana: fence + marker');
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    exports.__internals = { VERSION: VERSION, GLOBAL_KEY: GLOBAL_KEY, FENCE_LANG: FENCE_LANG, buildDocument: buildDocument, CardFence: CardFence };
    return module.exports;
  }
});
