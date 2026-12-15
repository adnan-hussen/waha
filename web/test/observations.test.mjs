import test from 'node:test';
import assert from 'node:assert/strict';
import {observe,merge,validPoint} from '../src/observations.mjs';

const now=Date.parse('2026-12-13T09:00:00Z');
const key='53.80025,23.21892';
const bandNames=['B02','B03','B04','B05','B06','B07','B08','B8A','B11','B12','SCL'];
function scene(days) {
  const captured=now-days*86400000;
  return {id:'S2B_MSIL2A_SAMPLE_'+days,properties:{datetime:new Date(captured).toISOString(),'s2:processing_baseline':'05.00'}};
}
function point(scl) {
  return {coordinates:key.split(',').map(Number),band_names:bandNames.map(n=>n+'_b1'),values:[...Array(10).fill(2500),scl]};
}

test('only five-decimal survey points can start requests',async()=>{
  assert.ok(validPoint(key));
  for(const bad of ['0,0','53.8,23.2',key+'&extra','53.80000,22.50000']) {
    await assert.rejects(observe(bad,{},now,()=>assert.fail()),/Outside coverage/);
  }
});
test('a cloudy pixel is skipped and the clear scene has the training offset applied',async()=>{
  const responses=[{features:[scene(1),scene(2)]},point(8),point(4)];
  const data=await observe(key,{},now,()=>responses.shift());
  assert.equal(data.status,'filtered');
  assert.equal(data.current.scene,scene(2).id);
  assert.equal(data.current.bands.B03,0.15);
  assert.equal(Object.keys(data.current.bands).length,10);
  const saved=await observe(key,data,now+1000,()=>({features:[scene(2)]}));
  assert.deepEqual(saved.current,data.current);
  assert.equal(saved.previous,undefined);
});
test('a mismatched coordinate is rejected',async()=>{
  const responses=[{features:[scene(1)]},{...point(5),coordinates:[53,23]}];
  await assert.rejects(observe(key,{},now,()=>responses.shift()),/Invalid pixel/);
});
test('cross-device sync retains the two most recent distinct valid scenes',async()=>{
  const sample=async i=>observe(key,{},now,path=>path.startsWith('stac')?{features:[scene(i)]}:point(5));
  const [latest,prior,old]=await Promise.all([1,2,3].map(sample));
  const history=merge(merge(latest,old,now),prior,now);
  assert.deepEqual(history.current,latest.current);
  assert.deepEqual(history.previous,prior.current);
  assert.deepEqual(merge(history,{current:{...latest.current,captured:now+1}},now),history);
});
