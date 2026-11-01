import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const source=await fs.readFile('dist/server/index.js','utf8');const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const storage=new Map();const env={OWNER_EMAIL:'owner@example.test',BUCKET:{get:async k=>storage.has(k)?{json:async()=>JSON.parse(storage.get(k))}:null,put:async(k,v)=>storage.set(k,v)}};
const api=async()=>await(await worker.fetch(new Request('https://example.test/api/rates'),env)).json();
let d=await api();assert(d.history.length>=660);assert.equal(d.source,'Currency API');
const now=new Date(),today=now.toISOString().slice(0,10),history=Array.from({length:365},(_,i)=>({date:new Date(Date.parse(today+'T00:00:00Z')-(365-i)*86400000).toISOString().slice(0,10),rub:100,vnd:25000,uah:40}));
const fixture={version:2,source:'Currency API',sourceDate:today,updatedAt:now.toISOString(),quoteTime:null,current:{rub:90,vnd:25000,uah:40},history};
storage.set('fx/latest.json',JSON.stringify(fixture));d=await api();
assert.equal(d.summary.rubuah.d30.best,2.5);assert.equal(d.summary.rubvnd.d365.best,4);assert.equal(d.summary.rubuah.d30.improvementPercent,10);
assert(d.opportunities.some(x=>x.key==='rubuah'&&x.days===365));assert(d.opportunities.some(x=>x.key==='rubvnd'&&x.days===365));
assert(d.opportunities.some(x=>x.key==='rub'&&x.label==='1 доллар'&&x.days===365));
assert.equal(d.summary.rub.d30.best,100);assert.equal(d.summary.rub.d30.improvementPercent,10);
storage.set('fx/latest.json',JSON.stringify({...fixture,updatedAt:new Date(Date.now()-3*86400000).toISOString()}));assert.equal((await api()).opportunities.length,0);
storage.set('fx/latest.json',JSON.stringify(fixture));
const payload={current:fixture.current,history,updatedAt:now.toISOString(),quoteTime:null};
const invoke=(headers,args)=>worker.fetch(new Request('https://example.test/mcp',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'sync_rates',arguments:args}})}),env);
assert((await(await invoke({},payload)).json()).result.isError);assert(!storage.has('rates/latest.json'));
assert((await(await invoke({'oai-authenticated-user-email':'owner@example.test'},{...payload,current:{...fixture.current,rub:0}})).json()).result.isError);
const ok=await(await invoke({'oai-authenticated-user-email':'owner@example.test'},payload)).json();assert(!ok.result.isError);assert(storage.has('rates/latest.json'));assert.equal((await api()).source,'Currency API');
// Automatic provider path: provider timestamps, cache and history persistence.
const realFetch=globalThis.fetch;let calls=0;
globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({date:today,usd:{rub:91,vnd:25100,uah:41}}),{status:200,headers:{'Content-Type':'application/json'}})};
env.AUTO_SOURCE_ENABLED='true';d=await api();assert.equal(d.current.rub,91);assert.equal(d.sourceDate,today);const after=calls;await api();assert.equal(calls,after);assert(storage.has('fx/latest.json'));
storage.set('fx/latest.json',JSON.stringify({...fixture,lastCheckedAt:null}));globalThis.fetch=async()=>{throw Error('offline')};d=await api();assert(d.refreshError);assert.equal(d.current.rub,90);
globalThis.fetch=realFetch;
assert.equal((await worker.fetch(new Request('https://example.test/widget.js'),env)).status,200);
const page=await(await worker.fetch(new Request('https://example.test/'),env)).text();assert(page.includes('id="opportunity"'));assert(!page.includes('spreadsheets/d/'));
assert(page.includes('id="usd"'));assert(page.includes('data-metric="rub"'));assert(page.includes("metric='rub'"));
console.log('Verified automatic fetch/cache/persistence/failure recovery, source separation, inverse rates, 30/365-day signals, stale suppression, owner-only legacy writer');

// Telegram: owner-only setup, CSRF, private encryption, correct cross-price alerts,
// conditional delivery claims, concurrent requests, equality and stale suppression.
const tgCalls=[];let tgVersion=0;
const tgStorage=new Map();
const tgEnv={OWNER_EMAIL:'owner@example.test',TELEGRAM_CONFIG_KEY:Buffer.alloc(32,7).toString('base64'),BUCKET:{
 get:async k=>{const v=tgStorage.get(k);return v?{etag:v.etag,json:async()=>JSON.parse(v.body)}:null},
 put:async(k,body,options)=>{const v=tgStorage.get(k),condition=options?.onlyIf;if(condition instanceof Headers&&condition.get('If-None-Match')==='*'&&v)return null;if(condition?.etagMatches&&condition.etagMatches!==v?.etag)return null;const value={etag:String(++tgVersion),body};tgStorage.set(k,value);return {etag:value.etag}}
}};
const token='123456789:abcdefghijklmnopqrstuvwxyzABCDEFG';
const owner={'oai-authenticated-user-email':'owner@example.test'};
const tgPost=(body,extra=owner,origin='https://example.test')=>worker.fetch(new Request('https://example.test/api/telegram',{method:'POST',headers:{'Content-Type':'application/json',origin,...extra},body:JSON.stringify(body)}),tgEnv);
globalThis.fetch=async(url,options)=>{const method=String(url).split('/').at(-1),body=JSON.parse(options.body);tgCalls.push({method,body});const result=method==='getMe'?{username:'its_alrightbot'}:method==='getChat'?{type:'private',id:1234}:method==='getWebhookInfo'?{url:''}:method==='getUpdates'?[{message:{chat:{type:'private',id:1234},text:'/start '+'a'.repeat(32)}}]:{message_id:99};return new Response(JSON.stringify({ok:true,result}),{headers:{'Content-Type':'application/json'}})};
assert.equal((await tgPost({action:'save',token,chatId:'1234'},{})).status,403);
assert.equal((await tgPost({action:'save',token,chatId:'1234'},owner,'https://evil.test')).status,403);assert.equal(tgCalls.length,0);
assert.equal((await worker.fetch(new Request('https://example.test/telegram'),tgEnv)).status,302);
assert.equal((await worker.fetch(new Request('https://example.test/telegram',{headers:{'oai-authenticated-user-email':'other@example.test'}}),tgEnv)).status,403);
assert.equal((await(await tgPost({action:'discover',token,code:'a'.repeat(32)})).json()).chatId,'1234');
assert.equal((await(await tgPost({action:'save',token,chatId:'1234'})).json()).ok,true);
assert(!tgStorage.get('private/telegram/config.json').body.includes(token));
const status=JSON.stringify(await(await worker.fetch(new Request('https://example.test/api/telegram',{headers:owner}),tgEnv)).json());assert(!status.includes(token));assert(status.includes('1234'));
const tgApi=async()=>await(await worker.fetch(new Request('https://example.test/api/rates'),tgEnv)).json();
tgStorage.set('fx/latest.json',{etag:'fixture',body:JSON.stringify(fixture)});
const beforeSend=tgCalls.filter(x=>x.method==='sendMessage').length;
const results=await Promise.all([tgApi(),tgApi()]);
const messages=tgCalls.filter(x=>x.method==='sendMessage').slice(beforeSend);assert.equal(messages.length,3);
const uahMessage=messages.find(x=>x.body.text.includes('RUB → USD → UAH'));assert(uahMessage.body.text.includes('1 гривна ≈ 2,25 ₽'));
const vndMessage=messages.find(x=>x.body.text.includes('RUB → USD → VND'));assert(vndMessage.body.text.includes('1 000 донгов ≈ 3,6 ₽'));
assert(uahMessage.body.reply_markup.inline_keyboard[0][0].url.includes('metric=rubuah&days=365#chart'));
assert(!JSON.stringify(results).includes(token));assert.equal(results[0].costs.rubPerUahViaUsd,2.25);assert.equal(results[0].costs.rubPer1000VndViaUsd,3.6);
await tgApi();assert.equal(tgCalls.filter(x=>x.method==='sendMessage').length,beforeSend+3);
tgStorage.set('fx/latest.json',{etag:'fixture',body:JSON.stringify({...fixture,current:{rub:100,vnd:25000,uah:40}})});assert.equal((await tgApi()).opportunities.length,0);
tgStorage.set('fx/latest.json',{etag:'fixture',body:JSON.stringify({...fixture,updatedAt:new Date(Date.now()-3*86400000).toISOString()})});assert.equal((await tgApi()).opportunities.length,0);
assert.equal((await(await tgPost({action:'disable'})).json()).enabled,false);
assert.equal((await worker.fetch(new Request('https://example.test/private/telegram/config.json'),tgEnv)).status,404);
globalThis.fetch=realFetch;
// Run the actual inline page logic and Scriptable code against the same fixture.
// Assertions cover rendered amounts and calculator outputs, not only helper math.
const vm=await import('node:vm');
const elements=new Map();const element=id=>{if(!elements.has(id))elements.set(id,{value:id==='foreign'?'1000':id==='currency'?'uah':'',innerHTML:'',textContent:'',dataset:{},classList:{add(){},remove(){},toggle(){}},closest(){return this},replaceChildren(){},append(){},scrollIntoView(){}});return elements.get(id)};
const pageContext={console,URLSearchParams,location:{search:'?metric=rubuah&days=365'},document:{getElementById:element,querySelectorAll:()=>[],createElement:()=>element('new')},fetch:async()=>new Response(JSON.stringify(results[0])),setInterval(){},Intl,Date,Number,Math};
vm.runInNewContext(page.match(/<script>([\s\S]*?)<\/script>/)[1],pageContext);
await new Promise(resolve=>setTimeout(resolve,30));
assert(element('uah').innerHTML.includes('2,25'));assert(element('vnd').innerHTML.includes('3,6'));assert(element('calcrub').textContent.includes('2 250'));assert.equal(element('metric').value,'rubuah');
const widgetText=await(await worker.fetch(new Request('https://example.test/widget.js'),env)).text(),rendered=[];
const stack=()=>({addText(text){rendered.push(text);return {}},addStack:()=>stack(),addSpacer(){},setPadding(){},centerAlignContent(){},layoutVertically(){}});
const widgetContext={FileManager:{local:()=>({joinPath:()=>'',cacheDirectory:()=>'',writeString(){}})},Request:class{async loadJSON(){return results[0]}},ListWidget:class{constructor(){return stack()}},Color:class{},Font:{boldSystemFont(){},systemFont(){}},DateFormatter:class{string(){return 'today'}},Script:{setWidget(){},complete(){}},config:{runsInWidget:true},Date,Number};
await vm.runInNewContext('(async()=>{'+widgetText+'})()',widgetContext);
assert(rendered.includes('2,25 ₽'));assert(rendered.includes('3,6 ₽'));assert(rendered.includes('1 гривна · через $'));assert(rendered.includes('1 000 донгов · через $'));
console.log('Verified Telegram auth/CSRF/encrypted config/deduplication, equality/stale suppression, deep links, and actual page/widget cross-price rendering');
