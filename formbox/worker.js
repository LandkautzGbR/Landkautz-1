import { generate, bestPlane, sampleOwl } from './geometry.js';
let pos = null;
onmessage = async ({ data: { id, type, positions, settings } }) => {
  try {
    if (positions) pos = positions;
    if (type === 'model') return postMessage({ id, ok: true });
    if (type === 'sample') return postMessage({ id, ok: true, result: await sampleOwl() });
    if (type === 'best') return postMessage({ id, ok: true, result: bestPlane(pos) });
    const result = await generate(pos, settings, step => postMessage({ id, step }));
    postMessage({ id, ok: true, result }, [...new Set(result.parts.flatMap(p => [p.pos.buffer, p.tri.buffer]))]);
  } catch (e) { postMessage({ id, ok: false, error: e && e.message || String(e) }); }
};
