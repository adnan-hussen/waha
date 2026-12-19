window.fieldMap = ({element, plots, target, boundary, risk, editor, street, guide, t, plotName, pick, inspect}) => {
  const animate = !GoogleMap.enabled() && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const map = L.map(element, {
    zoomSnap:.1, zoomControl:false, preferCanvas:true, zoomAnimation:animate, fadeAnimation:animate,
    markerZoomAnimation:animate, inertia:animate, minZoom:2, maxZoom:19
  });
  map.attributionControl.setPrefix(false);
  const position = p => [p.lat,p.lon];
  const base = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  const esri = name => L.tileLayer(base + name + '/MapServer/tile/{z}/{y}/{x}', {maxZoom:19, attribution:'Esri'});
  const aerial=esri('World_Imagery');
  const roads=esri('World_Street_Map');
  map.setView(position(target),guide ? 16 : 14);
  const sdk=GoogleMap.enabled() ? GoogleMap.attach(map,element) : null;
  let tiles, custom, gps, line;
  function layer(useRoads) {
    if(sdk) return sdk.layer(useRoads);
    tiles?.remove();
    delete element.dataset.offline;
    tiles = useRoads ? roads : aerial;
    tiles.off('tileerror tileload');
    tiles.on('tileerror', e => {
      e.tile.classList.add('leaflet-tile-error');
      if(!element.querySelector('.leaflet-tile-loaded:not(.leaflet-tile-error)')) element.dataset.offline=t.offlineMap;
    });
    tiles.on('tileload', () => { delete element.dataset.offline; });
    tiles.addTo(map);
  }
  layer(street);
  const context=mapContext(map,element);

  let size=map.getSize();
  const resize=new ResizeObserver(()=>{
    map.invalidateSize({pan:true,animate:false});
    const next=map.getSize();
    if (boundary && !guide && (editor || plots.includes(target)) && next.distanceTo(size)>45) fit();
    size=next;
  });
  resize.observe(element);
  function destroy() {
    resize.disconnect();
    context.destroy();
    sdk?.destroy();
    map.remove();
  }

  function pinContent(label) {
    return `<span class="pin-drop">${Art.icon('pin')}<span class="pin-caption" dir="auto">${label}</span></span>`;
  }
  function pulse(marker) {
    const node=marker?.getElement();
    if(!node || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    node.querySelector('.pin-drop,.flag')?.animate([
      {translate:'0 -10px',opacity:.6},{translate:'0 2px',opacity:1,offset:.7},{translate:'0 0'}
    ],{duration:280,easing:'ease-out'});
  }
  let outline, halo;
  if (boundary) {
    const options={radius:boundary.radius, interactive:false, fill:false, opacity:1};
    halo=L.circle(position(boundary),{...options,color:'#222715',weight:5,opacity:.65}).addTo(map);
    outline=L.circle(position(boundary),{...options,color:'#fff',weight:2.5,
      fill:true,fillColor:'#c7ed80',fillOpacity:editor ? .26 : .1}).addTo(map);
  }
  function fit() {
    if (!outline) return map.fitBounds(plots.map(position),{padding:[54,52],maxZoom:14,animate});
    map.fitBounds(outline.getBounds(),{
      paddingTopLeft:[editor?30:22,editor?36:48],paddingBottomRight:[editor?30:22,editor?54:70],maxZoom:19,animate:false
    });
  }
  if (boundary && !guide && (editor || plots.includes(target))) fit();

  if (editor) {
    const found=L.layerGroup().addTo(map);
    const pin=L.marker(position(boundary),{draggable:true,autoPan:true,title:t.moveCenter,
      icon:L.divIcon({className:'farm-center',iconSize:[38,44],iconAnchor:[19,42],html:pinContent(t.farmCenter)})
    }).addTo(map);
    pin.getElement().setAttribute('aria-label',t.moveCenter);
    const edge=()=>outline.getBounds().getEast();
    const rim=()=>[boundary.lat,edge()];
    const spoke=L.polyline([position(boundary),rim()],{interactive:false,color:'#fff',weight:2,dashArray:'5 4'}).addTo(map);
    const handle=L.marker(rim(),{draggable:true,autoPan:false,keyboard:false,title:t.resizeCircle,
      icon:L.divIcon({className:'radius-grip',iconSize:[44,44],html:'<span>↔</span>'})
    }).addTo(map);
    handle.getElement().setAttribute('aria-label',t.resizeCircle);
    function draw() {
      for(const circle of [halo,outline]) circle.setLatLng(position(boundary)).setRadius(boundary.radius);
      spoke.setLatLngs([position(boundary),rim()]);
      handle.setLatLng(rim());
      editor.changed();
    }
    handle.on('drag',()=>{
      const distance=map.distance(position(boundary),handle.getLatLng());
      boundary.radius=Math.max(FarmArea.min,Math.min(FarmArea.max,Math.round(distance/FarmArea.step)*FarmArea.step));
      draw();
    });
    handle.on('dragend',()=>{draw();ensureVisible();});
    pin.on('dragstart',()=>pin.getElement().classList.add('moving'));
    pin.on('click',()=>pulse(pin));
    function settle() {
      pin.getElement().classList.remove('moving');
      pulse(pin);
    }
    function move({lat,lng},center=true) {
      boundary.lat=Number(lat.toFixed(5));
      boundary.lon=Number(lng.toFixed(5));
      pin.setLatLng(position(boundary));
      draw();
      if(center) fit();
      else ensureVisible();
      settle();
    }
    map.on('click',e=>move(e.latlng));
    pin.on('drag',()=>{
      const p=pin.getLatLng();
      boundary.lat=p.lat;
      boundary.lon=p.lng;
      draw();
    });
    pin.on('dragend',()=>move(pin.getLatLng(),false));
    function ensureVisible() {
      const bounds=outline.getBounds();
      const diameter=map.latLngToContainerPoint(bounds.getSouthEast()).y -
        map.latLngToContainerPoint(bounds.getNorthWest()).y;
      if(!map.getBounds().contains(bounds) || diameter<125) fit();
    }
    function separateMarkers() {
      const occupied=[map.latLngToLayerPoint(pin.getLatLng()).subtract([0,18])];
      found.eachLayer(marker=>{
        const point=map.latLngToLayerPoint(marker.getLatLng());
        const hidden=occupied.some(p=>p.distanceTo(point)<39);
        marker.getElement().style.visibility=hidden?'hidden':'visible';
        if(!hidden) occupied.push(point);
      });
    }
    map.on('zoomend',separateMarkers);
    pin.on('move',separateMarkers);
    function showPlaces(places,index) {
      found.clearLayers();
      for(const [i,place] of places.entries()) {
        if(i===index) continue;
        const marker=L.marker(position(place),{title:place.name,icon:L.divIcon({
          className:'place-result',iconAnchor:[15,15],iconSize:[30,30],html:String(i+1)
        })}).addTo(found);
        marker.on('click',()=>editor.choose(i));
      }
      move(L.latLng(position(places[index])));
      map.setZoom(Math.min(16,map.getZoom()),{animate:false});
      separateMarkers();
    }
    return {destroy,layer,fit,draw,ensureVisible,showPlaces,zoom:n=>map.zoomIn(n),
      clearResults:()=>found.clearLayers(),locate:p=>move(L.latLng(position(p)))};
  }

  function pinIcon(p) {
    const tier = p.prediction.tierKey;
    if(!guide && !plots.includes(p)) {
      return L.divIcon({className:'spot-pin',iconSize:[38,44],iconAnchor:[19,42],html:pinContent(t.tappedSpot)});
    }
    if (!guide && (boundary ? !p.patch : tier==='low')) {
      return L.divIcon({className:'grid-cursor '+tier,iconSize:[14,14]});
    }
    const symbol = {low:'check',moderate:'watch',high:'warn'}[tier];
    return L.divIcon({className:'marker',iconSize:[44,48],iconAnchor:[22,45],
      html:`<span class="flag ${tier}">${Art.icon(symbol)}</span>`});
  }
  function marker(p) {
    const pin=L.marker(position(p),{icon:pinIcon(p),title:plotName(p)}).addTo(map);
    pin.getElement().setAttribute('aria-label',plotName(p)+' · '+t.tiers[p.prediction.tierKey]);
    return pin;
  }
  const pins=new Map();
  let overlay;
  function drawRisk(data,next) {
    overlay?.remove();
    overlay=null;
    for(const pin of pins.values()) pin.remove();
    pins.clear();
    plots=next;
    if(!data?.flags.length) return;
    const {side,north,east}=RiskGrid.geometry(boundary);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=side;
    const ctx=canvas.getContext('2d'),image=ctx.createImageData(side,side);
    data.tiers.forEach((tier,i)=>{
      if(tier===2) image.data.set([211,58,24,144],i*4);
      else if(tier===1) image.data.set([239,162,25,99],i*4);
    });
    ctx.putImageData(image,0,0);
    const dy=side*north/2,dx=side*east/2;
    overlay=L.imageOverlay(canvas.toDataURL(),[[boundary.lat-dy,boundary.lon-dx],
      [boundary.lat+dy,boundary.lon+dx]],{interactive:false,className:'risk-layer'}).addTo(map);
    overlay.bringToFront();
  }
  function renderPins() {
    const visible=new Set(), occupied=new Set(), bounds=map.getBounds().pad(.15);
    function show(p,i) {
      if(boundary && !guide && (!p.patch || !bounds.contains(position(p)))) return;
      const pt=map.latLngToLayerPoint(position(p));
      if(custom && !plots.includes(target) && pt.distanceTo(map.latLngToLayerPoint(position(target)))<44) return;
      const x=Math.round(pt.x/24), y=Math.round(pt.y/24);
      if(boundary && occupied.has(x+','+y)) return;
      for(let a=-1;a<=1;a++) for(let b=-1;b<=1;b++) occupied.add((x+a)+','+(y+b));
      visible.add(p);
      if(!pins.has(p)) {
        const m=marker(p);
        if(!guide) m.on('click',()=>pick(i));
        pins.set(p,m);
      }
      const m=pins.get(p);
      m.getElement().classList.toggle('chosen',p===target);
      m.setZIndexOffset(p===target?500:0);
    }
    if(guide) show(target,0);
    else {
      if(plots.includes(target)) show(target,plots.indexOf(target));
      plots.forEach((p,i)=>{if(p!==target) show(p,i);});
    }
    for(const [p,m] of pins) if(!visible.has(p)) {m.remove();pins.delete(p);}
  }
  function select(p,center=true) {
    target=p;
    const isSpot=!guide && !plots.includes(p);
    if(outline && !guide) {
      outline.setStyle({fillOpacity:isSpot ? .02 : .1,dashArray:isSpot?'6 6':null});
      halo.setStyle({opacity:isSpot ? .25 : .65});
      overlay?.setOpacity(isSpot ? .3 : 1);
    }
    custom?.remove();
    custom=null;
    if(!guide && (!plots.includes(p) || (boundary && !p.patch))) {
      custom=marker(p).setZIndexOffset(600);
      custom.getElement().classList.add('chosen');
    }
    if(center && boundary && plots.includes(p)) {
      if(!map.getBounds().contains(position(p))) map.panTo(position(p),{animate:false});
    } else if(center && isSpot) map.panTo(position(p),{animate,duration:.22});
    else if(center) map.setView(position(p),14,{animate:false});
    renderPins();
    if(center || isSpot) pulse(custom || pins.get(p));
  }
  if(boundary && !guide) {
    drawRisk(risk,plots);
    map.on('moveend',renderPins);
  }
  select(target,false);
  if(!guide) map.on('click',e=>inspect(e.latlng.lat,e.latlng.lng));
  function locate(p) {
    const here=position(p);
    if(gps) gps.setLatLng(here);
    else gps=L.marker(here,{icon:L.divIcon({className:'here',iconSize:[16,16]}),interactive:false}).addTo(map);
    if(!guide) return;
    const path=[here,position(target)];
    if(!line) {
      line=L.polyline(path,{color:'#fff',weight:4,dashArray:'7 9',className:'route'}).addTo(map);
      map.fitBounds(path,{padding:[46,46],maxZoom:17,animate:false});
    } else line.setLatLngs(path);
  }
  return {
    layer,select,locate,fit,destroy,drawRisk,
    update(p) {
      const pin=pins.get(p) || (p===target?custom:null);
      if (!pin) return;
      if(pin===custom && !plots.includes(p)) return;
      pin.setIcon(pinIcon(p));
      pin.getElement().classList.toggle('chosen', p === target);
      pin.getElement().setAttribute('aria-label', plotName(p)+' · '+t.tiers[p.prediction.tierKey]);
    }
  };
};
