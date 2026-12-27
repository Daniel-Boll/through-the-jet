// Surface shading for land and sea in one material (one mesh, no z-fighting; the coast is decided per pixel from the height texture).
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
import { HEIGHT_GLSL } from './terrain_bake.js';
import { WAVE_TILES } from './terrain_detail.js';

// Earth curvature, only beyond 40 km so nearby objects placed on y=0 agree with the sea.
export const CURVE = `float curveDrop(vec2 r){float d=max(0.,length(r)-40000.);return d*d/12742000.;}`;
export const TERRAIN_VERT = HEIGHT_GLSL + CURVE + `
in vec4 aN;uniform vec3 uCamPos;out vec3 vW;
float hh(vec2 w,float lod){vec2 a=abs(w);return max(a.x,a.y)>=48000.?0.:max(0.,hBS(w,lod));}
void main(){vec2 g=position.xy;float cell=aN.z/32.,l0=log2(cell*float(textureSize(uTH,0).x)/TSIZE),lod=clamp(floor(l0+.6),0.,6.),l2=clamp(floor(l0+1.6),0.,6.);
  vec2 w=aN.xy+g*cell;float d=distance(vec3(w.x,hh(w,lod),w.y),uCamPos),k=clamp((d/aN.w-.90)/.085,0.,1.);
  vec2 od=g-2.*floor(g*.5);w-=od*cell*k;
  float y=mix(hh(w,lod),hh(w,l2),k);vW=vec3(w.x,y,w.y);vec3 r=vW-uCamPos;r.y-=curveDrop(r.xz);gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(r,1.);}`;

export const COVER_GLSL = `
// forest cover at a point from the baked density and tiling noise; shared by the ground shader and the instanced trees
float forestCover(float dens,vec4 nB){return smoothstep(.36,.58,dens+(nB.b-.5)*.95+(nB.r-.5)*.45-(nB.g-.45)*.3);}
float birchMix(vec4 nA,vec4 nB,float h){return clamp(smoothstep(.54,.68,nA.a*.6+nB.r*.4)+smoothstep(360.,560.,h+(nB.r-.5)*260.),0.,1.);}
`;
const SHARED = `precision highp sampler2DArray;uniform sampler2D uTN;uniform sampler2DArray uTM,uTD;uniform sampler2D uTL,uTTown;uniform vec4 uTTownR;
uniform vec3 uCamPos;uniform float uTime;
`;
export const LIT_GLSL = `
vec3 irView(float h){return vec3(pow(clamp((h-.29)/.42,0.,1.),2.1)*.85/(1.+12.*uNight));} // debug view of the heat channel

vec3 lit(vec3 alb,vec3 n,float sh,float ao,vec3 key){return alb*(key*(max(dot(n,uKeyDir),0.)*sh)+atmoAmbient(n)*ao);}
`;
export const TERRAIN_FRAG = PRECISION + 'in vec3 vW;' + OUT + COMMON + SHARED + ATMO_GLSL + HEIGHT_GLSL + COVER_GLSL + LIT_GLSL + `
uniform sampler2D uW0,uW1,uW2;uniform vec4 uShip;uniform vec3 uWind;uniform float uMss,uTDbg,uTreeR;
vec3 gX,gY;float px;
vec4 D(float l,vec2 uv){return texture(uTD,vec3(uv,l));}
vec4 Dg(float l,vec2 uv,vec2 dx,vec2 dy){return textureGrad(uTD,vec3(uv,l),dx,dy);}
// detail normal pair in the horizontal plane
vec4 Dt(float l,float s,vec2 o){return Dg(l,vW.xz/s+o,gX.xz/s,gY.xz/s);}
vec4 side(float l,float s,vec3 n){ // biplanar on the two vertical planes; returns world-space normal offset in xyz, height*albedo packed separately
  return vec4(0);}

void landShade(vec4 Nt,vec4 m0,vec4 m1,vec2 lt,float h,float dist,vec3 V,out vec3 col,out float heat){
  vec3 n0=Nt.xyz*2.-1.;n0=normalize(n0);vec3 n=n0;vec2 p=vW.xz;float cav=Nt.a*2.-1.,steep=1.-n0.y;
  vec4 nA=D(0.,p/7300.),nB=D(0.,p/610.+.37),nC=D(0.,p/57.+.11);
  float fp1=1.-smoothstep(1.2,5.,px),fp2=1.-smoothstep(4.,18.,px);
  float key_=cloudShadow(vW)*lt.r;float sky=m0.b;
  vec2 tu=(p-uTTownR.xy)/uTTownR.z;vec4 tm=vec4(0);bool inT=max(abs(tu.x-.5),abs(tu.y-.5))<.497;if(inT){tm=textureGrad(uTTown,tu,gX.xz/uTTownR.z,gY.xz/uTTownR.z);key_*=1.-tm.a*.92;}
  vec3 key=atmoKeyLight(vW)/PI*key_;
  // ---- layer weights
  float nz=(nB.r-.5)*.8+(nA.b-.5)*.5+(nC.r-.5)*.22;
  float rockW=smoothstep(.17,.42,steep+nz*.3+(nA.g-.45)*.12+smoothstep(500.,1300.,h)*.12-.085*smoothstep(620.,380.,h));
  float outc=smoothstep(.535,.66,nB.g*.55+nC.g*.2+D(0.,p/1900.+.6).g*.35-cav*.45+steep*.5-m0.r*.25)*(1.-m1.b)*(1.-m1.a);rockW=max(rockW,outc*.95);
  float scree=m0.a*smoothstep(-.35,.1,nz+.2)*(1.-smoothstep(.36,.5,steep));
  float cover=forestCover(m0.g,nB);
  bool full=cover*smoothstep(3.,8.,h)>.985&&dist>uTreeR&&m1.b<.02&&m1.g<.05&&!inT; // closed canopy hides everything below
  vec4 gr=vec4(.5),gr2=vec4(.5);vec3 a=vec3(.04),dn=vec3(0);float tex=1.,alp=0.,moist=0.,hRock=.05,hDay=.075,rh=.5,rT=0.;
  if(full){rockW=0.;}else{
  // ---- ground: grass, heath, fell field
  gr=Dt(3.,31.,vec2(0));gr2=Dg(3.,mat2(.8,.6,-.6,.8)*p/173.,mat2(.8,.6,-.6,.8)*gX.xz/173.,mat2(.8,.6,-.6,.8)*gY.xz/173.);
  alp=smoothstep(330.,900.,h+nz*260.);moist=smoothstep(.28,.6,m0.r+cav*.12);
  vec3 grass=mix(vec3(.066,.088,.026),vec3(.105,.105,.04),clamp(nz*1.4+.45,0.,1.)),heath=mix(vec3(.066,.056,.026),vec3(.098,.078,.036),nC.b),fell=mix(vec3(.105,.098,.072),vec3(.15,.143,.125),nC.r);
  a=mix(mix(grass,heath,smoothstep(.38,.62,nA.g*.6+nB.a*.5-moist*.35+alp*.25)),fell,alp*(1.-moist*.6));
  a=mix(a,vec3(.05,.075,.02),moist*.5*(1.-alp));a*=(.42+.5*gr.a*mix(.6,1.,fp1)+.3*gr2.a+.5*nB.a)*mix(.72,1.2,smoothstep(.25,.7,nC.g*.6+nB.b*.5));
  dn=vec3((gr.xy-.5)*1.1*fp1+(gr2.xy-.5)*.7*fp2,0.).xzy;tex=mix(.75,1.,gr.b)*1.05;
  // hDay/hRock = thermal class: heat above ambient per unit of sun load
  hDay=mix(.078,.105,alp);
  // ---- scree and bare rock
  if(scree>.01){vec4 s=Dt(2.,37.,vec2(.2)),s2=Dt(2.,173.,vec2(.6));vec3 c=mix(vec3(.13,.125,.112),vec3(.21,.2,.18),s.a*.6+s2.a*.4)*(.8+.4*nB.b);a=mix(a,c,scree);dn=mix(dn,vec3((s.xy-.5)*1.7*fp1+(s2.xy-.5)*1.5*fp2,0.).xzy,scree);tex=mix(tex,.6+.55*s.b+.2*s2.b,scree);hDay=mix(hDay,.15,scree);}
  rT=smoothstep(.0,1.,rockW);
  if(rockW>.005){
    float wx=smoothstep(.35,.65,abs(n0.x)/(abs(n0.x)+abs(n0.z)+1e-4)),top=smoothstep(.72,.86,n0.y);
    vec4 r1=mix(Dg(1.,vW.xy/760.,gX.xy/760.,gY.xy/760.),Dg(1.,vW.zy/760.+.5,gX.zy/760.,gY.zy/760.),wx);
    vec4 r2=mix(Dg(1.,vW.xy/118.,gX.xy/118.,gY.xy/118.),Dg(1.,vW.zy/118.+.5,gX.zy/118.,gY.zy/118.),wx);
    vec4 r3=Dg(1.,p/310.,gX.xz/310.,gY.xz/310.);r1=mix(r1,r3,top);r2=mix(r2,r3,top*.7);
    vec2 d1=(r1.xy-.5)*1.5+(r2.xy-.5)*1.35;vec3 sn=mix(mix(vec3(d1.x,d1.y,0.),vec3(0.,d1.y,d1.x),wx),vec3(d1.x,0.,d1.y),top);
    // strata: tilted bands with warped, uneven thickness; dark amphibolite sheets in pale gneiss
    float sy=dot(vW,vec3(.16,1.,-.11))+150.*(nA.r-.5)+38.*(nB.r-.5);vec4 st=Dg(0.,vec2(sy/530.,nA.a*.15+dot(p,vec2(1.3e-5,2e-5))),vec2(max(abs(dot(gX,vec3(.16,1.,-.11)))/530.,mix(.004,.05,top)),0.),vec2(0.,max(abs(dot(gY,vec3(.16,1.,-.11)))/530.,mix(.004,.05,top))));
    vec3 rc=mix(vec3(.098,.094,.088),vec3(.205,.194,.175),smoothstep(.3,.72,st.r*.75+r1.a*.35));rc=mix(rc,vec3(.062,.061,.060),smoothstep(.60,.72,st.b)*.55*smoothstep(.35,.6,nA.b));
    vec2 sa=p/240.;float stn=mix(Dg(0.,vec2(sa.x,vW.y/2600.),vec2(gX.x/240.,0.),vec2(gY.x/240.,0.)).r,Dg(0.,vec2(sa.y,vW.y/2600.),vec2(gX.z/240.,0.),vec2(gY.z/240.,0.)).r,wx);rc*=mix(1.,.62+.75*stn,(1.-top)*.9);rc=mix(rc,vec3(.17,.135,.095),smoothstep(.55,.8,nB.a)*.4);
    rc=mix(rc,vec3(.085,.09,.055),.5*smoothstep(900.,200.,h)*smoothstep(.45,.7,nC.a*.5+r2.a*.6)); // lichen and moss low down
    rc*=(.55+.5*r1.a+.45*r2.a)*mix(.62,1.12,smoothstep(.1,.75,r1.b*.6+r2.b*.4));
    rc*=1.-.45*smoothstep(.36,.62,m0.r+cav*.2); // wet streaks in gullies
    rh=r1.b*.55+r2.b*.45;float ledge=smoothstep(.12,.42,d1.y*(1.-top)+(rh-.5)*.3)*smoothstep(1050.,500.,h)*(1.-smoothstep(.55,.8,steep));float rw=smoothstep(.3,.7,rockW*(1.-ledge*.85)+(rh-.45)*.9);a=mix(a,rc,rw);dn=mix(dn,sn*mix(.55,1.,fp2),rw);tex=mix(tex,.72+.42*rh,rw);{float q=mix(rT,rw,.45);hDay=mix(hDay,.128,q);hRock=mix(-.02,.022,q);}rockW=rw;
  }else{hRock=-.02;rockW=0.;}
  }
  // ---- farmland
  if(m1.b>.02){vec2 q=mat2(.92,.39,-.39,.92)*p+60.*(nA.rb-.5);vec2 c=q/vec2(210.,118.);c.x+=h11(floor(c.y)*7.3)*3.;vec2 id=floor(c),f=c-id;float r=h12(id+17.),e=min(min(f.x,1.-f.x)*210.,min(f.y,1.-f.y)*118.),w=max(1.5,px);
    vec3 c1=r<.35?vec3(.075,.125,.03):r<.6?vec3(.115,.15,.045):r<.78?vec3(.19,.17,.075):r<.9?vec3(.085,.07,.05):vec3(.055,.1,.022);
    float row=sin((r<.5?q.x:q.y)*6.2831853/(r<.6?9.:4.5));c1*=1.+.09*row*(1.-smoothstep(1.,3.,px))+.35*(nB.b-.5)+.3*(gr.a-.5);c1=mix(c1,vec3(.035,.05,.018),(1.-smoothstep(1.5,1.5+w*1.5,e))*.8);
    float k=smoothstep(.3,.6,m1.b+(nB.b-.5)*.3);a=mix(a,c1,k);dn*=1.-.6*k;hDay=mix(hDay,r>.6&&r<.9?.13:.06,k);cover*=1.-k;}
  // ---- shore: pale rock and pebbles above a dark tidal band
  float sh=1.-smoothstep(2.5,7.,h+nz*3.);if(sh>0.){vec3 c=mix(vec3(.17,.16,.14),vec3(.12,.1,.075),step(.5,nB.a));c=mix(vec3(.03,.032,.024),c*(.7+.6*gr2.a),smoothstep(.7,1.9,h+nz*1.2));a=mix(a,c,sh);hDay=mix(hDay,.12,sh);}
  // ---- town ground and roads
  float light=0.,road=0.;
  float ds=(1.-m1.g)*64.;if(m1.g>.05){float w=max(.8,px*.6);road=(1.-smoothstep(3.6-w,3.6+w,ds))*min(1.,3.6/max(px*.5,3.6));float vg=(1.-smoothstep(5.,8.+w,ds));a=mix(a,vec3(.1,.1,.06),vg*.6*(1.-road));cover*=smoothstep(7.,13.,ds);}
  if(inT){
    vec3 yard=mix(vec3(.13,.125,.115),vec3(.2,.19,.175),nC.b);a=mix(a,mix(vec3(.07,.11,.03),vec3(.1,.13,.045),nC.r)*(.7+.6*gr.a),m1.a*.85*(1.-sh));a=mix(a,yard,tm.b);road=max(road*(1.-m1.a),tm.r);light=tm.g;cover*=(1.-smoothstep(.0,.2,tm.b+tm.r));dn*=1.-.8*max(tm.b,tm.r);rockW*=1.-m1.a;}
  vec3 asph=vec3(.055,.056,.058)*(.85+.4*nC.b);a=mix(a,asph,road);dn*=1.-road;tex=mix(tex,1.,road);hDay=mix(hDay,.2,road);hRock=mix(hRock,.055,road);
  // ---- snow
  float sl=960.+210.*n0.z-330.*cav+520.*(nA.r-.5)+230.*(nB.b-.5);float sw=(h-sl)/210.;
  float hold=smoothstep(.45,.25,steep+(.5-rh)*.5-smoothstep(1200.,2000.,h)*.06);
  float sn=smoothstep(-.18,.18,sw+(rh-.5)*-1.1*rockW+(nC.r-.5)*.5)*hold;sn*=1.-road;
  // ---- forest canopy (beyond the instanced trees) and forest floor (under them)
  float shade=1.,fo=cover*smoothstep(3.,8.,h);vec3 nn=normalize(vec3(n0.x+dn.x*n0.y,n0.y+dn.y*.7,n0.z+dn.z*n0.y));float gap=1.;
  if(fo>.01){float bm=birchMix(nA,nB,h);vec2 o=vec2(0);vec4 c4=Dt(4.,448.,o),c5=Dt(5.,448.,o),c=mix(c4,c5,step(.5,bm));vec4 cl=D(0.,p/830.+.7);float cf=1.-smoothstep(10.,45.,px);float far=1.-smoothstep(1.2,4.,px),tr=smoothstep(uTreeR*.72,uTreeR*.98,dist);
    vec3 cc=mix(mix(vec3(.0115,.0185,.0088),vec3(.027,.038,.0165),c.a),mix(vec3(.030,.052,.016),vec3(.050,.071,.023),c.a),bm);cc*=.72+.75*nA.b*.7+.5*(nB.a-.35);
    float ch=mix(.42,c.b,far);vec3 fl=mix(vec3(.024,.027,.012),vec3(.036,.047,.017),nC.r);fl=mix(fl,vec3(.047,.036,.021),smoothstep(.45,.7,gr2.b*.6+nC.b*.4)*.7)*(.3+1.*gr.a*mix(.7,1.,fp1)+.55*gr2.a);
    vec3 can=cc*mix(.55,1.35,smoothstep(.02,.75,ch))*mix(1.,(.62+.8*cl.b)*(.7+.65*cl.g),cf);a=mix(a,mix(fl,can,tr),fo);
    vec3 cn=normalize(vec3(n0.x+(c.x-.5)*1.5*far+(cl.b-cl.r)*.9*cf,n0.y,n0.z+(c.y-.5)*1.5*far+(cl.a-cl.g)*.7*cf));nn=normalize(mix(nn,mix(normalize(mix(n0,nn,.75)),cn,tr),fo));
    // crowns shade each other: bright with the light behind you, dark against it
    float opp=mix(.5,1.15,pow(clamp(dot(V,uKeyDir)*.5+.5,0.,1.),1.5));shade=mix(1.,mix(.55,opp*mix(.55,1.15,smoothstep(.0,.6,ch)),tr),fo*(1.-.5*uKeyDir.y));gap=mix(1.,mix(.5,.6+.4*ch,tr),fo);tex=mix(tex,1.,fo);
    hDay=mix(hDay,.052,fo);hRock=mix(hRock,.012+.03*(ch-.4),fo);sn*=1.-.85*fo;rockW*=1.-fo;}
  // crowns throw shadows onto open ground beside them
  if(m0.g>.12&&fo<.98&&px<3.&&uKeyDir.y>.03){vec2 k=uKeyDir.xz/max(uKeyDir.y,.18);float ts=0.;for(int i=0;i<3;i++){float z=2.5+4.2*float(i);vec2 q=p+k*z;vec4 q2=textureLod(uTD,vec3(q/610.+.37,0.),1.);ts=max(ts,smoothstep(z/19.,z/19.+.08,textureLod(uTD,vec3(q/448.,4.),clamp(log2(px/.44),0.,4.)).b)*forestCover(m0.g,q2));}shade*=1.-.75*ts*(1.-fo)*(1.-smoothstep(1.5,3.,px));}
  if(sn>.003){vec4 s=Dt(6.,43.,vec2(0)),s2=Dt(6.,390.,vec2(.3));vec3 sc=vec3(.80,.835,.88)*(.93+.1*nB.b);sc=mix(sc,vec3(.62,.6,.55),.25*smoothstep(.5,.1,sw)); // dusty old snow at the edge
    a=mix(a,sc,sn);vec3 snN=normalize(vec3(n0.x+(s.x-.5)*.5*fp1+(s2.x-.5)*.8*fp2,n0.y,n0.z+(s.y-.5)*.5*fp1+(s2.y-.5)*.8*fp2));nn=normalize(mix(nn,snN,sn*.9));tex=mix(tex,1.,sn);}
  col=lit(a*tex,nn,shade,sky*gap*mix(.75,1.,tex),key);
  // light scattered from sunlit valley walls and snow, strongest where the sky is most blocked
  col+=a*key_*0.+a*atmoKeyLight(vW)/PI*(1.-sky)*.05*(1.-lt.r*.5);
  if(sn>.05){vec3 H=normalize(V+uKeyDir);float s=pow(max(dot(nn,H),0.),24.)*.12;col+=key*s*sn;
    if(px<.5){vec2 g=p*9.;vec2 r=h22(floor(g)+floor(V.xz*40.));col+=key*sn*step(.992,r.x)*smoothstep(.35,.1,length(fract(g)-.5))*3.*(1.-smoothstep(.12,.5,px));}}
  // street light pools and road lamps
  float on=smoothstep(.25,.6,uNight);col+=a*vec3(1.,.72,.42)*light*on*.075;
  // ---- infrared: air column + soil/rock memory of the sun + radiative cooling under open sky
  float day=1.-uNight,air=.497-.045*h*.001,nl=max(dot(nn,uKeyDir),0.),nl0=max(dot(n0,uKeyDir),0.);
  float load=lt.g*mix(1.,clamp(.45+.55*(nl+.08)/(nl0+.08),.4,1.7),day),grain=(tex-.85)*.06+(nC.r-.5)*.02*fp2+(nB.b-.5)*.018+(nB.g-.45)*.02;
  float t=air+hDay*1.15*load*day+hDay*.42*load*uNight-.028*day*(1.-lt.r)*(1.-fo*.5)-.03*day*moist*(1.-fo*.6)+grain*(1.-.5*fo);
  t+=uNight*(hRock*1.3-.045*sky*n0.y*(1.-rockW*.6)+.02*cav*rockW+.02*moist-.014*(1.-smoothstep(0.,260.,h))*(1.-fo)*(1.-road)*(1.-rockW));
  t+=day*lt.r*.05*(nl-.45)-.03*smoothstep(.35,.8,m0.r)*(1.-.4*uNight)*(1.-sn)+.02*cav*(uNight-.5*day);
  t+=(nn.y-n0.y)*-.05*uNight+(rh-.5)*.03*rockW;t+=(a.g-.08)*-.15*(1.-sn)*day*(1.-fo);
  t+=light*on*.02+tm.b*mix(.02,.03,uNight);
  float ts=.335-.018*smoothstep(1000.,2000.,h)-.035*uNight*sky+.03*day*load+.02*(dot(nn,uKeyDir)-dot(n0,uKeyDir))*day;ts+=(nC.r-.5)*.008+(nn.y-.9)*.02;t=mix(t,ts,sn);
  heat=t;
}

// ---- water ------------------------------------------------------------------------------------------------------------
float meanFresnel(float cv,float sv){return .02+.98*pow(1.-cv,5.*exp(-2.69*sv))/(1.+22.7*pow(sv,1.5));}
float lambda_(float c,float s){float v=c/max(1e-4,sqrt(max(1e-6,1.-c*c))*s*1.41421);return v<1.6?(1.-1.259*v+.396*v*v)/(3.535*v+2.181*v*v):0.;}
vec2 wake(vec2 p,out float foam){ // Kelvin wake + turbulent centre. returns slope added in world xz
  foam=0.;vec2 r=p-uShip.xy;vec2 d=uShip.zw;float U=length(d);if(U<1.)return vec2(0);d/=U;float x=-dot(r,d)+130.,y=dot(r,vec2(-d.y,d.x)),ay=abs(y);if(x<0.||x>14000.||ay>x*.42+60.)return vec2(0);
  vec4 n=D(7.,p/70.);float hw=17.+x*.022,c=exp(-ay*ay/(hw*hw));foam=c*exp(-x/900.)*(.35+1.1*n.r)+c*.3*exp(-x/3500.)*n.g;
  float k0=9.81/(U*U),arm=x*.3536,a=exp(-pow((ay-arm*.93)/(14.+x*.035),2.))*exp(-x/4200.);foam+=smoothstep(.5,.9,n.b)*a*.55*exp(-x/700.);
  vec2 kd=normalize(vec2(-.816,sign(y)*.577));float ph=k0*1.5*(x*.816-ay*.577);float s=.13*a*cos(ph)*(1.-smoothstep(3.,20.,px));float tr=.045*exp(-pow(ay/(x*.2+20.),2.))*exp(-x/2600.)*cos(k0*x);
  vec2 l=kd*s+vec2(-tr,0.);return -l.x*d+l.y*vec2(-d.y,d.x);}
void waterShade(float depth,float inland,vec2 lt,float dist,vec3 V,vec4 nA,float sky,out vec3 col,out float heat){
  vec2 p=vW.xz;float open=1.;
  {vec2 q=p/TSIZE+.5;float m=textureLod(uTH,q,7.).r;open=smoothstep(260.,-40.,m);if(max(abs(p.x),abs(p.y))>47500.)open=1.;}
  vec4 nB=D(0.,p/2900.+uTime*vec2(1.1e-3,4e-4)),nG=D(0.,p/11700.+.2);
  float gust=clamp(.35+1.1*(nB.r*.55+nG.r*.6),.25,1.6)*mix(.3,1.,open);gust*=mix(1.,.55,inland);
  mat2 r1=mat2(.8,.6,-.6,.8),r2=mat2(.385,-.923,.923,.385);
  vec4 a=texture(uW0,p/${WAVE_TILES[0]}.),b=texture(uW1,r1*p/${WAVE_TILES[1]}.),c=texture(uW2,r2*p/${WAVE_TILES[2]}.);
  // second, differently scaled read hides the tile period of the mid cascade
  vec4 b2=texture(uW1,r2*p/${(WAVE_TILES[1] * 2.63).toFixed(1)}+.37);
  a*=vec4(vec2(mix(.15,1.,open)),mix(.02,1.,open),1.);
  {float f=1.-.45*smoothstep(7.,26.,px);a.xy*=f;}float g2=sqrt(gust);vec2 sl=a.xy+(b.xy*r1*.86+b2.xy*r2*.5+c.xy*r2)*g2;
  float vr=max(0.,a.z-dot(a.xy,a.xy))+gust*(max(0.,b.z-dot(b.xy,b.xy))*.75+max(0.,b2.z-dot(b2.xy,b2.xy))*.25+max(0.,c.z-dot(c.xy,c.xy)));
  float s2=vr+uMss*.34*gust+2e-5; // lambda < 0.4 m never resolved
  float wf;vec2 ws=wake(p,wf);sl+=ws;s2=mix(s2,s2*.4,clamp(wf*2.,0.,1.)*.7);
  vec3 N=normalize(vec3(-sl.x,1.,-sl.y));float cv=max(.015,dot(N,V));
  vec2 up=normalize(uWind.xz+1e-4),vh=normalize(V.xz+1e-5);vec2 s2a=s2*vec2(.6,.4);float sv=sqrt(s2a.x*pow(dot(vh,up),2.)+s2a.y*(1.-pow(dot(vh,up),2.)));
  float F=meanFresnel(max(cv,.5*V.y),sv);
  vec3 R=reflect(-V,N);R.y=abs(R.y)+sv*.75+.012;R=normalize(R);vec3 Rm=reflect(-V,normalize(vec3(-sl.x*.45,1.,-sl.y*.45)));Rm.y=abs(Rm.y)+sv*.5+.01;Rm=normalize(Rm);
  float key_=cloudShadow(vW)*lt.r;vec3 E=atmoKeyLight(vW)*key_;vec3 refl=atmoSky(R);
  // sheltered water mirrors the mountains: short march through the height field
  float hitT=0.,hr=0.,fmN=0.;if(sky<.985&&dist<26000.){vec2 q=p/TSIZE+.5;float s=45.,hs=1.;for(int i=0;i<13;i++){float hm=textureLod(uTH,q+Rm.xz*s/TSIZE,clamp(float(i)*.4,0.,5.)).r,w=8.+s*(.05+sv*.45),o=smoothstep(-w,w,hm-Rm.y*s-w*.4)*smoothstep(1.,14.,hm);if(o>hitT){hitT=o;hs=s;hr=hm;}s*=1.47;}hitT*=smoothstep(.985,.955,sky)*smoothstep(26000.,20000.,dist);
    if(hitT>.01){vec2 hq=q+Rm.xz*hs/TSIZE;vec3 hn=normalize(textureLod(uTN,hq,3.).xyz*2.-1.);float sh=textureLod(uTL,hq,2.).r;vec3 al=mix(vec3(.03,.042,.02),vec3(.13,.125,.115),smoothstep(300.,700.,hr));al=mix(al,vec3(.7),smoothstep(950.,1250.,hr)*smoothstep(.4,.7,hn.y));
      vec3 hc=lit(al,hn,sh,.8,atmoKeyLight(vW)/PI);hc=mix(hc,refl,1.-exp(-hs/30000.));refl=mix(refl,hc,hitT*.92);}}
  // sun/moon glitter
  vec3 H=normalize(V+uKeyDir);vec2 z=-H.xz/max(H.y,.05)-sl;vec2 zw=vec2(dot(z,up),dot(z,vec2(-up.y,up.x)));vec2 sg=s2a+3e-6;
  float pd=exp(-.5*dot(zw*zw,1./sg))/(6.2831853*sqrt(sg.x*sg.y)),fr=.02+.98*pow(1.-max(0.,dot(V,H)),5.);
  float sunC=max(uKeyDir.y,0.),sp=fr*pd/(4.*max(cv,.03)*pow(max(H.y,.05),4.))/(1.+lambda_(max(V.y,.004),sv)+lambda_(max(sunC,.004),sqrt(s2*.5)));
  // resolved sparkle close by: turn the unresolved part of the distribution into individual glints
  vec3 glit=E*min(sp,400.)*smoothstep(-.02,.02,uKeyDir.y);
  // body colour: blue-green coastal water, brighter and greener over shallow sand, milky by river mouths
  vec3 Ed=E/PI*(.15+.85*sunC)+atmoAmbient(vec3(0,1,0))*sky;
  float coast=mix(1.,0.,open)*.8+smoothstep(60.,8.,depth)*.4;
  vec3 body=mix(vec3(.0022,.0092,.0165),vec3(.0045,.0195,.0205),clamp(coast+(nG.r-.5)*.5,0.,1.));body=mix(body,vec3(.0065,.0115,.0085),inland*.8);
  vec3 kd=mix(vec3(.42,.10,.075),vec3(.5,.16,.17),clamp(coast,0.,1.));float path=depth*(1.+1./max(.35,cv));vec3 T=exp(-kd*path);vec4 fmx=D(0.,p/83.);
  kd=mix(kd,vec3(.55,.42,.6),inland*.8);vec3 bot=mix(vec3(.16,.145,.1),vec3(.03,.036,.02),smoothstep(.45,.6,fmx.r*.6+nA.b*.4));
  vec3 up_=Ed*(body*(1.-T)*1.15+bot*T*.55);
  // foam: whitecaps from steep crests, streaks, shoreline swash and wake
  float wcFar=3.84e-6*pow(length(uWind.xz)*(.75+.5*gust),3.41);vec4 ft=D(7.,mat2(up.x,up.y,-up.y*.6,up.x*.6)*p/52.+b.xy*.05),ft2=D(7.,mat2(up.x,up.y,-up.y*.35,up.x*.35)*p/210.);
  float wg=smoothstep(.72,1.25,gust*open+.5*(nB.b-.5))*smoothstep(.7,.95,open);vec2 cr=vec2(-up.y,up.x);
  // breaking crests: footprint stretched along the crest, foam left behind upwind of it
  vec4 fb=D(7.,p/19.+b.xy*.1);vec2 fj=(vec2(fmx.r,fmx.a)-.5)*9.;vec2 ga=r1*cr*max(9.,px*1.6)/211.,gb=r1*up*max(.6,px)/211.;b.a=textureGrad(uW1,r1*(p+fj)/211.,ga,gb).a;float tb=textureGrad(uW1,r1*(p+fj+up*3.2)/211.,ga*1.2,gb*2.).a;
  float wc=smoothstep(.12,.42,b.a*wg*smoothstep(.42,.75,ft.g+.2*wg)+(fb.r-.4)*.16)*smoothstep(.04,.2,b.a)*(.25+.65*fb.r)+smoothstep(.05,.4,tb*wg)*fb.r*.3;wc=mix(wc,wcFar*3.*open*wg,smoothstep(1.,7.,px));wc+=.05*smoothstep(.62,.8,ft2.g)*ft.r*open*smoothstep(.8,1.2,gust);
  float sw=0.;if(depth<9.){float tph=uTime*.42+nA.r*40.+fmx.r*3.;float run=.5+.5*sin(tph-depth*1.3);float fd=1.-smoothstep(.6,2.2,fwidth(depth));sw=(smoothstep(1.5+run*1.1,.1,depth)*(.45+.75*ft.r)+smoothstep(.72,.98,sin(depth*1.55-tph)*.5+.5)*smoothstep(7.,2.,depth)*ft.r*.75)*fd;sw*=mix(.4,1.15,open)*(1.-inland*.8);sw=mix(sw,smoothstep(3.,0.,depth)*.35*open*fd,smoothstep(1.5,8.,px));}
  float rap=inland*smoothstep(.012,.05,1.-normalize(texture(uTN,p/TSIZE+.5).xyz*2.-1.).y+(fmx.r-.5)*.03)*smoothstep(.3,.7,ft.r+ft.g*.4)*.8;float foam=clamp(wc+sw+wf+rap,0.,1.);
  col=refl*F+glit+up_*(1.-F);col=mix(col,Ed*vec3(.55,.57,.58),foam*.92);
  // infrared: nearly constant kinetic temperature, reflected sky at grazing angles, swell and slicks as fine structure
  float T0=mix(.372,.438,uNight)+(1.-open)*.008+inland*mix(-.012,.02,uNight)+.045*(nG.r-.5)+.035*(nB.r-.5)*gust+.028*exp(-depth*.35)*mix(1.,-1.2,uNight);
  float skyT=mix(heatSky(R),.5-.03,hitT);float e=1.-F;T0+=wf*.03;
  heat=mix(skyT,T0,e)+dot(sl,vh)*.11*(1.-F)+clamp(luma(glit)*.05,0.,.16)*(1.-uNight)+foam*mix(-.012,-.02,uNight);
}
void main(){
  vec3 rel=vW-uCamPos;float dist=length(rel);vec3 V=-rel/dist;gX=dFdx(vW);gY=dFdy(vW);px=max(length(gX.xz),length(gY.xz));
  vec2 uv=vW.xz/TSIZE+.5;bool in_=max(abs(vW.x),abs(vW.z))<48000.;
  vec4 nA=D(0.,vW.xz/7300.);float h=-200.,sea=1.,sd=127.;vec4 m0=vec4(0,0,1,0),m1=vec4(1,0,0,0);vec2 lt=vec2(1,.6);
  if(in_){vec2 gx=gX.xz/TSIZE,gy=gY.xz/TSIZE;h=textureGrad(uTH,uv,gx,gy).r;m0=textureGrad(uTM,vec3(uv,0.),gx,gy);m1=textureGrad(uTM,vec3(uv,1.),gx,gy);lt=textureGrad(uTL,uv,gx,gy).rg;}
  float hd=h;if(abs(h)<9.&&in_){vec4 q=D(0.,vW.xz/97.);hd+=(q.r-.5)*2.6*smoothstep(3000.,3800.,length(vW.xz-vec2(5600,6000)))+(q.b-.5)*.5;}
  float w=clamp(fwidth(hd)*.6,.03,40.);sea=1.-smoothstep(-w,w,hd);
  sd=(m1.r-.5)*256.;float ws=max(1.,px*.7),inl=in_?1.-smoothstep(-ws,ws,sd+(D(0.,vW.xz/61.).r-.5)*7.*step(sd,40.)):0.;
  inl*=1.-smoothstep(5.,4.,(1.-m1.g)*64.);float wat=max(sea,inl);vec3 c=vec3(0);float t=0.;
  if(wat<.998){landShade(texture(uTN,uv),m0,m1,lt,hd,dist,V,c,t);}
  if(wat>.002){vec3 cw;float tw;float il=inl*(1.-sea);waterShade(max(.02,mix(-hd,max(0.,-sd)*.16,il)),il,lt,dist,V,nA,m0.b,cw,tw);c=mix(c,cw,wat);t=mix(t,tw,wat);}
  c=min(c,vec3(60.));
  if(uTDbg>.5){float v=t;vec3 d=uTDbg<1.5?irView(heatApply(t,rel)):uTDbg<2.5?vec3(m0.r,m0.g,m0.a):uTDbg<3.5?vec3(lt.r,lt.g,m0.b):uTDbg<4.5?vec3(m1.g,m1.b,m1.a):uTDbg<5.5?c:vec3(fract(max(h,0.)/500.),max(h,0.)/2200.,step(0.,-h));oColor=vec4(d,1.);oData=vec4(heatApply(t,rel),dist*.001,0.,1.);return;}
  oColor=vec4(atmoApply(c,vW),1.);oData=vec4(heatApply(t,rel),dist*.001,0.,1.);
}`;
