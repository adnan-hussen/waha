window.mapContext = (() => {
  let atlas;
  const scale=100000;
  function index(ring) {
    let w=Infinity,e=-Infinity,s=Infinity,n=-Infinity;
    for(let i=0;i<ring.length;i+=2) {
      w=Math.min(w,ring[i]); e=Math.max(e,ring[i]); s=Math.min(s,ring[i+1]); n=Math.max(n,ring[i+1]);
    }
    return {ring,w,s,e,n};
  }
  function contains({ring,w,s,e,n},x,y) {
    if(x<w || x>e || y<s || y>n) return false;
    let inside=false;
    for(let i=0,j=ring.length-2;i<ring.length;j=i,i+=2) {
      const a=ring[i+1], b=ring[j+1];
      if((a>y)!==(b>y) && x<(ring[j]-ring[i])*(y-a)/(b-a)+ring[i]) inside=!inside;
    }
    return inside;
  }
  function load() {
    if(atlas) return atlas;
    const read=file=>JSON.parse(window.WahaNative?.readAsset?.(file) || '{}');
    const {districts=[],communities=[],fields=[]}=read('dhafra_map.json');
    const {mapped=[]}=read('dhafra_osm.json');
    const areas=list=>list.flatMap(([en,ar,,,rings])=>rings.map(r=>({...index(r),en,ar})));
    atlas={districts:areas(districts),communities:areas(communities),
      fields:fields.map(f=>index(f[3])),mapped:mapped.map(f=>index(f[3]))};
    return atlas;
  }
  return (map,element)=>{
    const pane=map.createPane('areas');
    pane.style.zIndex=360;
    pane.style.pointerEvents='none';
    const renderer=L.canvas({pane:'areas',padding:.15});
    const outlines=L.layerGroup().addTo(map);
    const label=document.createElement('div');
    label.className='map-area';
    element.parentElement.append(label);
    const ar=document.documentElement.lang==='ar';
    function render() {
      const data=load();
      const b=map.getBounds().pad(.06), z=map.getZoom(), center=map.getCenter();
      const x=center.lng*scale,y=center.lat*scale;
      const w=b.getWest()*scale,e=b.getEast()*scale,s=b.getSouth()*scale,n=b.getNorth()*scale;
      const area=data.communities.find(a=>contains(a,x,y)) || data.districts.find(a=>contains(a,x,y));
      label.textContent=area ? (ar?area.ar:area.en) : '';
      outlines.clearLayers();
      function draw(rows,style) {
        const paths=[];
        for(const r of rows) {
          if(r.w>e || r.e<w || r.s>n || r.n<s) continue;
          const path=[];
          for(let i=0;i<r.ring.length;i+=2) path.push([r.ring[i+1]/scale,r.ring[i]/scale]);
          path.push(path[0]);
          paths.push(path);
        }
        if(paths.length) L.polyline(paths,{renderer,interactive:false,opacity:.9,...style}).addTo(outlines);
        return paths.length;
      }
      if(z>=7) draw(data.districts,{color:'#faebc7',weight:2,dashArray:'8 4'});
      if(z>=11) draw(data.communities,{color:'#ffffff',weight:1.5,dashArray:'4 5'});
      if(z>=13) {
        draw(data.fields,{color:'#ffe092',weight:1.5,dashArray:'5 3'});
        draw(data.mapped,{color:'#ffe092',weight:1.7});
      }
    }
    const initial=requestAnimationFrame(render);
    map.on('moveend',render);
    return {destroy(){cancelAnimationFrame(initial);map.off('moveend',render);label.remove();}};
  };
})();
