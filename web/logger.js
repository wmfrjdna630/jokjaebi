(function (global) {
  'use strict';

  const bridge = global.JokjebiAndroid;
  if (typeof bridge?.logEvent !== 'function') return;
  const types = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError']);
  const appSource = /^https:\/\/appassets\.androidplatform\.net\/assets\/([a-z-]+\.js)$/;

  function event(code, type = '', file = '', line = 0) {
    const location = appSource.exec(file);
    try {
      bridge.logEvent(code, types.has(type) ? type : '', location && line > 0 ? location[1] + ':' + line : '');
    } catch (_) {
      // A broken diagnostics bridge must not interrupt the app.
    }
  }

  global.JokjebiLogger = { event };
  global.addEventListener('error', error =>
    event('web.runtime', error.error?.name, error.filename, error.lineno));
  global.addEventListener('unhandledrejection', rejection =>
    event('web.rejection', rejection.reason?.name));
})(globalThis);
