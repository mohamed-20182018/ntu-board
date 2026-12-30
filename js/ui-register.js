/* Register a business or a society, or edit one you already have (openEdit). Pictures upload as soon as they are picked (API.upload);
   "Post" then sends their ids with the form (API.createListing). Needs a signed-in user. */
const ov=$('overlay'),sheet=$('sheet'),stepEl=$('step'),bars=[...document.querySelectorAll('.progress i')];
const MAXPH=4;
let st={},opener=null;
const KINDS=[
  {k:'services',t:'A student business',s:'Hair, nails, food, photography and more',i:ICONS.pound,bg:'var(--note-y)'},
  {k:'socs',t:'A society',s:'Sport, culture, faith, tech, arts and more',i:ICONS.users,bg:'var(--note-g)'}
];

function openSheet(e){
  const btn=e&&e.currentTarget||document.activeElement;
  if(!USER){openAuth('up',()=>openSheet({currentTarget:btn}),btn);return}
  if(USER.type!=='business'){askUpgrade(()=>openSheet({currentTarget:btn}),btn);return}
  opener=btn;
  st={step:0,kind:null,name:'',cat:'',desc:'',meta:'',contact:'',agree:false,photos:[],pmsg:'',items:[{name:'',price:''},{name:'',price:''}],hl:[{title:'Policy',text:''}],sub:'',area:'',avatar:null,banner:null,up:0,posting:false,perr:'',result:null};
  ov.hidden=false;document.body.style.overflow='hidden';draw();
}
/* Editing: the same form, filled in with the listing. If the owner has changes waiting (or turned down), those are
   what they carry on from. Prices, area and removals show at once; new words and pictures are checked first. */
const CAN_EDIT=!API.isMock&&!API.isSupabase;
function formFrom(v){
  const items=[].concat(...(v.menu||[]).map(g=>(g.items||[]).map(i=>({name:i.name,price:String(i.price).replace(/[^\d.]/g,''),g:g.group||null}))));
  const hl=[].concat(v.policy?[{title:'Policy',text:v.policy}]:[],(v.sections||[]).filter(x=>x.items).map(x=>({title:x.title,text:x.items.join('\n')})));
  return {name:v.name,cat:v.cat,sub:v.sub||'',area:v.area||'',desc:v.desc,meta:(v.meta||[]).join(', '),contact:v.contact,avatar:v.avatar,banner:v.banner,photos:v.photos.slice(),
    items:items.length?items:[{name:'',price:''}],hl:hl.length?hl:[{title:'Policy',text:''}]};
}
async function openEdit(id,btn){
  const done=busy(btn,'Opening…');let e;
  try{e=await API.myListing(id)}catch(err){done();say(errMsg(err));return}
  done();opener=btn;
  st=Object.assign({step:1,kind:e.kind,agree:true,pmsg:'',up:0,posting:false,perr:'',result:null,edit:e},formFrom(e.draft||e.live));
  ov.hidden=false;document.body.style.overflow='hidden';draw();
}
function editNote(){
  const e=st.edit;if(!e)return '';
  const t=e.changes==='waiting'?'These are your changes that are waiting for approval. You can keep editing them.'
    :e.changes==='declined'?'These are your changes that weren’t approved. Fix them and send them again.':'';
  return t?`<p class="ednote">${t} <button class="link" type="button" id="ed-live">Go back to what’s live</button></p>`:'';
}
function closeSheet(){ov.hidden=true;document.body.style.overflow='';if(opener&&opener.focus)opener.focus()}
/* one listener for the whole page, so buttons added later (like on the home page lists) work too */
document.addEventListener('click',e=>{const b=e.target.closest('[data-open-register]');if(b)openSheet({currentTarget:b})});
$('close').addEventListener('click',closeSheet);
ov.addEventListener('click',e=>{if(e.target===ov)closeSheet()});
document.addEventListener('keydown',e=>{
  if(ov.hidden||!aov.hidden)return;
  if(e.key==='Escape'){closeSheet();return}
  if(e.key!=='Tab')return;
  const f=[...sheet.querySelectorAll('button,input,select,textarea')].filter(el=>!el.disabled&&el.offsetParent!==null);
  if(!f.length)return;
  const a=f[0],z=f[f.length-1];
  if(e.shiftKey&&document.activeElement===a){e.preventDefault();z.focus()}
  else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus()}
});

function subOpts(){return (SUBS[st.cat]||[]).concat(['Other']).map(c=>`<option ${st.sub===c?'selected':''}>${c}</option>`).join('')}
/* Price list rows and highlights, typed in the form. Prices are plain numbers so customers can add items to a basket. */
const MAXITEMS=30,MAXHL=6,PRICE_RE=/^£?\s*\d{1,4}(\.\d{1,2})?$/;
const HL_IDEAS=[['Policy','Over 10 minutes late and a late fee applies'],['Deposit','£5 deposit to hold your slot'],['Cancellations','Tell me at least 24 hours before'],['Aftercare','How to look after it at home']];
const filledItems=()=>st.items.filter(i=>i.name.trim()||i.price.trim());
const filledHl=()=>st.hl.filter(h=>h.text.trim());
const menuOf=()=>{const items=filledItems().map(i=>({name:i.name.trim(),price:'£'+i.price.replace(/[£\s]/g,'')}));if(!items.length)return [];
  /* keep the headings a listing already has: neighbours with the same one go together */
  const out=[];filledItems().forEach((x,n)=>{const g=x.g||null,last=out[out.length-1];last&&last.group===g?last.items.push(items[n]):out.push({group:g,items:[items[n]]})});return out};
const hlLines=h=>h.text.split('\n').map(x=>x.trim()).filter(Boolean);
const isPolicy=h=>h.title.trim().toLowerCase()==='policy';
const fromOf=()=>{const v=filledItems().filter(i=>i.g!=='Add-ons').map(i=>parseFloat(i.price.replace(/[£\s]/g,''))).filter(n=>!isNaN(n));if(!v.length)return null;const m=Math.min(...v);return 'From £'+(Number.isInteger(m)?m:m.toFixed(2))};
function rowsError(){
  for(const i of filledItems()){
    if(!i.name.trim())return 'Add a name for the item priced '+i.price.trim()+'.';
    if(!PRICE_RE.test(i.price.trim()))return `Add a price in pounds for "${i.name.trim()}", like 25 or 12.50.`;
  }
  const h=filledHl().find(x=>!x.title.trim());if(h)return 'Give each highlight a title.';
  if(filledHl().some(x=>hlLines(x).length>6))return 'A highlight can have up to 6 lines.';
  if(filledHl().some(x=>!isPolicy(x)&&hlLines(x).some(l=>l.length>200)))return 'Keep each highlight line under 200 characters.';
  return '';
}
const itemRow=(i,n)=>`<div class="prow" data-item="${n}"><input type="text" class="p-n" maxlength="80" aria-label="Item ${n+1} name" placeholder="${n?'e.g. Line up':'e.g. Fade'}" value="${esc(i.name)}"><span class="p-p"><span aria-hidden="true">£</span><input type="text" inputmode="decimal" maxlength="8" aria-label="Item ${n+1} price in pounds" placeholder="${n?'10':'25'}" value="${esc(i.price)}"></span><button class="p-x" type="button" data-itemrm="${n}" aria-label="Remove item ${n+1}">&times;</button></div>`;
const hlRow=(h,n)=>`<div class="hrow" data-hlr="${n}"><div class="hrow-t"><input type="text" maxlength="30" aria-label="Highlight ${n+1} title" placeholder="Title, e.g. Parking" value="${esc(h.title)}"><button class="p-x" type="button" data-hlrm="${n}" aria-label="Remove highlight ${n+1}">&times;</button></div><textarea maxlength="400" aria-label="Highlight ${n+1} text" placeholder="${esc((HL_IDEAS.find(x=>x[0]===h.title)||['','What customers should know. A new line makes a new slide.'])[1])}">${esc(h.text)}</textarea></div>`;
const metaList=s=>s.split(',').map(x=>x.trim()).filter(Boolean);
function save(){for(const k of ['name','cat','sub','area','desc','meta','contact']){const el=$('r-'+k);if(el)st[k]=el.value}
  const it=stepEl.querySelectorAll('[data-item]');if(it.length){const was=st.items;st.items=[...it].map((r,n)=>{const f=r.querySelectorAll('input');return {name:f[0].value,price:f[1].value.replace(/£/g,'').trim(),g:was[n]&&was[n].g||null}})}
  const hl=stepEl.querySelectorAll('[data-hlr]');if(hl.length)st.hl=[...hl].map(r=>({title:r.querySelector('input').value,text:r.querySelector('textarea').value}));
}

async function pickAvatar(f){
  save();
  if(!/^image\/(jpeg|png|webp)$/.test(f.type)||f.size>15e6){st.pmsg='Profile picture must be a JPG, PNG or WebP under 15MB.';draw();return}
  st.up++;st.pmsg='Uploading picture…';draw();
  try{const blob=await shrinkSquare(f);const r=await API.upload(blob,'avatar');st.avatar={id:r.id,url:r.url};st.pmsg=''}
  catch(e){st.pmsg=e&&e.status?errMsg(e):'That picture could not be read.'}
  st.up--;draw();$('r-avatar')&&$('r-avatar').focus();
}
async function pickBanner(f){
  save();
  if(!/^image\/(jpeg|png|webp)$/.test(f.type)||f.size>15e6){st.pmsg='Cover picture must be a JPG, PNG or WebP under 15MB.';draw();return}
  st.up++;st.pmsg='Uploading cover…';draw();
  try{const blob=await shrinkBanner(f);const r=await API.upload(blob,'banner');st.banner={id:r.id,url:r.url};st.pmsg=''}
  catch(e){st.pmsg=e&&e.status?errMsg(e):'That picture could not be read.'}
  st.up--;draw();$('r-banner')&&$('r-banner').focus();
}
async function pickPhotos(files){
  save();let msg='';st.up++;st.pmsg='Uploading…';draw();
  for(const f of files){
    if(st.photos.length>=MAXPH){msg='Max '+MAXPH+' photos.';break}
    if(!/^image\/(jpeg|png|webp|gif)$/.test(f.type)){msg='Only JPG, PNG, WebP or GIF images.';continue}
    if(f.size>15e6){msg='One photo was over 15MB and was skipped.';continue}
    try{const blob=await shrink(f);const r=await API.upload(blob,'photo');st.photos.push({id:r.id,url:r.url})}
    catch(e){msg=e&&e.status?errMsg(e):'One photo could not be read.'}
  }
  st.up--;st.pmsg=st.up?'Uploading…':msg;draw();
  const n=$('r-photos');(n&&!n.closest('[hidden]')?n:stepEl.querySelector('.ph button')||$('r-name')).focus();
}

function draw(){
  bars.forEach((b,i)=>{b.classList.toggle('on',i<=st.step);b.hidden=!!st.edit&&i===0});
  const title=$('sheet-title');
  if(st.step===0){
    title.textContent='What are you registering?';
    stepEl.innerHTML=`<div class="choices">${KINDS.map(k=>`<button class="choice" type="button" data-kind="${k.k}" aria-pressed="${st.kind===k.k}"><span class="ic" style="background:${k.bg}">${svg(k.i,22,2)}</span><span><strong>${k.t}</strong><span class="s">${k.s}</span></span></button>`).join('')}</div>
      <div class="row-btns"><span></span><button class="btn pink" type="button" id="next0" ${st.kind?'':'disabled'}>Next</button></div>`;
    stepEl.querySelectorAll('.choice').forEach(c=>c.addEventListener('click',()=>{st.kind=c.dataset.kind;draw();stepEl.querySelector(`[data-kind="${st.kind}"]`).focus()}));
    $('next0').addEventListener('click',()=>{if(st.kind){st.step=1;draw()}});
  }else if(st.step===1){
    const soc=st.kind==='socs',off=st.kind==='official',svc=st.kind==='services';
    title.textContent=st.edit?'Edit '+(st.edit.live.name):soc?'Tell us about your society':off?'Your notice':'Tell us about your business';
    stepEl.innerHTML=`<form id="f" novalidate>${editNote()}
      <div class="f"><label for="r-name">${soc?'Society name':off?'Notice title':'Business name'}</label><input type="text" id="r-name" maxlength="80" value="${esc(st.name)}" placeholder="${soc?'e.g. Chess Society':off?'e.g. Reading week library hours':'e.g. Lashes by Zara'}"></div>
      <div class="f"><label for="r-cat">Category</label><select id="r-cat"><option value="">Choose one</option>${CATS[st.kind].map(c=>`<option ${st.cat===c?'selected':''}>${c}</option>`).join('')}</select></div>
      ${svc?`<div class="f"${API.isSupabase?' hidden':''}><span class="lbl" id="bn-l">Cover picture <span class="hint">optional, the wide image at the top of your profile</span></span>
        <div class="bnpick" style="background:${(CAT[st.cat]||CAT.Other).c}">${st.banner?`<img src="${esc(st.banner.url)}" alt="Your cover picture">`:''}</div>
        <div class="avpick" style="margin-top:8px"><label class="addph"><input type="file" id="r-banner" accept="image/jpeg,image/png,image/webp" aria-describedby="bn-l"><span>${st.banner?'Change cover':'+ Add cover'}</span></label>${st.banner?'<button class="link" type="button" id="bn-rm">Remove</button>':''}</div></div>
      <div class="f"><label for="r-area">Where you're based <span class="hint">used to show you to students nearby</span></label><select id="r-area"><option value="">Choose one</option>${AREAS.map(a=>`<option ${st.area===a?'selected':''}>${a}</option>`).join('')}</select></div>
      <div class="f"><label for="r-sub">Type of service <span class="hint">what you do, e.g. Barbers or Braids</span></label><select id="r-sub"><option value="">Choose one</option>${subOpts()}</select></div>
      <div class="f"${API.isSupabase?' hidden':''}><span class="lbl" id="av-l">Profile picture <span class="hint">optional, a logo or a face. You can add one later.</span></span>
        <div class="avpick">${avatar({name:st.name||'You',cat:st.cat||'Other',avatar:st.avatar&&st.avatar.url},64)}<label class="addph"><input type="file" id="r-avatar" accept="image/jpeg,image/png,image/webp" aria-describedby="av-l"><span>${st.avatar?'Change picture':'+ Add picture'}</span></label>${st.avatar?'<button class="link" type="button" id="av-rm">Remove</button>':''}</div></div>`:''}
      <div class="f"><label for="r-desc">${soc?'What you get up to':off?'Details':'What you offer'} <span class="hint">(one or two lines)</span></label><textarea id="r-desc" maxlength="200">${esc(st.desc)}</textarea></div>
      <div class="f"><label for="r-meta">${soc?'When and where you meet':off?'Where it applies':'Where and when'} <span class="hint">separate with commas</span></label><input type="text" id="r-meta" value="${esc(st.meta)}" placeholder="${soc?'Wed 6pm, city centre':off?'Online':'City centre, evenings'}"></div>
      ${svc?`<div class="f" role="group" aria-labelledby="p-l"><span class="lbl" id="p-l">Price list <span class="hint">customers add these to their basket</span></span>
        ${st.items.map(itemRow).join('')}<button class="link" type="button" id="p-add" ${st.items.length>=MAXITEMS?'hidden':''}>+ Add another item</button></div>
      <div class="f" role="group" aria-labelledby="hl-l"><span class="lbl" id="hl-l">Highlights <span class="hint">optional, the round buttons on your page. Good for your policies.</span></span>
        ${st.hl.map(hlRow).join('')}<div class="hl-add" id="hl-add" ${st.hl.length>=MAXHL?'hidden':''}>${HL_IDEAS.filter(x=>!st.hl.some(h=>h.title===x[0])).map(x=>`<button type="button" class="chipbtn" data-hladd="${x[0]}">+ ${x[0]}</button>`).join('')}<button type="button" class="chipbtn" data-hladd="">+ Your own</button></div></div>`:''}
      <div class="f"><label for="r-contact">${off?'Posted by':'How people reach you'} <span class="hint">${off?'your department':'Instagram, email or phone'}</span></label><input type="text" id="r-contact" maxlength="120" value="${esc(st.contact)}" placeholder="${off?'Students’ union advice team':'@yourhandle'}"></div>
      <div class="f"${API.isSupabase?' hidden':''}><span class="lbl" id="ph-l">Photos <span class="hint">optional, up to 4. Show your work.</span></span>
        <label class="addph" ${st.photos.length>=MAXPH?'hidden':''}><input type="file" id="r-photos" accept="image/jpeg,image/png,image/webp,image/gif" multiple aria-describedby="ph-l"><span>+ Add photos</span></label>
        <p class="hint ${st.up?'upnote':''}" id="ph-m" role="status">${esc(st.pmsg)}</p>
        <div class="photos">${st.photos.map((p,i)=>`<div class="ph"><img src="${esc(p.url)}" alt="Photo ${i+1}"><button type="button" data-rm="${i}" aria-label="Remove photo ${i+1}">&times;</button></div>`).join('')}</div>
      </div>
      <p class="err" id="err" role="alert" hidden></p>
      <div class="row-btns"><button type="button" class="btn ghost" id="back">${st.edit?'Cancel':'Back'}</button><button class="btn pink" type="submit" ${st.up?'disabled':''}>${st.up?'Uploading…':'Preview'}</button></div>
    </form>`;
    if(svc){
      $('r-cat').addEventListener('change',()=>{save();st.sub='';draw();$('r-cat').focus()});
      $('r-avatar').addEventListener('change',e=>{const f=e.target.files[0];if(f)pickAvatar(f)});
      $('r-banner').addEventListener('change',e=>{const f=e.target.files[0];if(f)pickBanner(f)});
      const brm=$('bn-rm');if(brm)brm.addEventListener('click',()=>{save();st.banner=null;draw();$('r-banner').focus()});
      const at=(sel,n)=>{const a=stepEl.querySelectorAll(sel);const el=a[Math.min(n,a.length-1)];if(el)el.focus()};
      const addItem=()=>{save();if(st.items.length<MAXITEMS)st.items.push({name:'',price:''});draw();at('.p-n',1e9)};
      $('p-add').addEventListener('click',addItem);
      stepEl.querySelectorAll('.p-p input').forEach(el=>el.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addItem()}}));
      stepEl.querySelectorAll('[data-itemrm]').forEach(b=>b.addEventListener('click',()=>{save();const n=+b.dataset.itemrm;st.items.splice(n,1);if(!st.items.length)st.items.push({name:'',price:''});draw();at('.p-n',n)}));
      stepEl.querySelectorAll('[data-hladd]').forEach(b=>b.addEventListener('click',()=>{save();st.hl.push({title:b.dataset.hladd,text:''});draw();at(b.dataset.hladd?'.hrow textarea':'.hrow-t input',1e9)}));
      stepEl.querySelectorAll('[data-hlrm]').forEach(b=>b.addEventListener('click',()=>{save();st.hl.splice(+b.dataset.hlrm,1);draw();$('hl-add').querySelector('button')?.focus()}));
      const rm=$('av-rm');if(rm)rm.addEventListener('click',()=>{save();st.avatar=null;draw();$('r-avatar').focus()});
    }
    $('r-photos').addEventListener('change',e=>{const files=[...e.target.files];if(files.length)pickPhotos(files)});
    stepEl.querySelectorAll('[data-rm]').forEach(b=>b.addEventListener('click',()=>{save();st.photos.splice(+b.dataset.rm,1);st.pmsg='';draw();(stepEl.querySelector('.ph button')||$('r-photos')).focus()}));
    $('back').addEventListener('click',()=>{if(st.edit){closeSheet();return}save();st.step=0;draw()});
    const gl=$('ed-live');if(gl)gl.addEventListener('click',()=>{Object.assign(st,formFrom(st.edit.live));draw()});
    $('f').addEventListener('submit',e=>{
      e.preventDefault();save();
      const miss=[['name','a name'],['cat','a category']].concat(svc?[['area','where you\'re based']]:[]).concat([['desc','a short description'],['contact',off?'who it’s from':'a way to contact you']]).filter(([k])=>!st[k].trim()).map(x=>x[1]);
      const er=$('err');
      if(miss.length){er.textContent='Add '+miss.join(', ')+' to continue.';er.hidden=false;return}
      const re=svc?rowsError():'';if(re){er.textContent=re;er.hidden=false;return}
      st.step=2;draw();
    });
  }else if(st.step===2){
    title.textContent='Here’s how it’ll look';
    const item={id:'preview',kind:st.kind,name:st.name,cat:st.cat,sub:st.sub,desc:st.desc,meta:metaList(st.meta),contact:st.contact,preview:true,avatar:st.avatar&&st.avatar.url,banner:st.banner&&st.banner.url,photos:st.photos.map(p=>p.url),area:st.kind==='services'?st.area:null,from:st.kind==='services'?fromOf():null,rating:st.edit?st.edit.rating:null,reviewCount:st.edit?st.edit.reviewCount:0};
    stepEl.innerHTML=`<div class="preview-label">Preview</div><div style="pointer-events:none">${cardHTML(item)}</div>
      ${st.edit?`<p class="ednote">${!st.edit.review?'Your changes will show straight away.':st.edit.status==='pending'?'This listing is still waiting for approval. We’ll check this new version.':'Price and area changes, and anything you’ve taken off, show straight away. New words and pictures are checked first, and your page stays as it is until then.'}</p>`:''}
      <label class="check" for="r-agree" ${st.edit?'hidden':''}><input type="checkbox" id="r-agree" ${st.agree?'checked':''}><span>I confirm these are real contact details and I understand the Board is a listings platform only. It doesn’t vet or endorse anyone’s product or service.</span></label>
      <p class="err" id="err2" role="alert" ${st.perr?'':'hidden'}>${esc(st.perr||'Tick the box to post your listing.')}</p>
      <div class="row-btns"><button class="btn ghost" type="button" id="back2">Edit</button><button class="btn pink" type="button" id="post">${st.edit?'Save changes':'Post to the Board'}</button></div>`;
    $('back2').addEventListener('click',()=>{st.step=1;st.perr='';draw()});
    $('r-agree').addEventListener('change',e=>{st.agree=e.target.checked});
    $('post').addEventListener('click',async e=>{
      if(!st.agree){st.perr='';$('err2').textContent='Tick the box to post your listing.';$('err2').hidden=false;return}
      const done=busy(e.currentTarget,st.edit?'Saving…':'Posting…');$('back2').disabled=true;
      try{
        const body={kind:st.kind,name:st.name.trim(),cat:st.cat,sub:st.sub||null,desc:st.desc.trim(),meta:metaList(st.meta),contact:st.contact.trim(),
          menu:st.kind==='services'?menuOf():[],
          policy:st.kind==='services'?(filledHl().filter(isPolicy).map(h=>h.text.trim()).join('\n')||null):null,
          sections:st.kind==='services'?filledHl().filter(h=>!isPolicy(h)).map(h=>({title:h.title.trim(),items:hlLines(h)})):[],area:st.kind==='services'?st.area:null,avatarId:st.avatar?st.avatar.id:null,bannerId:st.banner?st.banner.id:null,photoIds:st.photos.map(p=>p.id)};
        st.result=st.edit?await API.saveListing(st.edit.id,body):await API.createListing(body);
      }catch(err){
        done();$('back2').disabled=false;st.perr=errMsg(err);const er=$('err2');er.textContent=st.perr;er.hidden=false;return;
      }
      st.perr='';st.step=3;draw();
      if(st.edit){if(BIZ_PAGE)refreshDetail();else if(document.body.dataset.page==='profile')loadProfile();else if($('browse'))loadListings();return}
      /* show the new listing on the Board and refresh the counts */
      B.tab=st.kind;B.cat=null;B.sub=null;q.value='';loadListings();loadMeta();
    });
  }else{
    const r=st.result||{},pending=r.status==='pending';
    if(st.edit){
      const w=r.waiting||pending;
      title.textContent=w?'Sent for approval':'Changes saved';
      stepEl.innerHTML=`<div class="done"><div class="big-pin" aria-hidden="true"></div>
        <p style="margin:0 0 6px;font-weight:700;font-size:18px">${w?'We’ll check your changes.':r.status==='closed'?'Your page is updated.':'Your page is up to date.'}</p>
        <p style="margin:0;color:var(--muted)">${pending?'Your listing is still waiting for approval, with your new version.':r.waiting?'Your page stays as it is until they’re approved. Any price changes show now.':r.status==='closed'?'It’s hidden, so customers won’t see it until you show it again.':'Customers can see your changes now.'}</p>
        <div class="row-btns" style="justify-content:center"><button class="btn" type="button" id="see">Done</button></div></div>`;
      $('see').addEventListener('click',closeSheet);title.focus({preventScroll:true});return;
    }
    title.textContent=pending?'Sent for review':'You’re on the Board';
    stepEl.innerHTML=`<div class="done"><div class="big-pin" aria-hidden="true"></div>
      <p style="margin:0 0 6px;font-weight:700;font-size:18px">${esc(r.name||st.name)} ${pending?'is waiting for approval.':'is pinned.'}</p>
      <p style="margin:0;color:var(--muted)">${pending?'Once it has been approved it will show for every student.':'Students can find it now.'}${API.isMock?' Demo: it is saved in this browser only.':''}</p>
      <div class="row-btns" style="justify-content:center"><button class="btn" type="button" id="see">${pending?'Done':'See my listing'}</button></div></div>`;
    $('see').addEventListener('click',()=>{closeSheet();if(pending)return;if($('browse'))$('browse').scrollIntoView({behavior:'smooth'});else location.href='discover.html'});
  }
  title.focus({preventScroll:true});
}
