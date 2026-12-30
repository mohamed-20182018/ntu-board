/* Admin page (admin.html): approve or turn down new listings, read reports, warn owners and take pages down.
   Only accounts in ADMIN_EMAILS see anything; the server checks this on every request. */
const AD={queue:null,open:{},ex:null,pages:null,tab:'live',q:'',seq:0};
/* All pages: live or taken down, with search. Kept in its own box so typing in the search doesn't redraw it. */
function pageRow(l){
  const o=l.owner,src=l.avatar||pics(l)[0];
  return `<li class="adpage" data-pid="${esc(l.id)}">${avatar(Object.assign({},l,{avatar:src}),44)}<div class="grow"><b>${esc(l.name)}</b><small>${o?`${esc(o.name)} · ${esc(o.email)}`:'Example listing'}</small></div>
    ${l.warnings?`<span class="chip pending">${l.warnings} warning${l.warnings===1?'':'s'}</span>`:''}
    <div class="adpage-act"><a class="link" href="${esc(bizUrl(l.id))}&from=admin">Review</a>${o?'<button class="link" type="button" data-pg="warn">Warn</button>':''}${l.status==='closed'?'<span class="chip">Hidden by owner</span>':AD.tab==='live'?'<button class="btn ghost sm" type="button" data-pg="removed">Take down</button>':'<button class="btn ghost sm" type="button" data-pg="live">Put back</button>'}</div></li>`;
}
function drawPages(){
  const el=$('ad-list');if(!el)return;
  document.querySelectorAll('[data-pt]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.pt===AD.tab));
  const p=AD.pages;
  el.innerHTML=!p?'<p class="admeta">Loading…</p>':p.err?`<p role="alert">${esc(p.err)}</p>`:p.items.length?`<ul class="adpages">${p.items.map(pageRow).join('')}</ul>${p.more?'<p class="admeta">Showing the newest 50. Search to find others.</p>':''}`
    :`<p class="admeta">${AD.q?'Nothing matches that search.':AD.tab==='live'?'No live pages yet.':'Nothing has been taken down.'}</p>`;
}
async function loadPages(){
  const seq=++AD.seq;
  try{const r=await API.adminListings({status:AD.tab,q:AD.q});if(seq===AD.seq)AD.pages=r}
  catch(e){if(seq===AD.seq)AD.pages={err:errMsg(e)}}
  if(seq===AD.seq)drawPages();
}
function adminRow(l){
  const o=l.owner,ph=pics(l);
  return `<article class="paper adrow" data-id="${esc(l.id)}">
    <div class="adrow-main">
      <h3>${esc(l.name)}</h3>
      <p class="admeta">${esc(l.sub||l.cat)}${l.area?` · ${esc(l.area)}`:''} · sent ${esc(relTime(l.createdAt))}</p>
      <p>${esc(l.desc)}</p>
      <p class="admeta">Contact: <code>${esc(l.contact)}</code>${o?`<br>Account: ${esc(o.name)} (${esc(o.email)})`:''}</p>
      ${ph.length?`<div class="adphotos">${ph.map(p=>`<img src="${esc(p)}" alt="" loading="lazy">`).join('')}</div>`:''}
    </div>
    <div class="adrow-act">
      <a class="btn ghost sm" href="${esc(bizUrl(l.id))}&from=admin">Review</a>
      <button class="btn pink sm" type="button" data-ad="live">Approve</button>
      <button class="btn ghost sm" type="button" data-ad="removed">Turn down</button>
    </div>
  </article>`;
}
function editRow(l){
  const o=l.owner;
  return `<article class="paper adrow" data-edit-id="${esc(l.id)}"><div class="adrow-main">
      <span class="chip pending">Changes</span><h3>${esc(l.name)}</h3>
      <p>The owner changed: ${esc(l.changed.map(k=>DIFF_NAMES[k]||k).join(', ').toLowerCase())}. The page stays as it was until you approve.</p>
      ${o?`<p class="admeta">Account: ${esc(o.name)} (${esc(o.email)})</p>`:''}
    </div><div class="adrow-act"><a class="btn pink sm" href="${esc(bizUrl(l.id))}&from=admin">See changes</a></div></article>`;
}
function reportRow(r){
  const msgs=AD.open[r.id];
  return `<article class="paper adrow" data-report="${esc(r.id)}">
    <div class="adrow-main">
      <h3>${r.listingId?`<a href="${esc(bizUrl(r.listingId))}&from=admin">${esc(r.listingName||'Listing')}</a>`:'Listing removed'}</h3>
      <p class="admeta">Reported by ${esc(r.reporterName||'a deleted account')} · ${esc(relTime(r.createdAt))}</p>
      <p>${r.reason?esc(r.reason):'<span class="admeta">No reason given.</span>'}</p>
      ${msgs?`<div class="admsgs">${msgs.length?msgs.map(m=>`<p><b>${m.from==='business'?'Business':m.from==='client'?'Student':'Board'}:</b> ${esc(m.text)}</p>`).join(''):'<p class="admeta">No messages.</p>'}</div>`:''}
    </div>
    <div class="adrow-act">
      ${msgs?'':'<button class="btn ghost sm" type="button" data-rd="read">Read conversation</button>'}
      <button class="btn ghost sm" type="button" data-rd="close">Close report</button>
    </div>
  </article>`;
}
function drawAdmin(){
  const el=$('admin');if(!el)return;
  if(!USER){el.innerHTML='<div class="paper adempty"><p>Log in with an admin account to see this page.</p><button class="btn pink" type="button" data-auth="in">Log in</button></div>';return}
  if(!USER.admin){el.innerHTML='<div class="paper adempty"><p>This page is for the people who run the Board.</p><a class="btn ghost" href="index.html">Back to the Board</a></div>';return}
  const q=AD.queue;
  if(!q){el.innerHTML='<div class="paper adempty"><p>Loading…</p></div>';return}
  el.innerHTML=`<section aria-labelledby="ad-p"><h2 id="ad-p" class="adh">Waiting for approval <span class="adn">${q.pending.length+q.edits.length}</span></h2>
      ${q.pending.length+q.edits.length?q.pending.map(adminRow).join('')+q.edits.map(editRow).join(''):'<div class="paper adempty"><p>Nothing to approve. New listings and changes to live ones appear here before anyone else can see them.</p></div>'}</section>
    <section aria-labelledby="ad-r"><h2 id="ad-r" class="adh">Reports <span class="adn">${q.reports.length}</span></h2>
      ${q.reports.length?q.reports.map(reportRow).join(''):'<div class="paper adempty"><p>No open reports.</p></div>'}</section>
    <section aria-labelledby="ad-l"><h2 id="ad-l" class="adh">All pages</h2>
      <div class="paper adall"><div class="adall-top"><div class="mtog" role="group" aria-label="Which pages"><button type="button" data-pt="live">Live</button><button type="button" data-pt="removed">Taken down</button></div>
        <input type="search" id="ad-q" maxlength="80" aria-label="Search pages by business, owner or email" placeholder="Business, owner or email" value="${esc(AD.q)}"></div><div id="ad-list"></div></div></section>
    <section aria-labelledby="ad-t"><h2 id="ad-t" class="adh">Test data</h2>
      <div class="paper adrow"><div class="adrow-main">
        <h3>Example businesses</h3>
        <p>${AD.ex==null?'…':AD.ex?`${AD.ex} example listing${AD.ex===1?' is':'s are'} on the Board, with made-up reviews. They’re labelled “Example”.`:'None on the Board.'}</p>
        <p class="admeta">For trying the site out before launch. <b>Remove them before real students use the Board</b>: made-up reviews shown to real customers are against UK consumer law.</p>
      </div><div class="adrow-act">
        ${AD.ex?'<button class="btn ghost sm" type="button" data-ex="remove">Remove examples</button>':'<button class="btn sm" type="button" data-ex="add">Add example businesses</button>'}
      </div></div></section>
    <p class="admeta adfoot">${q.liveCount} live listing${q.liveCount===1?'':'s'} on the Board.</p>`;
  drawPages();
}
async function loadAdmin(){
  if(document.body.dataset.page!=='admin')return;
  AD.queue=null;drawAdmin();
  if(!USER||!USER.admin)return;
  try{const [q,ex]=await Promise.all([API.adminQueue(),API.adminExamples()]);AD.queue=q;AD.ex=ex.count;drawAdmin();loadPages();
    let f=null;try{f=sessionStorage.getItem('board.flash');sessionStorage.removeItem('board.flash')}catch(_){}
    if(f)say(f)}
  catch(e){$('admin').innerHTML=`<div class="paper adempty" role="alert"><p>${esc(errMsg(e))}</p><button class="btn ghost" type="button" data-ad-retry>Try again</button></div>`}
}
if(document.body.dataset.page==='admin'){
  $('admin').addEventListener('click',async e=>{
    if(e.target.closest('[data-ad-retry]')){loadAdmin();return}
    const x=e.target.closest('[data-ex]');
    if(x){
      if(x.dataset.ex==='remove'&&!confirm('Remove all example businesses and their reviews?'))return;
      const done=busy(x,x.dataset.ex==='add'?'Adding…':'Removing…');
      try{const r=await API.adminSetExamples(x.dataset.ex);AD.ex=r.count;drawAdmin();loadPages();say(x.dataset.ex==='add'?'Example businesses added':'Example businesses removed')}
      catch(err){done();say(errMsg(err))}
      return;
    }
    const a=e.target.closest('[data-ad]');
    if(a){
      const row=a.closest('[data-id]'),id=row.dataset.id,st=a.dataset.ad;
      if(st==='removed'){const l=AD.queue.pending.find(x=>x.id===id);adminNote(l,'removed',a,()=>{AD.queue.pending=AD.queue.pending.filter(x=>x.id!==id);refreshBadge();drawAdmin();loadPages();say(l.name+' was turned down')});return}
      const done=busy(a);
      try{await API.adminSetListing(id,{status:st,rev:AD.queue.pending.find(l=>l.id===id).rev});AD.queue.pending=AD.queue.pending.filter(l=>l.id!==id);if(st==='live')AD.queue.liveCount++;drawAdmin();loadPages();refreshBadge();say(st==='live'?'Approved. It’s live now.':'Removed')}
      catch(err){done();say(errMsg(err));if(err.status===409)loadAdmin()}
      return;
    }
    const pt=e.target.closest('[data-pt]');if(pt){AD.tab=pt.dataset.pt;AD.pages=null;drawPages();loadPages();return}
    const pg=e.target.closest('[data-pg]');
    if(pg){
      const id=pg.closest('[data-pid]').dataset.pid,l=AD.pages.items.find(x=>x.id===id),act=pg.dataset.pg;
      if(act==='live'){const done=busy(pg);try{await API.adminSetListing(id,{status:'live'});say(l.name+' is back on the Board');loadPages()}catch(err){done();say(errMsg(err))}return}
      adminNote(l,act,pg,()=>{say(act==='warn'?'Warning sent':l.name+' was taken down');loadPages()});return;
    }
    const r=e.target.closest('[data-rd]');
    if(r){
      const id=r.closest('[data-report]').dataset.report,done=busy(r);
      try{
        if(r.dataset.rd==='read'){AD.open[id]=(await API.adminReport(id)).messages}
        else{await API.adminCloseReport(id);AD.queue.reports=AD.queue.reports.filter(x=>x.id!==id);refreshBadge();say('Report closed')}
        drawAdmin();
      }catch(err){done();say(errMsg(err))}
    }
  });
  let qt;$('admin').addEventListener('input',e=>{if(e.target.id!=='ad-q')return;AD.q=e.target.value.trim();clearTimeout(qt);qt=setTimeout(loadPages,250)});
  drawAdmin();
}
