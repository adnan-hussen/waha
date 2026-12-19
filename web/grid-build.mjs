import {build} from 'esbuild';
import {writeFile,readFile} from 'node:fs/promises';
const dest='../waha/app/src/main/assets/vendor/grid-worker';
const bundle=await build({entryPoints:['src/grid-worker.js'],bundle:true,define:{window:'self'},
  outfile:dest+'.js',minify:true,target:'es2022',legalComments:'external',metafile:true});
const licenses=[];
for(const name of new Set(Object.keys(bundle.metafile.inputs).filter(n=>n.startsWith('node_modules/')).map(n=>n.split('/')[1]))) {
  for(const file of ['LICENSE','LICENSE.md','LICENSE.txt','LICENSE.MIT','LICENSE-MIT']) {
    const license=await readFile('node_modules/'+name+'/'+file,'utf8').catch(()=>null);
    if(license){licenses.push(name+'\n'+license);break;}
  }
}
await writeFile(dest+'-LICENSE.txt',licenses.join('\n\n'));
