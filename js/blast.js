/* The Board: blast requests. A student sends one request and it reaches the businesses that fit nearby.
   Runs after js/home.js and uses its helpers (sb, USER, DATA, esc, say, openAuth, openDetail).
   Needs supabase/blasts.sql to have been run once; until then the panel says blasts aren't switched on yet. */
"use strict";
/* ---------- blasts: one request, sent to the businesses that fit ----------
   Needs supabase/blasts.sql to have been run once. Until then the panel says
   blasts aren't switched on yet and nothing else on the site is affected.   */
const OUTCODE=/^([A-Z]{1,2}[0-9][A-Z0-9]?)(?:\s*[0-9][A-Z]{2})?$/;
const parseOutcode=v=>{const m=OUTCODE.exec(String(v||'').toUpperCase().trim());return m?m[1]:null};
const geoCache=new Map();
/* turns a postcode area like NG7 into a map point using the free postcodes.io service.
   Only the first half of the postcode is ever sent. */
async function lookupOutcode(oc){
  if(geoCache.has(oc))return geoCache.get(oc);
  const r=await fetch('https://api.postcodes.io/outcodes/'+encodeURIComponent(oc));
  if(!r.ok)throw new Error('not found');
  const x=((await r.json())||{}).result;
  if(!x||typeof x.latitude!=='number'||typeof x.longitude!=='number')throw new Error('not found');
  const v={lat:+x.latitude.toFixed(3),lng:+x.longitude.toFixed(3)};geoCache.set(oc,v);return v;
}
const distTxt=d=>d<1?'under 1 km':'about '+kmFmt(d)+' km';
const nearTxt=a=>a==='Near you'?'near you':'near '+a;
const BLAST_MAX_KM=40,BLAST_KM_PER_REVIEW=3.5;
const kmFmt=k=>(Math.round(k*10)/10).toString().replace(/\.0$/,'');
const BLAST_CATS=Object.keys(SUBS).concat(['Other']);
const BLAST_BAD=/(https?:\/\/|www\.|@[a-z0-9_.]|\.(com|co|uk|net|org|io|me|ly)\b|(\d[ ().-]*){9,})/i;
let bUid=null,bTab='send',bOpener=null,bStatus=null,bMine=null,bInbox=null,bOff=false,bBusy=false,bNote='',bPlaces=null,bForm={cat:'Hair',what:'',pc:(()=>{try{return localStorage.getItem('board-blast-pc')||''}catch(_){return ''}})(),text:'',geo:null,geoBusy:false};
const bov=document.createElement('div');
bov.className='overlay';bov.hidden=true;bov.style.zIndex=62;
bov.innerHTML='<div class="sheet bsheet" id="bsheet" role="dialog" aria-modal="true" aria-labelledby="b-title"></div>';
document.body.appendChild(bov);
const ownsBiz=()=>!!USER&&DATA.services.some(x=>x.owner===USER.id);
const bDate=s=>new Date(s).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
function blastMsg(err){
  const t=(err&&err.message)||'';
  const m={login_required:'Log in to send a blast.',bad_message:'Write your request first (up to 1000 characters).',contact_details:'Keep links, @handles, emails and phone numbers out of blasts. Businesses reply here on the Board.',limit_reached:'You’ve used your 3 blasts for today. Try again tomorrow.',bad_location:'We couldn’t use that location. Check your postcode area, like NG7.',bad_category:'Pick what you’re looking for.',already_replied:'You’ve already replied to this one.',not_found:'That request is no longer available.',bad_reply:'Write a reply of up to 300 characters.',offensive:'That breaks the Board’s community rules, so it wasn’t sent. Please remove any offensive language. Read the rules at thestudentboard.co.uk/rules.html'};
  for(const k in m)if(t.includes(k))return m[k];
  return 'Something went wrong. Try again.';
}
async function brpc(fn,args){
  const {data,error}=await sb.rpc(fn,args||{});
  if(error){
    if(/PGRST202|could not find the function|schema cache/i.test((error.code||'')+' '+(error.message||'')))bOff=true;
    throw error;
  }
  bOff=false;return data;
}
function pointsCard(){
  if(!bStatus)return '';
  const p=bStatus.points,r=bStatus.radius_km,mx=bStatus.max_km||BLAST_MAX_KM;
  const pct=Math.round(100*r/mx),atMax=r>=mx;
  return `<div class="bpts"><b>${p} point${p===1?'':'s'}</b> <span class="hint">· reaches ${kmFmt(r)} km around you</span>
    <div class="bbar" role="progressbar" aria-label="Your blast radius" aria-valuemin="0" aria-valuemax="${mx}" aria-valuenow="${r}"><i style="width:${pct}%"></i></div>
    <p class="hint" style="margin:0">${atMax?`You’re at the maximum, ${mx} km.`:`Every review you leave is worth 5 points and adds ${kmFmt(BLAST_KM_PER_REVIEW)} km, up to ${mx} km.`}</p></div>`;
}
function sendTab(){
  const subs=SUBS[bForm.cat]||[];
  const left=bStatus?Math.max(0,bStatus.daily_limit-bStatus.sent_today):3;
  return `${pointsCard()}
  <form class="bform" id="b-form" novalidate>
    <div class="brow">
      <div class="f"><label for="b-cat">I’m looking for</label><select id="b-cat">${BLAST_CATS.map(c=>`<option ${c===bForm.cat?'selected':''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="f"><label for="b-what">Specifically</label><select id="b-what"><option value="">Anything in ${esc(bForm.cat)}</option>${subs.map(s=>`<option ${s===bForm.what?'selected':''}>${esc(s)}</option>`).join('')}</select></div>
    </div>
    <div class="f"><label for="b-pc">Where are you? <span class="hint">first part of your postcode, like NG7</span></label>${bForm.geo
      ?`<div class="bnote" style="margin:0">Using your current location. <button class="link" type="button" id="b-nogeo">Type a postcode instead</button></div>`
      :`<input type="text" id="b-pc" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="NG7" value="${esc(bForm.pc)}"><button class="link" type="button" id="b-geo" ${bForm.geoBusy?'disabled':''} style="margin-top:6px">${bForm.geoBusy?'Finding you…':'Use my current location instead'}</button>`}</div>
    <div class="f"><label for="b-text">What do you need? <span class="hint">no links, @handles or phone numbers</span></label><textarea id="b-text" maxlength="1000" placeholder="e.g. Need a skin fade this Saturday, budget around £20">${esc(bForm.text)}</textarea><div class="bcount" id="b-count" aria-hidden="true">${bForm.text.length}/1000</div></div>
    <p class="err" id="b-err" role="alert" ${bNote?'':'hidden'}>${esc(bNote)}</p>
    <button class="btn pink" type="submit" ${bBusy||left===0?'disabled':''}>${bBusy?'Sending…':left===0?'No blasts left today':'Send blast'}</button>
    <p class="hint" style="margin:0">Goes to businesses that fit, within your radius. Your location is only used to find them and isn’t saved, and businesses only see roughly how far away you are. They reply here, and you’ll see replies under My blasts. ${left} of ${bStatus?bStatus.daily_limit:3} blasts left today. Requests expire after 7 days.</p>
  </form>`;
}
function mineTab(){
  if(bMine===null)return '<p class="hint" style="margin-top:16px">Loading…</p>';
  if(!bMine.length)return '<div class="bempty">You haven’t sent a blast yet.</div>';
  return `<div class="blist">${bMine.map(b=>`<div class="bcard"><span class="btag">Blast</span><span class="bmeta">${esc(b.category)} · ${esc(nearTxt(b.area))} · ${kmFmt(b.radius_km)} km · ${bDate(b.created_at)}${new Date(b.expires_at)<new Date()?' · expired':''}</span>
    <p class="bmsg">${esc(b.message)}</p>
    <p class="bmeta">Sent to ${b.recipient_count} business${b.recipient_count===1?'':'es'} · ${b.replies.length} repl${b.replies.length===1?'y':'ies'}</p>
    ${b.replies.map(r=>`<div class="brep"><b>${esc(r.business_name||'A business')}</b><p>${esc(r.body)}</p><button class="link" type="button" data-bview="${esc(r.business_id)}">View listing</button></div>`).join('')}</div>`).join('')}</div>`;
}
function placesCard(){
  if(!bPlaces||!bPlaces.length)return '';
  const unset=bPlaces.some(x=>!x.label);
  return `<div class="bcard" style="margin-top:16px"><b>Where are you based?</b>
    <p class="hint" style="margin:4px 0 0">${unset?'Add your postcode area so you only get requests from students near you. Until you do, you get every request in your category. Leave it blank if you work online.':'You get requests from students within their radius of this area. Change it any time.'}</p>
    ${bPlaces.map(x=>`<form class="bplace" data-bpl="${esc(x.business_id)}" novalidate><div class="f"><label for="bp-${esc(x.business_id)}">${esc(x.name)}</label><input type="text" id="bp-${esc(x.business_id)}" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="NG7" value="${esc(x.label||'')}"></div><button class="btn sm" type="submit">Save</button></form>`).join('')}</div>`;
}
function inboxTab(){
  if(bInbox===null)return '<p class="hint" style="margin-top:16px">Loading…</p>';
  if(!bInbox.length)return placesCard()+'<div class="bempty">No requests for your businesses right now. When a student sends a blast that fits, it shows up here.</div>';
  return placesCard()+`<div class="blist">${bInbox.map(r=>`<div class="bcard${r._new?' new':''}"><span class="btag">Blast request</span><span class="bmeta">${esc(r.category)}${r.distance_km!=null?' · '+distTxt(r.distance_km)+' from you':''} · ${bDate(r.created_at)}</span>
    <p class="bmsg">${esc(r.message)}</p>
    <p class="bmeta">From ${esc(r.sender_name)} · to ${esc(r.business_name)} · open until ${bDate(r.expires_at)}</p>
    ${r.reply!=null?`<div class="brep"><b>You replied</b><p>${esc(r.reply)}</p></div>`
    :`<div class="f" style="margin:10px 0 6px"><label class="sr" for="br-${esc(r.blast_id)}-${esc(r.business_id)}">Your reply to ${esc(r.sender_name)}</label><textarea id="br-${esc(r.blast_id)}-${esc(r.business_id)}" data-rt maxlength="300" placeholder="Say if you’re free and your price. Your listing’s contact details are on your page."></textarea></div><button class="btn sm" type="button" data-breply="${esc(r.blast_id)}" data-bbiz="${esc(r.business_id)}">Send reply</button>`}</div>`).join('')}</div>`;
}
function drawBlast(){
  const sh=$('bsheet'),inbox=ownsBiz();
  if(!inbox&&bTab==='inbox')bTab='send';
  const unseen=(bInbox||[]).filter(r=>!r.seen&&r.reply==null).length;
  const tabs=[['send','Send a blast'],['mine','My blasts']].concat(inbox?[['inbox','Requests'+(unseen?` (${unseen})`:'')]]:[]);
  let body;
  if(bOff)body='<div class="bnote"><b>Blasts aren’t switched on yet.</b><br>The site team needs to finish one setup step. Check back soon.</div>';
  else body=bTab==='send'?sendTab():bTab==='mine'?mineTab():inboxTab();
  sh.innerHTML=`<div class="mhead"><h2 id="b-title" tabindex="-1">Blast a request</h2><button class="x" id="b-x" type="button" aria-label="Close">${XSVG}</button></div>
    <p class="hint" style="margin:-4px 0 12px">Ask once, hear from businesses that fit.</p>
    <div class="mtog${tabs.length===3?' tri':''}" role="group" aria-label="Blast sections">${tabs.map(([k,l])=>`<button type="button" data-btab="${k}" aria-pressed="${bTab===k}">${esc(l)}</button>`).join('')}</div>${body}`;
  blastBadge(true);
}
async function loadBlast(){
  if(!USER)return;
  try{
    const [st,mine]=await Promise.all([brpc('blast_status'),brpc('my_blasts')]);
    bStatus=st;bMine=mine;
    if(ownsBiz()){bPlaces=await brpc('my_business_places');bInbox=await brpc('blast_inbox');bInbox.forEach(r=>{r._new=!r.seen})}
  }catch(e){if(!bOff){bNote=blastMsg(e);}bMine=bMine||[];bInbox=bInbox||[]}
  drawBlast();
}
function openBlast(btn,tab){
  if(!USER){openAuth('up',()=>openBlast(btn,tab),btn);return}
  bOpener=btn||document.activeElement;bTab=tab||'send';bNote='';
  bov.hidden=false;document.body.style.overflow='hidden';drawBlast();$('b-title').focus();
  loadBlast().then(()=>{if(bTab==='inbox')markSeen()});
}
function closeBlast(){bov.hidden=true;if(dov.hidden&&ov.hidden&&pov.hidden&&aov.hidden)document.body.style.overflow='';if(bOpener&&bOpener.isConnected)bOpener.focus()}
async function markSeen(){
  if(!bInbox||!bInbox.some(r=>!r.seen))return;
  try{await brpc('blast_mark_seen');bInbox.forEach(r=>{r.seen=true});blastBadge(true)}catch(_){}
}
let bBadgeN=0;
async function blastBadge(local){
  const b=$('blast-badge');if(!b)return;
  if(!USER||!ownsBiz()){b.hidden=true;return}
  if(!local){try{bInbox=(await brpc('blast_inbox')).map(r=>({...r,_new:!r.seen}))}catch(_){b.hidden=true;return}}
  bBadgeN=(bInbox||[]).filter(r=>!r.seen&&r.reply==null).length;
  b.hidden=!bBadgeN;b.textContent=bBadgeN;
  $('open-blast').setAttribute('aria-label','Blast'+(bBadgeN?`, ${bBadgeN} new request${bBadgeN===1?'':'s'}`:''));
}
$('open-blast').addEventListener('click',e=>openBlast(e.currentTarget,'send'));
bov.addEventListener('click',async e=>{
  const t=e.target;
  if(t===bov||t.closest('#b-x')){closeBlast();return}
  if(t.closest('#b-nogeo')){bForm.geo=null;drawBlast();$('b-pc').focus();return}
  if(t.closest('#b-geo')){
    if(!navigator.geolocation){bNote='Your browser can’t share its location. Type a postcode area instead.';drawBlast();return}
    bForm.geoBusy=true;bNote='';drawBlast();
    navigator.geolocation.getCurrentPosition(
      pos=>{bForm.geoBusy=false;bForm.geo={lat:+pos.coords.latitude.toFixed(3),lng:+pos.coords.longitude.toFixed(3)};drawBlast();$('b-nogeo')&&$('b-nogeo').focus()},
      ()=>{bForm.geoBusy=false;bNote='We couldn’t get your location. Allow it in your browser, or type a postcode area.';drawBlast()},
      {enableHighAccuracy:false,timeout:10000,maximumAge:300000});
    return;
  }
  const tb=t.closest('[data-btab]');
  if(tb){bTab=tb.dataset.btab;bNote='';drawBlast();const n=bov.querySelector(`[data-btab="${bTab}"]`);if(n)n.focus();if(bTab==='inbox')markSeen();return}
  const v=t.closest('[data-bview]');
  if(v){const it=DATA.services.find(x=>String(x.id)===v.dataset.bview);if(it){closeBlast();openDetail(it.id,null)}else say('That listing is no longer on the Board');return}
  const rp=t.closest('[data-breply]');
  if(rp){
    const card=rp.closest('.bcard'),ta=card.querySelector('textarea'),body=ta.value.trim();
    if(!body){say('Write a reply first');ta.focus();return}
    rp.disabled=true;rp.textContent='Sending…';
    try{await brpc('reply_blast',{p_blast:rp.dataset.breply,p_business:rp.dataset.bbiz,p_body:body});
      const r=bInbox.find(x=>x.blast_id===rp.dataset.breply&&x.business_id===rp.dataset.bbiz);if(r){r.reply=body;r.seen=true}
      drawBlast();say('Reply sent');
    }catch(err){rp.disabled=false;rp.textContent='Send reply';say(blastMsg(err))}
  }
});
bov.addEventListener('change',e=>{
  if(e.target.id==='b-cat'){bForm.cat=e.target.value;bForm.what='';drawBlast();$('b-cat').focus()}
  else if(e.target.id==='b-what')bForm.what=e.target.value;
});
bov.addEventListener('input',e=>{if(e.target.id==='b-pc')bForm.pc=e.target.value;if(e.target.id==='b-text'){bForm.text=e.target.value;$('b-count').textContent=bForm.text.length+'/1000'}});
bov.addEventListener('submit',async e=>{
  e.preventDefault();
  if(e.target.dataset.bpl){savePlace(e.target);return}
  if(e.target.id!=='b-form'||bBusy)return;
  const text=bForm.text.replace(/\s+/g,' ').trim();
  const fail=m=>{bBusy=false;bNote=m;drawBlast();const n=$('b-err');if(n)n.scrollIntoView({block:'nearest'})};
  if(!text)return fail('Write what you need first.');
  if(BLAST_BAD.test(text))return fail(blastMsg({message:'contact_details'}));
  let oc=null;
  if(!bForm.geo){oc=parseOutcode(bForm.pc);if(!oc)return fail('Type your postcode area, like NG7, or use your current location.')}
  bBusy=true;bNote='';drawBlast();
  try{
    let lat,lng,label;
    if(bForm.geo){lat=bForm.geo.lat;lng=bForm.geo.lng;label='Near you'}
    else{
      try{const g=await lookupOutcode(oc);lat=g.lat;lng=g.lng;label=oc}
      catch(_){return fail('We couldn’t look up “'+oc+'”. Check it, or use your current location.')}
    }
    const r=await brpc('send_blast',{p_category:bForm.cat,p_whats:bForm.what?[bForm.what]:[bForm.cat].concat(SUBS[bForm.cat]||[]),p_area:label,p_message:text,p_lat:lat,p_lng:lng});
    bBusy=false;
    if(oc){try{localStorage.setItem('board-blast-pc',oc)}catch(_){}bForm.pc=oc}
    if(!r.sent){bNote=`No ${bForm.cat} businesses within ${kmFmt(r.radius_km)} km of ${bForm.geo?'you':oc} yet. Leave reviews to earn points and widen your radius, or try another category.`;drawBlast();return}
    bForm.text='';bTab='mine';bMine=null;drawBlast();say(`Blast sent to ${r.recipients} business${r.recipients===1?'':'es'}`);
    loadBlast();
  }catch(err){bBusy=false;bNote=bOff?'':blastMsg(err);drawBlast()}
});
async function savePlace(form){
  const id=form.dataset.bpl,inp=form.querySelector('input'),btn=form.querySelector('button[type=submit]'),raw=inp.value.trim();
  const oc=raw?parseOutcode(raw):'';
  if(raw&&!oc){say('Type the first part of a postcode, like NG7');inp.focus();return}
  btn.disabled=true;btn.textContent='Saving…';
  try{
    const g=oc?await lookupOutcode(oc).catch(()=>null):{lat:null,lng:null};
    if(!g){say('We couldn’t look up “'+oc+'”. Check it and try again.');return}
    await brpc('set_business_place',{p_business:id,p_label:oc,p_lat:g.lat,p_lng:g.lng});
    const b=bPlaces.find(x=>x.business_id===id);if(b)b.label=oc||null;
    drawBlast();say(oc?'Saved. You’ll get requests from students near '+oc:'Cleared. You’ll get every request in your category');
  }catch(err){say(blastMsg(err))}
  finally{if(btn.isConnected){btn.disabled=false;btn.textContent='Save'}}
}
document.addEventListener('keydown',e=>{
  if(bov.hidden||!aov.hidden||!sv.hidden||!lb.hidden||!dov.hidden)return;
  if(e.key==='Escape'){e.stopImmediatePropagation();closeBlast();return}
  if(e.key!=='Tab')return;
  const f=[...bov.querySelectorAll('button,input,select,textarea')].filter(el=>!el.disabled&&el.offsetParent!==null);
  if(!f.length)return;
  const a=f[0],z=f[f.length-1];
  if(e.shiftKey&&(document.activeElement===a||document.activeElement.id==='b-title')){e.preventDefault();z.focus()}
  else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus()}
},true);
setInterval(()=>{if(document.visibilityState==='visible'&&USER&&ownsBiz()&&bov.hidden)blastBadge()},90000);

/* keep blasts in step with logging in and out */
sb.auth.onAuthStateChange((ev,session)=>{
  const u=session&&session.user;
  if(!u||u.id!==bUid){bStatus=bMine=bInbox=bPlaces=null;bUid=u?u.id:null;if(!u&&!bov.hidden)closeBlast()}
  setTimeout(blastBadge,0);
});
