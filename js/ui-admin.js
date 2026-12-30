/* Admin page (admin.html): approve or remove listings that are waiting, and read reports.
   Only accounts in ADMIN_EMAILS see anything; the server checks this on every request. */
const AD={queue:null,open:{},ex:null};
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
      <button class="btn ghost sm" type="button" data-ad="removed">Remove</button>
    </div>
  </article>`;
}
function reportRow(r){
  const msgs=AD.open[r.id];
  return `<article class="paper adrow" data-report="${esc(r.id)}">
    <div class="adrow-main">
      <h3>${r.listingId?`<a href="${esc(bizUrl(r.listingId))}">${esc(r.listingName||'Listing')}</a>`:'Listing removed'}</h3>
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
  el.innerHTML=`<section aria-labelledby="ad-p"><h2 id="ad-p" class="adh">Waiting for approval <span class="adn">${q.pending.length}</span></h2>
      ${q.pending.length?q.pending.map(adminRow).join(''):'<div class="paper adempty"><p>Nothing to approve. New listings appear here before anyone else can see them.</p></div>'}</section>
    <section aria-labelledby="ad-r"><h2 id="ad-r" class="adh">Reports <span class="adn">${q.reports.length}</span></h2>
      ${q.reports.length?q.reports.map(reportRow).join(''):'<div class="paper adempty"><p>No open reports.</p></div>'}</section>
    <section aria-labelledby="ad-t"><h2 id="ad-t" class="adh">Test data</h2>
      <div class="paper adrow"><div class="adrow-main">
        <h3>Example businesses</h3>
        <p>${AD.ex==null?'…':AD.ex?`${AD.ex} example listing${AD.ex===1?' is':'s are'} on the Board, with made-up reviews. They’re labelled “Example”.`:'None on the Board.'}</p>
        <p class="admeta">For trying the site out before launch. <b>Remove them before real students use the Board</b>: made-up reviews shown to real customers are against UK consumer law.</p>
      </div><div class="adrow-act">
        ${AD.ex?'<button class="btn ghost sm" type="button" data-ex="remove">Remove examples</button>':'<button class="btn sm" type="button" data-ex="add">Add example businesses</button>'}
      </div></div></section>
    <p class="admeta adfoot">${q.liveCount} live listing${q.liveCount===1?'':'s'} on the Board.</p>`;
}
async function loadAdmin(){
  if(document.body.dataset.page!=='admin')return;
  AD.queue=null;drawAdmin();
  if(!USER||!USER.admin)return;
  try{const [q,ex]=await Promise.all([API.adminQueue(),API.adminExamples()]);AD.queue=q;AD.ex=ex.count;drawAdmin();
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
      try{const r=await API.adminSetExamples(x.dataset.ex);AD.ex=r.count;drawAdmin();say(x.dataset.ex==='add'?'Example businesses added':'Example businesses removed')}
      catch(err){done();say(errMsg(err))}
      return;
    }
    const a=e.target.closest('[data-ad]');
    if(a){
      const row=a.closest('[data-id]'),id=row.dataset.id,st=a.dataset.ad;
      if(st==='removed'&&!confirm('Remove this listing? It won’t be shown to anyone.'))return;
      const done=busy(a);
      try{await API.adminSetListing(id,{status:st});AD.queue.pending=AD.queue.pending.filter(l=>l.id!==id);if(st==='live')AD.queue.liveCount++;drawAdmin();say(st==='live'?'Approved. It’s live now.':'Removed')}
      catch(err){done();say(errMsg(err))}
      return;
    }
    const r=e.target.closest('[data-rd]');
    if(r){
      const id=r.closest('[data-report]').dataset.report,done=busy(r);
      try{
        if(r.dataset.rd==='read'){AD.open[id]=(await API.adminReport(id)).messages}
        else{await API.adminCloseReport(id);AD.queue.reports=AD.queue.reports.filter(x=>x.id!==id);say('Report closed')}
        drawAdmin();
      }catch(err){done();say(errMsg(err))}
    }
  });
  drawAdmin();
}
