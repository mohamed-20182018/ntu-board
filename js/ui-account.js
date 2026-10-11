/* verify.html and reset.html: the pages the links in our emails open.
   The one-time token is in the #fragment of the link, which browsers never send to any server or in a Referer header.
   It is removed from the address bar straight away so it doesn't stay in the browser history. */
(function(){
  const page=document.body.dataset.page;
  if(page!=='verify'&&page!=='reset')return;
  const box=$('acct');
  const m=/(?:^#|&)token=([A-Za-z0-9_-]{20,100})(?:&|$)/.exec(location.hash);
  const tok=m?m[1]:null;
  history.replaceState(null,'',location.pathname);
  const first=u=>esc(String(u.name||'').split(' ')[0]);
  const fail=(title,msg,btn)=>{
    box.innerHTML=`<h2>${title}</h2><p>${esc(msg)}</p><div class="row-btns" style="justify-content:flex-start;margin-top:14px">${btn}</div>`;
  };

  if(page==='verify'){
    if(!tok){fail('That link is incomplete','Open the link from the email again, or copy the whole link into your browser.','<button class="btn pink" type="button" data-auth="in">Log in</button>');return}
    box.innerHTML='<p>Confirming your email…</p>';
    API.verifyEmail(tok).then(u=>{
      setUser(u);
      box.innerHTML=`<h2>You’re in, ${first(u)}</h2><p>Your email is confirmed and you’re logged in.</p>
        <div class="row-btns" style="justify-content:flex-start;margin-top:14px"><a class="btn pink" href="index.html#browse">Browse the Board</a>${u.type==='business'?'<button class="btn" type="button" id="acct-list">List your business</button>':''}</div>`;
    },err=>fail('That link didn’t work',errMsg(err),'<button class="btn pink" type="button" data-auth="in">Log in</button>'));
  }

  if(page==='reset'){
    if(!tok){fail('That link is incomplete','Open the link from the email again, or ask for a new one.','<button class="btn pink" type="button" data-auth="forgot">Ask for a new link</button>');return}
    const draw=msg=>{
      box.innerHTML=`<form id="rs-form" novalidate>
        <p style="margin:0 0 14px">Choose a new password. You’ll be logged out everywhere else.</p>
        <div class="f"><label for="rs-pw">New password <span class="hint">at least 8 characters</span></label><input type="password" id="rs-pw" autocomplete="new-password" maxlength="128"></div>
        <div class="f"><label for="rs-pw2">Type it again</label><input type="password" id="rs-pw2" autocomplete="new-password" maxlength="128"></div>
        <p class="err" id="rs-err" role="alert" ${msg?'':'hidden'}>${esc(msg||'')}</p>
        <div class="row-btns" style="justify-content:flex-start"><button class="btn pink" type="submit">Save new password</button></div>
      </form>`;
    };
    draw();
    box.addEventListener('submit',async e=>{
      e.preventDefault();
      const pw=$('rs-pw').value,pw2=$('rs-pw2').value;
      if(pw.length<8){draw('Use a password of at least 8 characters.');$('rs-pw').focus();return}
      if(pw!==pw2){draw('The two passwords don’t match.');$('rs-pw2').focus();return}
      const done=busy(e.target.querySelector('button[type=submit]'),'Saving…');
      try{
        const u=await API.resetPassword(tok,pw);
        setUser(u);
        box.innerHTML=`<h2>Password changed</h2><p>You’re logged in as ${first(u)}. Any other devices have been logged out.</p>
          <div class="row-btns" style="justify-content:flex-start;margin-top:14px"><a class="btn pink" href="index.html#browse">Browse the Board</a></div>`;
      }catch(err){
        done();
        if(err.code==='invalid_token')fail('That link didn’t work',errMsg(err),'<button class="btn pink" type="button" data-auth="forgot">Ask for a new link</button>');
        else draw(errMsg(err));
      }
    });
  }

  box.addEventListener('click',e=>{
    const b=e.target.closest('[data-auth]');if(b)openAuth(b.dataset.auth,null,b);
    const l=e.target.closest('#acct-list');if(l&&typeof openSheet==='function')openSheet({currentTarget:l});
  });
})();
