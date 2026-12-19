import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

test('the web layout adapts while the farm picker and map are open',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1440,height:900}});
  page.setDefaultTimeout(6000);
  const root=new URL('../.vercel/output/static/',import.meta.url);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='http://localhost') return route.abort();
    return route.fulfill({path:fileURLToPath(new URL(url.pathname.slice(1)||'index.html',root))});
  });
  await page.goto('http://localhost/');
  const box=selector=>page.locator(selector).boundingBox();
  const click=action=>page.locator('[data-action='+action+']').click();
  await page.locator('.language').waitFor();
  assert.ok((await box('.landscape')).width>540);
  for(const action of ['welcome','guidance','login','guest','chooseArea']) await click(action);
  const picker=await box('#farm-picker .frame');
  assert.ok(picker.width>700 && picker.height>550);
  assert.ok(picker.x+picker.width<=(await box('.radius-controls')).x);
  await page.setViewportSize({width:390,height:844});
  assert.ok((await box('.radius-controls')).y>(await box('#farm-picker .frame')).y);
  await page.locator('[data-picker=close]').click();
  await page.locator('.setup [type=submit]').click();
  assert.ok((await box('nav')).y>(await box('.farm .frame')).y);
  for(const width of [820,1440]){
    await page.setViewportSize({width,height:900});
    const map=await box('.farm .frame');
    assert.ok(map.width>width*0.45);
    assert.ok(map.x+map.width<=(await box('#details')).x);
    assert.ok((await box('nav')).y<map.y);
    assert.equal(await page.locator('main').evaluate(el=>el.scrollWidth-el.clientWidth),0);
  }
});

test('personal grids work offline and flag only connected high-risk areas',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const root=new URL('../.vercel/output/static/',import.meta.url);
  for(const [lat,lon,flags] of [[23.21892,53.80025,0],[23.08517,53.76817,1]]) {
    const page=await browser.newPage({reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.context().route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='http://localhost') return route.abort();
      return route.fulfill({path:fileURLToPath(new URL(url.pathname.slice(1)||'index.html',root))});
    });
    await page.addInitScript(boundary=>{
      Object.assign(localStorage,{waha_lang:'en',waha_setup_done:'1',waha_guest:'1',
        waha_farm_id:'personal',waha_personal_farm:JSON.stringify({boundary})});
    },{lat,lon,radius:50});
    await page.goto('http://localhost/');
    await page.waitForSelector('.grid-summary .reload:enabled',{timeout:10000});
    assert.match(await page.locator('.grid-summary').innerText(),/317 estimates · 0 from recent imagery · 317 from saved data/);
    assert.equal(await page.locator('.flag.high').count(),flags);
    assert.equal(await page.locator('.risk-layer').count(),flags);
    assert.equal(await page.locator('.flag.low,.flag.moderate').count(),0);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
