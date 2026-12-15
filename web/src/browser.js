import {createMaps} from './maps.js';
import {monitoring} from './observations.mjs';
import {device} from './device.js';

const config=BROWSER_CONFIG;
const production=location.hostname===config.domain;
if(!production && location.hostname.endsWith('.vercel.app')) location.replace('https://'+config.domain);
const assets={};
async function load(name) {
  const response=await fetch('/'+name);
  if(!response.ok) throw Error('Missing '+name);
  assets[name]=await response.text();
}
async function start() {
  const [,cloud]=await Promise.all([
    Promise.all(DATASETS.map(load)),
    production ? import('./cloud.js').then(m=>m.connect(config)).catch(()=>null) : null
  ]);
  window.WahaNative={
    readAsset:name=>assets[name],
    getAuthState:()=>JSON.stringify({firebaseReady:false}),
    signInAsGuest:()=>window.onNativeAuth(JSON.stringify({ok:true,signedIn:true,isAnonymous:true})),
    signOut:()=>window.onNativeAuth(JSON.stringify({ok:true,provider:'signout'})),
    ...cloud?.bridge,...device(cloud?.app),...monitoring(cloud?.sync)
  };
  window.GoogleMap=createMaps(production?config.maps:null);
  await import("../../waha/app/src/main/assets/satellite.js");
  await import('../../waha/app/src/main/assets/app.js');
}
start().catch(()=>{
  const button=document.createElement('button');
  button.className='primary';
  button.textContent='Retry';
  button.onclick=()=>location.reload();
  document.querySelector('main section').append(button);
});
