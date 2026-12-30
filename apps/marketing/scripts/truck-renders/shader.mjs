// The truck itself: one GLSL path tracer over a signed-distance model built from a spec.
const f = (n) => {
  const s = (+n).toFixed(4);
  return s[0] === "-" ? "(" + s + ")" : s;
};
const arr = (n, a) => `float sd_${n}(vec2 p){float d=1e9,s=1.;vec2 w,b;bool A,B2,C;
${a
  .map((v, i) => {
    const o = a[(i + a.length - 1) % a.length],
      e = [o[0] - v[0], o[1] - v[1]],
      l = 1 / (e[0] * e[0] + e[1] * e[1]);
    const E = `vec2(${f(e[0])},${f(e[1])})`;
    return `w=p-vec2(${f(v[0])},${f(v[1])});b=w-${E}*clamp(dot(w,${E})*${f(l)},0.,1.);d=min(d,dot(b,b));A=p.y>=${f(v[1])};B2=p.y<${f(o[1])};C=${f(e[0])}*w.y>${f(e[1])}*w.x;if((A&&B2&&C)||(!A&&!B2&&!C))s=-s;`;
  })
  .join("\n")}
return s*sqrt(d);}`;
export const shader = (t) => {
  const c = t.cab,
    cx = t.bl + (t.cabGap ?? t.gap),
    LEN = cx + c.L,
    B = t.body,
    box = B === "box" || B === "reefer",
    axF = cx + t.axU,
    single = [...(t.lift ?? []), ...(t.steer ?? []).map((back) => axF - back)],
    axles = [...t.ax, ...single],
    rear = Math.max(...t.ax.filter((a) => a < t.bl * 0.6), ...(t.lift ?? [])),
    lz = t.W / 2 - c.lamp[0] - 0.09;
  return `#version 300 es
precision highp float;precision highp int;
out vec4 O;uniform vec2 R;uniform float S;uniform vec3 CP,CT;uniform float FL;
const float W=${f(t.W)},HW=${f(t.W / 2)},CX=${f(cx)},LEN=${f(LEN)},BL=${f(t.bl)},BH=${f(t.bh)},BF=${f(t.bf)},WR=${f(t.r)},AXF=${f(axF)},ARCH=${f(t.arch)},CL=${f(c.L)},CH=${f(c.H)},CF=${f(c.F)};
const vec3 SUN=normalize(vec3(.62,.74,.34));
uint sd;float rnd(){sd=sd*747796405u+2891336453u;uint w=((sd>>((sd>>28u)+4u))^sd)*277803737u;return float((w>>22u)^w)/4294967295.;}
${arr("prof", c.prof)}
${arr("win", c.win)}
${arr("door", c.door)}
float bx(vec3 p,vec3 b,float r){vec3 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;}
float b2(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float ri(float a,float b,float r){vec2 u=max(vec2(r+a,r+b),0.);return min(-r,max(a,b))+length(u);}
float cap(vec3 p,vec3 a,vec3 b,float r){vec3 q=p-a,e=b-a;return length(q-e*clamp(dot(q,e)/dot(e,e),0.,1.))-r;}
float h1(float n){return fract(sin(n)*43758.5453);}
float ns(vec2 p){vec2 i=floor(p),g=fract(p);g=g*g*(3.-2.*g);float n=i.x+i.y*57.;return mix(mix(h1(n),h1(n+1.),g.x),mix(h1(n+57.),h1(n+58.),g.x),g.y);}
// ids: 1 cab 2 tyre 3 rim 4 chassis 5 body 6 trim plastic 7 aluminium 8 lamp 9 cargo 10 ground 11 galvanised 12 glass-visor 13 plate 14 load metal
vec2 U(vec2 a,vec2 b){return a.x<b.x?a:b;}
float cabShell(vec3 q){
 float z=abs(q.z);
 float dz=z-HW+.02+max(0.,q.y-${f(c.ws[0])})*.055;
 float d=ri(sd_prof(q.xy),dz,.055);
 float pl=b2(vec2(q.x-CL+3.,q.z),vec2(3.02,HW+.015),${f(Math.min(0.34, t.W * 0.14))});
 return max(d,pl);
}
vec2 cab(vec3 p){
 vec3 q=p-vec3(CX,0,0);float z=abs(q.z);
 float bb=bx(q-vec3(CL*.5,CH*.5+.35,0),vec3(CL*.5+.25,CH*.5+.55,HW+.4),0.);if(bb>.4)return vec2(bb+.05,1);
 float d=cabShell(q);
 // panel gaps and inset glass
 float side=smoothstep(HW-.16,HW-.10,z);
 float dr=sd_door(q.xy);
 d+=side*.010*(1.-smoothstep(.004,.010,abs(dr)));
 d+=side*.008*(1.-smoothstep(-.004,.004,sd_win(q.xy)-.0));
 float ws=b2(vec2(q.z,q.y-${f((c.ws[0] + c.ws[1]) / 2)}),vec2(HW-.13,${f((c.ws[1] - c.ws[0]) / 2)}),.07);
 float fr=smoothstep(CL*.38,CL*.42,q.x);
 d+=(1.-side)*fr*.008*(1.-smoothstep(-.004,.004,ws));
 // swage line along the door
 {float sw=(q.y-${f(c.F + (c.ws[0] - c.F) * 0.62)})/.018;d+=side*.006*exp(-sw*sw);}
 float arch=length(vec2(p.x-AXF,p.y-WR))-ARCH;
 d=max(d,-max(arch,HW-.55-z));
 vec2 r=vec2(d,1);
 // grille: recessed panel with slats
 {float g=b2(vec2(q.z,q.y-${f((c.grille[0] + c.grille[1]) / 2)}),vec2(W*${f(c.grille[2])},${f((c.grille[1] - c.grille[0]) / 2)}),.045);
  if(q.x>CL-.4){float sl=abs(fract((q.y-${f(c.grille[0])})/${f((c.grille[1] - c.grille[0]) / 5)})-.5)*2.;
  float in_=(1.-smoothstep(-.012,0.,g));r.x+=in_*(.028-.026*smoothstep(.35,.55,sl));
  r.x-= .010*(1.-smoothstep(.006,.014,abs(g-.012)));}}
 // bumper
 {vec3 bq=q-vec3(${f((c.bump[0] + c.bump[1]) / 2)},${f((c.bump[2] + c.bump[3]) / 2)},0);
  float b=bx(bq,vec3(${f((c.bump[1] - c.bump[0]) / 2)},${f((c.bump[3] - c.bump[2]) / 2)},HW+.005),.05);
  b=max(b,b2(vec2(q.x-${f(c.bump[1] - 3)},q.z),vec2(3.,HW+.005),${f(Math.min(0.36, t.W * 0.15))}));
  b=max(b,-arch);
  b+=.02*(1.-smoothstep(-.01,0.,b2(vec2(q.z,q.y-${f(c.bump[2] + (c.bump[3] - c.bump[2]) * 0.27)}),vec2(W*.24,${f((c.bump[3] - c.bump[2]) * 0.13)}),.03)))*step(CL-.25,q.x);
  ${
    c.visor
      ? `// entry steps cut into the bumper side
  b=max(b,-bx(vec3(q.x-${f(c.bump[0] + 0.27)},q.y-${f(c.bump[2] + 0.2)},z-HW),vec3(.17,.06,.13),.02));
  b=max(b,-bx(vec3(q.x-${f(c.bump[0] + 0.27)},q.y-${f(c.bump[2] + 0.44)},z-HW),vec3(.17,.06,.13),.02));`
      : ""
  }
  r=U(r,vec2(b,1.5));}
 // headlamps
 {float x0=${f(c.lampX ? c.L - 0.09 : c.bump[1] - 0.12)};vec3 l=vec3(q.x-x0,q.y-${f(c.lampY)},z-${f(lz)});l.x+=max(0.,l.z)*.38;
  r=U(r,vec2(bx(l,vec3(.125,${f(c.lamp[1])},${f(c.lamp[0])}),.045),8));}
 // fog lamps
 {vec3 l=vec3(q.x-${f(c.bump[1] - 0.05)},q.y-${f(c.bump[2] + 0.13)},z-${f(lz - 0.05)});r=U(r,vec2(max(length(l.yz)-.05,abs(l.x)-.055),8.4));}
 // plate
 r=U(r,vec2(bx(q-vec3(${f(c.bump[1] + 0.002)},${f(c.bump[2] + (c.bump[3] - c.bump[2]) * 0.62)},0),vec3(.012,.06,.25),.008),13));
 // wipers
 {float y0=${f(c.ws[0] + 0.02)};vec3 w=q;w.z=q.z>0.?q.z-.5*HW:q.z+.35*HW;
  float x=${f(
    (() => {
      const y = c.ws[0] + 0.05;
      for (let i = 0; i < c.prof.length; i++) {
        const a = c.prof[i],
          b = c.prof[(i + 1) % c.prof.length];
        if ((a[1] - y) * (b[1] - y) <= 0 && a[0] > c.L * 0.4)
          return a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
      }
      return c.L;
    })(),
  )};
  r=U(r,vec2(cap(w,vec3(x+.02,y0,.22),vec3(x-.02,y0+.07,-.34),.009),6));}
 // mirrors
 {vec3 m=vec3(q.x-${f(c.mirror[0])},q.y-${f(c.mirror[1])},z-HW-.17);
  r=U(r,vec2(bx(m,vec3(.055,${f(c.mirror[2])},.10),.045),6));
  r=U(r,vec2(min(cap(m,vec3(0,${f(c.mirror[2] * 0.7)},0),vec3(-.03,${f(c.mirror[2] * 0.8)},-.25),.013),cap(m,vec3(0,${f(-c.mirror[2] * 0.7)},0),vec3(-.03,${f(-c.mirror[2] * 0.7)},-.25),.013)),6));}
 // door handle
 r=U(r,vec2(bx(vec3(q.x-${f(c.door[0][0] + 0.17)},q.y-${f(c.ws[0] - 0.13)},z-HW+.005),vec3(.085,.018,.02),.012),6));
 ${
   c.visor
     ? `{vec3 v=q-vec3(${f(c.visor[0] + 0.07)},${f(c.visor[1] + 0.02)},0);v.xy=mat2(.88,.47,-.47,.88)*v.xy;r=U(r,vec2(bx(v,vec3(.10,.012,HW-.17),.01),12));}
 {vec3 v=q-vec3(CL-.62,CH+.015,0);v.z=abs(abs(v.z)-HW*.45)-HW*.27;r=U(r,vec2(bx(v,vec3(.05,.025,.05),.02),8.6));}
 // grab handle behind the door and intake
 r=U(r,vec2(cap(vec3(q.x,q.y,z),vec3(.12,CF+.35,HW+.03),vec3(.12,CF+1.0,HW+.03),.014),6));
 r=U(r,vec2(bx(vec3(q.x+.07,q.y-CH*.55,q.z-HW+.3),vec3(.05,CH*.3,.14),.03),6));`
     : ""
 }
 ${
   t.deflector
     ? `{float y=q.y-CH;float s=max(max(-(q.x-.08),-(y+.05)),dot(vec2(q.x-1.5,y),normalize(vec2(.62,1.))) );s=max(s,y-.74);
  float k=ri(s,z-HW+.14+y*.06,.14);r=U(r,vec2(k,1.2));}`
     : ""
 }
 return r;}
vec2 wheels(vec3 p){
 float z=abs(p.z);float bb=bx(p-vec3(LEN*.5,WR,0),vec3(LEN*.5,WR+.02,HW+.05),0.);if(bb>.3)return vec2(bb+.05,2);
 float ax=AXF;float bd=abs(p.x-AXF);
 ${axles.map((a) => `if(abs(p.x-${f(a)})<bd){bd=abs(p.x-${f(a)});ax=${f(a)};}`).join("\n ")}
 bool fr=ax==AXF${single.map((a) => `||ax==${f(a)}`).join("")};float tw=WR*.29;// half tyre width
 vec3 q=vec3(p.x-ax,p.y-WR,z-(HW-.03-tw));float rd=length(q.xy),an=atan(q.y,q.x);float k=WR/.52;
 float rim=WR*.56;
 float zz=q.z;${t.single ? "" : "if(!fr&&zz<-tw-.015)zz+=2.*tw+.03;"}
 float ty=ri(ri(rd-WR,abs(zz)-tw,.05*k),rim-rd,.02);
 ty+=.011*k*step(WR*.93,rd)*(1.-smoothstep(.006,.011,abs(abs(abs(zz)-tw*.42)-tw*.21)));
 float lug=abs(fract(an*${f(Math.round(44))}/6.28318)-.5);ty+=.012*k*(1.-smoothstep(.10,.16,lug))*smoothstep(tw*.62,tw*.72,abs(zz))*smoothstep(WR*.9,WR*.95,rd);
 ty-=.004*k*(1.-smoothstep(.004,.010,abs(rd-WR*.80)));
 vec2 r=vec2(ty,2);
 float s=rd/k,h;
 if(fr)h=mix(-.055,.0,smoothstep(.245,.20,s))+.035*smoothstep(.115,.10,s)+.03*smoothstep(.075,.065,s);
 else h=mix(-.05,-.13,smoothstep(.25,.15,s))+.16*smoothstep(.125,.115,s)+.03*smoothstep(.07,.06,s);
 h+=.05*smoothstep(.262,.272,s);
 float a10=(fract(an*10./6.28318)-.5)*6.28318/10.;vec2 hp=vec2(cos(a10),sin(a10))*s;
 h-=.05*(1.-smoothstep(.022,.028,length(hp-vec2(.196,0))));
 float a10b=(fract(an*10./6.28318+.5)-.5)*6.28318/10.;vec2 hn=vec2(cos(a10b),sin(a10b))*s;
 h+=.028*(1.-smoothstep(.010,.014,length(hn-vec2(.142,0))));
 float dk=max((q.z-tw+.012-h*k)*.55,rd-rim-.012);dk=max(dk,-q.z-tw);
 r=U(r,vec2(dk,3));
 r=U(r,vec2(max(length(q.xy)-.07*k,z-HW+.2),4));
 return r;}
vec2 chassis(vec3 p){
 float z=abs(p.z);
 float e=${t.semi ? "LEN-.9" : "CX+.9"};
 vec2 r=vec2(bx(vec3(p.x-(e+.15)*.5,p.y-BF+${f(t.semi ? 0.24 : 0.17)},z-.42*W*.42),vec3((e-.15)*.5,${f(t.r * 0.24)},.04),.01),4);
 ${
   t.single
     ? `r=U(r,vec2(bx(p-vec3(BL*.5,BF-.1,0),vec3(BL*.5,.05,HW-.08),.01),4));`
     : `
 float cr=p.x-clamp(round(p.x/.9),0.,${f(Math.floor((t.bl - 0.1) / 0.9))})*.9;r=U(r,vec2(bx(vec3(cr,p.y-BF+.05,p.z),vec3(.03,.05,HW-.08),.005),4));
 // mudguards
 ${axles.map((a) => `{vec2 q=vec2(p.x-${f(a)},p.y-WR);float a=max(abs(length(q)-WR-.075)-.008,.10-q.y);r=U(r,vec2(max(a,abs(z-HW+.33)-.30),6));}`).join("")}
 r=U(r,vec2(bx(vec3(p.x-${f(t.ax[0] - t.r - 0.17)},p.y-.55,z-HW+.33),vec3(.006,.27,.29),.004),6));
 `
 }
 ${(() => {
   if (t.semi) {
     return `// landing legs, side guards, tractor tank
 r=U(r,vec2(bx(vec3(p.x-8.75,p.y-.75,z-.75),vec3(.07,.45,.07),.01),11));r=U(r,vec2(bx(vec3(p.x-8.75,p.y-.28,z-.75),vec3(.15,.02,.13),.01),11));
 {float g=min(abs(p.y-.62),abs(p.y-.92));r=U(r,vec2(bx(vec3(p.x-6.4,g,z-HW+.06),vec3(1.75,.055,.018),.01),11));
  float px=abs(p.x-6.4)-1.1;r=U(r,vec2(bx(vec3(px,p.y-.9,z-HW+.1),vec3(.03,.38,.02),.005),11));}`;
   }
   if (t.single) return "";
   const s0 = rear + t.r + 0.25,
     e0 = Math.min(axF, ...single.filter((a) => a > t.bl * 0.6)) - t.r - 0.25,
     tl = Math.min(1.15, (e0 - s0) * 0.4),
     tk = e0 - tl / 2,
     g0 = s0,
     g1 = e0 - tl - 0.15;
   return `// fuel tank with straps, side under-run guard
 {vec3 q=vec3(p.x-${f(tk)},p.y-${f(t.r * 1.18)},z-HW+.36);float d=bx(q,vec3(${f(tl / 2)},${f(t.r * 0.52)},.29),.10);r=U(r,vec2(d,7));
  float st=abs(abs(q.x)-${f(tl * 0.28)})-.03;r=U(r,vec2(max(d-.012,st),4));
  r=U(r,vec2(max(length(vec2(q.x-${f(tl * 0.36)},q.y-.06))-.05,abs(q.z-.31)-.02),6));}
 ${
   g1 - g0 > 0.6
     ? `{float g=min(abs(p.y-${f(t.r * 0.95)}),abs(p.y-${f(t.r * 1.55)}));r=U(r,vec2(bx(vec3(p.x-${f((g0 + g1) / 2)},g,z-HW+.06),vec3(${f((g1 - g0) / 2)},.05,.018),.01),11));
  float px=abs(p.x-${f((g0 + g1) / 2)})-${f((g1 - g0) * 0.3)};r=U(r,vec2(bx(vec3(px,p.y-${f(t.r * 1.55)},z-HW+.1),vec3(.03,${f(t.r * 0.75)},.02),.005),11));}`
     : ""
 }`;
 })()}
 return r;}
vec2 body(vec3 p){
 float top=${f(t.bf + t.bh + (B === "highside" ? 0.75 : B === "flatbed" ? 1.1 : t.cargo ? 0.75 : 0.1))};
 float bb=bx(p-vec3(BL*.5+.1,(BF+top)*.5,0),vec3(BL*.5+.35,(top-BF)*.5+.05,HW+${B === "highside" ? ".18" : ".05"}),0.);if(bb>.3)return vec2(bb+.05,5);
 float z=abs(p.z);vec3 c=p-vec3(BL*.5,BF+BH*.5,0);vec3 h=vec3(BL*.5,BH*.5,HW);
 ${
   B === "container"
     ? `
 float ed=max(max(abs(c.x)-h.x+.13,abs(c.y)-h.y+.13),-1.);// >0 on the frame
 float edF=max(max(z-HW+.13,abs(c.y)-h.y+.13),-1.);
 float d=bx(c,h,.012);
 float w1=smoothstep(.28,.72,abs(fract(c.x/.278)-.5)*2.),w2=smoothstep(.28,.72,abs(fract(c.z/.25)-.5)*2.);
 float sd_=abs(c.x)-h.x>z-HW?w2*smoothstep(.0,-.01,edF):w1*smoothstep(.0,-.01,ed);
 float ins=abs(c.x)-h.x>z-HW?smoothstep(.0,-.01,edF):smoothstep(.0,-.01,ed);
 d+=(.038*sd_+.006*ins)*step(abs(c.y)-h.y,max(abs(c.x)-h.x,z-HW));
 vec2 r=vec2(d*.8,5);
 vec3 k=vec3(abs(c.x)-h.x+.085,abs(c.y)-h.y+.055,z-HW+.075);r=U(r,vec2(bx(k,vec3(.09,.06,.08),.012),5.3));return r;`
     : ""
 }
 ${
   box
     ? `
 float d=bx(c,h,.03);
 float seam=abs(fract((c.x+h.x)/${f(t.bl / 5)}+.0)-.5)*${f(t.bl / 5)};seam=${f(t.bl / 10)}-seam;
 d+=.004*(1.-smoothstep(.003,.007,seam))*step(z,HW+.1);
 vec2 r=vec2(d,5);
 // aluminium edge rails
 float ex=abs(c.x)-h.x+.045,ey=abs(c.y)-h.y+.055,ez=z-HW+.045;
 float rail=max(d-.008,-max(max(min(ex,ey),min(ex,ez)),min(ey,ez)));r=U(r,vec2(rail,7));
 r=U(r,vec2(bx(vec3(c.x,p.y-BF-.24,z-HW-.004),vec3(BL*.5-.02,.028,.012),.008),7));
 ${
   B === "reefer"
     ? `{vec3 q=p-vec3(BL+.17,BF+BH-.52,0);float u=bx(q,vec3(.2,.42,.86),.09);
  float g=b2(vec2(q.z,q.y+.05),vec2(.6,.2),.03);u+=step(.1,q.x)*(1.-smoothstep(-.01,0.,g))*(.02-.018*smoothstep(.4,.6,abs(fract(q.y/.05)-.5)*2.));
  r=U(r,vec2(u,5.6));}`
     : ""
 }
 return r;`
     : ""
 }
 ${
   B === "deck"
     ? `
 float d=bx(c,h,.02);float inn=bx(c-vec3(0,.06,0),h-vec3(.035,0,.035),.01);d=max(d,-inn);
 // pressed ribs on the drop sides
 float rb=abs(fract(c.x/${f(t.bl / 6)})-.5)*2.;float pan=b2(vec2(0.,c.y),vec2(1.,h.y-.07),.0);
 d-=.010*smoothstep(.72,.84,rb)*step(HW-.02,z)*step(abs(c.x),h.x-.05);
 d-=.012*(1.-smoothstep(.0,.012,abs(abs(c.y)-h.y+.03)-.018))*step(HW-.02,z);
 vec2 r=vec2(d*.85,5.8);
 // latches
 {vec3 q=vec3(abs(abs(c.x)-${f(t.bl * 0.25)})-${f(t.bl * 0.22)},c.y-h.y+.10,z-HW-.012);r=U(r,vec2(bx(q,vec3(.02,.05,.014),.006),11));}
 // guard frame behind the cab
 {vec3 q=vec3(p.x-BL+.06,p.y,z);float y1=${f(c.H - 0.12)};r=U(r,vec2(min(cap(q,vec3(0,BF+BH,HW-.08),vec3(0,y1,HW-.08),.02),min(cap(vec3(q.xy,p.z),vec3(0,y1,-HW+.08),vec3(0,y1,HW-.08),.02),cap(vec3(q.xy,p.z),vec3(0,mix(BF+BH,y1,.5),-HW+.08),vec3(0,mix(BF+BH,y1,.5),HW-.08),.014))),6));}
 ${
   t.cargo
     ? `// cartons
 {vec3 q=p-vec3(0,BF+.02,0);
  r=U(r,vec2(bx(q-vec3(.42,.30,.32),vec3(.33,.30,.31),.012),9));r=U(r,vec2(bx(q-vec3(.42,.30,-.34),vec3(.33,.30,.31),.012),9));
  r=U(r,vec2(bx(q-vec3(1.13,.36,.30),vec3(.35,.36,.33),.012),9));r=U(r,vec2(bx(q-vec3(1.13,.33,-.36),vec3(.35,.33,.3),.012),9));
  r=U(r,vec2(bx(q-vec3(1.80,.28,.33),vec3(.28,.28,.32),.012),9));r=U(r,vec2(bx(q-vec3(1.80,.28,-.34),vec3(.28,.28,.32),.012),9));
  r=U(r,vec2(bx(q-vec3(1.78,.74,.05),vec3(.26,.18,.34),.012),9));r=U(r,vec2(bx(q-vec3(.50,.79,.12),vec3(.27,.19,.36),.012),9));}`
     : ""
 }
 return r;`
     : ""
 }
 ${
   B === "highside"
     ? `
 float d=bx(c,h,.015);
 float pk=abs(fract((c.y+h.y)/.25)-.5)*.25;d+=.012*(1.-smoothstep(.004,.012,.125-pk));
 vec2 r=vec2(d,5.9);
 float px=c.x-clamp(round(c.x/${f(t.bl / 8)}),-4.,4.)*${f((t.bl / 8) * 0.99)};
 r=U(r,vec2(bx(vec3(px,c.y+.02,z-HW-.01),vec3(.038,h.y+.03,.035),.008),5.95));
 float pz=c.z-clamp(round(c.z/.8),-1.,1.)*.8;r=U(r,vec2(bx(vec3(abs(c.x)-h.x-.01,c.y,pz),vec3(.03,h.y,.035),.008),5.95));
 r=U(r,vec2(bx(vec3(c.x,abs(c.y)-h.y+.02,z-HW-.012),vec3(h.x+.03,.04,.04),.008),5.95));
 // tarpaulin over the load
 {float u=c.x/h.x,v=c.z/HW;float tp=BF+BH+.36+.16*(1.-u*u)*(1.-.6*v*v)-.10*pow(abs(v),4.)-.14*pow(abs(u),8.);
  float rp=abs(fract(c.x/1.15+.5)-.5)*1.15;tp-=.045*exp(-rp*rp/.012);
  float fd=(ns(vec2(c.x*5.5+c.y*.6,c.z*2.2))-.5)*.05+(ns(vec2(c.x*13.,c.y*2.+c.z*5.))-.5)*.018;
  float t1=bx(vec3(c.x,p.y-(tp+BF+BH-.35)*.5,c.z),vec3(h.x+.02,(tp-BF-BH+.35)*.5,HW+.085+fd*.6),.11)-fd*.5;
  t1=max(t1,BF+BH-.20+.05*sin(c.x*5.5)-p.y);
  r=U(r,vec2(t1*.7,9.5));
  float rz=max(abs(t1)-.012,abs(rp)-.012);r=U(r,vec2(rz*.7,9.7));}
 return r;`
     : ""
 }
 ${
   B === "flatbed"
     ? `
 float d=bx(c,h,.015);vec2 r=vec2(d,5.7);
 {float px=c.x-clamp(round(c.x/.61),-9.,9.)*.61;d=bx(vec3(px,c.y,z-HW-.008),vec3(.04,h.y-.03,.02),.006);r=U(r,vec2(d,4));}
 r=U(r,vec2(bx(vec3(p.x-BL+.04,p.y-BF-BH-.5,p.z),vec3(.035,.52,HW-.03),.01),5.7));
 // stakes and steel pipes
 {float px=c.x+.3-clamp(round((c.x+.3)/2.3),-2.,2.)*2.3;r=U(r,vec2(bx(vec3(px,p.y-BF-BH-.5,z-HW+.06),vec3(.035,.52,.035),.006),11));
  float y=p.y-BF-BH-.19;float row=clamp(round(y/.31),0.,2.);float off=mod(row,2.)*.18;float n=row==1.?2.:3.;
  float pz=p.z-off-clamp(round((p.z-off)/.36),-3.,mod(row,2.)>0.?2.:3.)*.36;vec2 q=vec2(pz,y-row*.31);
  float id=round((p.z-off)/.36)+row*7.;float xe=5.35+.10*h1(id+3.);
  float rr=length(q);float pp=max(abs(rr-.166)-.010,abs(c.x+.35)-xe);r=U(r,vec2(pp,14));
  float bd=abs(abs(c.x+.3)-3.4)-.02;}
 return r;`
     : ""
 }
}
vec2 map(vec3 p){return U(U(wheels(p),chassis(p)),U(body(p),cab(p)));}
float march(vec3 o,vec3 d,float tm){
 // slab test on the truck's bounds
 vec3 a=(vec3(-.4,-.02,-HW-.5)-o)/d,b=(vec3(LEN+.4,${f(Math.max(c.H + (t.deflector ? 0.95 : 0.2), t.bf + t.bh + (B === "flatbed" ? 1.2 : B === "highside" ? 0.8 : t.cargo ? 0.7 : 0.2)))},HW+.5)-o)/d;vec3 mn=min(a,b),mx=max(a,b);
 float t=max(max(mn.x,mn.y),max(mn.z,0.)),e=min(min(mx.x,mx.y),min(mx.z,tm));if(t>e)return -1.;
 for(int i=0;i<170;i++){float h=map(o+d*t).x;if(h<.0006+t*.00003)return t;t+=h*.85;if(t>e)return -1.;}
 return -1.;}
vec3 nrm(vec3 p){vec2 e=vec2(.0012,-.0012);return normalize(e.xyy*map(p+e.xyy).x+e.yyx*map(p+e.yyx).x+e.yxy*map(p+e.yxy).x+e.xxx*map(p+e.xxx).x);}
vec3 sky(vec3 d){
 vec3 c=mix(vec3(.98,1.,1.03),vec3(.55,.68,.88),smoothstep(.0,.9,d.y));
 // a hazy tree line for reflections, and a large soft light above the camera
 float hz=.085+.03*sin(atan(d.z,d.x)*9.)+.02*sin(atan(d.z,d.x)*23.);
 c=mix(vec3(.20,.23,.25),c,smoothstep(hz-.02,hz+.03,d.y));
 c+=vec3(1.5,1.46,1.4)*smoothstep(.62,.80,d.y)*smoothstep(-.2,.3,d.z);
 return c*.72;}
struct M{vec3 a;float ro;float f0;float me;vec3 em;};
const vec3 ORG=vec3(.95,.215,.002);
M mat(vec3 p,vec3 n,float id){
 M m=M(vec3(.5),.4,.04,0.,vec3(0));vec3 q=p-vec3(CX,0,0);float z=abs(q.z);
 if(id<1.9){m.a=ORG;m.ro=.03;m.f0=.05;
  if(id<1.1){
   bool sideN=abs(n.z)>.55;
   float wn=sd_win(q.xy);
   float ws=b2(vec2(q.z,q.y-${f((c.ws[0] + c.ws[1]) / 2)}),vec2(HW-.13,${f((c.ws[1] - c.ws[0]) / 2)}),.07);
   if(sideN&&wn<.014&&z>HW-.4){m.a=wn<0.?vec3(.012,.015,.018):vec3(.01);m.ro=wn<0.?.0:.35;m.f0=wn<0.?.05:.02;}
   if(!sideN&&q.x>CL*.38&&n.y<.93&&ws<.022){m.a=ws<0.?vec3(.010,.013,.016):vec3(.01);m.ro=ws<0.?.0:.35;m.f0=ws<0.?.05:.02;}
   float g=b2(vec2(q.z,q.y-${f((c.grille[0] + c.grille[1]) / 2)}),vec2(W*${f(c.grille[2])},${f((c.grille[1] - c.grille[0]) / 2)}),.045);
   if(q.x>CL-.3&&n.x>-.5&&g<.024&&!sideN){m.a=vec3(.012);m.ro=.25;m.f0=.03;if(g>.004){m.a=vec3(.75);m.me=1.;m.ro=.12;}}
   float ar=length(vec2(p.x-AXF,p.y-WR))-ARCH;if(ar<.045&&z>HW-.5){m.a=vec3(.018);m.ro=.45;}
   if(n.y<-.7||q.x<.01){m.a=vec3(.03);m.ro=.6;}
  }else if(id>1.4){ // bumper
   if(q.y<${f(c.bump[2] + (c.bump[3] - c.bump[2]) * (c.visor ? 0.44 : 0.42))}){m.a=vec3(.015,.016,.018);m.ro=.42;m.f0=.025;}
   float ar=length(vec2(p.x-AXF,p.y-WR))-ARCH;if(ar<.03){m.a=vec3(.018);m.ro=.5;}
   if(z<HW-.03&&z>HW-.2&&abs(n.x)<.5&&abs(n.y)>.5){m.a=vec3(.05);m.ro=.5;}
  }
 }else if(id<2.5){m.a=vec3(.021,.021,.022)*(1.+.5*ns(p.xy*30.));m.ro=.6;m.f0=.02;
 }else if(id<3.5){m.a=vec3(.62,.63,.65);m.me=.75;m.ro=.32;
  ${"vec2 w=vec2(0);"}
 }else if(id<4.5){m.a=vec3(.022,.024,.027);m.ro=.5;m.f0=.025;
 }else if(id<5.99){m.a=vec3(.86,.87,.88);m.ro=.12;m.f0=.045;
  if(id>5.2&&id<5.4){m.a=vec3(.50,.52,.54);m.ro=.4;}
  if(id>5.65&&id<5.75){m.a=ORG*.9;m.ro=.25;if(n.y>.6&&p.y<BF+BH+.05){m.a=vec3(.20,.13,.08)*(.7+.5*ns(vec2(p.x*1.5,floor(p.z*6.)*9.)));m.ro=.7;}}
  if(id>5.75&&id<5.85){m.a=ORG;m.ro=.10;if(z<HW-.03||n.y>.8&&z<HW-.04){m.a=vec3(.07,.075,.08);m.ro=.5;}}
  if(id>5.87&&id<5.93){float pl=floor((p.y-BF)/.25);m.a=mix(vec3(.055,.09,.13),vec3(.07,.11,.155),h1(pl+floor(p.x*8./BL)*3.));m.ro=.32;}
  if(id>5.93){m.a=ORG*.95;m.ro=.18;}
  ${
    box || B === "container"
      ? `// retro-reflective tape, as Indian rules ask: yellow along the side, white at the front
  float ty=p.y-BF-${B === "container" ? ".065" : ".13"};if(id<5.1&&abs(ty)<.026){float sg=fract(p.x/.62);if(abs(n.z)>.6&&sg<.62){m.a=vec3(.95,.62,.02);m.ro=.2;}}`
      : ""
  }
  ${B === "reefer" ? `if(id>5.5&&id<5.7){m.a=vec3(.82);m.ro=.2;vec3 u=p-vec3(BL+.17,BF+BH-.52,0);if(b2(vec2(u.z,u.y+.05),vec2(.6,.2),.03)<0.&&n.x>.2||b2(vec2(u.z,u.y+.05),vec2(.6,.2),.03)<0.&&u.x>.15){m.a=vec3(.02);m.ro=.4;}}` : ""}
  // road dust on the lower edge
  if(id<5.5)m.a*=mix(vec3(.93,.90,.86),vec3(1.),smoothstep(0.,.5,p.y-BF+.2*ns(p.xy*4.)));
 }else if(id<6.5){m.a=vec3(.012);m.ro=.42;m.f0=.025;
 }else if(id<7.5){m.a=vec3(.74,.75,.77);m.me=1.;m.ro=.28;
 }else if(id<8.3){ // headlamp: clear lens over a dark housing with two LED projectors
  float ly=(p.y-${f(c.lampY)})/${f(c.lamp[1])},lx=(z-${f(lz)})/${f(c.lamp[0])};
  m.a=vec3(.05,.055,.06);m.ro=.0;m.f0=.09;
  float r1=length(vec2((lx+.42)*${f(c.lamp[0])},ly*${f(c.lamp[1])}*1.)),r2=length(vec2((lx-.28)*${f(c.lamp[0])},ly*${f(c.lamp[1])}));float rr=min(r1,r2)/${f(c.lamp[1] * 0.62)};
  if(rr<1.){m.a=vec3(.55);m.em=vec3(1.,1.02,1.05)*(rr<.72?1.5:.15);}
  if(ly<-.62&&abs(lx)<.86)m.em=vec3(1.2,1.22,1.25);
 }else if(id<8.5){m.a=vec3(.6);m.ro=.0;m.f0=.08;m.em=vec3(.25);
 }else if(id<8.9){m.a=vec3(.8,.32,.02);m.ro=.05;m.em=vec3(.35,.12,.0);
 }else if(id<9.3){vec3 b=floor(p*vec3(1.5,2.6,1.5));m.a=vec3(.46,.285,.150)*(.85+.25*h1(b.x*3.+b.y*7.+b.z*13.));m.ro=.75;m.f0=.02;
  float tp=min(abs(p.z-.31),abs(p.z+.34));if(n.y>.5&&tp<.028||abs(n.x)>.5&&tp<.028){m.a*=1.45;m.ro=.25;}
 }else if(id<9.6){m.a=vec3(.045,.058,.072)*(.85+.4*ns(p.xz*9.));m.ro=.42;m.f0=.045;
 }else if(id<9.9){m.a=vec3(.62,.56,.42);m.ro=.8;
 }else if(id<10.5){m.a=vec3(.58,.57,.56);m.ro=1.;m.f0=0.;
 }else if(id<11.5){m.a=vec3(.60,.61,.62);m.me=.7;m.ro=.42;
 }else if(id<12.5){m.a=vec3(.015);m.ro=.05;m.f0=.06;
 }else if(id<13.5){m.a=vec3(.90,.60,.02);m.ro=.3;
 }else{m.a=vec3(.36,.37,.39);m.me=.85;m.ro=.34;float k=ns(vec2(p.x*1.4,floor(p.z*5.)*3.+floor(p.y*6.)*11.));m.a*=.75+.45*k;}
 return m;}
vec3 cosd(vec3 n){float u=rnd()*2.-1.,a=6.28318*rnd();vec3 s=vec3(sqrt(1.-u*u)*vec2(cos(a),sin(a)),u);return normalize(n+s*.999);}
void main(){
 sd=uint(gl_FragCoord.x)*1973u+uint(gl_FragCoord.y)*9277u+uint(S)*26699u+1u;rnd();rnd();
 vec2 g=vec2(rnd()+rnd()-1.,rnd()+rnd()-1.)*.7;
 vec2 uv=(gl_FragCoord.xy+g-.5*R)/R.y;
 vec3 fw=normalize(CT-CP),rt=normalize(cross(fw,vec3(0,1,0))),up=cross(rt,fw);
 vec3 o=CP,d=normalize(fw*FL+rt*uv.x+up*uv.y);
 vec3 L=vec3(0),T=vec3(1);const vec3 SC=vec3(2.3,2.16,1.95);
 for(int b=0;b<5;b++){
  float t=march(o,d,200.);float tg=d.y<-1e-4?-o.y/d.y:-1.;bool gr=tg>0.&&(t<0.||tg<t);
  if(t<0.&&!gr){if(b==0){O=vec4(0);return;}L+=T*sky(d);break;}
  if(gr&&b==0){vec3 p=o+d*tg+vec3(0,.002,0);
   vec3 sdj=normalize(SUN+.10*(vec3(rnd(),rnd(),rnd())-.5)*2.);
   float v=march(p,sdj,30.)<0.?1.:0.,a=march(p,cosd(vec3(0,1,0)),30.)<0.?1.:0.;
   float s=1.-(v*.42+a*.58);O=vec4(vec3(.012,.014,.018)*s,s);return;}
  if(gr)t=tg;
  vec3 p=o+d*t;float id=gr?10.:map(p).y;vec3 n=gr?vec3(0,1,0):nrm(p);
  if(dot(n,d)>0.)n=normalize(n-1.02*dot(n,d)*d);
  M m=mat(p,n,id);L+=T*m.em;
  float ct=max(0.,-dot(n,d));float F=mix(m.f0,1.,pow(1.-ct,5.)*(1.-m.ro*.9));
  float pm=m.me>.5?1.:clamp(F*1.0,.08,.95);if(m.ro==0.)pm=max(pm,.5);if(m.f0==0.)pm=0.;
  o=p+n*.0022;
  if(rnd()<pm){vec3 r=reflect(d,n);r=normalize(r+m.ro*m.ro*1.3*cosd(r)*rnd()*2.);if(dot(r,n)<0.)r=reflect(r,n);
   T*=m.me>.5?mix(m.a,vec3(1),pow(1.-ct,5.)*.6):vec3(F/pm);
   // sun highlight on rough surfaces
   if(m.ro>.02){vec3 sj=normalize(SUN+.06*(vec3(rnd(),rnd(),rnd())-.5));vec3 hv=normalize(sj-d);float a2=max(.0016,pow(m.ro,4.));float nh=max(dot(n,hv),0.);float dn=nh*nh*(a2-1.)+1.;float D=a2/(3.14159*dn*dn);float nl=max(dot(n,sj),0.);
    if(nl>0.&&D>.01&&march(o,sj,30.)<0.)L+=T*SC*min(D*.25*nl,4.);}
   d=r;
  }else{T*=m.a*(1.-F)/(1.-pm);
   vec3 sj=normalize(SUN+.06*(vec3(rnd(),rnd(),rnd())-.5));float nl=dot(n,sj);
   if(nl>0.&&march(o,sj,30.)<0.)L+=T*SC*nl*.80;
   d=cosd(n);}
  if(b>1){float k=max(T.x,max(T.y,T.z));if(rnd()>k)break;T/=max(k,.05);}
 }
 O=vec4(min(L,vec3(7.)),1.);
}`;
};
