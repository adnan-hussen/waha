import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import '../../waha/app/src/main/assets/risk-grid.js';

const assets=new URL('../../waha/app/src/main/assets/',import.meta.url);
const readAsset=name=>readFileSync(new URL(name,assets),'utf8');
const window={WahaNative:{readAsset}};
vm.runInNewContext(readAsset('model_engine.js'),{window});
const model=window.WahaModel;
const location={lat:23.21892,lon:53.80025};

test('grid follows the circle, includes its center and uses 5 metre spacing',()=>{
  for(const [radius,count] of [[50,317],[200,5025],[1500,282697]]) {
    const grid=RiskGrid.geometry({...location,radius});
    let visited=0;
    grid.each(i=>{
      const p=grid.point(i);
      assert.ok(model.haversineMeters(location.lat,location.lon,p.lat,p.lon)<=radius+.1);
      visited++;
    });
    assert.equal(visited,count);
    assert.equal(grid.count,count);
    const i=Math.floor(grid.side**2/2);
    assert.deepEqual(grid.point(i),location);
    for(const offset of [1,grid.side]) {
      const p=grid.point(i+offset);
      assert.ok(Math.abs(model.haversineMeters(location.lat,location.lon,p.lat,p.lon)-5)<.001);
    }
  }
});

test('high and medium patches stay separate and never wrap between rows',()=>{
  const tiers=Uint8Array.from([2,1,0,2, 0,2,1,0, 0,0,0,2, 2,0,0,2]);
  const flags=RiskGrid.patches(tiers,4);
  assert.deepEqual(flags.map(p=>p.size),[2,2,1,1,2]);
  assert.deepEqual(flags.map(p=>tiers[p.index]),[2,2,2,2,1]);
  assert.deepEqual(RiskGrid.patches(new Uint8Array(9),3),[]);
  assert.deepEqual(RiskGrid.patches(new Uint8Array(9).fill(1),3),[{index:4,size:9}]);
  assert.deepEqual(RiskGrid.patches(new Uint8Array(9).fill(2),3),[{index:4,size:9}]);
});

test('grid classification agrees with individual predictions',()=>{
  const boundary={...location,radius:1500},grid=RiskGrid.geometry(boundary);
  const nearby=model.nearbySamples(boundary);
  for(const index of [300,100200,180600,201380,360900]) {
    const {lat,lon}=grid.point(index);
    const full=model.predictAtCoordinate(lat,lon);
    const base=model.predictAtCoordinate(lat,lon,nearby,true);
    assert.deepEqual(base.features,full.features);
    assert.equal(model.inferFeatures(base.features,true).tier,full.prediction.tier);
    const scene={scl:4,captured:Date.parse('2026-01-01'),bands:{B03:.15,B04:.2,B08:.39,B11:.41,B12:.37}};
    assert.equal(model.predictObservation(base,scene,true).prediction.tier,model.predictObservation(full,scene).prediction.tier);
  }
});
