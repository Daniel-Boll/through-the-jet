const Z=ms=>new Promise(r=>setTimeout(r,ms)),a=ctx.ac,g=ctx.game,D=57.2958,R={},cv=ctx.renderer.domElement;
const until=async(f,ms=8000)=>{const t=performance.now();while(!f()&&performance.now()-t<ms)await Z(20);return !!f()};
const key=(t,c)=>(document.activeElement||document.body).dispatchEvent(new KeyboardEvent(t,{code:c,key:c.replace('Key','').toLowerCase(),bubbles:true,cancelable:true}));
const hold=async(c,ms)=>{key('keydown',c);await Z(ms);key('keyup',c)},tap=c=>hold(c,60);
await Z(1500);R.menu=[g.state,g.attract,ctx.view];
[...document.querySelectorAll('button')].find(b=>/mission/i.test(b.textContent)).click();
R.start=await until(()=>g.state==='playing');R.view0=ctx.view;await Z(500);
if(ctx.view!=='cockpit')await tap('KeyC');
ctx.settings.autoGcas=false;ctx.sys.flight.reset({pos:[0,500,24000],hdg:0,speed:240,throttle:.7});sim.set({pitch:-50,hdg:0,speed:240});R.crash=await until(()=>g.state==='crashed');R.crashInfo=[a.crashed,ctx.view,g.message.text,g.jets];await Z(1800);R.dlg=[...document.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>b.textContent.trim()).slice(0,8);await tap('KeyR');R.respawn=await until(()=>g.state==='playing',2500);R.after=[a.crashed,a.pos.toArray().map(Math.round),a.tas|0];ctx.settings.autoGcas=true;
ctx.input.touch={stickX:.8,stickY:0,throttle:.5,lookX:0,lookY:0};ctx.input.device='touch';await Z(600);R.touch=[+ctx.input.stick.x.toFixed(2),+a.throttleCmd.toFixed(2)];ctx.input.touch=null;

const btn=Array.from({length:17},()=>({pressed:false,value:0}));const pad={mapping:'standard',connected:true,axes:[-.9,0,0,0],buttons:btn};navigator.getGamepads=()=>[pad];const press=async(i,ms=120)=>{btn[i]={pressed:true,value:1};await Z(ms);btn[i]={pressed:false,value:0};await Z(120)};
await Z(1300);R.pad=[ctx.input.device,+ctx.input.stick.x.toFixed(2),+(a.roll*D).toFixed(0)];pad.axes[0]=0;await press(7,2200);R.padThr=[a.throttleCmd,ctx.input.ab];const vv=ctx.view;await press(3);R.padY=vv+'>'+ctx.view;await press(9);R.padStart=g.state;const fl=()=>document.activeElement.textContent.trim();R.f0=fl();await press(13);R.f1=fl();await press(12);R.f2=fl();await press(0);R.padA=g.state;
pad.axes[2]=.9;await Z(700);R.padLook=+(ctx.head.yaw*D).toFixed(0);pad.axes[2]=0;ctx.actions.menu();await Z(900);R.m=g.state;await press(13);R.mf=fl();
return R
