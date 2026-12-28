/* Admin page (admin.html): approve or remove listings that are waiting, and read reports.
   Only accounts in ADMIN_EMAILS see anything; the server checks this on every request. */
const AD={queue:null,open:{}};
function adminRow(l){
  const o=l.owner,ph=l.photos||[];
  return `<article class="paper adrow" data-id="${esc(l.id)}">
    <div class="adrow-main">
      <h3>${esc(l.name)}</h3>
      <p class="admeta">${esc(l.sub||l.cat)}${l.area?` · ${esc(l.area)}`:''} · sent ${esc(relTime(l.createdAt))}</p>
      <p>${esc(l.desc)}</p>
      <p class="admeta">Contact: <code>${esc(l.contact)}</code>${o?`<br>Account: ${esc(o.name)} (${esc(o.email)})`:''}</p>
      ${ph.length?`<div class="adphotos">${ph.map(p=>`<img src="${esc(p)}" alt="" loading="lazy">`).join('')}</div>`:''}
    </div>
    <div class="adrow-act">
      <a class="btn ghost sm" href="${esc(bizUrl(l.id))}" target="_blank" rel="noopener">Preview</a>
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
    <p class="admeta adfoot">${q.liveCount} live listing${q.liveCount===1?'':'s'} on the Board.</p>`;
}
async function loadAdmin(){
  if(document.body.dataset.page!=='admin')return;
  AD.queue=null;drawAdmin();
  if(!USER||!USER.admin)return;
  try{AD.queue=await API.adminQueue();drawAdmin()}
  catch(e){$('admin').innerHTML=`<div class="paper adempty" role="alert"><p>${esc(errMsg(e))}</p><button class="btn ghost" type="button" data-ad-retry>Try again</button></div>`}
}
if(document.body.dataset.page==='admin'){
  $('admin').addEventListener('click',async e=>{
    if(e.target.closest('[data-ad-retry]')){loadAdmin();return}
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
