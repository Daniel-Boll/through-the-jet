import { createCtx } from '../src/core/ctx.js'; import * as flight from '../src/sim/flight.js'; import * as THREE from 'three';
export const R = 180 / Math.PI;
export function mk(land = null) { const ctx = createCtx({ getContext: () => ({}) }); ctx.sys.terrain = { heightAt: land || (() => -60) }; Object.assign(ctx.input, { stick: { x: 0, y: 0 }, pedals: 0, ab: 0, brake: 0, gearCmd: 0 }); ctx.ac.autopilot = false; ctx.sys.flight = flight.create(ctx); return ctx; }
export const stubH = (x, z) => { const d = Math.hypot(x, z + 12000) / 30000; return (Math.sin(x * .0004) * Math.cos(z * .0005) * 600 + Math.sin(x * .0013 + z * .0009) * 250 + 700) * Math.max(0, 1 - d * d) - 60; };
export function run(ctx, T, fn, dt = 1 / 60) { for (let t = 0; t < T; t += dt) { fn?.(t, ctx.ac); ctx.time += dt; ctx.sys.flight.update(dt); } }
export { THREE };
