import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';

test('Google redirects and the Firebase result iframe share the production origin',()=>{
  const local=new URL('../browser-config.json',import.meta.url);
  const {domain,firebase}=JSON.parse(readFileSync(existsSync(local)?local:new URL('../browser-config.example.json',import.meta.url),'utf8'));
  assert.equal(firebase.authDomain,domain);
  assert.notEqual(domain,firebase.projectId+'.firebaseapp.com');
});
