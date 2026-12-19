globalThis.RiskGrid=(()=>{
  const spacing=5;
  function geometry({lat,lon,radius}) {
    const n=Math.floor(radius/spacing), side=2*n+1;
    const north=spacing*180/(Math.PI*6371000), east=north/Math.cos(lat*Math.PI/180);
    const point=i=>({lat:lat+(n-Math.floor(i/side))*north,lon:lon+(i%side-n)*east});
    const span=y=>Math.floor(Math.sqrt((radius/spacing)**2-y*y));
    let count=0;
    for(let y=-n;y<=n;y++) count+=2*span(y)+1;
    function each(visit) {
      for(let y=-n;y<=n;y++) {
        const limit=span(y);
        for(let x=-limit;x<=limit;x++) visit((y+n)*side+x+n);
      }
    }
    return {side,count,point,each,north,east};
  }

  function patches(tiers,side,recent) {
    const seen=new Uint8Array(tiers.length), queue=new Int32Array(tiers.length), result=[];
    for(let i=0;i<tiers.length;i++) {
      if(!tiers[i] || seen[i]) continue;
      let end=1,sx=0,sy=0;
      queue[0]=i;
      seen[i]=1;
      for(let k=0;k<end;k++) {
        const j=queue[k], x=j%side, y=Math.floor(j/side);
        sx+=x;sy+=y;
        for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) {
          const next=j+dy*side+dx;
          if(x+dx<0 || x+dx>=side || seen[next] || tiers[next]!==tiers[i]) continue;
          queue[end++]=next;
          seen[next]=1;
        }
      }
      let index=i,distance=Infinity;
      for(let k=0;k<end;k++) {
        const j=queue[k];
        const d=(j%side-sx/end)**2+(Math.floor(j/side)-sy/end)**2+(recent && !recent[j]?2*side**2:0);
        if(d<distance) {index=j;distance=d;}
      }
      result.push({index,size:end});
    }
    return result.sort((a,b)=>tiers[b.index]-tiers[a.index] || b.size-a.size);
  }
  return {geometry,patches,spacing};
})();
