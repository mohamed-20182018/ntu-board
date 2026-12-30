/* Messages between students and business owners.
   Reads API.threads / API.thread / API.newMessages / API.unread, writes API.sendMessage / openThread / markRead / completeAppointment / report.
   New messages arrive by polling every API.pollMs. To use WebSocket or SSE instead, replace pollTick() only. */
/* Messages has its own page (messages.html). On other pages the Messages link just navigates there. */
const mpage=$('msheet');
const mov={hidden:true};   /* kept so other screens' "is messages open?" checks still work */

/* mode 's' = I am the student (client). mode 'b' = I run the business. */
const M={readAt:null,typing:false,lastTyped:0,feeForm:false,draft:'',cl:false,mode:'s',th:[],cur:null,curT:null,msgs:[],owns:[],own:null,loading:false,err:'',sig:'',unread:0,seq:0,opener:null,tmp:0};
const asOf=()=>M.mode==='s'?'client':'business';
const meFrom=()=>M.mode==='s'?'client':'business';

function refreshBadgeCount(n){
  M.unread=USER?n:0;
  const b=$('msg-badge');b.hidden=!M.unread;b.textContent=M.unread;
  $('open-msg').setAttribute('aria-label','Messages'+(M.unread?`, ${M.unread} unread`:''));
}
/* Admins: how many things are waiting (listings and changes to approve + reports), as a number on the Admin tab,
   plus a pop-up when there is something new. Closing it keeps it closed until the number goes up. */
function adminBadge(a){
  const n=a?a.listings+(a.edits||0)+a.reports:0,b=$('admin-badge'),tab=$('open-admin');
  b.hidden=!n;b.textContent=n>99?'99+':n||'';
  if(n)tab.setAttribute('aria-label',`Admin, ${n} waiting`);else tab.removeAttribute('aria-label');
  /* the browser tab too: "(2) Discover | the Board" */
  const title=document.title.replace(/^\(\d+\+?\) /,''),want=(n?`(${b.textContent}) `:'')+title;if(document.title!==want)document.title=want;
  let seen=0;try{seen=+sessionStorage.getItem('board.admseen')||0}catch(_){}
  const keep=v=>{try{sessionStorage.setItem('board.admseen',v)}catch(_){}};
  let p=$('adm-pop');
  if(!n||document.body.dataset.page==='admin'){keep(n);if(p)p.remove();return}
  if(n<seen)keep(n);
  if(n<=seen&&!p)return;
  if(!p){
    p=document.createElement('div');p.id='adm-pop';p.setAttribute('role','status');document.body.appendChild(p);
    p.addEventListener('click',e=>{if(e.target.closest('button')){keep(p.dataset.n);p.remove()}});
  }
  if(p.dataset.n===String(n))return;
  p.dataset.n=n;
  const parts=[a.listings&&`${a.listings} listing${a.listings>1?'s':''} to approve`,a.edits&&`${a.edits} change${a.edits>1?'s':''} to approve`,a.reports&&`${a.reports} report${a.reports>1?'s':''} to read`].filter(Boolean);
  p.innerHTML=`<div><b>${parts.join(', ')}</b><a href="admin.html">Open Admin</a></div><button type="button" aria-label="Close">${X_ICON}</button>`;
}
async function refreshBadge(){
  if(!USER){refreshBadgeCount(0);adminBadge(null);return}
  try{const r=await API.unread();refreshBadgeCount(r.count);adminBadge(r.admin)}catch(_){}
}
function closeMsgIfOpen(){M.owns=[];M.own=null;M.th=[];M.cur=null;M.curT=null;M.msgs=[];refreshBadgeCount(0);if(mpage)drawSignedOut()}

const sigOf=()=>JSON.stringify([M.mode,M.cur,M.loading,M.cl,M.err,M.th.map(t=>[t.id,t.unread,t.lastMessage&&t.lastMessage.id]),M.msgs.map(m=>m.id+(m.sending?'~':'')),M.curT&&M.curT.appointmentCompleted,M.feeForm,M.readAt,M.typing,M.curT&&(M.curT.lateFees||[]).map(f=>f.status)]);
const other=t=>M.mode==='s'?{name:t.listingName,cat:t.listingCat,avatar:t.listingAvatar}:{name:t.clientName,cat:'Other',avatar:t.clientAvatar};

function drawMsg(force){
  const sig=sigOf();if(!force&&sig===M.sig)return;M.sig=sig;
  const sh=$('msheet'),keep=$('m-in')?$('m-in').value:'',hadFocus=document.activeElement&&document.activeElement.id==='m-in';
  const cur=M.curT;
  sh.classList.toggle('chatting',!!M.cur);
  const me=meFrom();
  let threads;
  if(M.loading&&!M.th.length)threads='<div class="mths" aria-hidden="true"><div class="sk" style="height:56px;margin:8px 0"></div><div class="sk" style="height:56px;margin:8px 0"></div></div>';
  else if(M.err&&!M.th.length)threads=`<div class="mths"><p class="mempty" role="alert">${esc(M.err)}</p><button class="btn dark sm" type="button" id="m-retry">Try again</button></div>`;
  else threads=`<div class="mths">${M.th.length?M.th.map(t=>{const o=other(t),l=t.lastMessage;return `<button class="mth" type="button" data-th="${esc(t.id)}" aria-current="${t.id===M.cur}"><span>${avatar({name:o.name,cat:o.cat,avatar:o.avatar},40)}</span><span class="mt"><b>${esc(o.name)}</b><small>${l?esc((l.from===me?'You: ':'')+l.text):'No messages yet'}</small></span>${t.unread?`<i class="udot" aria-label="${t.unread} unread"></i>`:''}</button>`}).join(''):(M.mode==='b'&&!M.owns.length?'<p class="mempty">You don’t have a listing yet. List your business and customer messages will appear here.</p>':'<p class="mempty">No conversations yet. Open a business and press Message.</p>')}</div>`;
  const listHTML=`<div class="mlist"><div class="mhead"><h1 id="m-title" tabindex="-1">Messages</h1></div>
    ${USER&&USER.type==='business'?`<div class="mtog" role="group" aria-label="Inbox"><button type="button" data-mode="b" aria-pressed="${M.mode==='b'}">Customers</button><button type="button" data-mode="s" aria-pressed="${M.mode==='s'}">My enquiries</button></div>`:''}
    ${M.mode==='b'&&M.owns.length>1?`<div class="f" style="margin:10px 0 0"><label for="m-own">Listing</label><select id="m-own">${M.owns.map(x=>`<option value="${esc(x.id)}" ${x.id===M.own?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div>`:''}
    ${threads}</div>`;
  let chat;
  if(!cur)chat='<div class="mchat"><div class="mnone">Pick a conversation, or open a business and press Message to start one.</div></div>';
  else{
    const o=other(cur);
    const sub=M.mode==='s'
      ?`<small>${esc(cur.listingSub||cur.listingCat)}</small><span class="mstats">${cur.listingReviewCount&&cur.listingRating!=null?`${stars(cur.listingRating,12)}<span>${cur.listingRating.toFixed(1)} (${cur.listingReviewCount})</span>`:'<span>No reviews yet</span>'}${replyLine(cur.avgResponseSeconds)}</span>`
      :`<small>Customer${cur.appointmentCompleted?' · appointment complete':''} · ${cur.clientLateFeeDefaults?`<span class="chip fee-unpaid">${cur.clientLateFeeDefaults} late fee ${cur.clientLateFeeDefaults===1?'default':'defaults'}</span>`:'no late fee defaults'}</small>`;
    chat=`<div class="mchat"><div class="mchead rich"><button class="x mback" id="m-back" type="button" aria-label="Back to conversations">&#8249;</button>${avatar({name:o.name,cat:o.cat,avatar:o.avatar},M.mode==='s'?52:40)}<div class="mwho"><b>${M.mode==='b'?`<a href="profile.html?u=${esc(cur.clientId)}">${esc(o.name)}</a>`:esc(o.name)}</b>${sub}</div>
      ${M.mode==='s'?`<button class="btn sm ghost" type="button" id="m-prof">Profile</button>`:`<button class="btn sm ghost" type="button" id="m-fee" aria-expanded="${M.feeForm}">Add late fee</button><button class="btn sm" type="button" id="m-done" ${cur.appointmentCompleted?'disabled':''}>${cur.appointmentCompleted?'Appointment complete':'Mark appointment complete'}</button>`}
      <button class="link" type="button" id="m-rep">Report</button></div>
      ${M.mode==='b'&&M.feeForm?`<form class="feeform" id="m-feeform"><label class="fsel"><span>Late fee</span><select id="fee-amt">${[5,10,15,20].map(a=>`<option value="${a}">£${a}</option>`).join('')}</select></label><label class="fsel"><span>Minutes late</span><input type="number" id="fee-min" min="1" max="180" inputmode="numeric" placeholder="e.g. 15"></label><button class="btn pink sm" type="submit">Add</button><button class="link" type="button" id="fee-cancel">Cancel</button></form>`:''}
      <div class="mmsgs" id="m-log" role="log" aria-live="polite" aria-label="Conversation with ${esc(o.name)}">${M.cl?'<div class="sk" style="height:40px;width:60%;margin:8px 0" aria-hidden="true"></div><div class="sk" style="height:40px;width:45%;margin:8px 0 8px auto" aria-hidden="true"></div>':M.msgs.length?M.msgs.map(m=>m.from==='system'?sysMsgHTML(m):`<div class="mb ${m.from===me?'me':'them'}${m.sending?' sending':''}"><span>${esc(m.text)}</span><small>${m.sending?'Sending…':esc(msgTime(m.createdAt))}${m.auto?' · Demo reply':''}${m.from===me&&!m.sending?tickHTML(m):''}</small></div>`).join('')+(M.typing?`<div class="mb them mtyping"><span><i></i><i></i><i></i></span><small>${esc(other(cur).name.split(' ')[0])} is typing…</small></div>`:''):'<div class="msys">Say hello. Ask about prices, availability or booking.</div>'}</div>
      ${M.mode==='s'?`<div class="mq">${['Are you free this week?','What is your price for this?','Can I reschedule?'].map(x=>`<button type="button" class="chipbtn" data-q="${esc(x)}">${esc(x)}</button>`).join('')}</div>`:''}
      <form class="mform" id="m-form"><label class="sr" for="m-in">Message</label><input type="text" id="m-in" maxlength="500" autocomplete="off" placeholder="Write a message"><button class="btn pink" type="submit">Send</button></form>
      <p class="hint mnote">Keep chats on the Board. Never share card or bank details.${API.isMock?' Demo: messages stay in this browser.':''}</p></div>`;
  }
  const atBottom=(()=>{const l=$('m-log');return !l||l.scrollHeight-l.scrollTop-l.clientHeight<60})();
  const prevTop=$('m-log')?$('m-log').scrollTop:0;
  sh.innerHTML=`<div class="mgrid">${listHTML}${chat}</div>`;
  const mi=$('m-in');if(mi){mi.value=keep||M.draft;M.draft='';if(hadFocus)mi.focus()}
  const lg=$('m-log');if(lg)lg.scrollTop=atBottom?lg.scrollHeight:prevTop;
  const rt=$('m-retry');if(rt)rt.addEventListener('click',()=>loadThreads());
}

/* Read receipts: one tick in a pink circle = sent, two ticks = read. */
const TICK1='<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>';
const TICK2='<svg width="11" height="9" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 6.3l2.4 2.4 4.6-5"/><path d="M6.5 8.4l.3.3 4.6-5"/></svg>';
function tickHTML(m){
  const read=M.readAt&&Date.parse(M.readAt)>=Date.parse(m.createdAt);
  return read?`<span class="rc read" title="Read" aria-label="Read">${TICK2}</span>`:`<span class="rc" title="Sent" aria-label="Sent">${TICK1}</span>`;
}
const setReceipts=x=>{if(!x)return;if(x.otherReadAt!==undefined)M.readAt=x.otherReadAt||null;if(x.otherTyping!==undefined)M.typing=!!x.otherTyping};

/* System notices. Late fee notices show their status, and the business can mark them paid or waived. */
function sysMsgHTML(m){
  const f=m.lateFeeId&&M.curT&&(M.curT.lateFees||[]).find(x=>x.id===m.lateFeeId);
  if(!f)return `<div class="msys">${esc(m.text)}</div>`;
  return `<div class="msys fee">${esc(m.text)} <span class="chip fee-${f.status}">${f.status==='unpaid'?'Unpaid':f.status==='paid'?'Paid':'Waived'}</span>${M.mode==='b'&&f.status==='unpaid'?` <button class="link" type="button" data-fee="${esc(f.id)}" data-st="paid">Mark paid</button> <button class="link" type="button" data-fee="${esc(f.id)}" data-st="waived">Waive</button>`:''}</div>`;
}
async function reloadChat(id){try{const r=await API.thread(id,asOf());if(M.cur===id){M.curT=r.thread;M.msgs=r.messages;setReceipts(r.thread)}}catch(e){say(errMsg(e))}drawMsg(true)}

/* ---------- data ---------- */
async function loadOwns(){
  if(M.owns.length)return;
  try{M.owns=await API.myListings()}catch(_){M.owns=[]}
  if(!M.own||!M.owns.some(x=>x.id===M.own))M.own=M.owns[0]?M.owns[0].id:null;
}
async function loadThreads(){
  const seq=++M.seq;M.loading=true;M.err='';if(!M.cur)M.cl=false;drawMsg();
  try{
    if(M.mode==='b'){await loadOwns();if(seq!==M.seq)return}
    const list=M.mode==='s'?await API.threads('client'):(M.own?await API.threads('business',M.own):[]);
    if(seq!==M.seq)return;
    M.th=list;
    if(M.cur&&!list.some(t=>t.id===M.cur)){M.cur=null;M.curT=null;M.msgs=[]}
  }catch(e){if(seq!==M.seq)return;M.err=errMsg(e)}
  M.loading=false;drawMsg();
}
async function loadChat(id){
  const seq=++M.seq;M.cur=id;M.curT=M.th.find(t=>t.id===id)||M.curT;M.msgs=[];M.cl=true;M.readAt=null;M.typing=false;drawMsg();
  try{
    const r=await API.thread(id,asOf());
    if(seq!==M.seq||M.cur!==id)return;
    M.curT=r.thread;M.msgs=r.messages;setReceipts(r.thread);
    if(r.thread.unread){API.markRead(id,asOf()).catch(()=>{});const t=M.th.find(x=>x.id===id);if(t)t.unread=0;M.curT.unread=0;refreshBadge()}
  }catch(e){if(seq===M.seq){say(errMsg(e));M.cur=null;M.curT=null}}
  if(seq===M.seq)M.cl=false;
  drawMsg();
  const mi=$('m-in');if(mi)mi.focus();
}
/* Called every API.pollMs. Cheap when nothing changed. */
async function pollTick(){
  if(!USER||document.hidden)return;
  if(!mpage){refreshBadge();return}
  try{
    const mode=M.mode,own=M.own,cur=M.cur;
    const list=mode==='s'?await API.threads('client'):(own?await API.threads('business',own):[]);
    if(mode!==M.mode||own!==M.own)return;
    M.th=list;
    if(cur&&M.cur===cur){const t=M.th.find(x=>x.id===cur);if(t){t.unread=0;M.curT=Object.assign({},t,{unread:0,otherReadAt:M.readAt,otherTyping:M.typing})}}
    drawMsg();refreshBadge();
  }catch(_){}
}
/* The open chat is checked more often (every 2 seconds) so new messages, read receipts and "typing…" feel live. */
let chatBusy=false;
async function chatTick(){
  if(!USER||document.hidden||!mpage||!M.cur||M.cl||chatBusy)return;
  const cur=M.cur,as=asOf();chatBusy=true;
  try{
    const lastReal=[...M.msgs].reverse().find(m=>!m.sending);
    const r=await API.chatPoll(cur,lastReal?lastReal.id:null,as);
    if(M.cur!==cur)return;
    setReceipts(r);
    const have=new Set(M.msgs.map(m=>m.id)),add=(r.items||[]).filter(m=>!have.has(m.id));
    if(add.length){
      M.msgs=M.msgs.concat(add);
      /* you're looking at the chat, so new messages from the other side count as read */
      if(add.some(m=>m.from!==meFrom())){API.markRead(cur,as).catch(()=>{});const t=M.th.find(x=>x.id===cur);if(t){t.unread=0;t.lastMessage=add[add.length-1]}}
    }
    drawMsg();
  }catch(_){}finally{chatBusy=false}
}

/* ---------- page start-up and navigation ---------- */
const msgUrl=(t,as,l)=>'messages.html'+(t?'?'+new URLSearchParams(Object.assign({t},as?{as}:{},l?{l}:{})).toString():'');
function drawSignedOut(){
  mpage.classList.remove('chatting');
  mpage.innerHTML=`<div class="mempty-page"><h1>Messages</h1><p>Log in to see your conversations with businesses, or your customer messages if you run one.</p><button class="btn pink" type="button" data-auth-page>Log in or sign up</button></div>`;
}
/* Called by main.js once the session is known. Reads ?t=thread&as=b|s&l=listing from the address. */
function initMessagesPage(){
  if(!mpage)return;
  /* logging out clears the chat from the address; opening a link from an email while logged out keeps it for after */
  if(!USER){drawSignedOut();if(location.search&&M.was)history.replaceState(null,'','messages.html');return}
  M.was=true;
  const p=new URLSearchParams(location.search);
  M.mode=p.get('as')==='b'||(!p.get('t')&&USER.type==='business')?'b':'s';
  if(M.mode==='b'&&USER.type!=='business')M.mode='s';
  M.cur=p.get('t')||null;M.curT=null;M.msgs=[];M.th=[];M.sig='';
  if(p.get('l'))M.own=p.get('l');
  try{M.draft=sessionStorage.getItem('board.draft')||'';sessionStorage.removeItem('board.draft')}catch(_){}
  drawMsg(true);
  loadThreads().then(()=>{if(M.cur)loadChat(M.cur)});
}
/* onOpen runs once the conversation exists (the basket empties itself then, not before). */
async function startDM(listingId,btn,prefill,onOpen){
  requireLogin(async()=>{
    const done=busy(btn&&btn.matches('.btn')?btn:null);
    try{
      const t=await API.openThread(listingId);if(onOpen)onOpen();
      if(!mpage){
        try{if(prefill)sessionStorage.setItem('board.draft',prefill)}catch(_){}
        location.href=msgUrl(t.id,'s');return;
      }
      done();M.mode='s';M.draft=prefill||'';M.cur=t.id;M.curT=t;M.msgs=[];
      loadThreads().then(()=>loadChat(t.id));
    }catch(e){done();say(errMsg(e))}
  },btn);
}
/* Used by the dashboards. mode: 's' my enquiry, 'b' a customer chat on my listing. */
function openThreadById(id,mode,listingId){
  if(!mpage){location.href=msgUrl(id,mode,listingId);return}
  M.mode=mode;M.cur=id;M.curT=null;M.msgs=[];M.th=[];if(mode==='b'&&listingId)M.own=listingId;
  loadThreads().then(()=>loadChat(id));
}
$('open-msg').addEventListener('click',e=>{if(!USER){e.preventDefault();openAuth('in',()=>{location.href='messages.html'},e.currentTarget)}});

/* ---------- send (optimistic: shows at once, rolls back if the server refuses) ---------- */
async function mSend(text){
  text=text.trim();if(!text||!M.cur)return;M.draft='';
  const id=M.cur,as=asOf(),tmp={id:'tmp'+(++M.tmp),from:meFrom(),text,createdAt:new Date().toISOString(),sending:true};
  M.msgs.push(tmp);drawMsg();
  try{
    M.lastTyped=0;
    const real=await API.sendMessage(id,text,as);
    if(M.cur!==id)return;
    const i=M.msgs.findIndex(m=>m.id===tmp.id);
    if(M.msgs.some(m=>m.id===real.id)){if(i>=0)M.msgs.splice(i,1)}else if(i>=0)M.msgs[i]=real;
    const t=M.th.find(x=>x.id===id);if(t)t.lastMessage={id:real.id,from:real.from,text:real.text,createdAt:real.createdAt};
  }catch(e){
    M.msgs=M.msgs.filter(m=>m.id!==tmp.id);
    if($('m-in'))$('m-in').value=text;
    say(errMsg(e));
  }
  drawMsg();
}

if(mpage)mpage.addEventListener('click',async e=>{
  const t=e.target;
  if(t.closest('[data-auth-page]')){openAuth('in',initMessagesPage,t);return}
  const th=t.closest('[data-th]');if(th){loadChat(th.dataset.th);return}
  const md=t.closest('[data-mode]');if(md){if(md.dataset.mode===M.mode)return;M.mode=md.dataset.mode;M.cur=null;M.curT=null;M.msgs=[];M.th=[];M.sig='';loadThreads();return}
  if(t.closest('#m-back')){M.cur=null;M.curT=null;drawMsg();return}
  const q=t.closest('[data-q]');if(q){$('m-in').value=q.dataset.q;$('m-in').focus();return}
  if(t.closest('#m-rep')){
    try{await API.report(M.cur,'',asOf());say('Reported. The Board team will take a look.')}catch(err){say(errMsg(err))}
    return;
  }
  if(t.closest('#m-prof')){openDetail(M.curT.listingId);return}
  if(t.closest('#m-fee')){M.feeForm=!M.feeForm;drawMsg(true);if(M.feeForm)$('fee-amt').focus();return}
  if(t.closest('#fee-cancel')){M.feeForm=false;drawMsg(true);$('m-fee').focus();return}
  const fb=t.closest('[data-fee]');
  if(fb){const done=busy(fb);try{await API.setLateFee(fb.dataset.fee,fb.dataset.st);say(fb.dataset.st==='paid'?'Marked as paid':'Late fee waived');await reloadChat(M.cur)}catch(err){done();say(errMsg(err))}return}
  const dn=t.closest('#m-done');
  if(dn){
    const id=M.cur,done=busy(dn,'Saving…');
    try{
      const nt=await API.completeAppointment(id,asOf());
      if(M.cur===id){M.curT=nt;const x=M.th.find(y=>y.id===id);if(x)x.appointmentCompleted=true;const r=await API.thread(id,asOf());M.msgs=r.messages}
      say('Appointment marked complete');
    }catch(err){say(errMsg(err))}
    drawMsg(true);return;
  }
});
if(mpage)mpage.addEventListener('change',e=>{if(e.target.id==='m-own'){M.own=e.target.value;M.cur=null;M.curT=null;M.msgs=[];M.th=[];loadThreads().then(()=>{const s=$('m-own');if(s)s.focus()})}});
if(mpage)mpage.addEventListener('submit',async e=>{e.preventDefault();
  if(e.target.id==='m-feeform'){
    const id=M.cur,done=busy(e.target.querySelector('button[type=submit]'),'Adding…');
    try{await API.addLateFee(id,+$('fee-amt').value,+$('fee-min').value||null,asOf());M.feeForm=false;say('Late fee added');await reloadChat(id)}catch(err){done();say(errMsg(err))}
    return;
  }if(e.target.id==='m-form'){const v=$('m-in').value;$('m-in').value='';mSend(v);$('m-in').focus()}});
setInterval(pollTick,API.pollMs);
setInterval(chatTick,API.isMock?1500:2000);
/* Tell the other side you're typing, at most every 3 seconds. */
if(mpage)mpage.addEventListener('input',e=>{
  if(e.target.id!=='m-in'||!M.cur||!e.target.value.trim())return;
  const now=Date.now();if(now-M.lastTyped<3000)return;M.lastTyped=now;
  API.typing(M.cur,asOf()).catch(()=>{});
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)pollTick()});

