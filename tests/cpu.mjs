import { world, pilot } from './world.mjs';
for (const v of ['cockpit','chase']) { const c = world(); c.actions.start('mission'); c.actions.setView(v); for (let i=0;i<3000;i++){pilot(c,c.waypoints[0].pos,260);c.tick();}
 global.gc?.(); const N=6000,h=process.memoryUsage().heapUsed,t=performance.now(); for(let i=0;i<N;i++){c.tick();} const ms=(performance.now()-t)/N,k=(process.memoryUsage().heapUsed-h)/N; console.log(v,'ms/frame',ms.toFixed(4),'bytes/frame',k.toFixed(0),c.game.phase,c.game.state); }
