import { mk, stubH, THREE } from './mock.mjs';
import * as director from '../src/sim/director.js';
const c = mk(stubH); const none = () => {}; Object.assign(c.sys, { input: { key: () => 'X', snap: none, clear: none, capture: none, release: none, onView: none, look: none }, camera: { snap: none, enter: none } });
const d = director.create(c); const t0 = performance.now(), G = d.course(); console.log('ms', (performance.now() - t0).toFixed(1)); for (const g of G) console.log(g.pos.toArray().map(Math.round).join(','), 'ground', Math.round(stubH(g.pos.x, g.pos.z)), 'r', g.radius);
