// dsh-hana — browser half.
//
// 顶层只注册 factory;所有副作用留在 apply() 里。
// exports 必须平铺导出 apply/inject,不要 export default。

window.__ModuleLoader__.load({
  id: 'dsh-hana',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');

    var VERSION = '0.1.0';
    var GLOBAL_KEY = '__DSH_HANA__';

    function apply(ctx) {
      window[GLOBAL_KEY] = {
        version: VERSION,
        hasSlots: !!(ctx && ctx.slots),
        at: new Date().toISOString()
      };
      ctx.effect(function () {
        return function () {
          if (window[GLOBAL_KEY]) delete window[GLOBAL_KEY];
        };
      }, 'dsh-hana: client marker');
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    exports.__internals = { VERSION: VERSION, GLOBAL_KEY: GLOBAL_KEY };
    return module.exports;
  }
});
