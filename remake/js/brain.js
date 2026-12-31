/* Promise front for the search worker. Falls back to the main thread where
   workers are blocked (opening index.html straight from disk). */
window.HoptureBrain = (function () {
  "use strict";
  const waiting = new Map();
  let next = 1, worker = null;

  const local = (fn, args) => new Promise(done =>
    setTimeout(() => done(window.HoptureAI[fn](...args)), 30));

  function giveUp() {
    worker = null;
    for (const w of waiting.values()) local(w.fn, w.args).then(w.done);
    waiting.clear();
  }
  try {
    worker = new Worker('js/worker.js');
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (w) w.done(data.result);
    };
    worker.onerror = giveUp;
  } catch (e) { worker = null; }

  return {
    ask(fn, ...args) {
      if (!worker) return local(fn, args);
      return new Promise(done => {
        const id = next++;
        waiting.set(id, { fn, args, done });
        worker.postMessage({ id, fn, args, defs: window.HoptureCustom.all() });
      });
    }
  };
})();
