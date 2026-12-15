(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  // Keep the navigation outside the scrolling workspace so mobile overflow cannot clip it.
  const workspaceNav = $('workspace-nav');
  if (workspaceNav && workspaceNav.parentElement !== document.body) document.body.appendChild(workspaceNav);
  const state = { token: null, role: null, userName: '', staffTitle: '', userPhotoData: '', userPhone: '', userEmail: '', products: [], cart: new Map(), lastReceipt: null, profileLogoData: undefined, businessProfile: {}, workspaceHistory: [], currentWorkspace: null, posReturnScreen: null };
  const SESSION_KEY = 'swass-auth-session-v1';
  const referralCodeFromUrl = new URLSearchParams(window.location.search).get('ref') || '';
  const customerReferralCodeFromUrl = new URLSearchParams(window.location.search).get('customer_ref') || '';
  const platformAdminLoginMode = new URLSearchParams(window.location.search).get('platform-admin') === '1';
  const SESSION_IDLE_MS = 5 * 60 * 60 * 1000;
  let lastSessionWrite = 0;
  function saveSession(){ if(!state.token)return; const now=Date.now(); localStorage.setItem(SESSION_KEY,JSON.stringify({token:state.token,role:state.role,userName:state.userName,staffTitle:state.staffTitle,userPhotoData:state.userPhotoData,userPhone:state.userPhone,userEmail:state.userEmail,lastActivity:now})); lastSessionWrite=now; }
  function touchSession(){ if(!state.token)return; const now=Date.now(); if(now-lastSessionWrite<30000)return; try{const saved=JSON.parse(localStorage.getItem(SESSION_KEY)||'null');if(saved?.token===state.token){saved.lastActivity=now;localStorage.setItem(SESSION_KEY,JSON.stringify(saved));lastSessionWrite=now;}}catch{localStorage.removeItem(SESSION_KEY);} }
  function clearSession(){ document.body.classList.remove('shop-owner-account-active'); localStorage.removeItem(SESSION_KEY); state.token=null; state.role=null; state.userName=''; state.staffTitle=''; state.userPhotoData=''; state.userPhone=''; state.userEmail=''; state.workspaceHistory=[]; state.currentWorkspace=null; state.posReturnScreen=null; }
  function sessionIsValid(saved){ if(!saved?.token||!Number.isFinite(saved.lastActivity)||Date.now()-saved.lastActivity>SESSION_IDLE_MS)return false; try{const part=saved.token.split('.')[1];const claims=JSON.parse(atob(part.replace(/-/g,'+').replace(/_/g,'/')));return !!claims.exp&&claims.exp*1000>Date.now();}catch{return false;} }
  // Restore a still-valid session after refresh/reopening the browser. Expire only after five hours without activity.
  function restoreSession(){
    let saved;try{saved=JSON.parse(localStorage.getItem(SESSION_KEY)||'null');}catch{}
    if(!sessionIsValid(saved)){clearSession();showLogin();return;}
    if(saved.role==='super_admin'){localStorage.removeItem(SESSION_KEY);showLogin();return;}
    state.token=saved.token;state.role=saved.role||null;state.userName=saved.userName||'';
    state.staffTitle=saved.staffTitle||'';state.userPhotoData=saved.userPhotoData||'';
    state.userPhone=saved.userPhone||'';state.userEmail=saved.userEmail||'';
    lastSessionWrite=Number(saved.lastActivity)||Date.now();
    showPOS();
    // A restored shop-owner session always opens Home. Do not reopen Shop
    // Details just because that was the last workspace used before sign-out.
    showWorkspaceScreen('dashboard');
    window.dispatchEvent(new CustomEvent('swass:login',{detail:{token:state.token,role:state.role,restored:true}}));
    if(['owner','manager','vendor','freelancer'].includes(state.role)){void loadBusinessProfile().catch(err=>{if(state.role==='freelancer'&&$('freelancer-home-message'))$('freelancer-home-message').textContent='Your shop could not be loaded: '+(err.message||'Please try again.');});}
  }
  function checkSessionExpiry(){ if(!state.token)return; let saved;try{saved=JSON.parse(localStorage.getItem(SESSION_KEY)||'null');}catch{} if(!sessionIsValid(saved)){clearSession();window.dispatchEvent(new Event('swass:logout'));state.cart.clear();renderCart();showLogin();showNotice('You were signed out after 5 hours without activity. Please sign in again.');} }
  // Count normal user interaction as activity, even on pages that make no API calls.
  ['pointerdown','keydown','touchstart','scroll','click'].forEach(eventName=>document.addEventListener(eventName,()=>touchSession(),{passive:true}));
  window.setInterval(checkSessionExpiry,60*1000);
  const API = (window.SWASS_API_URL || '').replace(/\/$/, '');
  // Warm the free Render API while the visitor is reading the page. This
  // reduces the chance that signup is the first request after the service sleeps.
  let apiWarmupPromise = null;
  async function warmApi() {
    if (!API || document.visibilityState === 'hidden' || apiWarmupPromise) return apiWarmupPromise;
    apiWarmupPromise = fetch(`${API}/health`, { method: 'GET', cache: 'no-store', signal: AbortSignal.timeout(65000) })
      .catch(() => null)
      .finally(() => { apiWarmupPromise = null; });
    return apiWarmupPromise;
  }
  void warmApi();
  window.addEventListener('focus', () => { void warmApi(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void warmApi();
  });
  // Render's free service sleeps after inactivity; keep an actively open
  // AURORA tab warm without sending frequent requests.
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void warmApi();
  }, 10 * 60 * 1000);
  const money = (n) => `KSh ${Number(n || 0).toLocaleString('en-KE')}`;
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random()*16|0; return (c==='x'?r:(r&3|8)).toString(16); }));
  async function request(path, options = {}) {
    touchSession();
    // SWASS_API_URL='/api' is the same-origin proxy prefix. API routes already begin with /api/v1, so do not prepend /api a second time.
    const apiUrl = API === '/api' && path.startsWith('/api/') ? path : `${API}${path}`;
    const res = await fetch(apiUrl, { ...options, signal: options.signal || AbortSignal.timeout(75000), headers: { 'Content-Type':'application/json', ...(state.token ? { Authorization:`Bearer ${state.token}` } : {}), ...(options.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.message || `Request failed (${res.status})`);
      error.status = res.status;
      if (/AURORA RED ALERT|recorded as LOST/i.test(error.message) && typeof ringLostAlarm === 'function') ringLostAlarm(error.message);
      throw error;
    }
    return data;
  }
  function publishWorkspaceSession(){saveSession();window.dispatchEvent(new CustomEvent('swass:login',{detail:{token:state.token,role:state.role}}));}
  function showNotice(message, error = false) { const el=$('notice'); el.textContent=message; el.classList.remove('hidden'); el.style.background=error?'#fff0ef':'#fff5e8'; el.style.color=error?'#a12b22':'#8a4b08'; }
  function hideNotice(){ $('notice').classList.add('hidden'); }
  function showLogin(){
    clearSession();
    document.body.classList.remove('platform-admin-workspace');
    document.body.classList.remove('workspace-active');
    // A signed-out visitor must see only the login/registration area.
    document.body.classList.remove('customer-account-active');
    const protectedScreens=[
      'welcome-back-banner','pos-view','customer-home','owner-home','receipts-home','receipt-recovery-view','receipt-history-panel','declaration-history-panel','shop-home','owner-dashboard-view','loans-home',
      'staff-profile-panel','profile-panel','history-panel','owner-customers-section',
      'account-profile-menu','receipt-modal','receipt-recovery-modal','workspace-nav'
    ];
    protectedScreens.forEach(id=>$(id)?.classList.add('hidden'));
    $('login-view')?.classList.remove('hidden');
    ['logout-btn','profile-menu-btn','dashboard-link','workspace-nav','back-to-login-btn'].forEach(id=>$(id)?.classList.add('hidden'));
    $('user-label').textContent='';
    document.querySelectorAll('#workspace-nav button').forEach(button=>button.classList.remove('active'));
  }

  function enforceCustomerReceiptActions(){
    const isCustomer=state.role==='customer';
    document.body.classList.toggle('customer-account-active',isCustomer);
    const customerNav=$('workspace-nav');
    if(customerNav){
      // All account types share the same graphite navigation surface and sizing.
      // Customers simply do not receive the Shop destination.
      customerNav.removeAttribute('style');
      customerNav.querySelectorAll('button').forEach(button=>{
        button.removeAttribute('style');
        button.removeAttribute('aria-hidden');
        if(isCustomer && button.dataset.workspace==='shop'){
          button.style.setProperty('display','none','important');
          button.setAttribute('aria-hidden','true');
        }
      });
    }
    // Keep the owner action intact for future owner logins, but remove it
    // completely from the customer's visible Receipts page.
    const issueCard=$('open-issue-receipt');
    if(issueCard){
      const hide=isCustomer;
      issueCard.hidden=hide;
      issueCard.classList.toggle('hidden',hide);
      issueCard.style.setProperty('display',hide?'none':'','important');
      issueCard.setAttribute('aria-hidden',hide?'true':'false');
    }
  }

  function renderDashboardBusinessProfile(){
    // Business details are managed in Shop > Profile. Do not repeat a
    // "Complete Shop Profile" prompt/card on Home or the Shop overview.
    const card=$('dashboard-business-card');
    card?.classList.add('hidden');
    if(!card)return;
    const p=state.businessProfile||{};
    const complete=!!(String(p.businessName||'').trim()&&String(p.businessPhone||'').trim()&&String(p.storeName||'').trim());
    const panel=$('profile-panel'),close=$('profile-close'),button=$('dashboard-edit-profile');
    if(!panel)return;
    $('dashboard-profile-name').textContent=complete?p.businessName:'Complete your business profile';
    $('dashboard-profile-meta').textContent=complete?[p.storeName,p.businessPhone,p.storeLocation].filter(Boolean).join(' · '):'Add your business name, phone and branch details to set up AURORA.';
    const photo=$('dashboard-profile-image');
    if(p.logoData){photo.src=p.logoData;photo.classList.remove('hidden');}else{photo.removeAttribute('src');photo.classList.add('hidden');}
    const inside=$('dashboard-shop-inside-photo'),outside=$('dashboard-shop-outside-photo');
    if(inside){if(p.shopInsidePhotoData){inside.src=p.shopInsidePhotoData;inside.classList.remove('hidden');}else{inside.removeAttribute('src');inside.classList.add('hidden');}}
    if(outside){if(p.shopOutsidePhotoData){outside.src=p.shopOutsidePhotoData;outside.classList.remove('hidden');}else{outside.removeAttribute('src');outside.classList.add('hidden');}}
    const shopPhotos=$('dashboard-shop-photos');
    if(shopPhotos)shopPhotos.classList.toggle('hidden',!p.shopInsidePhotoData&&!p.shopOutsidePhotoData);
    button.textContent=complete?'Update business profile':'Complete business profile';
    if(close)close.classList.toggle('hidden',!complete);
    // Do not let business completeness hide the profile editor while the Profile tab is open.
    if(document.body.classList.contains('workspace-active') &&
       document.getElementById('owner-dashboard-view')?.classList.contains('profile-workspace-mode')){
      panel.classList.remove('hidden');
    }
  }

  function renderAccountProfile(){
    const role=state.role==='cashier'?'Shop staff / cashier':(state.role||'Account').replace('_',' ');
    $('profile-user-name').textContent=state.userName||'My profile';
    $('profile-user-role').textContent=state.staffTitle||role;
    $('profile-user-fullname').textContent=state.userName||'Name not available';
    $('profile-user-accounttype').textContent=role;
    $('profile-user-phone').textContent=state.userPhone||'Not available';
    $('profile-user-email').textContent=state.userEmail||'Not available';
    $('account-profile-name').textContent=state.userName||'My profile';
    $('account-profile-fullname').textContent=state.userName||'Name not available';
    $('account-profile-role').textContent=state.staffTitle||role;
    $('account-profile-accounttype').textContent=role;
    $('account-profile-phone').textContent=state.userPhone||'Not available';
    $('account-profile-email').textContent=state.userEmail||'Not available';
    const business=state.businessProfile||{};
    const businessRow=$('account-profile-business-row');
    businessRow.classList.toggle('hidden',!['owner','manager','vendor','freelancer'].includes(state.role));
    $('account-profile-business').textContent=business.businessName||'Business details not added';
    const readOnlyProfile=['vendor','freelancer'].includes(state.role);
    $('account-profile-photo-area').classList.toggle('hidden',state.role!=='cashier');
    $('account-profile-business-edit').classList.toggle('hidden',!['owner','manager'].includes(state.role));
    const profileForm=$('profile-form');
    if(profileForm){profileForm.querySelectorAll('input,select,textarea,button').forEach(control=>{control.disabled=readOnlyProfile;});const save=profileForm.querySelector('button[type="submit"]');if(save)save.classList.toggle('hidden',readOnlyProfile);}
    $('profile-panel')?.classList.toggle('profile-readonly',readOnlyProfile);
    $('profile-readonly-note')?.classList.toggle('hidden',!readOnlyProfile);
    $('account-profile-photo-area').classList.toggle('hidden',readOnlyProfile || state.role!=='cashier');
    if(state.userPhotoData)$('staff-profile-preview').src=state.userPhotoData;
    else $('staff-profile-preview').removeAttribute('src');
  }
  $('profile-menu-btn')?.addEventListener('click',()=>{const panel=$('account-profile-menu');const open=panel.classList.contains('hidden');if(open){renderAccountProfile();panel.classList.remove('hidden');$('profile-menu-btn').setAttribute('aria-expanded','true');}else{panel.classList.add('hidden');$('profile-menu-btn').setAttribute('aria-expanded','false');}});
  $('close-account-profile')?.addEventListener('click',()=>{$('account-profile-menu').classList.add('hidden');$('profile-menu-btn').setAttribute('aria-expanded','false');});
  $('account-profile-business-edit')?.addEventListener('click',()=>{$('account-profile-menu').classList.add('hidden');$('profile-menu-btn').setAttribute('aria-expanded','false');showWorkspaceScreen('shop');setShopTab('profile');});
  document.addEventListener('click',e=>{const panel=$('account-profile-menu'),button=$('profile-menu-btn');if(panel&&!panel.classList.contains('hidden')&&!panel.contains(e.target)&&!button?.contains(e.target)){panel.classList.add('hidden');button?.setAttribute('aria-expanded','false');}});
  let staffProfilePhotoDraft=null;
  $('staff-profile-photo')?.addEventListener('change',async e=>{const file=e.target.files?.[0];staffProfilePhotoDraft=null;if(!file)return;try{staffProfilePhotoDraft=await compressLogo(file);$('staff-profile-preview').src=staffProfilePhotoDraft;}catch(err){e.target.value='';$('staff-profile-message').textContent=err.message||'Could not prepare your photo.';}});
  $('save-staff-profile-photo')?.addEventListener('click',async()=>{const btn=$('save-staff-profile-photo'),message=$('staff-profile-message');if(!staffProfilePhotoDraft){message.textContent='Choose a photo first.';return;}btn.disabled=true;message.textContent='Saving your profile photo…';try{const data=await request('/api/v1/staff/profile-photo',{method:'PATCH',body:JSON.stringify({profilePhotoData:staffProfilePhotoDraft})});state.userPhotoData=data.profilePhotoData||staffProfilePhotoDraft;saveSession();const label=$('user-label');label.textContent=state.userName||state.staffTitle||'Shop Attendant';const avatar=document.createElement('img');avatar.src=state.userPhotoData;avatar.alt='Profile photo';avatar.style.cssText='width:30px;height:30px;object-fit:cover;border-radius:50%;vertical-align:middle;margin-right:8px';label.prepend(avatar);message.textContent='Your profile photo has been saved.';renderAccountProfile();}catch(err){message.textContent=err.message||'Could not save your photo.';}finally{btn.disabled=false;}});
  async function loadStaffSalesSummary(){
    const panel=$('staff-sales-summary');
    if(!panel||!['cashier','vendor','freelancer'].includes(state.role))return;
    try{
      const data=await request('/api/v1/dashboard/staff-summary');
      const s=data.staff||{};
      $('staff-today-sales').textContent=money(s.todaySalesKes);
      $('staff-today-transactions').textContent=Number(s.todayTransactions||0)+' receipts today';
      $('staff-total-sales').textContent=money(s.salesKes);
      $('staff-total-transactions').textContent=Number(s.transactions||0)+' receipts recorded';
    }catch(error){
      $('staff-today-sales').textContent='Unavailable';
      $('staff-today-transactions').textContent=error.message||'Could not load today’s sales';
    }
  }

  async function loadPlatformReferralAdmin(){
    const list=$('platform-referral-admin-list'),message=$('platform-referral-admin-message');
    if(!list||state.role!=='super_admin')return;
    message.textContent='Loading withdrawal requests…';
    try{
      const data=await request('/api/v1/platform-finance/referral-withdrawals');
      list.replaceChildren();
      if(!data.withdrawals?.length){message.textContent='There are no referral withdrawal requests yet.';return;}
      message.textContent=data.withdrawals.length+' withdrawal request(s).';
      data.withdrawals.forEach(item=>{
        const card=document.createElement('article');card.className='platform-referral-request';
        const title=document.createElement('div');title.className='platform-referral-request-title';
        const name=document.createElement('strong');name.textContent=item.businessName||'Referrer';
        const amount=document.createElement('strong');amount.textContent=money(item.amountKes);
        title.append(name,amount);card.append(title);
        const meta=document.createElement('p');meta.className='muted small';
        meta.textContent='M-Pesa: '+item.payoutPhone+' · '+new Date(item.createdAt).toLocaleString('en-KE')+' · '+item.status;
        card.append(meta);
        if(item.payoutReference){const ref=document.createElement('p');ref.className='muted small';ref.textContent='Transfer reference: '+item.payoutReference;card.append(ref);}
        const actions=document.createElement('div');actions.className='platform-referral-actions';
        if(item.status==='pending'){
          const approve=document.createElement('button');approve.className='btn btn-primary';approve.textContent='Approve';approve.addEventListener('click',()=>updatePlatformWithdrawal(item.id,'approved'));
          const reject=document.createElement('button');reject.className='btn btn-light';reject.textContent='Reject';reject.addEventListener('click',()=>updatePlatformWithdrawal(item.id,'rejected'));
          actions.append(approve,reject);
        }else if(item.status==='approved'){
          const reference=document.createElement('input');reference.type='text';reference.maxLength=120;reference.placeholder='M-Pesa / bank transfer reference';reference.setAttribute('aria-label','Transfer reference');
          const paid=document.createElement('button');paid.className='btn btn-primary';paid.textContent='Mark paid';paid.addEventListener('click',()=>updatePlatformWithdrawal(item.id,'paid',reference.value));
          actions.append(reference,paid);
        }
        if(actions.childElementCount)card.append(actions);
        list.append(card);
      });
    }catch(error){message.textContent=error.message||'Could not load referral withdrawals.';}
  }
  async function updatePlatformWithdrawal(id,status,payoutReference=''){
    const message=$('platform-referral-admin-message');
    try{
      const result=await request('/api/v1/platform-finance/referral-withdrawals/'+encodeURIComponent(id),{
        method:'PATCH',body:JSON.stringify({status,payoutReference})
      });
      message.textContent=result.note||'Withdrawal updated.';
      await loadPlatformReferralAdmin();
    }catch(error){message.textContent=error.message||'Could not update withdrawal.';}
  }
  $('platform-referral-refresh')?.addEventListener('click',()=>void loadPlatformReferralAdmin());
  // Platform administrator tabs: finance and the private cybersecurity workspace.
  function setPlatformAdminTab(tab){
    const security=tab==='security';
    $('platform-finance-panel')?.classList.toggle('hidden',security);
    $('platform-security-panel')?.classList.toggle('hidden',!security);
    $('platform-finance-tab')?.classList.toggle('active',!security);
    $('platform-security-tab')?.classList.toggle('active',security);
    $('platform-finance-tab')?.setAttribute('aria-selected',String(!security));
    $('platform-security-tab')?.setAttribute('aria-selected',String(security));
  }
  $('platform-finance-tab')?.addEventListener('click',()=>setPlatformAdminTab('finance'));
  $('platform-security-tab')?.addEventListener('click',()=>setPlatformAdminTab('security'));

  let maintenanceCategory='mpesa';
  document.querySelectorAll('[data-maintenance-category]').forEach(button=>button.addEventListener('click',()=>{
    maintenanceCategory=button.dataset.maintenanceCategory||'general';
    document.querySelectorAll('[data-maintenance-category]').forEach(item=>{
      const active=item===button;
      item.classList.toggle('active',active);
      item.setAttribute('aria-pressed',String(active));
    });
  }));
  // A discreet, user-controlled soundscape and visual state for the private maintenance workspace.
  let maintenanceSoundEnabled=true,maintenanceAudioContext=null,maintenanceAmbient=null,maintenanceSessionTimer=null,maintenanceStartedAt=0;
  function maintenanceTone(frequency=520,duration=0.16,volume=0.035){
    if(!maintenanceSoundEnabled)return;
    try{
      const AudioContextClass=window.AudioContext||window.webkitAudioContext;
      if(!AudioContextClass)return;
      maintenanceAudioContext=maintenanceAudioContext||new AudioContextClass();
      if(maintenanceAudioContext.state==='suspended')void maintenanceAudioContext.resume();
      const oscillator=maintenanceAudioContext.createOscillator(),gain=maintenanceAudioContext.createGain();
      oscillator.type='sine';oscillator.frequency.value=frequency;gain.gain.setValueAtTime(volume,maintenanceAudioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001,maintenanceAudioContext.currentTime+duration);
      oscillator.connect(gain);gain.connect(maintenanceAudioContext.destination);oscillator.start();oscillator.stop(maintenanceAudioContext.currentTime+duration);
    }catch(_error){}
  }
  function stopMaintenanceAmbient(){
    if(maintenanceAmbient){try{maintenanceAmbient.stop();}catch(_error){}maintenanceAmbient=null;}
  }
  function startMaintenanceDisplay(){
    const room=$('maintenance-control-room');if(!room)return;
    maintenanceStartedAt=Date.now();room.dataset.state='running';
    $('maintenance-monitor-status').textContent='Security assessment in progress · monitoring visual active';
    $('maintenance-monitor-phase').textContent='ALERT / RUNNING';
    $('maintenance-monitor-checks').textContent='RUNNING';
    $('maintenance-monitor-value').textContent='72';
    maintenanceTone(880,0.22,0.045);setTimeout(()=>maintenanceTone(660,0.18,0.035),180);
    if(maintenanceSoundEnabled){
      try{const C=window.AudioContext||window.webkitAudioContext;if(C){maintenanceAudioContext=maintenanceAudioContext||new C();if(maintenanceAudioContext.state==='suspended')void maintenanceAudioContext.resume();maintenanceAmbient=maintenanceAudioContext.createOscillator();const gain=maintenanceAudioContext.createGain();maintenanceAmbient.type='sine';maintenanceAmbient.frequency.value=58;gain.gain.value=0.006;maintenanceAmbient.connect(gain);gain.connect(maintenanceAudioContext.destination);maintenanceAmbient.start();}}
      catch(_error){}
    }
    clearInterval(maintenanceSessionTimer);
    maintenanceSessionTimer=setInterval(()=>{
      const elapsed=Math.max(0,Math.floor((Date.now()-maintenanceStartedAt)/1000));
      $('maintenance-monitor-elapsed').textContent=String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0');
      $('maintenance-monitor-value').textContent=String(68+(elapsed%9));
    },1000);
  }
  function finishMaintenanceDisplay(success,completionMessage=''){
    const room=$('maintenance-control-room');if(!room)return;
    clearInterval(maintenanceSessionTimer);maintenanceSessionTimer=null;stopMaintenanceAmbient();
    // A diagnosis or draft PR is not a verified production repair; keep the monitor neutral.
    room.dataset.state=success?'assessment':'failed';
    $('maintenance-monitor-status').textContent=success?(completionMessage||'Assessment ready · no code changes or deployment were performed'):'Maintenance action failed · review the error before retrying';
    $('maintenance-monitor-phase').textContent=success?'ASSESSMENT READY':'ATTENTION REQUIRED';
    $('maintenance-monitor-checks').textContent=success?'REVIEW':'CHECK';
    maintenanceTone(success?520:240,0.34,0.04);
  }
  function addMaintenanceRepairAction(instruction){
    const result=$('maintenance-result');if(!result)return;
    $('maintenance-repair-button')?.remove();
    $('maintenance-repair-link')?.remove();
    const button=document.createElement('button');
    button.id='maintenance-repair-button';button.type='button';button.className='btn btn-primary';
    button.textContent='Prepare code repair pull request';
    button.addEventListener('click',async()=>{
      if(state.role!=='super_admin')return;
      const status=$('maintenance-request-status');
      button.disabled=true;button.textContent='Preparing secure repair…';
      status.textContent='Reading approved source files and preparing an isolated repair proposal…';
      startMaintenanceDisplay();
      try{
        const proposal=await request('/api/v1/platform-admin/ai-maintenance/repair-proposal',{
          method:'POST',body:JSON.stringify({category:maintenanceCategory,instruction})
        });
        const link=document.createElement('a');
        link.id='maintenance-repair-link';link.href=proposal.pullRequestUrl;link.target='_blank';link.rel='noopener noreferrer';
        link.textContent='Open draft repair PR #'+proposal.pullRequestNumber;
        link.className='maintenance-repair-link';
        result.append(link);
        status.textContent=proposal.message||'Draft repair pull request created. Await CI and review.';
        finishMaintenanceDisplay(true,'Draft PR created · CI pending · human review required');
      }catch(error){
        status.textContent=error.message||'Could not prepare the code repair.';
        finishMaintenanceDisplay(false);
      }finally{
        button.disabled=false;button.textContent='Prepare code repair pull request';
      }
    });
    result.append(button);
  }
  $('maintenance-sound-toggle')?.addEventListener('click',()=>{
    maintenanceSoundEnabled=!maintenanceSoundEnabled;
    $('maintenance-sound-toggle').textContent=maintenanceSoundEnabled?'Sound on':'Sound off';
    $('maintenance-sound-toggle').setAttribute('aria-pressed',String(maintenanceSoundEnabled));
    if(!maintenanceSoundEnabled)stopMaintenanceAmbient();
    else if($('maintenance-control-room')?.dataset.state==='running')startMaintenanceAmbientIfNeeded();
  });
  function startMaintenanceAmbientIfNeeded(){
    if(!maintenanceSoundEnabled||maintenanceAmbient)return;
    try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;maintenanceAudioContext=maintenanceAudioContext||new C();if(maintenanceAudioContext.state==='suspended')void maintenanceAudioContext.resume();maintenanceAmbient=maintenanceAudioContext.createOscillator();const gain=maintenanceAudioContext.createGain();maintenanceAmbient.type='sine';maintenanceAmbient.frequency.value=58;gain.gain.value=0.006;maintenanceAmbient.connect(gain);gain.connect(maintenanceAudioContext.destination);maintenanceAmbient.start();}catch(_error){}
  }
  $('maintenance-request-form')?.addEventListener('submit',async event=>{
    event.preventDefault();
    if(state.role!=='super_admin')return;
    const input=$('maintenance-instruction'),status=$('maintenance-request-status');
    const send=$('maintenance-send'),result=$('maintenance-result');
    const instruction=String(input?.value||'').trim();
    if(!instruction){status.textContent='Describe the issue before sending.';input?.focus();return;}
    if(instruction.length>2000){status.textContent='Keep the instruction under 2,000 characters.';return;}
    send.disabled=true;send.textContent='Reviewing…';status.textContent='Preparing a secure maintenance assessment…';startMaintenanceDisplay();
    result?.classList.add('hidden');
    $('maintenance-repair-button')?.remove();
    $('maintenance-repair-link')?.remove();
    try{
      const data=await request('/api/v1/platform-admin/ai-maintenance/diagnose',{
        method:'POST',body:JSON.stringify({category:maintenanceCategory,instruction})
      });
      $('maintenance-result-answer').textContent=data.answer||'No assessment was returned.';
      $('maintenance-result-mode').textContent='Diagnosis only';
      $('maintenance-result-note').textContent=data.message||'No code was changed and nothing was deployed.';
      result?.classList.remove('hidden');
      addMaintenanceRepairAction(instruction);
      status.textContent='Assessment ready. You can request a draft code repair for review.';finishMaintenanceDisplay(true);
    }catch(error){
      status.textContent=error.message||'Could not prepare the maintenance assessment.';finishMaintenanceDisplay(false);
    }finally{
      send.disabled=false;send.textContent='Send request';
    }
  });

  async function loadCustomerRepairs(){
    const target=$('customer-repairs-list');
    if(!target||state.role!=='customer')return;
    target.innerHTML='<p class="muted small">Loading your repair records…</p>';
    try{
      const data=await request('/api/v1/repairs/mine');
      const labels={received:'Received',diagnosing:'Under inspection',in_repair:'Repair in progress',ready:'Ready for collection',collected:'Collected',cancelled:'Cancelled'};
      const rows=data.repairs||[];
      target.innerHTML=rows.length?rows.map(x=>'<article class="customer-repair-row"><div><strong>'+escapeHtml(x.itemName)+'</strong><small>Reference: '+escapeHtml(x.reference||'—')+' · '+escapeHtml(x.itemIdentifier||'No serial recorded')+'</small><small>Reported issue: '+escapeHtml(x.problem||'—')+'</small><small>Expected collection: '+escapeHtml(x.expectedPickDate?new Date(x.expectedPickDate).toLocaleDateString():'To be confirmed')+'</small>'+(x.paymentReceiptNo?'<small class="customer-repair-payment">Payment receipt: '+escapeHtml(x.paymentReceiptNo)+' · KSh '+Number(x.paymentTotalKes||0).toLocaleString('en-KE')+'</small><button type="button" class="btn btn-light btn-small" data-customer-repair-pdf="'+escapeHtml(x.reference||'')+'">Open payment receipt PDF</button>':'')+'</div><span class="repair-status repair-status-'+escapeHtml(x.status)+'">'+escapeHtml(labels[x.status]||x.status)+'</span></article>').join(''):'<p class="muted small">No repairs are linked to this phone number yet. Ask the shop to record your correct customer phone number when receiving your item.</p>';
    }catch(error){target.innerHTML='<p class="error">'+escapeHtml(error.message||'Your repair records could not be loaded.')+'</p>';}
  }

  async function loadCustomerReferralSummary(){
    const message=$('customer-home-message'),qr=$('customer-referral-qr');
    if(!message||state.role!=='customer')return;
    try{
      const data=await request('/api/v1/customers/referral-summary');
      if($('customer-home-name'))$('customer-home-name').textContent=data.fullName||state.userName||'Welcome';
      if($('customer-referral-count'))$('customer-referral-count').textContent=Number(data.totalReferrals||0).toLocaleString('en-KE')+' friends referred';
      if(qr){qr.innerHTML='';if(data.referralLink&&window.QRCode)new QRCode(qr,{text:data.referralLink,width:164,height:164,correctLevel:QRCode.CorrectLevel.M});}
      message.textContent=data.referralLink?'Share this QR code with friends.':'Your referral code is being prepared.';
    }catch(error){message.textContent=error.message||'Your referral QR code could not be loaded.';}
  }
  async function loadOwnerReferralSummary(){
    const card=$('referral-card');
    if(!card)return;
    // The referral summary endpoint is owner-only. Never expose a broken referral
    // request to staff, vendors, managers or freelancers.
    card.classList.toggle('hidden',state.role!=='owner');
    if(state.role!=='owner')return;
    try{
      const data=await request('/api/v1/referrals/summary',{cache:'no-store'});
      $('referral-total').textContent=Number(data.totalReferrals||0).toLocaleString('en-KE');
      $('referral-active').textContent=Number(data.activeReferrals||0).toLocaleString('en-KE');
      $('referral-earned').textContent=Math.floor(Math.max(0,Number(data.earnedKes)||0)/4).toLocaleString('en-KE');
      $('referral-available').textContent=money(data.availableKes);
      if($('referral-remainder'))$('referral-remainder').textContent=money(data.rewardRemainderKes);
      $('referral-receipts-available').textContent=Math.floor(Math.max(0,Number(data.availableKes)||0)/4).toLocaleString('en-KE');
      // Use the real tenant referral code with the hostname the user is currently visiting.
      // This automatically makes shared links use auroraereciept.co.ke after its DNS is live.
      const referralLink=data.referralCode
        ? new URL('/?ref='+encodeURIComponent(data.referralCode),window.location.origin).toString()
        : (data.referralLink||'');
      $('referral-link').value=referralLink;
      const qr=$('referral-qr');
      if(qr){qr.replaceChildren();if(referralLink&&window.QRCode){new QRCode(qr,{text:referralLink,width:164,height:164,correctLevel:QRCode.CorrectLevel.M});}}
      $('referral-message').textContent=referralLink?'Your personal referral link is ready to share.':'Your referral link is being prepared.';
      const history=await request('/api/v1/referrals/transactions',{cache:'no-store'});
      const earningsList=$('referral-earning-history');
      if(earningsList){
        earningsList.replaceChildren();
        if(!history.earnings?.length){const empty=document.createElement('p');empty.className='muted small';empty.textContent='No referral rewards yet.';earningsList.append(empty);}
        else history.earnings.forEach(item=>{
          const row=document.createElement('div');row.className='referral-history-row';
          const detail=document.createElement('span');detail.textContent=(item.description||'Referral reward')+' · '+new Date(item.createdAt).toLocaleDateString('en-KE');
          const amount=document.createElement('strong');amount.textContent='+'+money(item.amountKes);
          row.append(detail,amount);earningsList.append(row);
        });
      }
      const list=$('referral-redemption-history');
      if(list){
        list.replaceChildren();
        if(!history.redemptions?.length){const empty=document.createElement('p');empty.className='muted small';empty.textContent='No receipt-credit redemptions yet.';list.append(empty);}
        else history.redemptions.forEach(item=>{
          const row=document.createElement('div');row.className='referral-history-row';
          const detail=document.createElement('span');detail.textContent='Redeemed to receipt wallet · '+new Date(item.createdAt).toLocaleDateString('en-KE');
          const amount=document.createElement('strong');amount.textContent=money(item.amountKes);
          row.append(detail,amount);list.append(row);
        });
      }
    }catch(error){
      $('referral-message').textContent=error.message||'Your referral link could not be loaded.';
      $('referral-link').value='';
      $('referral-qr')?.replaceChildren();
    }
  }
  $('referral-share')?.addEventListener('click',async()=>{
    const link=$('referral-link')?.value;if(!link)return;
    try{
      if(navigator.share)await navigator.share({title:'Join AURORA E-RECEIPT',text:'Register with my referral link and manage your business receipts.',url:link});
      else{await navigator.clipboard.writeText(link);$('referral-message').textContent='Referral link copied. Share it with your friends.';}
    }catch(error){if(error.name!=='AbortError')$('referral-message').textContent='Could not share the link. Copy it from the box above.';}
  });
  $('referral-redeem')?.addEventListener('click',async()=>{
    const button=$('referral-redeem');button.disabled=true;$('referral-message').textContent='Redeeming your referral rewards…';
    try{
      const result=await request('/api/v1/referrals/redeem',{method:'POST',body:JSON.stringify({})});
      $('referral-message').textContent=`${Number(result.receiptCreditsAdded||0).toLocaleString('en-KE')} receipts redeemed (${money(result.amountKes)}). ${money(result.remainingRewardBalanceKes)} remains in your referral reward balance.`;
      await loadOwnerReferralSummary();
      await loadOwnerHomeSummary();
    }catch(error){$('referral-message').textContent=error.message||'Could not redeem referral rewards.';}
    finally{button.disabled=false;}
  });
  function homeNairobiDateKey(value){
    const date=value instanceof Date?value:new Date(String(value).length===10?String(value)+'T12:00:00Z':value);
    if(Number.isNaN(date.getTime()))return '';
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
    const part=type=>parts.find(item=>item.type===type)?.value||'';
    return part('year')+'-'+part('month')+'-'+part('day');
  }
  function shiftHomeDate(dateKey,offset){
    const date=new Date(dateKey+'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()+offset);
    return date.toISOString().slice(0,10);
  }
  function homeSalesRangeBounds(range){
    const today=homeNairobiDateKey(new Date());
    if(range==='today')return {from:today,to:today};
    if(range==='month')return {from:today.slice(0,7)+'-01',to:today};
    const weekday=new Date(today+'T12:00:00Z').getUTCDay();
    return {from:shiftHomeDate(today,-((weekday+6)%7)),to:today};
  }
  function renderHomeDailySales(daily,range,totalSales,transactions){
    const chart=$('home-sales-chart'),legend=$('home-sales-legend'),status=$('home-sales-status');
    if(!chart||!legend)return;
    const bounds=homeSalesRangeBounds(range);
    const rows=Array.isArray(daily)?daily:[];
    const byDay=new Map(rows.map(item=>[String(item.day||'').slice(0,10),{
      amount:Math.max(0,Number(item.salesKes??item.totalKes??0)||0),
      transactions:Math.max(0,Number(item.transactions||0)||0)
    }]));
    const days=[];
    for(let key=bounds.from;key<=bounds.to;key=shiftHomeDate(key,1)){
      const saved=byDay.get(key)||{amount:0,transactions:0};
      const date=new Date(key+'T12:00:00Z');
      const label=range==='today'?'Today':range==='month'?String(Number(key.slice(8,10))):date.toLocaleDateString('en-KE',{weekday:'short',timeZone:'Africa/Nairobi'});
      days.push({key,label,amount:saved.amount,transactions:saved.transactions});
    }
    const total=Number.isFinite(Number(totalSales))?Number(totalSales):days.reduce((sum,item)=>sum+item.amount,0);
    const count=Number.isFinite(Number(transactions))?Number(transactions):days.reduce((sum,item)=>sum+item.transactions,0);
    const max=Math.max(1,...days.map(item=>item.amount));
    chart.replaceChildren();
    const bars=document.createElement('div');bars.className='aurora-home-sales-bars';
    days.forEach(day=>{
      const column=document.createElement('div');column.className='aurora-home-sales-column';
      const value=document.createElement('div');value.className='aurora-home-sales-bar-value';value.textContent=day.amount?money(day.amount):'';
      const track=document.createElement('div');track.className='aurora-home-sales-bar-track';
      const bar=document.createElement('div');bar.className='aurora-home-sales-bar';
      bar.style.height=(day.amount?Math.max(5,day.amount/max*132):4)+'px';
      if(!day.amount)bar.classList.add('is-empty');
      track.append(bar);
      const label=document.createElement('small');label.textContent=day.label;
      column.title=day.key+' · '+money(day.amount)+' · '+day.transactions+' sale(s)';
      column.append(value,track,label);bars.append(column);
    });
    chart.append(bars);
    chart.setAttribute('aria-label',range+' sales: '+money(total)+' across '+count+' issued receipts');
    legend.textContent=range==='today'?'Today · Africa/Nairobi time':range==='month'?'Daily totals · Africa/Nairobi time':'Monday to today · Africa/Nairobi time';
    if(status)status.textContent=money(total)+' total · '+count.toLocaleString('en-KE')+' issued sale'+(count===1?'':'s');
  }
  let homeSalesRequestSequence=0;
  async function loadHomeDailySales(selectedRange){
    if(!['owner','manager','vendor','freelancer'].includes(state.role))return;
    const range=selectedRange||$('home-sales-range')?.value||'week';
    const status=$('home-sales-status'),chart=$('home-sales-chart');
    if(!status||!chart)return;
    const requestId=++homeSalesRequestSequence;
    const bounds=homeSalesRangeBounds(range);
    status.textContent='Loading your actual sales records…';
    chart.innerHTML='<p class="muted small">Loading sales…</p>';
    try{
      let daily=[],totalSales=0,transactions=0;
      if(state.role==='vendor'){
        // Vendors can see their own issued receipts; use the existing receipt endpoint.
        const params=new URLSearchParams({from:bounds.from,to:bounds.to,limit:'100'});
        const result=await request('/api/v1/receipts?'+params.toString(),{cache:'no-store'});
        const grouped=new Map();
        (result.receipts||[]).filter(receipt=>receipt.status==='issued').forEach(receipt=>{
          const key=homeNairobiDateKey(receipt.issuedAt||receipt.createdAt);
          if(!key)return;
          const current=grouped.get(key)||{day:key,salesKes:0,transactions:0};
          current.salesKes+=Math.max(0,Number(receipt.totalKes||0)||0);current.transactions+=1;grouped.set(key,current);
        });
        daily=Array.from(grouped.values());
        totalSales=daily.reduce((sum,item)=>sum+item.salesKes,0);
        transactions=daily.reduce((sum,item)=>sum+item.transactions,0);
      }else{
        // The dashboard endpoint aggregates every issued sale for this tenant/store in Nairobi time.
        const params=new URLSearchParams({from:bounds.from,to:bounds.to});
        const result=await request('/api/v1/dashboard/summary?'+params.toString(),{cache:'no-store'});
        daily=result.daily||[];
        totalSales=Number(result.sales?.salesKes||0);
        transactions=Number(result.sales?.transactions||0);
      }
      if(requestId!==homeSalesRequestSequence)return;
      renderHomeDailySales(daily,range,totalSales,transactions);
    }catch(error){
      if(requestId!==homeSalesRequestSequence)return;
      status.textContent=error.message||'Your sales records could not be loaded.';
      chart.innerHTML='<p class="muted small">Sales data is temporarily unavailable. Please refresh Home to try again.</p>';
    }
  }
  $('home-sales-range')?.addEventListener('change',event=>{void loadHomeDailySales(event.target.value);});
  async function loadOwnerHomeSummary(){
    if(!['owner','manager','vendor','freelancer'].includes(state.role))return;
    $('owner-home-title').textContent=state.businessProfile?.businessName||'Business overview';
    $('owner-home-subtitle').textContent=state.businessProfile?.storeName||'Your business workspace at a glance.';
    $('home-subscription-card')?.classList.toggle('hidden',!['owner','manager','freelancer'].includes(state.role));
    void loadOwnerReferralSummary();
    void loadHomeDailySales();
    if(['owner','manager','freelancer'].includes(state.role))void loadSubscriptionBalance();
  }

  function syncGlobalBackButton(){
    const button=$('global-back-btn');if(!button)return;
    const posVisible=!$('pos-view')?.classList.contains('hidden');
    const profileVisible=$('owner-dashboard-view')?.classList.contains('profile-workspace-mode');
    const receiptsVisible=!$('receipts-home')?.classList.contains('hidden');
    const secondhandVisible=!!$('secondhand-panel')&&!$('secondhand-panel').classList.contains('hidden');
    const shopVisible=!$('shop-home')?.classList.contains('hidden');
    const modalOpen=['checkout-modal','receipt-modal','receipt-recovery-modal'].some(id=>$(id)&&!$(id).classList.contains('hidden'));
    const workspaceOpen=!!$('workspace-nav')&&!$('workspace-nav').classList.contains('hidden');
    const issueStep=posVisible&&$('pos-view')?.classList.contains('workspace-issue-mode');
    const shopResults=shopVisible&&$('shop-product-results')&&!$('shop-product-results').classList.contains('hidden');
    // Back is only for moving within a multi-step task, never for switching workspaces.
    const historyVisible=['receipt-history-panel','declaration-history-panel'].some(id=>$(id)&&!$(id).classList.contains('hidden'));
    const recoveryVisible=!!$('receipt-recovery-view')&&!$('receipt-recovery-view').classList.contains('hidden');
    const hasBack=!!state.token&&workspaceOpen&&(modalOpen||secondhandVisible||historyVisible||recoveryVisible||issueStep||shopResults);
    button.classList.toggle('hidden',!hasBack);
    button.textContent=(secondhandVisible||historyVisible||recoveryVisible)?'← Back to Receipts':'← Back';
    button.setAttribute('aria-label',button.textContent.replace('← ','Go back to '));
  }
  function goBackWorkspace(){
    const previous=state.workspaceHistory.pop();
    if(!previous)return false;
    showWorkspaceScreen(previous,{fromBack:true});
    return true;
  }
  $('global-back-btn')?.addEventListener('click',()=>{
    const modalIds=['checkout-modal','receipt-modal','receipt-recovery-modal'];
    const openModal=modalIds.map(id=>$(id)).find(el=>el&&!el.classList.contains('hidden'));
    if(openModal){
      if(openModal.id==='checkout-modal'&&!$('checkout-payment-step')?.classList.contains('hidden')){
        $('checkout-payment-step')?.classList.add('hidden');$('checkout-customer-step')?.classList.remove('hidden');syncGlobalBackButton();return;
      }
      openModal.classList.add('hidden');openModal.setAttribute('aria-hidden','true');syncGlobalBackButton();return;
    }
    if($('secondhand-panel')&&!$('secondhand-panel').classList.contains('hidden')){closeSecondhandWorkspace();return;}
    if(['receipt-history-panel','declaration-history-panel'].some(id=>$(id)&&!$(id).classList.contains('hidden'))){closeHistoryWorkspace();return;}
    if($('receipt-recovery-view')&&!$('receipt-recovery-view').classList.contains('hidden')){$('receipt-recovery-view').classList.add('hidden');$('receipts-home')?.classList.remove('hidden');syncGlobalBackButton();return;}
    if(!$('pos-view')?.classList.contains('hidden')&&$('pos-view')?.classList.contains('workspace-issue-mode')){
      $('pos-view').classList.add('hidden');$('pos-view').classList.remove('workspace-issue-mode');
      if(state.posReturnScreen==='dashboard'&&goBackWorkspace()){state.posReturnScreen=null;return;}
      $('receipts-home')?.classList.remove('hidden');state.posReturnScreen=null;syncGlobalBackButton();return;
    }
    if(!$('shop-home')?.classList.contains('hidden')){
      if($('shop-product-results')&&!$('shop-product-results').classList.contains('hidden')){$('shop-product-results').classList.add('hidden');syncGlobalBackButton();return;}
    }
    if(!goBackWorkspace()){showWorkspaceScreen('dashboard',{fromBack:true});}syncGlobalBackButton();
  });
  document.querySelectorAll('[data-freelancer-screen]').forEach(button=>button.addEventListener('click',()=>showWorkspaceScreen(button.dataset.freelancerScreen)));
  document.querySelectorAll('[data-open-loans]').forEach(button=>button.addEventListener('click',()=>showWorkspaceScreen('loans')));
  function showWorkspaceScreen(screen,options={}){
    if(!state.token){showLogin();return;}
    if(state.role==='super_admin'){try{sessionStorage.setItem('aurora-admin-token',state.token);}catch{}window.location.replace('./admin.html');return;}
    // Platform Admin has a dedicated control-room destination, never the shop workspace.
    if(state.role==='super_admin'&&screen!=='dashboard')screen='dashboard';
    document.body.classList.toggle('platform-admin-workspace',state.role==='super_admin');
    document.body.classList.toggle('shop-owner-account-active',state.role==='owner');
    document.body.classList.add('workspace-active');
    $('login-view')?.classList.add('hidden');
    $('back-to-login-btn')?.classList.remove('hidden');
    if(!['dashboard','receipts','profile','shop','subscription','lost-goods','loans'].includes(screen))screen='dashboard';
    if(screen!=='receipts'){$('secondhand-panel')?.classList.add('hidden');$('secondhand-open-card')?.setAttribute('aria-expanded','false');}
    const previous=state.currentWorkspace;
    if(!options.fromBack&&previous&&previous!==screen){state.workspaceHistory.push(previous);if(state.workspaceHistory.length>30)state.workspaceHistory.shift();}
    state.currentWorkspace=screen;
    try{localStorage.setItem('swass-active-workspace-v1',screen);}catch{}
    const owner=document.getElementById('owner-dashboard-view'),pos=$('pos-view');
    const posGrid=document.querySelector('.pos-grid');
    const crm=$('owner-customers-section'),lookup=document.querySelector('.customer-lookup-panel');
    // Reset nested panels as well as the outer page. These were previously left visible inside POS/profile containers.
    [crm,lookup].forEach(el=>el?.classList.add('hidden'));
    const profile=$('profile-panel'),receiptHome=$('receipts-home'),ownerHome=$('owner-home');
    const dashboardBusinessCard=$('dashboard-business-card');
    const subscriptionHome=$('subscription-home');
    const staffSummary=$('staff-sales-summary');
    const customerHome=$('customer-home');
    // Hide every workspace root before opening exactly one destination.
    // This also prevents content retained by a previous tab from remaining visible.
    [dashboardBusinessCard,ownerHome,customerHome,$('loans-home'),receiptHome,$('receipt-recovery-view'),$('receipt-history-panel'),$('declaration-history-panel'),pos,owner,$('platform-referral-admin'),$('shop-home'),$('shop-lost-items-panel'),subscriptionHome,staffSummary,$('staff-profile-panel'),$('account-profile-menu')].forEach(el=>el?.classList.add('hidden'));
    dashboardBusinessCard?.classList.add('hidden');
    pos?.classList.remove('profile-workspace-mode');
    owner?.classList.remove('profile-workspace-mode');
    [crm,lookup,receiptHome,ownerHome,profile,$('platform-referral-admin'),$('shop-home'),subscriptionHome].forEach(el=>el?.classList.add('hidden'));
    owner?.classList.add('hidden');
    pos?.classList.add('hidden');
    document.getElementById('account-profile-menu')?.classList.add('hidden');
    document.getElementById('staff-profile-panel')?.classList.add('hidden');
    staffSummary?.classList.add('hidden');
    if(screen==='dashboard'){
      // Linked freelancers use the same shop dashboard as the owner. Their
      // tenant/store context and shop subscription are already established by
      // the authenticated account; do not send them to a separate mini-home.
      $('freelancer-home')?.classList.add('hidden');
      if(['owner','manager','vendor','freelancer'].includes(state.role)){
        ownerHome?.classList.remove('hidden');
        void loadOwnerHomeSummary();
      }
      if(state.role==='customer'){
        dashboardBusinessCard?.classList.add('hidden');customerHome?.classList.remove('hidden');
        if($('customer-home-name'))$('customer-home-name').textContent=state.userName||'Welcome';
        void loadCustomerReferralSummary();
        void loadCustomerRepairs();
      }else if(state.role==='owner')dashboardBusinessCard?.classList.remove('hidden');
      else dashboardBusinessCard?.classList.add('hidden');
      if(state.role==='super_admin'){
        // The platform control room is a separate top-level page, not a POS/profile tab.
        // Keep every ordinary shop root and its bottom navigation hidden.
        dashboardBusinessCard?.classList.add('hidden');
        pos?.classList.add('hidden');
        posGrid?.classList.add('hidden');
        $('workspace-nav')?.classList.add('hidden');
        $('account-profile-menu')?.classList.add('hidden');
        $('platform-referral-admin')?.classList.remove('hidden');
        $('global-back-btn')?.classList.add('hidden');
        setPlatformAdminTab('security');
        void loadPlatformReferralAdmin();
      }else if(!['owner','manager','vendor','freelancer'].includes(state.role)&&state.role!=='customer'){
        staffSummary?.classList.remove('hidden');
        void loadStaffSalesSummary();
      }
    }else if(screen==='subscription'){
      if(!['owner','manager','freelancer'].includes(state.role)){
        showNotice('The shop subscription is managed by the shop owner. Your Freelancer access follows the shop’s active plan.',true);
        screen='dashboard';
        ownerHome?.classList.remove('hidden');
        void loadOwnerHomeSummary();
      }else{
        subscriptionHome?.classList.remove('hidden');
        syncTumaFields();
        void loadSubscriptionBalance();
      }
    }else if(screen==='receipts'){
      $('secondhand-panel')?.classList.add('hidden');
      $('secondhand-open-card')?.setAttribute('aria-expanded','false');
      $('secondhand-open-card')?.classList.toggle('hidden',!['owner','freelancer','customer'].includes(state.role));
      receiptHome?.classList.remove('hidden');
      // Re-apply account permissions every time the Receipts page is opened.
      const isCustomerAccount=state.role==='customer';
      document.body.classList.toggle('customer-account-active',isCustomerAccount);
      // Re-apply visibility for every account switch: a previous customer login
      // must not leave Issue Receipt hidden for the next owner or freelancer.
      enforceCustomerReceiptActions();
      // Receipts landing page contains only ordinary receipt actions.
      // Sales summaries belong on the role dashboard, not above these cards.
      staffSummary?.classList.add('hidden');
      $('open-issue-receipt')?.classList.toggle('hidden',isCustomerAccount);
      $('open-recover-receipt')?.classList.remove('hidden');
      $('open-receipt-history')?.classList.toggle('hidden',!['owner','freelancer','staff','cashier','manager'].includes(state.role));
      $('open-declaration-history')?.classList.toggle('hidden',!['owner','freelancer'].includes(state.role));
    }else if(screen==='shop'){
      if(state.role==='customer'){showWorkspaceScreen('dashboard',{fromBack:true});return;}
      $('shop-home')?.classList.remove('hidden');
      setShopTab('products');
      // Keep the POS stock catalogue inside the sale workflow only.
      // Do not display registered product cards in the Shop overview.
      const inventoryPanel=$('products-panel');
      inventoryPanel?.classList.add('hidden');
      inventoryPanel?.setAttribute('aria-hidden','true');
      void loadBusinessProfile().catch(err=>showNotice('Shop profile could not be loaded. '+(err.message||''),true));
      
      const isShopOwner = state.role === 'owner';
      document.querySelector('#shop-home > .shop-directory-card')?.classList.remove('hidden');
      $('shop-register-product-card')?.classList.toggle('hidden', !isShopOwner);
      $('shop-owner-note')?.classList.toggle('hidden', isShopOwner);
      if($('shop-directory-title'))$('shop-directory-title').textContent='Find Products';
      if($('shop-product-results'))$('shop-product-results').classList.add('hidden');
    }else if(screen==='lost-goods'){
      $('shop-lost-items-panel')?.classList.remove('hidden');
      document.querySelectorAll('[data-lost-owner-only]').forEach(el=>el.classList.toggle('hidden',!['owner','manager','freelancer'].includes(state.role)));
      document.querySelectorAll('[data-lost-panel]').forEach(el=>el.classList.add('hidden'));
      if(['owner','manager','freelancer'].includes(state.role))void loadLostItems();
    }else if(screen==='customers'){
      if(!['owner','manager','freelancer'].includes(state.role)){showWorkspaceScreen('dashboard',{fromBack:true});return;}
      pos?.classList.remove('hidden');
      posGrid?.classList.add('hidden');
      document.querySelector('.customer-lookup-panel')?.classList.add('hidden');
      $('owner-customers-section')?.classList.remove('hidden');
      $('owner-dashboard-view')?.classList.add('hidden');
      // Keep workspace navigation stable; do not force-scroll the whole page when opening Customers.
      window.dispatchEvent(new Event('swass:dashboard-open'));
    }else if(screen==='loans'){
      if(!['owner','freelancer','vendor','customer'].includes(state.role)){showNotice('Loans are available to shop owners, freelancers and customers.',true);showWorkspaceScreen('dashboard',{fromBack:true});return;}
      $('loans-home')?.classList.remove('hidden');
      void loadLoansWorkspace();
    }else if(screen==='profile'){
      renderAccountProfile();
      if(['owner','manager','vendor','freelancer'].includes(state.role)){
        dashboardBusinessCard?.classList.add('hidden');
        // Profile is a separate workspace, not part of the receipt/POS screen.
        // Show its own container directly below the E-RECEIPT header.
        pos?.classList.add('hidden');
        pos?.classList.remove('profile-workspace-mode');
        owner?.classList.remove('hidden');
        owner?.classList.add('profile-workspace-mode');
        // Profile has only its business, account and (for owners) team cards.
        owner?.querySelectorAll(':scope > *:not(#profile-panel):not(#owner-staff-area)').forEach(el=>el.classList.add('hidden'));
        owner?.querySelector('#owner-staff-area')?.classList.remove('hidden');
        profile?.classList.remove('hidden');
        // Preserve the user's current scroll position when switching workspace sections.
        // Avoid delayed scroll resets that make the page visibly jump.
        void Promise.resolve().then(()=>renderAccountProfile());
      }else{
        document.getElementById('staff-profile-panel')?.classList.remove('hidden');
      }
    }
    document.querySelectorAll('#workspace-nav [data-workspace="loans"]').forEach(el=>{const allowed=['owner','freelancer','vendor','customer'].includes(state.role);el.hidden=!allowed;el.classList.toggle('hidden',!allowed);el.style.setProperty('display',allowed?'':'none','important');el.setAttribute('aria-hidden',allowed?'false':'true');});
    document.querySelectorAll('#workspace-nav button').forEach(b=>b.classList.toggle('active',b.dataset.workspace===screen));
    // Re-apply the customer dock after workspace visibility and active-tab updates.
    if(state.role==='customer')enforceCustomerReceiptActions();
    syncGlobalBackButton();
  }

  function showPOS(){ if(!state.token){showLogin();return;} document.body.classList.add('workspace-active'); $('login-view').classList.add('hidden'); $('back-to-login-btn')?.classList.remove('hidden'); const posView=$('pos-view');posView?.classList.add('hidden');posView?.classList.remove('workspace-issue-mode','profile-workspace-mode'); $('welcome-back-banner')?.classList.add('hidden'); $('profile-menu-btn')?.classList.remove('hidden'); $('logout-btn')?.classList.remove('hidden'); const label=$('user-label');label.textContent=state.userName||state.staffTitle||(state.role==='cashier'?'Shop Attendant':state.role?state.role.replace('_',' '):'Staff');if(state.userPhotoData){const avatar=document.createElement('img');avatar.src=state.userPhotoData;avatar.alt='Profile photo';avatar.style.cssText='width:30px;height:30px;object-fit:cover;border-radius:50%;vertical-align:middle;margin-right:8px';label.prepend(avatar);} $('dashboard-link').classList.toggle('hidden', !['owner','manager','vendor','freelancer'].includes(state.role));$('workspace-nav').classList.toggle('hidden',state.role==='super_admin');const isCustomerAccount=state.role==='customer';document.body.classList.toggle('customer-account-active',isCustomerAccount);document.body.classList.toggle('freelancer-account-active',state.role==='freelancer');const canAccessShopTab=!isCustomerAccount&&['owner','vendor','freelancer'].includes(state.role);document.querySelectorAll('#workspace-nav [data-workspace="shop"]').forEach(el=>{el.hidden=!canAccessShopTab;el.classList.toggle('hidden',!canAccessShopTab);el.style.setProperty('display',canAccessShopTab?'':'none','important');el.setAttribute('aria-hidden',canAccessShopTab?'false':'true');});document.querySelectorAll('#workspace-nav [data-workspace="customers"]').forEach(el=>{el.hidden=true;el.classList.add('hidden');el.style.setProperty('display','none','important');el.setAttribute('aria-hidden','true');});if(state.role==='customer')enforceCustomerReceiptActions();syncGlobalBackButton();  }
  async function lookupCustomer(ev){
    ev.preventDefault();
    const phone=$('lookup-phone').value.trim();
    const nationalId=$('lookup-national-id').value.trim();
    const message=$('customer-lookup-message');
    const result=$('customer-lookup-result');
    message.textContent='Searching customer records…';result.innerHTML='';
    try{
      const data=await request('/api/v1/customers/lookup',{method:'POST',body:JSON.stringify({phone,nationalId})});
      if(!data.found){
        message.textContent='No matching customer was found. Register the customer to continue.';
        result.innerHTML='<div class="customer-result"><p><strong>New customer</strong></p><p class="muted small">Enter the customer details at checkout, then issue the first receipt to save their customer record.</p><button type="button" id="register-lookup-customer" class="btn btn-light">Register new customer</button></div>';
        return;
      }
      const c=data.customer;
      $('buyer-name').value=c.fullName||'';$('buyer-phone').value=c.phone||'';
      $('buyer-email').value=c.email||'';
      $('buyer-id').value=nationalId;
      message.textContent='Customer found. Their details have been added to the next sale.';
      const history=(data.recentReceipts||[]).map(r=>'<li>'+escapeHtml(r.receiptNo)+' · '+money(r.totalKes)+' · '+escapeHtml(new Date(r.issuedAt).toLocaleDateString('en-KE'))+'</li>').join('');
      result.innerHTML='<div class="customer-result"><div class="customer-result-head"><strong>'+escapeHtml(c.fullName)+'</strong><span class="customer-match">Verified match</span></div><p>Phone: '+escapeHtml(c.phone)+'</p><p>National ID: •••• '+escapeHtml(c.nationalIdLast4||'')+'</p><p>Previous purchases: '+Number(c.purchaseCount||0)+' · Loyalty points: '+Number(c.loyaltyPoints||0)+'</p><p>Lifetime spend: '+money(c.lifetimeSpendKes)+'</p>'+(history?'<strong>Recent receipts</strong><ul>'+history+'</ul>':'<p class="muted small">No previous receipts in this branch.</p>')+'<button type="button" id="add-customer-package" class="btn btn-primary">Add New Package</button></div>';
    }catch(e){message.textContent=e.message||'Could not find customer.';}
  }
  async function openReceiptPdf(receiptId){
    const pdfWindow=window.open('about:blank','_blank');
    if(!pdfWindow){showNotice('Allow pop-ups to open the receipt PDF.',true);return;}
    pdfWindow.document.title='AURORA E-RECEIPT';
    try{
      const response=await fetch(API+'/api/v1/receipts/'+encodeURIComponent(receiptId)+'/pdf',{
        method:'GET',headers:{Authorization:'Bearer '+state.token},cache:'no-store'
      });
      if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.message||'Could not open the receipt PDF.');}
      const blob=await response.blob();
      pdfWindow.location.href=URL.createObjectURL(blob);
    }catch(error){pdfWindow.close();showNotice(error.message||'Could not open the receipt PDF.',true);}
  }
  function renderFreelancerHomeShop(){if(state.role!=='freelancer')return;const p=state.businessProfile||{};const name=String(p.businessName||'').trim();const store=String(p.storeName||'').trim();const location=String(p.storeLocation||'').trim();const title=$('freelancer-shop-name');const details=$('freelancer-shop-details');const message=$('freelancer-home-message');if(title)title.textContent=name||store||'Shop details unavailable';if(details)details.textContent=[store&&store!==name?store:'',location].filter(Boolean).join(' · ');if(message)message.textContent=name?'You are connected to this shop. Your work is linked to its registered business account.':'Your account is signed in, but its shop details could not be confirmed. Please contact support.';}
  async function loadBusinessProfile(){const d=await request('/api/v1/business/profile');const p=d.profile||{};state.businessProfile=p;renderFreelancerHomeShop();state.shopInsidePhotoDraft=undefined;state.shopOutsidePhotoDraft=undefined;if(!state.userName){state.userName=p.ownerFullName||p.ownerName||p.fullName||p.name||'';if(state.userName)saveSession();}$('profile-business-name').value=p.businessName||'';$('profile-business-phone').value=p.businessPhone||'';$('profile-business-email').value=p.businessEmail||'';$('profile-store-name').value=p.storeName||'';$('profile-store-location').value=p.storeLocation||'';$('profile-legal-name').value=p.legalName||'';$('profile-house-name').value=p.houseName||'';$('profile-floor').value=p.floor||'';$('profile-house-number').value=p.houseNumber||'';$('profile-website').value=p.websiteUrl||'';$('profile-kra-pin').value=p.kraPin||'';$('profile-registration-code').value=p.registrationCode||'';$('profile-outlet-id').value=p.outletId||'';$('profile-terminal-number').value=p.terminalNumber||'';$('profile-receipt-header').value=p.receiptHeader||'';$('profile-receipt-footer').value=p.receiptFooter||'';state.profileLogoData=p.logoData||undefined;const img=$('logo-preview');if(state.profileLogoData){img.src=state.profileLogoData;img.classList.remove('hidden');}else{img.removeAttribute('src');img.classList.add('hidden');}const inside=$('profile-shop-inside-preview'),outside=$('profile-shop-outside-preview');if(inside){if(p.shopInsidePhotoData){inside.src=p.shopInsidePhotoData;inside.classList.remove('hidden');}else{inside.removeAttribute('src');inside.classList.add('hidden');}}if(outside){if(p.shopOutsidePhotoData){outside.src=p.shopOutsidePhotoData;outside.classList.remove('hidden');}else{outside.removeAttribute('src');outside.classList.add('hidden');}}renderDashboardBusinessProfile();}
  async function compressLogo(file){
    if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('Choose PNG, JPG or WebP.');
    let bitmap;
    try{bitmap=await createImageBitmap(file);}catch{throw new Error('This image could not be opened. Please choose another PNG, JPG or WebP image.');}
    try{
      let width=bitmap.width,height=bitmap.height;
      const maxSide=640;
      if(width>maxSide||height>maxSide){const scale=Math.min(maxSide/width,maxSide/height);width=Math.max(1,Math.round(width*scale));height=Math.max(1,Math.round(height*scale));}
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Your browser could not prepare the logo.');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(bitmap,0,0,width,height);
      let blob=null;
      for(let pass=0;pass<7;pass++){
        const quality=[0.82,0.72,0.62,0.52,0.42,0.32,0.25][pass];
        blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
        if(blob&&blob.size<=45000)break;
        if(pass===2){canvas.width=Math.max(1,Math.round(canvas.width*0.8));canvas.height=Math.max(1,Math.round(canvas.height*0.8));ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);}
      }
      if(!blob||blob.size>45000)throw new Error('This logo is too detailed to reduce. Please choose a simpler image.');
      return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not prepare the logo.'));reader.readAsDataURL(blob);});
    }finally{bitmap.close?.();}
  }
  async function loadStaffInvitations(){
    const list=$('staff-invitations-list');if(!list)return;
    list.innerHTML='<div class="empty">Loading invitations…</div>';
    try{
      const data=await request('/api/v1/staff/invitations');const rows=data.invitations||[];
      if(!rows.length){list.innerHTML='<div class="empty">No staff invitations yet.</div>';return;}
      list.innerHTML=rows.map(i=>{
        const status=i.accepted?'Joined':i.revokedAt?'Revoked':new Date(i.expiresAt)<=new Date()?'Expired':'Email sent · Awaiting acceptance';
        const canRevoke=!i.accepted&&!i.revokedAt&&new Date(i.expiresAt)>new Date();
        return '<article class="history-row"><div class="history-row-top"><strong>'+escapeHtml(i.fullName||'Staff member')+'</strong><strong>'+status+'</strong></div><div class="history-row-meta">'+escapeHtml(i.role||'Shop Attendant')+' · '+escapeHtml(i.email||'')+' · '+escapeHtml(i.phone||'')+'</div><div class="history-row-meta">Invitation expires: '+escapeHtml(new Date(i.expiresAt).toLocaleString('en-KE'))+'</div>'+(canRevoke?'<button class="btn btn-light" type="button" data-revoke-invite="'+escapeHtml(i.id)+'">Revoke invitation</button>':'')+'</article>';
      }).join('');
    }catch(e){list.innerHTML='<div class="empty">'+escapeHtml(e.message||'Could not load invitations.')+'</div>';}
  }
  const staffInviteForm=$('staff-invite-form');
  const showStaffInvite=$('show-staff-invite-form');
  const cancelStaffInvite=$('cancel-staff-invite');
  const setStaffInviteOpen=open=>{staffInviteForm?.classList.toggle('hidden',!open);if(showStaffInvite){showStaffInvite.textContent=open?'Close invitation form':'＋ Send invitation';showStaffInvite.setAttribute('aria-expanded',String(open));}};
  showStaffInvite?.addEventListener('click',()=>setStaffInviteOpen(staffInviteForm?.classList.contains('hidden')));
  cancelStaffInvite?.addEventListener('click',()=>{staffInviteForm?.reset();setStaffInviteOpen(false);});
  $('staff-invite-form')?.addEventListener('submit',async e=>{
    e.preventDefault();const btn=$('create-staff-invite'),message=$('staff-invite-message');
    btn.disabled=true;btn.textContent='Sending invitation…';message.textContent='Sending a secure invitation email…';
    try{
      const payload={fullName:$('staff-invite-name').value.trim(),email:$('staff-invite-email').value.trim(),phone:$('staff-invite-phone').value.trim(),role:$('staff-invite-role').value};
      const data=await request('/api/v1/staff/invitations',{method:'POST',body:JSON.stringify(payload)});
      if(payload.role==='Freelancer' && data.approvalRequired){
        message.textContent='Owner approval code sent to the registered phone ending '+data.ownerPhoneHint+'.';
        const code=window.prompt('Enter the 6-digit code sent to the SHOP OWNER\'S registered phone to approve this freelancer:');
        if(!code)throw new Error('Freelancer invitation cancelled. Owner approval is required.');
        message.textContent='Verifying shop owner approval…';
        const approved=await request('/api/v1/staff/invitations/approve',{method:'POST',body:JSON.stringify({invitationId:data.invitationId,code:code.trim()})});
        message.textContent=approved.message||'Owner approved the freelancer. Invitation email sent.';
      }else{
        message.textContent=payload.role==='Vendor'
          ?'Free Shop Staff invitation sent. No M-Pesa payment or activation fee is required. Access follows the shop owner’s active subscription.'
          :'Freelancer invitation sent after owner approval. Access follows the linked shop’s active subscription.';
      }
      $('staff-invite-form').reset();setStaffInviteOpen(false);await loadStaffInvitations();
    }catch(err){message.textContent=err.message||'Could not send the staff invitation.';}
    finally{btn.disabled=false;btn.textContent='Send email invitation';}
  });
  $('staff-invitations-list')?.addEventListener('click',async e=>{
    const btn=e.target.closest('[data-revoke-invite]');if(!btn)return;
    btn.disabled=true;
    try{await request('/api/v1/staff/invitations/'+encodeURIComponent(btn.dataset.revokeInvite),{method:'DELETE'});$('staff-invite-message').textContent='Invitation revoked.';await loadStaffInvitations();}
    catch(err){$('staff-invite-message').textContent=err.message||'Could not revoke invitation.';btn.disabled=false;}
  });
  async function loadProducts(){
    const q=$('product-search').value.trim(); const low=$('low-stock').checked;
    const params=new URLSearchParams(); if(q) params.set('q',q); if(low) params.set('lowStock','true');
    $('product-list').innerHTML='<div class="empty">Loading products…</div>';
    try { const data=await request(`/api/v1/products?${params}`); state.products=data.products||[]; renderProducts(); }
    catch(e){ $('product-list').innerHTML=`<div class="empty">${escapeHtml(e.message)}</div>`; showNotice('Could not load products. Check the API address and your connection.',true); }
  }
  function renderProducts(){
    $('product-count').textContent=`${state.products.length} items`;
    if(!state.products.length){$('product-list').innerHTML='<div class="empty">No products found. Add products through the inventory manager first.</div>';return;}
    $('product-list').innerHTML=state.products.map(p=>{
      const stock=Number(p.stockQty); const stockClass=stock<=0?'out':stock<=Number(p.reorderLevel)?'low':'';
      const unavailable = stock <= 0;
      const stockLabel = unavailable ? 'Out of stock' : stock <= Number(p.reorderLevel) ? `Low stock · ${stock} left` : `${stock} in stock`;
      return `<button class="product-card" data-add="${p.id}" type="button" ${unavailable?'disabled aria-disabled="true"':''}><span class="product-name">${escapeHtml(p.name)}</span><span class="product-meta"><span class="price">${money(p.priceKes)}</span><span class="stock ${stockClass}">${stockLabel}</span></span>${p.sku?`<span class="stock">SKU: ${escapeHtml(p.sku)}</span>`:''}</button>`;
    }).join('');
  }
  function addToCart(id){ const p=state.products.find(x=>x.id===id); if(!p)return; const stock=Math.max(0,Number(p.stockQty)||0); const old=state.cart.get(id); if(stock<=0){showNotice('This product is out of stock.',true);return;} if((old?.qty||0)>=stock){showNotice('Available stock limit reached. Update inventory first.',true);return;} state.cart.set(id,{product:p,qty:(old?.qty||0)+1,unitPriceKes:old?.unitPriceKes??Number(p.priceKes),imei:old?.imei||'',directSale:false});hideNotice();renderCart(); }
  function changeQty(id,delta){const row=state.cart.get(id);if(!row)return;const next=row.qty+delta;if(!row.directSale){const stock=Math.max(0,Number(row.product.stockQty)||0);if(next>stock){showNotice('Only '+stock+' units are currently in stock.',true);return;}}if(next<=0)state.cart.delete(id);else row.qty=next;renderCart();}
  function totals(){const subtotal=[...state.cart.values()].reduce((s,r)=>s+Number(r.unitPriceKes??r.product.priceKes)*r.qty,0);const requested=Math.max(0,Math.floor(Number($('discount').value)||0));const discount=Math.min(subtotal,requested);if(requested>subtotal)$('discount').value=String(discount);return {subtotal,discount,total:subtotal-discount};}
  function renderCart(){
    const rows=[...state.cart.entries()];
    $('receipt-add-product-toggle')?.classList.remove('hidden');$('receipt-add-product-toggle').textContent=rows.length?'＋ Add another product':'＋ Add product';
    $('cart-list').innerHTML=rows.length?rows.map(([id,r])=>{
      const serials=Array.isArray(r.serials)?r.serials:[r.imei||''];
      return `<div class="cart-row simple-cart-row"><div><div class="cart-row-name">${escapeHtml(r.product.name)}</div><label class="cart-unit-price">Price (KSh)<input type="number" min="1" max="100000000000" step="1" inputmode="numeric" data-price="${id}" value="${Number(r.unitPriceKes??r.product.priceKes)}" required></label><div class="cart-row-sub cart-line-total">Line total: ${money(Number(r.unitPriceKes??r.product.priceKes)*r.qty)}</div>${[0,1].map(slot=>`<div class="simple-cart-serial"><input type="text" maxlength="80" data-serial-index="${id}" data-index="${slot}" value="${escapeHtml(serials[slot]||'')}" placeholder="IMEI ${slot+1} / serial (optional)"><button type="button" class="btn btn-light btn-small" data-scan-serial="${id}" data-index="${slot}">Scan</button></div>`).join('')}</div></div>`;
    }).join(''):'<div class="empty">Your sale is empty. Add the first item to begin.</div>';
    const t=totals(); $('subtotal').textContent=money(t.subtotal);$('total').textContent=money(t.total);$('checkout-open').disabled=!rows.length||t.total<0;$('checkout-open').textContent='2 · Issue Receipt →';const checkoutBusy=(!$('checkout-modal')?.classList.contains('hidden')||!$('receipt-modal')?.classList.contains('hidden'));$('checkout-open').classList.toggle('hidden',checkoutBusy);
  }
  // Checkout and receipt dialogs must live under <body>, not inside the hidden dashboard view.
  // Otherwise their hidden ancestor prevents them from appearing when a sale is started from the POS.
  ['checkout-modal','receipt-modal','imei-scanner-modal'].forEach(id=>{const modal=$(id);if(modal&&modal.parentElement!==document.body)document.body.appendChild(modal);});
  function openCheckout(){$('checkout-customer-step')?.classList.remove('hidden');$('checkout-payment-step')?.classList.add('hidden');const items=[...state.cart.values()];if(!items.length){showNotice('Add at least one product before customer details.',true);return;}const invalid=[...$('cart-list').querySelectorAll('[data-price]')].some(input=>!Number.isSafeInteger(Number(input.value))||Number(input.value)<1);if(invalid){showNotice('Enter a valid price for each product before continuing.',true);return;}$('buyer-id').required=true;$('checkout-total').textContent=money(totals().total);$('receipt-mpesa-amount').value=String(totals().total);$('receipt-mpesa-phone').value=$('buyer-phone').value.trim();$('receipt-mpesa-fields').classList.toggle('hidden',$('payment-method').value!=='mpesa');$('checkout-error').textContent='';const modal=$('checkout-modal');$('checkout-open').classList.add('hidden');modal.classList.remove('hidden');modal.setAttribute('aria-hidden','false');const card=modal.querySelector('.modal-card');if(card)card.scrollTop=0;syncGlobalBackButton();}
  function makeReceiptMarkup(receipt, sale, customer){
    const business=receipt.business||{};
    const lines=sale.items.map((i,index)=>{const serials=Array.isArray(i.serials)?i.serials.filter(Boolean):(i.serialNo?[i.serialNo]:[]);const serialMarkup=serials.map((serialNo,serialIndex)=>`<div class="receipt-serial">IMEI / Serial ${serialIndex+1}: ${escapeHtml(serialNo)}<span id="imei-qr-${index}-${serialIndex}" class="imei-qr"></span></div>`).join('');return `<div class="receipt-line"><span><strong>${escapeHtml(i.name)}</strong> × ${i.qty}<br><small>Unit price: ${money(i.price)}${serialMarkup}</small></span><strong>${money(i.price*i.qty)}</strong></div>`;}).join('');
    const verifyUrl=new URL('verify.html',window.location.href).href+'?token='+encodeURIComponent(receipt.qrToken); const recoveryUrl=new URL('recover.html',window.location.href).href;
    return `<section class="receipt-seller-details"><div class="receipt-center">${business.logoData?'<img class="receipt-logo" src="'+escapeHtml(business.logoData)+'" alt="Business logo">':''}<h2>${escapeHtml(business.name||'BUSINESS NAME')}</h2>
      ${business.storeName?`<div>${escapeHtml(business.storeName)}</div>`:''}
      ${business.location?`<div>${escapeHtml(business.location)}</div>`:''}
      ${business.phone?`<div>Tel: ${escapeHtml(business.phone)}</div>`:''}
      ${business.email?`<div>Email: ${escapeHtml(business.email)}</div>`:''}
      ${business.receiptHeader?`<div>${escapeHtml(business.receiptHeader)}</div>`:''}
      <div class="muted">OFFICIAL SALES RECEIPT</div></div>
      <div class="receipt-seller-meta">Date sold: ${new Date(receipt.issuedAt||Date.now()).toLocaleString('en-KE')}<br>Sales agent: ${escapeHtml(receipt.cashier?.name||'Staff')}<br>Agent phone: ${escapeHtml(receipt.cashier?.phone||'Not available')}<br>Payment: ${escapeHtml(sale.paymentMethod.toUpperCase())}</div></section>
      <div class="receipt-party-separator"></div><section class="receipt-customer-details"><strong>CUSTOMER DETAILS</strong>${customer?`<div>Name: ${escapeHtml(customer.fullName)}</div><div>National ID: ${escapeHtml(customer.nationalId||'Not provided')}</div><div>Phone: ${escapeHtml(customer.phone)}</div>${customer.email?`<div>Email: ${escapeHtml(customer.email)}</div>`:''}`:'<div>Walk-in customer</div>'}</section>
      <div class="receipt-divider"></div><div>Receipt: <strong>${escapeHtml(receipt.receiptNo)}</strong></div>
      <div class="receipt-center"><strong>SCAN TO VERIFY RECEIPT</strong><div id="receipt-qr" class="receipt-qr"></div><small>Receipt verification QR code</small></div>
            <div class="receipt-divider"></div>${lines}<div class="receipt-divider"></div>
      <div class="receipt-line"><span>Subtotal</span><span>${money(sale.subtotal)}</span></div>
      <div class="receipt-line"><span>Discount</span><span>${money(sale.discount)}</span></div>
      <div class="receipt-line"><strong>TOTAL</strong><strong>${money(receipt.totalKes)}</strong></div>
      <div class="receipt-center" style="margin:20px auto 14px"><div class="official-paid-stamp"><div class="stamp-business">${escapeHtml(business.name||"BUSINESS NAME")}</div><div class="stamp-paid">ISSUED</div><div class="stamp-date">DATE: ${escapeHtml(new Date(receipt.issuedAt||Date.now()).toLocaleDateString('en-KE'))}</div><div class="stamp-branch">${escapeHtml(business.storeName||business.location||"OFFICIAL RECEIPT")}</div></div></div>
      <div class="receipt-divider"></div><div class="receipt-center">Thank you for shopping with us!
      ${business.receiptFooter?`<br>${escapeHtml(business.receiptFooter)}`:''}
      <br><small>Scan/check online: ${escapeHtml(verifyUrl)}</small><br><small>Lost this receipt? Recover it using your phone and OTP: ${escapeHtml(recoveryUrl)}</small></div>`;
  }
  async function completeSale(ev){
    ev.preventDefault(); const items=[...state.cart.values()]; if(!items.length)return;
    const priceInputs=[...$('cart-list').querySelectorAll('[data-price]')];
    const invalidPrice=priceInputs.some(input=>!Number.isSafeInteger(Number(input.value))||Number(input.value)<1||Number(input.value)>100000000000);
    if(invalidPrice){$('checkout-error').textContent='Enter a valid customer price for every item before issuing the receipt.';return;}
    // Read the final values directly from the visible fields at checkout so
    // the receipt payload can never fall back to an older product price.
    priceInputs.forEach(input=>{const row=state.cart.get(input.dataset.price);if(row)row.unitPriceKes=Number(input.value);});
    const t=totals(); const needsBuyer=true;
    const needsIdentifier=p=>!!p.requiresBuyerId||/\b(phone|mobile|smartphone|iphone|ipad|tablet|laptop|notebook|computer|desktop|television|tv|camera|watch|console|electronics?)\b/i.test(String(p.name||''));
    if(items.some(r=>needsIdentifier(r.product)&&!((Array.isArray(r.serials)&&r.serials.some(v=>String(v||'').trim()))||String(r.imei||'').trim()))){$('checkout-error').textContent='Enter the IMEI / serial number for every phone or identifiable electronic item before issuing the receipt.';return;}
    const customer={fullName:$('buyer-name').value.trim(),phone:$('buyer-phone').value.trim(),...($('buyer-email').value.trim()?{email:$('buyer-email').value.trim()}:{}),...($('buyer-id').value.trim()?{nationalId:$('buyer-id').value.trim()}:{})};
    if(!customer.fullName||!customer.phone){ $('checkout-error').textContent='Enter the customer full name and phone number to continue.';return; }
    const emailField=$('buyer-email');if(customer.email&&!emailField.checkValidity()){ $('checkout-error').textContent='Enter a valid customer email address or leave the email field blank.';emailField.focus();return; }
    if(needsBuyer&&!customer.nationalId){ $('checkout-error').textContent='Enter the customer National ID number for this identified product.';$('buyer-id').focus();return; }
    const saleId=uuid();const payload={clientUuid:saleId,receiptNo:`AR-${new Date().toISOString().slice(0,10).replace(/-/g,'')}-${saleId.replace(/-/g,'').slice(0,10).toUpperCase()}`,paymentMethod:$('payment-method').value,issuedAt:new Date().toISOString(),discountKes:t.discount,items:items.map(r=>{const price=Number(r.unitPriceKes??r.product.priceKes),codes=(Array.isArray(r.serials)?r.serials.filter(v=>String(v||'').trim()):[]);const base=r.directSale?{name:r.product.name,unitPriceKes:price,requiresBuyerId:!!r.product.requiresBuyerId}:{productId:r.product.id,unitPriceKes:price};const serials=codes.length?codes:(r.imei&&r.imei.trim()?[r.imei.trim()]:[]);return {...base,qty:r.qty,...(serials.length?{serialNo:serials.join(' | ')}:{})};})};
    payload.customer=customer;
    const btn=$('complete-sale');btn.disabled=true;btn.textContent='Issuing receipt…';$('checkout-error').textContent='';
    try{
      if(payload.paymentMethod==='mpesa'){
        const payPhone=$('receipt-mpesa-phone')?.value.trim()||'';
        const payAmount=Number($('receipt-mpesa-amount')?.value||t.total);
        if(!payPhone)throw new Error('Enter the M-Pesa phone number to receive the STK prompt.');
        if(!Number.isSafeInteger(payAmount)||payAmount!==t.total)throw new Error('The M-Pesa amount must match the receipt total of '+money(t.total)+'.');
        btn.textContent='Requesting STK push…';
        const started=await request('/api/v1/mpesa/stk-push',{method:'POST',body:JSON.stringify({purpose:'receipt_sale',phone:payPhone,amountKes:payAmount})});
        if(!started.paymentId)throw new Error('The payment provider did not return a payment reference. Do not retry until payment status is checked.');
        $('checkout-error').textContent='STK prompt sent to '+started.phone+'. Enter your M-Pesa PIN to pay '+money(started.amountKes)+'.';
        const deadline=Date.now()+120000;let confirmed=false;
        while(Date.now()<deadline){
          await new Promise(resolve=>setTimeout(resolve,3000));
          const status=await request('/api/v1/mpesa/payments/'+encodeURIComponent(started.paymentId));
          if(status.status==='success'){confirmed=true;payload.mpesaReceiptNumber=status.receiptNumber||'';break;}
          if(status.status==='failed')throw new Error('M-Pesa payment was not completed. No receipt has been issued.');
          $('checkout-error').textContent='Waiting for M-Pesa confirmation… Complete the STK prompt on your phone.';
        }
        if(!confirmed)throw new Error('Payment is still pending. No receipt has been issued. Check payment status before trying again.');
      }
      btn.textContent='Issuing receipt…';
      const receipt=await request('/api/v1/receipts',{method:'POST',body:JSON.stringify(payload)});
      state.lastReceipt=receipt; const sale={items:items.map(r=>({name:r.product.name,qty:r.qty,price:Number(r.unitPriceKes??r.product.priceKes),serials:Array.isArray(r.serials)?r.serials.filter(Boolean):(r.imei&&r.imei.trim()?[r.imei.trim()]:[])})),subtotal:Number(receipt.subtotalKes??t.subtotal),discount:Number(receipt.discountKes??t.discount),paymentMethod:payload.paymentMethod};
      $('receipt-paper').innerHTML=makeReceiptMarkup(receipt,sale,payload.customer);if(window.QRCode){try{if(receipt.qrToken){const verifyUrl=new URL('verify.html',window.location.href).href+'?token='+encodeURIComponent(receipt.qrToken);new QRCode($('receipt-qr'),{text:verifyUrl,width:116,height:116,correctLevel:QRCode.CorrectLevel.M});}sale.items.forEach((item,index)=>{(item.serials||[]).forEach((serialNo,serialIndex)=>{const target=$('imei-qr-'+index+'-'+serialIndex);if(target)new QRCode(target,{text:serialNo,width:72,height:72,correctLevel:QRCode.CorrectLevel.M});});});}catch(error){console.warn('Receipt QR rendering failed:',error?.message||'unknown error');}}$('checkout-modal').classList.add('hidden');$('receipt-modal').classList.remove('hidden');$('receipt-modal').setAttribute('aria-hidden','false');state.cart.clear();$('discount').value='0';$('checkout-form').reset();renderCart();const emailStatus=$('receipt-email-status');if(emailStatus){emailStatus.textContent='Email: '+(receipt.emailDelivery?.message||(payload.customer?.email?'Delivery status unavailable.':'No customer email was provided.'))+' WhatsApp: '+(receipt.whatsappDelivery?.message||(payload.customer?.phone?'Delivery status unavailable.':'No customer phone was provided.'));emailStatus.classList.toggle('error',!!((payload.customer?.email&&!receipt.emailDelivery?.sent)||(payload.customer?.phone&&!receipt.whatsappDelivery?.sent)));}window.dispatchEvent(new CustomEvent('swass:sale-issued',{detail:{receiptNo:receipt.receiptNo,totalKes:receipt.totalKes}}));if(state.role==='cashier')await loadStaffSalesSummary();if(['owner','manager'].includes(state.role))void loadSubscriptionBalance();hideNotice();
    }catch(e){$('checkout-error').textContent=e.message;}
    finally{btn.disabled=false;btn.textContent='Issue receipt';}
  }
  let subscriptionCountdownTimer=null;
  function updateSubscriptionCountdown(endsAt){
    const output=$('subscription-expiry-countdown');if(subscriptionCountdownTimer)clearInterval(subscriptionCountdownTimer);if(!output)return;
    const expiry=endsAt?new Date(endsAt).getTime():NaN;
    const tick=()=>{if(!Number.isFinite(expiry)){output.textContent='Not active';return;}const left=expiry-Date.now();if(left<=0){output.textContent='Expired';return;}const d=Math.floor(left/86400000),h=Math.floor(left%86400000/3600000),m=Math.floor(left%3600000/60000),sec=Math.floor(left%60000/1000);output.textContent=d+'d '+h+'h '+m+'m '+sec+'s';};
    tick();subscriptionCountdownTimer=window.setInterval(tick,1000);
  }
  async function loadSubscriptionBalance(){
    if(!['owner','manager','freelancer'].includes(state.role))return;
    const status=$('subscription-status'),remaining=$('subscription-receipts-remaining'),balance=$('subscription-wallet-balance'),expiry=$('subscription-expiry'),remainder=$('subscription-wallet-remainder'),message=$('subscription-balance-message');
    if(message)message.textContent='Refreshing subscription and receipt balance…';
    try{
      const data=await request('/api/v1/mpesa/account-summary',{cache:'no-store'});
      const sub=data.subscription;
      if($('home-subscription-status'))$('home-subscription-status').textContent=sub?.active?((sub.plan||'').toUpperCase()+' · ACTIVE'):(sub?'EXPIRED':'PAYMENT REQUIRED');
      if(status)status.textContent=sub?.active?'Active':(sub?'Expired':'Payment required');
      if(expiry)expiry.textContent=sub?.endsAt?'Expires: '+new Date(sub.endsAt).toLocaleString('en-KE'):(sub?'Subscription expired or inactive':'No active subscription');
      updateSubscriptionCountdown(sub?.endsAt);
      if(remaining)remaining.textContent=(data.subscription?.active?'Unlimited':Number(data.receiptsRemaining||0).toLocaleString('en-KE'));
      if(balance)balance.textContent=sub?.active?'Included':money(data.balanceKes);
      if(remainder)remainder.textContent=sub?.active?'No receipt top-ups required':'Subscription includes unlimited receipts once active.';
      if(message)message.textContent=sub?.active?'Your paid subscription includes unlimited receipts until the plan expires. No per-receipt wallet charge applies.': 'Pay KSh 100 monthly or KSh 900 yearly to unlock unlimited receipts for the subscription period.';
    }catch(error){if($('home-subscription-status'))$('home-subscription-status').textContent='Unavailable';if(message)message.textContent=error.message||'Could not load your subscription balance.';}
  }
  // Put the existing M-Pesa subscription/top-up form behind compact dashboard tabs.
  const dashboardPaymentSlot = $('dashboard-payment-form-slot');
  const dashboardPaymentPanel = $('dashboard-payment-panel');
  const existingPaymentCard = $('owner-mpesa-form')?.closest('section') || $('owner-payments-section')?.querySelector(':scope > section:first-child');
  if (dashboardPaymentSlot && existingPaymentCard) dashboardPaymentSlot.appendChild(existingPaymentCard);
  const vendorAccessTab = $('dashboard-vendor-tab');
  if (vendorAccessTab) {
    vendorAccessTab.classList.toggle('hidden', !['owner','freelancer'].includes(state.role));
    vendorAccessTab.addEventListener('click', () => {
      showWorkspaceScreen('profile');
      const team = $('owner-staff-area');
      if (team) team.open = true;
      setStaffInviteOpen(true);
      $('staff-invite-role').value = 'Vendor';
      $('staff-invite-message').textContent = 'Shop Staff and linked Freelancers do not pay an individual activation fee or subscription. Access follows the shop owner’s active subscription.';
      requestAnimationFrame(() => team?.scrollIntoView({behavior:'smooth',block:'center'}));
    });
  }
  function openSubscriptionPayment(purpose,plan){
    $('subscription-home')?.classList.add('is-payment-page');
    if($('owner-mpesa-purpose'))$('owner-mpesa-purpose').value=purpose;
    if(purpose==='subscription'&&$('owner-subscription-plan'))$('owner-subscription-plan').value=plan||'monthly';
    syncTumaFields();$('subscription-overview-view')?.classList.add('hidden');$('subscription-payment-view')?.classList.remove('hidden');$('subscription-payment-success')?.classList.add('hidden');$('owner-mpesa-form')?.classList.remove('hidden');
    $('subscription-payment-title').textContent=purpose==='subscription'?(plan==='yearly'?'Yearly Subscription · KSh 900':'Monthly Subscription · KSh 100'):'Buy Receipt Credits · KSh 4 each';
    $('subscription-payment-intro').textContent=purpose==='subscription'?'Enter your M-Pesa number and approve the STK prompt.':'Enter the amount you want to spend. Every KSh 4 buys one receipt.';
    $('owner-mpesa-phone')?.focus({preventScroll:true});
  }
  document.querySelectorAll('[data-payment-purpose]').forEach(tab=>{tab.addEventListener('click',()=>openSubscriptionPayment(tab.dataset.paymentPurpose,tab.dataset.subscriptionPlan||'monthly'));});
  function closeSubscriptionPayment(){ $('subscription-home')?.classList.remove('is-payment-page');$('subscription-payment-view')?.classList.add('hidden');$('subscription-overview-view')?.classList.remove('hidden');$('subscription-payment-success')?.classList.add('hidden');$('owner-mpesa-form')?.classList.remove('hidden');void loadSubscriptionBalance(); }
  $('subscription-payment-back')?.addEventListener('click',closeSubscriptionPayment);$('subscription-success-back')?.addEventListener('click',closeSubscriptionPayment);$('dashboard-payment-close')?.addEventListener('click',closeSubscriptionPayment);
  // Tuma subscription and wallet payments
  const tumaForm = $('owner-mpesa-form');
  const tumaPurpose = $('owner-mpesa-purpose');
  const syncTumaFields = () => {
    const isSubscription = tumaPurpose?.value === 'subscription';
    $('owner-topup-amount-wrap')?.classList.toggle('hidden', isSubscription);
    $('owner-mpesa-claim-wrap')?.classList.toggle('hidden', !isSubscription);
    $('owner-plan-wrap')?.classList.toggle('hidden', !isSubscription);
    $('owner-payment-amount-wrap')?.classList.toggle('hidden', !isSubscription);
    const plan = $('owner-subscription-plan')?.value || 'monthly';
    const fixedAmount = plan === 'yearly' ? 900 : 100;
    if ($('owner-payment-amount-display')) $('owner-payment-amount-display').value = fixedAmount.toLocaleString('en-KE');
    const topup = Number($('owner-topup-amount')?.value || 0);
    if (!isSubscription && $('owner-payment-amount-display')) $('owner-payment-amount-display').value = topup.toLocaleString('en-KE');
  };
  if (tumaPurpose) {
    tumaPurpose.addEventListener('change', syncTumaFields);
    $('owner-subscription-plan')?.addEventListener('change', syncTumaFields);
    $('owner-topup-amount')?.addEventListener('input', syncTumaFields);
    syncTumaFields();
  }
  if (tumaForm) tumaForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = $('owner-mpesa-message');
    const button = tumaForm.querySelector('button[type="submit"]');
    const purpose = tumaPurpose?.value || 'wallet_topup';
    const payload = { purpose, phone: $('owner-mpesa-phone').value.trim() };
    if (purpose === 'subscription') payload.plan = $('owner-subscription-plan').value;
    else payload.amountKes = Number($('owner-topup-amount').value);
    button.disabled = true;
    message.textContent = 'Connecting securely to Tuma Payments…';
    try {
      const started = await request('/api/v1/mpesa/stk-push', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      message.textContent = started.message || 'STK prompt requested. Check your phone and enter your M-Pesa PIN.';
      if (!started.paymentId) throw new Error('Tuma did not return a payment reference. Contact support before trying again.');
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        const current = await request('/api/v1/mpesa/payments/' + encodeURIComponent(started.paymentId));
        if (current.status === 'success') {
          await loadSubscriptionBalance();
          // A successful payment row is not enough for a subscription success screen:
          // confirm that the account summary now contains the active subscription.
          if (purpose === 'subscription') {
            const summary = await request('/api/v1/mpesa/account-summary', { cache: 'no-store' });
            if (!summary.subscription?.active) {
              message.textContent = 'Payment received. Your subscription is being activated; checking again…';
              continue;
            }
          }
          const plan=$('owner-subscription-plan')?.value||'monthly';const amount=Number(payload.amountKes||0);const count=Math.floor(amount/4);
          const confirmation=purpose==='subscription'?'Congratulations! Your '+plan+' subscription is now active.':'Congratulations! You have bought '+count.toLocaleString('en-KE')+' receipt'+(count===1?'':'s')+' for '+money(amount)+'.';
          $('subscription-payment-success-message').textContent=confirmation+(current.receiptNumber?' M-Pesa receipt: '+current.receiptNumber+'.':'');$('subscription-payment-success')?.classList.remove('hidden');$('owner-mpesa-form')?.classList.add('hidden');
          message.textContent=confirmation;showNotice('Payment confirmed successfully.');return;
        }
        if (current.status === 'failed') {
          message.textContent = 'Tuma reports that this payment was not completed. You can try again.';
          return;
        }
        message.textContent = 'Waiting for M-Pesa confirmation… Please complete the prompt on your phone.';
      }
      message.textContent = 'Payment is still pending. Do not pay again yet; refresh the payment page or contact support to check its status.';
    } catch (error) {
      message.textContent = error.message || 'Could not start or verify the Tuma payment. Please try again later.';
    } finally {
      button.disabled = false;
    }
  });

  $('owner-mpesa-claim-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form=event.currentTarget,button=form.querySelector('button[type="submit"]'),message=$('owner-mpesa-claim-message');
    const receiptNumber=$('owner-mpesa-claim-code')?.value.trim().toUpperCase();
    const phone=$('owner-mpesa-claim-phone')?.value.trim();
    if(!receiptNumber||!phone){message.textContent='Enter the M-Pesa transaction code and payer phone number.';return;}
    button.disabled=true;message.textContent='Submitting your code securely…';
    try{
      const result=await request('/api/v1/mpesa/subscription-receipt-claim',{method:'POST',body:JSON.stringify({receiptNumber,phone})});
      message.textContent=result.message||'Your code was submitted for verification. Do not pay again while it is being checked.';
      showNotice('M-Pesa code submitted for verification. Subscription access will update after confirmation.');
    }catch(error){message.textContent=error.message||'Could not submit the M-Pesa code. Please try again or contact AURORA support.';}
    finally{button.disabled=false;}
  });

  // Scan an item's QR/barcode with the Android camera, with manual entry as a fallback.
  let imeiScannerStream=null, imeiScannerFrame=0, imeiScannerDetector=null, imeiScannerTarget='';
  function stopImeiScanner(){
    if(imeiScannerFrame)cancelAnimationFrame(imeiScannerFrame);
    imeiScannerFrame=0;
    if(imeiScannerStream)imeiScannerStream.getTracks().forEach(track=>track.stop());
    imeiScannerStream=null;
    const video=$('imei-scanner-video');if(video)video.srcObject=null;
    $('imei-scanner-modal')?.classList.add('hidden');
  }
  function applyScannedImei(value){
    const code=String(value||'').trim().slice(0,80);
    if(!code){$('imei-scanner-message').textContent='Enter or scan a valid code.';return;}
    const directField=$(imeiScannerTarget);
    if(directField && directField.tagName==='INPUT'){
      directField.value=code;
      directField.dispatchEvent(new Event('input',{bubbles:true}));
      // A QR payload may carry a product name or catalogue identifier. A plain
      // IMEI is matched only against products already saved in this business.
      let payload={};try{payload=JSON.parse(code);}catch{}
      const payloadName=payload.productName||payload.product_name||payload.name||payload.model||'';
      const payloadId=payload.productId||payload.product_id||payload.sku||payload.barcode||'';
      const match=state.products.find(p=>{
        const ids=[p.id,p.sku,p.barcode,p.imei,p.serialNumber,p.serialNo,p.serial_number,...(Array.isArray(p.identifiers)?p.identifiers:[])].map(v=>String(v||'').trim().toLowerCase());
        return ids.includes(code.toLowerCase())||(payloadId&&ids.includes(String(payloadId).trim().toLowerCase()));
      });
      const detectedName=String(payloadName||match?.name||match?.productName||'').trim();
      if(detectedName){$('product-name').value=detectedName;if(match?.priceKes&&!$('product-price').value)$('product-price').value=match.priceKes;}
      stopImeiScanner();
      showNotice(detectedName?'Scanned successfully. Product detected: '+detectedName+'.':'IMEI captured. No matching saved product or product name was found in this QR code; enter the product name to continue.',!detectedName);
      return;
    }
    const row=state.cart.get(imeiScannerTarget);
    if(!row){$('imei-scanner-message').textContent='This sale item is no longer in the cart.';return;}
    row.serials=Array.isArray(row.serials)?row.serials:['','',''];
    const requestedSlot=Number(window.auroraSerialIndex);const slot=Number.isInteger(requestedSlot)?requestedSlot:row.serials.findIndex(v=>!String(v||'').trim());
    row.serials[Math.max(0,Math.min(2,slot<0?0:slot))]=code;
    row.imei=row.serials[0]||'';
    const field=$('cart-list').querySelector('[data-serial-index="'+CSS.escape(imeiScannerTarget)+'"][data-index="'+Math.max(0,Math.min(2,slot<0?0:slot))+'"]');
    if(field)field.value=code;
    stopImeiScanner();
    showNotice('Scanned code added to '+row.product.name+'.');
  }
  async function openImeiScanner(productId){
    imeiScannerTarget=productId;
    $('imei-scanner-manual').value='';
    $('imei-scanner-message').textContent='Point your camera at the item QR code or barcode. You can also type the code below.';
    $('imei-scanner-modal').classList.remove('hidden');
    if(!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia){
      $('imei-scanner-message').textContent='Camera scanning is not supported in this browser. Enter the QR/barcode value manually below.';
      return;
    }
    try{
      imeiScannerDetector=new BarcodeDetector({formats:['qr_code','code_128','code_39','ean_13','ean_8','upc_a','upc_e']});
      imeiScannerStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      const video=$('imei-scanner-video');video.srcObject=imeiScannerStream;await video.play();
      const scanFrame=async()=>{
        if(!imeiScannerStream)return;
        try{const codes=await imeiScannerDetector.detect(video);if(codes.length&&codes[0].rawValue){applyScannedImei(codes[0].rawValue);return;}}
        catch(error){$('imei-scanner-message').textContent='Camera scan failed. You can enter the code manually.';}
        imeiScannerFrame=requestAnimationFrame(scanFrame);
      };
      imeiScannerFrame=requestAnimationFrame(scanFrame);
    }catch(error){
      $('imei-scanner-message').textContent='Camera permission was not granted or the camera is unavailable. Enter the code manually.';
    }
  }
  $('imei-scanner-close')?.addEventListener('click',stopImeiScanner);
  $('imei-scanner-modal')?.addEventListener('click',e=>{if(e.target.id==='imei-scanner-modal')stopImeiScanner();});
  $('imei-scanner-use')?.addEventListener('click',()=>applyScannedImei($('imei-scanner-manual').value));
  $('product-form')?.addEventListener('click',e=>{const scan=e.target.closest('[data-scan-field]');if(scan)openImeiScanner(scan.dataset.scanField);});

  $('customer-lookup-form').addEventListener('submit',lookupCustomer);
  $('customer-lookup-result').addEventListener('click',e=>{
    if(e.target.id==='add-customer-package'){
      openSaleItemForm();
      showNotice('Enter the next item manually. It will be added only to this receipt.');
    }
    if(e.target.id==='register-lookup-customer'){
      $('buyer-name').value='';$('buyer-phone').value=$('lookup-phone').value.trim();$('buyer-email').value='';$('buyer-id').value=$('lookup-national-id').value.trim();
      showNotice('New customer details will be saved when you issue their first receipt. Enter the goods manually, then continue to customer details.');
      openSaleItemForm();
    }
  });
  function openSaleItemForm(){ $('product-form').reset(); $('product-stock').value='1'; $('product-reorder').value='1'; $('product-date').value=new Date().toLocaleString('en-KE'); $('product-error').textContent='';$('product-form').classList.remove('hidden');$('receipt-add-product-toggle')?.setAttribute('aria-expanded','true');$('receipt-add-product-toggle').textContent='Close product form';$('product-form').scrollIntoView({behavior:'smooth',block:'center'}); $('product-name').focus({preventScroll:true}); }
  function closeSaleItemForm(){ $('product-form')?.classList.add('hidden');$('receipt-add-product-toggle')?.setAttribute('aria-expanded','false');$('receipt-add-product-toggle').textContent=state.cart.size?'＋ Add another product':'＋ Add product'; }
  $('receipt-add-product-toggle')?.addEventListener('click',()=>{if($('product-form').classList.contains('hidden'))openSaleItemForm();else closeSaleItemForm();});
  $('add-product-btn')?.addEventListener('click',openSaleItemForm);
  $('product-form').addEventListener('submit',async e=>{
    e.preventDefault(); $('product-error').textContent='';
    const btn=$('product-form').querySelector('button[type="submit"]'); btn.disabled=true; btn.textContent='Adding item…';
    const serialValue=$('product-serial-1').value.trim();
    const serialValue2=$('product-serial-2').value.trim();
    const productName=$('product-name').value.trim();
    const requiresIdentifier=/\b(phone|mobile|smartphone|iphone|ipad|tablet|laptop|notebook|computer|desktop|television|tv|camera|watch|console|electronics?)\b/i.test(productName);
    if(requiresIdentifier&&serialValue.replace(/[^A-Za-z0-9]/g,'').length<6){$('product-error').textContent='This phone or electronic item needs its IMEI / serial number. Enter it or scan the code before adding the product.';$('product-serial-1').focus();btn.disabled=false;btn.textContent='＋ Add product';return;}
    const serials=[serialValue,serialValue2].filter(Boolean);
    const qty=1,price=Number($('product-price').value);
    if(!Number.isSafeInteger(price)||price<1){$('product-error').textContent='Enter a valid selling price.';btn.disabled=false;btn.textContent='＋ Add product';return;}
    const id='direct-'+uuid(),product={id,name:productName,priceKes:price,costKes:0,stockQty:qty,reorderLevel:0,requiresBuyerId:$('product-buyer-id').checked||requiresIdentifier};
    state.cart.set(id,{product,qty,unitPriceKes:price,serials,imei:serials[0]||'',directSale:true});
    $('product-form').reset();$('product-stock').value='1';$('product-reorder').value='1';
    renderCart();closeSaleItemForm();showNotice('Product added. Add another product or select Issue Receipt to enter customer details.');
    btn.disabled=false;btn.textContent='＋ Add product';
  });
  $('clear-catalogue-btn')?.addEventListener('click',async()=>{
    if(!window.confirm('Clear all current products from this shop catalogue? Previous sales and receipts will be preserved.'))return;
    const btn=$('clear-catalogue-btn');btn.disabled=true;
    try{const result=await request('/api/v1/products/archive-all',{method:'POST',body:JSON.stringify({})});state.products=[];state.cart.clear();renderProducts();renderCart();showNotice(result.message||'Old catalogue cleared. Previous receipts are safe.');}
    catch(err){showNotice(err.message||'Could not clear catalogue.',true);}
    finally{btn.disabled=false;}
  });
  let customerSignupMode = false;
  function updateSignupAccountType(){
    customerSignupMode = $('login-account-type').value === 'customer';
    $('signup-back-btn')?.classList.toggle('hidden', !customerSignupMode);
    // Apply visibility directly as well as the hidden class. The registration
    // page resets descendant styles, so inline !important prevents owner-only
    // fields from reappearing in the customer form.
    const setOwnerOnlyVisible=(id,visible)=>{
      const element=$(id);
      if(!element)return;
      element.classList.toggle('hidden',!visible);
      if(visible)element.style.removeProperty('display');
      else element.style.setProperty('display','none','important');
    };
    setOwnerOnlyVisible('owner-signup-fields',!customerSignupMode);
    setOwnerOnlyVisible('reg-id-photo-wrap',!customerSignupMode);
    setOwnerOnlyVisible('owner-identity-uploads',!customerSignupMode);
    setOwnerOnlyVisible('reg-kra-wrap',!customerSignupMode);
    $('reg-business').required=!customerSignupMode;
    $('reg-location').required=!customerSignupMode;
    $('reg-national-id').required=true;
    // Legacy identity-photo inputs are not part of the current no-photo signup flow.
    const idPhotoInput=$('reg-id-photo');
    const passportPhotoInput=$('reg-passport-photo');
    if(idPhotoInput)idPhotoInput.required=!customerSignupMode;
    if(passportPhotoInput)passportPhotoInput.required=!customerSignupMode;
    $('reg-email').required=true;
    $('reg-password').required=true;
    $('reg-confirm-password').required=true;
    // The legacy owner-identity-uploads wrapper is not present in the current
    // registration markup. The guarded helper above already handles it when
    // available; do not dereference a missing element during app startup.
    $('register-submit').textContent=customerSignupMode?'Create customer account · Send code':'Create shop owner account · Send verification code';
    const eyebrow=$('register-form').querySelector('.eyebrow');
    if(eyebrow)eyebrow.textContent=customerSignupMode?'CREATE YOUR AURORA CUSTOMER ACCOUNT':'CREATE YOUR AURORA SHOP OWNER ACCOUNT';
  }
  updateSignupAccountType();
  function updateLoginAccountType(){
    const selected = $('login-account-type').value;
    const staffSelected = selected === 'freelancer' || selected === 'staff';
    const adminSelected = selected === 'platform_admin';
    const identityInput = $('login-phone');
    const identityLabel = $('login-identity-label-text');
    if(identityInput){
      identityInput.type = adminSelected ? 'email' : 'tel';
      identityInput.name = adminSelected ? 'email' : 'phone';
      identityInput.autocomplete = adminSelected ? 'username' : 'tel';
      identityInput.inputMode = adminSelected ? 'email' : 'tel';
      identityInput.placeholder = adminSelected ? 'admin@example.com' : '07XX XXX XXX';
      identityInput.value = '';
    }
    if(identityLabel)identityLabel.textContent = adminSelected ? 'Administrator email address' : 'Phone number';
    $('owner-register-entry')?.classList.toggle('hidden', staffSelected || adminSelected);
    $('freelancer-register-entry')?.classList.toggle('hidden', selected !== 'freelancer');
    $('show-password-reset')?.closest('.login-forgot-wrap')?.classList.toggle('hidden',adminSelected);
    document.querySelectorAll('[data-login-role]').forEach(tab=>{
      const active=tab.dataset.loginRole===selected;
      tab.classList.toggle('active',active);
      tab.setAttribute('aria-pressed',String(active));
    });
    if(adminSelected){
      $('aurora-tab-signup')?.classList.add('hidden');
      $('aurora-tab-recovery')?.classList.add('hidden');
    }else{
      $('aurora-tab-signup')?.classList.remove('hidden');
      $('aurora-tab-recovery')?.classList.remove('hidden');
    }
    if($('login-error').textContent.startsWith('Customer sign-in'))$('login-error').textContent='';
    if((staffSelected || adminSelected) && !$('register-form').classList.contains('hidden')){
      $('register-form').classList.add('hidden');
      $('login-form').classList.remove('hidden');
    }
  }
  $('login-password-toggle')?.addEventListener('click',()=>{
    const input=$('login-password');
    const toggle=$('login-password-toggle');
    if(!input||!toggle)return;
    const reveal=input.type==='password';
    input.type=reveal?'text':'password';
    toggle.setAttribute('aria-label',reveal?'Hide password':'Show password');
    toggle.setAttribute('aria-pressed',String(reveal));
  });
  function setAuroraAuthTab(active){
    document.querySelectorAll('.aurora-auth-tabs button').forEach(button=>{
      const selected=button.id===active;
      button.classList.toggle('active',selected);
      button.setAttribute('aria-pressed',selected?'true':'false');
    });
  }
  $('aurora-tab-signin')?.addEventListener('click',()=>{
    if(!$('register-form').classList.contains('hidden')) returnFromSignupToLogin();
    if(!$('freelancer-register-form').classList.contains('hidden')) $('freelancer-back-login')?.click();
    if(!$('password-reset-form').classList.contains('hidden')) $('cancel-password-reset')?.click();
    $('login-form')?.classList.remove('hidden');
    $('first-password-form')?.classList.add('hidden');
    document.body.classList.remove('registration-open');
    setAuroraAuthTab('aurora-tab-signin');
  });
  $('aurora-tab-signup')?.addEventListener('click',()=>{
    const accountType=$('login-account-type')?.value;
    if(accountType==='staff'){
      $('login-error').textContent='Shop Staff accounts are created by the shop owner. Please use the invitation link sent to your email.';
      setAuroraAuthTab('aurora-tab-signin');
      return;
    }
    if(accountType==='freelancer') $('show-freelancer-register')?.click();
    else $('show-register')?.click();
    setAuroraAuthTab('aurora-tab-signup');
  });
  $('aurora-tab-recovery')?.addEventListener('click',()=>{
    $('show-password-reset')?.click();
    setAuroraAuthTab('aurora-tab-recovery');
  });
  let authCardAnimationTimer=null;
  function animateAuthCard(toRegister,registerFormId='register-form'){
    if(authCardAnimationTimer){clearTimeout(authCardAnimationTimer);authCardAnimationTimer=null;}
    const card=document.querySelector('#login-view .auth-animated-container');
    if(!card)return;
    const incoming=$(toRegister?registerFormId:'login-form');
    const outgoing=$(toRegister?'login-form':registerFormId);
    card.classList.toggle('active',toRegister);
    if(outgoing)outgoing.querySelectorAll(':scope > *').forEach((node,index)=>node.style.setProperty('--S',index));
    if(incoming)incoming.querySelectorAll(':scope > *').forEach((node,index)=>{node.style.setProperty('--li',index);node.style.setProperty('--D',index);});
    if(incoming){
      incoming.classList.remove('hidden','auth-slide-out','auth-slide-in');
      void incoming.offsetWidth;
      incoming.classList.add('auth-slide-in');
    }
    if(outgoing){
      outgoing.classList.remove('hidden','auth-slide-in','auth-slide-out');
      void outgoing.offsetWidth;
      outgoing.classList.add('auth-slide-out');
    }
    authCardAnimationTimer=window.setTimeout(()=>{
      if(outgoing)outgoing.classList.add('hidden');
      if(incoming)incoming.classList.remove('auth-slide-in');
      if(outgoing)outgoing.classList.remove('auth-slide-out');
      authCardAnimationTimer=null;
    },2200);
  }
  $('show-register')?.addEventListener('click',()=>{
    setAuroraAuthTab('aurora-tab-signup');
    document.body.classList.add('registration-open');$('password-reset-form')?.classList.add('hidden');$('first-password-form')?.classList.add('hidden');$('owner-register-entry').classList.add('hidden');animateAuthCard(true);$('register-error').textContent='';$('signup-otp-message').textContent='';updateSignupAccountType();
    // Start the customer registration screen at its top so the first fields
    // and the small Back control are visible on desktop.
    const card=document.querySelector('#login-view .login-card');
    const form=$('register-form');
    if(card){card.scrollTop=0;card.scrollTo({top:0,behavior:'instant'});}
    if(form){form.scrollTop=0;form.scrollTo({top:0,behavior:'instant'});}
    requestAnimationFrame(()=>{if(card)card.scrollTo({top:0,behavior:'instant'});if(form)form.scrollTo({top:0,behavior:'instant'});});
  });
  function returnFromSignupToLogin(){
    if(signupResendTimer){clearInterval(signupResendTimer);signupResendTimer=null;}
    signupResendSeconds=0;
    document.body.classList.remove('registration-open');
    animateAuthCard(false);
    $('signup-otp-panel').classList.add('hidden');
    $('register-fields').classList.remove('hidden');
    $('owner-signup-fields').classList.toggle('hidden',customerSignupMode);
    $('register-submit').classList.remove('hidden');
    $('register-submit').disabled=false;
    $('owner-register-entry').classList.toggle('hidden',$('login-account-type').value==='freelancer');
    $('freelancer-register-entry')?.classList.toggle('hidden',$('login-account-type').value!=='freelancer');
    $('register-error').textContent='';
    $('signup-otp-message').textContent='';
    $('login-error').textContent='';
  }
  $('show-login')?.addEventListener('click',()=>{returnFromSignupToLogin();setAuroraAuthTab('aurora-tab-signin');});
  $('signup-back-btn')?.addEventListener('click',returnFromSignupToLogin);
  $('signup-back-btn')?.classList.toggle('hidden',!customerSignupMode);
  $('login-account-type').addEventListener('change', updateLoginAccountType);
  document.querySelectorAll('[data-login-role]').forEach(tab=>tab.addEventListener('click',()=>{
    const selected=tab.dataset.loginRole;
    // Always return to the normal sign-in panel when switching account types.
    document.body.classList.remove('registration-open');
    if(authCardAnimationTimer){clearTimeout(authCardAnimationTimer);authCardAnimationTimer=null;}
    document.querySelector('#login-view .auth-animated-container')?.classList.remove('active');
    $('login-view')?.classList.remove('hidden');
    $('login-form')?.classList.remove('hidden');
    $('password-reset-form')?.classList.add('hidden');
    $('first-password-form')?.classList.add('hidden');
    $('register-form')?.classList.add('hidden');
    $('freelancer-register-form')?.classList.add('hidden');
    $('owner-register-entry')?.classList.remove('hidden');
    $('freelancer-register-entry')?.classList.add('hidden');
    $('login-account-type').value=selected;
    updateLoginAccountType();
  }));
  updateLoginAccountType();
  if(platformAdminLoginMode){
    // Platform Admin uses a separate entry URL and never appears as an account
    // choice on the ordinary shop/customer sign-in screen.
    $('login-account-type').value='platform_admin';
    updateLoginAccountType();
    document.body.classList.add('platform-admin-login');
    $('login-role-tabs')?.classList.add('hidden');
    document.querySelector('.login-role-tabs')?.classList.add('hidden');
    $('platform-admin-login-heading')?.classList.remove('hidden');
    $('platform-admin-return')?.classList.remove('hidden');
    $('owner-register-entry')?.classList.add('hidden');
    $('freelancer-register-entry')?.classList.add('hidden');
    $('aurora-tab-signup')?.classList.add('hidden');
    $('aurora-tab-recovery')?.classList.add('hidden');
    document.title='Platform Admin Control Centre | AURORA';
  }
  $('show-freelancer-register')?.addEventListener('click',()=>{
    setAuroraAuthTab('aurora-tab-signup');
    document.body.classList.add('registration-open');$('login-form').classList.add('hidden');$('password-reset-form')?.classList.add('hidden');
    $('freelancer-register-entry')?.classList.add('hidden');animateAuthCard(true,'freelancer-register-form');
    $('freelancer-register-message').textContent='';
    const card=document.querySelector('#login-view .login-card');
    const form=$('freelancer-register-form');
    if(card)card.scrollTop=0;
    if(form)form.scrollTop=0;
    requestAnimationFrame(()=>{if(card)card.scrollTo({top:0,behavior:'instant'});if(form)form.scrollTo({top:0,behavior:'instant'});});
  });
  $('freelancer-back-login')?.addEventListener('click',()=>{
    document.body.classList.remove('registration-open');animateAuthCard(false,'freelancer-register-form');
    $('freelancer-register-entry')?.classList.remove('hidden');$('login-account-type').value='freelancer';updateLoginAccountType();
  });
  async function freelancerImageDataUrl(inputId,maxBytes,label){
    const input=$(inputId),file=input?.files?.[0];
    if(!file)throw new Error('Please select '+label+' from Gallery or Files, or take a new photo.');
    if(!file.size)throw new Error('The selected '+label+' is empty or unavailable. Choose another photo.');
    // Accept normal phone-camera originals, then compress them before upload.
    if(file.size>15*1024*1024)throw new Error(label+' is over 15 MB. Please choose a smaller photo or take a new photo at a lower resolution.');
    let bitmap=null,objectUrl=null;
    try{
      if(typeof createImageBitmap==='function'){
        try{bitmap=await createImageBitmap(file);}catch(_){}
      }
      if(!bitmap){
        objectUrl=URL.createObjectURL(file);
        bitmap=await new Promise((resolve,reject)=>{
          const img=new Image();
          img.onload=()=>resolve(img);
          img.onerror=()=>reject(new Error('Your phone selected a photo format this browser cannot read. Open Camera settings and turn off HEIF/HEIC photo format, then take the ID photo again.'));
          img.src=objectUrl;
        });
      }
      const maxDimension=inputId==='freelancer-id-photo'?1800:1400;
      const scale=Math.min(1,maxDimension/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('Your phone could not prepare the '+label+'. Please try another photo.');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const targetBytes=maxBytes;
      let blob=null;
      for(let attempt=0;attempt<7;attempt++){
        const quality=[0.88,0.82,0.76,0.70,0.64,0.58,0.52][attempt];
        blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
        if(blob&&blob.size<=targetBytes)break;
        if(attempt===2||attempt===4){
          const factor=attempt===2?0.88:0.82;
          const nextWidth=Math.max(700,Math.round(canvas.width*factor));
          const nextHeight=Math.max(700,Math.round(canvas.height*factor));
          const temp=document.createElement('canvas');temp.width=nextWidth;temp.height=nextHeight;
          const tempCtx=temp.getContext('2d');
          if(!tempCtx)break;
          tempCtx.fillStyle='#fff';tempCtx.fillRect(0,0,nextWidth,nextHeight);
          tempCtx.drawImage(canvas,0,0,nextWidth,nextHeight);
          canvas.width=nextWidth;canvas.height=nextHeight;
          const resizedCtx=canvas.getContext('2d');
          resizedCtx.drawImage(temp,0,0,nextWidth,nextHeight);
        }
      }
      if(!blob||blob.size>targetBytes)throw new Error('Could not reduce the '+label+' enough. Please take a clear photo in good light and try again.');
      const buffer=await blob.arrayBuffer();
      let binary='';
      const bytes=new Uint8Array(buffer);
      for(let offset=0;offset<bytes.length;offset+=0x8000){
        binary+=String.fromCharCode(...bytes.subarray(offset,Math.min(offset+0x8000,bytes.length)));
      }
      return 'data:image/jpeg;base64,'+btoa(binary);
    }finally{
      if(bitmap&&typeof bitmap.close==='function')bitmap.close();
      if(objectUrl)URL.revokeObjectURL(objectUrl);
    }
  }
  let freelancerOtpPending=false;
  let freelancerSignupPayload=null;
  let freelancerOtpResendAt=0;
  let freelancerOtpResendTimer=null;
  const freelancerOtpLabel=document.createElement('label');
  freelancerOtpLabel.className='hidden';
  freelancerOtpLabel.id='freelancer-otp-label';
  freelancerOtpLabel.textContent='Six-digit SMS verification code';
  const freelancerOtpInput=document.createElement('input');
  freelancerOtpInput.id='freelancer-signup-otp';
  freelancerOtpInput.inputMode='numeric';
  freelancerOtpInput.autocomplete='one-time-code';
  freelancerOtpInput.maxLength=6;
  freelancerOtpInput.pattern='[0-9]{6}';
  freelancerOtpInput.placeholder='Enter the code sent by SMS';
  freelancerOtpInput.required=false;
  freelancerOtpLabel.appendChild(freelancerOtpInput);
  const freelancerOtpResend=document.createElement('button');
  freelancerOtpResend.type='button';
  freelancerOtpResend.className='text-btn hidden';
  freelancerOtpResend.id='freelancer-otp-resend';
  freelancerOtpResend.textContent='Resend verification code';
  $('request-freelancer-approval')?.insertAdjacentElement('beforebegin',freelancerOtpLabel);
  $('request-freelancer-approval')?.insertAdjacentElement('afterend',freelancerOtpResend);
  function startFreelancerOtpCooldown(seconds=30){
    freelancerOtpResendAt=Date.now()+seconds*1000;
    freelancerOtpResend.disabled=true;
    const tick=()=>{
      const remaining=Math.max(0,Math.ceil((freelancerOtpResendAt-Date.now())/1000));
      freelancerOtpResend.textContent=remaining?'Resend code in '+remaining+'s':'Resend verification code';
      freelancerOtpResend.disabled=remaining>0;
      if(!remaining&&freelancerOtpResendTimer){clearInterval(freelancerOtpResendTimer);freelancerOtpResendTimer=null;}
    };
    if(freelancerOtpResendTimer)clearInterval(freelancerOtpResendTimer);
    tick();freelancerOtpResendTimer=setInterval(tick,1000);
  }
  async function sendFreelancerSignupCode(button,message){
    button.disabled=true;message.textContent='Sending verification code by SMS…';
    try{
      const result=await request('/api/v1/staff/freelancer/register/request-otp',{method:'POST',signal:AbortSignal.timeout(45000),body:JSON.stringify(freelancerSignupPayload)});
      const detectedShopName=String(result.shopName||'').trim();
      const detectedOwnerName=String(result.shopOwnerFullName||'').trim();
      if(!detectedShopName||!detectedOwnerName)throw new Error('The shop was found, but its registered details could not be confirmed. Please contact support.');
      $('freelancer-detected-shop-name').value=detectedShopName;
      $('freelancer-detected-owner-name').value=detectedOwnerName;
      $('freelancer-shop-detected').classList.remove('hidden');
      freelancerOtpPending=true;
      freelancerOtpLabel.classList.remove('hidden');
      freelancerOtpInput.required=true;
      freelancerOtpResend.classList.remove('hidden');
      $('freelancer-otp-label')?.scrollIntoView({behavior:'smooth',block:'center'});
      message.textContent=result.message||'A verification code has been sent. Enter it below to finish registration.';
      button.textContent='VERIFY CODE';
      startFreelancerOtpCooldown(result.resendAfterSeconds||30);
      freelancerOtpInput.focus();
    }catch(error){message.textContent=error.message||'Could not send the verification code.';}
    finally{button.disabled=false;}
  }
  freelancerOtpResend.addEventListener('click',async()=>{
    if(!freelancerSignupPayload)return;
    await sendFreelancerSignupCode(freelancerOtpResend,$('freelancer-register-message'));
  });
  $('freelancer-register-form')?.addEventListener('submit',async e=>{
    e.preventDefault();
    const button=$('request-freelancer-approval'),message=$('freelancer-register-message');
    if(!freelancerOtpPending){
      const password=$('freelancer-new-password').value,confirm=$('freelancer-confirm-password').value;
      if(password.length<10){message.textContent='Choose a password of at least 10 characters.';return;}
      if(password!==confirm){message.textContent='The passwords do not match.';return;}
      button.disabled=true;button.textContent='Preparing registration…';message.textContent='';
      try{
        const nationalIdPhotoData=await freelancerImageDataUrl('freelancer-id-photo',2*1024*1024,'your National ID photo');
        const profilePhotoData=await freelancerImageDataUrl('freelancer-profile-photo',1024*1024,'your profile photo');
        freelancerSignupPayload={
          ownerPhone:$('freelancer-owner-phone').value.trim(),
          fullName:$('freelancer-full-name').value.trim(),phone:$('freelancer-phone').value.trim(),
          email:$('freelancer-email').value.trim(),password,
          nationalIdNumber:$('freelancer-national-id').value.trim(),nationalIdPhotoData,profilePhotoData
        };
      }catch(error){message.textContent=error.message||'Could not prepare your registration.';button.disabled=false;button.textContent='CREATE FREELANCER ACCOUNT';return;}
      await sendFreelancerSignupCode(button,message);
      return;
    }
    const code=freelancerOtpInput.value.trim();
    if(!/^[0-9]{6}$/.test(code)){message.textContent='Enter the six-digit code sent to your phone.';return;}
    button.disabled=true;button.textContent='Verifying…';message.textContent='Checking your verification code…';
    try{
      const result=await request('/api/v1/staff/freelancer/register/verify-otp',{method:'POST',signal:AbortSignal.timeout(45000),body:JSON.stringify({
        phone:$('freelancer-phone').value.trim(),code
      })});
      const freelancerPhone=$('freelancer-phone').value.trim();
      const freelancerPassword=$('freelancer-new-password').value;
      document.body.classList.remove('registration-open');
      $('freelancer-register-form').reset();
      $('freelancer-register-form').classList.add('hidden');
      $('login-view').classList.remove('hidden');
      $('login-form').classList.remove('hidden');
      freelancerOtpPending=false;freelancerSignupPayload=null;
      $('freelancer-shop-detected').classList.add('hidden');
      $('freelancer-detected-shop-name').value='';
      $('freelancer-detected-owner-name').value='';
      freelancerOtpLabel.classList.add('hidden');freelancerOtpInput.required=false;freelancerOtpResend.classList.add('hidden');
      $('login-account-type').value='freelancer';updateLoginAccountType();
      $('login-phone').value=freelancerPhone;
      $('login-password').value=freelancerPassword;
      $('freelancer-register-success').textContent='Registration verified. Opening your Freelancer workspace…';
      // Use the normal secure login flow immediately after OTP verification.
      // This stores the issued session and opens the same Home dashboard as an existing Freelancer.
      $('login-form').requestSubmit();
    }catch(error){message.textContent=error.message||'Could not verify your code. Please try again.';}
    finally{button.disabled=false;button.textContent=freelancerOtpPending?'VERIFY CODE':'CREATE FREELANCER ACCOUNT';}
  });
  let signupResendTimer = null;
  let signupResendSeconds = 0;
  async function readSignupPhoto(inputId){
    const file=$(inputId)?.files?.[0];
    if(!file)return '';
    if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Choose a JPG, PNG or WebP photo. If your camera saves HEIC/HEIF, change Camera settings to JPEG and take the photo again.');
    if(!file.size)throw new Error('The selected photo is empty. Please choose another photo.');
    if(file.size>20*1024*1024)throw new Error('The original photo is over 20 MB. Choose a smaller photo or take a new one at a lower resolution.');
    let bitmap=null,objectUrl=null;
    try{
      if(typeof createImageBitmap==='function'){
        try{bitmap=await createImageBitmap(file);}catch(_){}
      }
      if(!bitmap){
        objectUrl=URL.createObjectURL(file);
        bitmap=await new Promise((resolve,reject)=>{
          const img=new Image();img.onload=()=>resolve(img);
          img.onerror=()=>reject(new Error('This photo format cannot be opened by your browser. Choose a JPG, PNG or WebP image.'));
          img.src=objectUrl;
        });
      }
      const isId=inputId==='reg-id-photo',maxDimension=isId?2200:1800,targetBytes=2500*1024;
      const scale=Math.min(1,maxDimension/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Your device could not prepare this photo. Please try another image.');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      let blob=null;
      for(let attempt=0;attempt<9;attempt++){
        const quality=[0.9,0.84,0.78,0.72,0.66,0.6,0.56,0.52,0.48][attempt];
        blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
        if(blob&&blob.size<=targetBytes)break;
        if(attempt===2||attempt===4||attempt===6){
          const factor=0.86,nextWidth=Math.max(600,Math.round(canvas.width*factor)),nextHeight=Math.max(600,Math.round(canvas.height*factor));
          const resized=document.createElement('canvas');resized.width=nextWidth;resized.height=nextHeight;
          const resizedCtx=resized.getContext('2d');if(!resizedCtx)break;
          resizedCtx.fillStyle='#fff';resizedCtx.fillRect(0,0,nextWidth,nextHeight);resizedCtx.drawImage(canvas,0,0,nextWidth,nextHeight);
          canvas.width=nextWidth;canvas.height=nextHeight;const nextCtx=canvas.getContext('2d');
          if(!nextCtx)break;nextCtx.drawImage(resized,0,0,nextWidth,nextHeight);
        }
      }
      if(!blob||blob.size>targetBytes)throw new Error('We could not compress this photo enough. Take a clear photo in good light and try again.');
      return await new Promise((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));
        reader.onerror=()=>reject(new Error('Could not prepare the photo for upload. Please try again.'));
        reader.readAsDataURL(blob);
      });
    }finally{
      if(bitmap&&typeof bitmap.close==='function')bitmap.close();
      if(objectUrl)URL.revokeObjectURL(objectUrl);
    }
  }
  async function signupPayload(){
    const password=$('reg-password').value;
    if(password!==$('reg-confirm-password').value)throw new Error('The passwords do not match.');
    const nationalId=$('reg-national-id').value.trim();
    if(!/^[0-9]{7,9}$/.test(nationalId))throw new Error('Enter a valid National ID number.');
    return {
      accountType:customerSignupMode?'customer':'owner',
      businessName:customerSignupMode?'':$('reg-business').value.trim(),
      storeName:customerSignupMode?'':$('reg-business').value.trim(),
      storeLocation:customerSignupMode?'':$('reg-location').value.trim(),
      kraPin:customerSignupMode?'':$('reg-kra-pin').value.trim(),
      nationalId,
      fullName:$('reg-name').value.trim(),
      phone:$('reg-phone').value.trim(),
      email:$('reg-email').value.trim(),
      password,
      referralCode:customerSignupMode?(customerReferralCodeFromUrl||''):referralCodeFromUrl
    };
  }
  function startSignupResendCountdown(){
    if(signupResendTimer)clearInterval(signupResendTimer);
    signupResendSeconds=30;
    $('resend-signup-otp').disabled=true;
    $('resend-signup-otp').textContent='Resend code in 30 seconds';
    signupResendTimer=setInterval(()=>{
      signupResendSeconds--;
      if(signupResendSeconds<=0){
        clearInterval(signupResendTimer);signupResendTimer=null;
        $('resend-signup-otp').disabled=false;
        $('resend-signup-otp').textContent='Resend verification code';
      }else{
        $('resend-signup-otp').textContent='Resend code in '+signupResendSeconds+' seconds';
      }
    },1000);
  }
  async function requestSignupOtp(){
    $('register-error').textContent='';$('signup-otp-message').textContent='';
    const btn=$('register-submit');btn.disabled=true;btn.textContent='Sending code…';
    try{
      $('register-error').textContent='Connecting to AURORA…';
      void warmApi();
      $('register-error').textContent='';
      const payload=await signupPayload();
      const data=await request(customerSignupMode?'/api/v1/auth/customer/register':'/api/v1/auth/register',{method:'POST',signal:AbortSignal.timeout(150000),body:JSON.stringify(payload)});
      $('register-fields').classList.add('hidden');
      $('owner-signup-fields').classList.add('hidden');
      $('register-submit').classList.add('hidden');
      $('signup-otp-panel').classList.remove('hidden');
      $('signup-otp-code').focus();
      $('signup-otp-message').textContent=data.developmentCode
        ? 'Development test code: '+data.developmentCode+' (production codes are sent only by SMS).'
        : 'Verification code sent. It expires in 5 minutes.';
      const otpIntro=$('signup-otp-panel').querySelector('p');
      if(otpIntro)otpIntro.textContent=customerSignupMode?'We sent a six-digit verification code to your phone. Enter it below to activate your customer account.':'We sent a 6-digit verification code by SMS to your phone. Enter it below to activate your business account.';
      startSignupResendCountdown();
    }catch(err){
      $('register-error').textContent=err.message||'Could not send the verification code. Please try again.';
    }finally{btn.disabled=false;btn.textContent='Send verification code';}
  }
  $('register-form').addEventListener('submit',async e=>{
    e.preventDefault();
    if(!$('signup-otp-panel').classList.contains('hidden'))return;
    await requestSignupOtp();
  });
  $('resend-signup-otp').addEventListener('click',async()=>{
    if(signupResendSeconds>0)return;
    await requestSignupOtp();
  });
  $('verify-signup-otp').addEventListener('click',async()=>{
    const btn=$('verify-signup-otp');
    const code=$('signup-otp-code').value.trim();
    $('signup-otp-message').textContent='';
    if(!/^\d{6}$/.test(code)){
      $('signup-otp-message').textContent='Enter the complete 6-digit code sent to your phone.';
      return;
    }
    btn.disabled=true;btn.textContent='Verifying phone…';
    try{
      const data=await request(customerSignupMode?'/api/v1/auth/customer/register/verify-otp':'/api/v1/auth/register/verify-otp',{
        method:'POST',
        body:JSON.stringify({phone:$('reg-phone').value.trim(),code})
      });
      const registeredPhone=$('reg-phone').value.trim();
      const registeredAsCustomer=customerSignupMode;
      if(signupResendTimer){clearInterval(signupResendTimer);signupResendTimer=null;}
      signupResendSeconds=0;
      // Registration and authentication are separate steps. Do not silently
      // enter the workspace after OTP verification; return to sign-in with a
      // clear success message and the verified phone number prefilled.
      clearSession();
      $('register-form').reset();
      $('register-form').classList.add('hidden');
      $('register-fields').classList.remove('hidden');
      $('owner-signup-fields').classList.toggle('hidden',registeredAsCustomer);
      $('signup-otp-panel').classList.add('hidden');
      $('register-submit').classList.remove('hidden');
      document.body.classList.remove('registration-open');
      $('login-view').classList.remove('hidden');
      $('login-form').classList.remove('hidden');
      $('login-account-type').value=registeredAsCustomer?'customer':'owner';
      updateLoginAccountType();
      $('login-phone').value=registeredPhone;
      $('signup-success-message').textContent=registeredAsCustomer
        ?'Your customer account has been verified and created. Sign in to continue.'
        :'Your shop-owner account has been verified and created. Sign in to continue to your subscription and receipt-wallet setup.';
    }catch(err){
      $('signup-otp-message').textContent=err.message||'Verification failed. Check the code and try again.';
    }finally{btn.disabled=false;btn.textContent='Verify phone and create account';}
  });
  $('login-form').addEventListener('submit',async e=>{
    e.preventDefault();
    const button=$('login-form').querySelector('button[type="submit"]');
    $('login-error').textContent='';
    if(button){button.disabled=true;button.textContent='Waking up AURORA…';}
    const loginWait=setTimeout(()=>{if(button&&button.disabled)button.textContent='Still connecting…';},12000);
    let signedIn=false;
    try{
      // Send authentication immediately. The health warm-up runs in the
      // background; waiting for it first doubled the cold-start delay.
      if(button)button.textContent='Signing in…';
      const loginIdentity=$('login-phone').value.trim();
      const accountType=$('login-account-type').value;
      const password=$('login-password').value;
      if(!password)throw new Error('Enter your password to sign in.');
      let data;
      if(accountType==='platform_admin'){
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginIdentity))throw new Error('Enter the administrator email address registered with AURORA.');
        data=await request('/api/v1/auth/admin/login',{
          method:'POST',
          signal:AbortSignal.timeout(150000),
          body:JSON.stringify({email:loginIdentity,password})
        });
      }else{
        const loginDigits=loginIdentity.replace(/\D/g,'');
        if(!/^(?:254\d{9}|0\d{9}|\d{9})$/.test(loginDigits))throw new Error('Enter a valid Kenyan phone number, for example 0712345678.');
        data=await request('/api/v1/auth/login',{
          method:'POST',
          // Render free instances can take over 50 seconds to wake. Allow enough
          // time for the API to start and complete the database-backed login.
          signal:AbortSignal.timeout(150000),
          body:JSON.stringify({phone:loginIdentity,password,accountType})
        });
      }
      if(!data.accessToken)throw new Error('The server did not return a sign-in token. Please try again.');
      const parts=data.accessToken.split('.')[1];
      const claims=JSON.parse(atob(parts.replace(/-/g,'+').replace(/_/g,'/')));
      if(accountType==='platform_admin' && claims.role!=='super_admin')throw new Error('This account is not authorised for Platform Admin access. Use your ordinary shop login instead.');
      if(accountType!=='platform_admin' && claims.role==='super_admin')throw new Error('Platform Admin accounts must use the separate Platform Admin sign-in page.');
      state.token=data.accessToken;
      state.role=claims.role;
      state.userName=data.user?.fullName||data.user?.name||data.user?.displayName||claims.fullName||claims.name||claims.displayName||claims.firstName||'';state.staffTitle=data.user?.staffTitle||'';state.userPhotoData=data.user?.profilePhotoData||'';state.userPhone=data.user?.phone||(accountType==='platform_admin'?'':loginIdentity);state.userEmail=data.user?.email||(accountType==='platform_admin'?loginIdentity:'');
      if(data.mustChangePassword || claims.mustChangePassword){
        $('login-form').classList.add('hidden');
        $('show-password-reset').parentElement.classList.add('hidden');
        $('first-password-form').classList.remove('hidden');
        $('first-password-message').textContent='Please create your own private password before continuing.';
        return;
      }
      signedIn=true;
      // A login must always leave the registration overlay completely.
      // Clear its body state and any still-open signup panels before showing
      // the authenticated workspace; otherwise fixed auth CSS can cover it.
      document.body.classList.remove('registration-open');
      $('register-form')?.classList.add('hidden');
      $('freelancer-register-form')?.classList.add('hidden');
      $('signup-otp-panel')?.classList.add('hidden');
      $('login-view')?.classList.add('hidden');
      showPOS();
      publishWorkspaceSession();
      hideNotice();
      $('login-error').textContent='';
    }catch(err){
      state.token=null;
      state.role=null;
      state.userName='';state.staffTitle='';state.userPhotoData='';state.userPhone='';state.userEmail='';
      $('login-error').textContent=err.message||'Sign-in failed. Check your phone number and password.';
    }finally{
      clearTimeout(loginWait);
      if(button){button.disabled=false;button.textContent='Sign in';}
    }
    if(!signedIn)return;
    // Open the workspace immediately after authentication. No product catalogue is loaded.
    const landingScreen = 'dashboard';
    showWorkspaceScreen(landingScreen);
    const backgroundLoads = [];
    if(['owner','manager','vendor','freelancer'].includes(state.role)){
      backgroundLoads.push(loadBusinessProfile().catch(err => {
        if(err.status === 402){
          // An unpaid or expired subscription must never redirect a new login
          // into Shop > Profile. Keep the owner on Home and let them open the
          // Subscription & Payments screen deliberately from the dashboard.
          showNotice('Your subscription is not active yet. You are still on Home; open Subscription & Payments when you are ready to activate your shop.');
        } else {
          showNotice('You are signed in, but the business profile could not be loaded. '+(err.message||''),true);
        }
      }));
    }
    void Promise.allSettled(backgroundLoads);
  });
  $('first-password-form').addEventListener('submit',async e=>{
    e.preventDefault();
    const password=$('first-new-password').value;
    const confirm=$('first-confirm-password').value;
    const message=$('first-password-message');
    if(password.length<10){message.textContent='Use at least 10 characters.';return;}
    if(password!==confirm){message.textContent='The passwords do not match.';return;}
    const btn=$('save-first-password');btn.disabled=true;btn.textContent='Saving…';
    try{
      const result=await request('/api/v1/auth/change-password',{method:'POST',body:JSON.stringify({newPassword:password})});
      clearSession();
      $('first-password-form').classList.add('hidden');
      $('show-password-reset').parentElement.classList.remove('hidden');
      $('login-form').classList.remove('hidden');
      $('login-password').value='';
      $('first-new-password').value='';$('first-confirm-password').value='';
      message.textContent=result.message||'Password saved. Sign in with your new password.';
      $('login-error').textContent='Your password is ready. Sign in using your new password.';
    }catch(err){message.textContent=err.message||'Could not save your password.';}
    finally{btn.disabled=false;btn.textContent='Save my password';}
  });
  $('show-password-reset').addEventListener('click',()=>{
    setAuroraAuthTab('aurora-tab-recovery');
    $('reset-phone').value=$('login-phone').value.trim();
    $('login-form').classList.add('hidden');
    $('password-reset-form').classList.remove('hidden');
    $('password-reset-message').textContent='';
    $('password-reset-confirm-fields').classList.add('hidden');
  });
  $('cancel-password-reset').addEventListener('click',()=>{
    setAuroraAuthTab('aurora-tab-signin');
    $('password-reset-form').classList.add('hidden');
    $('login-form').classList.remove('hidden');
  });
  $('password-reset-form').addEventListener('submit',async e=>{
    e.preventDefault();
    const btn=$('request-password-reset');
    btn.disabled=true;btn.textContent='Sending code…';
    $('password-reset-message').textContent='Requesting a secure reset code…';
    try{
      const result=await request('/api/v1/auth/password-reset/request',{method:'POST',signal:AbortSignal.timeout(30000),body:JSON.stringify({phone:$('reset-phone').value.trim(),accountType:$('login-account-type').value})});
      $('password-reset-confirm-fields').classList.remove('hidden');
      $('password-reset-message').textContent=result.message||'If an account matches that phone number, a password reset code has been sent.';
    }catch(err){$('password-reset-message').textContent=err.message||'Could not request a reset code.';}
    finally{btn.disabled=false;btn.textContent='Send reset code';}
  });
  $('confirm-password-reset').addEventListener('click',async()=>{
    const btn=$('confirm-password-reset');
    const code=$('reset-code').value.trim(),newPassword=$('reset-new-password').value;
    if(!/^\d{6}$/.test(code)){$('password-reset-message').textContent='Enter the six-digit code sent by SMS.';return;}
    if(newPassword.length<10||newPassword.length>128){$('password-reset-message').textContent='Your new password must be at least 10 characters.';return;}
    btn.disabled=true;btn.textContent='Updating password…';
    $('password-reset-message').textContent='';
    try{
      const result=await request('/api/v1/auth/password-reset/confirm',{method:'POST',signal:AbortSignal.timeout(150000),body:JSON.stringify({
        accountType:$('login-account-type').value,
        phone:$('reset-phone').value.trim(),code:$('reset-code').value.trim(),newPassword:$('reset-new-password').value
      })});
      $('password-reset-message').textContent=result.message||'Password updated. You can now sign in.';
      $('password-reset-form').classList.add('hidden');
      $('login-form').classList.remove('hidden');
      $('login-phone').value=$('reset-phone').value.trim();
      $('login-password').value='';
    }catch(err){$('password-reset-message').textContent=err.message||'Password could not be reset.';}
    finally{btn.disabled=false;btn.textContent='Reset password';}
  });
  async function loadOwnerStaffPerformance(){
    const body=$('owner-cashier-rows'),message=$('owner-staff-performance-message');
    if(!body||!['owner','manager','vendor','freelancer'].includes(state.role))return;
    body.innerHTML='<tr><td colspan="5">Loading staff performance…</td></tr>';
    message.textContent='Loading today and month-to-date sales…';
    try{
      const data=await request('/api/v1/dashboard/summary');
      const rows=Array.isArray(data.cashiers)?data.cashiers:[];
      if(!rows.length){body.innerHTML='<tr><td colspan="5">No staff sales records yet.</td></tr>';message.textContent='Staff performance will appear here after staff issue receipts.';return;}
      body.innerHTML=rows.map(s=>'<tr><td>'+escapeHtml(s.name||'Staff')+'</td><td>'+Number(s.todayTransactions||0).toLocaleString('en-KE')+'</td><td>'+money(s.todaySalesKes)+'</td><td>'+Number(s.mtdTransactions||0).toLocaleString('en-KE')+'</td><td>'+money(s.mtdSalesKes)+'</td></tr>').join('');
      message.textContent='Updated just now · MTD means from the 1st of this month to today.';
    }catch(error){
      body.innerHTML='<tr><td colspan="5">Performance could not be loaded.</td></tr>';
      message.textContent=error.message||'Could not load staff performance.';
    }
  }
  document.getElementById('owner-staff-area')?.addEventListener('click',e=>{
    const tab=e.target.closest('[data-staff-tab]');if(!tab)return;
    const performance=tab.dataset.staffTab==='performance';
    document.getElementById('staff-invitations-panel')?.classList.toggle('hidden',performance);
    document.getElementById('owner-staff-performance')?.classList.toggle('hidden',!performance);
    document.querySelectorAll('[data-staff-tab]').forEach(b=>{const active=b===tab;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));});
    if(performance)void loadOwnerStaffPerformance();
  });
  $('workspace-nav').addEventListener('click',e=>{const b=e.target.closest('[data-workspace]');if(b)showWorkspaceScreen(b.dataset.workspace);});
  $('owner-home-subscription')?.addEventListener('click',()=>showWorkspaceScreen('subscription'));
  $('home-profile-button')?.addEventListener('click',()=> $('profile-menu-btn')?.click());
  $('back-to-receipts').addEventListener('click',()=>{
    $('pos-view').classList.add('hidden');
    $('pos-view').classList.remove('workspace-issue-mode');
    if(state.posReturnScreen==='dashboard'&&goBackWorkspace()){state.posReturnScreen=null;return;}
    $('receipts-home').classList.remove('hidden');
    state.posReturnScreen=null;
    syncGlobalBackButton();
  });
  $('open-issue-receipt').addEventListener('click',()=>{
    $('receipts-home').classList.add('hidden');$('pos-view').classList.remove('hidden');$('pos-view').classList.add('workspace-issue-mode');state.posReturnScreen='receipts';
    document.querySelector('.pos-grid')?.classList.remove('hidden');$('owner-customers-section')?.classList.add('hidden');document.querySelector('.customer-lookup-panel')?.classList.add('hidden');$('products-panel').classList.add('hidden');
    closeSaleItemForm();$('checkout-open').disabled=!state.cart.size;
    syncGlobalBackButton();
  });
  $('open-recover-receipt').addEventListener('click',()=>{$('receipts-home')?.classList.add('hidden');$('receipt-recovery-view')?.classList.remove('hidden');syncGlobalBackButton();});
  $('recovery-back-to-receipts')?.addEventListener('click',()=>{$('receipt-recovery-view')?.classList.add('hidden');$('receipts-home')?.classList.remove('hidden');syncGlobalBackButton();});
  $('dashboard-edit-profile').addEventListener('click',()=>{showWorkspaceScreen('shop');setShopTab('profile');});
  $('profile-close')?.addEventListener('click',()=>{if(!goBackWorkspace())showWorkspaceScreen('dashboard',{fromBack:true});});
  $('business-logo').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;const img=$('logo-preview');img.classList.remove('hidden');img.alt='Preparing selected business logo…';$('profile-error').textContent='Preparing logo…';try{state.profileLogoData=await compressLogo(file);img.src=state.profileLogoData;img.alt='Selected business logo preview';$('profile-error').textContent='Logo preview ready. Tap Save business profile to keep it.';}catch(err){state.profileLogoData=undefined;e.target.value='';img.removeAttribute('src');img.classList.add('hidden');$('profile-error').textContent=err.message;}});
  $('profile-form').addEventListener('submit',async e=>{e.preventDefault();const btn=$('profile-form').querySelector('button[type="submit"]');btn.disabled=true;btn.textContent='Saving…';$('profile-error').textContent='';const payload={businessName:$('profile-business-name').value.trim(),businessPhone:$('profile-business-phone').value.trim(),businessEmail:$('profile-business-email').value.trim()||null,legalName:$('profile-legal-name').value.trim()||null,storeName:$('profile-store-name').value.trim(),storeLocation:$('profile-store-location').value.trim(),houseName:$('profile-house-name').value.trim()||null,floor:$('profile-floor').value.trim()||null,houseNumber:$('profile-house-number').value.trim()||null,websiteUrl:$('profile-website').value.trim()||null,kraPin:$('profile-kra-pin').value.trim()||null,registrationCode:$('profile-registration-code').value.trim()||null,outletId:$('profile-outlet-id').value.trim()||null,terminalNumber:$('profile-terminal-number').value.trim()||null,receiptHeader:$('profile-receipt-header').value.trim()||null,receiptFooter:$('profile-receipt-footer').value.trim()||null};if(state.profileLogoData!==undefined)payload.logoData=state.profileLogoData;if(state.shopInsidePhotoDraft!==undefined)payload.shopInsidePhotoData=state.shopInsidePhotoDraft;if(state.shopOutsidePhotoDraft!==undefined)payload.shopOutsidePhotoData=state.shopOutsidePhotoDraft;try{await request('/api/v1/business/profile',{method:'PATCH',body:JSON.stringify(payload)});state.businessProfile={...state.businessProfile,...payload};renderDashboardBusinessProfile();renderAccountProfile();$('profile-error').textContent='Profile saved successfully. Your business details, logo and shop photos are updated.';$('profile-error').style.color='#0066FF';}catch(err){$('profile-error').textContent=err.message||'Could not save business profile.';}finally{btn.disabled=false;btn.textContent='Save business profile';}});
  state.shopInsidePhotoDraft=undefined;state.shopOutsidePhotoDraft=undefined;
  async function prepareShopPhoto(inputId,previewId,key){
    $(inputId)?.addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;const preview=$(previewId);try{const photo=await compressLogo(file);state[key]=photo;preview.src=photo;preview.classList.remove('hidden');}catch(err){state[key]=undefined;e.target.value='';preview.removeAttribute('src');preview.classList.add('hidden');$('profile-error').textContent=err.message||'Could not prepare shop photo.';}});
  }
  prepareShopPhoto('profile-shop-inside','profile-shop-inside-preview','shopInsidePhotoDraft');
  prepareShopPhoto('profile-shop-outside','profile-shop-outside-preview','shopOutsidePhotoDraft');
  $('logout-btn').addEventListener('click',()=>{clearSession();window.dispatchEvent(new Event('swass:logout'));state.cart.clear();renderCart();$('profile-panel').classList.add('hidden');showLogin();});
  function returnToAuroraLogin(){
    const wasCustomer=state.role==='customer';
    if(!state.token){showLogin();if(wasCustomer)window.location.replace('/');return;}
    if(!wasCustomer&&!window.confirm('Return to the AURORA login screen? You will be signed out.'))return;
    clearSession();
    window.dispatchEvent(new Event('swass:logout'));
    state.cart.clear();renderCart();
    $('profile-panel')?.classList.add('hidden');
    showLogin();
    // Always return to the public AURORA start page, never a nested customer route.
    window.location.replace('/');
  }
  $('back-to-login-btn')?.addEventListener('click',returnToAuroraLogin);$('customer-back-to-login')?.addEventListener('click',returnToAuroraLogin);
  $('dashboard-back-to-login')?.addEventListener('click',returnToAuroraLogin);
  // No saved shop products are available in the receipt workflow.
  $('cart-list').addEventListener('click',e=>{const scan=e.target.closest('[data-scan-serial]');if(scan){imeiScannerTarget=scan.dataset.scanSerial;window.auroraSerialIndex=Number(scan.dataset.index)||0;openImeiScanner(scan.dataset.scanSerial);}});
  $('cart-list').addEventListener('input',e=>{const price=e.target.closest('[data-price]');if(price){const row=state.cart.get(price.dataset.price);const value=Number(price.value);if(!row||!Number.isSafeInteger(value)||value<1||value>100000000000){$('checkout-open').disabled=true;return;}if(row&&Number.isSafeInteger(value)&&value>=1&&value<=100000000000){row.unitPriceKes=value;const line=price.closest('.cart-row')?.querySelector('.cart-line-total');if(line)line.textContent='Line subtotal: '+money(value*row.qty);const t=totals();$('subtotal').textContent=money(t.subtotal);$('total').textContent=money(t.total);$('checkout-open').disabled=!state.cart.size||t.total<0||[...$('cart-list').querySelectorAll('[data-price]')].some(input=>!Number.isSafeInteger(Number(input.value))||Number(input.value)<1||Number(input.value)>100000000000);}return;}const field=e.target.closest('[data-serial-index]');if(field){const row=state.cart.get(field.dataset.serialIndex);if(row){row.serials=Array.isArray(row.serials)?row.serials:['','',''];row.serials[Number(field.dataset.index)||0]=field.value;row.imei=row.serials[0]||'';}}});
  let productSearchTimer;
  // Sales are manual-entry only. No product catalogue is loaded or searched.
  $('discount').addEventListener('input',renderCart);$('clear-cart').addEventListener('click',()=>{state.cart.clear();$('discount').value='0';renderCart();});
  
  
  $('checkout-open').addEventListener('click',openCheckout);$('checkout-close').addEventListener('click',()=>{$('checkout-modal').classList.add('hidden');$('checkout-open').classList.remove('hidden');});$('checkout-form').addEventListener('submit',completeSale);
  $('payment-method')?.addEventListener('change',()=>{$('receipt-mpesa-fields')?.classList.toggle('hidden',$('payment-method').value!=='mpesa');if($('payment-method').value==='mpesa'&&!$('receipt-mpesa-phone').value)$('receipt-mpesa-phone').value=$('buyer-phone').value.trim();});
  $('buyer-phone')?.addEventListener('input',()=>{if($('payment-method')?.value==='mpesa'&&!$('receipt-mpesa-phone')?.dataset.edited)$('receipt-mpesa-phone').value=$('buyer-phone').value.trim();});
  $('receipt-mpesa-phone')?.addEventListener('input',e=>{e.currentTarget.dataset.edited='true';});
  function dismissIssuedReceipt(returnToReceipts=false){const modal=$('receipt-modal');modal?.classList.add('hidden');modal?.setAttribute('aria-hidden','true');if(returnToReceipts){showWorkspaceScreen('receipts');syncGlobalBackButton();}}$('receipt-close')?.addEventListener('click',()=>dismissIssuedReceipt());$('receipt-back-to-receipts')?.addEventListener('click',()=>dismissIssuedReceipt(true));$('new-sale')?.addEventListener('click',()=>dismissIssuedReceipt());$('receipt-modal')?.addEventListener('click',e=>{if(e.target===$('receipt-modal'))dismissIssuedReceipt();});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('receipt-modal')?.classList.contains('hidden'))dismissIssuedReceipt();});$('print-receipt').addEventListener('click',()=>{if(state.lastReceipt?.id)openReceiptPdf(state.lastReceipt.id);else window.print();});
  const shareBtn=$('share-receipt'); if(shareBtn) shareBtn.addEventListener('click', async()=>{ if(!state.lastReceipt)return; const verifyUrl=new URL('verify.html',window.location.href).href+'?token='+encodeURIComponent(state.lastReceipt.qrToken); const text=`AURORA E-RECEIPT ${state.lastReceipt.receiptNo} · KSh ${Number(state.lastReceipt.totalKes).toLocaleString('en-KE')} · Verify: ${verifyUrl}`; try { if(navigator.share) await navigator.share({title:'AURORA E-RECEIPT',text}); else if(navigator.clipboard) { await navigator.clipboard.writeText(text); alert('Receipt summary copied.'); } } catch {} });
  // Installable Android experience: this adds the app without replacing the website.
  let deferredInstallPrompt = null;
  const installAppButton = $('install-app-btn');
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (installAppButton) installAppButton.classList.remove('hidden');
  });
  if (installAppButton) installAppButton.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installAppButton.classList.add('hidden');
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    if (installAppButton) installAppButton.classList.add('hidden');
  });
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(error => console.warn('[AURORA] App installation support unavailable:', error?.message || 'registration failed')));
  }
  // Keep the signed-in session across refreshes; expire it after 3 idle hours.
  ['pointerdown','keydown','touchstart','click','scroll'].forEach(type=>window.addEventListener(type,touchSession,{passive:true}));
  window.addEventListener('focus',checkSessionExpiry);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkSessionExpiry();});
  window.setInterval(checkSessionExpiry,30000);
  // API URL is configurable without rebuilding: set the existing API URL in frontend/config.js before app.js.
  if(!API){ showNotice('API address is not configured yet. Check the existing API URL in frontend/config.js.',true); }

  // AURORA public shop directory: only shop owners may publish listings;
  // all signed-in platform account types may search and contact a listed shop.
  $('shop-search-toggle')?.addEventListener('click',()=>{
    const panel=$('shop-product-search-form');
    const opening=panel?.classList.contains('hidden');
    panel?.classList.toggle('hidden',!opening);
    if(opening)$('shop-product-search')?.focus();
  });
  $('shop-add-products')?.addEventListener('submit',async e=>{
    e.preventDefault();
    if(state.role!=='owner'){ $('shop-product-message').textContent='Only the registered shop owner can add products to the public directory.';return; }
    const btn=$('shop-product-submit'),message=$('shop-product-message');
    const payload={
      name:$('shop-product-name').value.trim(),
      priceKes:Number($('shop-product-price').value),
      stockQty:Number($('shop-product-quantity').value)
    };
    if(!payload.name||!Number.isSafeInteger(payload.priceKes)||payload.priceKes<1||!Number.isSafeInteger(payload.stockQty)||payload.stockQty<1){
      message.textContent='Enter the product name, a valid price and available quantity.';return;
    }
    btn.disabled=true;btn.textContent='Adding product…';message.textContent='';
    try{
      const result=await request('/api/v1/products/directory',{method:'POST',body:JSON.stringify(payload)});
      $('shop-add-products').reset();$('shop-product-quantity').value='1';
      message.textContent=(result.product?.name||payload.name)+' has been listed for customers across AURORA.';
      message.style.color='#0066FF';
    }catch(err){message.textContent=err.message||'Could not add this product.';message.style.color='#FC7584';}
    finally{btn.disabled=false;btn.textContent='＋ Add Product';}
  });

  // Shop Products dashboard cards: reuse the existing directory and inventory APIs.
  let shopInventoryLowOnly = false;
  async function loadShopInventory(lowOnly=shopInventoryLowOnly){
    shopInventoryLowOnly=!!lowOnly;
    const list=$('shop-stock-list'),count=$('shop-stock-count'),title=$('shop-stock-title');
    if(!list)return;
    if(title)title.textContent=shopInventoryLowOnly?'Low Stock Alerts':'My Products & Stock';
    if(count)count.textContent='Loading your shop inventory…';
    list.innerHTML='<p class="empty">Loading products…</p>';
    try{
      const data=await request('/api/v1/products'+(shopInventoryLowOnly?'?lowStock=true':''));
      const products=data.products||[];
      if(count)count.textContent=products.length+' '+(products.length===1?'product':'products')+(shopInventoryLowOnly?' needing attention':' registered in this shop');
      if(!products.length){list.innerHTML='<p class="empty">'+(shopInventoryLowOnly?'No low-stock products. Your current stock levels look good.':'No products registered yet. Use Register New Product to add your first item.')+'</p>';return;}
      list.innerHTML=products.map(p=>{
        const qty=Number(p.stockQty)||0,level=Number(p.reorderLevel)||0;
        const low=qty<=level,stockClass=qty===0?'is-out':low?'is-low':'is-healthy';
        return '<article class="shop-stock-item '+stockClass+'"><div class="shop-stock-item-main"><strong>'+escapeHtml(p.name)+'</strong><small>'+(p.sku?'SKU: '+escapeHtml(p.sku)+' · ':'')+'Selling price: '+money(p.priceKes)+'</small></div><span class="shop-stock-quantity">'+qty+' <small>in stock</small></span><div class="shop-stock-adjust"><label>Stock change<input type="number" step="1" min="-1000000" max="1000000" inputmode="numeric" data-stock-change="'+escapeHtml(p.id)+'" placeholder="+ / − quantity"></label><button type="button" class="btn btn-light btn-small" data-stock-save="'+escapeHtml(p.id)+'">Update stock</button></div><small class="shop-stock-status">'+(qty===0?'Out of stock':low?'Restock recommended':'Stock available')+'</small></article>';
      }).join('');
    }catch(err){if(count)count.textContent='Inventory unavailable';list.innerHTML='<p class="empty">'+escapeHtml(err.message||'Could not load your shop inventory.')+'</p>';}
  }
  document.querySelectorAll('[data-product-action]').forEach(card=>card.addEventListener('click',()=>{
    const action=card.dataset.productAction;
    const add=$('shop-register-product-card'),market=$('shop-find-products-card'),stock=$('shop-stock-manager-card');
    [add,market,stock].forEach(panel=>{if(panel)panel.open=false;});
    if(action==='add'&&add){add.open=true;add.scrollIntoView({behavior:'smooth',block:'start'});$('shop-product-name')?.focus({preventScroll:true});}
    if(action==='market'&&market){market.open=true;market.scrollIntoView({behavior:'smooth',block:'start'});$('shop-product-search')?.focus({preventScroll:true});}
    if((action==='inventory'||action==='low')&&stock){stock.open=true;void loadShopInventory(action==='low');stock.scrollIntoView({behavior:'smooth',block:'start'});}
  }));
  $('shop-stock-refresh')?.addEventListener('click',()=>void loadShopInventory());
  $('shop-stock-list')?.addEventListener('click',async e=>{
    const button=e.target.closest('[data-stock-save]');if(!button)return;
    const id=button.dataset.stockSave,input=$('shop-stock-list').querySelector('[data-stock-change="'+CSS.escape(id)+'"]');
    const changeQty=Number(input?.value);
    if(!Number.isSafeInteger(changeQty)||changeQty===0||Math.abs(changeQty)>1000000){$('shop-stock-message').textContent='Enter a non-zero whole number, for example 5 to add stock or -2 to remove stock.';return;}
    button.disabled=true;button.textContent='Saving…';
    try{
      await request('/api/v1/products/'+encodeURIComponent(id)+'/stock-adjustments',{method:'POST',body:JSON.stringify({changeQty,note:'Updated from Shop Products inventory'})});
      $('shop-stock-message').textContent='Stock updated successfully.';
      await loadShopInventory();
    }catch(err){$('shop-stock-message').textContent=err.message||'Could not update stock.';button.disabled=false;button.textContent='Update stock';}
  });

  // Second-hand product seller declaration workspace.
  const secondhandPadState = { 'sh-signature': false, 'sh-thumbprint': false };
  function setupSecondhandPad(id) {
    const canvas = $(id); if (!canvas || canvas.dataset.ready === '1') return;
    canvas.dataset.ready = '1';
    const ctx = canvas.getContext('2d');
    ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#474329';
    let drawing = false;
    const point = ev => { const r=canvas.getBoundingClientRect(); return {x:(ev.clientX-r.left)*canvas.width/r.width,y:(ev.clientY-r.top)*canvas.height/r.height}; };
    canvas.addEventListener('pointerdown',ev=>{ev.preventDefault();drawing=true;canvas.setPointerCapture?.(ev.pointerId);const p=point(ev);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x+.1,p.y+.1);ctx.stroke();secondhandPadState[id]=true;});
    canvas.addEventListener('pointermove',ev=>{if(!drawing)return;ev.preventDefault();const p=point(ev);ctx.lineTo(p.x,p.y);ctx.stroke();});
    const stop=()=>{drawing=false;};canvas.addEventListener('pointerup',stop);canvas.addEventListener('pointercancel',stop);canvas.addEventListener('lostpointercapture',stop);
  }
  function clearSecondhandPad(id) {
    const canvas=$(id);if(!canvas)return;canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);secondhandPadState[id]=false;
  }
  setupSecondhandPad('sh-signature');setupSecondhandPad('sh-thumbprint');
  document.querySelectorAll('[data-clear-pad]').forEach(btn=>btn.addEventListener('click',()=>clearSecondhandPad(btn.dataset.clearPad)));
  function watchSecondhandPhoto(inputId,previewId) {
    const input=$(inputId),preview=$(previewId);if(!input||!preview)return;
    input.addEventListener('change',async()=>{
      const file=input.files?.[0];
      if(!file){preview.removeAttribute('src');preview.classList.add('hidden');return;}
      preview.classList.add('hidden');preview.removeAttribute('src');
      try{
        const data=await secondhandImageData(inputId,true);
        if(input.files?.[0]!==file)return;
        preview.src=data;preview.classList.remove('hidden');
      }catch(error){
        if(input.files?.[0]===file)showNotice(error.message||'Could not open the selected photo. Choose another image.',true);
      }
    });
  }
  watchSecondhandPhoto('sh-id-photo','sh-id-preview');watchSecondhandPhoto('sh-seller-photo','sh-seller-preview');watchSecondhandPhoto('sh-phone-photo','sh-phone-preview');watchSecondhandPhoto('sh-receipt-photo','sh-receipt-preview');
  function syncSecondhandReceiptMode(selected){
    const mode=selected||$('sh-sale-type')?.value||'';
    const form=$('secondhand-form');
    if(!mode){if(form){form.hidden=true;form.classList.add('hidden');form.style.setProperty('display','none','important');}return;}
    $('sh-sale-type').value=mode;
    const withReceipt=mode==='with_receipt';
    if(form){form.hidden=false;form.classList.remove('hidden');form.style.setProperty('display','grid','important');}
    $('sh-no-receipt-wrap')?.classList.toggle('hidden',withReceipt);
    $('sh-receipt-photo-wrap')?.classList.toggle('hidden',!withReceipt);
    // Keep the seller/client photo upload visible in both declaration paths.
    // It is mandatory without an original receipt and optional when a receipt is supplied.
    const sellerPhotoWrap=$('sh-seller-photo-wrap');
    sellerPhotoWrap?.classList.remove('hidden');
    if(sellerPhotoWrap){sellerPhotoWrap.hidden=false;sellerPhotoWrap.style.setProperty('display','block','important');}
    $('sh-seller-photo').required=!withReceipt;
    const sellerPhotoLabel=sellerPhotoWrap?.querySelector('label');
    if(sellerPhotoLabel) sellerPhotoLabel.firstChild.textContent=withReceipt?'Seller / client photo (optional) ':'Seller / client photo (required — upload a clear photo) ';
    $('sh-no-receipt').required=!withReceipt;
    $('sh-receipt-photo').required=withReceipt;
    $('sh-thumbprint-wrap')?.classList.toggle('hidden',withReceipt);
    $('sh-declaration-with-receipt')?.classList.toggle('hidden',!withReceipt);
    $('sh-declaration-without-receipt')?.classList.toggle('hidden',withReceipt);
    document.querySelectorAll('[data-secondhand-mode]').forEach(el=>el.classList.toggle('selected',el.dataset.secondhandMode===mode));
    form.scrollIntoView({behavior:'smooth',block:'start'});
  }
  document.querySelectorAll('[data-secondhand-mode]').forEach(el=>el.addEventListener('click',()=>{
    const mode=el.dataset.secondhandMode;
    if($('sh-sale-type')?.value!==mode){
      $('secondhand-form')?.reset();
      ['sh-signature','sh-thumbprint'].forEach(clearSecondhandPad);
    }
    syncSecondhandReceiptMode(mode);
  }));
  let heicConverterPromise;
  async function convertHeicPhoto(file){
    if(!heicConverterPromise){
      heicConverterPromise=(async()=>{
        if(typeof window.heic2any==='function')return window.heic2any;
        const urls=[
          'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
          'https://unpkg.com/heic2any@0.0.4/dist/heic2any.min.js'
        ];
        let lastError;
        for(const src of urls){
          try{
            await new Promise((resolve,reject)=>{
              const script=document.createElement('script');
              script.src=src;script.async=true;
              script.onload=()=>typeof window.heic2any==='function'?resolve():reject(new Error('Photo converter did not initialise.'));
              script.onerror=()=>reject(new Error('Photo converter could not be loaded.'));
              document.head.appendChild(script);
            });
            if(typeof window.heic2any==='function')return window.heic2any;
          }catch(error){lastError=error;}
        }
        throw lastError||new Error('HEIC photo conversion is unavailable.');
      })();
    }
    const convert=await heicConverterPromise;
    const result=await convert({blob:file,toType:'image/jpeg',quality:0.88});
    const converted=Array.isArray(result)?result[0]:result;
    if(!(converted instanceof Blob)||!converted.size)throw new Error('The selected photo could not be converted.');
    return converted;
  }
  const secondhandImageCache=new WeakMap();
  async function secondhandImageData(inputId,required=false) {
    const file=$(inputId)?.files?.[0];
    const label=inputId.replace('sh-','').replaceAll('-',' ');
    if(!file){if(required)throw new Error('Please choose the required '+label+' using Camera, Gallery or Files.');return null;}
    const cached=secondhandImageCache.get(file);if(cached)return cached;
    if(file.size>20*1024*1024)throw new Error('The '+label+' is larger than 20 MB. Choose a smaller photo or retake it at a lower camera resolution.');
    let bitmap=null,sourceFile=file;
    const openPhoto=async(blob)=>{
      if(typeof createImageBitmap==='function'){
        try{return await createImageBitmap(blob);}catch(_){}
      }
      const url=URL.createObjectURL(blob);
      try{
        return await new Promise((resolve,reject)=>{
          const img=new Image();
          img.onload=()=>resolve(img);
          img.onerror=()=>reject(new Error('This browser cannot decode the selected photo.'));
          img.src=url;
        });
      }finally{URL.revokeObjectURL(url);}
    };
    try{
      try{
        bitmap=await openPhoto(sourceFile);
      }catch(nativeError){
        // Android gallery providers sometimes label HEIC/HEIF photos as
        // application/octet-stream or omit the filename extension. Do not
        // trust MIME type/extension: try HEIC conversion for every undecodable image.
        try{
          sourceFile=await convertHeicPhoto(file);
          bitmap=await openPhoto(sourceFile);
        }catch(convertError){
          const detail=convertError instanceof Error?convertError.message:'';
          throw new Error('AURORA could not decode this photo format. Try selecting the original photo from Gallery or Files again. '+detail);
        }
      }
      if(!bitmap||!bitmap.width||!bitmap.height)throw new Error('The selected photo has invalid image dimensions.');
      const maxDimension=1200;
      const scale=Math.min(1,maxDimension/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('This browser could not prepare the '+label+'. Please try another photo.');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      let data='';
      for(let attempt=0;attempt<8;attempt++){
        const quality=[.82,.74,.66,.58,.50,.42,.34,.28][attempt];
        data=canvas.toDataURL('image/jpeg',quality);
        if(data.length<=78000)break;
        const factor=attempt<3?.82:.70;
        const nextWidth=Math.max(180,Math.round(canvas.width*factor));
        const nextHeight=Math.max(180,Math.round(canvas.height*factor));
        if(nextWidth===canvas.width&&nextHeight===canvas.height)break;
        canvas.width=nextWidth;canvas.height=nextHeight;
        ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      }
      if(!data||data.length>82000)throw new Error('The '+label+' could not be compressed enough. Retake it with the document or person filling most of the frame.');
      secondhandImageCache.set(file,data);
      return data;
    }finally{
      if(bitmap&&typeof bitmap.close==='function')bitmap.close();
    }
  }
  async function checkSecondhandBiometricSupport() {
    const status=$('sh-biometric-status');if(!status)return;
    try{
      const supported=!!(window.PublicKeyCredential&&window.isSecureContext&&await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
      status.textContent=supported?'This device reports a built-in secure authenticator (it may use fingerprint, face recognition or device PIN). This check does not capture or identify a fingerprint.':'No built-in platform biometric authenticator was detected. Continue with the seller signature and finger-drawn thumbprint mark.';
      status.classList.toggle('available',supported);
    }catch{status.textContent='Device biometric availability could not be checked. Use the signature and finger-drawn thumbprint mark.';}
  }
  checkSecondhandBiometricSupport();
  // Separate history workspaces for ordinary receipts and sales declarations.
  let receiptHistoryRows=[];
  let declarationHistoryRows=[];
  const historyDate=value=>value?new Date(value).toLocaleString():'Date not available';
  function closeHistoryWorkspace(){
    $('receipt-history-panel')?.classList.add('hidden');
    $('declaration-history-panel')?.classList.add('hidden');
    $('receipts-home')?.classList.remove('hidden');
    syncGlobalBackButton();
  }
  function renderReceiptHistory(rows){
    const target=$('receipt-history-list');if(!target)return;
    target.innerHTML=rows.length?rows.map(r=>'<article class="aurora-history-row"><div class="aurora-history-row-main"><strong>'+escapeHtml(r.receiptNo||'Receipt')+' · '+money(r.totalKes)+'</strong><small>'+escapeHtml(historyDate(r.issuedAt))+' · '+escapeHtml(r.customer?.fullName||'Walk-in customer')+' · '+escapeHtml((r.items||[]).map(x=>x.name).join(', ')||'No item details')+'</small></div><button class="btn btn-light" type="button" data-open-history-receipt="'+escapeHtml(r.id)+'">View / Print</button></article>').join(''):'<div class="aurora-history-empty">No ordinary receipts were found for this shop yet.</div>';
  }
  function renderDeclarationHistory(rows){
    const target=$('declaration-history-list');if(!target)return;
    target.innerHTML=rows.length?rows.map(d=>{const pending=d.status==='pending_review';return '<article class="aurora-history-row"><div class="aurora-history-row-main"><strong>'+escapeHtml(d.declarationRef||'Declaration')+' · '+escapeHtml(d.phoneMakeModel||d.productName||'Product not recorded')+'</strong><small>'+escapeHtml(historyDate(d.createdAt))+' · Seller: '+escapeHtml(d.sellerName||'—')+' · Buyer: '+escapeHtml(d.buyerName||'—')+' · '+money(d.purchasePriceKes)+'</small></div><span class="badge '+(pending?'badge':'badge-success')+'">'+(pending?'PENDING REVIEW':'RECORDED')+'</span></article>';}).join(''):'<div class="aurora-history-empty">No declaration forms have been submitted yet.</div>';
  }
  async function openReceiptHistory(){
    if(!['owner','freelancer','staff','cashier','manager'].includes(state.role)){showNotice('Receipt history is available to authorised shop accounts.',true);return;}
    $('receipts-home')?.classList.add('hidden');$('declaration-history-panel')?.classList.add('hidden');$('receipt-history-panel')?.classList.remove('hidden');
    $('receipt-history-status').textContent='Loading receipts…';$('receipt-history-list').innerHTML='';
    syncGlobalBackButton();
    try{const result=await request('/api/v1/receipts?limit=100');receiptHistoryRows=result.receipts||[];renderReceiptHistory(receiptHistoryRows);$('receipt-history-status').textContent=receiptHistoryRows.length?receiptHistoryRows.length+' receipt record(s)':'No receipt records yet.';}
    catch(error){$('receipt-history-status').textContent=error.message||'Could not load receipt history.';}
  }
  async function openDeclarationHistory(){
    if(!['owner','freelancer'].includes(state.role)){showNotice('Declaration history is available to shop owners and linked freelancers.',true);return;}
    $('receipts-home')?.classList.add('hidden');$('receipt-history-panel')?.classList.add('hidden');$('declaration-history-panel')?.classList.remove('hidden');
    $('declaration-history-status').textContent='Loading declaration records…';$('declaration-history-list').innerHTML='';
    syncGlobalBackButton();
    try{const result=await request('/api/v1/second-hand-phone-declarations');declarationHistoryRows=result.declarations||[];renderDeclarationHistory(declarationHistoryRows);$('declaration-history-status').textContent=declarationHistoryRows.length?declarationHistoryRows.length+' declaration record(s)':'No declaration records yet.';}
    catch(error){$('declaration-history-status').textContent=error.message||'Could not load declaration history.';}
  }
  $('open-receipt-history')?.addEventListener('click',openReceiptHistory);
  $('open-declaration-history')?.addEventListener('click',openDeclarationHistory);
  $('receipt-history-back')?.addEventListener('click',closeHistoryWorkspace);
  $('declaration-history-back')?.addEventListener('click',closeHistoryWorkspace);
  $('receipt-history-search')?.addEventListener('input',e=>{const q=e.target.value.trim().toLowerCase();renderReceiptHistory(receiptHistoryRows.filter(r=>[r.receiptNo,r.customer?.fullName,r.customer?.phone,...(r.items||[]).map(x=>x.name)].join(' ').toLowerCase().includes(q)));});
  $('declaration-history-search')?.addEventListener('input',e=>{const q=e.target.value.trim().toLowerCase();renderDeclarationHistory(declarationHistoryRows.filter(d=>[d.declarationRef,d.sellerName,d.buyerName,d.phoneMakeModel,d.productName,d.status].join(' ').toLowerCase().includes(q)));});
  $('receipt-history-list')?.addEventListener('click',e=>{const button=e.target.closest('[data-open-history-receipt]');if(button)openReceiptPdf(button.dataset.openHistoryReceipt);});

  // New declaration navigation: the card opens a dedicated workspace, not an inline expansion.
  function closeSecondhandWorkspace(){
    $('secondhand-panel')?.classList.add('hidden');
    $('receipts-home')?.classList.remove('hidden');
    $('secondhand-open-card')?.setAttribute('aria-expanded','false');
    $('secondhand-history')?.classList.add('hidden');
    syncGlobalBackButton();
  }
  $('secondhand-open-card')?.addEventListener('click',()=>{
    if(!['owner','freelancer','customer'].includes(state.role)){showNotice('This form is available to customer, shop-owner and linked freelancer accounts.',true);return;}
    const isCustomer=state.role==='customer';
    $('secondhand-shop-ack-fieldset')?.classList.toggle('hidden',isCustomer);
    $('sh-shop-phone-wrap')?.classList.toggle('hidden',!isCustomer);
    $('sh-shop-phone').required=isCustomer;
    $('sh-shop-acknowledged').required=!isCustomer;
    $('secondhand-submit').textContent=isCustomer?'Submit Sales Declaration for Review':'Issue Sales Declaration PDF & Send to Both Parties';
    const copy=$('secondhand-panel-heading-copy')?.querySelector('.muted');
    if(copy)copy.textContent=isCustomer?'Complete your details and submit your declaration securely. It will be marked pending review.':'Complete the seller, buyer and product details before issuing the signed sales declaration.';
    $('receipts-home')?.classList.add('hidden');
    $('secondhand-panel')?.classList.remove('hidden');
    $('secondhand-open-card')?.setAttribute('aria-expanded','true');
    if($('secondhand-form')){$('secondhand-form').hidden=true;$('secondhand-form').classList.add('hidden');$('secondhand-form').style.setProperty('display','none','important');}
    $('sh-sale-type').value='';
    document.querySelectorAll('[data-secondhand-mode]').forEach(el=>el.classList.remove('selected'));
    checkSecondhandBiometricSupport();
    window.scrollTo(0,0);
    syncGlobalBackButton();
  });
  $('secondhand-back')?.addEventListener('click',closeSecondhandWorkspace);
  function renderSecondhandRecord(d) {
    const target=$('secondhand-saved-record');if(!target)return;
    const safe=v=>escapeHtml(v??'—');
    const date=d.createdAt?new Date(d.createdAt).toLocaleString():'Recorded by AURORA';
    target.innerHTML=`<div class="secondhand-record-print"><div class="secondhand-record-head"><div><p class="eyebrow">AURORA · SHOP RECORD</p><h2>SALES DECLARATION FORM</h2><p>Declaration reference: <strong>${safe(d.declarationRef)}</strong></p></div><span class="secondhand-record-stamp">DECLARED</span></div>
      <p><strong>Recorded:</strong> ${safe(date)}</p><h3>Seller identification</h3><p><strong>Name:</strong> ${safe(d.sellerName)} · <strong>National ID:</strong> ${safe(d.nationalId)}</p><p><strong>Phone:</strong> ${safe(d.sellerPhone)} · <strong>Alternative:</strong> ${safe(d.alternativePhone)}</p><p><strong>Address:</strong> ${safe(d.residentialAddress)}</p>
      <h3>Product details</h3><p><strong>Receipt status:</strong> ${safe(d.saleType==='with_receipt'?'Original receipt provided':'No original receipt — seller declaration')} </p><p><strong>Product name:</strong> ${safe(d.productName||d.phoneMakeModel)} · <strong>Condition:</strong> ${safe(d.condition)}</p><p><strong>Product identifier / IMEI:</strong> ${safe(d.imei1||'Not provided')} · <strong>Second identifier:</strong> ${safe(d.imei2)} · <strong>Serial:</strong> ${safe(d.serialNumber)}</p><p><strong>Purchase price:</strong> KSh ${safe(Number(d.purchasePriceKes).toLocaleString())}</p>${d.saleType==='with_receipt'?'':`<p><strong>Reason receipt unavailable:</strong> ${safe(d.noReceiptReason)}</p>`}
      <h3>Seller's declaration</h3><p>I declare that I am the lawful owner of this product or have full legal authority to sell it; that, to the best of my knowledge, it is not stolen, unlawfully obtained, fraudulently acquired or subject to an ownership dispute; and that the product identifiers and serial details I have supplied are true and have not knowingly been altered. I have disclosed the receipt status recorded above. I accept responsibility for false statements, fraudulent representation or an unlawful ownership claim connected with this sale, and I agree to cooperate with lawful investigations and provide further information when lawfully required.</p>
      <p class="secondhand-receipt-notice"><strong>SELLER LIABILITY NOTICE:</strong> I confirm that I am the lawful owner of the product recorded above or legally authorised to sell it. If the product is found to be stolen, fraudulently obtained, unlawfully possessed, or subject to a false ownership claim, I accept responsibility for any false information or unlawful sale attributable to me and agree to cooperate with lawful investigations. I understand that I may be held liable under applicable Kenyan law.</p>
      <div class="secondhand-record-images">${d.idPhotoData?`<figure><img src="${d.idPhotoData}" alt="Seller ID"><figcaption>Seller ID</figcaption></figure>`:''}${d.sellerPhotoData?`<figure><img src="${d.sellerPhotoData}" alt="Seller photo"><figcaption>Seller photo</figcaption></figure>`:''}${d.phonePhotoData?`<figure><img src="${d.phonePhotoData}" alt="Phone photo"><figcaption>Product and identifying details</figcaption></figure>`:''}${d.receiptPhotoData?`<figure><img src="${d.receiptPhotoData}" alt="Original purchase receipt"><figcaption>Original purchase receipt</figcaption></figure>`:''}</div>
      <div class="secondhand-record-signatures"><figure><strong>Seller signature</strong><img src="${d.signatureData}" alt="Seller signature"></figure>${d.thumbprintData?`<figure><strong>Seller thumbprint mark (drawn)</strong><img src="${d.thumbprintData}" alt="Drawn thumbprint mark"></figure>`:''}</div>
      <p><strong>Witness:</strong> ${safe(d.witnessName)} · ${safe(d.witnessPhone)}</p><p><strong>Shop representative:</strong> ${safe(d.shopRepresentativeName||'Recorded shop owner')} · Seller and product checks acknowledged</p><p class="tiny">The seller confirmed the declaration electronically. This record supports shop record-keeping; it does not itself determine legal ownership or guarantee a court outcome.</p></div>${d.delivery&&['seller','buyer'].some(p=>!d.delivery[p]?.email?.sent||!d.delivery[p]?.whatsapp?.sent)?'<button id="secondhand-redeliver-button" class="btn btn-light full" type="button">Retry sending full PDF to both parties</button>':''}<button id="secondhand-print-button" class="btn btn-primary full" type="button">Print / Save as PDF</button><button id="secondhand-amend-button" class="btn btn-light full" type="button" data-declaration-id="${safe(d.id)}">Amend saved declaration</button><button id="secondhand-amend-history-button" class="btn btn-light full" type="button" data-declaration-id="${safe(d.id)}">View amendment history</button><p id="secondhand-amend-message" class="muted" aria-live="polite"></p>`;
    if(d.pdfBase64){
      const download=document.createElement('a');download.className='btn btn-primary full secondhand-download-pdf';
      download.href='data:application/pdf;base64,'+d.pdfBase64;download.download='AURORA-Sales-Declaration-'+(d.declarationRef||'receipt')+'.pdf';
      download.textContent='Download issued PDF';target.insertBefore(download,target.firstChild);
    }
    const buyerSummary=document.createElement('p');buyerSummary.className='secondhand-buyer-summary';
    buyerSummary.textContent='Buyer: '+(d.buyerName||'')+' · ID: '+(d.buyerNationalId||'')+' · Phone: '+(d.buyerPhone||'')+' · Email: '+(d.buyerEmail||'');
    target.insertBefore(buyerSummary,target.firstChild);
    target.classList.remove('hidden');
    $('secondhand-redeliver-button')?.addEventListener('click',async()=>{
      const retry=$('secondhand-redeliver-button');
      if(!d.id||!retry)return;
      retry.disabled=true;retry.textContent='Retrying delivery…';
      try{
        const result=await request('/api/v1/second-hand-phone-declarations/'+encodeURIComponent(d.id)+'/deliver',{method:'POST',body:JSON.stringify({})});
        const status=(party,channel)=>result.delivery?.[party]?.[channel]?.sent?'Sent':'Not sent'+(result.delivery?.[party]?.[channel]?.reason?': '+result.delivery[party][channel].reason:'');
        const allSent=['seller','buyer'].every(p=>result.delivery?.[p]?.email?.sent&&result.delivery?.[p]?.whatsapp?.sent);
        const message=$('secondhand-message');
        if(message)message.textContent='Delivery retry · Seller — email: '+status('seller','email')+', WhatsApp: '+status('seller','whatsapp')+'. Buyer — email: '+status('buyer','email')+', WhatsApp: '+status('buyer','whatsapp')+'.';
        if(result.pdfBase64){
          let link=target.querySelector('.secondhand-download-pdf');
          if(!link){link=document.createElement('a');link.className='btn btn-primary full secondhand-download-pdf';target.insertBefore(link,target.firstChild);}
          link.href='data:application/pdf;base64,'+result.pdfBase64;link.download='AURORA-Sales-Declaration-'+(result.declarationRef||d.declarationRef||'copy')+'.pdf';link.textContent='Download latest complete PDF';
        }
        if(allSent){retry.remove();if(message)message.textContent+=' All four delivery attempts succeeded.';}
        else{retry.disabled=false;retry.textContent='Retry sending full PDF to both parties';}
      }catch(error){retry.disabled=false;retry.textContent='Retry sending full PDF to both parties';const message=$('secondhand-message');if(message)message.textContent=error.message||'Could not retry PDF delivery.';}
    });
    $('secondhand-print-button')?.addEventListener('click',()=>window.print());
    $('secondhand-amend-button')?.addEventListener('click',async()=>{
      const id=d.id;if(!id){showNotice('This saved record cannot be amended until it is reopened from history.',true);return;}
      const reason=window.prompt('Why is this Special Receipt being amended?');if(!reason||!reason.trim())return;
      const productName=window.prompt('Correct product name / model:',d.productName||d.phoneMakeModel||'');if(productName===null)return;
      const imei1=window.prompt('Correct IMEI / product identifier:',d.imei1||'');if(imei1===null)return;
      const priceText=window.prompt('Correct purchase price in KSh:',String(d.purchasePriceKes||''));if(priceText===null)return;
      const price=Number(priceText);if(!Number.isSafeInteger(price)||price<1){showNotice('Enter a valid whole-number purchase price.',true);return;}
      const button=$('secondhand-amend-button');button.disabled=true;button.textContent='Saving new version…';
      try{
        const result=await request('/api/v1/second-hand-phone-declarations/'+encodeURIComponent(id)+'/amendments',{method:'POST',body:JSON.stringify({reason:reason.trim(),changes:{productName:productName.trim(),imei1:imei1.trim(),purchasePriceKes:price}})});
        $('secondhand-amend-message').textContent='Amendment saved as version '+result.amendment.versionNo+'. The original declaration remains unchanged.';
      }catch(err){$('secondhand-amend-message').textContent=err.message||'Could not save amendment.';}
      finally{button.disabled=false;button.textContent='Amend saved declaration';}
    });
    $('secondhand-amend-history-button')?.addEventListener('click',async()=>{
      const id=d.id;if(!id)return;const out=$('secondhand-amend-message');out.textContent='Loading amendment history…';
      try{const result=await request('/api/v1/second-hand-phone-declarations/'+encodeURIComponent(id)+'/amendments');const rows=result.amendments||[];out.textContent=rows.length?rows.map(a=>'Version '+a.versionNo+' · '+new Date(a.createdAt).toLocaleString()+' · '+a.reason+' · '+JSON.stringify(a.changes)).join('\\n'):'No amendments recorded. Original version remains unchanged.';}
      catch(err){out.textContent=err.message||'Could not load amendment history.';}
    });
    target.scrollIntoView({behavior:'smooth',block:'start'});
  }
  $('secondhand-form')?.addEventListener('submit',async ev=>{
    ev.preventDefault();
    const message=$('secondhand-message'),button=$('secondhand-submit'),isCustomer=state.role==='customer';
    const selectedSaleType=$('sh-sale-type').value;
    if(!secondhandPadState['sh-signature']||(selectedSaleType==='without_receipt'&&!secondhandPadState['sh-thumbprint'])){message.textContent=selectedSaleType==='without_receipt'?'The seller must complete both the signature and thumbprint mark on the screen.':'The seller must complete the electronic signature.';message.style.color='#FC7584';return;}
    if(!$('sh-declaration-accepted').checked){message.textContent='The seller must confirm the declaration before submission.';message.style.color='#FC7584';return;}
    if(!isCustomer&&!$('sh-shop-acknowledged').checked){message.textContent='The shop representative must confirm that the seller and product details were checked.';message.style.color='#FC7584';return;}
    button.disabled=true;button.textContent=isCustomer?'Submitting declaration…':'Saving protected declaration…';message.textContent='Preparing evidence and securely saving the declaration…';message.style.color='';
    try{
      const saleType=$('sh-sale-type').value;
      const [idPhotoData,phonePhotoData,sellerPhotoData,receiptPhotoData]=await Promise.all([secondhandImageData('sh-id-photo',true),secondhandImageData('sh-phone-photo',true),secondhandImageData('sh-seller-photo',saleType==='without_receipt'),secondhandImageData('sh-receipt-photo',saleType==='with_receipt')]);
      const payload={saleType,receiptPhotoData,shopPhone:isCustomer?$('sh-shop-phone').value.trim():undefined,sellerName:$('sh-seller-name').value.trim(),nationalId:$('sh-national-id').value.trim(),sellerPhone:$('sh-seller-phone').value.trim(),sellerEmail:$('sh-seller-email').value.trim(),buyerName:$('sh-buyer-name').value.trim(),buyerNationalId:$('sh-buyer-id').value.trim(),buyerPhone:$('sh-buyer-phone').value.trim(),buyerEmail:$('sh-buyer-email').value.trim(),alternativePhone:$('sh-alt-phone').value.trim(),residentialAddress:$('sh-address').value.trim(),productName:$('sh-model').value.trim(),imei1:$('sh-imei1').value.trim(),imei2:$('sh-imei2').value.trim(),serialNumber:$('sh-serial').value.trim(),condition:$('sh-condition').value,purchasePriceKes:Number($('sh-price').value),noReceiptReason:saleType==='with_receipt'?'Original purchase receipt photographed and attached.':$('sh-no-receipt').value.trim(),sellerPhotoData,idPhotoData,phonePhotoData,signatureData:$('sh-signature').toDataURL('image/png'),thumbprintData:saleType==='without_receipt'?$('sh-thumbprint').toDataURL('image/png'):null,witnessName:$('sh-witness-name').value.trim(),witnessPhone:$('sh-witness-phone').value.trim(),declarationAccepted:true,shopAcknowledged:!isCustomer&&$('sh-shop-acknowledged').checked};
      if(isCustomer){
        const result=await request('/api/v1/customers/sales-declarations',{method:'POST',body:JSON.stringify(payload)});
        const submission=result.submission||{},delivery=result.delivery||{};
        const status=(party,channel)=>delivery[party]?.[channel]?.sent?'Sent':'Not sent'+(delivery[party]?.[channel]?.reason?': '+delivery[party][channel].reason:'');
        const allDelivered=['seller','buyer'].every(p=>delivery[p]?.email?.sent&&delivery[p]?.whatsapp?.sent);
        message.textContent='Complete Sales Declaration PDF created · '+(submission.declarationRef||'saved')+'. Seller — email: '+status('seller','email')+'; WhatsApp: '+status('seller','whatsapp')+'. Buyer — email: '+status('buyer','email')+'; WhatsApp: '+status('buyer','whatsapp')+'. Full PDF copy is available below. Status: PENDING SHOP REVIEW — not an approved shop receipt.';
        message.style.color=allDelivered?'#0066FF':'#FC7584';
        $('secondhand-saved-record').innerHTML='<div class="secondhand-record-print"><h2>DECLARATION SUBMITTED</h2><p><strong>Reference:</strong> '+escapeHtml(submission.declarationRef||'—')+'</p><p><strong>Status:</strong> Pending shop review</p><p>The complete PDF, including the filled-in details and submitted evidence, was sent separately to the seller and buyer through the available email and WhatsApp channels. Delivery results are shown above.</p></div>'+(result.pdfBase64?'<a class="btn btn-primary full secondhand-download-pdf" download="AURORA-Sales-Declaration-'+encodeURIComponent(submission.declarationRef||'copy')+'.pdf" href="data:application/pdf;base64,'+result.pdfBase64+'">Download complete declaration PDF</a>':'');
        $('secondhand-saved-record').classList.remove('hidden');
      }else{
        const result=await request('/api/v1/second-hand-phone-declarations',{method:'POST',body:JSON.stringify(payload)});
        const delivery=result.delivery||{},status=(party,channel)=>delivery[party]?.[channel]?.sent?'Sent':'Not sent'+(delivery[party]?.[channel]?.reason?': '+delivery[party][channel].reason:'');
        message.textContent='Sales Declaration PDF created · '+(result.declaration?.declarationRef||'saved')+'. Seller — email: '+status('seller','email')+', WhatsApp: '+status('seller','whatsapp')+'. Buyer — email: '+status('buyer','email')+', WhatsApp: '+status('buyer','whatsapp')+'. Download the PDF below if any delivery failed.';
        message.style.color=(delivery.seller?.email?.sent&&delivery.seller?.whatsapp?.sent&&delivery.buyer?.email?.sent&&delivery.buyer?.whatsapp?.sent)?'#0066FF':'#FC7584';
        renderSecondhandRecord({...result.declaration,pdfBase64:result.pdfBase64,delivery:result.delivery});
      }
      $('secondhand-form').reset();$('sh-sale-type').value='';$('secondhand-form').classList.add('hidden');document.querySelectorAll('[data-secondhand-mode]').forEach(el=>el.classList.remove('selected'));['sh-signature','sh-thumbprint'].forEach(clearSecondhandPad);
      ['sh-id-preview','sh-seller-preview','sh-phone-preview','sh-receipt-preview'].forEach(id=>$(id)?.classList.add('hidden'));
      $('secondhand-history')?.classList.add('hidden');
    }catch(err){message.textContent=err.message||'Could not save the declaration. Please check the details and try again.';message.style.color='#FC7584';}
    finally{button.disabled=false;button.textContent=isCustomer?'Submit Sales Declaration for Review':'Issue Sales Declaration PDF & Send to Both Parties';}
  });
  $('secondhand-clear')?.addEventListener('click',()=>{
    const form=$('secondhand-form');if(!form)return;
    form.reset();
    $('sh-sale-type').value='';$('secondhand-form')?.classList.add('hidden');document.querySelectorAll('[data-secondhand-mode]').forEach(el=>el.classList.remove('selected'));
    ['sh-signature','sh-thumbprint'].forEach(clearSecondhandPad);
    ['sh-id-preview','sh-seller-preview','sh-phone-preview','sh-receipt-preview'].forEach(id=>{
      const preview=$(id);if(preview){if(preview.src&&preview.src.startsWith('blob:'))URL.revokeObjectURL(preview.src);preview.removeAttribute('src');preview.classList.add('hidden');}
    });
    $('secondhand-message').textContent='';
    $('secondhand-message').style.color='';
    $('secondhand-saved-record').innerHTML='';
    $('secondhand-saved-record').classList.add('hidden');
    $('secondhand-form').scrollIntoView({behavior:'smooth',block:'start'});
  });



  function loanStatusLabel(loan){
    if(loan.overdue)return 'OVERDUE';
    return ({offered:'AWAITING ACCEPTANCE',active:'ACTIVE',sale_pending:'SALE AWAITING APPROVAL',return_pending:'RETURN AWAITING APPROVAL',sold:'SOLD · APPROVED',returned:'RETURNED · RECEIVED',declined:'DECLINED',cancelled:'CANCELLED'})[loan.status]||String(loan.status||'').toUpperCase();
  }
  function renderLoanCard(loan,isLender){
    const status=loanStatusLabel(loan),due=loan.expected_return_date?new Date(loan.expected_return_date).toLocaleDateString('en-KE'):'—';
    const otherParty=isLender?loan.borrower_name:loan.lender_name;
    const otherRole=isLender?loan.borrower_role:loan.lender_role;
    const value=money(loan.value_kes||0);
    let actions='';
    if(!isLender&&loan.status==='offered'){
      actions='<button class="btn btn-primary btn-small" data-loan-action="accept" data-loan-id="'+escapeHtml(loan.id)+'">Accept item</button><button class="btn btn-light btn-small" data-loan-action="decline" data-loan-id="'+escapeHtml(loan.id)+'">Decline</button>';
    }else if(!isLender&&loan.status==='active'){
      if(loan.selling_allowed)actions+='<button class="btn btn-primary btn-small" data-loan-action="sale" data-loan-id="'+escapeHtml(loan.id)+'">Report sold</button>';
      actions+='<button class="btn btn-light btn-small" data-loan-action="return" data-loan-id="'+escapeHtml(loan.id)+'">Request return</button>';
    }else if(isLender&&loan.status==='sale_pending'){
      actions='<button class="btn btn-primary btn-small" data-loan-action="approve-sale" data-loan-id="'+escapeHtml(loan.id)+'">Approve sale</button><button class="btn btn-light btn-small" data-loan-action="reject" data-loan-id="'+escapeHtml(loan.id)+'">Reject / request details</button>';
    }else if(isLender&&loan.status==='return_pending'){
      actions='<button class="btn btn-primary btn-small" data-loan-action="approve-return" data-loan-id="'+escapeHtml(loan.id)+'">Returned and received</button><button class="btn btn-light btn-small" data-loan-action="reject" data-loan-id="'+escapeHtml(loan.id)+'">Reject / request details</button>';
    }
    const permission=loan.selling_allowed?'Selling permitted · lender approval required':'Selling not permitted';
    const duration=loan.accepted_at?' · Day '+Number(loan.daysOnLoan||1)+' of loan':' · Counter starts after acceptance';
    const cardType=isLender?'loan-record-card--lent':'loan-record-card--borrowed';
    const cardSymbol=isLender?'↗':'↙';
    const cardLabel=isLender?'ITEM LENT':'ITEM BORROWED';
    return '<article class="loan-record-card '+cardType+' '+(loan.overdue?'is-overdue':'')+'"><div class="loan-record-top"><div class="loan-record-title-wrap"><span class="loan-record-symbol" aria-hidden="true">'+cardSymbol+'</span><div><p class="eyebrow">'+cardLabel+' · '+escapeHtml(loan.reference)+'</p><h3>'+escapeHtml(loan.item_name)+'</h3></div></div><span class="loan-status">'+escapeHtml(status)+'</span></div><p class="loan-party-line">'+(isLender?'Borrowed by ':'Lent by ')+escapeHtml(otherParty||'AURORA user')+' <span>· '+escapeHtml(otherRole||'account')+'</span></p><div class="loan-record-facts"><span>Quantity <strong>'+Number(loan.quantity||1)+'</strong></span><span>Value <strong>'+escapeHtml(value)+'</strong></span><span>Due <strong>'+escapeHtml(due)+'</strong></span></div><p class="loan-record-meta">'+escapeHtml(permission)+escapeHtml(duration)+'</p>'+(loan.imei?'<p class="loan-record-meta">IMEI: '+escapeHtml(loan.imei)+'</p>':'')+(loan.serial_number?'<p class="loan-record-meta">Serial: '+escapeHtml(loan.serial_number)+'</p>':'')+(loan.sale_report?'<p class="loan-record-meta">Sale reported: '+escapeHtml(loan.sale_report.saleDate||'')+' · '+escapeHtml(money(loan.sale_report.salePriceKes||0))+'</p>':'')+(loan.return_report?'<p class="loan-record-meta">Return condition: '+escapeHtml(loan.return_report.conditionIn||'Not provided')+'</p>':'')+(loan.last_decision_reason?'<p class="loan-record-meta">Last decision: '+escapeHtml(loan.last_decision_reason)+'</p>':'')+(actions?'<div class="loan-record-actions">'+actions+'</div>':'')+'</article>';
  }
  async function loadLoansWorkspace(){
    const lent=$('loans-lent-list'),borrowed=$('loans-borrowed-list'),message=$('aurora-loans-message');
    if(!lent||!borrowed)return;
    lent.innerHTML='<p class="muted small">Loading outgoing loans…</p>';
    borrowed.innerHTML='<p class="muted small">Loading incoming loans…</p>';
    try{
      const data=await request('/api/v1/loan-items/workspace');
      const loans=Array.isArray(data.loans)?data.loans:[];
      const outgoing=loans.filter(x=>x.isLender===true),incoming=loans.filter(x=>x.isLender!==true);
      $('loans-lent-count').textContent=String(outgoing.length);
      $('loans-borrowed-count').textContent=String(incoming.length);
      lent.innerHTML=outgoing.length?outgoing.map(x=>renderLoanCard(x,true)).join(''):'<p class="loans-empty">You have not lent any items yet.</p>';
      borrowed.innerHTML=incoming.length?incoming.map(x=>renderLoanCard(x,false)).join(''):'<p class="loans-empty">No loan offers or borrowed items yet.</p>';
      if(message)message.textContent=loans.length+' loan record(s) connected to your account.';
    }catch(error){
      lent.innerHTML='<p class="loans-empty">Could not load outgoing loans.</p>';
      borrowed.innerHTML='<p class="loans-empty">Could not load incoming loans.</p>';
      if(message)message.textContent=error.message||'Your loan records could not be loaded.';
    }
  }
  $('aurora-loan-offer-form')?.addEventListener('submit',async e=>{
    e.preventDefault();
    const button=$('aurora-loan-submit'),message=$('aurora-loan-form-message');
    button.disabled=true;button.textContent='Sending offer…';message.textContent='Checking the recipient account and recording the offer…';
    try{
      const payload={borrowerPhone:$('loan-recipient-phone').value.trim(),itemName:$('aurora-loan-item-name').value.trim(),quantity:Number($('aurora-loan-quantity').value),valueKes:Number($('aurora-loan-value').value),expectedReturnDate:$('aurora-loan-due-date').value,imei:$('aurora-loan-imei').value.trim(),serialNumber:$('aurora-loan-serial').value.trim(),conditionOut:$('aurora-loan-condition').value.trim(),sellingAllowed:$('aurora-loan-selling-allowed').checked,ownershipConfirmed:$('aurora-loan-ownership-confirmed').checked};
      const result=await request('/api/v1/loan-items/offers',{method:'POST',body:JSON.stringify(payload)});
      message.textContent='Offer '+result.loan.reference+' sent. The recipient must accept it before the loan-day counter starts.';
      $('aurora-loan-offer-form').reset();$('aurora-loan-quantity').value='1';$('aurora-loan-value').value='0';
      await loadLoansWorkspace();
    }catch(error){message.textContent=error.message||'Could not send the loan offer.';}
    finally{button.disabled=false;button.textContent='Send loan offer';}
  });
  $('loans-home')?.addEventListener('click',async e=>{
    const button=e.target.closest('button[data-loan-action]');if(!button)return;
    const id=button.dataset.loanId,action=button.dataset.loanAction;
    button.disabled=true;
    try{
      if(action==='accept')await request('/api/v1/loan-items/'+encodeURIComponent(id)+'/accept',{method:'PATCH',body:'{}'});
      else if(action==='decline'){
        const reason=window.prompt('Optional reason for declining this offer:')||'';
        await request('/api/v1/loan-items/'+encodeURIComponent(id)+'/decline',{method:'PATCH',body:JSON.stringify({reason})});
      }else if(action==='sale'){
        const price=window.prompt('Enter the actual sale price in KSh:');if(price===null) return;
        const buyer=window.prompt('Buyer name (optional):')||'';
        const receipt=window.prompt('Receipt reference (optional):')||'';
        await request('/api/v1/loan-items/'+encodeURIComponent(id)+'/sale-report',{method:'POST',body:JSON.stringify({salePriceKes:Number(price),saleDate:new Date().toISOString().slice(0,10),buyerName:buyer,receiptReference:receipt})});
      }else if(action==='return'){
        const condition=window.prompt("Describe the item's condition before return:")||'';
        await request('/api/v1/loan-items/'+encodeURIComponent(id)+'/return-request',{method:'POST',body:JSON.stringify({conditionIn:condition})});
      }else if(action==='approve-sale')await request('/api/v1/loan-items/'+encodeURIComponent(id)+'/decision',{method:'PATCH',body:JSON.stringify({action:'approve_sale'})});
      else if(action==='approve-return')await request('/api/v1/loan-items/'+encodeURIComponent(id)+'/decision',{method:'PATCH',body:JSON.stringify({action:'approve_return'})});
      else if(action==='reject'){
        const reason=window.prompt('Reason for rejecting this request (required):');if(!reason)return;
        await request('/api/v1/loan-items/'+encodeURIComponent(id)+'/decision',{method:'PATCH',body:JSON.stringify({action:'reject',reason})});
      }
      await loadLoansWorkspace();
    }catch(error){const message=$('aurora-loans-message');if(message)message.textContent=error.message||'The loan action could not be completed.';}
    finally{button.disabled=false;}
  });

  $('loan-item-form')?.addEventListener('submit',async e=>{e.preventDefault();const btn=$('loan-issue-button'),msg=$('loan-message');btn.disabled=true;btn.textContent='Saving loan note…';msg.textContent='Saving the loan record and sending the customer loan receipt and shop copy…';try{const payload={itemName:$('loan-item-name').value.trim(),borrowerName:$('loan-borrower-name').value.trim(),phone:$('loan-phone').value.trim(),idNumber:$('loan-id').value.trim(),borrowerEmail:$('loan-email').value.trim(),imei:$('loan-imei').value.trim(),serialNumber:$('loan-serial').value.trim(),loanDate:$('loan-date').value,conditionOut:$('loan-condition-out').value.trim(),amountKes:Number($('loan-amount').value),processedBy:$('loan-processed-by').value.trim()};const result=await request('/api/v1/loan-items',{method:'POST',body:JSON.stringify(payload)});const link=document.createElement('a');link.href='data:application/pdf;base64,'+result.pdfBase64;link.download='AURORA-'+result.item.reference+'.pdf';link.click();msg.textContent='Professional loan receipt created. Customer email: '+(result.customerDelivery.email.sent?'sent':result.customerDelivery.email.reason||'not sent')+'; customer WhatsApp: '+(result.customerDelivery.whatsapp.sent?'sent':result.customerDelivery.whatsapp.reason||'not sent')+'. Shop email: '+(result.ownerDelivery.email.sent?'sent':result.ownerDelivery.email.reason||'not sent')+'; shop WhatsApp: '+(result.ownerDelivery.whatsapp.sent?'sent':result.ownerDelivery.whatsapp.reason||'not sent')+'.';$('loan-item-form').reset();}catch(err){msg.textContent=err.message||'Could not issue loan note.';}finally{btn.disabled=false;btn.textContent='LOAN';}});
  $('shop-product-search-form')?.addEventListener('submit',async e=>{
    e.preventDefault();
    const query=$('shop-product-search').value.trim(),results=$('shop-product-results');
    if(query.length<2){results.classList.remove('hidden');results.innerHTML='<p class="empty">Enter at least two letters to search for a product.</p>';return;}
    results.classList.remove('hidden');results.innerHTML='<p class="empty">Searching shops…</p>';
    try{
      const data=await request('/api/v1/products/directory/search?q='+encodeURIComponent(query));
      const products=data.products||[];
      if(!products.length){results.innerHTML='<p class="empty">No shop has listed “'+escapeHtml(query)+'” yet. Try another product name.</p>';return;}
      results.innerHTML='<h2>Shops with this product</h2>'+products.map(p=>{
        const phone=String(p.shopPhone||'').trim();
        const tel=phone.replace(/[^0-9+]/g,'');
        return '<article class="shop-product-result-card"><div class="shop-product-result-top"><strong>'+escapeHtml(p.name)+'</strong><b>'+money(p.priceKes)+'</b></div>'+
          '<p class="shop-result-business">'+escapeHtml(p.businessName||'Registered shop')+(p.storeName?' · '+escapeHtml(p.storeName):'')+'</p>'+
          (p.storeLocation?'<p class="shop-result-location">'+escapeHtml(p.storeLocation)+'</p>':'')+
          '<div class="shop-result-contact"><span>Shop number: <strong>'+escapeHtml(phone||'Not registered')+'</strong></span>'+
          (tel?'<a class="shop-enquiry-link" href="tel:'+escapeHtml(tel)+'">Enquire</a>':'')+'</div></article>';
      }).join('');
    }catch(err){results.innerHTML='<p class="empty">'+escapeHtml(err.message||'Product search failed. Please try again.')+'</p>';}
  });


  function renderRepairStageRow(x,mode){
    const labels={received:'Received',diagnosing:'Diagnosing',in_repair:'In repair',ready:'Ready for collection',collected:'Collected',cancelled:'Cancelled'};
    const status=labels[x.status]||x.status||'Received';let tools='';
    if(mode==='ready'){
      tools='<button type="button" class="btn btn-light btn-small" data-repair-proceed-id="'+Number(x.id)+'">Proceed to issue goods →</button>';
    }else if(mode==='service'){
      tools='<select aria-label="Update repair status" data-repair-status-id="'+Number(x.id)+'" data-previous-status="'+escapeHtml(x.status)+'"><option value="received" '+(x.status==='received'?'selected':'')+'>Received</option><option value="diagnosing" '+(x.status==='diagnosing'?'selected':'')+'>Diagnosing</option><option value="in_repair" '+(x.status==='in_repair'?'selected':'')+'>In repair</option><option value="ready">Mark ready for collection</option><option value="cancelled" '+(x.status==='cancelled'?'selected':'')+'>Cancelled</option></select>'+
        '<label class="repair-inline-field">Repair charge (KSh)<input type="number" min="0" max="100000000" step="1" value="'+Number(x.repairCostKes||0)+'" data-repair-charge-id="'+Number(x.id)+'" inputmode="numeric"></label>'+
        '<textarea rows="2" maxlength="2000" aria-label="Technician diagnosis" data-repair-detected-id="'+Number(x.id)+'" placeholder="Technician diagnosis / work performed">'+escapeHtml(x.detected||'')+'</textarea><button type="button" class="btn btn-light btn-small" data-repair-detected-save="'+Number(x.id)+'">Save repair notes &amp; charge</button>';
    }else if(mode==='issue-ready'){
      tools='<label class="repair-inline-field">Amount received (KSh)<input type="number" min="1" max="100000000" step="1" value="'+(Number(x.repairCostKes||0)||'')+'" data-repair-amount-id="'+Number(x.id)+'" inputmode="numeric" required></label>'+
        '<label class="repair-inline-field">Payment method<select data-repair-method-id="'+Number(x.id)+'"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option><option value="card">Card</option></select></label>'+
        '<label class="repair-inline-field repair-mpesa-reference" data-repair-mpesa-wrap="'+Number(x.id)+'" hidden>M-Pesa transaction code<input type="text" maxlength="16" data-repair-reference-id="'+Number(x.id)+'" placeholder="e.g. QAB12CDE34" autocapitalize="characters"></label>'+
        '<small class="repair-payment-hint">Confirm full payment before handing over the item. For M-Pesa, verify the transaction code against the customer payment message.</small>'+
        '<button type="button" class="btn full" data-repair-collect-id="'+Number(x.id)+'">Issue goods &amp; create payment receipt</button>';
    }else if(mode==='issue'){
      tools='<strong class="repair-payment-receipt-no">Receipt: '+escapeHtml(x.paymentReceiptNo||'—')+'</strong><strong>KSh '+Number(x.paymentTotalKes||0).toLocaleString('en-KE')+'</strong><small>Paid by '+escapeHtml(String(x.paymentMethod||'').toUpperCase())+(x.paymentReference?' · '+escapeHtml(x.paymentReference):'')+'</small><button type="button" class="btn btn-light btn-small" data-customer-repair-pdf="'+escapeHtml(x.reference||'')+'">Open payment receipt PDF</button>';
    }
    return '<article class="repair-record-row repair-record-row--'+mode+'"><div class="repair-record-main"><div class="repair-record-card-head"><strong>'+escapeHtml(x.itemName)+'</strong><span class="repair-status repair-status-'+escapeHtml(x.status)+'">'+escapeHtml(status)+'</span></div><small>Reference: '+escapeHtml(x.reference||'—')+' · Item ID: '+escapeHtml(x.itemIdentifier||'—')+'</small><small>Customer: '+escapeHtml(x.customerName)+' · '+escapeHtml(x.customerPhone||'—')+'</small><small>Customer ID: '+escapeHtml(x.customerId||'—')+(x.customerEmail?' · '+escapeHtml(x.customerEmail):'')+'</small><small>Condition: '+escapeHtml(x.condition||'—')+' · Accessories: '+escapeHtml(x.accessories||'—')+'</small><small>Problem: '+escapeHtml(x.problem||'—')+'</small>'+(x.detected?'<small>Diagnosis / work: '+escapeHtml(x.detected)+'</small>':'')+'<small>Received: '+escapeHtml(x.receivedDate?new Date(x.receivedDate).toLocaleDateString():'—')+' · Expected: '+escapeHtml(x.expectedPickDate?new Date(x.expectedPickDate).toLocaleDateString():'—')+'</small></div><div class="repair-record-tools">'+tools+'</div></article>';
  }
  async function loadShopRepairs(){
    const ready=$('repair-ready-list'),service=$('repair-service-list'),issueReady=$('repair-issue-ready-list'),collected=$('repair-collected-list');
    if(!ready||!service||!issueReady||!collected)return;
    [ready,service,issueReady,collected].forEach(el=>el.innerHTML='<p class="muted small">Loading repair records…</p>');
    try{
      const data=await request('/api/v1/repairs'),rows=Array.isArray(data.repairs)?data.repairs:[];
      const readyRows=rows.filter(x=>x.status==='ready'),serviceRows=rows.filter(x=>['received','diagnosing','in_repair'].includes(x.status)),collectedRows=rows.filter(x=>x.status==='collected');
      ready.innerHTML=readyRows.length?readyRows.map(x=>renderRepairStageRow(x,'ready')).join(''):'<p class="repair-stage-empty">No goods are currently waiting for collection.</p>';
      service.innerHTML=serviceRows.length?serviceRows.map(x=>renderRepairStageRow(x,'service')).join(''):'<p class="repair-stage-empty">No active repairs. Newly received goods will appear here.</p>';
      issueReady.innerHTML=readyRows.length?readyRows.map(x=>renderRepairStageRow(x,'issue-ready')).join(''):'<p class="repair-stage-empty">No ready goods are awaiting customer handover.</p>';
      collected.innerHTML=collectedRows.length?collectedRows.map(x=>renderRepairStageRow(x,'issue')).join(''):'<p class="repair-stage-empty">No goods have been handed back to customers yet.</p>';
      const msg=$('repair-records-message');if(msg)msg.textContent=rows.length+' repair record(s) across all stages.';
    }catch(error){[ready,service,issueReady,collected].forEach(el=>el.innerHTML='<p class="error">'+escapeHtml(error.message||'Could not load repair records.')+'</p>');}
  }
  function setRepairStage(stage){
    if(!['receive','ready','service','issue'].includes(stage))stage='receive';
    document.querySelectorAll('#repair-stage-tabs [data-repair-stage]').forEach(button=>{
      const active=button.dataset.repairStage===stage;
      button.classList.toggle('is-active',active);button.setAttribute('aria-selected',String(active));
      button.tabIndex=active?0:-1;
    });
    document.querySelectorAll('#repair-stage-panels [data-repair-panel]').forEach(panel=>{
      const active=panel.dataset.repairPanel===stage;
      panel.classList.toggle('is-active',active);panel.hidden=!active;
    });
  }
  $('repair-stage-tabs')?.addEventListener('click',event=>{
    const button=event.target.closest('[data-repair-stage]');if(!button)return;
    setRepairStage(button.dataset.repairStage);
    if(button.dataset.repairStage!=='receive')void loadShopRepairs();
  });
    const repairForm=$('shop-repair-form');
  const repairToday=new Date();const repairTodayValue=repairToday.getFullYear()+'-'+String(repairToday.getMonth()+1).padStart(2,'0')+'-'+String(repairToday.getDate()).padStart(2,'0');
  if($('repair-received-date'))$('repair-received-date').value=repairTodayValue;
  if($('repair-pick-date'))$('repair-pick-date').min=repairTodayValue;
  repairForm?.addEventListener('submit',async e=>{
    e.preventDefault();const button=$('repair-submit'),message=$('repair-message');
    const receivedDate=$('repair-received-date').value,expectedPickDate=$('repair-pick-date').value;
    if(expectedPickDate<receivedDate){message.textContent='Expected pick-up date cannot be earlier than the date received.';return;}
    button.disabled=true;message.textContent='Saving repair record…';
    try{
      const saved=await request('/api/v1/repairs',{method:'POST',body:JSON.stringify({
        itemName:$('repair-item-name').value.trim(),itemIdentifier:$('repair-item-identifier').value.trim(),
        customerName:$('repair-customer-name').value.trim(),customerId:$('repair-customer-id').value.trim(),customerPhone:$('repair-customer-phone').value.trim(),customerEmail:$('repair-customer-email').value.trim(),
        condition:$('repair-condition').value.trim(),accessories:$('repair-accessories').value.trim(),problem:$('repair-problem').value.trim(),
        detected:$('repair-detected').value.trim(),receivedDate,expectedPickDate
      })});
      if(saved.pdfBase64){const link=document.createElement('a');link.href='data:application/pdf;base64,'+saved.pdfBase64;link.download=(saved.repair?.reference||'AURORA-repair-intake')+'.pdf';link.click();}
      const delivery=saved.ownerDelivery||{};const delivered=(x)=>x?.sent?'sent':(x?.reason||'not configured');
      message.textContent='Repair '+(saved.repair?.reference||'record')+' saved. Intake PDF downloaded. Owner alerts — SMS: '+delivered(delivery.sms)+'; email: '+delivered(delivery.email)+'; WhatsApp: '+delivered(delivery.whatsapp)+'.';
      repairForm.reset();$('repair-received-date').value=repairTodayValue;$('repair-pick-date').min=repairTodayValue;
      await loadShopRepairs();
    }catch(error){message.textContent=error.message||'Could not save the repair record.';}
    finally{button.disabled=false;}
  });
  $('repair-stage-panels')?.addEventListener('click',async e=>{
    const proceed=e.target.closest('[data-repair-proceed-id]');if(proceed){setRepairStage('issue');return;}
    const collect=e.target.closest('[data-repair-collect-id]');
    if(collect){
      const id=collect.dataset.repairCollectId,panel=$('repair-stage-panels');
      const amount=panel.querySelector('[data-repair-amount-id="'+id+'"]'),method=panel.querySelector('[data-repair-method-id="'+id+'"]'),reference=panel.querySelector('[data-repair-reference-id="'+id+'"]');
      collect.disabled=true;collect.textContent='Issuing payment receipt…';
      try{
        const result=await request('/api/v1/repairs/'+encodeURIComponent(id)+'/collect',{method:'POST',body:JSON.stringify({amountKes:Number(amount?.value),paymentMethod:method?.value,paymentReference:reference?.value||''})});
        const receipt=result.paymentReceipt||{};
        showNotice('Goods issued. SWASS payment receipt '+(receipt.receiptNo||'')+' created for KSh '+Number(receipt.totalKes||0).toLocaleString('en-KE')+'. Customer email: '+(receipt.emailDelivery?.sent?'sent':receipt.emailDelivery?.message||'not sent')+'. WhatsApp: '+(receipt.whatsappDelivery?.sent?'sent':receipt.whatsappDelivery?.message||'not sent')+'.');
        if(receipt.verificationUrl)window.open(receipt.verificationUrl,'_blank','noopener');await loadShopRepairs();
      }catch(error){showNotice(error.message||'Could not issue the payment receipt.',true);collect.disabled=false;collect.textContent='Issue goods & create payment receipt';}
      return;
    }
    const shopPdf=e.target.closest('[data-shop-repair-receipt-pdf]');if(shopPdf){const receiptId=shopPdf.dataset.shopRepairReceiptPdf;if(receiptId&&receiptId!=='0')openReceiptPdf(receiptId);return;}
    const pdf=e.target.closest('[data-customer-repair-pdf]');if(pdf&&state.role!=='customer'){
      const reference=pdf.dataset.customerRepairPdf;pdf.disabled=true;const tab=window.open('about:blank','_blank');
      try{const response=await fetch(API+'/api/v1/repairs/mine/'+encodeURIComponent(reference)+'/receipt.pdf',{headers:{Authorization:'Bearer '+state.token},cache:'no-store'});if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.message||'Could not open payment receipt.');}const blob=await response.blob();if(tab)tab.location.href=URL.createObjectURL(blob);else showNotice('Allow pop-ups to open the receipt PDF.',true);}
      catch(error){tab?.close();showNotice(error.message||'Could not open payment receipt.',true);}finally{pdf.disabled=false;}
      return;
    }
    const button=e.target.closest('[data-repair-detected-save]');if(!button)return;
    const id=button.dataset.repairDetectedSave,panel=$('repair-stage-panels'),field=panel.querySelector('[data-repair-detected-id="'+id+'"]'),charge=panel.querySelector('[data-repair-charge-id="'+id+'"]');
    button.disabled=true;
    try{await request('/api/v1/repairs/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({detected:field?.value||'',repairCostKes:Number(charge?.value||0)})});showNotice('Technician notes and repair charge saved.');await loadShopRepairs();}
    catch(error){showNotice(error.message||'Could not save the repair details.',true);}finally{button.disabled=false;}
  });
  $('repair-stage-panels')?.addEventListener('change',async e=>{
    const method=e.target.closest('[data-repair-method-id]');
    if(method){const id=method.dataset.repairMethodId,wrap=$('repair-stage-panels').querySelector('[data-repair-mpesa-wrap="'+id+'"]');if(wrap)wrap.hidden=method.value!=='mpesa';return;}
    const select=e.target.closest('[data-repair-status-id]');if(!select)return;
    const id=select.dataset.repairStatusId,previous=select.dataset.previousStatus||'received';select.disabled=true;
    try{const result=await request('/api/v1/repairs/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({status:select.value})});select.dataset.previousStatus=select.value;
      if(select.value==='ready'){const d=result.ownerDelivery||{},sent=x=>x?.sent?'sent':(x?.reason||'not configured');showNotice('Repair marked ready. Owner email: '+sent(d.email)+'; owner WhatsApp: '+sent(d.whatsapp)+'. Customer email: '+sent(result.customerDelivery?.email)+'; customer WhatsApp: '+sent(result.customerDelivery?.whatsapp)+'.');}
      await loadShopRepairs();
    }catch(error){select.value=previous;showNotice(error.message||'Could not update repair status.',true);}finally{select.disabled=false;}
  });
  $('customer-repairs-list')?.addEventListener('click',async e=>{
    const pdf=e.target.closest('[data-customer-repair-pdf]');if(!pdf)return;
    const reference=pdf.dataset.customerRepairPdf;pdf.disabled=true;const tab=window.open('about:blank','_blank');
    try{const response=await fetch(API+'/api/v1/repairs/mine/'+encodeURIComponent(reference)+'/receipt.pdf',{headers:{Authorization:'Bearer '+state.token},cache:'no-store'});if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.message||'Could not open payment receipt.');}const blob=await response.blob();if(tab)tab.location.href=URL.createObjectURL(blob);else showNotice('Allow pop-ups to open the receipt PDF.',true);}
    catch(error){tab?.close();showNotice(error.message||'Could not open payment receipt.',true);}finally{pdf.disabled=false;}
  });
  $('repair-refresh')?.addEventListener('click',()=>void loadShopRepairs());
  $('shop-goods-on-repair-card')?.addEventListener('toggle',event=>{if(event.currentTarget.open)void loadShopRepairs();});
  function setShopTab(tab){
    if(!['products','repairs','profile'].includes(tab))tab='products';
    const shop=$('shop-home');
    // Control every direct Shop child explicitly. The old global CSS contains
    // legacy display rules that can override .hidden and leave Profile cards
    // visible below Products or Goods on Repair.
    const visibility=[
      ['#shop-register-product-card','products','owner'],
      ['#shop-find-products-card','products',null],
      ['#shop-stock-manager-card','products',null],
      ['#shop-home > .loan-items-card','products','owner'],
      ['#shop-goods-on-repair-card','repairs',null],
      ['#shop-home > .shop-business-details-card','profile',null],
      ['#shop-home > #owner-staff-area','profile','owner'],
      ['#shop-home > .profile-account-summary','profile',null]
    ];
    // Product-only introduction and action cards are a separate page panel.
    // Hiding these with the other panels prevents them remaining above Repairs/Profile.
    visibility.forEach(([selector,ownerTab,requiredRole])=>{
      const el=shop?.querySelector(selector);
      if(!el)return;
      const visible=tab===ownerTab&&(!requiredRole||state.role===requiredRole);
      el.classList.toggle('hidden',!visible);
      el.toggleAttribute('hidden',!visible);
      // Force the selected Shop section to render even when legacy details/.hidden
      // rules are still present in cached stylesheets on mobile or desktop.
      el.style.setProperty('display',visible?'block':'none','important');
      el.setAttribute('aria-hidden',String(!visible));
    });
    // Close inactive disclosures so returning to a section starts cleanly.
    if(tab!=='products'){
      ['shop-register-product-card','shop-find-products-card','shop-stock-manager-card'].forEach(id=>{const el=$(id);if(el)el.open=false;});
    }
    if(tab!=='repairs'){
      const repairs=shop?.querySelector('#shop-goods-on-repair-card');
      if(repairs)repairs.open=false;
    }
    const businessCard=shop?.querySelector(':scope > .shop-business-details-card');
    // Keep Shop Details collapsed until the user taps its card.
    shop?.querySelectorAll(':scope > [data-shop-tab-panel]').forEach(el=>{
      const visible=el.dataset.shopTabPanel===tab;
      el.classList.toggle('hidden',!visible);el.toggleAttribute('hidden',!visible);
      el.style.setProperty('display',visible?'':'none','important');
    });
    document.querySelectorAll('#shop-home [data-shop-tab]').forEach(b=>{
      b.classList.toggle('active',b.dataset.shopTab===tab);
      b.setAttribute('aria-selected',String(b.dataset.shopTab===tab));
    });
    if(tab==='profile'){void loadBusinessProfile().catch(e=>showNotice('Shop profile could not be loaded. '+(e.message||''),true));const staffCard=shop?.querySelector('#owner-staff-area');const ownerCanInvite=state.role==='owner';if(staffCard){staffCard.classList.toggle('hidden',!ownerCanInvite);staffCard.toggleAttribute('hidden',!ownerCanInvite);staffCard.style.setProperty('display',ownerCanInvite?'':'none','important');}if(ownerCanInvite)void loadStaffInvitations();}
    // Selecting Goods on Repair should open the workspace immediately. It was
    // previously only made visible as a collapsed <details> card, which made
    // the feature appear empty until users tapped a second time.
    const repairsCard=shop?.querySelector('#shop-goods-on-repair-card');
    if(repairsCard)repairsCard.open=tab==='repairs';
  }
  document.querySelectorAll('[data-shop-tab]').forEach(b=>b.addEventListener('click',()=>setShopTab(b.dataset.shopTab)));
  let lostAlarmAudio=null;
  function stopLostAlarm(){if(lostAlarmAudio){try{lostAlarmAudio.close();}catch{}lostAlarmAudio=null;}$('lost-item-alarm-ack')?.classList.add('hidden');$('lost-item-check-result')?.classList.remove('lost-match-alert');document.body.classList.remove('aurora-lost-alarm');$('aurora-lost-alarm-banner')?.remove();}
  function ringLostAlarm(details='This identifier is recorded as lost. Stop the transaction and verify ownership.'){document.body.classList.add('aurora-lost-alarm');let banner=$('aurora-lost-alarm-banner');if(!banner){banner=document.createElement('div');banner.id='aurora-lost-alarm-banner';banner.className='aurora-lost-alarm-banner';document.body.appendChild(banner);}banner.innerHTML='<div><strong>⚠ AURORA RED ALERT — STOP THE TRANSACTION</strong><p>'+escapeHtml(details)+'</p></div><button type="button">Acknowledge</button>';banner.querySelector('button')?.addEventListener('click',stopLostAlarm);if(lostAlarmAudio){try{lostAlarmAudio.close();}catch{}lostAlarmAudio=null;}$('lost-item-alarm-ack')?.classList.remove('hidden');const AudioCtx=window.AudioContext||window.webkitAudioContext;if(AudioCtx){try{lostAlarmAudio=new AudioCtx();let count=0;const beep=()=>{if(!lostAlarmAudio||count++>=8)return;const osc=lostAlarmAudio.createOscillator(),gain=lostAlarmAudio.createGain();osc.type='sawtooth';osc.frequency.value=880;gain.gain.value=.12;osc.connect(gain);gain.connect(lostAlarmAudio.destination);osc.start();osc.stop(lostAlarmAudio.currentTime+.24);setTimeout(beep,420);};void lostAlarmAudio.resume().then(beep);}catch{}}if('Notification'in window){const notify=()=>{if(Notification.permission==='granted')new Notification('AURORA LOST ITEM ALERT',{body:details.slice(0,220)});};if(Notification.permission==='granted')notify();else if(Notification.permission==='default')void Notification.requestPermission().then(p=>{if(p==='granted')notify();});}}
  $('lost-item-alarm-ack')?.addEventListener('click',stopLostAlarm);
  function lostSaleDetailsText(x){return x.saleReceiptNo?(' Original sale: receipt '+x.saleReceiptNo+' · '+(x.saleDate?new Date(x.saleDate).toLocaleString():'date unavailable')+'. Seller: '+(x.sellerName||'not recorded')+' · '+(x.sellerPhone||'phone unavailable')+'. Sold by shop: '+(x.saleBusiness||'not available')+' · '+(x.saleBranch||'branch unavailable')+' · '+(x.saleLocation||'location unavailable')+'.'): ' No matching original sale receipt with this IMEI/serial was found.';}
  function lostSaleDetailsHtml(x){return x.saleReceiptNo?'<p><b>Original sale receipt:</b> '+escapeHtml(x.saleReceiptNo)+' · '+escapeHtml(x.saleDate?new Date(x.saleDate).toLocaleString():'Date unavailable')+'</p><p><b>Seller:</b> '+escapeHtml(x.sellerName||'Not recorded')+' · '+escapeHtml(x.sellerPhone||'Phone unavailable')+'</p><p><b>Shop that sold it:</b> '+escapeHtml(x.saleBusiness||'Not available')+' · '+escapeHtml(x.saleBranch||'Branch unavailable')+' · '+escapeHtml(x.saleLocation||'Location unavailable')+'</p>':'<p><b>Original sale:</b> No matching receipt with this IMEI/serial was found.</p>';}

  async function checkLostIdentifier(value){const normalized=String(value||'').trim();if(normalized.replace(/[^A-Za-z0-9]/g,'').length<6)return null;try{const data=await request('/api/v1/lost-items/check?identifier='+encodeURIComponent(normalized)+'&presenterName='+encodeURIComponent($('lost-item-presenter-name')?.value.trim()||'')+'&presenterPhone='+encodeURIComponent($('lost-item-presenter-phone')?.value.trim()||''));if(data.match){const x=data.item,message='AURORA RED ALERT: '+[x.itemName,x.brand,x.model,x.colour,x.description].filter(Boolean).join(' · ')+' ('+x.itemCode+') is recorded as LOST. Person presenting item: '+(x.presentedByName||'not supplied')+' · '+(x.presentedByPhone||'phone unavailable')+'. Registered by: '+(x.registeredByName||'not available')+' · '+(x.registeredByPhone||'phone unavailable')+'. Registered shop: '+(x.registeredShop||'not available')+' · '+(x.registeredBranch||'branch not supplied')+'. Shop location: '+(x.registeredLocation||'not supplied')+'. Last AURORA account to check this identifier: '+(x.lastSearchedByName||'not available')+' · '+(x.lastSearchedByPhone||'phone unavailable')+'. The presenter details are supplied at the check desk and should be verified. The last AURORA account check is not proof of possession. OB: '+(x.obNumber||'not supplied')+'.'+lostSaleDetailsText(x)+' Stop the sale and verify ownership.';showNotice(message,true);ringLostAlarm(message);const result=$('lost-item-check-result');if(result){result.classList.remove('hidden');result.classList.add('lost-match-alert');result.textContent=message;}return data;}return data;}catch(error){showNotice('AURORA could not verify this IMEI. Do not proceed until the lost-item check works.',true);return {error:true};}}
  ['sh-imei1','sh-imei2','sh-serial'].forEach(id=>$(id)?.addEventListener('blur',e=>{void checkLostIdentifier(e.target.value);}));
  $('cart-list')?.addEventListener('focusout',e=>{const field=e.target.closest('[data-serial-index]');if(field)void checkLostIdentifier(field.value);});

  $('lost-goods-cards')?.addEventListener('click',e=>{const card=e.target.closest('[data-lost-section]');if(!card)return;const section=card.dataset.lostSection;document.querySelectorAll('[data-lost-panel]').forEach(panel=>panel.classList.toggle('hidden',section==='active'?panel.dataset.lostPanel!=='found':panel.dataset.lostPanel!==section));if(section==='register')$('lost-item-register').open=true;const target=section==='register'?'lost-item-register':(section==='found'||section==='active')?'lost-active-items-section':'lost-item-checker';$(target)?.scrollIntoView({behavior:'smooth',block:'start'});});
  $('lost-item-check-form')?.addEventListener('submit',async e=>{e.preventDefault();const value=$('lost-item-check-value').value.trim(),result=$('lost-item-check-result'),button=e.currentTarget.querySelector('button[type="submit"]'),presenterName=$('lost-item-presenter-name').value.trim(),presenterPhone=$('lost-item-presenter-phone').value.trim();button.disabled=true;stopLostAlarm();result.classList.remove('hidden');result.textContent='Checking AURORA lost-item records…';try{const data=await request('/api/v1/lost-items/check?identifier='+encodeURIComponent(value)+'&presenterName='+encodeURIComponent(presenterName)+'&presenterPhone='+encodeURIComponent(presenterPhone));if(data.match){const x=data.item;const alertText='AURORA RED ALERT — '+[x.itemName,x.brand,x.model,x.colour].filter(Boolean).join(' · ')+' is registered as LOST. Person presenting item: '+(x.presentedByName||presenterName||'Not supplied')+' ('+(x.presentedByPhone||presenterPhone||'phone unavailable')+'). Registered by: '+(x.registeredByName||'Not available')+' ('+(x.registeredByPhone||'phone unavailable')+'). Registered shop: '+(x.registeredShop||'Not available')+' / '+(x.registeredBranch||'branch not supplied')+'. Location: '+(x.registeredLocation||'not supplied')+'. Last AURORA account to check: '+(x.lastSearchedByName||'Not available')+' ('+(x.lastSearchedByPhone||'phone unavailable')+'). This is a last-check record, not proof of possession. OB: '+(x.obNumber||'not supplied')+'.'+lostSaleDetailsText(x);result.innerHTML='<strong>⚠ LOST ITEM MATCH — DO NOT BUY OR SELL</strong><p><b>Product:</b> '+escapeHtml([x.itemName,x.brand,x.model,x.colour].filter(Boolean).join(' · '))+'</p><p><b>Specifications:</b> '+escapeHtml(x.description||'Not supplied')+'</p><p><b>AURORA reference:</b> '+escapeHtml(x.itemCode)+' · <b>OB number:</b> '+escapeHtml(x.obNumber||'Not supplied')+'</p><p><b>Date lost:</b> '+escapeHtml(x.lostAt?new Date(x.lostAt).toLocaleDateString():'Not recorded')+'</p><p><b>Person presenting the item:</b> '+escapeHtml(x.presentedByName||presenterName||'Not supplied')+' · '+escapeHtml(x.presentedByPhone||presenterPhone||'Phone unavailable')+'</p><p><b>Registered by:</b> '+escapeHtml(x.registeredByName||'Not available')+' · '+escapeHtml(x.registeredByPhone||'Phone unavailable')+'</p><p><b>Registered shop:</b> '+escapeHtml(x.registeredShop||'Not available')+' · '+escapeHtml(x.registeredBranch||'Branch not supplied')+'</p><p><b>Shop location:</b> '+escapeHtml(x.registeredLocation||'Not supplied')+'</p><p><b>Last AURORA account to check:</b> '+escapeHtml(x.lastSearchedByName||'Not available')+' · '+escapeHtml(x.lastSearchedByPhone||'Phone unavailable')+'</p><p><b>Last checked:</b> '+escapeHtml(x.lastSearchedAt?new Date(x.lastSearchedAt).toLocaleString():'Not recorded')+'</p><p>This last-check record does not prove who currently possesses the item. Stop the transaction and verify ownership with the authorities.</p>'+lostSaleDetailsHtml(x);result.classList.add('lost-match-alert');ringLostAlarm(alertText);}else{result.textContent='No matching lost record was found in AURORA at this time. This is not proof of ownership.';}}catch(err){result.textContent=err.message||'The lost-item check failed. Do not proceed until the identifier can be checked.';result.classList.add('lost-match-alert');}finally{button.disabled=false;}});
  async function loadLostItems(){
    const target=$('lost-items-list');if(!target||!['owner','manager','freelancer'].includes(state.role))return;
    target.innerHTML='<p class="muted small">Loading registered items…</p>';
    try{const data=await request('/api/v1/lost-items');const rows=data.items||[];
      target.innerHTML=rows.length?rows.map(x=>'<article class="lost-item-row"><div><strong>'+escapeHtml(x.itemName)+'</strong><small>'+escapeHtml([x.brand,x.model,x.colour].filter(Boolean).join(' · '))+'</small><small>ID: '+escapeHtml(x.itemCode)+' · '+escapeHtml(x.status.toUpperCase())+'</small><small>Date lost: '+escapeHtml(x.lostAt?new Date(x.lostAt).toLocaleDateString():'—')+' · OB: '+escapeHtml(x.obNumber||'—')+'</small><small>IMEI: '+escapeHtml(x.imei1||'—')+' · Serial: '+escapeHtml(x.serialNumber||'—')+'</small><small>Found reports: '+Number(x.reportCount||0)+'</small><div class="lost-item-report-details hidden"></div></div><div class="lost-item-actions"><button type="button" class="btn btn-light btn-small" data-lost-reports="'+escapeHtml(x.id)+'">View reports</button><button type="button" class="btn btn-light btn-small" data-lost-status="lost" data-lost-id="'+escapeHtml(x.id)+'">Mark lost</button><button type="button" class="btn btn-light btn-small" data-lost-status="found" data-lost-id="'+escapeHtml(x.id)+'">Mark as Found</button></div></article>').join(''):'<p class="muted small">No items registered yet. Start by registering a phone or other valuable item above.</p>';
    }catch(e){target.innerHTML='<p class="error">'+escapeHtml(e.message||'Could not load lost item records.')+'</p>';}
  }
  $('lost-item-form')?.addEventListener('submit',async e=>{
    e.preventDefault();const btn=$('lost-item-save'),msg=$('lost-item-message'),qr=$('lost-item-qr');btn.disabled=true;msg.textContent='Checking identifiers and registering item…';qr.classList.add('hidden');
    try{const payload={itemName:$('lost-item-name').value.trim(),brand:$('lost-item-brand').value.trim(),model:$('lost-item-model').value.trim(),colour:$('lost-item-colour').value.trim(),imei1:$('lost-item-imei1').value.trim(),imei2:$('lost-item-imei2').value.trim(),serialNumber:$('lost-item-serial').value.trim(),purchaseDate:$('lost-item-purchase-date').value||null,lostDate:$('lost-item-date-lost').value,obNumber:$('lost-item-ob-number').value.trim(),receiptReference:$('lost-item-receipt').value.trim(),description:$('lost-item-description').value.trim()};
      const data=await request('/api/v1/lost-items',{method:'POST',body:JSON.stringify(payload)});
      qr.innerHTML='<div><strong>Item registered: '+escapeHtml(data.item.itemCode)+'</strong><p class="muted small">Print or save this QR label. Any ordinary QR scanner can open the AURORA report page.</p><img src="'+data.qrDataUrl+'" alt="AURORA item QR code"><p><a href="'+escapeHtml(data.publicUrl)+'" target="_blank" rel="noopener">Open public QR page</a></p><button type="button" class="btn btn-light btn-small" id="lost-item-print-qr">Print QR label</button></div>';
      qr.classList.remove('hidden');msg.textContent=data.message;
      if(data.duplicates?.length)msg.textContent+=' Possible matches: '+data.duplicates.map(d=>d.itemCode+' ('+d.status+')').join(', ')+'. Check ownership and records; a match is not proof of theft.';
      $('lost-item-form').reset();await loadLostItems();
      $('lost-item-print-qr')?.addEventListener('click',()=>{const w=window.open('','_blank');if(!w)return;w.document.write('<html><head><title>AURORA QR label</title></head><body style="font-family:Arial;text-align:center;padding:24px"><h2>AURORA ITEM ID</h2><h3>'+escapeHtml(data.item.itemCode)+'</h3><img style="width:280px" src="'+data.qrDataUrl+'"><p>Scan to report found</p></body></html>');w.document.close();w.print();});
    }catch(err){msg.textContent=err.message||'Could not register this item.';}finally{btn.disabled=false;}
  });
  $('lost-items-refresh')?.addEventListener('click',loadLostItems);
  $('lost-items-list')?.addEventListener('click',async e=>{
    const reportButton=e.target.closest('[data-lost-reports]');
    if(reportButton){const row=reportButton.closest('.lost-item-row'),panel=row?.querySelector('.lost-item-report-details');if(!panel)return;if(!panel.classList.contains('hidden')){panel.classList.add('hidden');return;}panel.classList.remove('hidden');panel.innerHTML='<small>Loading scan reports…</small>';try{const data=await request('/api/v1/lost-items/'+encodeURIComponent(reportButton.dataset.lostReports)+'/reports');const reports=data.reports||[];panel.innerHTML=reports.length?reports.map(r=>'<p><strong>'+escapeHtml(r.reporterName||'Finder')+'</strong> · '+escapeHtml(r.reporterPhone)+'<br>'+escapeHtml(r.locationLabel||'Location not provided')+' · '+escapeHtml(new Date(r.createdAt).toLocaleString())+(r.details?'<br>'+escapeHtml(r.details):'')+(r.latitude!=null&&r.longitude!=null?'<br><a target="_blank" rel="noopener" href="https://www.google.com/maps?q='+encodeURIComponent(r.latitude+','+r.longitude)+'">View shared scan location</a>':'')+'</p>').join(''):'<small>No one has reported this item found yet.</small>';}catch(err){panel.innerHTML='<small>'+escapeHtml(err.message||'Could not load reports.')+'</small>';}return;}
    const b=e.target.closest('[data-lost-status]');if(!b)return;b.disabled=true;try{await request('/api/v1/lost-items/'+encodeURIComponent(b.dataset.lostId)+'/status',{method:'PATCH',body:JSON.stringify({status:b.dataset.lostStatus})});await loadLostItems();}catch(err){window.alert(err.message||'Could not update item status.');b.disabled=false;}
  });
  async function openPublicLostItem(){
    const code=new URLSearchParams(location.search).get('lostItem');if(!code)return;
    ['login-view','workspace-nav','shop-home','owner-dashboard-view','pos-view','receipts-home','owner-home'].forEach(id=>$(id)?.classList.add('hidden'));
    $('public-lost-item-view')?.classList.remove('hidden');document.body.classList.remove('workspace-active');
    const details=$('public-lost-item-details'),form=$('public-lost-found-form');details.innerHTML='<p class="muted">Loading secure item details…</p>';
    try{const data=await fetch(API+'/api/v1/public/lost-items/'+encodeURIComponent(code),{cache:'no-store'}).then(async r=>{const v=await r.json();if(!r.ok)throw new Error(v.message||'Item not found');return v;});
      const x=data.item;const isLost=x.status==='lost';document.body.classList.toggle('aurora-public-lost',isLost);details.innerHTML='<div class="'+(isLost?'public-lost-status':'public-item-status')+'">'+(isLost?'⚠ THIS ITEM IS REPORTED LOST':'ITEM STATUS: '+escapeHtml(x.status.toUpperCase()))+'</div><h2>'+escapeHtml(x.itemName)+'</h2><p><strong>AURORA ID:</strong> '+escapeHtml(x.itemCode)+'</p><p><strong>Brand / model / colour:</strong> '+escapeHtml([x.brand,x.model,x.colour].filter(Boolean).join(' · '))+'</p><p><strong>Item details:</strong> '+escapeHtml(x.description||'Not supplied')+'</p><p><strong>Status:</strong> '+escapeHtml(x.status.toUpperCase())+'</p>'+(isLost?'<p><strong>Date reported lost:</strong> '+escapeHtml(x.lostAt?new Date(x.lostAt).toLocaleDateString():'Not recorded')+'</p><p><strong>Police OB reference:</strong> '+escapeHtml(x.obNumber||'Not supplied')+'</p>':'')+'<p class="muted small">Personal contact details of the reporting person are kept private. If you have found this item, submit a report below.</p>';
      form.classList.remove('hidden');form.dataset.code=code;
    }catch(err){details.innerHTML='<p class="error">'+escapeHtml(err.message||'This QR code could not be verified.')+'</p>';form.classList.add('hidden');}
  }
  function clearPublicLostQr(){const form=$('public-lost-found-form');form?.reset();form?.classList.add('hidden');if(form)delete form.dataset.code;$('public-lost-item-message').textContent='';$('public-lost-item-details').innerHTML='<p class="muted">QR details cleared. Scan another AURORA item QR code to continue.</p>';document.body.classList.remove('aurora-public-lost');const cleanUrl=location.pathname+location.hash;history.replaceState(null,'',cleanUrl);}
  $('public-lost-back')?.addEventListener('click',()=>{if(history.length>1)history.back();else location.href=location.origin+location.pathname;});
  $('public-lost-clear')?.addEventListener('click',clearPublicLostQr);
  $('public-lost-found-form')?.addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget,msg=$('public-lost-item-message'),btn=form.querySelector('button[type="submit"]');btn.disabled=true;msg.textContent='Sending your report…';
    const payload={reporterName:$('public-finder-name').value.trim(),reporterPhone:$('public-finder-phone').value.trim(),locationLabel:$('public-finder-location').value.trim(),details:$('public-finder-details').value.trim()};
    if(navigator.geolocation){try{const pos=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:false,timeout:7000,maximumAge:60000}));payload.latitude=pos.coords.latitude;payload.longitude=pos.coords.longitude;payload.accuracy=pos.coords.accuracy;}catch{}}
    try{const r=await fetch(API+'/api/v1/public/lost-items/'+encodeURIComponent(form.dataset.code)+'/found',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw new Error(d.message||'Could not send report');msg.textContent=d.message;form.reset();}catch(err){msg.textContent=err.message||'Could not send your report.';}finally{btn.disabled=false;}
  });
  void openPublicLostItem();

  renderCart();if(platformAdminLoginMode){clearSession();showLogin();}else if(new URLSearchParams(location.search).has('lostItem')){clearSession();}else void restoreSession();
})();
