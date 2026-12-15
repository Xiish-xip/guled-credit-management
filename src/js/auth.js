const Auth = (()=>{
  let user=null,csrf='',capabilities={},policySettings={},visiblePages=[],started=false,appStarted=false,backupHealth={};
  const $=s=>document.querySelector(s);
  const rolePages={
    super_admin:['dashboard','receivables','customers','salesmen','deliverymen','routes','aging','payments','statements','reports','audit','users','settings'],
    admin:['dashboard','receivables','customers','salesmen','deliverymen','routes','aging','payments','statements','reports','audit','users','settings'],
    sales_manager:['dashboard','receivables','customers','salesmen','deliverymen','routes','aging','payments','statements','reports'],
    supervisor:['dashboard','receivables','payments','statements','reports','routes','settings'],
    deliveryman:['dashboard','receivables','payments','statements','settings'],
    salesman:['dashboard','receivables','payments','statements','settings'],
    customer:['dashboard','statements','settings']
  };
  const announce=(message,type='error')=>{
    const node=$('#authNotice');if(!node)return;
    node.textContent=message;node.className='auth-notice '+type;node.hidden=!message;
  };
  const jsonRequest=async(path,options={})=>{
    const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
    let payload={};try{payload=await response.json();}catch(e){}
    return{response,payload};
  };
  const request=async(path,options={})=>{
    const method=(options.method||'GET').toUpperCase(),headers=new Headers(options.headers||{});
    if(!['GET','HEAD','OPTIONS'].includes(method)&&csrf)headers.set('X-CSRF-Token',csrf);
    if(options.body&&!headers.has('Content-Type'))headers.set('Content-Type','application/json');
    let result;
    try{
      result=await jsonRequest(path,{...options,method,headers});
    }catch(error){
      if(user&&isNetworkError(error)&&queuedPath(path)&&method!=='GET'){
        enqueueOffline(path,method,options.body);
        return {queued:true,offline:true};
      }
      throw error;
    }
    const{response,payload}=result;
    if(response.status===401&&path!=='/api/login'&&path!=='/api/session'){
      expire();throw new Error('Your session expired. Please sign in again.');
    }
    if(!response.ok)throw new Error(payload.error||'The request could not be completed.');
    return payload;
  };
  // ---- Offline action queue (payments + record deltas) ----
  const offlineQueueKey=()=>user?'guled_offline_queue_'+user.id:'';
  const loadOfflineQueue=()=>{try{const key=offlineQueueKey();return key?JSON.parse(localStorage.getItem(key)||'[]')||[]:[];}catch(e){return [];}};
  const saveOfflineQueue=queue=>{try{const key=offlineQueueKey();if(!key)return;localStorage.setItem(key,JSON.stringify(queue));window.dispatchEvent(new CustomEvent('offline-queue-changed',{detail:{size:queue.length}}));}catch(e){}};
  const queuedPath=path=>/^\/api\/payments(\/update)?$/.test(path)||path.startsWith('/api\/data/');
  const isNetworkError=error=>error instanceof TypeError||/failed to fetch|networkerror|load failed|network|fetch/i.test(String(error&&error.message||''));
  const enqueueOffline=(path,method,body)=>{
    const queue=loadOfflineQueue();
    const entry={id:'oq'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),path,method:method||'POST',body:body||null,createdAt:new Date().toISOString()};
    const duplicateIndex=queue.findIndex(item=>item.path===path&&item.method===entry.method&&path.startsWith('/api\/data/'));
    if(duplicateIndex>=0)queue[duplicateIndex]=entry;else queue.push(entry);
    while(queue.length>100)queue.shift();
    saveOfflineQueue(queue);
    if(window.UI)UI.toast('Saved offline — will sync automatically when you are back online','info');
    return entry;
  };
  const offlineQueueSize=()=>loadOfflineQueue().length;
  const drainOfflineQueue=async()=>{
    if(!user)return {done:0,failed:0,pending:0};
    if(typeof navigator!=='undefined'&&navigator.onLine===false)return {done:0,failed:0,pending:offlineQueueSize()};
    const queue=loadOfflineQueue();
    if(!queue.length)return {done:0,failed:0,pending:0};
    let done=0,failed=0;
    const remaining=[...queue];
    for(const item of queue){
      try{
        const drainHeaders=new Headers({'Content-Type':'application/json'});
        if(csrf)drainHeaders.set('X-CSRF-Token',csrf);
        const {response,payload}=await jsonRequest(item.path,{method:item.method,headers:drainHeaders,body:item.body});
        if(response.ok||response.status===404){
          done++;
          remaining.shift();
          saveOfflineQueue(remaining);
        }else if(response.status===401){break;}
        else{
          failed++;
          remaining.shift();
          saveOfflineQueue(remaining);
          if(payload&&payload.error&&window.UI)UI.toast(payload.error,'warn');
        }
      }catch(error){
        if(isNetworkError(error))break;
        failed++;
        remaining.shift();
        saveOfflineQueue(remaining);
      }
    }
    if(done||failed){
      saveOfflineQueue(remaining);
      window.dispatchEvent(new CustomEvent('offline-queue-drained',{detail:{done,failed,pending:remaining.length}}));
    }
    return {done,failed,pending:remaining.length};
  };

  const setUserDisplay=()=>{
    const full=user?.fullName||'User',label=user?.roleLabel||'Account';
    const display=$('#sessionUser');if(display)display.textContent=full+' · '+label;
    const name=$('#chipCompany');if(name)name.textContent=full;
    const role=$('#chipTheme');if(role)role.textContent=label;
    const initials=String(full).trim().split(/\s+/).map(part=>part[0]||'').join('').slice(0,2).toUpperCase()||'U';
    const avatar=$('#avatarInitials');if(avatar)avatar.textContent=initials;
    const pmAvatar=$('#pmAvatar');if(pmAvatar)pmAvatar.textContent=initials;
    const pmName=$('#pmName');if(pmName)pmName.textContent=full;
    const pmRole=$('#pmRole');if(pmRole)pmRole.textContent=label+(user?.username?' · @'+user.username:'');
  };
  const showSignIn=(initialized=true)=>{
    document.body.classList.add('auth-locked');
    applyAuthDisplay();
    const login=$('#loginForm'),change=$('#passwordChangeForm'),guide=$('#firstAdminGuide');
    if(login)login.hidden=!initialized;if(change)change.hidden=true;if(guide)guide.hidden=initialized;
    $('#authTitle').textContent=initialized?'Sign in':'Create the first administrator';
    $('#authDescription').textContent=initialized?'Use the account created for your role.':'Run the one-time setup command on the server device, then return here to sign in.';
    if(!initialized)announce('No super admin account exists yet. Use the server terminal command shown below.','info');
    const pass=$('#loginPassword');if(pass)pass.value='';
  };
  const showPasswordChange=()=>{
    document.body.classList.add('auth-locked');
    applyAuthDisplay();
    $('#loginForm').hidden=true;$('#firstAdminGuide').hidden=true;$('#passwordChangeForm').hidden=false;
    $('#authTitle').textContent='Set your password';
    $('#authDescription').textContent='Your administrator issued a temporary password. Choose a new password to continue.';
    announce('', 'info');
  };
  const hydrate=async()=>{
    if(user?.mustChangePassword){setUserDisplay();showPasswordChange();return;}
    const payload=await request('/api/bootstrap');
    user=payload.user;capabilities=payload.capabilities||{};
    policySettings=payload.rolePolicies||{};
    backupHealth={backupStatus:payload.backupStatus||null,restoreFailed:payload.restoreFailed||null};
    visiblePages=Array.isArray(payload.rolePages)?payload.rolePages:(rolePages[user.role]||[]);
    if(typeof Config!=='undefined'&&payload.companyName){Config.set('companyName',payload.companyName);}
    if(payload.companyProfile)Config.patch({companyTagline:payload.companyProfile.tagline||'',companyPhone:payload.companyProfile.phone||'',companyEmail:payload.companyProfile.email||'',companyAddress:payload.companyProfile.address||''});
    if(payload.appConfig)Config.applyServer(payload.appConfig);
    Data.enableServerMode(true);Data.hydrate(payload.data||{});
    setUserDisplay();
    if(user.mustChangePassword){showPasswordChange();return;}
    document.body.classList.remove('auth-locked');
    if(window.App){if(!appStarted){appStarted=true;App.start();}else App.go('dashboard');}
  };
  const login=async(username,password)=>{
    announce('Signing in…','info');
    const{response,payload}=await jsonRequest('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
    if(!response.ok)throw new Error(payload.error||'Sign-in failed.');
    user=payload.user;csrf=payload.csrf||'';
    await hydrate();
  };
  const expire=()=>{
    user=null;csrf='';capabilities={};policySettings={};visiblePages=[];
    if(typeof Data!=='undefined')Data.enableServerMode(false);
    if(window.App)App.clearSessionData();
    if(window.UI)UI.closeModal();
    showSignIn(true);announce('Your session expired. Sign in to continue.','info');
  };
  const logout=async()=>{
    try{await request('/api/logout',{method:'POST',body:'{}'});}catch(e){}
    expire();
  };
  const checkSession=async()=>{
    if(!user)return;
    try{
      if(typeof navigator!=='undefined'&&navigator.onLine===false)return;
      const{response,payload}=await jsonRequest('/api/session');
      if(response.status===401){expire();return;}
      if(!response.ok)return;
      if(payload.user?.id!==user.id){expire();return;}
      csrf=payload.csrf||csrf;
      const fresh=await request('/api/bootstrap');
      user=fresh.user;capabilities=fresh.capabilities||{};
      policySettings=fresh.rolePolicies||{};
      backupHealth={backupStatus:fresh.backupStatus||null,restoreFailed:fresh.restoreFailed||null};
      visiblePages=Array.isArray(fresh.rolePages)?fresh.rolePages:(rolePages[user.role]||[]);
      if(fresh.companyName)Config.set('companyName',fresh.companyName);
      if(fresh.companyProfile)Config.patch({companyTagline:fresh.companyProfile.tagline||'',companyPhone:fresh.companyProfile.phone||'',companyEmail:fresh.companyProfile.email||'',companyAddress:fresh.companyProfile.address||''});
      if(fresh.appConfig)Config.applyServer(fresh.appConfig);
      Data.hydrate(fresh.data||{});setUserDisplay();
      if(!document.body.classList.contains('auth-locked')&&!$('#modal')?.open&&window.App)App.render();
    }catch(error){/* Keep the current view during a temporary network interruption. */}
  };
  const changeOwnPassword=()=>{
    const body='<label class="auth-field"><span>Current password</span><input id="ownCurrentPassword" type="password" autocomplete="current-password" required></label><label class="auth-field"><span>New password</span><input id="ownNewPassword" type="password" minlength="12" autocomplete="new-password" required></label><label class="auth-field"><span>Confirm new password</span><input id="ownConfirmPassword" type="password" minlength="12" autocomplete="new-password" required></label>';
    UI.openModal('Change password',body,()=>{
      const currentPassword=$('#ownCurrentPassword').value,newPassword=$('#ownNewPassword').value;
      if(newPassword!==$('#ownConfirmPassword').value){UI.toast('The new passwords do not match.','error');return false;}
      request('/api/password',{method:'POST',body:JSON.stringify({currentPassword,newPassword})})
        .then(()=>UI.toast('Password updated.','success')).catch(error=>UI.toast(error.message,'error'));
      return true;
    },undefined,'Update Password');
  };
  const applyAuthDisplay=()=>{
    try{if(window.App&&App.applyTheme)App.applyTheme();}catch(e){}
    try{if(window.applyI18n)window.applyI18n(document.body);}catch(e){}
  };
  const initAuthControls=()=>{
    const back=$('#authBack'),fwd=$('#authForward'),reload=$('#authReload'),theme=$('#authTheme'),lang=$('#authLang');
    if(back)back.onclick=()=>{try{window.history.back();}catch(e){}};
    if(fwd)fwd.onclick=()=>{try{window.history.forward();}catch(e){}};
    if(reload)reload.onclick=()=>{try{window.location.reload();}catch(e){}};
    if(theme)theme.onclick=()=>{const t=Config.get('theme');Config.set('theme',t==='light'?'dark':t==='dark'?'system':'light');applyAuthDisplay();try{if(window.UI)UI.toast('Theme: '+Config.get('theme'));}catch(e){}};
    const syncLang=()=>{if(!lang)return;const sw=Config.get('uiLanguage')==='sw';lang.textContent=sw?'EN':'SW';lang.title=sw?'Switch to English':'Badilisha Kiswahili';};
    if(lang)lang.onclick=()=>{Config.set('uiLanguage',Config.get('uiLanguage')==='sw'?'en':'sw');syncLang();applyAuthDisplay();};
    syncLang();
  };
  const start=async()=>{
    if(started)return;started=true;
    try{Config.load();}catch(e){}
    initAuthControls();applyAuthDisplay();
    $('#loginForm').addEventListener('submit',async event=>{
      event.preventDefault();
      const button=$('#loginForm button[type="submit"]');button.disabled=true;
      try{await login($('#loginUsername').value,$('#loginPassword').value);announce('','info');}
      catch(error){announce(error.message);}
      finally{button.disabled=false;}
    });
    $('#passwordChangeForm').addEventListener('submit',async event=>{
      event.preventDefault();
      const currentPassword=$('#currentPassword').value,newPassword=$('#newPassword').value;
      if(newPassword!==$('#confirmPassword').value){announce('The new passwords do not match.');return;}
      try{
        await request('/api/password',{method:'POST',body:JSON.stringify({currentPassword,newPassword})});
        user.mustChangePassword=false;$('#passwordChangeForm').reset();
        await hydrate();announce('Password updated.','success');
      }catch(error){announce(error.message);}
    });
    const logoutButton=$('#logoutBtn');if(logoutButton)logoutButton.onclick=logout;
    const pmSignOut=$('#pmSignOut');if(pmSignOut)pmSignOut.onclick=logout;
    const accountButton=$('#sessionUser');if(accountButton)accountButton.onclick=changeOwnPassword;
    window.setInterval(checkSession,60000);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkSession();});
    try{
      const{response,payload}=await jsonRequest('/api/session');
      if(response.ok){user=payload.user;csrf=payload.csrf||'';await hydrate();return;}
      showSignIn(payload.initialized!==false);
    }catch(error){showSignIn(true);announce('Cannot reach the secure app server. Check that the server is running.');}
  };
  const canPage=page=>!!(user&&visiblePages.includes(page));
  const firstPage=()=>visiblePages[0]||'dashboard';
  const can=permission=>!!(capabilities[permission]);
  const saveUser=(id,body)=>request(id?'/api/users/'+encodeURIComponent(id):'/api/users',{method:id?'PUT':'POST',body:JSON.stringify(body)});
  const users=()=>request('/api/users');
  const signOutUser=id=>request('/api/users/'+encodeURIComponent(id)+'/signout',{method:'POST',body:'{}'});
  const userSessions=id=>request('/api/users/'+encodeURIComponent(id)+'/sessions');
  const saveSettings=async settings=>{
    const payload=await request('/api/settings',{method:'PUT',body:JSON.stringify(settings)});
    if(payload.companyName)Config.set('companyName',payload.companyName);
    if(payload.appConfig)Config.applyServer(payload.appConfig);
    if(settings.companyProfile)Config.patch({companyTagline:settings.companyProfile.tagline||'',companyPhone:settings.companyProfile.phone||'',companyEmail:settings.companyProfile.email||'',companyAddress:settings.companyProfile.address||''});
    if(settings.rolePolicies)policySettings=settings.rolePolicies;
    return payload;
  };
  const downloadBackup=()=>request('/api/backup');
  const restoreBackup=body=>request('/api/backup',{method:'POST',body:JSON.stringify(body)});
  const clearData=()=>request('/api/clear',{method:'POST',body:'{}'});
  const recordPayment=body=>request('/api/payments',{method:'POST',body:JSON.stringify(body)});
  const updateDeliveryStatus=body=>request('/api/delivery-status',{method:'POST',body:JSON.stringify(body)});
  const capabilitiesForUser=()=>capabilities;
  const policies=()=>policySettings;
  const currentUser=()=>user;
  window.addEventListener('auth-sync-error',event=>{
    if(window.UI)UI.toast(event.detail?.message||'The server rejected that change. Reload your data and try again.','error');
  });
  return{start,request,logout,checkSession,canPage,firstPage,can,saveUser,users,signOutUser,userSessions,saveSettings,downloadBackup,restoreBackup,clearData,recordPayment,updateDeliveryStatus,currentUser,capabilitiesForUser,policies,changeOwnPassword,drainOfflineQueue,offlineQueueSize,backupHealth:()=>backupHealth};
})();

document.addEventListener('DOMContentLoaded',()=>Auth.start());
