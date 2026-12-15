const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const assets = path.resolve(__dirname,'../../main/assets');
const csv = path.resolve(__dirname,'../../../../../dataset/al_dhafra_clean_farmland_dataset.csv');
global.window = global;
global.WahaNative = {readAsset: name => fs.readFileSync(path.join(assets,name),'utf8')};
require(path.join(assets,'model_engine.js'));
require(path.join(assets,'satellite.js'));

const names = JSON.parse(WahaNative.readAsset('xgb_model.json')).features;
const optical = ['B03','B08','BI','SI2','SI3','SI_SWIR'];
const sample = {
  captured:Date.parse('2025-12-11T07:03:09Z'), scene:'clear', scl:5,
  bands:{B03:.1588,B04:.2055,B08:.3923,B11:.4126,B12:.3733}
};

test('replay training scenes against exported features for every named plot', {skip:fs.existsSync(csv)?false:'Optional training CSV unavailable'}, () => {
  const rows = JSON.parse(execFileSync('python3',['-c',`
import csv, json, sys
with open(sys.argv[1]) as f:
    print(json.dumps([{k:r[k] for k in ('lon','lat','B03','B04','B08','B11','B12','SCL','scene_date','SI2','SI3','SI_SWIR','BI')}
                      for r in csv.DictReader(f)]))
`,csv],{maxBuffer:2000000}));
  for(const p of WahaModel.getFarms().flatMap(f=>f.plots)) {
    const r=rows.find(row=>Math.abs(row.lon-p.lon)<.0000051 && Math.abs(row.lat-p.lat)<.0000051);
    assert.ok(r,p.id);
    const bands=Object.fromEntries(['B03','B04','B08','B11','B12'].map(k=>[k,+r[k]]));
    const replay=WahaModel.predictObservation(p,{...sample,bands,scl:+r.SCL,captured:Date.parse(r.scene_date)});
    assert.ok(replay,p.id);
    for (const k of optical) {
      const value=replay.features[names.indexOf(k)];
      assert.ok(Math.abs(value-r[k]) < .0000011, p.id+' '+k);
    }
  }
});

test('only six current features change, including on interpolated GPS and tap results', () => {
  const catalog = WahaModel.getFarms()[0].plots[0];
  for(const p of [catalog,WahaModel.predictAtCoordinate(catalog.lat,catalog.lon),WahaModel.predictAtCoordinate(23.20,53.79)]) {
    const saved=p.features.slice();
    const result=WahaModel.predictObservation(p,sample);
    assert.deepEqual(p.features,saved);
    names.forEach((k,i)=>{
      if (!optical.includes(k)) assert.equal(result.features[i],saved[i],k);
    });
    assert.equal(result.features[names.indexOf('B03')],.1588);
    assert.equal(result.sceneDate,'2025-12-11');
    assert.deepEqual(result.prediction.probs,WahaModel.inferFeatures(result.features).probs);
  }
  assert.equal(WahaModel.predictObservation(WahaModel.predictAtCoordinate(0,0),sample),null);
  assert.equal(WahaModel.predictObservation(catalog,{...sample,scl:8}),null);
  assert.equal(WahaModel.predictObservation(catalog,{...sample,bands:{}}),null);
});

test('route late callbacks by location and retain the last observation on failures', () => {
  const [north,east]=WahaModel.getFarms()[0].plots;
  const key=Satellite.key(north);
  const original=east.sceneDate;
  const deliver=data=>Satellite.receive(key,JSON.stringify(data),[east,north]);
  const older={...sample,captured:sample.captured-86400000,scene:'older'};
  deliver({current:sample,previous:older,attempted:2,checked:2,status:'ready'});
  assert.equal(north.scene,'clear');
  assert.equal(east.sceneDate,original);
  assert.equal(north.previous.date,'2025-12-10');
  deliver({current:older,attempted:1,status:'ready'});
  assert.equal(north.scene,'clear');
  deliver({status:'error',attempted:3,checked:2});
  assert.equal(north.sync.status,'error');
  assert.equal(north.scene,'clear');
});

require(path.join(assets,'i18n.js'));
require(path.join(assets,'farm-area.js'));

test('a saved radius generates five distinct in-bounds points and restores the monitoring schedule', () => {
  for (const radius of [FarmArea.min,200,FarmArea.max]) {
    const boundary={lat:23.21892,lon:53.80025,radius};
    const farm=FarmArea.create(boundary);
    const points=farm.plots.map(Satellite.key);
    assert.equal(new Set(points).size,5);
    assert.equal(points[0],Satellite.key(boundary));
    for (const plot of farm.plots) {
      assert.ok(WahaModel.haversineMeters(boundary.lat,boundary.lon,plot.lat,plot.lon)<radius);
      assert.ok(plot.prediction.tierKey);
      for (const lang of ['ar','hi','en']) assert.ok(plot.name[lang].includes(String(plot.number)));
    }
    const saved=FarmArea.restore(JSON.stringify({boundary,name:'Farm 1',crop:'mixed',irrigation:'drip'}));
    assert.equal(saved.savedName,'Farm 1');
    let scheduled;
    WahaNative.monitorFarm=raw=>{scheduled=JSON.parse(raw);};
    Satellite.monitor(saved.plots);
    assert.deepEqual(scheduled,points);
    delete WahaNative.monitorFarm;
  }
});

test('unsupported and invalid farm boundaries cannot replace a saved area', () => {
  assert.equal(FarmArea.create({lat:0,lon:0,radius:200}),null);
  assert.equal(FarmArea.create({lat:23.2,lon:53.8,radius:-1}),null);
  assert.equal(FarmArea.restore('bad JSON'),null);
  assert.equal(FarmArea.restore('{}'),null);
});

test('a late cloud read restores a missing comparison without rolling back the local check', () => {
  const plot=WahaModel.predictAtCoordinate(23.20,53.79);
  const deliver=data=>Satellite.receive(Satellite.key(plot),JSON.stringify(data),[plot]);
  const prior={...sample,scene:'prior',captured:sample.captured-86400000};
  deliver({current:sample,attempted:3,status:'ready'});
  deliver({current:sample,previous:prior,attempted:2,status:'ready'});
  assert.equal(plot.previous.date,'2025-12-10');
  assert.equal(plot.sync.attempted,3);
  deliver({current:prior,attempted:4,status:'ready'});
  assert.equal(plot.scene,'clear');
  deliver({current:{...sample,scene:'newer',captured:sample.captured+86400000},attempted:5,status:'ready'});
  assert.equal(plot.previous.date,'2025-12-11');
});
