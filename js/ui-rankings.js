/* Rankings page (rankings.html): the best businesses this week (most reviews in the last 7 days)
   and of all time (weighted rating), optionally for one category. Data: API.rankings. */
const RK={period:'week',cat:'',seq:0};
const RK_CATS=['','Hair','Nails','Food','Photography'];
function rkScore(x){
  if(RK.period==='week')return `${x.weekRating!=null?`${stars(x.weekRating,13)} <b>${x.weekRating.toFixed(1)}</b>`:''} <span>${x.weekReviews} review${x.weekReviews===1?'':'s'} this week</span>`;
  return `${stars(x.rating,13)} <b>${x.rating.toFixed(1)}</b> <span>from ${x.reviewCount} review${x.reviewCount===1?'':'s'}</span>`;
}
function rkPhoto(x,cls){
  const c=CAT[x.cat]||CAT.Other,src=x.avatar||(x.photos||[])[0];
  return `<span class="${cls}" aria-hidden="true">${src?`<img src="${esc(src)}" alt="" loading="lazy" decoding="async">`:`<b style="background:${c.c}">${esc(initials(x.name))}</b>`}</span>`;
}
function rkPodium(x){
  return `<li><a class="rk-note" data-cat="${esc(x.cat)}" data-rank="${x.rank}" href="${esc(bizUrl(x.id))}">
    <span class="rk-n" aria-label="Number ${x.rank}">${x.rank}</span>${rkPhoto(x,'rk-ph')}
    <span class="rk-sub">${esc(x.sub||x.cat)}${whereText(x)?` · ${esc(whereText(x))}`:''}</span>
    <b class="rk-name">${esc(x.name)}</b><span class="rk-score">${rkScore(x)}</span></a></li>`;
}
function rkRow(x){
  return `<li><a class="rk-row" href="${esc(bizUrl(x.id))}"><span class="rk-n" aria-label="Number ${x.rank}">${x.rank}</span>${rkPhoto(x,'rk-av')}
    <span class="rk-t"><b>${esc(x.name)}</b><span>${esc(x.sub||x.cat)}${whereText(x)?` · ${esc(whereText(x))}`:''}</span></span>
    <span class="rk-score">${rkScore(x)}</span></a></li>`;
}
function drawRankChrome(){
  $('rk-period').innerHTML=[['week','This week'],['all','All time']].map(([k,t])=>`<button class="lane" type="button" data-period="${k}" aria-pressed="${RK.period===k}"><h3>${t}</h3></button>`).join('');
  $('rk-cats').innerHTML=RK_CATS.map(c=>`<button class="typebtn" type="button" data-rcat="${c}" ${c?`data-cat="${c}"`:''} aria-pressed="${RK.cat===c}">${c||'Everything'}</button>`).join('');
  $('rk-how').textContent=RK.period==='week'
    ?'Ranked by how many reviews each business got in the last 7 days, then by their rating that week.'
    :'Ranked by rating, weighted by number of reviews, so a couple of 5-star reviews can’t beat dozens of 4.8s.';
}
async function loadRankings(){
  if(!$('rk-list'))return;
  const seq=++RK.seq;drawRankChrome();
  $('rk-list').innerHTML='<div class="paper rk-empty"><p>Loading…</p></div>';
  try{
    const r=await API.rankings({period:RK.period,category:RK.cat||undefined});
    if(seq!==RK.seq)return;
    const items=r.items||[];
    if(!items.length){
      $('rk-list').innerHTML=`<div class="paper rk-empty"><p>${RK.period==='week'?'No reviews yet this week'+(RK.cat?' in '+esc(RK.cat):'')+'.':'No reviewed businesses'+(RK.cat?' in '+esc(RK.cat):'')+' yet.'}</p>${RK.period==='week'?'<button class="btn" type="button" data-period="all">See the all-time ranking</button>':'<a class="btn" href="discover.html">Discover businesses</a>'}</div>`;
      return;
    }
    $('rk-list').innerHTML=`<ol class="rk-podium">${items.slice(0,3).map(rkPodium).join('')}</ol>${items.length>3?`<div class="paper rk-sheet"><ol class="rk-rows" start="4">${items.slice(3).map(rkRow).join('')}</ol></div>`:''}`;
  }catch(e){if(seq===RK.seq)$('rk-list').innerHTML=`<div class="paper rk-empty" role="alert"><p>${esc(errMsg(e))}</p><button class="btn" type="button" data-rk-retry>Try again</button></div>`}
}
if(document.body.dataset.page==='rankings'){
  document.addEventListener('click',e=>{
    const p=e.target.closest('[data-period]');if(p){RK.period=p.dataset.period;loadRankings();return}
    const c=e.target.closest('[data-rcat]');if(c){RK.cat=c.dataset.rcat;loadRankings();return}
    if(e.target.closest('[data-rk-retry]'))loadRankings();
  });
  const q=new URLSearchParams(location.search);
  if(q.get('period')==='all')RK.period='all';
  if(RK_CATS.includes(q.get('cat')||''))RK.cat=q.get('cat')||'';
  loadRankings();
}
