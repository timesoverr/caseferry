import { audit, limits } from '../src/index.js';

self.onmessage = async ({ data }) => {
  try {
    const files = [];
    let bytes = 0;
    if (data.length > limits.files) throw new Error('Supply up to 256 files.');
    const labels = new Set();
    for (const item of data) {
      if (item.size >= limits.perFile || (bytes += item.size || 0) >= limits.total)
        throw new Error('File size must be < 30 MB per file and < 100 MB in total.');
      const xml = item.xml ?? new TextDecoder('utf-8', { fatal: true }).decode(await item.arrayBuffer());
      let name = item.name;
      for (let i = 2; labels.has(name); i++) name = i + '/' + item.name;
      labels.add(name);
      files.push({ name, xml });
    }
    self.postMessage({ report: audit(files) });
  } catch (e) {
    self.postMessage({ error: e.message || 'Invalid input' });
  }
};
