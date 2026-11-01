// Private bot configuration and delivery ledger never enter the public rates API.
const TG_SITE='https://rub-route-rates.boldmite258.chatgpt.site';
const TG_BOT='its_alrightbot';
const TG_CONFIG='private/telegram/config.json';
const tgJson=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const tgOwner=(request,env)=>!!env.OWNER_EMAIL&&request.headers.get('oai-authenticated-user-email')?.toLowerCase()===env.OWNER_EMAIL.toLowerCase();
const tgB64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const tgBytes=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
async function tgKey(env){if(!env.TELEGRAM_CONFIG_KEY)throw Error('Секрет сервера ещё не настроен');return crypto.subtle.importKey('raw',tgBytes(env.TELEGRAM_CONFIG_KEY),'AES-GCM',false,['encrypt','decrypt'])}
async function tgRead(env){const file=await env.BUCKET?.get(TG_CONFIG);if(!file)return null;const value=await file.json();return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:tgBytes(value.iv)},await tgKey(env),tgBytes(value.data))))}
async function tgWrite(env,value){const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},await tgKey(env),new TextEncoder().encode(JSON.stringify(value)));await env.BUCKET.put(TG_CONFIG,JSON.stringify({iv:tgB64(iv),data:tgB64(data)}))}
async function tgCall(token,method,body){
 let response;try{response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)})}catch{throw Error('Telegram не ответил; проверьте подключение позже')}
 let data;try{data=await response.json()}catch{throw Error('Telegram вернул неожиданный ответ')}
 if(!response.ok||!data.ok){const error=Error('Telegram отклонил запрос: проверьте токен, chat ID и запуск бота');error.retryable=response.status===429||response.status>=500;throw error}return data.result;
}
async function tgValidate(token){if(typeof token!=='string'||token.length>200||!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token))throw Error('Введите токен бота из BotFather');const me=await tgCall(token,'getMe',{});if(me.username?.toLowerCase()!==TG_BOT)throw Error('Это токен другого бота. Ожидается @'+TG_BOT)}
export async function telegramRoute(request,env){
 const path=new URL(request.url).pathname;
 if(!tgOwner(request,env)){
  if(path==='/telegram'&&request.method==='GET'&&!request.headers.get('oai-authenticated-user-email'))return Response.redirect(new URL('/signin-with-chatgpt?returnTo=%2Ftelegram',request.url).href,302);
  return tgJson({error:'Подключение доступно только владельцу сайта'},403);
 }
 if(path==='/telegram'&&request.method==='GET')return new Response(TG_PAGE,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}});
 if(path!=='/api/telegram')return tgJson({error:'Not found'},404);
 if(request.method==='GET'){try{const c=await tgRead(env);return tgJson({configured:!!c,enabled:c?.enabled??false,bot:TG_BOT,chatId:c?.chatId??null})}catch{return tgJson({error:'Настройки Telegram временно недоступны'},503)}}
 if(request.method!=='POST')return tgJson({error:'POST required'},405);
 if(request.headers.get('origin')!==new URL(request.url).origin)return tgJson({error:'Недопустимый источник запроса'},403);
 if(Number(request.headers.get('content-length')||0)>4000)return tgJson({error:'Too large'},413);
 try{
  if(!env.BUCKET||!env.TELEGRAM_CONFIG_KEY)throw Error('Защищённое хранилище ещё не настроено');
  const input=await request.json();
  if(input.action==='discover'){
   await tgValidate(input.token);if(!/^[a-f0-9]{32}$/.test(input.code))throw Error('Обновите страницу подключения');
   const webhook=await tgCall(input.token,'getWebhookInfo',{});if(webhook.url)throw Error('У бота уже подключён webhook. Введите свой chat ID вручную — существующее подключение не меняем.');
   const updates=await tgCall(input.token,'getUpdates',{limit:100,timeout:0});
   const match=updates.findLast(x=>x.message?.chat?.type==='private'&&x.message.text==='/start '+input.code);
   if(!match)throw Error('Откройте ссылку «Запустить бота» и нажмите Start, затем повторите поиск');
   return tgJson({chatId:String(match.message.chat.id)});
  }
  if(input.action==='disable'){const config=await tgRead(env);if(config)await tgWrite(env,{...config,enabled:false});return tgJson({ok:true,enabled:false})}
  if(input.action!=='save')throw Error('Неизвестная операция');
  const previous=await tgRead(env),token=input.token||previous?.token;await tgValidate(token);
  if(!/^\d{1,20}$/.test(String(input.chatId)))throw Error('Введите числовой ID личного чата');
  const chat=await tgCall(token,'getChat',{chat_id:String(input.chatId)});if(chat.type!=='private')throw Error('Подключите личный чат с ботом');
  // Explicit save sends an identifiable test, never a fabricated rate alert.
  await tgCall(token,'sendMessage',{chat_id:String(input.chatId),text:'✅ Курс · Telegram подключён\nЭто тест подключения. Буду присылать новые минимумы стоимости 1 USD, 1 UAH и 1 000 VND в рублях за 30/365 дней.\nUAH и VND: RUB → USD → валюта, без комиссий P2P.',reply_markup:{inline_keyboard:[[{text:'Открыть сайт и графики ↗',url:TG_SITE+'/#chart'}]]}});
  await tgWrite(env,{token,chatId:String(input.chatId),enabled:true,updatedAt:new Date().toISOString()});return tgJson({ok:true,enabled:true});
 }catch(e){return tgJson({error:e.message},400)}
}
const TG_PAGE=__TELEGRAM_PAGE__;
export async function notifyTelegram(data,env){
 if(!data.opportunities?.length||data.stale||data.refreshError||!env.TELEGRAM_CONFIG_KEY||!env.BUCKET)return;
 const config=await tgRead(env);if(!config?.enabled)return;
 const recipient=tgB64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(config.chatId))).replaceAll('/','_').replaceAll('+','-');
 for(const signal of data.opportunities){
  const key='private/telegram/delivery/'+recipient+'/'+data.sourceDate+'/'+signal.key+'.json';
  const file=await env.BUCKET.get(key),previous=file?await file.json():null;
  if(previous&&(previous.state!=='retry'||previous.attempts>=3||Date.now()-previous.at<3600000))continue;
  const claim={state:'pending',at:Date.now(),attempts:(previous?.attempts||0)+1};
  const claimed=await env.BUCKET.put(key,JSON.stringify(claim),{onlyIf:previous?{etagMatches:file.etag}:new Headers({'If-None-Match':'*'})});if(!claimed)continue;
  const n=(value,digits=4)=>value.toLocaleString('ru-RU',{maximumFractionDigits:digits});
  const route=signal.key==='rub'?'RUB → USD':signal.key==='rubuah'?'RUB → USD → UAH':'RUB → USD → VND';
  const text='🟢 Особенно выгодный курс\n'+route+'\n'+signal.label+' ≈ '+n(signal.price)+' ₽\nНовый минимум за '+signal.days+' дней'+(signal.count<signal.days?' (есть '+signal.count+' наблюдений)':'')+'.\nПредыдущий минимум: '+n(signal.previousBest)+' ₽\nДешевле на '+n(signal.improvementPercent,2)+'%\nДанные за '+data.sourceDate+' · '+data.source+'\n'+(signal.preliminary?'Предварительный сигнал по дневным данным.\n':'')+'Рыночный ориентир; комиссии и наценка P2P не включены.';
  try{
   await tgCall(config.token,'sendMessage',{chat_id:config.chatId,text,reply_markup:{inline_keyboard:[[{text:'Открыть график ↗',url:TG_SITE+'/?metric='+signal.key+'&days='+signal.days+'#chart'}]]}});
   await env.BUCKET.put(key,JSON.stringify({...claim,state:'sent',sentAt:new Date().toISOString()}));
  }catch(e){await env.BUCKET.put(key,JSON.stringify({...claim,state:e.retryable?'retry':'uncertain'}))}
 }
}
