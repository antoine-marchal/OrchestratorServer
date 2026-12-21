// Shipped inside the Playwright copy embedded in the pkg binaries.
//
// playwright-core requires `inspector` at load time, but the Node runtime
// inside a pkg binary is built without it (ERR_INSPECTOR_NOT_AVAILABLE).
// Playwright only uses it to know whether a debugger is attached, so an inert
// replacement is enough. On a regular Node this file does nothing.
'use strict';
const Module = require('module');

let available = true;
try { require('inspector'); } catch { available = false; }

if (!available && !Module.__orchestratorInspectorShim) {
  Module.__orchestratorInspectorShim = true;
  const { EventEmitter } = require('events');
  class Session extends EventEmitter {
    connect() {}
    connectToMainThread() {}
    disconnect() {}
    post(_method, params, callback) {
      const cb = typeof params === 'function' ? params : callback;
      if (cb) process.nextTick(cb, new Error('Inspector is not available in this runtime'));
    }
  }
  const stub = { url: () => undefined, open() {}, close() {}, waitForDebugger() {}, console, Session };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return /^(node:)?inspector(\/promises)?$/.test(request) ? stub : load.call(this, request, ...rest);
  };
}
