window.growPalm = canvas => {
  const ctx = canvas.getContext('2d', {alpha:false, willReadFrequently:true});
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const started = performance.now();
  let frame, width, height, drag = 0, anchor;
  let resolution = Math.min(devicePixelRatio, 2), lastFrame = 0, slowFrames = 0;
  const {sin, cos, PI} = Math;
  const clamp = x => Math.min(1, Math.max(0, x));
  const ease = x => 1 - (1 - clamp(x)) ** 3;

  function resize() {
    const dpr = resolution;
    width = canvas.width = Math.round(canvas.clientWidth * dpr);
    height = canvas.height = Math.round(canvas.clientHeight * dpr);
    draw(performance.now());
  }
  function draw(now) {
    cancelAnimationFrame(frame);
    if (document.hidden) return;
    const elapsed = (now - started) / 1000;
    if (lastFrame && now-lastFrame>35 && resolution>1.25 && ++slowFrames===6) {
      resolution=1.25;
      resize();
      return;
    }
    lastFrame=now;
    const t = reduced.matches ? 6 : Math.min(elapsed, 12);
    const yaw = .74 + .19 * sin(t * .75) + drag - .38 * (1 - ease(t / 1.35));
    const pitch = .39 + .035 * sin(t * .9);
    const c = cos(yaw), s = sin(yaw), cp = cos(pitch), sp = sin(pitch);
    const unit = Math.min(width / 322, height / 332);
    ctx.setTransform(unit,0,0,unit,width / 2,height / 2 + 60 * unit);
    ctx.fillStyle='#fff';
    ctx.fillRect(-width,-height,width * 2,height * 2);
    ctx.lineJoin="round";

    function face(color, vertices) {
      ctx.beginPath();
      for (const [x,y,z] of vertices) ctx.lineTo(x*c-z*s, (x*s+z*c)*sp-y*cp);
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.lineWidth = .55;
      ctx.fill();
      ctx.stroke();
    }
    function box(x,z,w,d,y,h,[top,front,right]) {
      const a=x-w/2,b=x+w/2,l=z-d/2,r=z+d/2,u=y+h;
      face(front,[[a,y,r],[b,y,r],[b,u,r],[a,u,r]]);
      face(right,[[b,y,r],[b,y,l],[b,u,l],[b,u,r]]);
      face(top,[[a,u,l],[b,u,l],[b,u,r],[a,u,r]]);
    }
    function oval(color,x,y,z,rx,rz) {
      face(color,Array.from({length:32},(_,i)=>[x+rx*cos(i*PI/16),y,z+rz*sin(i*PI/16)]));
    }
    oval('#f0f1e8',0,-42,0,112,98);
    box(0,0,207,207,-35,16,['#8f572f','#986038','#684327']);
    box(0,0,207,207,-19,13,['#dca15e','#d89652','#b27338']);
    box(0,0,207,207,-6,6,['#b0c65e','#7e983f','#526b2d']);
    for(const x of [-88,-64,64,88]) {
      box(x-4,0,23,188,.2,1,['#879f41','#688733','#688733']);
      box(x,0,17,186,1,6,['#648134','#465d20','#40571e']);
      box(x,0,11,181,7,5,['#8eb441','#436820','#315223']);
      for(let z=-77;z<=88;z+=26) {
        face('#b6d561',[[x-5,12,z],[x-5,12,z+7],[x+5,12,z+1],[x+5,12,z-6]]);
      }
    }
    oval('#d9af63',0,0,0,46,48);
    oval('#ba8740',0,.2,0,33,36);
    const growth = .12 + .88*ease(t/1.15);
    oval('#886327',12*growth,1,-6,22*growth,16*growth);
    const H=128*growth, bend=6*sin(t*1.6)*growth;
    const trunk = (u,i) => {
      const r = (13-6*u)*growth;
      return [bend*u*u + r*cos(i*PI/4),u*H,r*sin(i*PI/4)];
    };
    for(let i=-1;i<4;i++) {
      face(['#704622','#845329','#ad6c2b','#c78b41','#e4aa60'][i+1],
        [trunk(0,i),trunk(0,i+1),trunk(.5,i+1),trunk(1,i+1),trunk(1,i),trunk(.5,i)]);
    }
    for(let j=1;j<10;j+=2) {
      face('#714422',[trunk(j/10,0),trunk((j+.65)/10,1),trunk(j/10,2),trunk((j+.35)/10,1)]);
    }

    const leaves = [];
    for(let i=0;i<14;i++) {
      const angle=i*2.4, tier=i%3;
      const reach=[98,110,76][tier], rise=[27,50,78][tier];
      const unfurl=ease((t-.26-i*.024)/.95);
      const sway=5*sin(t*2.1+i);
      const tip=[-55,-12,33][tier]+sway;
      function point(u,w) {
        const r=reach*u*unfurl, fold=Math.abs(w)*.5;
        return [bend+cos(angle)*r-sin(angle)*w,
          H+unfurl*(4*rise*u*(1-u)+tip*u-fold),sin(angle)*r+cos(angle)*w];
      }
      const shade=[['#304918','#183a19'],['#62862c','#3a6320'],['#93ae3f','#577b29']][tier];
      const depth=reach*sin(angle+yaw)+rise*.2;
      for(const k of [-1,1]) {
        const points=[point(0,0)];
        for(let j=1;j<12;j++) {
          const u=j/12, w=18*unfurl*sin(PI*u)**.65*k;
          if(j>5) points.push(point(u-.04,w*.67));
          points.push(point(u,w));
        }
        for(let j=12;j>0;j--) points.push(point(j/12,0));
        leaves.push({depth,color:shade[k>0?1:0],points});
      }
    }
    for(const x of [-18,18]) {
      for(let j=0;j<3;j++) box(bend+x,10+j*4,9*growth,9*growth,H-(22+j*5)*growth,17*growth,['#ffbb39','#ee9822','#ce661e']);
    }
    leaves.sort((a,b)=>a.depth-b.depth).forEach(f=>face(f.color,f.points));
    if(!reduced.matches && elapsed<12) frame=requestAnimationFrame(draw);
  }
  canvas.onpointerdown=e=>{anchor=e.clientX; canvas.setPointerCapture(e.pointerId);};
  canvas.onpointermove=e=>{
    if(anchor==null || reduced.matches) return;
    drag=Math.max(-.27,Math.min(.27,drag+(e.clientX-anchor)*.006));
    anchor=e.clientX;
    if(lastFrame-started>=12000) {
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(draw);
    }
  };
  canvas.onpointerup=canvas.onpointercancel=()=>{anchor=null;};
  const observer=new ResizeObserver(resize);
  observer.observe(canvas);
  document.addEventListener('visibilitychange',resize);
  reduced.addEventListener('change',resize);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    reduced.removeEventListener('change',resize);
    document.removeEventListener('visibilitychange',resize);
  };
};
