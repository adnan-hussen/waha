window.FarmArea = (() => {
  const id = 'personal';
  const min = 50, max = 1500, step = 25;
  const labels = key => Object.fromEntries(Object.entries(WAHA_I18N).map(([lang,t])=>[lang,t[key]]));

  function points({lat,lon,radius}) {
    const offset = radius * .5 * 180 / (Math.PI * 6371000);
    const east = offset / Math.cos(lat * Math.PI / 180);
    return [[0,0],[1,-1],[1,1],[-1,1],[-1,-1]].map(([y,x])=>({
      lat:Number((lat+y*offset).toFixed(5)),
      lon:Number((lon+x*east).toFixed(5))
    }));
  }

  function create(boundary, savedName, defaultCrop, defaultIrrigation) {
    if (!boundary || ![boundary.lat,boundary.lon,boundary.radius].every(Number.isFinite) ||
        boundary.radius<min || boundary.radius>max) return null;
    const plots=[];
    for (const point of points(boundary)) {
      if (!Satellite.supported(point)) return null;
      const prediction=WahaModel.predictAtCoordinate(point.lat,point.lon);
      if (!prediction || prediction.outsideRegion) return null;
      const number=plots.length+1;
      const name=labels('point');
      for(const lang of Object.keys(name)) name[lang]+=' '+number;
      plots.push({...prediction,...point,id:'farm_'+Satellite.key(point),number,name});
    }
    return {id,boundary,plots,savedName,name:labels('myFarm'),area:labels('region'),defaultCrop,defaultIrrigation};
  }

  function restore(raw) {
    if (!raw) return null;
    let saved;
    try { saved=JSON.parse(raw); } catch { return null; }
    return saved && create(saved.boundary,saved.name,saved.crop,saved.irrigation);
  }
  return {id,min,max,step,points,create,restore};
})();
