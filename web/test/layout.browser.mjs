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
  assert.equal(await page.locator('.farm-center .pin-caption').innerText(),'Farm center');
  const grip=await box('.radius-grip');
  await page.mouse.move(grip.x+22,grip.y+22);
  await page.mouse.down();
  await page.mouse.move(grip.x-16,grip.y+22,{steps:8});
  await page.mouse.up();
  const radius=Number(await page.locator('#radius').inputValue());
  assert.ok(radius<200 && radius>=50);
  assert.equal(await page.locator('#distance').innerText(),radius+' m');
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

test('personal scans show progress, a compact label and distinct medium and high flags',async t=>{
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
    await page.addInitScript(()=>{
      window.progress=[];
      new MutationObserver(changes=>{
        for(const {target} of changes) if(target.matches('.scan-track')) {
          window.progress.push(+target.getAttribute('aria-valuenow'));
          window.scanLabel=target.parentElement.querySelector('strong').textContent;
        }
      }).observe(document,{subtree:true,attributes:true,attributeFilter:['aria-valuenow']});
    });
    await page.goto('http://localhost/');
    await page.waitForSelector('.grid-summary .reload:enabled',{timeout:10000});
    const values=await page.evaluate(()=>window.progress);
    assert.equal(await page.evaluate(()=>window.scanLabel),'Detecting soil salinity');
    assert.ok(values.some(v=>v>0 && v<100) && values.includes(100));
    assert.equal(await page.locator('.scan-track').count(),0);
    assert.equal((await page.locator('.grid-summary').innerText()).replace(/\s+/g,' '),'5m resolution Refresh');
    assert.equal(await page.locator('.flag.high').count(),flags);
    assert.equal(await page.locator('.risk-layer').count(),1);
    assert.equal(await page.locator('.flag.low').count(),0);
    assert.equal(await page.locator('.flag.moderate').count(),1-flags);
    const saved=await page.evaluate(()=>localStorage.waha_personal_farm);
    await page.locator('#tiles').click({position:{x:120,y:125}});
    assert.equal(await page.locator('.spot-pin .pin-caption').innerText(),'Selected spot');
    assert.equal(await page.locator('.selection-text strong').innerText(),'Single spot');
    assert.equal(await page.locator('.grid-summary').count(),0);
    await page.locator('[data-action=returnFarm]').click();
    assert.equal(await page.locator('.selection-text strong').innerText(),'Farm area');
    assert.equal(await page.locator('.spot-pin').count(),0);
    assert.equal(await page.evaluate(()=>localStorage.waha_personal_farm),saved);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
