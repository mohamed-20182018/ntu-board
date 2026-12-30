/* Site chrome shared by every page: header, footer, the register sheet and the toast.
   Each page has <header id="site-header"> and <footer id="site-footer"> and sets <body data-page="...">. */
(function(){
  const page=document.body.dataset.page||'home';
  const cur=p=>page===p?' aria-current="page"':'';
  const ARROW='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';

  document.getElementById('site-header').outerHTML=`<header class="bar" id="site-header">
  <div class="wrap">
    <div class="pill">
      <a class="logo" href="index.html"><span class="pin" aria-hidden="true"></span>the Board</a>
      <nav class="nav" id="nav" aria-label="Main">
        <a class="l" href="discover.html"${cur('discover')}>Discover</a>
        <a class="l" href="rankings.html"${cur('rankings')}>Rankings</a>
        <a class="l" href="how-it-works.html"${cur('how')}>How it works</a>
        <a class="l" href="messages.html" id="open-msg"${cur('messages')}>Messages<span class="mbadge" id="msg-badge" hidden></span></a>
        <button class="l navbtn" type="button" id="open-dash" hidden>Dashboard<span class="mbadge" id="dash-badge" hidden></span></button>
        <a class="l" href="admin.html" id="open-admin"${cur('admin')} hidden>Admin<span class="mbadge" id="admin-badge" hidden></span></a>
        <span class="authnav" id="auth-nav"></span>
        <button class="btn pink listbtn" type="button" data-open-register>List a business</button>
      </nav>
      <button class="menu-t" type="button" id="menu-t" aria-expanded="false" aria-controls="nav" aria-label="Menu">${ARROW}</button>
    </div>
  </div>
</header>`;
  /* The top businesses strip: under the header on every page, unless the page has a #mq-slot for it (the home page puts it under the featured notes). */
  const MQ='<div class="marquee" role="region" aria-labelledby="mq-h"><h2 class="mq-label" id="mq-h">Top businesses this week</h2><ol class="sr" id="top-sr"></ol><div class="mq-scroll" aria-hidden="true"><div class="track" id="track"></div></div></div>';
  const slot=document.getElementById('mq-slot');
  if(slot)slot.outerHTML=MQ;else document.getElementById('site-header').insertAdjacentHTML('afterend',MQ);

  document.getElementById('site-footer').outerHTML=`<footer id="site-footer">
  <div class="wrap">
    <div class="notice" id="demo-note"><span class="pin" aria-hidden="true"></span><div>${API.isSupabase?'<strong>Listings are sent in by students and checked before they appear.</strong> Accounts, messaging and reviews are a demo for now: they’re only kept in this browser, so don’t use a real password.':'<strong>This is a demo.</strong> Every listing here is an example and nothing is live yet. Try signing up, messaging a business or listing your own.'}</div></div>
    <div class="fcols">
      <div class="fbrand"><a class="logo" href="index.html"><span class="pin" aria-hidden="true"></span>the Board</a><p>Student businesses and societies in one place. Made by students, for students.</p></div>
      <nav aria-label="Find things"><h3>Find</h3><a href="discover.html">Discover everything</a><a href="rankings.html">Rankings</a><a href="discover.html?cat=Hair">Hair</a><a href="discover.html?cat=Food">Food</a><a href="discover.html?cat=Nails">Nails</a><a href="discover.html?cat=Photography">Photography</a><a href="discover.html?tab=socs">Societies</a></nav>
      <nav aria-label="For businesses"><h3>For businesses</h3><button class="flink" type="button" data-open-register>List your business</button><a href="how-it-works.html#businesses">How listing works</a><a href="how-it-works.html#reviews">How reviews work</a></nav>
      <nav aria-label="Help"><h3>Help</h3><a href="how-it-works.html">How it works</a><a href="how-it-works.html#safety">Staying safe</a><a href="how-it-works.html#faq">Questions</a><a href="privacy.html#contact">Contact us</a><button class="flink" type="button" data-open-settings>Appearance</button></nav>
      <nav aria-label="Legal"><h3>Legal</h3><a href="privacy.html">Privacy notice</a><a href="privacy.html#cookies">Cookies</a><a href="terms.html">Terms of use</a></nav>
    </div>
    <div class="flegal"><small>The Board is a listings platform. We don't vet, endorse, or take responsibility for anyone's product or service. Not an official university or students’ union service.</small><small>&copy; ${new Date().getFullYear()} the Board</small></div>
    <div class="big" aria-hidden="true">the Board</div>
  </div>
</footer>
<div class="overlay" id="overlay" hidden>
  <div class="sheet" id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="sheet-head">
      <h2 id="sheet-title" tabindex="-1">Register</h2>
      <button class="x" id="close" type="button" aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    <div class="progress" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div id="step"></div>
  </div>
</div>
<div class="toast" id="toast" role="status" hidden></div>`;

  /* mobile menu */
  const t=document.getElementById('menu-t'),nav=document.getElementById('nav');
  t.addEventListener('click',()=>{const o=nav.classList.toggle('open');t.setAttribute('aria-expanded',o)});
  nav.addEventListener('click',e=>{if(e.target.closest('a,button')&&nav.classList.contains('open')){nav.classList.remove('open');t.setAttribute('aria-expanded','false')}});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&nav.classList.contains('open')){nav.classList.remove('open');t.setAttribute('aria-expanded','false');t.focus()}});
})();
