/* Business profile page (price list and basket, highlights, reviews), photo viewer and full-screen highlights.
   Loads API.listing(id) and API.reviews(id). Review rules come from the server (reviews.viewer). */
/* Each business has its own page, business.html?id=… (add #reviews to open the reviews). Everywhere else,
   openDetail() just goes to that page. On the page itself, #biz holds the profile. */
const BIZ_PAGE=document.body.dataset.page==='business';
const dov=BIZ_PAGE?$('biz'):null;
const bizUrl=(id,reviews)=>'business.html?id='+encodeURIComponent(id)+(reviews?'#reviews':'');
let dJumped=false,dAdm=null,dcur=null,dRev=null,dopen=null,revOpen=false,dseq=0;

function menuHTML(it){
  return (it.menu||[]).map(g=>`${g.group?`<h4>${esc(g.group)}</h4>`:''}${g.items.map(i=>`<div class="mrow"><span>${esc(i.name)}</span><i aria-hidden="true"></i><b>${esc(i.price)}</b></div>`).join('')}`).join('');
}
function reviewBox(it){
  const v=dRev.viewer;
  if(v.reason==='already_reviewed')return `<div class="rvlock" role="status"><b>Thanks, you've reviewed this business.</b> Each student can leave one review per business.</div>`;
  if(v.reason==='login')return `<div class="rvlock"><b>Log in to leave a review.</b> Reviews are for signed-in students who've had an appointment with this business.<br><button class="btn pink sm" type="button" data-auth="in" style="margin-top:10px">Log in or sign up</button></div>`;
  if(v.reason==='no_appointment')return `<div class="rvlock"><b>Reviews are for students who've had an appointment.</b> Once your appointment with ${esc(it.name)} is marked complete, you can leave one review.${API.isMock&&!it.external?'<br><button class="link" type="button" id="demo-done">Demo only: pretend I\'ve had an appointment</button>':''}</div>`;
  return `<form class="rvform" id="rvf" novalidate>
        <p class="hint" style="margin:0 0 8px">Posting as ${esc(USER?USER.name:'you')}</p>
        <div class="f"><label for="rv-s">Rating</label><select id="rv-s"><option value="">Choose</option>${[5,4,3,2,1].map(x=>`<option value="${x}">${x} out of 5</option>`).join('')}</select></div>
        <div class="f"><label for="rv-t">Your review</label><textarea id="rv-t" maxlength="300"></textarea></div>
        <p class="err" id="rv-e" role="alert" hidden></p>
        <button class="btn pink" type="submit">Post review</button>
      </form>`;
}


/* ---------- basket: add items from the price list, see a total, send it to the business as a message ----------
   One basket per business, kept in this browser. No payment is taken here. */
const menuItems=it=>[].concat(...(it.menu||[]).map(g=>g.items.map(i=>({g:g.group,name:i.name,price:i.price}))));
const priceNum=p=>{const m=String(p).match(/\d+(\.\d+)?/);return m?parseFloat(m[0]):0};
const isRange=p=>(String(p).match(/\d+(\.\d+)?/g)||[]).length>1;
const money=n=>'£'+(Number.isInteger(n)?n:n.toFixed(2));
const MAXQTY=20;
const cartKey=id=>'board.cart.'+id,itemKey=i=>[i.g||'',i.name,i.price].join('|');
let cart={};
function cartLoad(id){cart={};try{const v=JSON.parse(localStorage.getItem(cartKey(id)));if(v&&typeof v==='object')cart=v}catch(_){}}
function cartSave(id){try{Object.keys(cart).length?localStorage.setItem(cartKey(id),JSON.stringify(cart)):localStorage.removeItem(cartKey(id))}catch(_){}}
/* only what is still on the price list at the same price */
const cartLines=it=>menuItems(it).map(i=>({i,q:Math.min(MAXQTY,Math.floor(+cart[itemKey(i)])||0)})).filter(x=>x.q>0);
function cartTotal(lines){const t=Math.round(lines.reduce((a,x)=>a+priceNum(x.i.price)*x.q,0)*100)/100;return (lines.some(x=>isRange(x.i.price))?'from ':'')+money(t)}
function shopHTML(it){
  let k=0;
  return (it.menu||[]).map(g=>`${g.group?`<h4>${esc(g.group)}</h4>`:''}${g.items.map(i=>{
    const n=k++,q=(cartLines(it).find(x=>itemKey(x.i)===itemKey({g:g.group,name:i.name,price:i.price}))||{q:0}).q;
    return `<div class="shop-row${q?' on':''}"><span class="shop-n">${esc(i.name)}</span><b>${esc(i.price)}</b>${q
      ?`<span class="qty" role="group" aria-label="${esc(i.name)} quantity"><button type="button" data-cart="-1" data-k="${n}" aria-label="One less ${esc(i.name)}">&minus;</button><span aria-live="polite">${q}</span><button type="button" data-cart="1" data-k="${n}" aria-label="One more ${esc(i.name)}" ${q>=MAXQTY?'disabled':''}>+</button></span>`
      :`<button class="btn sm shop-add" type="button" data-cart="1" data-k="${n}" aria-label="Add ${esc(i.name)} to basket">Add</button>`}</div>`}).join('')}`).join('');
}
function drawCart(){
  const sh=$('shop'),bar=$('cartbar');if(!sh||!bar)return;
  sh.innerHTML=shopHTML(dcur);
  const lines=cartLines(dcur),n=lines.reduce((a,x)=>a+x.q,0);
  bar.hidden=!n;
  if(n){$('cart-n').textContent=`Basket: ${n} item${n>1?'s':''}`;$('cart-t').textContent=cartTotal(lines)}
}
function cartClick(b){
  const i=menuItems(dcur)[+b.dataset.k];if(!i)return;
  const key=itemKey(i),q=Math.max(0,Math.min(MAXQTY,(+cart[key]||0)+ +b.dataset.cart));
  if(q)cart[key]=q;else delete cart[key];
  cartSave(dcur.id);drawCart();
  const f=$('shop').querySelector(`[data-k="${b.dataset.k}"][data-cart="${b.dataset.cart}"]:not(:disabled)`)||$('shop').querySelector(`[data-k="${b.dataset.k}"]`);if(f)f.focus();
}
function cartSend(btn){
  const lines=cartLines(dcur),id=dcur.id;if(!lines.length)return;
  const text=`Hi! I'd like to book: ${lines.map(x=>`${x.q>1?x.q+' x ':''}${x.i.name} (${x.i.price}${x.q>1?' each':''})`).join(', ')}. Total ${cartTotal(lines)}. When are you free?`;
  if(text.length>500){say('That’s too much for one message. Take a few items out and send them after.');return}
  startDM(id,btn,text,()=>{cart={};cartSave(id)});
}

/* Highlights (full screen pop-ups) are built from listing.sections, plus listing.policy */
const HLM={'Deposit':{i:'pound',c:'#FFD84D'},'Cancellations':{i:'bell',c:'#FF6A9C'},'Aftercare':{i:'star',c:'#B9A8FF'},'Late fees':{i:'pound',c:'#FFD84D'},'Late policy':{i:'bell',c:'#FF6A9C'},'Hair policies':{i:'scissors',c:'#B9A8FF'}};
function hlList(it){
  const out=[];
  (it.sections||[]).forEach(x=>{
    const m=HLM[x.title]||{i:'star',c:'#6EE0BE'},n=(x.items||[]).length;
    const slides=x.type==='fees'
      ?[`<p class="st-k">${esc(x.title)}</p><h3 class="st-h">Running late?</h3>${x.rows.map(r=>`<div class="st-row"><span>${esc(r.label)}</span><b>${esc(r.value)}</b></div>`).join('')}`]
      :x.items.map((t,i)=>`<p class="st-k">${esc(x.title)} · ${i+1}/${n}</p><p class="st-t">${esc(t)}</p>`);
    out.push({t:x.title,i:m.i,c:m.c,slides});
  });
  if(it.policy)out.push({t:'Policy',i:'star',c:'#6EE0BE',slides:[`<p class="st-k">Policy</p><p class="st-t">${esc(it.policy)}</p>`]});
  return out;
}

function drawDetailLoading(){
  $('dtitle').textContent='Loading…';
  $('dbody').innerHTML='<div class="dsk" aria-hidden="true"><i class="sk"></i><i class="sk" style="width:60%"></i><i class="sk"></i><i class="sk" style="width:80%"></i><i class="sk" style="width:45%"></i></div>';
  $('dbody').setAttribute('aria-busy','true');
}
function drawDetailError(msg,id){
  $('dtitle').textContent='Could not open this listing';
  $('dbody').removeAttribute('aria-busy');
  $('dbody').innerHTML=`<div class="state err" role="alert"><p>${esc(msg)}</p>${id?'<button class="btn dark sm" type="button" id="d-retry">Try again</button>':'<a class="btn dark sm" href="discover.html">Back to Discover</a>'}</div>`;
  if(id)$('d-retry').addEventListener('click',()=>loadDetail(id));
}
/* ---------- admin review: what an admin sees for a listing that is waiting (or opened from the Admin page) ---------- */
const FROM_ADMIN=BIZ_PAGE&&new URLSearchParams(location.search).get('from')==='admin';
const adminView=it=>!!(BIZ_PAGE&&USER&&USER.admin&&(FROM_ADMIN||it.status!=='live'));
function setBack(toAdmin){const b=document.querySelector('.backlink');if(b){b.href=toAdmin?'admin.html':'discover.html';b.textContent=toAdmin?'Back to Admin':'Back to Discover'}}
function drawReview(){
  const it=Object.assign({},dcur,dAdm||{}),o=it.owner,wait=it.status==='pending',down=it.status==='removed',shut=it.status==='closed',ed=it.edit,ns=it.notices||[],hls=hlList(it);
  const pic=(t,src)=>src?`<figure><img src="${esc(src)}" alt="${t}"><figcaption>${t}</figcaption></figure>`:`<figure class="none"><span>None added</span><figcaption>${t}</figcaption></figure>`;
  const row=(k,v)=>`<div><dt>${k}</dt><dd>${v||'<span class="hint">Not given</span>'}</dd></div>`;
  document.title='Review: '+it.name+' | the Board';
  dov.classList.add('review');delete dov.dataset.cat;
  $('dbody').innerHTML=`<header class="rw-head"><span class="rw-tag${wait||ed?'':down||shut?' down':' live'}">${ed?'Changes waiting for approval':wait?'Waiting for approval':down?'Taken down':shut?'Hidden by its owner':'Live on the Board'}</span><h2>${esc(it.name)}</h2><p class="hint">Admin review. Customers never see this page.</p></header>
    ${ed?editDiff(ed)+'<h3 class="rw-now">The page as customers see it now</h3>':''}
    <div class="rw-grid">
      <section><h3>How it looks on Discover</h3><div class="rw-card" inert>${cardHTML(Object.assign({},it,{preview:true,noTag:true}))}</div></section>
      <section><h3>Details</h3><dl class="rw-dl">
        ${row('Account',o?`${esc(o.name)}<br>${esc(o.email)}`:'')}${row('Sent',it.createdAt?esc(relTime(it.createdAt)):'')}
        ${row('Category',esc(it.cat)+(it.sub?' · '+esc(it.sub):''))}${it.kind==='services'?row('Based in',esc(it.area)):''}
        ${row('Description',esc(it.desc))}${row('Where and when',esc((it.meta||[]).join(', ')))}${row('Contact',`<code>${esc(it.contact)}</code>`)}</dl></section>
    </div>
    <section class="dsec"><h3>Pictures</h3><div class="rw-pics">${it.kind==='services'?pic('Cover',it.banner)+pic('Profile',it.avatar):''}${(it.photos||[]).map((p,i)=>pic('Photo '+(i+1),p)).join('')||(it.kind==='services'?'':pic('Photos',null))}</div></section>
    ${it.kind==='services'?`<section class="dsec"><h3>Price list</h3>${menuHTML(it)||'<p class="hint">No prices added.</p>'}</section>
    <section class="dsec"><h3>Highlights and policies</h3>${hls.length?hls.map(h=>`<div class="rw-hl">${h.slides.join('')}</div>`).join(''):'<p class="hint">None added.</p>'}</section>`:''}
    ${ns.length?`<section class="dsec"><h3>What the owner has been told</h3>${ns.map(n=>`<div class="ntc ${n.kind}"><b>${NOTICE[n.kind]}</b>${n.text?`<p>${esc(n.text)}</p>`:''}<small>${esc(relTime(n.createdAt))}${n.seen?' · Read':' · Not read yet'}</small></div>`).join('')}</section>`:''}
    <div class="cartbar rw-bar" role="region" aria-label="Decision"><div><b>${ed?'Happy with these changes?':wait?'Happy with this listing?':shut?'The owner has hidden this page.':down?'Students can’t see this page.':'This page is live.'}</b></div>
      ${o?'<button class="link" type="button" data-rw="warn">Send warning</button>':''}
      ${ed?'<button class="link" type="button" data-rw="edit-no">Turn down</button><button class="btn" type="button" data-rw="edit-yes">Approve changes</button>':wait?'<button class="link" type="button" data-rw="removed">Turn down</button><button class="btn" type="button" data-rw="live">Approve</button>'
        :shut?'<button class="btn" type="button" data-rw="removed">Take down</button>'
        :down?'<button class="btn" type="button" data-rw="live">Put back</button>'
        :`${it.kind==='services'?`<a class="link" href="${esc(bizUrl(it.id))}">Customer view</a>`:''}<button class="btn" type="button" data-rw="removed">Take down</button>`}</div>`;
}
/* What the owner changed, old next to new. Only the parts that are different. */
const DIFF_NAMES={name:'Name',cat:'Category',sub:'Type of service',area:'Based in',desc:'Description',meta:'Where and when',contact:'Contact',menu:'Price list',policy:'Policy',sections:'Highlights',avatar:'Profile picture',banner:'Cover picture',photos:'Photos'};
function editDiff(ed){
  const imgs=a=>a.length?`<div class="df-pics">${a.map(p=>`<img src="${esc(p.url)}" alt="">`).join('')}</div>`:'';
  const lines=a=>a.map(x=>`<div>${esc(x)}</div>`).join('');
  const show={
    meta:v=>esc((v.meta||[]).join(', ')),menu:v=>lines([].concat(...v.menu.map(g=>(g.group?[g.group+':']:[]).concat(g.items.map(i=>`${i.name} · ${i.price}`))))),
    sections:v=>lines([].concat(...v.sections.map(s=>[s.title+':'].concat(s.items||[])))),
    avatar:v=>imgs(v.avatar?[v.avatar]:[]),banner:v=>imgs(v.banner?[v.banner]:[]),photos:v=>imgs(v.photos)};
  const cell=(k,v,t)=>`<div class="df-c"><small>${t}</small><div>${(show[k]?show[k](v):esc(v[k]||''))||'<span class="hint">Nothing</span>'}</div></div>`;
  return `<section class="df"><h3>What the owner changed</h3>${ed.changed.map(k=>`<div class="df-r"><b>${DIFF_NAMES[k]||k}</b>${cell(k,ed.before,'Now')}${cell(k,ed.after,'New')}</div>`).join('')}</section>`;
}
const flash=m=>{try{sessionStorage.setItem('board.flash',m)}catch(_){}};
/* Pop-up for admins: the reason for taking a page down, or a warning. The owner sees exactly what is typed here.
   act: 'removed' or 'warn'. onDone runs once the server has accepted it. */
const NOTE_IDEAS={
  edit:['The new name or description breaks the rules.','The new pictures aren’t suitable.','This looks like a different business. Please list it separately.'],
  warn:['Your prices or details look misleading.','Your description or pictures break the rules. Please change them.','Students say you missed appointments or didn’t reply.'],
  removed:['This doesn’t look like a real student business.','Your description or pictures break the rules.','What you offer isn’t allowed on the Board.','Students reported this page.']
};
const anov=document.createElement('div');
anov.className='overlay';anov.hidden=true;anov.style.zIndex=85;
anov.innerHTML=`<form class="sheet" role="dialog" aria-modal="true" aria-labelledby="an-title" novalidate><div class="sheet-head"><h2 id="an-title" tabindex="-1"></h2><button class="x" id="an-x" type="button" aria-label="Close">${X_ICON}</button></div>
  <p id="an-sub" style="margin:12px 0"></p><div class="hl-add" id="an-ideas"></div>
  <div class="f"><label for="an-t" id="an-l"></label><textarea id="an-t" maxlength="500" rows="4"></textarea></div>
  <p class="err" id="an-e" role="alert" hidden></p>
  <div class="row-btns"><button class="btn ghost" type="button" id="an-c">Cancel</button><button class="btn pink" type="submit" id="an-go"></button></div></form>`;
document.body.appendChild(anov);
let anNow=null;
function adminNote(it,act,btn,onDone){
  const warn=act==='warn',edit=act==='edit',wait=it.status==='pending',owned=!!(it.owner||it.ownerId);
  anNow={it,act,btn,onDone};
  $('an-title').textContent=(edit?'Turn down changes to ':warn?'Warn ':wait?'Turn down ':'Take down ')+it.name;
  $('an-sub').textContent=edit?'Their page stays as it is now. The owner gets your reason by email and on their dashboard, and can fix it and send it again.':warn?'The page stays as it is. The owner gets this by email and on their dashboard.'
    :(wait?'It won’t go on the Board.':'Students won’t be able to see it. You can put it back later.')+(owned?' The owner gets your reason by email and on their dashboard.':'');
  $('an-l').textContent=warn?'What do they need to fix?':'Reason';
  $('an-ideas').innerHTML=NOTE_IDEAS[act].map(t=>`<button type="button" class="chipbtn" data-idea>${esc(t)}</button>`).join('');
  $('an-t').value='';$('an-e').hidden=true;$('an-go').textContent=warn?'Send warning':wait||edit?'Turn down':'Take down';
  anov.hidden=false;$('an-title').focus();
}
function closeNote(){anov.hidden=true;if(anNow&&anNow.btn&&anNow.btn.isConnected)anNow.btn.focus()}
anov.addEventListener('click',e=>{
  if(e.target===anov||e.target.closest('#an-x,#an-c')){closeNote();return}
  const i=e.target.closest('[data-idea]');if(i){const t=$('an-t');t.value=(t.value.trim()?t.value.trim()+' ':'')+i.textContent;$('an-e').hidden=true;t.focus()}
});
anov.querySelector('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const {it,act,onDone}=anNow,text=$('an-t').value.trim(),er=$('an-e');
  if(!text){er.textContent=act==='warn'?'Write what they need to fix.':'Give a reason. The owner will see it.';er.hidden=false;$('an-t').focus();return}
  const done=busy($('an-go'),'Sending…');
  try{act==='edit'?await API.adminChanges(it.id,{approve:false,reason:text,rev:it.rev}):act==='warn'?await API.adminWarn(it.id,text):await API.adminSetListing(it.id,{status:'removed',reason:text});done();closeNote();onDone()}
  catch(err){done();er.textContent=errMsg(err);er.hidden=false}
});
document.addEventListener('keydown',e=>{
  if(anov.hidden)return;
  if(e.key==='Escape'){e.stopImmediatePropagation();closeNote();return}
  if(e.key!=='Tab')return;
  const f=[...anov.querySelectorAll('button,textarea')].filter(el=>!el.disabled),a=f[0],z=f[f.length-1];
  if(e.shiftKey&&(document.activeElement===a||document.activeElement.id==='an-title')){e.preventDefault();z.focus()}
  else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus()}
},true);
async function reviewDecide(b){
  const st=b.dataset.rw,was=dcur.status;
  if(st==='warn'){adminNote(dcur,'warn',b,()=>{say('Warning sent');loadDetail(dcur.id)});return}
  if(st==='edit-no'){adminNote(Object.assign({},dcur,{rev:dAdm.rev}),'edit',b,()=>{flash(`Changes to ${dcur.name} were turned down.`);location.href='admin.html'});return}
  if(st==='removed'){adminNote(dcur,'removed',b,()=>{flash(`${dcur.name} ${was==='pending'?'was turned down':'was taken down'}.`);location.href='admin.html'});return}
  const done=busy(b,was==='removed'?'Putting back…':'Approving…');
  try{
    if(st==='edit-yes')await API.adminChanges(dcur.id,{approve:true,rev:dAdm.rev});
    else await API.adminSetListing(dcur.id,Object.assign({status:st},dAdm?{rev:dAdm.rev}:{}));
    flash(st==='edit-yes'?`Changes to ${dcur.name} are live.`:was==='removed'?`${dcur.name} is back on the Board.`:`${dcur.name} is approved and live.`);
    location.href='admin.html';
  }catch(e){done();say(errMsg(e));if(e.status===409)loadDetail(dcur.id)}
}
function drawDetail(){
  /* don't flash the customer page at an admin while we're still checking who is logged in */
  if(!USER&&!AUTH_READY&&API.hasToken()&&(FROM_ADMIN||dcur.status==='pending'))return;
  const adm=adminView(dcur);
  if(BIZ_PAGE)setBack(adm);
  if(adm){$('dbody').removeAttribute('aria-busy');$('dtitle').textContent='Review '+dcur.name;drawReview();return}
  if(BIZ_PAGE)dov.classList.remove('review');
  const it=dcur,s=dRev.summary,n=s.count,avg=s.avg||0;
  $('dbody').removeAttribute('aria-busy');
  $('dtitle').textContent=it.name;
  if(BIZ_PAGE){document.title=it.name+' | the Board';dov.dataset.cat=it.cat||'Other'}
  const hls=hlList(it);
  const cc=CAT[it.cat]||CAT.Other,own=USER&&it.ownerId===USER.id,items=menuItems(it);
  $('dbody').innerHTML=`<div class="dcover" style="background:${cc.c}">${pics(it)[0]?`<img src="${esc(pics(it)[0])}" alt="" decoding="async">`:`<span class="pat">${svg(ICONS[cc.i],64,1.4)}</span>`}</div>
    <div class="dprof tw">${avatar(it,104)}<div class="dinfo"><p class="dname">${esc(it.name)}</p><span class="svc">${esc(it.sub||it.cat)}</span></div></div>
    ${BIZ_PAGE&&USER&&USER.admin?`<p class="adm-link"><a href="${esc(bizUrl(it.id))}&from=admin">Admin: warn or take down</a></p>`:''}
    <div class="stat-line">${n?`<span>${stars(avg,16)} <b>${avg.toFixed(1)}</b> from ${n} review${n>1?'s':''}</span>`:'<span>No reviews yet</span>'}${it.kind==='services'?replyLine(it.avgResponseSeconds):''}${whereText(it)?`<span class="rtime">${PIN_ICON}${esc(whereText(it))}</span>`:''}</div>
    ${own?`<p class="hint" style="margin:10px 0 0">This is your listing.${it.status==='pending'?' It’s waiting for approval, so only you can see it.':it.status==='closed'?' It’s hidden, so only you can see it. You can show it again from your dashboard.':''}</p>${CAN_EDIT?`<button class="btn dark sm" type="button" data-edit="${esc(it.id)}" style="margin-top:12px">Edit listing</button>`:''}`:`<button class="btn pink sm" type="button" data-dm="${esc(it.id)}" style="margin-top:12px">Message ${esc(it.name)}</button>`}
    <p style="margin:12px 0 0">${esc(it.desc)}</p>
    <div class="meta" style="margin-top:10px">${(it.meta||[]).map(m=>`<span>${esc(m)}</span>`).join('')}</div>
    ${(it.photos||[]).length?`<div class="dphotos">${it.photos.map((p,i)=>`<button type="button" data-p="${i}" aria-label="View photo ${i+1}"><img src="${esc(p)}" alt=""></button>`).join('')}</div>`:''}
    ${items.length?`<div class="dsec"><h3>Menu and prices</h3><div id="shop"></div></div>`:''}
    ${hls.length?`<div class="dsec"><h3>Highlights</h3><div class="hls" role="group" aria-label="Policies and fees. Opens full screen.">${hls.map((h,i)=>`<button class="hlb" type="button" data-hl="${i}" aria-haspopup="dialog"><span class="ring"><span class="in" style="background:${h.c}">${svg(ICONS[h.i],26,2)}</span></span><span>${esc(h.t)}</span></button>`).join('')}</div></div>`:''}
    <div class="dsec"><h3>Contact</h3><div class="contact" style="border:0;padding:0"><code>${esc(it.contact)}</code><button class="copy" type="button" data-copy="${esc(it.contact)}">Copy</button></div></div>
    <div class="dsec acc"><button class="acc-h" type="button" id="rev-t" aria-expanded="${revOpen}" aria-controls="rev-p"><span class="acc-n">Reviews</span><span class="acc-s">${n?`${stars(avg,14)} ${avg.toFixed(1)} (${n})`:'No reviews yet'}</span><svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
      <div class="acc-p" id="rev-p" ${revOpen?'':'hidden'}>
        ${n?`<div class="bars" aria-label="Rating breakdown">${[5,4,3,2,1].map(k=>{const c=s.counts[k]||0;return `<div class="rbar"><span>${k}</span><i><b style="width:${Math.round(c/n*100)}%"></b></i><em>${c}</em></div>`}).join('')}</div>`:''}
        ${n?dRev.items.map(r=>`<div class="rv">${stars(r.rating)}<p>${esc(r.text)}</p><small>${esc(r.author)} · ${esc(relTime(r.createdAt))}${r.example?' · Example':r.verified?' · Verified appointment':''}${r.mine?' · Your review':''}</small></div>`).join(''):'<p style="color:var(--muted);margin:10px 0 0">Be the first to leave a review.</p>'}
        ${reviewBox(it)}
      </div></div>
    ${items.length?`<div class="cartbar" id="cartbar" role="region" aria-label="Your basket" hidden><div><b id="cart-n"></b> <span id="cart-t"></span><small>${own?'This is what customers see. They send it to you.':'You pay the business directly, not here.'}</small></div><button class="link" type="button" id="cart-x">Empty</button><button class="btn" type="button" id="cart-go" ${own?'disabled':''}>Send request</button></div>`:''}`;
  drawCart();
  const dd=$('demo-done');
  if(dd)dd.addEventListener('click',()=>requireLogin(async()=>{
    const done=busy(dd);
    try{await API.demoAppointment(dcur.id);dRev=await API.reviews(dcur.id);revOpen=true;drawDetail();$('rv-s').focus();$('rv-s').scrollIntoView({block:'center'})}
    catch(e){done();say(errMsg(e))}
  }));
  const rf=$('rvf');
  if(rf)rf.addEventListener('submit',async e=>{
    e.preventDefault();
    const sc=+$('rv-s').value,t=$('rv-t').value.trim(),er=$('rv-e');
    const miss=[!sc&&'a rating',!t&&'a few words'].filter(Boolean);
    if(miss.length){er.textContent='Add '+miss.join(', ')+' to post.';er.hidden=false;return}
    const done=busy(rf.querySelector('button[type=submit]'),'Posting…');
    try{
      await API.postReview(dcur.id,{rating:sc,text:t});
      dRev=await API.reviews(dcur.id);revOpen=true;
      patchListing(dcur.id,{rating:dRev.summary.avg,reviewCount:dRev.summary.count});
      drawDetail();$('rev-t').focus();say('Review posted');
    }catch(err){
      done();er.textContent=errMsg(err);er.hidden=false;
      if(err.status===403||err.status===409){try{dRev=await API.reviews(dcur.id);drawDetail()}catch(_){}}
    }
  });
}
async function loadDetail(id){
  const seq=++dseq;drawDetailLoading();
  try{
    const [it,rev,adm]=await Promise.all([API.listing(id),API.reviews(id),USER&&USER.admin?API.adminListing(id).catch(()=>null):null]);
    if(seq!==dseq)return;
    dcur=it;dRev=rev;dAdm=adm;cartLoad(id);drawDetail();
    if(BIZ_PAGE&&revOpen&&!dJumped){dJumped=true;$('rev-t').scrollIntoView({block:'start'})}
  }catch(e){if(seq===dseq)drawDetailError(errMsg(e),id)}
}
function openDetail(id,openReviews){
  if(!BIZ_PAGE){location.href=bizUrl(id,openReviews);return}
  dopen=id;dcur=null;dRev=null;revOpen=!!openReviews;loadDetail(id);
}
/* Re-fetch the profile (for example after logging in, so review eligibility updates). */
function refreshDetail(){if(BIZ_PAGE&&dopen){dseq++;loadDetail(dopen)}}
if(BIZ_PAGE){
  const id=new URLSearchParams(location.search).get('id');
  if(id)openDetail(id,location.hash==='#reviews');
  else drawDetailError('This link is missing the business. Go back to the Board and pick one.',null);
}
if(dov)dov.addEventListener('click',e=>{
  const rt=e.target.closest('#rev-t');
  if(rt){revOpen=!revOpen;rt.setAttribute('aria-expanded',revOpen);$('rev-p').hidden=!revOpen;if(revOpen)$('rev-p').scrollIntoView({block:'nearest',behavior:'smooth'});return}
  const cb=e.target.closest('[data-cart]');if(cb){cartClick(cb);return}
  if(e.target.closest('#cart-x')){cart={};cartSave(dcur.id);drawCart();say('Basket emptied');return}
  const go=e.target.closest('#cart-go');if(go){cartSend(go);return}
  const ed=e.target.closest('[data-edit]');if(ed){openEdit(ed.dataset.edit,ed);return}
  const rw=e.target.closest('[data-rw]');if(rw){reviewDecide(rw);return}
  const au=e.target.closest('[data-auth]');if(au){openAuth('up',refreshDetail,au);return}
  const dm=e.target.closest('[data-dm]');if(dm){startDM(dm.dataset.dm,dm);return}
  const c=e.target.closest('[data-copy]');
  if(c){const v=c.dataset.copy;try{navigator.clipboard.writeText(v).then(()=>say('Copied '+v),()=>say('Select and copy it'))}catch(_){say('Select and copy it')}}
  const pb=e.target.closest('[data-p]');if(pb&&dcur)lbOpen(dcur.photos,pb);
  const h=e.target.closest('[data-hl]');if(h&&dcur)openStory(+h.dataset.hl,h);
});
/* ---------- photo viewer ---------- */
let lbList=[],lbI=0,lbOpener=null;
const lb=document.createElement('div');
lb.id='lb';lb.hidden=true;lb.setAttribute('role','dialog');lb.setAttribute('aria-modal','true');lb.setAttribute('aria-label','Photos');
lb.innerHTML='<button class="lbb" id="lb-x" type="button" aria-label="Close photos">&times;</button><button class="lbb" id="lb-p" type="button" aria-label="Previous photo">&#8249;</button><img id="lb-i" alt=""><button class="lbb" id="lb-n" type="button" aria-label="Next photo">&#8250;</button><div id="lb-c" aria-live="polite"></div>';
document.body.appendChild(lb);
function lbShow(){const i=$('lb-i');i.src=lbList[lbI];i.alt='Photo '+(lbI+1)+' of '+lbList.length;$('lb-c').textContent=(lbI+1)+' / '+lbList.length;const m=lbList.length<2;$('lb-p').hidden=m;$('lb-n').hidden=m}
function lbOpen(list,btn){lbList=list;lbI=0;lbOpener=btn;lb.hidden=false;lbShow();$('lb-x').focus()}
function lbClose(){lb.hidden=true;if(lbOpener&&lbOpener.focus)lbOpener.focus()}
$('lb-x').addEventListener('click',lbClose);
$('lb-p').addEventListener('click',()=>{lbI=(lbI+lbList.length-1)%lbList.length;lbShow()});
$('lb-n').addEventListener('click',()=>{lbI=(lbI+1)%lbList.length;lbShow()});
lb.addEventListener('click',e=>{if(e.target===lb)lbClose()});
document.addEventListener('keydown',e=>{
  if(lb.hidden)return;
  if(e.key==='Escape'){e.stopImmediatePropagation();lbClose()}
  else if(e.key==='ArrowLeft'&&lbList.length>1)$('lb-p').click();
  else if(e.key==='ArrowRight'&&lbList.length>1)$('lb-n').click();
  else if(e.key==='Tab'){e.preventDefault();e.stopImmediatePropagation();$('lb-x').focus()}
},true);

/* ---------- highlights viewer (full screen, story style) ---------- */
const sv=document.createElement('div');
sv.id='story';sv.hidden=true;sv.setAttribute('role','dialog');sv.setAttribute('aria-modal','true');sv.setAttribute('aria-label','Highlight');
sv.innerHTML='<button class="st-arrow" id="st-p" type="button" aria-label="Previous">&#8249;</button><div class="st-card" id="st-card"><div class="st-bars" id="st-bars"></div><div class="st-top"><span id="st-av"></span><div class="st-who"><b id="st-who"></b><small id="st-what"></small></div><button class="st-x" id="st-x" type="button" aria-label="Close highlight">&times;</button></div><div class="st-body" id="st-body" aria-live="polite"></div><button class="st-zone st-l" id="st-pz" type="button" aria-label="Previous slide" tabindex="-1"></button><button class="st-zone st-r" id="st-nz" type="button" aria-label="Next slide" tabindex="-1"></button></div><button class="st-arrow" id="st-n" type="button" aria-label="Next">&#8250;</button>';
document.body.appendChild(sv);
let stIt=null,stHs=[],stH=0,stS=0,stOpener=null;
function stDraw(){
  const h=stHs[stH];
  $('st-card').style.background=h.c;
  $('st-bars').innerHTML=h.slides.map((_,i)=>`<i class="${i<stS?'done':i===stS?'cur':''}"></i>`).join('');
  $('st-av').innerHTML=avatar(stIt,36);
  $('st-who').textContent=stIt.name;
  $('st-what').textContent=h.t+' · '+(stS+1)+' of '+h.slides.length;
  $('st-body').innerHTML=`<div class="st-slide">${h.slides[stS]}</div>`;
  sv.setAttribute('aria-label',h.t+' from '+stIt.name);
}
function stNext(){const h=stHs[stH];if(stS<h.slides.length-1)stS++;else if(stH<stHs.length-1){stH++;stS=0}else{stClose();return}stDraw()}
function stPrev(){if(stS>0)stS--;else if(stH>0){stH--;stS=0}stDraw()}
function openStory(i,btn){stIt=dcur;stHs=hlList(dcur);stH=i;stS=0;stOpener=btn;sv.hidden=false;stDraw();$('st-x').focus()}
function stClose(){sv.hidden=true;if(stOpener&&stOpener.isConnected)stOpener.focus()}
$('st-x').addEventListener('click',stClose);
$('st-nz').addEventListener('click',stNext);$('st-pz').addEventListener('click',stPrev);
$('st-n').addEventListener('click',stNext);$('st-p').addEventListener('click',stPrev);
sv.addEventListener('click',e=>{if(e.target===sv)stClose()});
let sx=null;
$('st-card').addEventListener('touchstart',e=>{sx=e.touches[0].clientX},{passive:true});
$('st-card').addEventListener('touchend',e=>{if(sx===null)return;const d=e.changedTouches[0].clientX-sx;sx=null;if(Math.abs(d)>60){d<0?stNext():stPrev()}});
document.addEventListener('keydown',e=>{
  if(sv.hidden)return;
  if(e.key==='Escape'){e.stopImmediatePropagation();stClose()}
  else if(e.key==='ArrowRight'){e.stopImmediatePropagation();stNext()}
  else if(e.key==='ArrowLeft'){e.stopImmediatePropagation();stPrev()}
  else if(e.key==='Tab'){
    e.stopImmediatePropagation();
    const f=[$('st-p'),$('st-x'),$('st-n')].filter(x=>x.offsetParent!==null);
    const i=f.indexOf(document.activeElement);e.preventDefault();
    f[(i+(e.shiftKey?f.length-1:1))%f.length].focus();
  }
},true);
