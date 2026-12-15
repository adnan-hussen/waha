import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authFailure} from '../src/auth-errors.mjs';

test('an incomplete Google redirect offers a retry in each language',()=>{
  for(const lang of ['en','ar','hi']) {
    const failure=authFailure('auth/redirect-cancelled-by-user',lang,true);
    assert.match(failure.error,/Google/);
    assert.notEqual(failure.error,authFailure('auth/web-storage-unsupported',lang,true).error);
  }
});
test('a Google credential failure does not ask for a password',()=>{
  assert.doesNotMatch(authFailure('auth/invalid-credential','en',true).error,/password/);
  assert.match(authFailure('auth/invalid-credential','en').error,/password/);
});
