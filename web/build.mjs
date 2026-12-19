import { build } from 'esbuild';
import { readFile, writeFile, cp, mkdir, rm } from 'node:fs/promises';

const assets = '../waha/app/src/main/assets';
const config = JSON.parse(await readFile('browser-config.json','utf8').catch(error=>{
  if(error.code!=='ENOENT') throw error;
  if(process.env.npm_lifecycle_event==='deploy' || process.argv.includes('--production')) throw Error('Missing browser-config.json');
  return readFile('browser-config.example.json','utf8');
}));
const firebaseHosting = 'https://'+config.firebase.projectId+'.firebaseapp.com';
const output = '.vercel/output';
const dir = output + '/static';
await rm(output, {recursive:true, force:true});
await mkdir(dir+'/__/firebase', {recursive:true});
await writeFile(dir+'/__/firebase/init.json',JSON.stringify(config.firebase));
const sources = ['i18n','model_engine','art','diorama','risk-grid','farm-area','map-context','field-map','farm-picker'];
const datasets = ['al_dhafra_farms','al_dhafra_polygons','xgb_model','dhafra_map','dhafra_osm'].map(n=>n+'.json');
for (const file of ['vendor','style.css',...datasets]) await cp(assets+'/'+file,dir+'/'+file,{recursive:true});
await cp('src/web.css',dir+'/web.css');
const art = await readFile(assets+'/art.js','utf8');
const mark = art.match(/const mark = .(<svg[\s\S]*?<\/svg>)/)[1].replace('class="mark"','xmlns="http://www.w3.org/2000/svg"').replace('currentColor','#222715');
await writeFile(dir+'/icon.svg',mark);
const html = (await readFile(assets+'/index.html','utf8'))
  .replace('<title>Waha</title>',`<title>Waha · واحة</title>
  <meta name="description" content="Monitor your farm’s soil salinity and get irrigation guidance for Al Dhafra in English, Arabic and Hindi.">
  <link rel="icon" href="/icon.svg">
  ${datasets.map(file=>'<link rel="preload" as="fetch" crossorigin href="/'+file+'">').join('\n  ')}`)
  .replace('</head>','  <link rel="stylesheet" href="/web.css">\n</head>')
  .replace('</main>',`<section class="splash"><div class="brand">${mark.replace('<svg ','<svg class="mark" ')}Waha</div></section></main>`)
  .replace(/<script src="i18n.js">[\s\S]*?<script src="app.js"><\/script>/,'<script type="module" src="/browser.js"></script>');
if(!html.includes('browser.js')) throw Error('Unexpected Android entrypoint');
await writeFile(dir+'/index.html',html);
await build({
  stdin:{contents:sources.map(n=>'import "'+assets+'/'+n+'.js";').join('\n')+'\nimport "./src/browser.js";', resolveDir:process.cwd()},
  entryNames:'browser', chunkNames:'chunks/[name]-[hash]', outdir:dir,
  define:{BROWSER_CONFIG:JSON.stringify(config),DATASETS:JSON.stringify(datasets)}, bundle:true, splitting:true, format:'esm',
  minify:true, target:'es2022', legalComments:'external'
});
await writeFile(output+'/config.json', JSON.stringify({version:3,routes:[
  {src:'/__/(auth/.*)',dest:firebaseHosting+'/__/$1',headers:{
    'Cache-Control':'private, no-store',
    'X-Frame-Options':'SAMEORIGIN',
    'Content-Security-Policy':"frame-ancestors 'self'",
    'Referrer-Policy':'no-referrer'
  }},
  {src:'/(.*)',headers:{
    'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
    'Referrer-Policy':'strict-origin-when-cross-origin',
    'Permissions-Policy':'camera=(), microphone=(self), geolocation=(self)',
    'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
  },continue:true},
  {src:'/chunks/(.*)',headers:{'Cache-Control':'public, max-age=31536000, immutable'},continue:true},
  {handle:'filesystem'}
]}));
