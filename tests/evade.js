// launches the surface missile under controlled reactions; outcome per case. gfx off.
BOT.gfx(false);const V3=sim.THREE,out={},t0=performance.now();
const cases={none:[0,0],flare8:[8,0],flare5:[5,0],flare3:[3,0],flare5x2:[5,0,2],'turn5':[0,5],'flare8+turn':[8,8],'flare5+turn':[5,5],'flare3+turn':[3,3],'flare2+turn':[2,2]};
ctx.actions.start('free');ctx.settings.autoGcas=true;
for(const k in cases){const [fa,ta,n=1]=cases[k];let win=0,hit=0,tm=[],N=6;
 for(let i=0;i<N;i++){ctx.sys.effects.reset();ctx.game.state==='crashed'&&ctx.actions.restart();ctx.sys.flight.reset({pos:[2500+i*900,1700,4000+i*700],hdg:(i*60)%360,speed:250,throttle:.8});a.autopilot=false;ctx.weapons.flares=60;const b=ctx.input.bot={x:0,y:0,throttle:.85};
  let res=0,seen=0;const E0=ev.length;ctx.sys.effects.launchThreat();let fired=0,last=-9;
  for(let f=0;f<60*22&&!res;f++){const m=ctx.tracks.find(t=>t.kind==='missile'&&t.side==='hostile');const T=m?m.tti:99;if(fa&&fired<n&&T<fa&&f>60&&f-last>60){ctx.actions.flare();fired++;last=f}
   if(ta&&T<ta&&f>60){const s=i%2?1:-1;b.x=Math.max(-1,Math.min(1,(s*1.35-a.roll)*2));b.y=Math.abs(a.roll)>.8?1:0;b.ab=1}else{b.x=Math.max(-1,Math.min(1,-a.roll*1.5));b.y=0}
   sim.step(1,1/60);for(let q=E0;q<ev.length;q++){if(ev[q].startsWith('missileDefeated'))res='W:'+ev[q].split(':')[1];if(ev[q].startsWith('playerHit'))res='H'}if(ctx.game.state==='crashed'&&!res)res='C';if(res)seen=f/60}
  tm.push((res||'timeout')+'@'+seen.toFixed(1))}
 out[k]=tm.join(' ')}
return {ms:performance.now()-t0|0,out};
