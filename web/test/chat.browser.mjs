import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';

test('a new image during a question preserves the chat and updates the next prompt',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const assets=new URL('../../waha/app/src/main/assets/',import.meta.url);
  const files=['xgb_model.json','al_dhafra_farms.json','al_dhafra_polygons.json'];
  const data=Object.fromEntries(files.map(f=>[f,readFileSync(new URL(f,assets),'utf8')]));
  await page.route('https://**/*',route=>route.abort());
  await page.addInitScript(data=>{
    window.WahaNative={
      readAsset:file=>data[file],
      getGeminiKeyStatus:()=>'{"configured":true}',
      askGemini:(id,raw)=>{window.request={id,...JSON.parse(raw)};},
      monitorFarm:raw=>{window.keys=JSON.parse(raw);},
      refreshSatellite(){},
      cachedSatellite:()=>'{}'
    };
  },data);
  await page.goto(new URL('index.html',assets).href);
  for(const action of ['welcome','guidance','login','guest']) {
    await page.locator('[data-action='+action+']').click();
  }
  await page.locator('.setup [type=submit]').click();
  await page.locator('nav [data-action=chat]').click();
  const ask=async()=>{
    await page.fill('.composer input','What should I check?');
    await page.locator('.composer [type=submit]').click();
  };
  await ask();
  await page.evaluate(()=>{
    const current={scene:'new',scl:4,captured:Date.parse('2025-12-11T07:03:09Z'),
      bands:{B03:.1588,B04:.2055,B08:.3923,B11:.4126,B12:.3733}};
    window.onSatellite(keys[0],JSON.stringify({current,attempted:Date.now(),status:'ready'}));
    window.onNativeGeminiText(JSON.stringify({requestId:request.id,ok:true,text:'Hello, friend! Check the soil.'}));
  });
  assert.equal(await page.locator('.question').count(),1);
  assert.equal(await page.locator('article p').textContent(),'Check the soil.');
  await ask();
  assert.match(await page.evaluate(()=>window.request.prompt),/Image date: 2025-12-11/);
  await page.evaluate(()=>window.onNativeGeminiText(JSON.stringify({requestId:request.id,ok:false})));
  assert.equal(await page.locator('.chat-error').count(),1);
  assert.equal(await page.locator('article').count(),1);
});
