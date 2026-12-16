/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.MODEL_HUB.GPU_SESSION.CROSS_REPOSITORY
TAG: LEEWAY.DIRECTIVE061.SESSION_CONTRACT.INTEGRATION
WHO: ChatGPT outside engineering support; WHEN: 2026-12-16.
WHAT: execute actual pinned provider and consumer source together.
WHERE: original Model Hub review branch; GPU PR #37 exact revision.
HOW: synthetic signed qualification, in-process HTTP transport adapter and executor fixture.
WHY: verify the provider-issued session across real implementation boundaries.
AUTHORITY: test only, no actual model inference, independent Veritas or canonical receipt.
LICENSE: existing repository terms.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {createQualifiedGpuClient} from '../src/qualified-gpu-client.mjs';
const root=process.env.LEEWAY_TEST_GPU_ROOT;
if(!root)throw Error('PINNED_GPU_CHECKOUT_REQUIRED');
const load=path=>import(pathToFileURL(join(resolve(root),path)).href);
const {createLeeWayGpuInferenceProvider}=await load('sdk/inference-provider.mjs');
const {syntheticModelPlan}=await load('tests/fixtures/portable-model-plan.mjs');
const {canonicalGpuSigningBytes}=await load('sdk/signing-json.mjs');
const {inferenceHash,snapshotInferenceRequest}=await load('core/inference-contract.mjs');

async function fixture({cancelAt,controller}={}){
 const plan=syntheticModelPlan(),modelId='fixture-model',calls=[],executions=[];
 const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const body={serviceId:'leeway.gpu.service',deviceId:'diagnostic-device',platform:'LINUX',
 receiptId:'fixture-only',expiresAtMs:Date.now()+60000,models:[{modelId,modelSha256:plan.modelSha256,
 tokenizerSha256:plan.tokenizerSha256,implementationSha256:plan.implementationSha256,planSha256:await inferenceHash(plan)}]};
 const qualification={publicKeySpki:new Uint8Array(await crypto.subtle.exportKey('spki',pair.publicKey)),
 envelope:{schema:'leeway.gpu.provider-qualification.v1',body,signature:new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,canonicalGpuSigningBytes(body)))}};
 const provider=createLeeWayGpuInferenceProvider({models:[{modelId,plan}],platform:'linux',deviceId:'diagnostic-device',qualification,
 bindingProvider:{readiness:async()=>({state:'BOUND'}),forClient:async()=>({fixtureOnly:true})},
 deviceProvider:{getDevice:async()=>({fixtureOnly:true})},
 executeModel:async input=>{
   executions.push({sessionId:input.sessionId,requestId:input.requestId});
   const promptTokens=input.plan.inputTokens.length,hash=plan.modelSha256;
   const observed={execution:'LEEWAY_QUANTIZED_WGSL_GRAPH',externalModelEngine:false,cpuNeuralMath:false,
    outputIds:[plan.metadata['tokenizer.ggml.tokens'].indexOf('4')],
    modelGraphTimings:{schema:'leeway.gpu.model-graph-timings.v2',
    scope:'MODEL_GRAPH_AFTER_LOAD_EXCLUDES_AUTHORIZATION_POST_VERITAS_AND_CONTINUUM_COMMIT',
    modelLoadState:'COLD_LOAD',modelLoadMs:12,prefillMs:4,modelGraphFirstTokenReadyMs:4,
    clientTimeToFirstTokenMs:null,clientTimeToFirstTokenStatus:'NOT_MEASURED_NON_STREAMING_RESPONSE',
    decodeMs:0,decodeModelSteps:0,decodeVisibleTokens:0,decodeStopTokens:0,graphAfterLoadMs:5,
    modelLoadAndGraphMs:17,promptTokens,visibleOutputTokens:1,decodeTokensPerSecond:null,
    tokenTimings:Array.from({length:promptTokens},(_,position)=>({position,commands:8,elapsedMs:4}))},
    performanceTelemetry:{schema:'leeway.gpu.raw-performance-telemetry.v1',
    scope:'LEEWAY_OPERATOR_ALLOCATOR_AND_MODEL_GRAPH_COUNTERS_NOT_PHYSICAL_HARDWARE_COUNTERS_OR_FORMULA_MAPPING',
    modelWeightUploadBytes:4096,pagedEmbeddingUploadBytes:0,encodedDispatchCount:32,
    trackedBufferLiveBytes:8192,trackedBufferPeakBytes:12288,admittedBufferBudgetBytes:16384,
    kvCacheReservedBytes:2048,kvCacheCapacityTokens:128,kvCachePositionsProcessed:promptTokens}};
   const requestHash=await inferenceHash(snapshotInferenceRequest({type:'AI_INFERENCE',requestId:input.requestId,sessionId:input.sessionId,
    modelSha256:plan.modelSha256,tokenizerSha256:plan.tokenizerSha256,implementationSha256:plan.implementationSha256,
    contextLimit:input.plan.contextLimit,inputIds:input.plan.inputTokens,maxNewTokens:input.plan.maxNewTokens}));
   return {...observed,executionBinding:{requestId:input.requestId,sessionId:input.sessionId,requestHash,resultHash:await inferenceHash(observed),
    modelSha256:plan.modelSha256,tokenizerSha256:plan.tokenizerSha256,implementationSha256:plan.implementationSha256,
    ...Object.fromEntries(['formulaReceiptSha256','formulaReplaySha256','ldWmdReceiptSha256','continuumReceiptSha256',
     'postReceiptSha256','commitAttestationSha256','receiptLedgerReceiptSha256','learningLedgerReceiptSha256'].map(k=>[k,hash]))}};
 }});
 let clientId='fixture-client',tenantId='fixture-tenant',verificationCalls=0,issued;
 const client=createQualifiedGpuClient({endpoint:'https://gpu.example.invalid',
 authenticateGpuRequest:async({operation})=>{if(operation==='generate'&&cancelAt==='principal')controller.abort();return {clientId,tenantId,headers:{authorization:'Bearer fixture-only'}};},
 verifyGpuQualification:async({capabilities})=>{if(issued&&cancelAt==='qualification')controller.abort();return capabilities.receiptId==='fixture-only';},
 verifyGpuResult:async({request,result})=>{verificationCalls++;if(cancelAt==='verification')controller.abort();return request.sessionId===result.sessionId&&result.text==='4';},
 fetchImpl:async(url,req)=>{
   const path=new URL(url).pathname,body=req.body?JSON.parse(req.body):undefined,options={client:{clientId,tenantId},signal:req.signal};
   calls.push({path,body});
   try{
    if(path==='/v1/capabilities')return Response.json(await provider.capabilities());
    if(path==='/v1/models/activate'){issued=await provider.activateModel(body,options);return Response.json(issued);}
    if(path==='/v1/generate'){const result=await provider.generate(body,options);if(cancelAt==='transport')controller.abort();return Response.json(result);}
    throw Error('UNEXPECTED_ROUTE');
   }catch(e){return Response.json({error:e.code||e.message},{status:409});}
 }});
 return {provider,client,calls,executions,issued:()=>issued,verificationCalls:()=>verificationCalls,setClient:v=>{clientId=v;},setTenant:v=>{tenantId=v;}};
}
test('actual pinned GPU provider and original Model Hub consumer agree on issued session and synthetic response',async t=>{
 const f=await fixture(),a=await f.client.activateModel({modelId:'fixture-model'});
 assert.equal(a.sessionId,f.issued().sessionId);
 const answer=await f.client.generate({modelId:'fixture-model',prompt:'a',requestId:'fixture-request',sessionId:a.sessionId,maxNewTokens:1},{expectedClientId:a.clientId,expectedTenantId:a.tenantId});
 assert.equal(answer.text,'4');assert.equal(answer.sessionId,a.sessionId);
 assert.equal(f.executions[0].sessionId,a.sessionId);assert.equal(f.verificationCalls(),1);
 t.diagnostic('Actual provider and consumer source executed; executor and verification receipts SYNTHETIC_FIXTURES_ONLY.');
});
test('invented or stale session never reaches the original executor boundary',async()=>{
 const f=await fixture(),a=await f.client.activateModel({modelId:'fixture-model'});
 await assert.rejects(f.client.generate({modelId:'fixture-model',prompt:'a',sessionId:'invented-id',maxNewTokens:1},{expectedClientId:a.clientId,expectedTenantId:a.tenantId}),/GPU_UPSTREAM_HTTP_409/);
 const b=await f.client.activateModel({modelId:'fixture-model'});assert.notEqual(a.sessionId,b.sessionId);
 await assert.rejects(f.client.generate({modelId:'fixture-model',prompt:'a',sessionId:a.sessionId,maxNewTokens:1},{expectedClientId:a.clientId,expectedTenantId:a.tenantId}),/GPU_UPSTREAM_HTTP_409/);
 assert.equal(f.executions.length,0);assert.equal(f.verificationCalls(),0);
});
test('changed authenticated client is rejected before transport generation',async()=>{
 const f=await fixture(),a=await f.client.activateModel({modelId:'fixture-model'});
 f.setClient('different-client');
 await assert.rejects(f.client.generate({modelId:'fixture-model',prompt:'a',sessionId:a.sessionId,maxNewTokens:1},{expectedClientId:a.clientId,expectedTenantId:a.tenantId}),/GPU_AUTHENTICATED_CLIENT_CHANGED/);
 assert.equal(f.calls.filter(x=>x.path==='/v1/generate').length,0);assert.equal(f.executions.length,0);
});

test('changed authenticated tenant is rejected before transport generation',async()=>{
 const f=await fixture(),a=await f.client.activateModel({modelId:'fixture-model'});
 f.setTenant('different-tenant');
 await assert.rejects(f.client.generate({modelId:'fixture-model',prompt:'a',sessionId:a.sessionId,maxNewTokens:1},{expectedClientId:a.clientId,expectedTenantId:a.tenantId}),/GPU_AUTHENTICATED_TENANT_CHANGED/);
 assert.equal(f.calls.filter(x=>x.path==='/v1/generate').length,0);assert.equal(f.executions.length,0);
});

// Actual original transport, not a newly invented network route.
const bridgeRoot=process.env.LEEWAY_TEST_BRIDGE_ROOT;
if(!bridgeRoot)throw Error('PINNED_BRIDGE_CHECKOUT_REQUIRED');
const {createInferenceRoutes}=await import(pathToFileURL(join(resolve(bridgeRoot),'packages/leeway-gpu-service/inference-routes.mjs')).href);
async function bridgeFixture(t){
 const f=await fixture(),observed=[];
 const proxy={
   capabilities:f.provider.capabilities,
   activateModel:(value,context)=>{observed.push({operation:'activate',principal:context.client});return f.provider.activateModel(value,context);},
   generate:(value,context)=>{observed.push({operation:'generate',principal:context.client});return f.provider.generate(value,context);}
 };
 const routes=createInferenceRoutes({provider:proxy,enabled:()=>true,
   authenticateClient:async({request})=>request.headers.authorization==='Bearer bridge-fixture-only'?{clientId:'fixture-client',tenantId:'fixture-tenant'}:null,
   reply:(res,status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));}});
 const server=http.createServer(async(req,res)=>{
   try{if(!await routes.handle(req,res,new URL(req.url,'http://'+req.headers.host),req.headers.host)){res.writeHead(404);res.end();}}
   catch{res.writeHead(500);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const endpoint='http://127.0.0.1:'+server.address().port;
 const client=createQualifiedGpuClient({endpoint,
   authenticateGpuRequest:async()=>({clientId:'fixture-client',tenantId:'fixture-tenant',headers:{authorization:'Bearer bridge-fixture-only'}}),
   verifyGpuQualification:async({capabilities})=>capabilities.receiptId==='fixture-only',
   verifyGpuResult:async()=>{throw Error('MUST_NOT_REACH_VERIFIER');}});
 const post=(path,value)=>fetch(endpoint+path,{method:'POST',headers:{authorization:'Bearer bridge-fixture-only','content-type':'application/json'},body:JSON.stringify(value)});
 return {...f,observed,client,post};
}
test('current original Bridge drops authenticated tenant and strict GPU refuses activation through actual Hub HTTP consumer',async t=>{
 const f=await bridgeFixture(t);
 await assert.rejects(f.client.activateModel({modelId:'fixture-model'}),/GPU_UPSTREAM_HTTP_503/);
 assert.equal(f.observed.length,1);
 assert.deepEqual(f.observed[0].principal,{clientId:'fixture-client'});
 assert.equal(f.executions.length,0);
 const response=await f.post('/v1/models/activate',{modelId:'fixture-model'});
 assert.equal(response.status,503);
 assert.equal((await response.json()).code,'GPU_PROVIDER_AUTHENTICATED_TENANT_REQUIRED');
 t.diagnostic('KNOWN_TRANSPORT_GAP_REPRODUCED: authenticated tenant discarded; activation denied; zero execution. This diagnostic PASS is NOT transport readiness.');
});
test('original Bridge rejects caller tenant override and has no team activation transport',async t=>{
 const f=await bridgeFixture(t);
 const override=await f.post('/v1/models/activate',{modelId:'fixture-model',tenantId:'fixture-tenant'});
 assert.equal(override.status,400);
 const team=await f.post('/v1/models/activate-team',{modelIds:['fixture-model'],parentTurnId:'fixture-turn'});
 assert.equal(team.status,404);
 const generate=await f.post('/v1/generate',{modelId:'fixture-model',prompt:'a',sessionId:'fixture-session',parentTurnId:'fixture-turn'});
 assert.equal(generate.status,400);
 assert.equal(f.observed.length,0);assert.equal(f.executions.length,0);
 t.diagnostic('KNOWN_TEAM_TRANSPORT_GAP_REPRODUCED: team activation route absent, parentTurnId rejected; no bypass.');
});

test('Robert peer regression: cancellation before dispatch or after synthetic execution withholds response',async t=>{
 for(const stage of ['already','principal','qualification','transport','verification']){
   const controller=new AbortController(),f=await fixture({cancelAt:stage,controller});
   const a=await f.client.activateModel({modelId:'fixture-model'});
   if(stage==='already')controller.abort();
   await assert.rejects(f.client.generate({modelId:'fixture-model',prompt:'a',sessionId:a.sessionId,maxNewTokens:1},
      {expectedClientId:a.clientId,expectedTenantId:a.tenantId,signal:controller.signal}),/GPU_REQUEST_CANCELLED/);
   const expected=['transport','verification'].includes(stage)?1:0;
   assert.equal(f.executions.length,expected,stage);
   assert.equal(f.calls.filter(x=>x.path==='/v1/generate').length,expected,stage);
   t.diagnostic(stage+': executor invocations='+expected+'; no response released; remote effect cessation NOT PROVEN');
 }
});
