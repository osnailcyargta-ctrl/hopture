/* Runs the same engine and search off the main thread, so animations never stutter. */
self.window = self;
importScripts('engine.js', 'book.js', 'custom.js', 'ai.js');
self.onmessage = ({ data: { id, fn, args, defs } }) => {
  self.HoptureCustom.setAll(defs);
  self.postMessage({ id, result: self.HoptureAI[fn](...args) });
};
