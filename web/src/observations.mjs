const bands=['B02','B03','B04','B05','B06','B07','B08','B8A','B11','B12'];
const day=86400000;

export function validPoint(key) {
  const [x,y]=key.split(',').map(Number);
  return /^\d{2}\.\d{5},\d{2}\.\d{5}$/.test(key) && x>=51.5 && x<=54.6 && y>=22.6 && y<=24.5;
}
function validScene(s,now) {
  return s && /^S2[A-Z]_MSIL2A_[A-Z0-9_]+$/.test(s.scene) && [4,5].includes(s.scl) &&
    Number.isFinite(s.captured) && s.captured>0 && s.captured<=now &&
    bands.every(k=>Number.isFinite(s.bands?.[k]) && s.bands[k]>0 && s.bands[k]<=1.2);
}
export function merge(local,remote,now=Date.now()) {
  const scenes=[local.current,remote.current,local.previous,remote.previous]
    .filter(s=>validScene(s,now)).sort((a,b)=>b.captured-a.captured);
  const current=scenes[0],previous=scenes.find(s=>s.captured<current.captured);
  const last=remote.attempted> (local.attempted||0) && remote.attempted<=now ? remote : local;
  return {current,previous,attempted:last.attempted,checked:last.checked,status:last.status};
}
async function get(path) {
  const response=await fetch('https://planetarycomputer.microsoft.com/api/'+path,
    {signal:AbortSignal.timeout(18000),cache:'no-store',credentials:'omit'});
  if(!response.ok) throw Error('Observation unavailable');
  return response.json();
}
export async function observe(key,saved,now=Date.now(),read=get) {
  if(!validPoint(key)) throw Error('Outside coverage');
  const iso=time=>new Date(time).toISOString().replace(/\.\d+Z$/,'Z');
  const {features}=await read('stac/v1/search?collections=sentinel-2-l2a&bbox='+key+','+key+
    '&datetime='+iso(now-45*day)+'/'+iso(now)+
    '&limit=16&sortby=-datetime&fields=id,properties.datetime,properties.s2:processing_baseline');
  let filtered=false;
  for(const {id,properties} of features.slice(0,16)) {
    const captured=Date.parse(properties.datetime.replace(/\.\d+Z$/,'Z'));
    const baseline=Number(properties['s2:processing_baseline']);
    if(!/^S2[A-Z]_MSIL2A_[A-Z0-9_]+$/.test(id) || !Number.isFinite(captured) ||
      !Number.isFinite(baseline) || baseline<=0) throw Error('Invalid observation');
    if(captured>now || captured<now-45*day) continue;
    if(captured<=saved.current?.captured) break;
    const pixel=await read('data/v1/item/point/'+key+'?collection=sentinel-2-l2a&item='+id+
      '&assets='+bands.join('&assets=')+'&assets=SCL');
    const coords=key.split(',').map(Number);
    if(!coords.every((v,i)=>Math.abs(pixel.coordinates[i]-v)<=1e-6) ||
        pixel.band_names.length!==pixel.values.length) throw Error('Invalid pixel');
    const raw=Object.fromEntries(pixel.band_names.map((name,i)=>[name.replace(/_b1$/,''),pixel.values[i]]));
    const sample={scene:id,captured,scl:raw.SCL,bands:Object.fromEntries(bands.map(k=>
      [k,(raw[k]-(baseline>=4?1000:0))/10000]))};
    if(!validScene(sample,now)) {filtered=true;continue;}
    return {current:sample,previous:saved.current,attempted:now,checked:now,status:filtered?'filtered':'ready'};
  }
  const status=!saved.current || saved.current.captured<now-45*day?'noScene':filtered?'filtered':'ready';
  return {...saved,checked:now,attempted:now,status};
}

export function monitoring(sync) {
  let keys=[],generation=0,active=0;
  const queue=[],spots=new Map();
  const cacheKey=key=>'waha_observation_'+key;
  const saved=key=>JSON.parse(localStorage.getItem(cacheKey(key))||'null')||spots.get(key)||{};
  function accept(key,data) {
    const value=merge(saved(key),data);
    if(keys.includes(key)) localStorage.setItem(cacheKey(key),JSON.stringify(value));
    else {
      if(spots.size>=32) spots.delete(spots.keys().next().value);
      spots.set(key,value);
    }
    window.onSatellite(key,JSON.stringify(value));
    return value;
  }
  async function reconcile(key,value) {
    const version=generation;
    if(!sync || !keys.includes(key)) return;
    try {
      const result=await sync(key,value);
      if(version===generation && result?.current) accept(key,result);
    } catch { }
  }
  async function run() {
    if(!queue.length || active>=2) return;
    active++;
    const {key,version}=queue.shift();
    try {
      const before=saved(key);
      const data=await observe(key,before).catch(()=>({...before,status:'error',attempted:Date.now()}));
      if(version===generation || keys.includes(key)) {
        const value=accept(key,data);
        if(value.current?.captured> (before.current?.captured||0)) reconcile(key,value);
      } else window.onSatellite(key,JSON.stringify(saved(key)));
    } finally {active--;run();}
  }
  return {
    monitorFarm(raw) {
      const next=JSON.parse(raw);
      if(next.length && (next.length!==5 || !next.every(validPoint))) return;
      if(raw===JSON.stringify(keys)) return;
      generation++;
      keys=next;
      if(!keys.length) spots.clear();
      keys.forEach(k=>reconcile(k,saved(k)));
    },
    cachedSatellite:key=>JSON.stringify(saved(key)),
    refreshSatellite(key) {
      if(!validPoint(key)) return;
      queue.push({key,version:generation});
      run();
    }
  };
}
