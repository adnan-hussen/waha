window.GoogleMap=(()=>{
  const native=window.WahaNative;
  const enabled=()=>!!native?.mapsEnabled?.();
  const maps=[],pending=new Map();
  let next=0;
  function attach(map,element) {
    const id=String(++next);
    const picker=element.id==='picker-tiles';
    let street=false,frame=0;
    function render() {
      frame=0;
      if(maps[maps.length-1]!==entry) return;
      const box=element.getBoundingClientRect();
      const bottom=picker?innerHeight:document.getElementById('page').getBoundingClientRect().bottom;
      const {lat,lng}=map.getCenter();
      native.mapEvent(id,'view',JSON.stringify({lat,lng,zoom:map.getZoom(),street,
        viewport:innerWidth,top:box.top,left:box.left,width:box.width,height:box.height,bottom}));
    }
    function refresh() { if(!frame) frame=requestAnimationFrame(render); }
    const entry={refresh};
    maps.push(entry);
    document.body.classList.add('sdk-map');
    map.on('move resize',refresh);
    window.addEventListener('scroll',refresh,true);
    window.addEventListener('resize',refresh);
    refresh();
    return {
      layer(roads){street=!!roads;refresh();},
      destroy(){
        cancelAnimationFrame(frame);
        window.removeEventListener('scroll',refresh,true);
        window.removeEventListener('resize',refresh);
        map.off('move resize',refresh);
        maps.splice(maps.indexOf(entry),1);
        native.mapEvent(id,'hide','');
        if(maps.length) maps[maps.length-1].refresh();
        else document.body.classList.remove('sdk-map');
      }
    };
  }
  window.onPlaceResults=(id,json)=>pending.get(id)?.(json);
  window.onMapFailure=id=>pending.get(id)?.();
  function search(query,signal) {
    return new Promise((resolve,reject)=>{
      const id='place'+(++next);
      const cancel=()=>finish();
      const finish=json=>{
        pending.delete(id);
        signal.removeEventListener('abort',cancel);
        if(!json) return reject(new Error('Search unavailable'));
        try {resolve(JSON.parse(json));} catch(e){reject(e);}
      };
      pending.set(id,finish);
      signal.addEventListener('abort',cancel);
      try{native.mapEvent(id,'search',query);}catch{finish();}
    });
  }
  return {enabled,attach,search};
})();
