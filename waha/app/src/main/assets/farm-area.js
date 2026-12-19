window.FarmArea = (() => {
  const id = 'personal';
  const min = 50, max = 1500, step = 25;
  const labels = key => Object.fromEntries(Object.entries(WAHA_I18N).map(([lang,t])=>[lang,t[key]]));

  function create(boundary, savedName, defaultCrop, defaultIrrigation) {
    if (!boundary || ![boundary.lat,boundary.lon,boundary.radius].every(Number.isFinite) ||
        boundary.radius<min || boundary.radius>max) return null;
    const {lat,lon}=boundary;
    if(!Satellite.supported(boundary)) return null;
    const prediction=WahaModel.predictAtCoordinate(lat,lon);
    if(!prediction || prediction.outsideRegion) return null;
    const center={...prediction,lat,lon,id:'farm_'+Satellite.key(boundary),name:labels('farmCenter')};
    const plots=[center];
    return {id,boundary,center,plots,savedName,name:labels('myFarm'),area:labels('region'),defaultCrop,defaultIrrigation};
  }

  function restore(raw) {
    if (!raw) return null;
    let saved;
    try { saved=JSON.parse(raw); } catch { return null; }
    return saved && create(saved.boundary,saved.name,saved.crop,saved.irrigation);
  }
  return {id,min,max,step,create,restore};
})();
