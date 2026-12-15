const { test }=require('node:test');
const assert=require('node:assert/strict');
const host=process.env.FIRESTORE_EMULATOR_HOST;
if(!host?.startsWith('127.0.0.1:')) throw Error('Local Firestore emulator required');
const root='http://'+host+'/v1/projects/demo-waha/databases/(default)/documents';
function token(user,provider) {
  const encode=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now=Math.floor(Date.now()/1000);
  return encode({alg:'none'})+'.'+encode({iss:'https://securetoken.google.com/demo-waha',aud:'demo-waha',auth_time:now,iat:now,
    exp:now+3600,user_id:user,sub:user,firebase:{sign_in_provider:provider}})+'.';
}
async function request(user,doc,fields,provider='password') {
  const options={headers:{'Content-Type':'application/json'}};
  if(user) options.headers.authorization='Bearer '+token(user,provider);
  if(fields) {
    options.method='POST';
    options.body=JSON.stringify({writes:[{update:{name:'projects/demo-waha/databases/(default)/documents/'+doc,fields},
      updateTransforms:[{fieldPath:'updated',setToServerValue:'REQUEST_TIME'}]}]});
  }
  const res=await fetch(root+(fields?':commit':'/'+doc),options);
  return res.status;
}
const str=stringValue=>({stringValue});
const farm='users/alex/farms/current';
const scene='users/alex/observations/53.80000,23.22000';
const data={version:{integerValue:1},farmId:str('personal'),name:str('Test'),crop:str('Dates'),irrigation:str('Drip'),
  personal:{mapValue:{fields:{name:str('Test'),crop:str('Dates'),irrigation:str('Drip'),lat:{doubleValue:23.22},
    lon:{doubleValue:53.8},radius:{integerValue:200}}}}};
test('owners can restore, other users and unauthenticated clients cannot read or overwrite',async()=>{
  for(const [doc,fields] of [[farm,data],[scene,{scenes:str('{}')}]]) {
    assert.equal(await request('alex',doc,fields),200);
    assert.equal(await request('alex',doc),200);
    for(const other of ['sam',null]){
      assert.equal(await request(other,doc),403);
      assert.equal(await request(other,doc,fields),403);
    }
    assert.equal(await request('alex',doc,fields,'anonymous'),403);
    assert.equal(await request('alex',doc,{...fields,unexpected:str('extra')}),403);
  }
});
test('invalid farm references and out-of-range coordinates are denied',async()=>{
  assert.equal(await request('alex',farm,{...data,personal:{nullValue:null}}),403);
  assert.equal(await request('alex',farm,{...data,farmId:str('ghayathi_belt'),personal:{nullValue:null}}),200);
  const invalid=structuredClone(data);
  invalid.personal.mapValue.fields.lat.doubleValue=0;
  assert.equal(await request('alex',farm,invalid),403);
});
