// Pages made by really flown missions (built-in pilot, no values set by hand). node tests/ui-c-flown.mjs <mid|complete|failed|land|sea|free|run16> [WxH]
import { execFileSync } from 'child_process'; import fs from 'fs'; import path from 'path';
const root = path.resolve(import.meta.dirname, '..'), tools = path.resolve(root, '../../tools'), [, , sc, size = '1440x900'] = process.argv, [w, h] = size.split('x');
const bot = fs.readFileSync(path.resolve(root, '../../tests/bot.js'), 'utf8');
const code = `const OPT={flareAt:6${sc === 'failed' ? ',noflare:1' : ''}};const wait=ms=>new Promise(r=>setTimeout(r,ms));${bot}
const S='${sc}',D=S.displays,nav=()=>ctx.waypoints[0].pos,out={};
const miss=()=>{const i=g.gates.findIndex(q=>q.next);if(i===2&&g.state==='playing')nav().y+=900;return false};
gfx(false);
if(S==='run16'){ctx.actions.start('free');fly(()=>g.time>5);g.result={title:'Run complete',rows:[['Time','1:42.31','good'],['Place','2nd'],['Medal','Silver','good'],['Best lap','0:46.90','good'],...[1,2,3,4,5,6,7,8,9,10,11,12].map(i=>['Split '+i,'0:0'+(i%9)+'.31',i%5?'good':'bad'])],course:Array.from({length:120},(_,i)=>{const a=i/119*6.283;return[Math.cos(a)*(6000+1500*Math.sin(3*a)),Math.sin(a)*(3500+900*Math.cos(2*a))]})};g.state='complete';}
else if(S==='free'){ctx.actions.start('free');const a0=a.pos.clone();fly(()=>{const q=g.time;nav().set(a0.x+Math.sin(q/25)*9000,2500,a0.z-q*150);return q>90});ctx.actions.pause(true);}
else{ctx.actions.start('mission');
 if(S==='mid'){fly(()=>miss()||g.gates.filter(q=>q.passed).length>=5);fly(()=>g.gates.filter(q=>q.passed).length>=6||(ctx.frame%600===599));ctx.actions.pause(true);}
 if(S==='complete')fly(()=>miss()||g.state==='complete');
 if(S==='land'||S==='sea'){fly(()=>g.gates.filter(q=>q.passed).length>=(S==='sea'?1:6));ctx.settings.autoGcas=false;const hx=a.pos.clone();fly(()=>{if(S==='sea')nav().set(hx.x-6000,-1500,hx.z+4000);else nav().set(hx.x+4000,-600,hx.z-2500);return g.state!=='playing'},120);}
 if(S==='failed'){fly(()=>miss()||g.gates.filter(q=>q.passed).length>=4);ctx.settings.autoGcas=false;fly(()=>{const p=a.pos;if(g.state==='playing'&&(g.time%60)>25)nav().set(p.x+3000,-1500,p.z-2000);return g.jets<=0},600);out.lastJet=g.state;}
}
gfx(true);b=null;ctx.input.bot=null;if(SC==='failed'&&${+w}>0)for(let i=0;i<120&&g.state!=='complete';i++)await wait(250);{const f0=ctx.frame,n=SC==='land'||SC==='sea'?40:90;for(let i=0;i<200&&ctx.frame<f0+n;i++)await wait(50);}
const T=ctx.sys.displays,m=T.menuPictures?.().find(p=>p.kind==='map');
Object.assign(out,{state:g.state,view:ctx.view,time:+g.time.toFixed(1),jets:g.jets,result:g.result&&{...g.result,course:undefined,rows:undefined},layout:T.checkMenuLayout(),targets:T.menuTargets().map(t=>t.id).join(),path:m&&m.pathPixels.length,pathInside:m&&m.pathPixels.every(q=>q[0]>=m.x&&q[0]<=m.x+m.w&&q[1]>=m.y&&q[1]<=m.y+m.h),own:m&&m.ownPixel.map(Math.round),track:ctx.sys.track.count,crash:document.querySelector('.crash-controls').innerText});
if(g.result?.scoreRows)out.sum=g.result.scoreRows.reduce((s,r)=>s+r[2],0)===g.result.score;return out;`.replace('b=null;', '').replace("const S='", "const SC='").replace(',D=S.displays', '').replaceAll("S==='", "SC==='");
process.stdout.write(execFileSync(process.execPath, [tools + '/shot.mjs', '--root', root, '--nobuild', '--live', '--wait', '200', '--w', w, '--h', h, '--out', `${root}/shots/f-${sc}-${size}.png`, '--eval', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
