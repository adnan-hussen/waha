window.openFarmPicker = ({t,lang,start,confirm,editingSetup,replacing}) => {
  const dialog=document.getElementById('farm-picker');
  const {icon}=Art;
  const boundary={lat:start.lat,lon:start.lon,radius:start.radius || 200};
  const format=(value,digits=0)=>value.toLocaleString(lang,{maximumFractionDigits:digits});
  const tool=(key,symbol,label)=>`<button type="button" class="tool" data-picker="${key}" aria-label="${label}">${icon(symbol)}</button>`;
  dialog.innerHTML=`<div class="bar">
      <strong id="picker-title">${t.selectFarm}</strong>${tool('close','clear',t.cancel)}
    </div>
    ${GoogleMap.enabled()?`<div class="place-search">
      <form role="search">
        <input name="place" type="search" dir="auto" maxlength="120" placeholder="${t.findPlace}" aria-label="${t.findPlace}" required autocomplete="off">
        <button class="tool" type="submit" aria-label="${t.findPlace}">${icon('search')}</button>
      </form>
      <div class="place-options" hidden><div role="status"></div><ol></ol><small dir="ltr">Google Maps</small></div>
    </div>`:''}
    <p>${t.moveCenter}</p>
    <div class="frame">
      <div id="picker-tiles" dir="ltr"></div>
      <div class="zoom">${tool('in','plus',t.zoomIn)}${tool('out','minus',t.zoomOut)}</div>
      <div class="controls">
        ${tool('fit','fit',t.fitArea)}
        ${tool('layer','layers',t.mapLayerStreet)}
        ${tool('locate','locate',t.locateMe)}
      </div>
    </div>
    <small class="field-key">${t.outlines} · AD-SDI, FTW, © OpenStreetMap</small>
    <div class="radius-label"><label for="radius">${t.radius}</label><strong id="distance"></strong></div>
    <div class="radius-controls">
      ${tool('less','minus',t.smaller)}
      <input id="radius" type="range" min="${FarmArea.min}" max="${FarmArea.max}" step="${FarmArea.step}" value="${boundary.radius}">
      ${tool('more','plus',t.larger)}
    </div>
    <small class="size"></small>
    <small class="hint" role="status">${t.monitorArea}</small>
    <button type="button" class="primary" data-picker="use">${editingSetup?t.useArea:replacing?t.replaceFarm:t.saveFarm}</button>`;
  dialog.showModal();
  dialog.scrollTop=0;
  const find=selector=>dialog.querySelector(selector);
  const slider=find('#radius');
  const message=find('.hint');
  function changed() {
    const distance=format(boundary.radius)+' '+t.meters;
    find('#distance').textContent=distance;
    slider.value=boundary.radius;
    slider.setAttribute('aria-valuetext',distance);
    find('.size').textContent=t.areaLabelMap+' · '+format(Math.PI*boundary.radius**2/10000,2)+' '+t.hectares+'  ·  '+
      '\u2066'+boundary.lat.toFixed(5)+', '+boundary.lon.toFixed(5)+'\u2069';
    find('[data-picker=less]').disabled=boundary.radius<=FarmArea.min;
    find('[data-picker=more]').disabled=boundary.radius>=FarmArea.max;
    message.textContent=t.monitorArea.replace('{count}',format(RiskGrid.geometry(boundary).count));
    message.classList.remove('outside');
  }
  changed();
  const map=fieldMap({element:find('#picker-tiles'),target:boundary,boundary,editor:{changed,choose},t});
  const form=find('.place-search form');
  const options=find('.place-options');
  let results=[],request;
  function choose(i) {
    if(!results[i]) return;
    picker.stop();
    form.elements.place.value=results[i].name;
    options.hidden=true;
    map.showPlaces(results,i);
  }
  if(form) {
    const input=form.elements.place;
    const list=options.querySelector('ol');
    const status=options.querySelector('[role=status]');
    input.oninput=()=>{
      request?.abort();
      options.hidden=true;
      results=[];
      map.clearResults();
    };
    input.onfocus=()=>{if(results.length) options.hidden=false;};
    form.onsubmit=async e=>{
      e.preventDefault();
      const query=input.value.trim();
      if(!query) return;
      input.blur();
      request?.abort();
      const current=request=new AbortController();
      const timeout=setTimeout(()=>current.abort(),15000);
      status.textContent=t.searching;
      list.replaceChildren();
      options.hidden=false;
      results=[];
      map.clearResults();
      try {
        const places=await GoogleMap.search(query,current.signal);
        if(current.signal.aborted) return;
        results=places;
        status.textContent=places.length?'':t.noPlaces;
        for(const [i,p] of places.entries()) {
          const li=document.createElement('li');
          const button=document.createElement('button');
          button.type='button';
          button.dataset.result=i;
          const title=document.createElement('strong');
          title.dir='auto';
          title.textContent=p.name;
          const detail=document.createElement('small');
          detail.dir='auto';
          detail.textContent=[p.address,p.sources].filter(Boolean).join(' · ');
          button.append(title,detail);
          button.dataset.number=String(i+1);
          li.append(button);
          list.append(li);
        }
      } catch {
        if(current===request) status.textContent=t.searchError;
      } finally { clearTimeout(timeout); }
    };
    list.onclick=e=>{
      const item=e.target.closest('[data-result]');
      if(item) choose(Number(item.dataset.result));
    };
  }
  let street=false;
  function setRadius() {
    boundary.radius=slider.valueAsNumber;
    map.draw();
  }
  slider.oninput=setRadius;
  slider.onchange=()=>map.ensureVisible();
  dialog.onclick=e=>{
    if(options && !e.target.closest('.place-search')) options.hidden=true;
    const button=e.target.closest('[data-picker]');
    if (!button) return;
    const action=button.dataset.picker;
    if(action==='close') dialog.close();
    if(action==='fit') map.fit();
    if(action==='in' || action==='out') map.zoom(action==='in'?1:-1);
    if(action==='layer') {
      street=!street;
      map.layer(street);
      button.setAttribute('aria-label',street?t.mapLayerSat:t.mapLayerStreet);
    }
    if(action==='locate') {
      message.textContent=t.gpsSearching;
      clearTimeout(picker.timeout);
      picker.timeout=setTimeout(picker.error,15000);
      picker.waiting=true;
      if(window.WahaNative?.requestLocation) window.WahaNative.requestLocation();
      else picker.error();
    }
    if(action==='less' || action==='more') {
      if(action==='less') slider.stepDown();
      else slider.stepUp();
      setRadius();
      map.ensureVisible();
    }
    if(action==='use') {
      const farm=FarmArea.create({...boundary});
      if(!farm) {
        message.textContent=t.invalidArea;
        message.classList.add('outside');
        return;
      }
      dialog.close();
      confirm(farm);
    }
  };
  const picker={
    waiting:false,
    locate(gps) {
      if(!picker.waiting) return;
      picker.stop();
      if(Satellite.supported(gps)) map.locate(gps);
      else {
        message.textContent=t.invalidArea;
        message.classList.add('outside');
      }
    },
    error() {
      picker.stop();
      message.textContent=t.locationError;
      message.classList.add('outside');
    },
    stop() {
      clearTimeout(picker.timeout);
      if(picker.waiting) window.WahaNative?.stopLocation?.();
      picker.waiting=false;
    }
  };
  dialog.onclose=()=>{
    picker.stop();
    request?.abort();
    map.destroy();
    dialog.innerHTML='';
    dialog.onclick=dialog.onclose=null;
  };
  return picker;
};
