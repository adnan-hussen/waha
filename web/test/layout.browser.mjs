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
