import {fromUrl} from 'geotiff';
import {fromLatLon} from 'utm';
import '../../waha/app/src/main/assets/model_engine.js';
import '../../waha/app/src/main/assets/risk-grid.js';

const bands={green:'B03',red:'B04',nir:'B08',swir16:'B11',swir22:'B12',scl:'scl'};
async function raster(asset,center,radius,signal) {
  if(!asset?.href?.startsWith('https://sentinel-cogs.s3.us-west-2.amazonaws.com/')) throw Error('Invalid source');
  const file=await fromUrl(asset.href,{credentials:'omit'},signal);
  const image=await file.getImage();
  const [left,top]=image.getOrigin(),[dx,dy]=image.getResolution();
  if(![10,20].includes(dx) || dy!==-dx) throw Error('Unexpected resolution');
  const margin=radius+30;
  const x=Math.floor((center.easting-left-margin)/dx),y=Math.floor((center.northing-top+margin)/dy);
  const width=Math.ceil(margin*2/dx)+1;
  const [values]=await image.readRasters({window:[x,y,x+width,y+width],signal});
  const {scale,offset=0}=asset['raster:bands'][0];
  return ({easting,northing})=>{
    const col=Math.floor((easting-left)/dx)-x,row=Math.floor((northing-top)/dy)-y;
    if(col<0 || col>=width || row<0 || row>=width) return NaN;
    const raw=values[row*width+col];
    return scale?raw*scale+offset:raw;
  };
}

async function imagery({lon,lat,radius},progress) {
  const signal=AbortSignal.timeout(35000);
  const params=new URLSearchParams({collections:'sentinel-2-l2a',bbox:[lon-0.00001,lat-0.00001,lon+0.00001,lat+0.00001].join(','),
    limit:6,datetime:new Date(Date.now()-45*86400000).toISOString()+'/..'});
  const response=await fetch('https://earth-search.aws.element84.com/v1/search?'+params,{signal,credentials:'omit'});
  if(!response.ok) throw Error('Search failed');
  const {features}=await response.json();
  progress(12);
  for(const item of features.sort((a,b)=>Date.parse(b.properties.datetime)-Date.parse(a.properties.datetime))) {
    const zone=item.properties['proj:epsg']-32600;
    if(![39,40].includes(zone)) continue;
    const center=fromLatLon(lat,lon,zone);
    const mask=await raster(item.assets.scl,center,radius,signal);
    let clear=false;
    for(let y=-radius;y<=radius && !clear;y+=10) {
      for(let x=-radius;x<=radius;x+=10) {
        if(x*x+y*y>radius*radius) continue;
        const code=mask({easting:center.easting+x,northing:center.northing+y});
        if(code===4 || code===5) {clear=true;break;}
      }
    }
    if(!clear) continue;
    progress(20);
    let ready=0;
    const channels=await Promise.all(Object.entries(bands).filter(([key])=>key!=='scl').map(async ([key,name])=>{
      const read=await raster(item.assets[key],center,radius,signal);
      progress(20+5*++ready);
      return [name,read];
    }));
    const captured=Date.parse(item.properties.datetime);
    return p=>{
      const coord=fromLatLon(p.lat,p.lon,zone),scl=mask(coord);
      if(![4,5].includes(scl)) return null;
      const values={};
      for(const [name,read] of channels) values[name]=read(coord);
      return {bands:values,scl,captured,scene:item.id};
    };
  }
  return null;
}

self.onmessage=async ({data:{assets,boundary}})=>{
  self.WahaNative={readAsset:name=>assets[name]};
  const grid=RiskGrid.geometry(boundary);
  const samples=WahaModel.nearbySamples(boundary);
  let last=0;
  function progress(value) {
    if(value<=last) return;
    last=value;
    self.postMessage({progress:value});
  }
  progress(5);
  const read=await imagery(boundary,progress).catch(()=>null);
  progress(45);
  const tiers=new Uint8Array(grid.side**2);
  const recent=new Uint8Array(tiers.length);
  let updated=0,total=0;
  function estimate(index,tierOnly=false) {
    const point=grid.point(index);
    const base=WahaModel.predictAtCoordinate(point.lat,point.lon,samples,tierOnly);
    if(!base || base.outsideRegion || point.lat<22.6 || point.lat>24.5 || point.lon<51.5 || point.lon>54.6) return null;
    const scene=read?.(point);
    const fresh=scene && WahaModel.predictObservation(base,scene,tierOnly);
    if(tierOnly) return {prediction:fresh?.prediction || base.prediction || WahaModel.inferFeatures(base.features,true),captured:!!fresh};
    return {...base,...fresh,...point,captured:fresh?scene.captured:0};
  }
  let processed=0;
  grid.each(i=>{
    progress(45+Math.floor(50*processed++/grid.count));
    const p=estimate(i,true);
    if(!p) return;
    total++;
    if(p.captured) {updated++;recent[i]=1;}
    tiers[i]=p.prediction.tier;
  });
  progress(95);
  const flags=RiskGrid.patches(tiers,grid.side,recent).map(({index,size})=>({...estimate(index),index,size}));
  self.postMessage({tiers,total,updated,flags},[tiers.buffer]);
};
