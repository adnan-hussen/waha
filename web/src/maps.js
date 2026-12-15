import {setOptions,importLibrary} from '@googlemaps/js-api-loader';

export function createMaps(key) {
  if(key) setOptions({key,v:'quarterly',authReferrerPolicy:'origin'});
  function attach(map,element) {
    const host=document.createElement('div');
    host.className='google-base';
    element.before(host);
    element.classList.add('google-overlay');
    let base,roads=false,fallback,frame,disposed=false;
    const camera=()=>{
      const {lat,lng}=map.getCenter();
      return {center:{lat,lng},zoom:map.getZoom(),tilt:0,heading:0};
    };
    function layer(value) {
      roads=value;
      if(base) base.setMapTypeId(roads?'roadmap':'hybrid');
      if(fallback) fallback.setUrl(tileURL());
    }
    function tileURL() {
      return 'https://server.arcgisonline.com/ArcGIS/rest/services/'+(roads?'World_Street_Map':'World_Imagery')+'/MapServer/tile/{z}/{y}/{x}';
    }
    function render(){
      if(!frame) frame=requestAnimationFrame(()=>{frame=0;base?.moveCamera(camera());});
    }
    map.on('move resize',render);
    importLibrary('maps').then(({Map})=>{
      if(disposed) return;
      base=new Map(host,{...camera(),gestureHandling:'none',keyboardShortcuts:false,
        disableDefaultUI:true,clickableIcons:false,isFractionalZoomEnabled:true,
        mapTypeId:roads?'roadmap':'hybrid',tilt:0});
    }).catch(()=>{
      if(disposed) return;
      host.remove();
      fallback=L.tileLayer(tileURL(),{maxZoom:19,attribution:'Esri'}).addTo(map);
    });
    return {layer,destroy(){
      disposed=true;
      cancelAnimationFrame(frame);
      map.off('move resize',render);
      if(base) google.maps.event.clearInstanceListeners(base);
      host.remove();
      element.classList.remove('google-overlay');
    }};
  }
  async function search(textQuery,signal) {
    const {Place}=await importLibrary('places');
    signal.throwIfAborted();
    const {places}=await Place.searchByText({textQuery,
      fields:['displayName','formattedAddress','location','attributions'],
      language:document.documentElement.lang,maxResultCount:12,
      locationRestriction:{south:22.6,west:51.5,north:24.5,east:54.6}});
    signal.throwIfAborted();
    return places.filter(p=>p.location && p.displayName).map(p=>({
      name:p.displayName,address:p.formattedAddress,lat:p.location.lat(),lon:p.location.lng(),
      sources:p.attributions?.map(a=>a.provider).join(', ')
    }));
  }
  return {enabled:()=>!!key,attach,search};
}
