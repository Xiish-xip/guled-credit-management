const App=(()=>{
  const $=UI.$, $$=UI.$$;
  const KEYS=Data.KEYS;
  const state={page:'dashboard',notifyPendingUsers:[],notifyUsersLoading:false,pages:{receivables:1,customers:1,salesmen:1,deliverymen:1,payments:1,aging:1,audit:1,statements:1,teamPanel:1},selected:new Set(),bulk:false,rcvSort:'newest',rcvFilterKey:null,customerFilter:'all',deliveryFilter:'all',showAllMatches:false,teamPanelOpen:false,managedUsers:[],statementView:null,statementRows:[],dashRange:'all',dashAnimated:false,pendingRcvStatus:null,statementTypeOverride:null};

  const PAGE_META={
    dashboard:['Dashboard','Live overview'],
    receivables:['Receivables','Invoices and balances'],
    customers:['Customers','Who owes you'],
    salesmen:['Salesmen','Field sales team'],
    deliverymen:['Delivery Men','Drivers on the road'],
    routes:['Routes','Routes, regions and salesmen'],
    aging:['Aging Analysis','Outstanding by age'],
    payments:['Payments','Collections and shortages'],
    statements:['Statements','Balances and activity'],
    reports:['Reports & Analytics','Collections, rankings and risk'],
    audit:['Audit Log','Who did what, when'],
    users:['User Management','Accounts and roles'],
    settings:['Settings','App configuration']
  };

  const findById=(key,id)=>Data.list(key).find(x=>x.id===id);
  const foldedName=(name)=>String(name||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const missingCustomerName=(name)=>!String(name||'').trim()||/^unknown(?:\s+customer)?$/i.test(String(name).trim())||/^unlabelled\b/i.test(String(name).trim());
  let duplicateCacheKey='',duplicateCache=[];
  const textSimilarity=(left,right)=>{
    if(!left||!right)return 0;
    let prev=Array.from({length:right.length+1},(_,i)=>i);
    for(let i=1;i<=left.length;i++){
      const row=[i];
      for(let j=1;j<=right.length;j++)row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+(left[i-1]===right[j-1]?0:1));
      prev=row;
    }
    return 1-prev[right.length]/Math.max(left.length,right.length);
  };
  const likelyDuplicateCustomers=()=>{
    const customers=Data.list(KEYS.cust);
    const records=Data.list(KEYS.rcv);
    const key=customers.map(c=>c.id+':'+c.name).join('|')+'#'+records.map(r=>`${r.customerId}:${r.deliveryManId}:${r.salesmanId}`).join('|');
    if(key===duplicateCacheKey)return duplicateCache;
    duplicateCacheKey=key;
    const deli=Data.list(KEYS.deli),sales=Data.list(KEYS.sales);
    const context=new Map();
    records.forEach(r=>{
      if(!r.customerId)return;
      const item=context.get(r.customerId)||{deliveries:new Set(),salesmen:new Set(),count:0};
      if(r.deliveryManId)item.deliveries.add(r.deliveryManId);
      if(r.salesmanId)item.salesmen.add(r.salesmanId);
      item.count++;
      context.set(r.customerId,item);
    });
    const ctxFor=(id)=>context.get(id)||{deliveries:new Set(),salesmen:new Set(),count:0};
    const pushPair=(A,B,score,sameLetters,pairs)=>{
      const ca=ctxFor(A.c.id),cb=ctxFor(B.c.id);
      const sharedDelivery=[...ca.deliveries].some(id=>cb.deliveries.has(id));
      const sharedSalesman=[...ca.salesmen].some(id=>cb.salesmen.has(id));
      const routes=[...new Set([...ca.deliveries,...cb.deliveries])].map(id=>findById(KEYS.deli,id)?.name).filter(Boolean);
      pairs.push({a:A.c,b:B.c,score,sameLetters,sharedDelivery,sharedSalesman,routes:routes.slice(0,3),countA:ca.count,countB:cb.count});
    };
    // Bulk-safe matching: names can only be duplicates when they share the same digit
    // signature, so compare pairs inside digit groups instead of across all customers.
    const prepared=customers
      .map(c=>({c,na:foldedName(c.name),digits:(String(c.name).match(/\d+/g)||[]).join(',')}))
      .filter(p=>p.na.length>=6&&!missingCustomerName(p.c.name));
    const groups=new Map();
    prepared.forEach(p=>{const g=groups.get(p.digits);if(g)g.push(p);else groups.set(p.digits,[p]);});
    const pairs=[];
    const seenFolded=new Map();
    groups.forEach(group=>{
      if(group.length<2)return;
      if(group.length>400){
        // Huge group (e.g. thousands of digit-free names): only flag exact folded matches.
        group.forEach(p=>{
          const first=seenFolded.get(p.na);
          if(first)pushPair(first,p,1,true,pairs);
          else seenFolded.set(p.na,p);
        });
        return;
      }
      for(let i=0;i<group.length;i++){
        const A=group[i];
        for(let j=i+1;j<group.length;j++){
          const B=group[j];
          if(String(A.c.name).trim()===String(B.c.name).trim())continue;
          const sameLetters=A.na===B.na,score=sameLetters?1:textSimilarity(A.na,B.na);
          if(score<0.82)continue;
          pushPair(A,B,score,sameLetters,pairs);
        }
      }
    });
    duplicateCache=pairs.sort((x,y)=>Number(y.sharedDelivery)-Number(x.sharedDelivery)||Number(y.sharedSalesman)-Number(x.sharedSalesman)||y.score-x.score).slice(0,20);
    return duplicateCache;
  };
  const customerHealth=()=>{
    const customers=Data.list(KEYS.cust),rcv=Data.list(KEYS.rcv),sales=Data.list(KEYS.sales);
    const custIds=new Set(customers.map(c=>c.id)),salesIds=new Set(sales.map(s=>s.id));
    return{
      missingNames:customers.filter(c=>missingCustomerName(c.name)).length,
      brokenLinks:rcv.filter(r=>!r.customerId||!custIds.has(r.customerId)).length,
      unassignedSalesmen:rcv.filter(r=>!r.salesmanId||!salesIds.has(r.salesmanId)).length,
      duplicateSuggestions:likelyDuplicateCustomers().length
    };
  };
  const cssVar=(n,f)=>{const v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f;};
  const shade=(hex,pct)=>{
    let h=String(hex).replace('#','');if(h.length===3)h=h.split('').map(c=>c+c).join('');
    const n=parseInt(h,16);if(isNaN(n))return hex;
    let r=(n>>16)&255,g=(n>>8)&255,b=n&255;
    r=Math.max(0,Math.min(255,r+Math.round(255*pct/100)));
    g=Math.max(0,Math.min(255,g+Math.round(255*pct/100)));
    b=Math.max(0,Math.min(255,b+Math.round(255*pct/100)));
    return '#'+((1<<24)+(r<<16)+(g<<8)+b).toString(16).slice(1);
  };

  const options=(key,selected,noneLabel)=>{
    const list=Data.list(key);
    let s=noneLabel!=null?`<option value="">${UI.escapeHtml(noneLabel)}</option>`:'';
    s+=list.map(x=>`<option value="${x.id}" ${x.id===selected?'selected':''}>${UI.escapeHtml(x.name)}</option>`).join('');
    return s;
  };
  const listOptions=(arr,selected)=>{
    return arr.map(v=>`<option value="${UI.escapeHtml(v)}" ${v===selected?'selected':''}>${UI.escapeHtml(v)}</option>`).join('');
  };

  // ---------------- Appearance ----------------
  const clampInt=(value,min,max,fallback)=>{const n=parseInt(value,10);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;};
  const remPx=(value)=>{const n=Number(value)||0;if(!n)return '0rem';return (n/16).toFixed(4).replace(/0+$/,'').replace(/\.$/,'')+'rem';};
  let deferredInstallPrompt=null;
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    deferredInstallPrompt=event;
    const button=document.querySelector('#installAppBtn');
    if(button)button.hidden=false;
  });
  window.addEventListener('appinstalled',()=>{deferredInstallPrompt=null;const button=document.querySelector('#installAppBtn');if(button)button.hidden=true;});
  const registerServiceWorker=()=>{
    try{
      if('serviceWorker' in navigator&&(location.protocol==='https:'||['localhost','127.0.0.1'].includes(location.hostname))){
        window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});
      }
    }catch(e){}
  };
  registerServiceWorker();
  const applyTheme=()=>{
    const root=document.documentElement;
    const company=Config.get('companyName')||'Guled Credit Management';
    const brand=$('#brandName'),authBrand=$('#authBrandName');
    if(brand)brand.textContent=company;
    if(authBrand)authBrand.textContent=company;
    let t=Config.get('theme');
    if(t==='system')t=window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';
    root.setAttribute('data-theme',t);
    const accent=Config.get('accent')||'#2563eb';
    root.style.setProperty('--accent',accent);
    try{const meta=document.querySelector('meta[name=\"theme-color\"]');if(meta)meta.setAttribute('content',t==='dark'?'#0b1120':accent);}catch(e){}
    root.style.setProperty('--accentHover',shade(accent,-12));
    const radiusValue=Number(Config.get('radius'));
    root.style.setProperty('--radius',remPx(Number.isFinite(radiusValue)?Math.min(30,Math.max(0,radiusValue)):14));
    const fonts={system:'-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',arial:'Arial,Helvetica,sans-serif',serif:'Georgia,"Times New Roman",serif',mono:'ui-monospace,SFMono-Regular,Consolas,monospace'};
    root.style.setProperty('--fontFamily',fonts[Config.get('fontFamily')]||fonts.system);
    root.style.setProperty('--baseFont',remPx(clampInt(Config.get('fontSize'),11,20,14)));
    root.style.setProperty('--tableFontSize',remPx(clampInt(Config.get('tableFontSize'),9,18,13)));
    const widths={comfortable:'70rem',wide:'105rem',full:'100%'};
    root.style.setProperty('--contentWidth',widths[Config.get('contentWidth')]||'105rem');
    const uiScale=clampInt(Config.get('uiScale'),60,130,100);
    root.style.setProperty('--uiScale',String(uiScale/100));
    const sidebar=clampInt(Config.get('sidebarWidth'),200,340,270);
    root.style.setProperty('--sidebarW',remPx(sidebar));
    root.style.setProperty('--sidebarDrawerW',remPx(Math.min(sidebar,300)));
    document.body.dataset.density=Config.get('density')||'standard';
    document.body.dataset.touch=Config.get('touchTarget')||'default';
    document.body.dataset.mobile=Config.get('mobileLayout')||'auto';
    document.body.dataset.tableDensity=Config.get('tableDensity')||'comfortable';
    document.body.classList.toggle('no-sticky-table',Config.get('stickyTableHeaders')===false);
    document.body.classList.toggle('striped-tables',!!Config.get('stripedTables'));
    document.body.classList.toggle('reduce-motion',!!Config.get('reduceMotion'));
    const glassOn=Config.get('glassEnabled')!==false;
    const glassBlurPx=clampInt(Config.get('glassBlur'),0,40,18);
    const glassStrengthPct=clampInt(Config.get('glassStrength'),20,100,68);
    const glassSatPct=clampInt(Config.get('glassSat'),100,240,170);
    const tintMap={
      neutral:'transparent',
      accent:'color-mix(in srgb,var(--accent) 16%,transparent)',
      ocean:'color-mix(in srgb,var(--info) 16%,transparent)',
      emerald:'color-mix(in srgb,var(--success) 15%,transparent)',
      violet:'color-mix(in srgb,#8b5cf6 15%,transparent)'
    };
    const glassTint=tintMap[Config.get('glassTint')]||tintMap.neutral;
    const edgeLight=Config.get('glassEdgeLight')!==false;
    root.style.setProperty('--glassTint',glassTint);
    root.style.setProperty('--glassInner',edgeLight?(t==='dark'?'inset 0 1px 0 rgba(255,255,255,0.06)':'inset 0 1px 0 rgba(255,255,255,0.55)'):'none');
    if(glassOn&&glassBlurPx>0){
      root.style.setProperty('--glassBlur',`saturate(${glassSatPct}%) blur(${glassBlurPx}px)`);
      root.style.setProperty('--glassBg',`color-mix(in srgb,var(--surface) ${glassStrengthPct}%,var(--glassTint))`);
      root.style.setProperty('--glassStrong',`color-mix(in srgb,var(--surface) ${Math.min(100,glassStrengthPct+16)}%,var(--glassTint))`);
      document.body.classList.remove('glass-off');
    }else{
      root.style.setProperty('--glassBlur','none');
      root.style.setProperty('--glassBg','var(--surface)');
      root.style.setProperty('--glassStrong','var(--surface)');
      document.body.classList.add('glass-off');
    }
    document.body.classList.toggle('no-fluid',Config.get('fluidMotion')===false);
    const current=Auth.currentUser();
    const chip=$('#chipTheme');if(chip)chip.textContent=current?.roleLabel||'Signed in';
    const cn=$('#chipCompany');if(cn)cn.textContent=current?.fullName||Config.get('companyName')||'User';
  };
  try{const colorScheme=window.matchMedia('(prefers-color-scheme: dark)');if(colorScheme&&colorScheme.addEventListener)colorScheme.addEventListener('change',()=>{if(Config.get('theme')==='system'){try{applyTheme();}catch(e){}}});}catch(e){}
  const updateOnline=()=>{
    const i=$('#onlineStatus');if(!i)return;
    let queued=0;
    try{queued=Auth.offlineQueueSize?Auth.offlineQueueSize():0;}catch(e){}
    i.classList.toggle('offline',!navigator.onLine);
    i.classList.toggle('queued',queued>0);
    i.title=queued?`${queued} change${queued===1?'':'s'} waiting to sync`:'Connection status';
    const s=i.querySelector('span');
    if(s)s.textContent=!navigator.onLine?`Offline${queued?' · '+queued+' queued':''}`:(queued?`Online · ${queued} to sync`:'Online');
  };
  const drainOffline=async()=>{
    try{
      const result=await Auth.drainOfflineQueue();
      if(result&&(result.done||result.failed)){
        try{await Data.refreshServerData();}catch(e){}
        render();
        UI.toast(`${result.done} offline change${result.done===1?'':'s'} synced${result.failed?` · ${result.failed} failed`:''}`,result.failed?'warn':'success');
      }
    }catch(e){}
    updateOnline();
  };
  window.addEventListener('online',()=>{updateOnline();setTimeout(drainOffline,400);});
  window.addEventListener('offline',updateOnline);
  window.addEventListener('offline-queue-changed',updateOnline);
  window.addEventListener('offline-queue-drained',updateOnline);
  window.setInterval(()=>{if(navigator.onLine&&Auth.offlineQueueSize&&Auth.offlineQueueSize()>0)drainOffline();},20000);

  // ---------------- Navigation ----------------
  const navPush=page=>{
    if(!Array.isArray(state.navHistory))state.navHistory=[];
    if(typeof state.navIndex!=='number')state.navIndex=Math.max(0,state.navHistory.length-1);
    if(state.navHistory[state.navIndex]===page)return;
    state.navHistory=state.navHistory.slice(0,state.navIndex+1);
    state.navHistory.push(page);
    if(state.navHistory.length>60)state.navHistory.shift();
    state.navIndex=state.navHistory.length-1;
  };
  const go=(page)=>{
    if(!Auth.canPage(page)){UI.toast('This page is not available for your account.','warn');return;}
    if(!state.navSilent)navPush(page);
    state.page=page;if(page!=='receivables')state.bulk=false;Data.audit('view','page',page,'Opened the '+(PAGE_META[page]?.[0]||page)+' page');render();
  };
  const goBack=()=>{
    if(typeof state.navIndex!=='number'||state.navIndex<=0)return;
    const target=state.navHistory[state.navIndex-1];
    state.navIndex-=1;state.navSilent=true;
    try{go(target);}finally{state.navSilent=false;}
  };
  const goForward=()=>{
    if(!Array.isArray(state.navHistory)||state.navIndex>=state.navHistory.length-1)return;
    const target=state.navHistory[state.navIndex+1];
    state.navIndex+=1;state.navSilent=true;
    try{go(target);}finally{state.navSilent=false;}
  };
  const reloadApp=async()=>{
    if(typeof navigator!=='undefined'&&navigator.onLine===false){
      UI.toast('You are offline — refreshing local data','info');
      try{await Data.refreshServerData();}catch(e){}
      render();return;
    }
    try{window.location.reload();}catch(e){}
  };

  const render=()=>{
    if(!Auth.canPage(state.page))state.page=Auth.firstPage();
    applyTheme();updateOnline();
    document.body.classList.toggle('customer-role',Auth.currentUser()?.role==='customer');
    $$('.view').forEach(v=>{v.classList.add('hidden');v.setAttribute('aria-hidden','true');});
    const el=$('#view-'+state.page);
    if(el){
      el.classList.remove('hidden');el.setAttribute('aria-hidden','false');
      if(state.lastRenderedPage!==state.page&&Config.get('fluidMotion')!==false){
        el.classList.remove('view-enter');void el.offsetWidth;el.classList.add('view-enter');
        setTimeout(()=>el.classList.remove('view-enter'),500);
      }
    }
    state.lastRenderedPage=state.page;
    try{
      if(!Array.isArray(state.navHistory)||!state.navHistory.length){state.navHistory=[state.page];state.navIndex=0;}
      const backBtn=$('#navBack'),forwardBtn=$('#navForward');
      if(backBtn)backBtn.disabled=state.navIndex<=0;
      if(forwardBtn)forwardBtn.disabled=state.navIndex>=state.navHistory.length-1;
    }catch(e){}
    $$('.nav-item').forEach(n=>{const allowed=Auth.canPage(n.dataset.view);n.hidden=!allowed;n.classList.toggle('active',n.dataset.view===state.page);});
    $$('.mobile-nav-item[data-view]').forEach(n=>{n.hidden=!Auth.canPage(n.dataset.view);n.classList.toggle('active',n.dataset.view===state.page);});
    const primaryPages=['dashboard','receivables','statements'];
    const moreNav=$('#mobileMore');if(moreNav){const hasMore=$$('.nav-item').some(n=>!n.hidden&&!primaryPages.includes(n.dataset.view));moreNav.hidden=!hasMore;moreNav.classList.toggle('active',!primaryPages.includes(state.page));}
    const meta=PAGE_META[state.page]||['Guled',''];
    UI.setPageTitle(meta[0],meta[1]);
    const addBtn=$('#addBtn');
    if(addBtn){
      const addable=(state.page==='receivables'&&Auth.can('createReceivable'))||(['customers','salesmen','deliverymen'].includes(state.page)&&Auth.can('manageRoutes'));
      addBtn.style.display=addable?'inline-flex':'none';
      if(addable){const labels={receivables:'+ New Receivable',customers:'+ New Customer',salesmen:'+ New Salesman',deliverymen:'+ New Route'};addBtn.textContent=labels[state.page];}
    }
    try{
      if(state.page==='dashboard')renderDashboard();
      else if(state.page==='receivables')renderReceivables();
      else if(state.page==='customers')renderCustomers();
      else if(state.page==='salesmen')renderSalesmen();
      else if(state.page==='deliverymen')renderDeliveryMen();
      else if(state.page==='routes')renderRoutes();
      else if(state.page==='aging')renderAging();
      else if(state.page==='payments')renderPayments();
      else if(state.page==='statements')renderStatements();
      else if(state.page==='reports')renderReports();
      else if(state.page==='audit')renderAudit();
      else if(state.page==='users')renderUserManagement();
      else if(state.page==='settings')renderSettings();
    }catch(e){UI.toast('Page error: '+e.message,'error');console.error(e);}
    try{window.applyI18n&&window.applyI18n();}catch(e){}
    if(!render.tourChecked){
      const u=Auth.currentUser();
      if(u){
        render.tourChecked=true;
        try{
          const key='guled_tour_'+u.id;
          if(!localStorage.getItem(key)){localStorage.setItem(key,'1');setTimeout(()=>{try{openTour(0);}catch(e){}},1200);}
        }catch(e){}
      }
    }
    try{UI.enhanceAllSelects();}catch(e){}
    setTimeout(()=>{if(navigator.onLine&&Auth.offlineQueueSize&&Auth.offlineQueueSize()>0)drainOffline();},900);
    try{document.title=(Config.get('companyName')||'Guled Credit Management')+' — '+(window.I18N_T?I18N_T(meta[0]):meta[0]);}catch(e){}
  };

  // ---------------- Dashboard ----------------
  const DASH_PANEL_LABELS={team:'Team routes',dsr:'DSR performance',trend:'Billed vs Collected',deliChart:'Receivables by Delivery Man',statusChart:'Status Distribution',agingChart:'Aging Summary',topCustomers:'Top Outstanding Customers',recent:'Recent Receivables'};
  const DASH_KPI_LABELS={billed:'Billed',collected:'Collected',outstanding:'Outstanding',overdue:'Overdue',rate:'Collection Rate',context:'Role KPI (customers / routes / deliveries)'};

  const renderDashboard=()=>{
    const current=Auth.currentUser(),isCustomer=current?.role==='customer';
    const dashPanels=Config.get('dashboardPanels')||Object.keys(DASH_PANEL_LABELS);
    const dashKpis=Config.get('dashboardKpis')||Object.keys(DASH_KPI_LABELS);
    const dashHas=id=>dashPanels.includes(id),kpiHas=id=>dashKpis.includes(id);
    if(!state.dashRangeTouched)state.dashRange=Config.get('dashboardDefaultRange')||'all';
    const welcome=$('#customerWelcome');if(welcome){welcome.hidden=!isCustomer;const name=$('#customerWelcomeName');if(name)name.textContent='Welcome, '+(Data.list(KEYS.cust).find(c=>c.id===current?.profileId)?.name||current?.fullName||'Customer');}
    const quickReceivable=$('#quickNewReceivable');if(quickReceivable)quickReceivable.hidden=!Auth.can('createReceivable');
    const quickCustomer=$('#quickNewCustomer');if(quickCustomer)quickCustomer.hidden=!(Auth.can('manageCustomers')||Auth.can('createCustomers'));
    const quickAging=$('#quickAging');if(quickAging)quickAging.hidden=isCustomer||!Auth.canPage('aging');
    const quickPayments=$('#quickPayments');if(quickPayments)quickPayments.hidden=isCustomer||!Auth.canPage('payments');
    const viewAll=$('#viewAllReceivables');if(viewAll){viewAll.textContent=isCustomer?'View Statement':'View All';viewAll.onclick=()=>go(isCustomer?'statements':'receivables');}
    // Hero
    const hour=new Date().getHours(),firstName=String(current?.fullName||'').trim().split(/\s+/)[0]||'there';
    const heroTitle=$('#dashHeroTitle'),heroDate=$('#dashHeroDate'),heroSub=$('#dashHeroSub');
    if(heroTitle)heroTitle.textContent=I18N_T(hour<12?'Good morning, ':hour<17?'Good afternoon, ':'Good evening, ')+firstName;
    if(heroDate)heroDate.textContent=UI.formatDate(Data.today())+' · '+(Config.get('companyName')||'Guled Credit Management');
    // Range-scoped activity
    const rangeDays=state.dashRange==='30'?30:state.dashRange==='90'?90:0;
    const rangeStart=rangeDays?new Date(Date.now()-rangeDays*86400000).toISOString().slice(0,10):'';
    const rangeLabel=rangeDays?'Last '+rangeDays+' days':'All time';
    const allRcv=Data.list(KEYS.rcv),allPay=Data.list(KEYS.pay);
    const scoped=rangeStart?allRcv.filter(x=>String(x.created||'')>=rangeStart):allRcv;
    const payIn=rangeStart?allPay.filter(p=>p.type!=='goods_return'&&String(p.date||p.createdAt||'')>=rangeStart):allPay.filter(p=>p.type!=='goods_return');
    const billedTotal=scoped.reduce((s,x)=>s+(x.amount||0),0),billedCount=scoped.length;
    const collectedTotal=payIn.reduce((s,p)=>s+(p.amount||0),0),collectedCount=payIn.length;
    let prevBilled=0,prevCollected=0;
    if(rangeStart){
      const prevStart=new Date(Date.now()-2*rangeDays*86400000).toISOString().slice(0,10);
      prevBilled=allRcv.filter(x=>String(x.created||'')>=prevStart&&String(x.created||'')<rangeStart).reduce((s,x)=>s+(x.amount||0),0);
      prevCollected=allPay.filter(p=>p.type!=='goods_return'&&String(p.date||p.createdAt||'')>=prevStart&&String(p.date||p.createdAt||'')<rangeStart).reduce((s,p)=>s+(p.amount||0),0);
    }
    const a=Data.aggregate();
    if(heroSub){
      if(isCustomer)heroSub.textContent='Your private account activity and balances.';
      else if(current?.role==='salesman')heroSub.textContent=`Your customers: ${billedCount} invoice${billedCount===1?'':'s'} · ${UI.formatMoney(a.outstanding)} owed to you`;
      else if(current?.role==='deliveryman')heroSub.textContent=`Your route: ${billedCount} order${billedCount===1?'':'s'} · ${UI.formatMoney(collectedTotal)} collected · ${UI.formatMoney(a.outstanding)} outstanding`;
      else if(current?.role==='supervisor')heroSub.textContent=`Your group: ${billedCount} invoice${billedCount===1?'':'s'} · ${UI.formatMoney(a.outstanding)} outstanding across your routes`;
      else if(current?.role==='sales_manager')heroSub.textContent=`All DSRs: ${UI.formatMoney(a.outstanding)} outstanding across ${Data.list(KEYS.sales).length} salesmen`;
      else heroSub.textContent=`${billedCount} invoice${billedCount===1?'':'s'} · ${collectedCount} payment${collectedCount===1?'':'s'} · ${UI.formatMoney(a.outstanding)} outstanding`;
    }
    const set=(id,v)=>{const e=$('#'+id);if(e)e.textContent=v;};
    const setTag=(id)=>set(id,rangeLabel);
    $$('#dashRange .range-chip').forEach(c=>c.classList.toggle('active',c.dataset.range===state.dashRange));
    const animateNumber=(el,target,formatter)=>{
      if(!el)return;
      if(Config.get('reduceMotion')||state.dashAnimated){el.textContent=formatter(target);return;}
      const init=performance.now(),duration=450;
      const step=now=>{const t=Math.min(1,(now-init)/duration),eased=1-Math.pow(1-t,3);el.textContent=formatter(target*eased);if(t<1)requestAnimationFrame(step);};
      requestAnimationFrame(step);
    };
    const trendChip=(id,currentValue,previousValue)=>{
      const el=$('#'+id);if(!el)return;
      if(!rangeDays||!previousValue){el.textContent='';el.className='kpi-trend';return;}
      const delta=Math.round(((currentValue-previousValue)/previousValue)*100);
      if(!delta){el.textContent='Same as the previous '+rangeDays+' days';el.className='kpi-trend flat';return;}
      el.textContent=(delta>0?'▲ +':'▼ ')+delta+'% vs previous '+rangeDays+' days';
      el.className='kpi-trend '+(delta>0?'up':'down');
    };
    animateNumber($('#kpiTotal'),billedTotal,v=>UI.formatMoney(v));
    set('kpiTotalMeta',billedCount+(billedCount===1?' invoice':' invoices')+' billed');
    setTag('kpiTotalTag');trendChip('kpiTotalTrend',billedTotal,prevBilled);
    animateNumber($('#kpiCollected'),collectedTotal,v=>UI.formatMoney(v));
    set('kpiCollectedMeta',collectedCount+(collectedCount===1?' payment':' payments')+' recorded');
    setTag('kpiCollectedTag');trendChip('kpiCollectedTrend',collectedTotal,prevCollected);
    set('kpiOutstanding',UI.formatMoney(a.outstanding));
    set('kpiOutstandingMeta',a.openCount+' open '+(a.openCount===1?'invoice':'invoices'));
    const setBar=(id,ratio)=>{const bar=$('#'+id);if(bar)bar.style.width=Math.max(0,Math.min(100,Math.round(ratio*100)))+'%';};
    setBar('kpiOutstandingBar',a.total?(a.outstanding/a.total):0);
    set('kpiOverdue',String(a.overdue));
    set('kpiOverdueMeta',a.overdue?UI.formatMoney(a.overdueAmount)+' overdue':'Nothing overdue');
    setBar('kpiOverdueBar',a.outstanding?(a.overdueAmount/a.outstanding):0);
    const ratePeriod=billedTotal>0?Math.round((collectedTotal/billedTotal)*100):0;
    set('kpiRate',ratePeriod+'%');
    set('kpiRateMeta',billedTotal?UI.formatMoney(collectedTotal)+' of '+UI.formatMoney(billedTotal)+' billed':'No invoices in this period yet');
    setTag('kpiRateTag');
    setBar('kpiRateBar',ratePeriod/100);
    const deliActive=Data.list(KEYS.deli).filter(x=>x.active).length;
    if(current?.role==='deliveryman'){
      const pendingMine=Data.list(KEYS.rcv).filter(r=>(r.deliveryStatus||(r.isOpeningBalance?'delivered':'pending'))==='pending').length;
      set('kpiDeli',String(pendingMine));
      set('kpiDeliMeta','orders awaiting delivery on your route');
    }else if(current?.role==='salesman'){
      const myCust=new Set(Data.list(KEYS.rcv).map(r=>r.customerId).filter(Boolean)).size;
      set('kpiDeli',String(myCust));
      set('kpiDeliMeta','customers who buy through you');
    }else if(current?.role==='supervisor'){
      set('kpiDeli',String((current.supervisorDeliveryIds||[]).length||deliActive));
      set('kpiDeliMeta','routes in your group');
    }else if(current?.role==='sales_manager'){
      const withDebt=new Set(Data.list(KEYS.rcv).filter(r=>(r.balance||0)>0).map(r=>r.salesmanId).filter(Boolean)).size;
      set('kpiDeli',String(withDebt));
      set('kpiDeliMeta','DSRs currently carrying debt');
    }else{
      set('kpiDeli',String(deliActive));
      set('kpiDeliMeta','of '+a.counts.deli+' total · routes running');
    }
    set('kpiDeliLabel',current?.role==='deliveryman'?'Awaiting Delivery':current?.role==='salesman'?'My Customers':current?.role==='supervisor'?'Group Routes':current?.role==='sales_manager'?'DSRs in Debt':'Active Delivery Men');
    // layout controls from Settings
    $('#kpiCardTotal')&&($('#kpiCardTotal').hidden=!kpiHas('billed'));
    $('#kpiCardCollected')&&($('#kpiCardCollected').hidden=!kpiHas('collected'));
    $('#kpiCardOutstanding')&&($('#kpiCardOutstanding').hidden=!kpiHas('outstanding'));
    $('#kpiCardOverdue')&&($('#kpiCardOverdue').hidden=!kpiHas('overdue'));
    $('#kpiCardRate')&&($('#kpiCardRate').hidden=!kpiHas('rate'));
    $('#kpiCardDeli')&&($('#kpiCardDeli').hidden=!kpiHas('context'));
    $('#panelTrend')&&($('#panelTrend').hidden=!dashHas('trend'));
    $('#panelDeliWrap')&&($('#panelDeliWrap').hidden=!dashHas('deliChart'));
    $('#panelStatus')&&($('#panelStatus').hidden=!dashHas('statusChart'));
    $('#panelAgingWrap')&&($('#panelAgingWrap').hidden=!dashHas('agingChart'));
    $('#panelAging')&&($('#panelAging').hidden=!dashHas('agingChart'));
    $('#panelTop')&&($('#panelTop').hidden=!dashHas('topCustomers'));
    $('#panelRecent')&&($('#panelRecent').hidden=!dashHas('recent'));
    state.dashAnimated=true;
    const securityAlerts=Data.list(KEYS.audit).filter(item=>item.severity==='alert').length;
    renderNotifyBadge();

    const health=customerHealth(),healthEl=$('#dashDataHealth');
    if(healthEl){
      const current=Auth.currentUser(),admin=current&&(current.role==='super_admin'||current.role==='admin');
      const bh=admin?Auth.backupHealth():null;
      let backupHtml='';
      const ago=iso=>{const mins=Math.max(0,Math.round((Date.now()-new Date(iso).getTime())/60000));return mins<60?mins+' min ago':Math.round(mins/60)+' h ago';};
      if(bh&&bh.restoreFailed&&bh.restoreFailed.failedAt){
        backupHtml+=`<div class="health-banner"><div class="health-icon">!</div><div class="health-copy"><strong>Restart could not restore your data from GitHub</strong><span>${UI.escapeHtml(bh.restoreFailed.reason||'The backup could not be downloaded.')} Your data is safe in the private backups repo — renew the GitHub token (GCM_SEED_TOKEN in Render) and redeploy, then it restores automatically.</span></div></div>`;
      }
      if(bh&&bh.backupStatus&&bh.backupStatus.lastError){
        backupHtml+=`<div class="health-banner"><div class="health-icon">!</div><div class="health-copy"><strong>Automatic backups are failing</strong><span>${bh.backupStatus.lastOk?'Last saved '+ago(bh.backupStatus.lastOk):'No backup has been saved yet'} · failing since ${UI.formatDate(bh.backupStatus.failedAt)}. Your data is still live, but a restart would lose new changes. Renew the GitHub token (GCM_BACKUP_TOKEN in Render) — see the RUNBOOK.</span></div></div>`;
      }
      const issues=health.missingNames+health.brokenLinks+health.unassignedSalesmen+health.duplicateSuggestions;
      const backupChip=bh&&bh.backupStatus&&bh.backupStatus.lastOk&&!bh.backupStatus.lastError?` · <span class="muted">Backups on, last saved ${ago(bh.backupStatus.lastOk)}</span>`:'';
      healthEl.innerHTML=backupHtml+(issues?`<div class="health-banner"><div class="health-icon">!</div><div class="health-copy"><strong>Records need review</strong><span>${health.missingNames} unnamed customer rows · ${health.brokenLinks} missing customer links · ${health.unassignedSalesmen} without a DSR · ${health.duplicateSuggestions} possible spelling matches</span></div><button class="btn-outline btn-sm" id="healthReviewBtn">Review customers</button></div>`:`<div class="health-banner healthy"><div class="health-icon">✓</div><div class="health-copy"><strong>Customer records tidy</strong><span>No missing names or broken links.${backupChip}</span></div></div>`);
      const review=$('#healthReviewBtn');if(review)review.onclick=()=>{
        if(health.brokenLinks||health.unassignedSalesmen){state.pages.receivables=1;state.selected.clear();state.pendingRcvStatus=health.brokenLinks?'missing-customer':'unassigned';go('receivables');}
        else go('customers');
      };
    }

    // Alert banner
    const alert=$('#dashAlert');
    if(alert){
      if(a.overdue>0){
        alert.innerHTML=`<div class="alert-banner danger"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg><span><strong>${a.overdue}</strong> overdue invoice${a.overdue===1?'':'s'} worth <strong>${UI.formatMoney(a.overdueAmount)}</strong>${securityAlerts?` · <strong>${securityAlerts}</strong> security alerts`:''}</span><button class="btn-outline btn-sm" id="alertViewBtn">Review</button></div>`;
        const b=$('#alertViewBtn');if(b)b.onclick=()=>{state.pages.receivables=1;state.selected.clear();state.pendingRcvStatus='overdue';go('receivables');};
      } else if(securityAlerts){alert.innerHTML=`<div class="alert-banner danger"><span><strong>${securityAlerts}</strong> security or high-impact activity alert${securityAlerts===1?'':'s'} need review.</span><button class="btn-outline btn-sm" id="securityAlertBtn">Open Audit Log</button></div>`;const b=$('#securityAlertBtn');if(b)b.onclick=()=>go('audit');}
      else alert.innerHTML='';
    }

    // Trend
    const trend=Data.monthlyTrend(6);
    UI.renderMulti('chartTrend',trend.labels,[
      {name:'Billed',values:trend.billed,color:cssVar('--accent','#2563eb')},
      {name:'Collected',values:trend.collected,color:cssVar('--success','#16a34a')}
    ]);
    const tl=$('#trendLegend');
    if(tl)tl.innerHTML=`<span class="legend"><i style="background:${cssVar('--accent','#2563eb')}"></i>Billed</span><span class="legend"><i style="background:${cssVar('--success','#16a34a')}"></i>Collected</span>`;

    // Delivery bar
    const deliTop=a.byDeli.filter(d=>d.total>0).slice(0,7);
    UI.renderChart('chartDeli',deliTop.map(d=>d.name),deliTop.map(d=>d.total),cssVar('--accent','#2563eb'));

    // Status pie + legend
    const sc=a.statusDist;
    UI.renderPie('chartStatus',Object.keys(sc),Object.values(sc),[cssVar('--success','#16a34a'),cssVar('--warn','#ca8a04'),cssVar('--info','#0891b2'),cssVar('--danger','#dc2626')]);
    const sl=$('#statusLegend');
    if(sl)sl.innerHTML=`<span class="legend"><i style="background:${cssVar('--success','#16a34a')}"></i>Paid ${sc.paid}</span><span class="legend"><i style="background:${cssVar('--warn','#ca8a04')}"></i>Pending ${sc.pending}</span><span class="legend"><i style="background:${cssVar('--info','#0891b2')}"></i>Partial ${sc.partial}</span><span class="legend"><i style="background:${cssVar('--danger','#dc2626')}"></i>Overdue ${sc.overdue}</span>`;

    // Aging
    const agingOrder=Data.agingLabels();
    const agingKeys=Object.keys(a.aging).sort((x,y)=>{const ix=agingOrder.indexOf(x),iy=agingOrder.indexOf(y);return (ix<0?99:ix)-(iy<0?99:iy);});
    UI.renderChart('chartAging',agingKeys.length?agingKeys:['current'],agingKeys.length?agingKeys.map(k=>a.aging[k]):[0],cssVar('--accent','#2563eb'));

    // Top customers
    const tc=$('#topCustomers');
    if(tc){
      if(!a.topCustomers.length||a.topCustomers.every(c=>c.outstanding<=0)){
        tc.innerHTML='<div class="empty small"><h3>No outstanding balances</h3><p>Every customer is settled up.</p></div>';
      } else {
        tc.innerHTML=a.topCustomers.map((c,i)=>`<button type="button" class="rank-row" ${c.id?`onclick="App.openEntity('customer','${c.id}')"`:''}><span class="rank-no">${i+1}</span><div class="rank-main"><div class="rank-name">${UI.escapeHtml(c.name)}</div><div class="rank-sub">${c.invoices} invoice${c.invoices===1?'':'s'}${c.routes?.length?' · '+UI.escapeHtml(c.routes.slice(0,2).join(', ')):''}</div></div><div class="rank-val">${UI.formatMoney(c.outstanding)}</div></button>`).join('');
      }
    }

    // Recent
    UI.table($('#recentTable'),[
      {key:'invoice',label:'Invoice',type:'html',render:r=>entityLink('receivable',r.id,r.invoice)},
      {key:'created',label:'Date',type:'date'},
      {key:'customer',label:'Customer',type:'html',render:r=>r.missingCustomer?`<span class="unknown-link">Unknown customer link</span>`:entityLink('customer',r.customerId,r.customer)},
      {key:'amount',label:'Amount',type:'money',align:'right'},
      {key:'balance',label:'Balance',type:'money',align:'right'},
      {key:'status',label:'Status',type:'status'},
      {key:'dueDate',label:'Due',type:'date'}
    ],a.recent,{
      empty:{title:'No receivables yet',text:'Create your first invoice to see it here.',action:{label:'+ New Receivable',onClick:()=>openReceivableForm()}},
      onRowClick:(r)=>viewReceivable(r.id),
      rowActions:(r)=>`<div class="row-actions">${Auth.can('collectPayment')?`<button class="btn-success btn-sm" onclick="App.collectPayment('${r.id}')">Collect</button>`:''}${Auth.can('editReceivable')?`<button class="btn-outline btn-sm" onclick="App.editReceivable('${r.id}')">Edit</button>`:''}</div>`
    });

    // Team routes panel — collapsed by default with a one-line summary;
    // expands into a searchable, paginated table so hundreds of routes
    // never spam the dashboard (supervisor + admin roles; data role-scoped).
    const teamPanel=$('#dashTeamPanel');
    if(teamPanel&&!dashHas('team')){teamPanel.hidden=true;}
    else if(teamPanel&&current?.role!=='customer'){
      const routes=Data.list(KEYS.deli);
      const rcvAll=Data.list(KEYS.rcv),shorts=Data.list(KEYS.short)||[];
      const teamRows=routes.map(d=>{
        const routeRcv=rcvAll.filter(r=>r.deliveryManId===d.id);
        const outstanding=routeRcv.reduce((a,r)=>a+(r.balance||0),0);
        const collected=routeRcv.reduce((a,r)=>a+(r.paid||0),0);
        const overdueN=routeRcv.filter(r=>(r.balance||0)>0&&Data.effectiveStatus(r)==='overdue').length;
        const openShorts=shorts.filter(x=>x.workerProfileId===d.id&&(x.status||'open')==='open');
        return {id:d.id,name:d.name,zone:d.zone||'Route',outstanding,collected,overdueN,
                short:openShorts.length?openShorts.reduce((a,x)=>a+(x.amount||0),0):0};
      }).sort((a,b)=>(b.outstanding+b.short)-(a.outstanding+a.short));
      teamPanel.hidden=teamRows.length===0;
      const summaryEl=$('#dashTeamSummary');
      if(summaryEl){
        const totalOut=teamRows.reduce((a,x)=>a+x.outstanding,0);
        const totalOverdue=teamRows.reduce((a,x)=>a+x.overdueN,0);
        summaryEl.innerHTML=`${teamRows.length} route${teamRows.length===1?'':'s'} · ${UI.formatMoney(totalOut)} outstanding${totalOverdue?` · <span class="danger-text">${totalOverdue} overdue</span>`:''} · <span class="muted">tap to ${state.teamPanelOpen?'collapse':'expand'}</span>`;
      }
      const toggle=$('#dashTeamToggle');
      if(toggle){
        toggle.onclick=()=>{
          state.teamPanelOpen=!state.teamPanelOpen;
          renderDashboard();
        };
        toggle.setAttribute('aria-expanded',String(!!state.teamPanelOpen));
      }
      const wrap=$('#dashTeamBodyWrap');
      if(wrap){
        wrap.hidden=!state.teamPanelOpen;
        if(state.teamPanelOpen){
          const search=($('#dashTeamSearch').value||'').toLowerCase();
          const filtered=teamRows.filter(x=>`${x.name} ${x.zone}`.toLowerCase().includes(search));
          const per=Config.get('itemsPerPage')||10;
          const totalPages=Math.max(1,Math.ceil(filtered.length/per));
          if(state.pages.teamPanel>totalPages)state.pages.teamPanel=totalPages;
          const startIdx=(state.pages.teamPanel-1)*per;
          UI.table($('#dashTeamBody'),[
            {key:'name',label:'Route',type:'html',render:x=>`<div class="tr-main"><strong>${UI.escapeHtml(x.name)}</strong><span>${UI.escapeHtml(x.zone)}</span></div>`},
            {key:'outstanding',label:'Outstanding',type:'money',align:'right'},
            {key:'collected',label:'Collected',type:'money',align:'right'},
            {key:'overdueN',label:'Overdue',type:'html',align:'right',render:x=>`<span class="${x.overdueN?'danger-text':''}">${x.overdueN||'—'}</span>`},
            {key:'short',label:'Open shortage',type:'html',align:'right',render:x=>x.short?`<span class="danger-text">${UI.formatMoney(x.short)}</span>`:'<span class="muted">—</span>'}
          ],filtered.slice(startIdx,startIdx+per),{
            onRowClick:x=>openEntity('deliveryman',x.id),
            empty:{title:'No routes match',text:'Try another search.'}
          });
          UI.pagination($('#dashTeamPagination'),filtered.length,state.pages.teamPanel,per,p=>{state.pages.teamPanel=p;renderDashboard();});
          const countEl=$('#dashTeamCount');
          if(countEl)countEl.textContent=`${filtered.length} of ${teamRows.length} routes · sorted by outstanding`;
          const searchEl=$('#dashTeamSearch');
          if(searchEl&&!searchEl.dataset.bound){
            searchEl.dataset.bound='1';
            searchEl.oninput=UX.debounce(()=>{state.pages.teamPanel=1;renderDashboard();},250);
          }
        }
      }
    } else if(teamPanel){teamPanel.hidden=true;}

    // DSR performance panel — the sales manager's core view ("all salesman
    // debts"), also for supervisors (their group) and admins. Data is
    // role-scoped server-side, so no numbers leak outside an account's reach.
    const dsrPanel=$('#dsrPanel');
    if(dsrPanel&&!dashHas('dsr')){dsrPanel.hidden=true;}
    else if(dsrPanel){
      const role=current?.role;
      if(role==='sales_manager'||role==='admin'||role==='super_admin'||role==='supervisor'){
        const sales=Data.list(KEYS.sales),rcvAll=Data.list(KEYS.rcv),payAll=Data.list(KEYS.pay);
        const rows=sales.map(sm=>{
          const mine=rcvAll.filter(r=>r.salesmanId===sm.id);
          const outstanding=mine.reduce((sum,r)=>sum+(r.balance||0),0);
          const collected=mine.reduce((sum,r)=>sum+(r.paid||0),0);
          const overdueN=mine.filter(r=>(r.balance||0)>0&&Data.effectiveStatus(r)==='overdue').length;
          const ids=new Set(mine.map(r=>r.id));
          const cashIn=payAll.filter(p=>ids.has(p.receivableId)&&p.type!=='goods_return').reduce((sum,p)=>sum+(p.amount||0),0);
          return {sm,outstanding,collected,cashIn,overdueN,customers:new Set(mine.map(r=>r.customerId)).size};
        }).filter(x=>x.outstanding>0||x.collected>0).sort((x,y)=>y.outstanding-x.outstanding).slice(0,12);
        const title=$('#dsrPanelTitle'),sub=$('#dsrPanelSub'),body=$('#dsrPanelBody');
        if(title)title.textContent=role==='supervisor'?'Your group\'s DSRs':'DSR performance';
        if(sub)sub.textContent='What each salesman\'s customers owe · click for the statement';
        if(body){
          body.innerHTML=rows.length?rows.map((x,i)=>`<button type="button" class="team-route-row" onclick="App.openEntity('salesman','${x.sm.id}')">
            <div class="tr-main"><strong>${UI.escapeHtml(x.sm.name)}</strong><span>${x.customers} customer${x.customers===1?'':'s'}${x.overdueN?` · <span class="danger-text">${x.overdueN} overdue</span>`:''}</span></div>
            <div class="tr-stats">
              <span class="tr-stat"><b>${UI.formatMoney(x.outstanding)}</b><small>Owed</small></span>
              <span class="tr-stat"><b>${UI.formatMoney(x.collected)}</b><small>Billed</small></span>
              <span class="tr-stat"><b>${UI.formatMoney(x.cashIn)}</b><small>Cash</small></span>
            </div>
          </button>`).join(''):'<div class="empty small"><h3>No DSR debt on record</h3><p>Nothing outstanding right now.</p></div>';
        }
        dsrPanel.hidden=false;
      } else dsrPanel.hidden=true;
    }

    // KPI drill-down
    const bindCard=(id,fn)=>{const e=$('#'+id);if(e){e.classList.add('clickable');e.onclick=fn;}};
    const goRcv=(status='')=>{state.pages.receivables=1;state.selected.clear();if(status)state.pendingRcvStatus=status;go('receivables');};
    bindCard('kpiCardTotal',()=>goRcv(''));
    bindCard('kpiCardOverdue',()=>goRcv('overdue'));
    bindCard('kpiCardCollected',()=>goRcv('paid'));
    bindCard('kpiCardOutstanding',()=>goRcv(''));
    bindCard('kpiCardDeli',()=>{state.pages.deliverymen=1;go('deliverymen');});
    bindCard('kpiCardRate',()=>goRcv('paid'));
  };

  // ---------------- Receivables ----------------
  const receivableFilterValues=()=>({
    search:($('#rcvSearch')?.value||'').trim().toLowerCase(),
    status:$('#rcvFilterStatus')?.value||'',
    delivery:$('#rcvFilterDeli')?.value||'',
    salesman:$('#rcvFilterSalesman')?.value||''
  });

  const receivableMatches=(x,f,cust,sales,deli)=>{
    const c=cust.find(y=>y.id===x.customerId),s=sales.find(y=>y.id===x.salesmanId),d=deli.find(y=>y.id===x.deliveryManId);
    const hay=`${x.invoice} ${c?c.name:''} ${c?c.phone:''} ${s?s.name:''} ${d?d.name:''} ${x.amount} ${x.reference}`.toLowerCase();
    const eff=Data.effectiveStatus(x);
    const statusMatches=!f.status||(f.status==='unassigned'?(!x.salesmanId||!s):f.status==='missing-customer'?(!x.customerId||!c):eff===f.status);
    return hay.includes(f.search)&&statusMatches&&(!f.delivery||x.deliveryManId===f.delivery)&&(!f.salesman||x.salesmanId===f.salesman);
  };

  const receivableData=(arr,cust,sales,deli)=>{
    const f=receivableFilterValues();
    const filtered=arr.filter(x=>receivableMatches(x,f,cust,sales,deli));
    const prepared=filtered.map(r=>{
      const c=cust.find(y=>y.id===r.customerId),s=sales.find(y=>y.id===r.salesmanId),d=deli.find(y=>y.id===r.deliveryManId);
      const deliveryState=r.deliveryStatus||(r.isOpeningBalance?'delivered':'pending');
      return{_id:r.id,invoice:r.invoice,created:r.created,customerId:r.customerId,customer:c?c.name:'Unknown Customer',salesmanId:r.salesmanId,salesman:s?s.name:'—',deliveryManId:r.deliveryManId,delivery:d?d.name:'—',deliveryStatus:({pending:'Awaiting delivery',out_for_delivery:'Out for delivery',delivered:'Delivered',partially_delivered:'Part delivered',returned:'Returned'})[deliveryState]||deliveryState,amount:r.amount,balance:r.balance,status:Data.effectiveStatus(r),dueDate:r.dueDate,missingCustomer:!c};
    });
    const sorters={
      newest:(a,b)=>String(b.created||'').localeCompare(String(a.created||''))||String(b.invoice||'').localeCompare(String(a.invoice||'')),
      oldest:(a,b)=>String(a.created||'').localeCompare(String(b.created||''))||String(a.invoice||'').localeCompare(String(b.invoice||'')),
      due:(a,b)=>String(a.dueDate||'9999-12-31').localeCompare(String(b.dueDate||'9999-12-31')),
      balanceHigh:(a,b)=>(b.balance||0)-(a.balance||0),
      balanceLow:(a,b)=>(a.balance||0)-(b.balance||0),
      amountHigh:(a,b)=>(b.amount||0)-(a.amount||0),
      customer:(a,b)=>String(a.customer||'').localeCompare(String(b.customer||''),undefined,{sensitivity:'base'}),
      invoice:(a,b)=>String(a.invoice||'').localeCompare(String(b.invoice||''),undefined,{numeric:true,sensitivity:'base'})
    };
    prepared.sort(sorters[state.rcvSort]||sorters.newest);
    const order=new Map(prepared.map((r,i)=>[r._id,i]));
    filtered.sort((a,b)=>(order.get(a.id)??0)-(order.get(b.id)??0));
    return{filtered,prepared,f};
  };

  const clearReceivableFilters=()=>{
    ['rcvSearch','rcvFilterStatus','rcvFilterDeli','rcvFilterSalesman'].forEach(id=>{const el=$('#'+id);if(el)el.value='';});
    state.pages.receivables=1;state.selected.clear();renderReceivables();
  };

  // Cross-navigation: click any entity name to jump to its statement/details.
  const entityLink=(type,id,label,cls='')=>{
    if(!id||!label)return '<span class="muted">—</span>';
    return `<a href="#" class="entity-link ${cls}" onclick="event.stopPropagation();App.openEntity('${type}','${id}');return false;">${UI.escapeHtml(label)}</a>`;
  };

  const openEntity=(type,id)=>{
    if(!type||!id)return;
    if(type==='receivable'){viewReceivable(id);return;}
    if(type==='payment'){const pay=(Data.list(KEYS.pay)||[]).find(x=>x.id===id);if(pay&&pay.receivableId)viewReceivable(pay.receivableId);return;}
    if(type==='shortage'){go('payments');return;}
    if(type==='customer'){
      const c=findById(KEYS.cust,id);if(!c)return;
      if(Auth.can('viewCustomerStatements')){
        state.statementTypeOverride='customer';state.statementProfileId=id;go('statements');
      }else{
        const search=$('#rcvSearch');if(search)search.value=c.name;
        state.pages.receivables=1;go('receivables');
      }
      return;
    }
    if(type==='salesman'||type==='deliveryman'){
      state.statementTypeOverride=type;state.statementProfileId=id;go('statements');
      return;
    }
  };

  const lastActivityMap=()=>{
    const map={};
    (Data.list(KEYS.audit)||[]).forEach(a=>{const id=String(a.entityId||'');if(id&&(!map[id]||String(a.timestamp)>String(map[id].timestamp)))map[id]={action:a.action,user:a.user,timestamp:a.timestamp};});
    return map;
  };

  const renderReceivables=()=>{
    const sales=Data.list(KEYS.sales),cust=Data.list(KEYS.cust),deli=Data.list(KEYS.deli),arr=Data.list(KEYS.rcv);
    const act=lastActivityMap();
    // rebuild filters preserving selection
    const dSel=$('#rcvFilterDeli'),sSel=$('#rcvFilterSalesman'),stSel=$('#rcvFilterStatus');
    const cd=dSel.value,cs=sSel.value,cst=stSel.value;
    dSel.innerHTML='<option value="">All Delivery Men</option>'+deli.map(d=>`<option value="${d.id}">${UI.escapeHtml(d.name)}</option>`).join('');
    sSel.innerHTML='<option value="">All Salesmen</option>'+sales.map(s=>`<option value="${s.id}">${UI.escapeHtml(s.name)}</option>`).join('');
    maybeRestoreViewPrefs('receivables',{rcvSearch:'search',rcvFilterStatus:'status',rcvFilterDeli:'deli',rcvFilterSalesman:'salesman',rcvSort:'sort'});
    const hasUnassigned=arr.some(x=>!x.salesmanId||!sales.some(s=>s.id===x.salesmanId));
    const hasMissingCustomer=arr.some(x=>!x.customerId||!cust.some(c=>c.id===x.customerId));
    stSel.innerHTML='<option value="">All Status</option><option value="paid">Paid</option><option value="pending">Pending</option><option value="partial">Partial</option><option value="overdue">Overdue</option>'+
      (hasUnassigned?'<option value="unassigned">Unassigned DSR</option>':'')+
      (hasMissingCustomer?'<option value="missing-customer">Missing Customer Link</option>':'');
    dSel.value=cd;sSel.value=cs;stSel.value=cst;
    if(state.pendingRcvStatus){stSel.value=state.pendingRcvStatus;stSel.dispatchEvent(new Event('change',{bubbles:true}));state.pendingRcvStatus=null;}

    const sortSel=$('#rcvSort');if(sortSel)sortSel.value=state.rcvSort||'newest';
    const{filtered,prepared,f}=receivableData(arr,cust,sales,deli);
    const filterKey=[f.search,f.status,f.delivery,f.salesman,state.rcvSort||'newest'].join('\u0000');
    if(state.rcvFilterKey!==null&&state.rcvFilterKey!==filterKey)state.selected.clear();
    state.rcvFilterKey=filterKey;
    const clearBtn=$('#rcvClearFilters');if(clearBtn)clearBtn.hidden=!(f.search||f.status||f.delivery||f.salesman);
    const t=filtered.reduce((a,x)=>{a.amount+=x.amount||0;a.paid+=x.paid||0;a.balance+=x.balance||0;if(Data.effectiveStatus(x)==='overdue'){a.overdueCount++;a.overdue+=x.balance||0;}return a;},{amount:0,paid:0,balance:0,overdue:0,overdueCount:0});
    const summary=$('#rcvSummary');
    if(summary){
      if(filtered.length){
        summary.innerHTML=[`<span class="ls-item"><span>Invoices</span><b>${filtered.length}${filtered.length!==arr.length?' / '+arr.length:''}</b></span>`,`<span class="ls-item"><span>Amount</span><b>${UI.formatMoney(t.amount)}</b></span>`,`<span class="ls-item"><span>Collected</span><b>${UI.formatMoney(t.paid)}</b></span>`,`<span class="ls-item"><span>Outstanding</span><b>${UI.formatMoney(t.balance)}</b></span>`,t.overdueCount?`<span class="ls-item danger"><span>Overdue</span><b>${t.overdueCount} · ${UI.formatMoney(t.overdue)}</b></span>`:''].join('');
      } else summary.innerHTML='';
    }
    const per=Config.get('itemsPerPage')||10;
    const totalPages=Math.max(1,Math.ceil(filtered.length/per));
    if(state.pages.receivables>totalPages)state.pages.receivables=totalPages;
    const start=(state.pages.receivables-1)*per;
    const page=prepared.slice(start,start+per);
    const addRcv=$('#rcvAdd'),bulkRcv=$('#rcvBulk'),importRcv=$('#rcvImport');
    if(addRcv)addRcv.hidden=!Auth.can('createReceivable');
    if(bulkRcv)bulkRcv.hidden=!Auth.can('admin');
    if(importRcv)importRcv.hidden=!Auth.can('manageRoutes');

    const cols=[];
    if(state.bulk)cols.push({key:'__sel',label:'',type:'html',width:'2.125rem',render:r=>`<input type="checkbox" class="row-check" ${state.selected.has(r._id)?'checked':''} onchange="App.toggleSelect('${r._id}',this.checked)">`});
    cols.push({key:'invoice',label:'Invoice'},{key:'created',label:'Date',type:'date'},{key:'customer',label:'Customer',type:'html',render:r=>r.missingCustomer?`<span class="unknown-link">Unknown customer link</span>`:entityLink('customer',r.customerId,r.customer)},{key:'salesman',label:'Salesman',type:'html',render:r=>entityLink('salesman',r.salesmanId,r.salesman)},{key:'delivery',label:'Delivery',type:'html',render:r=>entityLink('deliveryman',r.deliveryManId,r.delivery)},{key:'deliveryStatus',label:'Delivery progress',type:'badge'},{key:'amount',label:'Amount',type:'money',align:'right'},{key:'balance',label:'Balance',type:'money',align:'right'},{key:'status',label:'Balance status',type:'status'},{key:'dueDate',label:'Due',type:'date'},{key:'activity',label:'Last change',type:'html',render:r=>{const m=act[r._id];return m?`<span class="act-cell"><b>${UI.escapeHtml(m.action)}</b><span>${UI.escapeHtml(m.user||'—')} · ${UI.escapeHtml(UI.formatDate(m.timestamp))}</span></span>`:'<span class="muted">—</span>';}});

    const rows=page;
    const nothingMatches=arr.length&&!filtered.length;

    UI.table($('#rcvTable'),cols,rows,{
      empty:{title:'No receivables',text:nothingMatches?'No records match your filters.':'Start by creating your first receivable.',action:nothingMatches?{label:'Clear filters',onClick:clearReceivableFilters}:Auth.can('createReceivable')?{label:'+ New Receivable',onClick:()=>openReceivableForm()}:null},
      totals:filtered.length?{invoice:filtered.length+' shown',amount:t.amount,balance:t.balance,status:t.overdueCount?t.overdueCount+' overdue':''}:null,
      onRowClick:(r)=>viewReceivable(r._id),
      rowActions:(r)=>`<div class="row-actions">${Auth.can('collectPayment')?`<button class="btn-success btn-sm" onclick="App.collectPayment('${r._id}')">Collect</button>`:''}${Auth.can('updateDeliveryStatus')?`<button class="btn-outline btn-sm" onclick="App.updateDelivery('${r._id}')">Delivery</button>`:''}${Auth.can('editReceivable')?`<button class="btn-outline btn-sm" onclick="App.editReceivable('${r._id}')">Edit</button>`:''}<button class="btn-outline btn-sm" onclick="App.printReceipt('${r._id}')">Print</button>${Auth.can('admin')?`<button class="btn-danger btn-sm" onclick="App.deleteReceivable('${r._id}')">Del</button>`:''}</div>`
    });
    UI.pagination($('#rcvPagination'),filtered.length,state.pages.receivables,per,(p)=>{state.pages.receivables=p;renderReceivables();});

    const bulkBar=$('#bulkBar');if(bulkBar)bulkBar.classList.toggle('visible',state.bulk&&Auth.can('admin'));
    const bi=$('#bulkInfo');if(bi){const selected=[...state.selected].map(id=>findById(KEYS.rcv,id)).filter(Boolean);bi.textContent=state.selected.size+' selected'+(selected.length?' · '+UI.formatMoney(selected.reduce((a,x)=>a+(x.balance||0),0))+' balance':'');}
    const sb=$('#rcvBulk');if(sb){sb.hidden=!Auth.can('admin');sb.textContent=state.bulk?'Done':'Select';}
  };

  const toggleBulk=()=>{if(!Auth.can('admin'))return;state.bulk=!state.bulk;if(!state.bulk)state.selected.clear();renderReceivables();};
  const toggleSelect=(id,checked)=>{if(!Auth.can('admin'))return;if(checked)state.selected.add(id);else state.selected.delete(id);renderReceivables();};
  const selectAllPage=()=>{if(!Auth.can('admin'))return;const per=Config.get('itemsPerPage')||10;const start=(state.pages.receivables-1)*per;
    const arr=Data.list(KEYS.rcv),cust=Data.list(KEYS.cust),sales=Data.list(KEYS.sales),deli=Data.list(KEYS.deli);
    const{prepared}=receivableData(arr,cust,sales,deli);
    prepared.slice(start,start+per).forEach(x=>state.selected.add(x._id));renderReceivables();};
  const clearSelection=()=>{state.selected.clear();renderReceivables();};
  const bulkDelete=()=>{
    if(!Auth.can('admin')){UI.toast('Only an administrator can delete receivables.','warn');return;}
    if(!state.selected.size){UI.toast('Nothing selected','warn');return;}
    const ids=[...state.selected];const removed=ids.map(id=>findById(KEYS.rcv,id)).filter(Boolean);
    UX.confirmModal('Delete '+ids.length+' receivable'+(ids.length===1?'':'s'),'This permanently removes the selected records and their payments. You can undo right after.',()=>{
      if(Data.serverMode){
        Data.deleteRecords('rcv',ids).then(()=>{
          state.selected.clear();state.bulk=false;
          UX.toastUndo('Deleted '+removed.length+' receivable'+(removed.length===1?'':'s'),async()=>{
            for(const r of removed){Data.upsert(KEYS.rcv,r);}
            await Data.refreshServerData();render();
          });
          render();
        }).catch(error=>UI.toast(error.message,'error'));
        return;
      }
      removed.forEach(r=>{Data.remove(KEYS.rcv,r.id);Data.audit('delete','receivable',r.id,'Bulk deleted '+r.invoice);});
      state.selected.clear();state.bulk=false;
      UX.toastUndo('Deleted '+removed.length+' receivable'+(removed.length===1?'':'s'),()=>{removed.forEach(r=>Data.upsert(KEYS.rcv,r));render();});
      render();
    },{confirmLabel:'Delete'});
  };

  const formMemoryKey=()=>{const u=Auth.currentUser();return u?'guled_formmemory_'+u.id:'';};
  const loadFormMemory=()=>{try{const k=formMemoryKey();return k?JSON.parse(localStorage.getItem(k)||'{}')||{}:{};}catch(e){return {};}};
  const saveFormMemory=(patch)=>{try{const k=formMemoryKey();if(!k)return;const mem={...loadFormMemory(),...patch};localStorage.setItem(k,JSON.stringify(mem));}catch(e){}};
  const customerUsage=()=>{const counts={};Data.list(KEYS.rcv).forEach(r=>{if(r.customerId)counts[r.customerId]=(counts[r.customerId]||0)+1;});return counts;};
  const customerOpenBalance=()=>{
    const map={};
    Data.list(KEYS.rcv).forEach(r=>{
      if(!r.customerId||(r.balance||0)<=0)return;
      const entry=map[r.customerId]||{due:0,count:0};
      entry.due+=r.balance||0;entry.count+=1;
      map[r.customerId]=entry;
    });
    return map;
  };

  const openReceivableForm=(id)=>{
    if(id&&!Auth.can('editReceivable')){UI.toast('You can only create receivables for your assigned DSR profile.','warn');return;}
    if(!id&&!Auth.can('createReceivable')){UI.toast('Your account cannot create receivables.','warn');return;}
    const r=id?findById(KEYS.rcv,id):null;
    const cust=Data.list(KEYS.cust),sales=Data.list(KEYS.sales),deli=Data.list(KEYS.deli);
    const current=Auth.currentUser(),salesperson=current?.role==='salesman',deliveryperson=current?.role==='deliveryman',supervisor=current?.role==='supervisor';
    const smart=!r&&Config.get('smartDefaults')!==false;
    const memory=smart?loadFormMemory():{};
    const usage=smart?customerUsage():{};
    const routeSalesIds=new Set(Data.list(KEYS.assign).filter(a=>a.deliveryManId===current?.profileId).map(a=>a.salesmanId));
    const routeSales=sales.filter(x=>routeSalesIds.has(x.id));
    const teamRouteIds=new Set(supervisor?(current?.supervisorDeliveryIds||[]):[]);
    const teamRoutes=deli.filter(d=>teamRouteIds.has(d.id));
    const teamSales=sales.filter(s2=>Data.list(KEYS.assign).some(a=>a.salesmanId===s2.id&&teamRouteIds.has(a.deliveryManId)));
    const suggestedSales=(()=>{
      if(supervisor){
        if(memory.salesmanId&&teamSales.some(x=>x.id===memory.salesmanId))return memory.salesmanId;
        if(teamSales.length===1)return teamSales[0].id;
        if(teamSales.length>1){
          const counts={};Data.list(KEYS.rcv).forEach(r=>{if(teamSales.some(x=>x.id===r.salesmanId))counts[r.salesmanId]=(counts[r.salesmanId]||0)+1;});
          const top=teamSales.slice().sort((a,b)=>(counts[b.id]||0)-(counts[a.id]||0)||String(a.name||'').localeCompare(String(b.name||'')))[0];
          if(top)return top.id;
        }
        return '';
      }
      if(deliveryperson){
        if(memory.salesmanId&&routeSales.some(x=>x.id===memory.salesmanId))return memory.salesmanId;
        if(routeSales.length===1)return routeSales[0].id;
        if(routeSales.length>1){
          const counts={};Data.list(KEYS.rcv).forEach(r=>{if(routeSalesIds.has(r.salesmanId))counts[r.salesmanId]=(counts[r.salesmanId]||0)+1;});
          const top=routeSales.slice().sort((a,b)=>(counts[b.id]||0)-(counts[a.id]||0)||String(a.name||'').localeCompare(String(b.name||'')))[0];
          if(top)return top.id;
        }
        return '';
      }
      if(!smart)return '';
      if(memory.salesmanId&&sales.some(x=>x.id===memory.salesmanId))return memory.salesmanId;
      if(current?.profileId&&sales.some(x=>x.id===current.profileId))return current.profileId;
      if(sales.length===1)return sales[0].id;
      return '';
    })();
    const suggestedDelivery=(()=>{
      if(deliveryperson)return current?.profileId||'';
      if(supervisor){
        if(memory.deliveryManId&&teamRoutes.some(d=>d.id===memory.deliveryManId))return memory.deliveryManId;
        const routes=suggestedSales?Data.list(KEYS.assign).filter(a=>a.salesmanId===suggestedSales).map(a=>a.deliveryManId).filter(x=>teamRouteIds.has(x)):[];
        if(routes.length===1)return routes[0];
        if(teamRoutes.length===1)return teamRoutes[0].id;
        if(teamRoutes.length>1){
          const counts={};Data.list(KEYS.rcv).forEach(r=>{if(teamRouteIds.has(r.deliveryManId))counts[r.deliveryManId]=(counts[r.deliveryManId]||0)+1;});
          const top=teamRoutes.slice().sort((a,b)=>(counts[b.id]||0)-(counts[a.id]||0)||String(a.name||'').localeCompare(String(b.name||'')))[0];
          if(top)return top.id;
        }
        return '';
      }
      if(!smart)return '';
      const routes=suggestedSales?Data.list(KEYS.assign).filter(a=>a.salesmanId===suggestedSales).map(a=>a.deliveryManId).filter(x=>deli.some(d=>d.id===x)):[];
      if(memory.deliveryManId&&deli.some(x=>x.id===memory.deliveryManId)&&(!routes.length||routes.includes(memory.deliveryManId)))return memory.deliveryManId;
      if(routes.length===1)return routes[0];
      if(deli.length===1)return deli[0].id;
      return '';
    })();
    const openBalances=customerOpenBalance();
    const routeNameFor=c=>{const linked=deli.find(d=>d.id===c.deliveryManId);return String((c.routeName&&String(c.routeName).trim())||linked?.name||'').trim();};
    const regionFor=c=>String(c.city||c.erp?.region||c.village||'').trim();
    const customerTag=c=>{const route=routeNameFor(c),region=regionFor(c);return `${route?` — ${route}`:''}${region?` · ${region}`:''}`;};
    const scopeLabel=salesperson?'your invoices':deliveryperson?'your route':supervisor?'your team routes':'the records you can see';
    const custOwedLine=(cid)=>{
      if(!cid)return `Each customer shows the amount they owe on ${scopeLabel} — pick one to see full details.`;
      const c=findById(KEYS.cust,cid);if(!c)return '';
      const entry=openBalances[cid];
      if(!entry)return `${c.name}${customerTag(c)} — no open balance on ${scopeLabel}.`;
      return `${c.name}${customerTag(c)} owes ${UI.formatMoney(entry.due)} across ${entry.count} open invoice${entry.count===1?'':'s'} on ${scopeLabel}.`;
    };
    const orderedCustomers=()=>{
      if(!smart)return cust;
      return cust.slice().sort((a,b)=>{
        if(a.id===memory.customerId)return -1;if(b.id===memory.customerId)return 1;
        const ca=usage[a.id]||0,cb=usage[b.id]||0;
        if(ca!==cb)return cb-ca;
        return String(a.name||'').localeCompare(String(b.name||''));
      });
    };
    const restrictedSalesEdit=!!(r&&(salesperson||deliveryperson||supervisor));
    const assignedRoutes=Data.list(KEYS.assign).filter(a=>a.salesmanId===current?.profileId).map(a=>a.deliveryManId);
    const routeList=salesperson?deli.filter(d=>assignedRoutes.includes(d.id)):deli;
    const salesmanField=Auth.can('manageRoutes')?`<div class="form-group"><label>DSR *</label><select id="fSales">${options(KEYS.sales,r?r.salesmanId:suggestedSales,'Select DSR…')}</select></div>`:supervisor?`<div class="form-group"><label>DSR *</label><select id="fSales" ${restrictedSalesEdit?'disabled':''}><option value="">${teamSales.length?'Select DSR…':'No DSRs on your team routes yet'}</option>${teamSales.map(x=>`<option value="${x.id}" ${(r?r.salesmanId:suggestedSales)===x.id?'selected':''}>${UI.escapeHtml(x.name)}</option>`).join('')}</select><p class="hint">DSRs assigned to your team routes${smart?' — suggested automatically':''}.</p></div>`:deliveryperson?`<div class="form-group"><label>DSR *</label><select id="fSales" ${restrictedSalesEdit?'disabled':''}><option value="">${routeSales.length?'Select DSR…':'No DSR assigned to your route yet'}</option>${routeSales.map(x=>`<option value="${x.id}" ${(r?r.salesmanId:suggestedSales)===x.id?'selected':''}>${UI.escapeHtml(x.name)}</option>`).join('')}</select>${smart?'<p class="hint">Only DSRs on your route — suggested automatically.</p>':''}</div>`:`<div class="form-group"><label>Your DSR profile</label><div class="readonly-profile">${UI.escapeHtml(sales.find(s=>s.id===current?.profileId)?.name||current?.fullName||'Assigned profile')}</div><input type="hidden" id="fSales" value="${UI.escapeHtml(current?.profileId||'')}"></div>`;
    const deliveryField=Auth.can('manageRoutes')?`<div class="form-group"><label>Delivery Man *</label><select id="fDeli" ${restrictedSalesEdit?'disabled':''}>${options(KEYS.deli,r?r.deliveryManId:suggestedDelivery,'Select delivery route…')}</select></div>`:supervisor?`<div class="form-group"><label>Team delivery route *</label><select id="fDeli" ${restrictedSalesEdit?'disabled':''}><option value="">${teamRoutes.length?'Select delivery route…':'No routes in your team'}</option>${teamRoutes.map(d=>`<option value="${d.id}" ${(r?r.deliveryManId:suggestedDelivery)===d.id?'selected':''}>${UI.escapeHtml(d.name)}</option>`).join('')}</select></div>`:deliveryperson?`<div class="form-group"><label>Your delivery route</label><div class="readonly-profile">${UI.escapeHtml(deli.find(d=>d.id===current?.profileId)?.name||current?.fullName||'Your route')}</div><input type="hidden" id="fDeli" value="${UI.escapeHtml(current?.profileId||'')}"></div>`:`<div class="form-group"><label>Assigned Delivery Route *</label><select id="fDeli" ${restrictedSalesEdit?'disabled':''}><option value="">Select delivery route…</option>${routeList.map(d=>`<option value="${d.id}" ${(r?r.deliveryManId:suggestedDelivery)===d.id?'selected':''}>${UI.escapeHtml(d.name)}</option>`).join('')}</select></div>`;
    const paidByField=!r&&!salesperson&&!deliveryperson&&!supervisor&&Auth.can('collectPayment')
      ?`<div class="form-group"><label>Initial cash received by</label><select id="fPaidBy"><option value="delivery">Delivery man (selected route)</option><option value="salesman">DSR salesman (selected)</option><option value="office">Office / admin</option></select></div>`
      :`<div class="form-group"><label>Payment recording</label><div class="readonly-profile">${r?'Use Collect or Record Payment.':'Delivery staff record collections.'}</div><input type="hidden" id="fPaidBy" value="office"></div>`;
    const today=Data.today();
    const body=`
      <div class="form-row">
        <div class="form-group"><label>Customer *</label><select id="fCust" ${restrictedSalesEdit?'disabled':''}><option value="">${cust.length?'Select customer…':'No customers yet'}</option>${orderedCustomers().map(x=>{const due=openBalances[x.id];return `<option value="${x.id}" ${x.id===(r?r.customerId:(smart?memory.customerId:''))?'selected':''}>${UI.escapeHtml(x.name)}${UI.escapeHtml(customerTag(x))}${due?` · ${UI.formatMoney(due.due)} due`:''}</option>`;}).join('')}</select><input type="text" id="fCustNew" class="mt-8" placeholder="Or type a new customer name" ${(restrictedSalesEdit||supervisor)?'hidden':''}><p class="hint" id="custOwedHint">${custOwedLine(r?r.customerId:(smart?memory.customerId:''))}</p>${smart?(deliveryperson?'<p class="hint">Suggested from your route — pick a customer or type a new name to add one.</p>':'<p class="hint">Suggestions follow your recent work — change anything freely.</p>'):''}</div>
        ${salesmanField}
      </div>
      <div class="form-row">
        ${deliveryField}
        <div class="form-group"><label>Invoice No.</label><input type="text" id="fInv" value="${r?UI.escapeHtml(r.invoice):''}" placeholder="Auto-generated if blank" ${restrictedSalesEdit?'readonly':''}></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Amount *</label><input type="number" id="fAmt" min="0" step="0.01" value="${r?r.amount:''}" placeholder="0.00" ${restrictedSalesEdit?'readonly':''}></div>
        <div class="form-group"><label>${r?'Cash paid (recorded)':'Initial cash paid'}</label><input type="number" id="fPaid" min="0" step="0.01" value="${r?r.paid:0}" ${(r||salesperson||deliveryperson||supervisor||!Auth.can('collectPayment'))?'readonly':''}><div class="hint">${r?'Later payments: use Collect or Record Payment.':(salesperson||deliveryperson||supervisor)?'Create the order first, then record cash with Collect.':Auth.can('collectPayment')?'Creates a payment record for the chosen collector.':'Your role cannot collect.'}</div></div>
      </div>
      ${paidByField}
      <div class="form-row">
        <div class="form-group"><label>Due Date</label><input type="date" id="fDue" value="${r?r.dueDate:today}"></div>
        <div class="form-group"><label>Reference</label><input type="text" id="fRef" value="${r?UI.escapeHtml(r.reference||''):''}" placeholder="PO / receipt ref"></div>
      </div>
      <div class="form-group"><label>Notes</label><textarea id="fNotes" rows="2" placeholder="Optional">${r?UI.escapeHtml(r.notes||''):''}</textarea></div>`;
    UI.openModal(r?'Edit Receivable':'New Receivable',body,()=>{
      const amt=Data.num($('#fAmt').value),paid=r?Data.num(r.paid):(Auth.can('collectPayment')?Data.num($('#fPaid').value):0);
      const newName=Data.sanitizeName($('#fCustNew').value);
      let customerId=$('#fCust').value;
      if(newName){
        if(missingCustomerName(newName)){UI.toast('Enter a real customer name','error');return false;}
        const nc=Data.upsert(KEYS.cust,{id:Data.uid(),name:newName,phone:'',email:'',address:'',city:'',group:'Retail',creditLimit:0,termsDays:Config.get('termsDays')||30,owes:0,status:'active',created:Data.today()});
        customerId=nc.id;
      }
      if(!customerId){UI.toast('Please choose or enter a customer','error');return false;}
      const salesmanId=salesperson?current.profileId:$('#fSales').value;
      const deliveryManId=$('#fDeli').value;
      if(!salesmanId){UI.toast('Choose a DSR before saving this receivable','error');return false;}
      if(!deliveryManId){UI.toast('Choose a delivery route before saving this receivable','error');return false;}
      if(!Data.list(KEYS.assign).some(a=>a.salesmanId===salesmanId&&a.deliveryManId===deliveryManId)){
        UI.toast('Assign this DSR to the selected delivery route first','error');return false;
      }
      const opening=!!(r&&r.isOpeningBalance);
      if(amt<=0&&!opening){UI.toast('Amount must be greater than zero','error');return false;}
      if(paid>amt&&!opening){UI.toast('Paid cannot exceed amount','error');return false;}
      const goodsReturned=Data.list(KEYS.pay).filter(p=>p.receivableId===(r?.id||'')&&p.type==='goods_return').reduce((sum,p)=>sum+(p.amount||0),0);
      const balance=r&&amt===r.amount&&paid===r.paid?r.balance:Math.max(0,amt-paid-goodsReturned);
      const rec=Data.normalizeRecord({
        id:r?r.id:Data.uid(),
        invoice:$('#fInv').value,
        customerId,salesmanId,deliveryManId,
        amount:amt,paid,balance,
        dueDate:$('#fDue').value,created:r?r.created:Data.today(),sourceDate:r?r.sourceDate||'':'',
        isOpeningBalance:r?!!r.isOpeningBalance:false,
        reference:$('#fRef').value,notes:$('#fNotes').value,
        status:balance<=0?'paid':Data.statusFor(amt,paid,$('#fDue').value)
      },Data.today());
      Data.upsert(KEYS.rcv,rec);
      if(!r&&paid>0){
        const by=$('#fPaidBy')?.value||'office';
        const d=deli.find(x=>x.id===deliveryManId),s=sales.find(x=>x.id===salesmanId);
        let collectorRole='admin',collectorProfileId='',collectorName=current?.fullName||'Office';
        if(by==='delivery'&&d){collectorRole='deliveryman';collectorProfileId=d.id;collectorName=d.name;}
        else if(by==='salesman'&&s){collectorRole='salesman';collectorProfileId=s.id;collectorName=s.name;}
        else if(current){collectorRole=current.role;collectorProfileId=current.profileId||'';collectorName=current.fullName||current.username||'Office';}
        Data.upsert(KEYS.pay,{id:Data.uid(),receivableId:rec.id,amount:paid,type:'cash',method:'Cash',date:rec.created||Data.today(),reference:rec.reference||rec.invoice,notes:'Initial payment recorded with receivable',collectorUserId:current?.id||'',collectorName,collectorProfileId,collectorRole,createdBy:current?.id||'',createdAt:new Date().toISOString()});
        Data.audit('payment','receivable',rec.id,'Initial payment '+UI.formatMoney(paid)+' recorded for '+rec.invoice+' by '+collectorName);
      }
      Data.audit(r?'update':'create','receivable',rec.id,(r?'Updated ':'Created ')+rec.invoice);
      if(smart)saveFormMemory({customerId,salesmanId,deliveryManId});
      UI.toast(r?'Receivable updated':'Receivable created','success');
      render();
      return true;
    },undefined,id?'Save Changes':'Create');
    const custSelect=$('#fCust');
    if(custSelect&&!restrictedSalesEdit){
      custSelect.addEventListener('change',()=>{
        const hint=$('#custOwedHint');if(hint)hint.textContent=custOwedLine(custSelect.value);
        const c=findById(KEYS.cust,custSelect.value);
        if(!c)return;
        const s=$('#fSales'),d=$('#fDeli');
        if(c.salesmanId&&s&&!s.disabled&&[...s.options].some(o=>o.value===c.salesmanId))s.value=c.salesmanId;
        if(c.deliveryManId&&d&&!d.disabled&&[...d.options].some(o=>o.value===c.deliveryManId))d.value=c.deliveryManId;
      });
    }
  };

  const collectPayment=(id)=>{
    if(!Auth.can('collectPayment')){UI.toast('Your account cannot record payments.','warn');return;}
    if(!id){
      const cust=Data.list(KEYS.cust),rows=Data.list(KEYS.rcv).filter(x=>(x.balance||0)>0).map(r=>({r,c:cust.find(y=>y.id===r.customerId)})).sort((a,b)=>String(a.c?.name||'').localeCompare(String(b.c?.name||''))||String(a.r.invoice||'').localeCompare(String(b.r.invoice||'')));
      if(!rows.length){UI.toast('There are no outstanding invoices to collect.','info');return;}
      const totalDue=rows.reduce((sum,x)=>sum+(x.r.balance||0),0);
      const current=Auth.currentUser();
      const deliList=Data.list(KEYS.deli);
      const routeOf=c=>{const linked=deliList.find(d=>d.id===c?.deliveryManId);return String((c?.routeName&&String(c.routeName).trim())||linked?.name||'').trim();};
      const opts=()=>{const q=($('#payPickSearch')?.value||'').toLowerCase();return rows.filter(({r,c})=>`${r.invoice} ${c?c.name:''} ${c?c.phone:''} ${routeOf(c)}`.toLowerCase().includes(q)).map(({r,c})=>`<option value="${r.id}">${UI.escapeHtml(c?c.name:'—')}${routeOf(c)?` — ${UI.escapeHtml(routeOf(c))}`:''} · ${UI.escapeHtml(r.invoice)} · ${UI.formatMoney(r.balance)}</option>`).join('')||'<option value="">No matching outstanding invoice</option>';};
      const body=`<div class="pay-summary"><div><div class="ps-label">Your outstanding invoices</div><div class="ps-val">${rows.length}</div></div><div><div class="ps-label">Total to collect</div><div class="ps-val accent">${UI.formatMoney(totalDue)}</div></div></div>
        <div class="form-group"><label>Find invoice or customer</label><input type="search" id="payPickSearch" placeholder="Type invoice, customer or phone"></div>
        <div class="form-group"><label>Outstanding invoice *</label><select id="payPickInvoice">${opts()}</select></div>
        <p class="hint">Only your own outstanding invoices are listed — each customer's exact balance is shown and the amount is filled in for you.</p>`;
      UI.openModal('Record a Payment',body,()=>{const picked=$('#payPickInvoice')?.value;if(!picked){UI.toast('Choose an outstanding invoice','error');return false;}UI.closeModal();setTimeout(()=>collectPayment(picked),30);return false;},undefined,'Continue');
      const search=$('#payPickSearch');if(search)search.oninput=()=>{const sel=$('#payPickInvoice');if(sel)sel.innerHTML=opts();};
      return;
    }
    const r=findById(KEYS.rcv,id);if(!r)return;
    const c=findById(KEYS.cust,r.customerId),current=Auth.currentUser();
    if(r.balance<=0){UI.toast('This invoice is already fully paid','info');return;}
    const methods=Config.getList('paymentMethods');
    const body=`
      <div class="pay-summary">
        <div><div class="ps-label">Invoice</div><div class="ps-val">${UI.escapeHtml(r.invoice)}</div></div>
        <div><div class="ps-label">Customer</div><div class="ps-val">${UI.escapeHtml(c?c.name:'—')}</div></div>
        <div><div class="ps-label">Balance</div><div class="ps-val accent">${UI.formatMoney(r.balance)}</div></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label id="pAmountLabel">Cash collected *</label><input type="number" id="pAmt" min="0" step="0.01" value="${r.balance.toFixed(2)}"></div>
        <div class="form-group"><label>Collection type</label><select id="pType"><option value="cash">Cash / payment</option><option value="goods_return">Returned goods</option></select></div>
      </div>
      <div class="form-group" id="pMethodGroup"><label>Payment method</label><select id="pMethod">${listOptions(methods)}</select></div>
      <div class="form-row" id="pReturnGroup" hidden>
        <div class="form-group"><label>Returned item *</label><input id="pReturnItem" maxlength="160" placeholder="Product or item name"></div>
        <div class="form-group"><label>Quantity *</label><input id="pReturnQuantity" type="number" min="0.01" step="0.01" placeholder="0"></div>
      </div>
      <div class="form-group" id="pReasonGroup" hidden><label>Return reason *</label><input id="pReturnReason" maxlength="300" placeholder="Damaged, expired, customer rejected…"></div>
      <div class="form-row">
        <div class="form-group"><label>Date</label><input type="date" id="pDate" value="${Data.today()}"></div>
        <div class="form-group"><label>Reference</label><input type="text" id="pRef" placeholder="Receipt no."></div>
      </div>
      <div class="form-group"><label>Notes</label><textarea id="pNotes" rows="2"></textarea></div>`;
    const typeSelect=()=>{const isReturn=$('#pType')?.value==='goods_return';$('#pReturnGroup').hidden=!isReturn;$('#pReasonGroup').hidden=!isReturn;$('#pMethodGroup').hidden=isReturn;$('#pAmountLabel').textContent=isReturn?'Credit for returned goods *':'Cash collected *';};
    UI.openModal('Collect Cash or Record Returned Goods',body,()=>{
      const amt=Data.num($('#pAmt').value);
      if(amt<=0){UI.toast('Enter a valid amount','error');return false;}
      if(amt>r.balance){UI.toast('Amount exceeds balance','error');return false;}
      const type=$('#pType').value,returnItem=Data.sanitizeText($('#pReturnItem').value),returnReason=Data.sanitizeText($('#pReturnReason').value),returnQuantity=Data.num($('#pReturnQuantity').value);
      if(type==='goods_return'&&(!returnItem||!returnReason||returnQuantity<=0)){UI.toast('Enter the item, quantity and reason for the return.','error');return false;}
      const pay={id:Data.uid(),receivableId:id,amount:amt,type,method:type==='goods_return'?'Goods Return':$('#pMethod').value,date:$('#pDate').value||Data.today(),reference:Data.sanitizeText($('#pRef').value),notes:Data.sanitizeText($('#pNotes').value),returnItem,returnQuantity,returnReason,collectorUserId:current?.id||'',collectorName:current?.fullName||current?.username||'Office',collectorProfileId:current?.profileId||'',collectorRole:current?.role||'admin',createdBy:current?.id||'',createdAt:new Date().toISOString()};
      if(Data.serverMode){
        Data.recordServerPayment(pay).then(result=>{UI.toast(result&&result.queued?'Saved offline — will sync automatically':(type==='goods_return'?'Returned goods recorded':'Cash collection recorded'),'success');render();}).catch(error=>UI.toast(error.message,'error'));
        return true;
      }
      if(type==='cash')r.paid=(r.paid||0)+amt;r.balance=Math.max(0,(r.balance||0)-amt);r.status=r.balance<=0?'paid':'partial';
      Data.upsert(KEYS.rcv,r);
      const pays=Data.list(KEYS.pay);pays.unshift(pay);Data.set(KEYS.pay,pays);
      Data.audit(type==='goods_return'?'goods_return':'payment','receivable',id,(type==='goods_return'?'Returned '+returnQuantity+' × '+returnItem+' worth ':'Collected ')+UI.formatMoney(amt)+' for '+r.invoice);
      UX.toastUndo((type==='goods_return'?'Return credit ':'Payment of ')+UI.formatMoney(amt)+' recorded',()=>{
        if(type==='cash')r.paid-=amt;r.balance+=amt;r.status=r.balance<=0?'paid':'partial';Data.upsert(KEYS.rcv,r);
        Data.set(KEYS.pay,Data.list(KEYS.pay).filter(p=>p.id!==pay.id));render();
      });
      render();
      return true;
    },undefined,'Save Collection');
    $('#pType').onchange=typeSelect;
  };

  const updateDelivery=(id)=>{
    const user=Auth.currentUser(),r=findById(KEYS.rcv,id);
    if(!r)return;
    if(!Auth.can('updateDeliveryStatus')){UI.toast('Your account cannot update delivery progress.','warn');return;}
    if(user.role==='deliveryman'&&r.deliveryManId!==user.profileId){UI.toast('This order is not assigned to your delivery route.','warn');return;}
    const statuses=[['pending','Awaiting delivery'],['out_for_delivery','Out for delivery'],['delivered','Delivered'],['partially_delivered','Partially delivered'],['returned','Returned to warehouse']];
    const current=r.deliveryStatus||(r.isOpeningBalance?'delivered':'pending');
    const body=`<div class="record-detail-grid"><div><span>Invoice</span><strong>${UI.escapeHtml(r.invoice)}</strong></div><div><span>Customer</span><strong>${UI.escapeHtml(findById(KEYS.cust,r.customerId)?.name||'—')}</strong></div></div><div class="form-group"><label>Delivery progress *</label><select id="deliveryStatusChoice">${statuses.map(([value,label])=>`<option value="${value}" ${value===current?'selected':''}>${label}</option>`).join('')}</select></div><div class="form-group"><label>Delivery note</label><textarea id="deliveryStatusNote" rows="3" maxlength="500" placeholder="Delivery result or exception">${UI.escapeHtml(r.deliveryNotes||'')}</textarea></div><p class="hint">Delivery updates are logged with the account and exact update time. Money collection is recorded separately.</p>`;
    UI.openModal('Update Delivery Progress',body,()=>{
      const deliveryStatus=$('#deliveryStatusChoice').value,deliveryNotes=Data.sanitizeText($('#deliveryStatusNote').value),deliveredAt=Data.today();
      if(Data.serverMode){Auth.updateDeliveryStatus({receivableId:id,deliveryStatus,deliveryNotes,deliveredAt}).then(async()=>{await Data.refreshServerData();UI.toast('Delivery status updated','success');render();}).catch(error=>UI.toast(error.message,'error'));return true;}
      r.deliveryStatus=deliveryStatus;r.deliveryNotes=deliveryNotes;r.deliveryUpdatedAt=new Date().toISOString();r.deliveredAt=['delivered','partially_delivered'].includes(deliveryStatus)?deliveredAt:r.deliveredAt;Data.upsert(KEYS.rcv,r);Data.audit('delivery_status','receivable',id,`${r.invoice}: delivery status ${current} → ${deliveryStatus}${deliveryNotes?'; '+deliveryNotes:''}`);render();UI.toast('Delivery status updated','success');return true;
    },undefined,'Save Progress');
  };

  const viewReceivable=(id)=>{
    const r=findById(KEYS.rcv,id);if(!r)return;
    const customer=findById(KEYS.cust,r.customerId),salesman=findById(KEYS.sales,r.salesmanId),delivery=findById(KEYS.deli,r.deliveryManId);
    const trail=(Data.list(KEYS.audit)||[]).filter(a=>String(a.entityId)===r.id).sort((a,b)=>String(b.timestamp).localeCompare(String(a.timestamp))).slice(0,6);
    const trailHtml=trail.length?`<div class="activity-trail"><div class="ol-label">Activity</div>${trail.map(a=>`<div class="trail-row"><span class="trail-action">${UI.escapeHtml(a.action)}</span><span class="trail-user">${UI.escapeHtml(a.user||'—')}</span><span class="trail-time">${UI.escapeHtml(UI.formatDate(a.timestamp))}</span>${a.details?`<small>${UI.escapeHtml(a.details)}</small>`:''}</div>`).join('')}</div>`:'';
    const minePays=(Data.list(KEYS.pay)||[]).filter(p=>String(p.receivableId)===String(r.id)).sort((a,b)=>String(b.date||b.createdAt||'').localeCompare(String(a.date||a.createdAt||'')));
    const payHtml=minePays.length?`<div class="pay-trail"><div class="ol-label">Payments & goods credits on this invoice (${minePays.length})</div>${minePays.map(p=>{const isRet=p.type==='goods_return';return `<div class="pay-trail-row"><span class="ptr-when">${p.date?UI.formatDate(p.date):'—'}</span><span class="ptr-what">${isRet?`Goods return · ${UI.escapeHtml(p.returnItem||'item')}${p.returnQuantity?` × ${UI.escapeHtml(String(p.returnQuantity))}`:''}`:UI.escapeHtml(p.method||'Cash')}${p.reference?` · ${UI.escapeHtml(p.reference)}`:''}</span><span class="ptr-who">${UI.escapeHtml(p.collectorName||'—')}</span><b class="ptr-amt">${UI.formatMoney(p.amount)}</b><span class="ptr-actions"><button class="btn-outline btn-sm" onclick="App.viewPayment('${p.id}')">Info</button>${canEditPayment(p)?`<button class="btn-success btn-sm" onclick="App.editPayment('${p.id}')">Edit</button><button class="btn-danger btn-sm" onclick="App.deletePayment('${p.id}')">Del</button>`:''}</span></div>`;}).join('')}</div>`:'';
    const body=`<div class="pay-summary"><div><div class="ps-label">Invoice</div><div class="ps-val">${UI.escapeHtml(r.invoice)}</div></div><div><div class="ps-label">Status</div><div class="ps-val">${UI.escapeHtml(Data.effectiveStatus(r))}</div></div><div><div class="ps-label">Balance</div><div class="ps-val accent">${UI.formatMoney(r.balance)}</div></div></div><div class="record-detail-grid"><div><span>Customer</span><strong>${UI.escapeHtml(customer?.name||'Unknown Customer')}</strong></div><div><span>DSR</span><strong>${UI.escapeHtml(salesman?.name||'—')}</strong></div><div><span>Delivery route</span><strong>${UI.escapeHtml(delivery?.name||'—')}</strong></div><div><span>${r.isOpeningBalance?'Opening date':'Date'}</span><strong>${r.created?UI.formatDate(r.created):'—'}</strong></div>${r.sourceDate?`<div><span>Source sheet date</span><strong>${UI.formatDate(r.sourceDate)}</strong></div>`:''}<div><span>Original amount</span><strong>${UI.formatMoney(r.amount)}</strong></div><div><span>Paid</span><strong>${UI.formatMoney(r.paid)}</strong></div><div><span>Due date</span><strong>${r.dueDate?UI.formatDate(r.dueDate):'—'}</strong></div><div><span>Reference</span><strong>${UI.escapeHtml(r.reference||'—')}</strong></div><div><span>Notes</span><strong>${UI.escapeHtml(r.notes||'—')}</strong></div></div>${payHtml}${trailHtml}`;
    UI.openModal('Receivable Details',body,()=>true,'Close','',{hideSave:true});
  };

  const deleteReceivable=(id)=>{
    if(!Auth.can('admin')){UI.toast('Only an administrator can delete receivables.','warn');return;}
    const r=findById(KEYS.rcv,id);if(!r)return;
    UX.confirmModal('Delete Receivable','Delete '+r.invoice+' and its payments? You can undo right after.',()=>{
      if(Data.serverMode){
        Data.deleteRecords('rcv',[id]).then(()=>{
          UX.toastUndo('Receivable deleted',async()=>{Data.upsert(KEYS.rcv,r);await Data.refreshServerData();render();});
          render();
        }).catch(error=>UI.toast(error.message,'error'));
        return;
      }
      Data.remove(KEYS.rcv,id);Data.audit('delete','receivable',id,'Deleted '+r.invoice);
      UX.toastUndo('Receivable deleted',()=>{Data.upsert(KEYS.rcv,r);render();});
      render();
    },{confirmLabel:'Delete'});
  };

  // ---------------- Physical guided tour (spotlight coach marks) ----------------
  const tourSteps=()=>{
    const role=(Auth.currentUser()||{}).role;
    const nav=p=>`.nav-item[data-view="${p}"]`;
    const base=[{title:'Welcome to Guled Credit Management',text:'I am your guide. I will point at real buttons on your screen — try them as we go. Nothing is saved during this tour.',center:true}];
    if(['super_admin','admin'].includes(role)){
      return [...base,
        {title:'Everything starts with the debt',text:'Open Receivables — every invoice and balance lives here.',page:'dashboard',target:nav('receivables'),position:'right'},
        {title:'Try it — press the button',text:'Press + New Receivable. Smart defaults will pick your team; in the tour nothing is saved.',page:'receivables',target:'#rcvAdd',action:{selector:'#rcvAdd',after:'closeModal'},position:'bottom'},
        {title:'One Actions button per row',text:'When an invoice exists, this ⋯ Actions button holds collect, delivery, edit, print and delete — so rows stay short.',page:'receivables',target:'#rcvTable tbody .row-action-trigger',position:'top',fallbackText:'No invoices yet — the same ⋯ button appears once your first invoice is created.'},
        {title:'Your daily to-dos',text:'The bell collects overdue invoices, backups, shortage and security alerts — one tap opens the right page.',page:'dashboard',target:'#notifyBtn',position:'bottom'},
        {title:'Watch the numbers',text:'Reports turns collections into weekly charts, DSR rankings and a risk watchlist.',page:'dashboard',target:nav('reports'),position:'right'},
        {title:'Make it yours',text:'Theme, language, glass fluidity and your profile live in Settings. That is the whole tour — enjoy!',page:'dashboard',target:nav('settings'),position:'right'}
      ];
    }
    if(role==='supervisor'){
      return [...base,
        {title:'Your team, your routes',text:'Open Receivables — everything you see is scoped to your team routes.',page:'dashboard',target:nav('receivables'),position:'right'},
        {title:'Try it — record on your route',text:'Press + New Receivable: routes and DSRs are pre-selected from your team. Nothing is saved during the tour.',page:'receivables',target:'#rcvAdd',action:{selector:'#rcvAdd',after:'closeModal'},position:'bottom'},
        {title:'Collect from the row',text:'The ⋯ Actions button collects cash, prints receipts or updates delivery for that invoice.',page:'receivables',target:'#rcvTable tbody .row-action-trigger',position:'top',fallbackText:'No invoices on your routes yet — the ⋯ button appears with your first invoice.'},
        {title:'Team performance',text:'Reports shows your team\'s collections, DSR rankings and route standings.',page:'dashboard',target:nav('reports'),position:'right'},
        {title:'Pocket it',text:'Install the app and set the theme in Settings — then you are done!',page:'dashboard',target:nav('settings'),position:'right'}
      ];
    }
    if(['deliveryman','salesman'].includes(role)){
      return [...base,
        {title:'Record as you work',text:'Cover Receivables first — your own orders and balances only.',page:'dashboard',target:nav('receivables'),position:'right'},
        {title:'Try it — new receivable',text:'Press + New Receivable. Your profile and route fill in automatically and customers show exactly what they owe you.',page:'receivables',target:'#rcvAdd',action:{selector:'#rcvAdd',after:'closeModal'},position:'bottom'},
        {title:'Collect in two taps',text:'On your invoice row, ⋯ Actions → Collect lists only your outstanding invoices with exact balances.',page:'receivables',target:'#rcvTable tbody .row-action-trigger',position:'top',fallbackText:'The ⋯ button appears as soon as you have one invoice.'},
        {title:'Stay ahead',text:'The bell reminds you about overdue customers on your route.',page:'dashboard',target:'#notifyBtn',position:'bottom'},
        {title:'Your style',text:'Toggle the theme here, and open Settings for language, glass and your password.',page:'dashboard',target:'#themeBtn',position:'right'}
      ];
    }
    return [...base,
      {title:'Your private statement',text:'Open Statements — you only ever see your own invoices, payments and balance.',page:'dashboard',target:nav('statements'),position:'right'},
      {title:'Pick yourself',text:'Choose Customer, then your name, and read the running balance line by line.',page:'statements',target:'#statementType',position:'bottom'},
      {title:'Save or print',text:'Print / Save PDF opens a preview you can print or save to your device.',page:'statements',target:'#statementPrint',position:'top'},
      {title:'Your preferences',text:'Theme, language and your password live in Settings.',page:'dashboard',target:'#themeBtn',position:'right'}
    ];
  };
  let coachState=null;
  const coachCleanup=()=>{
    if(!coachState)return;
    if(coachState.actionHandler)document.removeEventListener('click',coachState.actionHandler,true);
    if(coachState.keyHandler)document.removeEventListener('keydown',coachState.keyHandler,true);
    const root=$('#coachRoot');
    if(root)root.remove();
    coachState=null;
  };
  const coachRender=(index)=>{
    const steps=tourSteps();
    const stepIndex=Math.min(Math.max(0,index),steps.length-1);
    const step=steps[stepIndex];
    coachCleanup();
    const root=document.createElement('div');
    root.id='coachRoot';
    root.className='coach-root';
    root.innerHTML='<div class="coach-dim"></div><div class="coach-hole" hidden></div><div class="coach-card" role="dialog" aria-modal="true"><div class="coach-eyebrow"></div><h3 class="coach-title"></h3><p class="coach-text"></p><div class="coach-foot"><span class="coach-progress"></span><div class="coach-actions"><button type="button" class="btn-outline btn-sm coach-skip">Skip</button><button type="button" class="btn-outline btn-sm coach-back">Back</button><button type="button" class="btn-primary btn-sm coach-next">Next</button></div></div></div><div class="coach-arrow" hidden></div>';
    document.body.appendChild(root);
    const place=()=>{
      const hole=root.querySelector('.coach-hole');
      const card=root.querySelector('.coach-card');
      const arrow=root.querySelector('.coach-arrow');
      let target=null;
      if(step.center||!step.target)target=null;
      else{try{target=document.querySelector(step.target);}catch(e){}}
      if(!target){
        hole.hidden=true;arrow.hidden=true;
        root.querySelector('.coach-dim').hidden=false;
        card.classList.add('center');
        card.style.left='50%';card.style.top='50%';card.style.transform='translate(-50%,-50%)';
        return;
      }
      root.querySelector('.coach-dim').hidden=true;
      try{target.scrollIntoView({block:'center',behavior:'smooth'});}catch(e){}
      const rect=target.getBoundingClientRect();
      const pad=8;
      hole.hidden=false;
      hole.classList.add('snap');
      hole.style.left=(rect.left-pad)+'px';
      hole.style.top=(rect.top-pad)+'px';
      hole.style.width=(rect.width+pad*2)+'px';
      hole.style.height=(rect.height+pad*2)+'px';
      requestAnimationFrame(()=>hole.classList.remove('snap'));
      const cardWidth=Math.min(340,window.innerWidth-32);
      let left=rect.left+rect.width/2-cardWidth/2;
      let top=rect.bottom+18;
      let placeTop=false;
      if(top+260>window.innerHeight-16&&rect.top>270){top=rect.top-18;placeTop=true;}
      left=Math.max(16,Math.min(left,window.innerWidth-cardWidth-16));
      top=Math.max(16,Math.min(top,window.innerHeight-220));
      card.classList.remove('center');
      card.style.width=cardWidth+'px';
      card.style.left=left+'px';
      card.style.top=top+'px';
      card.style.transform='none';
      arrow.hidden=false;
      const ax=Math.max(24,Math.min(rect.left+rect.width/2-left,cardWidth-24));
      if(placeTop){arrow.style.left=(left+ax)+'px';arrow.style.top=(top-10)+'px';arrow.classList.add('up');}
      else{arrow.style.left=(left+ax)+'px';arrow.style.top=(top-10)+'px';arrow.classList.remove('up');}
    };
    root.querySelector('.coach-eyebrow').textContent=`Guided tour · ${stepIndex+1} of ${steps.length}`;
    root.querySelector('.coach-title').textContent=step.title;
    root.querySelector('.coach-text').textContent=step.text;
    root.querySelector('.coach-progress').innerHTML=steps.map((x,i)=>`<span class="coach-dot ${i<=stepIndex?'done':''} ${i===stepIndex?'on':''}"></span>`).join('');
    const backBtn=root.querySelector('.coach-back');
    const nextBtn=root.querySelector('.coach-next');
    const skipBtn=root.querySelector('.coach-skip');
    backBtn.hidden=stepIndex===0;
    nextBtn.textContent=stepIndex===steps.length-1?'Finish':'Next';
    if(step.action)nextBtn.textContent='Skip this step';
    skipBtn.onclick=()=>{coachCleanup();UI.toast('You can replay the tour any time from Help.','info');};
    backBtn.onclick=()=>coachRender(stepIndex-1);
    nextBtn.onclick=()=>{if(stepIndex===steps.length-1){coachCleanup();UI.toast('Tour complete — you are ready to go!','success');}else coachRender(stepIndex+1);};
    window.applyI18n&&window.applyI18n(root);
    const navigate=()=>{
      if(step.page&&state.page!==step.page){go(step.page);return true;}
      return false;
    };
    const finishPosition=(tries=24)=>{
      const hasTarget=!step.center&&step.target;
      if(hasTarget){
        let el=null;try{el=document.querySelector(step.target);}catch(e){}
        if(!el){
          if(tries>0){setTimeout(()=>finishPosition(tries-1),120);return;}
          const text=root.querySelector('.coach-text');
          if(text&&step.fallbackText)text.textContent=step.fallbackText;
        }
      }
      place();
    };
    const rerouted=navigate();
    setTimeout(()=>finishPosition(),rerouted?420:30);
    coachState={actionHandler:null,keyHandler:null};
    if(step.action){
      coachState.actionHandler=event=>{
        const picked=event.target.closest&&event.target.closest(step.action.selector);
        if(!picked)return;
        setTimeout(()=>{
          if(step.action.after==='closeModal'){try{UI.closeModal();}catch(e){}}
          setTimeout(()=>coachRender(stepIndex+1),240);
        },850);
      };
      document.addEventListener('click',coachState.actionHandler,true);
    }
    coachState.keyHandler=event=>{
      if(event.key==='Escape'){event.preventDefault();coachCleanup();}
      else if(event.key==='ArrowRight'&&!step.action){event.preventDefault();nextBtn.click();}
      else if(event.key==='ArrowLeft'&&stepIndex>0){event.preventDefault();backBtn.click();}
    };
    document.addEventListener('keydown',coachState.keyHandler,true);
    const onResize=()=>place();
    window.addEventListener('resize',onResize,{once:true});
    setTimeout(()=>{const next=root.querySelector('.coach-next');if(next)next.focus({preventScroll:true});},60);
  };
  const openTour=(step=0)=>{
    coachCleanup();
    coachRender(step);
  };

  const balanceMathIssues=()=>{
    const pays=Data.list(KEYS.pay)||[];
    const returnsBy={};
    pays.forEach(p=>{if(p.type==='goods_return'){const rid=String(p.receivableId||'');returnsBy[rid]=(returnsBy[rid]||0)+Number(p.amount||0);}});
    const rows=[];
    Data.list(KEYS.rcv).forEach(r=>{
      const amount=Number(r.amount||0),paid=Number(r.paid||0),ret=returnsBy[String(r.id)]||0;
      const expected=Math.round((amount-paid-ret)*100)/100;
      const current=Number(r.balance||0);
      const drift=Math.round((current-expected)*100)/100;
      if(Math.abs(drift)>=0.5)rows.push({r,expected,drift});
    });
    return {rows,count:rows.length,netDelta:rows.reduce((sum,item)=>sum+item.drift,0)};
  };
  const notifySnapshot=()=>{
    const current=Auth.currentUser()||{};
    const overdue=Data.list(KEYS.rcv).filter(r=>(r.balance||0)>0&&r.dueDate&&r.dueDate<Data.today()).sort((a,b)=>String(a.dueDate||'').localeCompare(String(b.dueDate||'')));
    const security=Data.list(KEYS.audit).filter(a=>a.severity==='alert').slice(0,6);
    const shortages=(Data.list(KEYS.short)||[]).filter(s=>(s.status||'open')==='open');
    const pendingUsers=(state.notifyPendingUsers||[]).slice(0,6);
    const health=Auth.backupHealth?Auth.backupHealth():null;
    const backupIssue=!!(health&&(health.restoreFailed||health.backupStatus==='failed'||health.backupStatus==='error'));
    const pendingDeliveries=(current.role==='deliveryman'||current.role==='supervisor')?Data.list(KEYS.rcv).filter(r=>(r.deliveryStatus||'pending')==='pending').length:0;
    const mathIssues=Auth.can('admin')?balanceMathIssues():{count:0,rows:[],netDelta:0};
    const counts={
      overdue:overdue.length,
      overdueAmount:overdue.reduce((sum,r)=>sum+(r.balance||0),0),
      security:security.length,
      shortages:shortages.length,
      pendingUsers:(state.notifyPendingUsers||[]).length,
      backupIssue:backupIssue?1:0,
      pendingDeliveries,
      mathDrift:mathIssues.count
    };
    counts.total=counts.overdue+counts.security+counts.shortages+counts.pendingUsers+counts.backupIssue+counts.pendingDeliveries+(mathIssues.count?1:0);
    return {current,overdue,security,shortages,pendingUsers,backupIssue,pendingDeliveries,mathIssues,counts};
  };
  const renderNotifyBadge=()=>{
    try{
      const snap=notifySnapshot();
      UI.setBadge('#notifyBadge',snap.counts.total);
      const wrap=$('#notifyWrap');if(wrap)wrap.classList.toggle('has-alerts',snap.counts.total>0);
    }catch(e){}
  };
  const navigateNotif=target=>{
    if(target==='overdue'){if(Auth.canPage('receivables')){go('receivables');const f=$('#rcvFilterStatus');if(f){f.value='overdue';}state.pages.receivables=1;renderReceivables();}else go('statements');}
    else if(target==='settings'){if(Auth.canPage('settings'))go('settings');}
    else if(target==='users'){if(Auth.canPage('users')){go('users');setTimeout(()=>{const f=$('#userStatusFilter');if(f)f.value='password';renderUserManagement(false);},200);}}
    else if(target==='shortages'){if(Auth.canPage('payments'))go('payments');}
    else if(target==='security'){if(Auth.canPage('audit')){go('audit');setTimeout(()=>{const f=$('#auditSeverity');if(f)f.value='alert';state.pages.audit=1;renderAudit();},200);}}
    else if(target==='receivables'){if(Auth.canPage('receivables'))go('receivables');}
  };
  const refreshNotifyUsers=async()=>{
    if(!Auth.can('manageUsers'))return;
    if(state.notifyUsersLoading)return;
    state.notifyUsersLoading=true;
    try{
      const result=await Auth.users();
      state.notifyPendingUsers=(result.users||[]).filter(u=>u.active&&u.mustChangePassword);
    }catch(e){}
    state.notifyUsersLoading=false;
    renderNotifyBadge();
    const menu=$('#notifyMenu');if(menu&&!menu.hidden)renderNotifyMenu();
  };
  const renderNotifyMenu=()=>{
    const menu=$('#notifyMenu');if(!menu)return;
    const snap=notifySnapshot();
    const countEl=$('#nmCount');if(countEl){countEl.textContent=String(snap.counts.total);countEl.dataset.zero=snap.counts.total?'0':'1';}
    const listEl=$('#nmList');if(!listEl)return;
    const row=(icon,title,sub,action,cls='')=>`<button type="button" class="nm-item ${cls}" ${action?`data-notif="${action}"`:''}><span class="nm-icon">${icon}</span><span class="nm-copy"><strong>${UI.escapeHtml(title)}</strong><small>${UI.escapeHtml(sub)}</small></span></button>`;
    const groups=[];
    if(snap.overdue.length){
      groups.push(`<div class="nm-group"><div class="nm-group-title"><span>Overdue invoices</span><b>${snap.overdue.length} · ${UI.formatMoney(snap.counts.overdueAmount)}</b></div>${snap.overdue.slice(0,3).map(r=>{const c=findById(KEYS.cust,r.customerId);return row('!',`${c?c.name:r.invoice} — ${UI.formatMoney(r.balance)}`,`Due ${UI.formatDate(r.dueDate)} · ${r.invoice||''}`,'overdue','danger');}).join('')}${snap.overdue.length>3?`<div class="nm-more">+${snap.overdue.length-3} more overdue</div>`:''}</div>`);
    }
    if(snap.mathIssues&&snap.mathIssues.count){
      groups.push(`<div class="nm-group"><div class="nm-group-title"><span>Balance math check</span><b>${snap.mathIssues.count} row${snap.mathIssues.count===1?'':'s'}</b></div>${row('!',`${snap.mathIssues.count} balance${snap.mathIssues.count===1?'':'s'} differ from DENI − MALIPO`,`Apply the math in Settings → Data Management (net ${UI.formatMoney(snap.mathIssues.netDelta)})`,'settings','warn')}</div>`);
    }
    if(snap.backupIssue){
      groups.push(`<div class="nm-group"><div class="nm-group-title"><span>Backup health</span><b>Attention</b></div>${row('!','Automatic backup needs attention','Open Settings → Data Management to review or retry','settings','danger')}</div>`);
    }
    if(snap.pendingUsers.length){
      groups.push(`<div class="nm-group"><div class="nm-group-title"><span>Password resets pending</span><b>${snap.counts.pendingUsers}</b></div>${snap.pendingUsers.slice(0,3).map(u=>row('i',u.fullName||u.username,`@${u.username} · temporary password not changed yet`,'users')).join('')}</div>`);
    }
    if(snap.shortages.length){
      groups.push(`<div class="nm-group"><div class="nm-group-title"><span>Open worker shortages</span><b>${snap.shortages.length}</b></div>${snap.shortages.slice(0,2).map(s2=>row('i',s2.workerName||'Worker',`${UI.formatMoney(s2.amount||0)} · ${s2.category||'shortage'}`,'shortages')).join('')}</div>`);
    }
    if(snap.security.length){
      groups.push(`<div class="nm-group"><div class="nm-group-title"><span>Recent security events</span><b>${snap.security.length}</b></div>${snap.security.slice(0,2).map(a2=>row('!',String(a2.action||'').replace(/_/g,' '),`${a2.user||''} · ${timeAgo(a2.timestamp)}`,'security','warn')).join('')}</div>`);
    }
    if(snap.pendingDeliveries){
      groups.push(`<div class="nm-group"><div class="nm-group-title"><span>Awaiting delivery</span><b>${snap.pendingDeliveries}</b></div>${row('i','Orders still to deliver',`${snap.pendingDeliveries} order${snap.pendingDeliveries===1?'':'s'} on your route${snap.current?.role==='supervisor'?'s':''}`,'receivables')}</div>`);
    }
    listEl.innerHTML=groups.length?groups.join(''):'<div class="nm-empty"><strong>All caught up</strong><span>No overdue invoices, backups healthy, nothing pending.</span></div>';
    const stamp=$('#nmStamp');if(stamp)stamp.textContent='Updated '+new Date().toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
    $$('#nmList [data-notif]').forEach(btn=>btn.onclick=()=>{closeNotifyMenu();navigateNotif(btn.dataset.notif);});
    try{window.applyI18n&&window.applyI18n(menu);}catch(e){}
  };
  const closeNotifyMenu=()=>{
    const menu=$('#notifyMenu'),btn=$('#notifyBtn');
    if(menu)menu.hidden=true;
    if(btn)btn.setAttribute('aria-expanded','false');
  };
  const openNotifyMenu=()=>{
    const menu=$('#notifyMenu'),btn=$('#notifyBtn');
    if(!menu)return;
    renderNotifyMenu();
    menu.hidden=false;
    if(btn)btn.setAttribute('aria-expanded','true');
    refreshNotifyUsers();
  };
  const openNotifications=async()=>{
    closeNotifyMenu();
    await refreshNotifyUsers();
    const snap=notifySnapshot();
    const {current,overdue,security,shortages,pendingUsers,backupIssue,pendingDeliveries}=snap;
    const item=(title,sub,action,cls='')=>`<button type="button" class="notif-row ${cls}" ${action?`data-notif="${action}"`:''}><div><strong>${UI.escapeHtml(title)}</strong><small>${UI.escapeHtml(sub)}</small></div><span class="notif-go">Open</span></button>`;
    const sections=[];
    if(overdue.length){
      sections.push(`<div class="notif-section"><div class="notif-head">Overdue invoices <b>${overdue.length}</b></div>${overdue.slice(0,8).map(r=>{const c=findById(KEYS.cust,r.customerId);return item(`${c?c.name:r.invoice} — ${UI.formatMoney(r.balance)}`, `Due ${UI.formatDate(r.dueDate)} · ${r.invoice||''}`,'overdue');}).join('')}${overdue.length>8?`<div class="notif-more">+${overdue.length-8} more overdue</div>`:''}</div>`);
    }
    if(snap.mathIssues&&snap.mathIssues.count){
      sections.push(`<div class="notif-section"><div class="notif-head">Balance math check <b>${snap.mathIssues.count}</b></div>${item(`${snap.mathIssues.count} balance${snap.mathIssues.count===1?'':'s'} differ from DENI − MALIPO`,`Apply the math in Settings → Data Management (net ${UI.formatMoney(snap.mathIssues.netDelta)})`,'settings','warn')}</div>`);
    }
    if(backupIssue){
      sections.push(`<div class="notif-section"><div class="notif-head danger">Backup health</div>${item('Automatic backup needs attention','Open Settings → Data Management to review or retry','settings','danger')}</div>`);
    }
    if(pendingUsers.length){
      sections.push(`<div class="notif-section"><div class="notif-head">Password resets pending <b>${snap.counts.pendingUsers}</b></div>${pendingUsers.slice(0,6).map(u=>item(u.fullName||u.username, `@${u.username} · temporary password not changed yet`,'users')).join('')}${snap.counts.pendingUsers>6?`<div class="notif-more">+${snap.counts.pendingUsers-6} more</div>`:''}</div>`);
    }
    if(shortages.length){
      sections.push(`<div class="notif-section"><div class="notif-head">Open worker shortages <b>${shortages.length}</b></div>${shortages.slice(0,6).map(s2=>item(s2.workerName||'Worker',`${UI.formatMoney(s2.amount||0)} · ${s2.category||'shortage'}`,'shortages')).join('')}</div>`);
    }
    if(security.length){
      sections.push(`<div class="notif-section"><div class="notif-head">Recent security events <b>${security.length}</b></div>${security.map(a2=>item(String(a2.action||'').replace(/_/g,' '),`${a2.user||''} · ${timeAgo(a2.timestamp)}`,'security')).join('')}</div>`);
    }
    if(pendingDeliveries){
      sections.push(`<div class="notif-section"><div class="notif-head">Awaiting delivery <b>${pendingDeliveries}</b></div>${item('Orders still to deliver',`${pendingDeliveries} order${pendingDeliveries===1?'':'s'} on your route${current?.role==='supervisor'?'s':''}`,'receivables')}</div>`);
    }
    const body=sections.length?`<div class="notif-list">${sections.join('')}</div>`:`<div class="empty small"><h3>All clear</h3><p>No overdue invoices, backups healthy, nothing pending for you.</p></div>`;
    UI.openModal('Notifications',body,()=>true,'Close','',{hideSave:true});
    $$('#modalBody [data-notif]').forEach(btn=>btn.onclick=()=>{
      UI.closeModal();navigateNotif(btn.dataset.notif);
    });
  };

  const openOpeningSheetSync=async()=>{
    if(!Auth.can('admin')){UI.toast('Only an administrator can re-sync opening balances.','warn');return;}
    UX.loading(true,'Reading the Google Sheet…');
    let report;
    try{report=await Auth.request('/api/opening-balances/sheet-sync',{method:'POST',body:JSON.stringify({dryRun:true})});}
    catch(error){UX.loading(false);UI.toast(error.message,'error');return;}
    UX.loading(false);
    const sheetChips=report.sheets.filter(sh=>sh.rows>0).map(sh=>`<span class="badge-soft">${UI.escapeHtml(sh.sheet)} · ${sh.rows}</span>`).join(' ')||'<span class="muted">No data rows found</span>';
    const updRows=report.updated.slice(0,12).map(u=>`<tr><td>${UI.escapeHtml(u.name)}</td><td>${UI.escapeHtml(u.sheet)} / ${UI.escapeHtml(u.dsr)}</td><td class="num">${UI.formatMoney(u.old.amount)} → ${UI.formatMoney(u.new.amount)}</td><td class="num">${UI.formatMoney(u.old.paid)} → ${UI.formatMoney(u.new.paid)}</td><td class="num">${UI.formatMoney(u.old.balance)} → ${UI.formatMoney(u.new.balance)}</td></tr>`).join('');
    const body=`<div class="pay-summary">
        <div><div class="ps-label">Sheet rows</div><div class="ps-val">${report.totalSheetRows}</div></div>
        <div><div class="ps-label">Matched to app</div><div class="ps-val">${report.matched}</div></div>
        <div><div class="ps-label">Need update</div><div class="ps-val accent">${report.updatedCount}</div></div>
        <div><div class="ps-label">New on sheet</div><div class="ps-val">${report.newRowsCount}</div></div>
        <div><div class="ps-label">Not on sheet</div><div class="ps-val">${report.missingCount}</div></div>
      </div>
      <div class="form-group"><label>Sheets read (rows inside DENI/MALIPO tables only — stray notes ignored)</label><div class="chip-row">${sheetChips}</div></div>
      ${report.updatedCount?`<div class="form-group"><label>Changes to apply (${report.updatedCount} row${report.updatedCount===1?'':'s'} — math applied: DENI − MALIPO = balance, app payments preserved)</label><div class="table-wrap"><table><thead><tr><th>Customer</th><th>Sheet / DSR</th><th>DENI (amount)</th><th>MALIPO + collected</th><th>Balance</th></tr></thead><tbody>${updRows}</tbody></table></div>${report.updatedCount>12?`<p class="hint">Showing the first 12 of ${report.updatedCount} changes.</p>`:''}</div>`:'<p class="hint"><strong>No opening rows need updating</strong> — every matched row already equals the sheet under the DENI − MALIPO rule.</p>'}
      ${report.newRowsCount?`<p class="hint">${report.newRowsCount} row(s) exist in the sheet but not in the app (not imported automatically). Use Import Debt Workbook to add them if wanted.</p>`:''}
      ${report.missingCount?`<p class="hint">${report.missingCount} opening row(s) in the app are no longer on the sheet (left untouched — nothing is deleted).${report.sheetsNotInSheet.length?' Sheets not in the workbook: '+report.sheetsNotInSheet.map(UI.escapeHtml).join(', ')+'.':''}</p>`:''}
      <p class="hint">Nothing has been changed yet — this is a preview. The sheet's BALANCE column is ignored; DENI − MALIPO (minus goods returns) always wins.</p>`;
    UI.openModal('Opening balances vs Google Sheet',body,()=>true,'Close','',{hideSave:true});
    if(report.updatedCount){
      const foot=document.querySelector('#modalBody');
      const applyBtn=document.createElement('button');
      applyBtn.type='button';applyBtn.className='btn-primary';applyBtn.id='applySheetSyncBtn';
      applyBtn.textContent=`Apply sheet updates (${report.updatedCount} row${report.updatedCount===1?'':'s'})`;
      const actions=document.createElement('div');actions.className='record-detail-actions';actions.appendChild(applyBtn);
      foot.appendChild(actions);
      applyBtn.onclick=()=>UX.confirmModal('Apply sheet updates?',`Update ${report.updatedCount} opening balance row${report.updatedCount===1?'':'s'} from the Google Sheet using DENI − MALIPO = balance.`,async()=>{
        UX.loading(true,'Applying sheet updates…');
        try{
          UI.closeModal();
          const result=await Auth.request('/api/opening-balances/sheet-sync',{method:'POST',body:JSON.stringify({dryRun:false})});
          await Data.refreshServerData();
          UX.loading(false);
          UI.toast('Sheet re-sync applied — '+result.applied+' row'+(result.applied===1?'':'s')+' updated','success');
          render();
        }catch(error){UX.loading(false);UI.toast(error.message,'error');}
      },{confirmLabel:'Apply updates'});
    }
  };

  const openAbout=()=>{
    const company=Config.get('companyName')||'Guled Credit Management';
    const owner=Config.get('companyOwner')||'Abdirisaq Xiish';
    const version=Config.get('appVersion')||'4.1';
    const body=`<div class="about-hero"><div class="about-mark">G</div><div><h2>${UI.escapeHtml(company)}</h2><p class="muted">Debtors ledger · Collections · Team management</p></div></div>
      <div class="record-detail-grid">
        <div><span>Owner & designer</span><strong>${UI.escapeHtml(owner)}</strong></div>
        <div><span>Version</span><strong>v${UI.escapeHtml(version)}</strong></div>
        <div><span>Platform</span><strong>Web app — works on phone, tablet and PC</strong></div>
        <div><span>Data safety</span><strong>Automatic cloud backups after every change</strong></div>
        <div><span>Languages</span><strong>English · Kiswahili</strong></div>
        <div><span>Currency</span><strong>TZS with live formatting</strong></div>
      </div>
      <p class="hint" style="margin-top:10px">Receivables & collections · goods returns · DSR, route and supervisor teams · statements with PDF export · aging analysis · worker shortages · audit log · role-based dashboards · Excel imports and CSV exports.</p>`;
    UI.openModal('About '+company,body,()=>true,'Close','',{hideSave:true});
  };
  const openContact=()=>{
    const phone=Config.get('companyPhone')||'',email=Config.get('companyEmail')||'',address=Config.get('companyAddress')||'';
    const owner=Config.get('companyOwner')||'Abdirisaq Xiish';
    const body=`<div class="about-hero"><div class="about-mark">☎</div><div><h2>Contact & support</h2><p class="muted">We are here to help — reach the office on any channel below.</p></div></div>
      <div class="record-detail-grid">
        <div><span>Owner</span><strong>${UI.escapeHtml(owner)}</strong></div>
        <div><span>Phone</span><strong>${phone?UI.escapeHtml(phone):'<span class="muted">Add in Settings → Business Profile</span>'}</strong></div>
        <div><span>Email</span><strong>${email?UI.escapeHtml(email):'<span class="muted">Add in Settings → Business Profile</span>'}</strong></div>
        <div><span>Address</span><strong>${address?UI.escapeHtml(address):'<span class="muted">Add in Settings → Business Profile</span>'}</strong></div>
      </div>
      <div class="record-detail-actions">
        ${phone?`<a class="btn-outline btn-sm" href="tel:${UI.escapeHtml(phone)}">Call office</a>`:''}
        ${email?`<a class="btn-outline btn-sm" href="mailto:${UI.escapeHtml(email)}?subject=Guled%20Credit%20Management">Email support</a>`:''}
        <button class="btn-outline btn-sm" id="contactSettingsBtn" type="button">Business profile settings</button>
      </div>`;
    UI.openModal('Contact & Support',body,()=>true,'Close','',{hideSave:true});
    const b=$('#contactSettingsBtn');if(b)b.onclick=()=>{UI.closeModal();go('settings');};
  };
  const openHelp=()=>{
    const body=`<div class="about-hero"><div class="about-mark">?</div><div><h2>Help & shortcuts</h2><p class="muted">Everything you can do, and how to move fast.</p></div></div>
      <div class="record-detail-grid">
        <div><span>Global search</span><strong>Ctrl + K (or the search icon in the header)</strong></div>
        <div><span>Switch theme</span><strong>Tap the moon/sun button in the sidebar</strong></div>
        <div><span>Close pop-ups</span><strong>Esc — or tap outside the panel</strong></div>
        <div><span>Record a payment</span><strong>Receivables → Collect — only your own invoices are listed</strong></div>
        <div><span>Fix a payment</span><strong>Payments → click a row → Modify payment (own records; admins any)</strong></div>
        <div><span>Print / PDF</span><strong>Any Print button opens an in-app preview — then Print or Save to device</strong></div>
        <div><span>Statements</span><strong>Pick a customer, DSR, route or delivery man — rows open the original documents</strong></div>
        <div><span>Bulk actions</span><strong>Receivables → Select — tick rows to delete or update in bulk</strong></div>
      </div>
      <div class="record-detail-actions"><button type="button" class="btn-outline btn-sm" id="replayTour">Replay quick tour</button></div>
      <p class="hint" style="margin-top:10px">Need something explained? Use Contact — the business profile phone and email are shown there.</p>`;
    UI.openModal('Help & Shortcuts',body,()=>true,'Close','',{hideSave:true});
    const replay=$('#replayTour');
    if(replay)replay.onclick=()=>{UI.closeModal();setTimeout(()=>openTour(0),30);};
  };

  const printReceipt=(id)=>{
    const r=findById(KEYS.rcv,id);if(!r)return;
    const c=findById(KEYS.cust,r.customerId),s=findById(KEYS.sales,r.salesmanId),d=findById(KEYS.deli,r.deliveryManId);
    Data.audit('print','receipt',id,`Printed receipt ${r.invoice}`);
    UX.printReceipt({...r,customer:c?c.name:'—',salesman:s?s.name:'—',delivery:d?d.name:'—'});
  };

  const isAdminRole=()=>['super_admin','admin'].includes((Auth.currentUser()||{}).role);
  const paymentAgeHours=p=>{
    const raw=String((p&&(p.createdAt||p.date))||'').trim();
    if(!raw)return 0;
    const t=Date.parse(raw.length<=10?raw+'T00:00:00Z':raw);
    if(isNaN(t))return 0;
    return Math.max(0,(Date.now()-t)/3600000);
  };
  const paymentWindowOpen=p=>paymentAgeHours(p)<=48;
  const canEditPayment=(p)=>{
    const u=Auth.currentUser();if(!u||!p)return false;
    if(['super_admin','admin'].includes(u.role))return true;
    return Auth.can('collectPayment')&&paymentWindowOpen(p);
  };
  const canDeletePayment=p=>canEditPayment(p);
  const paymentTypeLabel=p=>p&&p.type==='goods_return'?'Goods return':'Cash / payment';

  const deletePayment=(id)=>{
    const p=findById(KEYS.pay,id);if(!p){UI.toast('Payment not found — it may already be deleted.','error');return;}
    if(!canEditPayment(p)){UI.toast('Payments can only be deleted within 2 days of recording. Ask an administrator.','warn');return;}
    const r=findById(KEYS.rcv,p.receivableId);
    const isReturn=p.type==='goods_return';
    const effect=r?` and restores the balance of invoice ${r.invoice||'(opening row)'} by ${UI.formatMoney(p.amount)}${isReturn?' (goods return)':''}`:'';
    UX.confirmModal('Delete this payment?','This permanently removes the payment entry of '+UI.formatMoney(p.amount)+effect+'. It cannot be undone.',async()=>{
      if(Data.serverMode){
        try{
          await Auth.request('/api/payments/delete',{method:'POST',body:JSON.stringify({id})});
          await Data.refreshServerData();
          UI.toast('Payment deleted — invoice balance restored','success');
          render();
        }catch(error){UI.toast(error.message,'error');}
        return;
      }
      if(r){
        if(!isReturn)r.paid=Math.max(0,(r.paid||0)-(p.amount||0));
        r.balance=Math.max(0,Math.round(((r.balance||0)+(p.amount||0))*100)/100);
        r.status=r.balance<=0?'paid':(r.paid>0?'partial':'pending');
        Data.upsert(KEYS.rcv,r);
      }
      Data.remove(KEYS.pay,id);
      Data.audit('delete','pay',id,`Deleted payment ${UI.formatMoney(p.amount)}`+(r?` — invoice balance restored to ${UI.formatMoney(r.balance)}`:''));
      UI.toast('Payment deleted — invoice balance restored','success');
      render();
    },{confirmLabel:'Delete payment',danger:true});
  };

  const viewPayment=(id)=>{
    const p=findById(KEYS.pay,id);if(!p){UI.toast('Payment not found — it may have been deleted.','error');return;}
    const r=findById(KEYS.rcv,p.receivableId),c=r?findById(KEYS.cust,r.customerId):null;
    const isReturn=p.type==='goods_return';
    const collector=entityLink(p.collectorRole==='salesman'?'salesman':'deliveryman',p.collectorProfileId,p.collectorName||'—');
    const users=(Data.list(KEYS.users)||[]);
    const recorder=users.find(u=>u.id===p.createdBy)||users.find(u=>u.id===p.collectorUserId);
    const body=`<div class="pay-summary">
        <div><div class="ps-label">${isReturn?'Goods credit':'Amount collected'}</div><div class="ps-val accent">${UI.formatMoney(p.amount)}</div></div>
        <div><div class="ps-label">Type</div><div class="ps-val">${UI.escapeHtml(paymentTypeLabel(p))}</div></div>
        <div><div class="ps-label">Date</div><div class="ps-val">${p.date?UI.formatDate(p.date):'—'}</div></div>
      </div>
      <div class="record-detail-grid">
        <div><span>Original invoice</span><strong>${r?entityLink('receivable',r.id,r.invoice):'<span class="muted">Deleted invoice</span>'}</strong></div>
        <div><span>Customer</span><strong>${c?entityLink('customer',c.id,c.name):'<span class="muted">—</span>'}</strong></div>
        <div><span>Invoice balance now</span><strong>${r?UI.formatMoney(r.balance):'—'}</strong></div>
        <div><span>Collected by</span><strong>${collector}</strong></div>
        <div><span>Recorded by</span><strong>${UI.escapeHtml(recorder?(recorder.fullName||recorder.username):(p.collectorName||'—'))}</strong></div>
        <div><span>Recorded on</span><strong>${p.createdAt?UI.formatDate(p.createdAt):(p.date?UI.formatDate(p.date):'—')}</strong></div>
        <div><span>Method</span><strong>${UI.escapeHtml(p.method||'—')}</strong></div>
        <div><span>Reference</span><strong>${UI.escapeHtml(p.reference||'—')}</strong></div>
        ${isReturn?`<div><span>Returned item</span><strong>${UI.escapeHtml(p.returnItem||'—')}</strong></div><div><span>Quantity</span><strong>${UI.escapeHtml(String(p.returnQuantity||0))}</strong></div><div><span>Reason</span><strong>${UI.escapeHtml(p.returnReason||'—')}</strong></div>`:''}
        <div><span>Notes</span><strong>${UI.escapeHtml(p.notes||'—')}</strong></div>
      </div>
      <div class="record-detail-actions">
        ${r?`<button class="btn-outline btn-sm" onclick="App.viewReceivable('${r.id}')">Open invoice</button>`:''}
        ${canEditPayment(p)?`<button class="btn-success btn-sm" onclick="App.editPayment('${p.id}')">Modify payment</button><button class="btn-danger btn-sm" onclick="App.deletePayment('${p.id}')">Delete payment</button>`:''}
      </div>
      ${!isAdminRole()&&!paymentWindowOpen(p)?'<p class="hint">This payment is older than 2 days — only an administrator can edit or delete it now.</p>':''}`;
    UI.openModal('Payment — original record',body,()=>true,'Close','',{hideSave:true});
  };

  const openPaymentForm=(id)=>{
    const p=findById(KEYS.pay,id);if(!p)return;
    if(!canEditPayment(p)){UI.toast('You can only modify payments you recorded yourself.','warn');return;}
    const r=findById(KEYS.rcv,p.receivableId);if(!r){UI.toast('The invoice for this payment no longer exists.','error');return;}
    const isReturn=p.type==='goods_return',methods=Config.getList('paymentMethods');
    const body=`
      <div class="pay-summary">
        <div><div class="ps-label">Invoice</div><div class="ps-val">${UI.escapeHtml(r.invoice)}</div></div>
        <div><div class="ps-label">Invoice balance</div><div class="ps-val">${UI.formatMoney(r.balance)}</div></div>
        <div><div class="ps-label">Editing</div><div class="ps-val">${UI.escapeHtml(paymentTypeLabel(p))}</div></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label id="pAmountLabel">${isReturn?'Credit for returned goods *':'Cash collected *'}</label><input type="number" id="pAmt" min="0" step="0.01" value="${(p.amount||0).toFixed(2)}"></div>
        <div class="form-group"><label>Collection type</label><select id="pType"><option value="cash"${isReturn?'':' selected'}>Cash / payment</option><option value="goods_return"${isReturn?' selected':''}>Returned goods</option></select></div>
      </div>
      <div class="form-group" id="pMethodGroup" ${isReturn?'hidden':''}><label>Payment method</label><select id="pMethod">${listOptions(methods,p.method||'Cash')}</select></div>
      <div class="form-row" id="pReturnGroup" ${isReturn?'':'hidden'}>
        <div class="form-group"><label>Returned item *</label><input id="pReturnItem" maxlength="160" placeholder="Product or item name" value="${UI.escapeHtml(p.returnItem||'')}"></div>
        <div class="form-group"><label>Quantity *</label><input id="pReturnQuantity" type="number" min="0.01" step="0.01" placeholder="0" value="${p.returnQuantity||''}"></div>
      </div>
      <div class="form-group" id="pReasonGroup" ${isReturn?'':'hidden'}><label>Return reason *</label><input id="pReturnReason" maxlength="300" placeholder="Damaged, expired, customer rejected…" value="${UI.escapeHtml(p.returnReason||'')}"></div>
      <div class="form-row">
        <div class="form-group"><label>Date</label><input type="date" id="pDate" value="${p.date||Data.today()}"></div>
        <div class="form-group"><label>Reference</label><input type="text" id="pRef" placeholder="Receipt no." value="${UI.escapeHtml(p.reference||'')}"></div>
      </div>
      <div class="form-group"><label>Notes</label><textarea id="pNotes" rows="2">${UI.escapeHtml(p.notes||'')}</textarea></div>
      <p class="hint">The invoice balance and paid amount are corrected automatically when you save.</p>`;
    const typeSelect=()=>{const isRet=$('#pType')?.value==='goods_return';$('#pReturnGroup').hidden=!isRet;$('#pReasonGroup').hidden=!isRet;$('#pMethodGroup').hidden=isRet;$('#pAmountLabel').textContent=isRet?'Credit for returned goods *':'Cash collected *';};
    UI.openModal('Modify Payment',body,()=>{
      const amt=Data.num($('#pAmt').value);
      if(amt<=0){UI.toast('Enter a valid amount','error');return false;}
      const maxAllowed=(r.balance||0)+(p.amount||0);
      if(amt>maxAllowed){UI.toast('Amount exceeds what this invoice can carry','error');return false;}
      const type=$('#pType').value,returnItem=Data.sanitizeText($('#pReturnItem').value),returnReason=Data.sanitizeText($('#pReturnReason').value),returnQuantity=Data.num($('#pReturnQuantity').value);
      if(type==='goods_return'&&(!returnItem||!returnReason||returnQuantity<=0)){UI.toast('Enter the item, quantity and reason for the return.','error');return false;}
      const updated={...p,amount:amt,type,method:type==='goods_return'?'Goods Return':$('#pMethod').value,date:$('#pDate').value||p.date,reference:Data.sanitizeText($('#pRef').value),notes:Data.sanitizeText($('#pNotes').value),returnItem:type==='goods_return'?returnItem:'',returnQuantity:type==='goods_return'?returnQuantity:0,returnReason:type==='goods_return'?returnReason:'',updatedAt:new Date().toISOString()};
      if(Data.serverMode){
        Data.updateServerPayment(updated).then(result=>{UI.toast(result&&result.queued?'Saved offline — will sync automatically':'Payment updated','success');render();}).catch(error=>UI.toast(error.message,'error'));
        return true;
      }
      const oldAmount=p.amount||0;
      if(p.type!=='goods_return')r.paid=Math.max(0,(r.paid||0)-oldAmount);
      r.balance=Math.max(0,Math.round(((r.balance||0)+oldAmount-amt)*100)/100);
      if(type!=='goods_return')r.paid=(r.paid||0)+amt;
      r.status=r.balance<=0?'paid':(r.paid>0?'partial':'pending');
      Data.upsert(KEYS.rcv,r);
      Data.upsert(KEYS.pay,updated);
      Data.audit('update','pay',p.id,`Modified payment on ${r.invoice} to ${UI.formatMoney(amt)}`);
      render();return true;
    });
    const sel=$('#pType');if(sel)sel.onchange=typeSelect;
    setTimeout(()=>{const m=$('#pMethod');if(m){m.value=p.method||'Cash';}},0);
  };

  // ---------------- Customers ----------------
  const renderCustomers=()=>{
    const cleanup=$('#custCleanup');if(cleanup)cleanup.hidden=!Auth.can('manageRoutes');
    syncCustomerRoutes();
    const arr=Data.list(KEYS.cust);
    const deliList=Data.list(KEYS.deli);
    const routeOf=c=>{const d=deliList.find(x=>x.id===c.deliveryManId);return d?routeDisplayName(d):String(c.routeName||'').trim();};
    const regionOf=c=>String(c.city||(c.erp&&c.erp.region)||'').trim();
    const routeSel=$('#custFilterRoute'),regionSel=$('#custFilterRegion');
    if(routeSel){const prev=routeSel.value;const opts=[...new Set(arr.map(routeOf).filter(Boolean))].sort((x,y)=>x.localeCompare(y));routeSel.innerHTML='<option value="">All routes</option>'+opts.map(r=>`<option value="${UI.escapeHtml(r)}">${UI.escapeHtml(r)}</option>`).join('');routeSel.value=opts.includes(prev)?prev:'';}
    if(regionSel){const prev=regionSel.value;const opts=[...new Set(arr.map(regionOf).filter(Boolean))].sort((x,y)=>x.localeCompare(y));regionSel.innerHTML='<option value="">All regions</option>'+opts.map(r=>`<option value="${UI.escapeHtml(r)}">${UI.escapeHtml(r)}</option>`).join('');regionSel.value=opts.includes(prev)?prev:'';}
    const routeFilter=routeSel?.value||'',regionFilter=regionSel?.value||'';
    const search=($('#custSearch').value||'').toLowerCase();
    const suggestions=likelyDuplicateCustomers();
    const duplicateIds=new Set(suggestions.flatMap(x=>[x.a.id,x.b.id]));
    let filtered=arr.filter(x=>`${x.name} ${(x.aliases||[]).join(' ')} ${x.code||''} ${x.tin||''} ${x.contact||''} ${x.phone} ${x.email} ${x.city} ${x.village||''} ${x.group} ${routeOf(x)} ${regionOf(x)}`.toLowerCase().includes(search));
    if(routeFilter)filtered=filtered.filter(c=>routeOf(c)===routeFilter);
    if(regionFilter)filtered=filtered.filter(c=>regionOf(c)===regionFilter);
    if(state.customerFilter==='needs-name')filtered=filtered.filter(x=>missingCustomerName(x.name));
    if(state.customerFilter==='similar')filtered=filtered.filter(x=>duplicateIds.has(x.id));
    const per=Config.get('itemsPerPage')||10;const start=(state.pages.customers-1)*per;const page=filtered.slice(start,start+per);
    const rcv=Data.list(KEYS.rcv);
    const health=customerHealth(),quality=$('#customerQuality');
    if(quality){
      quality.innerHTML=`<div class="quality-summary"><div><strong>Customer cleanup</strong><span>${health.missingNames} rows have no usable name · ${health.brokenLinks} receivables have no customer link · ${health.unassignedSalesmen} have no DSR</span></div><div class="quality-actions"><button class="filter-chip ${state.customerFilter==='all'?'active':''}" data-cfilter="all">All ${arr.length}</button><button class="filter-chip ${state.customerFilter==='needs-name'?'active':''}" data-cfilter="needs-name">Needs a name ${health.missingNames}</button><button class="filter-chip ${state.customerFilter==='similar'?'active':''}" data-cfilter="similar">Similar spelling ${duplicateIds.size}</button>${health.brokenLinks?`<button class="filter-chip attention-chip" data-rcvfilter="missing-customer">Fix customer links ${health.brokenLinks}</button>`:''}${health.unassignedSalesmen?`<button class="filter-chip attention-chip" data-rcvfilter="unassigned">Assign DSR ${health.unassignedSalesmen}</button>`:''}</div></div>`;
      $$('[data-cfilter]',quality).forEach(button=>button.onclick=()=>{state.customerFilter=button.dataset.cfilter;state.pages.customers=1;renderCustomers();});
      $$('[data-rcvfilter]',quality).forEach(button=>button.onclick=()=>{const filter=button.dataset.rcvfilter;go('receivables');$('#rcvFilterStatus').value=filter;state.pages.receivables=1;renderReceivables();});
    }
    UI.table($('#custTable'),[
      {key:'name',label:'Customer',type:'html',render:c=>`<div class="customer-name-cell">${entityLink('customer',c.id,c.name)}${missingCustomerName(c.name)?'<span class="needs-review">Needs a name</span>':''}${c.code?`<small class="cell-sub">#${UI.escapeHtml(c.code)}</small>`:''}${c.geo?`<a href="https://www.google.com/maps?q=${c.geo.lat},${c.geo.lng}" target="_blank" rel="noopener" class="geo-link" title="Open in Google Maps"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>Map</a>`:''}</div>`},{key:'phone',label:'Phone'},{key:'route',label:'Route',type:'html',render:c=>entityLink('deliveryman',c.deliveryManId,c.route)},{key:'city',label:'Region'},{key:'group',label:'Group',type:'badge'},{key:'owes',label:'Outstanding',type:'money',align:'right'},{key:'status',label:'Status',type:'active'}
    ],page.map(c=>({...c,route:routeOf(c)||'—',city:regionOf(c)||'—',owes:rcv.filter(r=>r.customerId===c.id).reduce((a,r)=>a+(r.balance||0),0),status:(c.status||'active')==='active'})),{
      onRowClick:(c)=>openEntity('customer',c.id),
      empty:{title:'No customers yet',text:'Add the people and businesses that owe you money — or import your ERP export.',action:(Auth.can('manageCustomers')||Auth.can('createCustomers'))?{label:'+ New Customer',onClick:()=>openCustomerForm()}:null},
      rowActions:(c)=>`${Auth.can('manageCustomers')||Auth.can('createCustomers')?`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.viewCustomerDetails('${c.id}')">Info</button>${Auth.can('manageCustomers')?`<button class="btn-outline btn-sm" onclick="App.editCustomer('${c.id}')">Edit</button><button class="btn-danger btn-sm" onclick="App.deleteCustomer('${c.id}')">Del</button>`:''}</div>`:''}`
    });
    const customerAdd=$('#custAdd');if(customerAdd)customerAdd.hidden=!(Auth.can('manageCustomers')||Auth.can('createCustomers'));
    const erpBtn=$('#custImportErp');if(erpBtn)erpBtn.hidden=!Auth.can('manageRoutes');
    const matchBox=$('#duplicateReview');
    if(matchBox){
      if(!Auth.can('manageCustomers'))matchBox.innerHTML='';
      else if(suggestions.length){
        const visibleSuggestions=state.showAllMatches?suggestions:suggestions.slice(0,8);
        matchBox.innerHTML=`<div class="panel-head"><div><div class="panel-title">Possible spelling matches</div><div class="panel-sub">Suggestions use name text only. Review customer details before merging.</div></div><span class="match-count">${suggestions.length} suggestions</span></div><div class="match-list">${visibleSuggestions.map((pair,i)=>`<div class="match-row"><div class="match-names"><strong>${UI.escapeHtml(pair.a.name)}</strong><span>↔</span><strong>${UI.escapeHtml(pair.b.name)}</strong><small>${pair.sameLetters?'Same letters; spacing or case differs':Math.round(pair.score*100)+'% text match'}${pair.routes.length?' · '+UI.escapeHtml(pair.routes.join(', ')):''}</small></div><button class="btn-outline btn-sm" data-merge-pair="${i}">Review &amp; merge</button></div>`).join('')}</div>${suggestions.length>8?`<div class="match-footer"><button class="btn-outline btn-sm" id="toggleAllMatches">${state.showAllMatches?'Show fewer':'Show all '+suggestions.length}</button></div>`:''}`;
        $$('[data-merge-pair]',matchBox).forEach(btn=>btn.onclick=()=>{const pair=suggestions[Number(btn.dataset.mergePair)];if(pair)openMergeReview(pair.a.id,pair.b.id);});
        const allMatches=$('#toggleAllMatches',matchBox);if(allMatches)allMatches.onclick=()=>{state.showAllMatches=!state.showAllMatches;renderCustomers();};
      }else matchBox.innerHTML='';
    }
    UI.pagination($('#custPagination'),filtered.length,state.pages.customers,per,(p)=>{state.pages.customers=p;renderCustomers();});
  };

  const openMergeReview=(firstId,secondId)=>{
    if(!Auth.can('manageCustomers')){UI.toast('Only an administrator can merge customer profiles.','warn');return;}
    const first=findById(KEYS.cust,firstId),second=findById(KEYS.cust,secondId);if(!first||!second)return;
    const records=Data.list(KEYS.rcv),payments=Data.list(KEYS.pay);
    const linkedRecords=records.filter(r=>r.customerId===firstId||r.customerId===secondId).length;
    const linkedPayments=payments.filter(p=>p.customerId===firstId||p.customerId===secondId).length;
    const summary=customer=>{
      const linked=records.filter(r=>r.customerId===customer.id),routes=[...new Set(linked.map(r=>findById(KEYS.deli,r.deliveryManId)?.name).filter(Boolean))];
      const contact=[customer.phone,customer.city,customer.email].filter(Boolean).join(' · ');
      return`<div class="merge-customer"><strong>${UI.escapeHtml(customer.name)}</strong><span>${linked.length} receivables · ${UI.formatMoney(linked.reduce((sum,r)=>sum+(r.balance||0),0))} open balance</span><small>${UI.escapeHtml(routes.join(', ')||contact||'No contact or route details')}</small></div>`;
    };
    const body=`<p class="merge-intro">Check the route and outstanding balance details, then choose the customer record to keep. This moves linked receivables and payments and preserves the other spelling as a searchable alias.</p><div class="merge-compare">${summary(first)}${summary(second)}</div><div class="form-group"><label>Keep this customer</label><select id="mergeKeep"><option value="${first.id}">${UI.escapeHtml(first.name)}</option><option value="${second.id}">${UI.escapeHtml(second.name)}</option></select></div><div class="merge-impact"><strong>${linkedRecords} receivables</strong><span>${linkedPayments} payment records will be reassigned.</span></div><p class="hint">You can undo this merge from the confirmation message.</p>`;
    UI.openModal('Review customer match',body,()=>{
      const keepId=$('#mergeKeep').value,removeId=keepId===first.id?second.id:first.id;
      const keep=findById(KEYS.cust,keepId),remove=findById(KEYS.cust,removeId);if(!keep||!remove)return false;
      const priorR=records.filter(r=>r.customerId===removeId).map(r=>({id:r.id,customerId:r.customerId}));
      const priorP=payments.filter(p=>p.customerId===removeId).map(p=>({id:p.id,customerId:p.customerId}));
      const priorKeep={...keep};
      const aliases=[...new Set([...(keep.aliases||[]),remove.name,...(remove.aliases||[])].filter(n=>n&&n.toLowerCase()!==keep.name.toLowerCase()))];
      Data.upsert(KEYS.cust,{...keep,aliases,phone:keep.phone||remove.phone,email:keep.email||remove.email,address:keep.address||remove.address,city:keep.city||remove.city});
      priorR.forEach(old=>{const record=findById(KEYS.rcv,old.id);if(record)Data.upsert(KEYS.rcv,{...record,customerId:keepId});});
      priorP.forEach(old=>{const payment=findById(KEYS.pay,old.id);if(payment)Data.upsert(KEYS.pay,{...payment,customerId:keepId});});
      Data.remove(KEYS.cust,removeId);Data.audit('merge','customer',keepId,`Merged ${remove.name} into ${keep.name}`);
      state.customerFilter='all';state.showAllMatches=false;state.pages.customers=1;
      UX.toastUndo(`Merged ${remove.name} into ${keep.name}`,()=>{
        Data.upsert(KEYS.cust,remove);Data.upsert(KEYS.cust,priorKeep);
        priorR.forEach(old=>{const record=findById(KEYS.rcv,old.id);if(record)Data.upsert(KEYS.rcv,{...record,customerId:old.customerId});});
        priorP.forEach(old=>{const payment=findById(KEYS.pay,old.id);if(payment)Data.upsert(KEYS.pay,{...payment,customerId:old.customerId});});
        Data.audit('undo','customer',keepId,`Undid merge of ${remove.name}`);duplicateCacheKey='';state.pages.customers=1;render();
      });
      duplicateCacheKey='';render();return true;
    },'Cancel','Merge customers');
  };

  const viewCustomerDetails=(id)=>{
    const c=findById(KEYS.cust,id);if(!c){UI.toast('Customer not found.','error');return;}
    const deli=Data.list(KEYS.deli).find(d=>d.id===c.deliveryManId),dsr=Data.list(KEYS.sales).find(s=>s.id===c.salesmanId);
    const rcv=Data.list(KEYS.rcv).filter(r=>r.customerId===id);
    const owed=rcv.reduce((a,r)=>a+(r.balance||0),0);
    const erp=c.erp||{};
    const row=(label,value)=>value?`<div class="detail-row"><span>${label}</span><strong>${UI.escapeHtml(String(value))}</strong></div>`:'';
    const erpBlock=Object.entries({Distributor:erp.distributor,'Account group':erp.accountGroup,'Sales Org':erp.salesOrg,'SAP route code':erp.routeCode,Route:erp.route,'SalesRep code':erp.salesRepCode,Census:erp.census,Currency:erp.currency,'Delivering site':erp.deliveringSite,Incoterms:erp.incoterms||erp.incoterms2?`${erp.incoterms||''} ${erp.incoterms2||''}`.trim():'',Village:erp.villageCode?`${c.village||''} (${erp.villageCode})`:(c.village||''),Country:erp.country,Region:erp.region,'Tax No. 2':erp.tax2,'Tax No. 3':erp.gst3,PAN:erp.pan,'Visit frequency':erp.visitFrequency,IDMS:erp.idms,'Sales district':erp.salesDistrict,Town:erp.town})
      .filter(([,v])=>v).map(([k,v])=>row(k,v)).join('');
    const mapsHref=c.geo?`https://www.google.com/maps?q=${c.geo.lat},${c.geo.lng}`:'';
    const body=`
      <div class="detail-head">
        <div><strong class="detail-title">${UI.escapeHtml(c.name)}</strong>
          <div class="detail-sub">${c.code?'ERP #'+UI.escapeHtml(c.code)+' · ':''}${UI.escapeHtml(c.group||'Retail')}${c.status==='inactive'?' · <span class="danger-text">inactive</span>':''}</div></div>
        ${c.geo?`<a href="${mapsHref}" target="_blank" rel="noopener" class="btn-outline btn-sm">Open in Google Maps</a>`:''}
      </div>
      <div class="detail-grid">
        ${row('Phone',c.phone)}${row('Email',c.email)}${row('Contact person',c.contact)}${row('TIN',c.tin)}
        ${row('Route',deli?.name)}${row('DSR salesman',dsr?.name)}${row('Visit day',c.visitDay)}
        ${row('City',c.city)}${row('Address',c.address)}${row('Village',c.village)}
        ${row('Business type',c.businessType?`${c.businessType}${c.businessSubType&&c.businessSubType!==c.businessType?' — '+c.businessSubType:''}${c.businessShort?' ('+c.businessShort+')':''}`:'')}
        ${row('Postal code',c.postalCode)}
        ${row('Credit limit',c.creditLimit?UI.formatMoney(c.creditLimit):'')}${row('Terms',c.termsDays+' days')}
        ${row('Outstanding',owed?UI.formatMoney(owed):'')}${row('Invoices',rcv.length?rcv.length+' open':'')}
      </div>
      ${erpBlock?`<div class="detail-section"><strong>ERP reference</strong><div class="detail-grid">${erpBlock}</div></div>`:''}
      <div class="detail-foot">
        <button type="button" class="btn-outline" onclick="UI.closeModal()">Close</button>
        ${Auth.can('manageCustomers')?`<button type="button" class="btn-outline" onclick="UI.closeModal();App.editCustomer('${c.id}')">Edit</button>`:''}
        ${Auth.can('viewCustomerStatements')?`<button type="button" class="btn-primary" onclick="UI.closeModal();App.openEntity('customer','${c.id}')">View statement</button>`:''}
      </div>`;
    UI.openModal('Customer profile',body,()=>true,'','',{hideSave:true});
  };

  const customerLedgerStats=()=>{
    const stats={};
    Data.list(KEYS.rcv).forEach(r=>{
      if(!r.customerId)return;
      const entry=stats[r.customerId]||{count:0,due:0};
      entry.count+=1;entry.due+=r.balance||0;
      stats[r.customerId]=entry;
    });
    return stats;
  };
  const routeDisplayName=d=>{
    if(!d)return '';
    return String((d.erpRoute?d.name:(d.routeName||d.name))||'').trim();
  };
  const customerRouteLabel=c=>{
    const linked=findById(KEYS.deli,c.deliveryManId);
    return String((linked?routeDisplayName(linked):'')||(c.routeName&&String(c.routeName).trim())||'No route').trim();
  };
  const ensureRouteRecord=routeName=>{
    const name=String(routeName||'').trim();if(!name)return '';
    const existing=Data.list(KEYS.deli).find(d=>String(d.name||'').toLowerCase()===name.toLowerCase()||String(d.routeName||'').toLowerCase()===name.toLowerCase());
    if(existing)return existing.id;
    const item={id:Data.uid(),name,phone:'',zone:'',vehicleType:'',region:'',active:true,commissionRate:0,created:Data.today(),erpRoute:true,routeName:name};
    Data.upsert(KEYS.deli,item);
    Data.audit('create','delivery_man',item.id,'Created route '+name+' from customer data');
    return item.id;
  };
  const routesDirectory=()=>{
    const deli=Data.list(KEYS.deli),cust=Data.list(KEYS.cust),sales=Data.list(KEYS.sales),assign=Data.list(KEYS.assign);
    const rows=new Map();
    deli.forEach(d=>rows.set(d.id,{id:d.id,name:routeDisplayName(d)||d.name||'Unnamed route',driver:d.erpRoute?'':d.name,placeholder:!!d.erpRoute,active:d.active!==false,regions:new Map(),customers:0,dsr:[],record:d}));
    const byName={};deli.forEach(d=>{byName[String(d.name||'').toLowerCase()]=d.id;if(d.routeName)byName[String(d.routeName||'').toLowerCase()]=d.id;});
    cust.forEach(c=>{
      let target=c.deliveryManId&&rows.has(c.deliveryManId)?c.deliveryManId:null;
      const rn=String(c.routeName||'').trim();
      if(!target&&rn){
        const known=byName[rn.toLowerCase()];
        if(known)target=known;
        else{
          const vid='virtual:'+rn.toLowerCase();
          if(!rows.has(vid))rows.set(vid,{id:null,virtualName:rn,name:rn,driver:'',placeholder:true,active:true,regions:new Map(),customers:0,dsr:[],record:null});
          target=vid;
        }
      }
      if(target){
        const entry=rows.get(target);entry.customers++;
        const region=String(c.city||(c.erp&&c.erp.region)||'').trim();
        if(region)entry.regions.set(region,(entry.regions.get(region)||0)+1);
      }
    });
    assign.forEach(a=>{const entry=rows.get(a.deliveryManId);if(entry){const sm=sales.find(x=>x.id===a.salesmanId);if(sm&&!entry.dsr.includes(sm.name))entry.dsr.push(sm.name);}});
    return [...rows.values()].map(entry=>({...entry,regions:[...entry.regions.entries()].sort((a,b)=>b[1]-a[1]).map(([name])=>name)})).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||'')));
  };
  const syncCustomerRoutes=()=>{
    if(!Auth.can('manageRoutes'))return 0;
    if(state.customerRoutesSynced)return 0;
    state.customerRoutesSynced=true;
    const names=new Set();
    Data.list(KEYS.cust).forEach(c=>{const rn=String(c.routeName||'').trim();if(rn)names.add(rn);});
    const deli=Data.list(KEYS.deli);
    let created=0;
    for(const name of names){
      if(created>=300)break;
      const known=deli.some(d=>String(d.name||'').toLowerCase()===name.toLowerCase()||String(d.routeName||'').toLowerCase()===name.toLowerCase());
      if(!known){ensureRouteRecord(name);created++;}
    }
    return created;
  };
  const mergeCustomersRequest=(keepId,mergeIds)=>{
    const keep=findById(KEYS.cust,keepId);
    if(!keep||!mergeIds.length)return;
    const names=mergeIds.map(id=>findById(KEYS.cust,id)?.name).filter(Boolean);
    UX.confirmModal('Merge '+names.length+' customer'+(names.length===1?'':'s')+'?','Everything (invoices, balances, payments) moves to "'+keep.name+'". The duplicate records are removed, their names kept as aliases. You can undo by restoring a backup only, so review carefully.',async()=>{
      try{
        const result=await Auth.request('/api/customers/merge',{method:'POST',body:JSON.stringify({keepId,mergeIds})});
        await Data.refreshServerData();
        UI.toast(`Merged ${result.merged} customer${result.merged===1?'':'s'} · moved ${result.moved} invoice${result.moved===1?'':'s'}`,'success');
        render();
      }catch(error){UI.toast(error.message,'error');}
    },{confirmLabel:'Merge customers',danger:true});
  };
  const reviewMerge=(keepId,ids)=>{
    const keep=findById(KEYS.cust,keepId);if(!keep)return;
    const stats=customerLedgerStats();
    const candidates=ids.split(',').map(id=>findById(KEYS.cust,id)).filter(Boolean);
    const body=`<div class="pay-summary">
        <div><div class="ps-label">Keeping</div><div class="ps-val">${UI.escapeHtml(keep.name)}</div></div>
        <div><div class="ps-label">Route</div><div class="ps-val">${UI.escapeHtml(customerRouteLabel(keep))}</div></div>
        <div><div class="ps-label">Duplicates</div><div class="ps-val">${candidates.length}</div></div>
      </div>
      <div class="merge-list">${candidates.map(c=>{const st=stats[c.id]||{count:0,due:0};return `<label class="merge-row"><input type="checkbox" checked data-merge-id="${c.id}"><div><strong>${UI.escapeHtml(c.name)}</strong><small>${UI.escapeHtml(customerRouteLabel(c))} · ${st.count} invoice${st.count===1?'':'s'} · ${UI.formatMoney(st.due)} due</small></div></label>`;}).join('')}</div>
      <p class="hint">Uncheck anything that is not truly the same customer. Invoices and payments stay linked; names become aliases for search.</p>`;
    UI.openModal('Merge duplicates into '+keep.name,body,()=>{
      const idsToMerge=$$('#modalBody [data-merge-id]').filter(x=>x.checked).map(x=>x.dataset.mergeId);
      if(!idsToMerge.length){UI.toast('Select at least one duplicate to merge.','error');return false;}
      UI.closeModal();
      setTimeout(()=>mergeCustomersRequest(keepId,idsToMerge),30);
      return false;
    },undefined,'Continue');
  };
  const openCustomerCleaner=()=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can clean up customers.','warn');return;}
    const cust=Data.list(KEYS.cust),stats=customerLedgerStats();
    const statsFor=id=>stats[id]||{count:0,due:0};
    const norm=name=>String(name||'').toLowerCase().replace(/\s+/g,' ').trim();
    const groups={};
    cust.forEach(c=>{const key=norm(c.name);if(!key)return;(groups[key]=groups[key]||[]).push(c);});
    const duplicates=Object.values(groups).filter(group=>group.length>1).sort((a,b)=>b.length-a.length).slice(0,15);
    const flagged=cust.filter(c=>missingCustomerName(c.name)||/^unnamed/i.test(String(c.name||'')));
    const groupHtml=duplicates.length?duplicates.map(group=>{
      const keep=group[0];
      const ids=group.slice(1).map(c=>c.id).join(',');
      return `<div class="merge-group"><div class="merge-keep"><strong>${UI.escapeHtml(group[0].name)}</strong><small>keep this record</small></div>${group.slice(1).map(c=>{const st=statsFor(c.id);return `<div class="merge-dup"><span>${UI.escapeHtml(c.name)}</span><small>${UI.escapeHtml(customerRouteLabel(c))} · ${st.count} invoice${st.count===1?'':'s'} · ${UI.formatMoney(st.due)}</small></div>`;}).join('')}<button type="button" class="btn-outline btn-sm" onclick="App.reviewMerge('${keep.id}','${ids}')">Review &amp; merge</button></div>`;
    }).join(''):'<p class="hint">No duplicate names detected — good.</p>';
    const body=`<div class="pay-summary">
        <div><div class="ps-label">Customers</div><div class="ps-val">${cust.length}</div></div>
        <div><div class="ps-label">Duplicate groups</div><div class="ps-val accent">${duplicates.length}</div></div>
        <div><div class="ps-label">Flagged names</div><div class="ps-val">${flagged.length}</div></div>
      </div>
      <div class="record-detail-grid">
        <div class="wide"><span>Duplicate name groups</span><strong>Merge them so statements and balances are for one true customer.</strong></div>
      </div>
      <div class="merge-groups">${groupHtml}</div>
      <div class="form-row">
        <div class="form-group"><label>Keep this customer</label><select id="mergeKeep"><option value="">Select customer…</option>${cust.slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))).map(c=>`<option value="${c.id}">${UI.escapeHtml(c.name)} — ${UI.escapeHtml(customerRouteLabel(c))}</option>`).join('')}</select></div>
        <div class="form-group"><label>Merge this duplicate into it</label><select id="mergeDup"><option value="">Select duplicate…</option>${cust.slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))).map(c=>`<option value="${c.id}">${UI.escapeHtml(c.name)} — ${UI.escapeHtml(customerRouteLabel(c))}</option>`).join('')}</select></div>
      </div>
      <button type="button" class="btn-primary" id="mergeManualBtn">Merge duplicate into keep</button>
      <p class="hint">Merging moves every invoice and payment to the kept customer, keeps the duplicate names as search aliases, and removes the duplicate record. A customer portal login linked to a duplicate blocks the merge (reassign it first).</p>`;
    UI.openModal('Customer cleanup',body,()=>true,'Close','',{hideSave:true});
    const manual=$('#mergeManualBtn');
    if(manual)manual.onclick=()=>{
      const keepId=$('#mergeKeep').value,dupId=$('#mergeDup').value;
      if(!keepId||!dupId){UI.toast('Choose the customer to keep and a duplicate.','error');return;}
      if(keepId===dupId){UI.toast('Those are the same customer.','error');return;}
      UI.closeModal();setTimeout(()=>mergeCustomersRequest(keepId,[dupId]),30);
    };
  };

  const openCustomerForm=(id)=>{
    const canManage=Auth.can('manageCustomers'),canCreate=Auth.can('createCustomers');
    if(!canManage&&!canCreate){UI.toast('Your account cannot add customers.','warn');return;}
    if(id&&!canManage){UI.toast('Only an administrator can edit existing customers.','warn');return;}
    const current=Auth.currentUser(),supervisor=current?.role==='supervisor';
    const c=id?findById(KEYS.cust,id):null;
    const teamIds=supervisor?(current?.supervisorDeliveryIds||[]):[];
    const routeList=supervisor?Data.list(KEYS.deli).filter(d=>teamIds.includes(d.id)):Data.list(KEYS.deli);
    const routeIds=new Set(routeList.map(d=>d.id));
    const salesList=supervisor?Data.list(KEYS.sales).filter(s=>Data.list(KEYS.assign).some(a=>a.salesmanId===s.id&&routeIds.has(a.deliveryManId))):Data.list(KEYS.sales);
    const body=`
      <div class="form-row">
        <div class="form-group"><label>Name *</label><input type="text" id="fName" value="${c?UI.escapeHtml(c.name):''}" placeholder="Customer / business name"></div>
        <div class="form-group"><label>Phone</label><input type="text" id="fPhone" value="${c?UI.escapeHtml(c.phone||''):''}" placeholder="+255…"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Email</label><input type="email" id="fEmail" value="${c?UI.escapeHtml(c.email||''):''}"></div>
        <div class="form-group"><label>City</label><input type="text" id="fCity" value="${c?UI.escapeHtml(c.city||''):''}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Group</label><select id="fGroup">${listOptions(Config.getList('customerGroups'),c?c.group:'Retail')}</select></div>
        <div class="form-group"><label>Credit Limit</label><input type="number" id="fCredit" min="0" step="0.01" value="${c?c.creditLimit:0}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>ERP Customer No.</label><input type="text" id="fCode" value="${c?UI.escapeHtml(c.code||''):''}" placeholder="e.g. TZC0041404"></div>
        <div class="form-group"><label>TIN</label><input type="text" id="fTin" value="${c?UI.escapeHtml(c.tin||''):''}" placeholder="Tax identification number"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Business type</label><input type="text" id="fBusinessType" value="${c?UI.escapeHtml(c.businessType||''):''}" placeholder="e.g. Duka"></div>
        <div class="form-group"><label>Postal code</label><input type="text" id="fPostal" value="${c?UI.escapeHtml(c.postalCode||''):''}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Contact person</label><input type="text" id="fContact" value="${c?UI.escapeHtml(c.contact||''):''}"></div>
        <div class="form-group"><label>Visit day</label><input type="text" id="fVisitDay" value="${c?UI.escapeHtml(c.visitDay||''):''}" placeholder="e.g. Saturday"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Delivery route</label><select id="fRoute"><option value="">Select route…</option>${routeList.map(d=>`<option value="${d.id}" ${c?.deliveryManId===d.id?'selected':''}>${UI.escapeHtml(d.name)}</option>`).join('')}</select></div>
        <div class="form-group"><label>DSR salesman</label><select id="fDsr"><option value="">Select DSR…</option>${salesList.map(s=>`<option value="${s.id}" ${c?.salesmanId===s.id?'selected':''}>${UI.escapeHtml(s.name)}</option>`).join('')}</select></div>
      </div>
      <div class="form-group"><label>Address</label><input type="text" id="fAddress" value="${c?UI.escapeHtml(c.address||''):''}"></div>
      ${supervisor?'<p class="hint">New customers are saved with one of your team routes and appear for that route\'s team.</p>':''}`;
    UI.openModal(c?'Edit Customer':'New Customer',body,()=>{
      const name=Data.sanitizeName($('#fName').value);
      if(!name||missingCustomerName(name)){UI.toast('Enter a real customer name','error');return false;}
      const routeId=$('#fRoute').value,dsrId=$('#fDsr').value;
      if(supervisor&&!teamIds.includes(routeId)){UI.toast('Choose one of your team routes for this customer.','error');return false;}
      if(dsrId&&!Data.list(KEYS.assign).some(a=>a.salesmanId===dsrId&&a.deliveryManId===routeId)){UI.toast('That DSR is not assigned to the selected route. Add the assignment first.','error');return false;}
      const routeRec=routeId?Data.list(KEYS.deli).find(d=>d.id===routeId):null;
      const item={id:c?c.id:Data.uid(),name,aliases:c?(c.aliases||[]):[],phone:Data.sanitizePhone($('#fPhone').value),email:Data.sanitizeText($('#fEmail').value),city:Data.sanitizeName($('#fCity').value),group:$('#fGroup').value||($('#fBusinessType').value||'').trim()||'Retail',creditLimit:Data.num($('#fCredit').value),address:Data.sanitizeText($('#fAddress').value),deliveryManId:routeId,salesmanId:dsrId,termsDays:c?c.termsDays:Config.get('termsDays')||30,owes:c?c.owes:0,status:c?c.status:'active',created:c?c.created:Data.today(),
        code:($('#fCode').value||'').trim().toUpperCase(),tin:($('#fTin').value||'').trim(),contact:Data.sanitizeName($('#fContact').value),visitDay:Data.sanitizeText($('#fVisitDay').value),
        postalCode:($('#fPostal').value||'').trim()||(c?(c.postalCode||''):''),
        routeName:routeRec?String(routeRec.routeName||routeRec.name):(c?(c.routeName||''):''),
        businessType:($('#fBusinessType').value||'').trim()||(c?(c.businessType||''):''),businessShort:c?(c.businessShort||''):'',businessSubType:c?(c.businessSubType||''):'',
        village:c?(c.village||''):'',geo:c?(c.geo||null):null,erp:c?(c.erp||{}):{}};
      Data.upsert(KEYS.cust,item);Data.audit(c?'update':'create','customer',item.id,(c?'Updated ':'Created ')+name+(routeId?' · route linked':''));
      UI.toast(c?'Customer updated':'Customer created'+(routeId?' with its route':''),'success');render();return true;
    },undefined,c?'Save Changes':'Create');
  };
  const deleteCustomer=(id)=>{const c=findById(KEYS.cust,id);if(!c)return;
    if(!Auth.can('manageCustomers')){UI.toast('Only an administrator can manage customer profiles.','warn');return;}
    if(Data.list(KEYS.rcv).some(r=>r.customerId===id)){UI.toast('This customer has receivables. Merge the profile or keep it so those records stay linked.','warn');return;}
    UX.confirmModal('Delete Customer','Delete '+c.name+'?',()=>{Data.remove(KEYS.cust,id);Data.audit('delete','customer',id,'Deleted '+c.name);UX.toastUndo('Customer deleted',()=>{Data.upsert(KEYS.cust,c);render();});render();},{confirmLabel:'Delete'});};

  // ---------------- Salesmen ----------------
  const renderSalesmen=()=>{
    const arr=Data.list(KEYS.sales);
    const search=($('#salesSearch').value||'').toLowerCase();
    const filtered=arr.filter(x=>`${x.name} ${x.phone} ${x.region}`.toLowerCase().includes(search));
    const per=Config.get('itemsPerPage')||10;const start=(state.pages.salesmen-1)*per;const page=filtered.slice(start,start+per);
    const cust=Data.list(KEYS.cust),assign=Data.list(KEYS.assign),routes=routesDirectory();
    UI.table($('#salesTable'),[
      {key:'name',label:'Name',type:'html',render:x=>entityLink('salesman',x.id,x.name)},{key:'phone',label:'Phone'},{key:'region',label:'Region',type:'badge'},{key:'customers',label:'Default Customers',type:'html',render:(s)=>{const mine=cust.filter(c=>c.salesmanId===s.id);return mine.length?`<span class="badge-soft">${mine.length}</span>`:'<span class="muted">—</span>';}},{key:'routes',label:'Assigned Routes',type:'html',render:(s)=>{
        const assigned=assign.filter(a=>a.salesmanId===s.id).map(a=>routes.find(r=>r.id===a.deliveryManId)).filter(Boolean);
        const chips=assigned.map(r=>`<span class="badge-soft" title="${UI.escapeHtml(r.driver?'Driver: '+r.driver:'Needs a driver')}">${UI.escapeHtml(r.name)}${r.driver?` · ${UI.escapeHtml(r.driver)}`:''}</span>`);
        if(chips.length)return chips.slice(0,3).join(' ')+(chips.length>3?`<span class="muted">+${chips.length-3}</span>`:'');
        const names=[...new Set(cust.filter(c=>c.salesmanId===s.id).map(c=>c.routeName).filter(Boolean))];
        return names.length?names.slice(0,3).map(n=>`<span class="badge-soft">${UI.escapeHtml(n)}</span>`).join(' '):'<span class="muted">—</span>';
      }},{key:'commissionRate',label:'Commission',type:'html',render:(s)=>`<span class="badge-soft">${s.commissionRate||0}%</span>`},{key:'active',label:'Active',type:'active'}
    ],page,{
      empty:{title:'No salesmen yet',text:'Add your field sales team.',action:Auth.can('manageRoutes')?{label:'+ New Salesman',onClick:()=>openSalesmanForm()}:null},
      rowActions:(s)=>Auth.can('manageRoutes')?`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.assignSalesmanRoutes('${s.id}')">Assign routes</button><button class="btn-outline btn-sm" onclick="App.editSalesman('${s.id}')">Edit</button><button class="btn-danger btn-sm" onclick="App.deleteSalesman('${s.id}')">Del</button></div>`:''
    });
    UI.pagination($('#salesPagination'),filtered.length,state.pages.salesmen,per,(p)=>{state.pages.salesmen=p;renderSalesmen();});
  };
  const openSalesmanForm=(id)=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can manage DSR profiles.','warn');return;}
    const s=id?findById(KEYS.sales,id):null;
    const body=`
      <div class="form-row">
        <div class="form-group"><label>Name *</label><input type="text" id="fName" value="${s?UI.escapeHtml(s.name):''}"></div>
        <div class="form-group"><label>Phone</label><input type="text" id="fPhone" value="${s?UI.escapeHtml(s.phone||''):''}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Region</label><select id="fRegion">${listOptions(Config.getList('regions'),s?s.region:'')}</select></div>
        <div class="form-group"><label>Commission (%)</label><input type="number" id="fComm" min="0" step="0.1" value="${s?s.commissionRate:0}"></div>
      </div>
      <div class="form-group"><label class="toggle inline"><input type="checkbox" id="fActive" ${!s||s.active?'checked':''}><span>Active</span></label></div>`;
    UI.openModal(s?'Edit Salesman':'New Salesman',body,()=>{
      const name=Data.sanitizeName($('#fName').value);
      if(!name){UI.toast('Name is required','error');return false;}
      const item={id:s?s.id:Data.uid(),name,phone:Data.sanitizePhone($('#fPhone').value),region:$('#fRegion').value,zone:'',active:$('#fActive').checked,vehicleType:'',commissionRate:Data.num($('#fComm').value),created:s?s.created:Data.today()};
      Data.upsert(KEYS.sales,item);Data.audit(s?'update':'create','salesman',item.id,(s?'Updated ':'Created ')+name);
      UI.toast(s?'Salesman updated':'Salesman created','success');render();return true;
    },undefined,s?'Save Changes':'Create');
  };
  const deleteSalesman=(id)=>{const s=findById(KEYS.sales,id);if(!s)return;
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can manage DSR profiles.','warn');return;}
    if(Data.list(KEYS.rcv).some(r=>r.salesmanId===id)||Data.list(KEYS.assign).some(a=>a.salesmanId===id)){UI.toast('This DSR is linked to business records. Deactivate the profile instead of deleting it.','warn');return;}
    Auth.users().then(result=>{
      if((result.users||[]).some(u=>u.profileId===id)){UI.toast('This DSR is linked to a login. Deactivate the profile instead of deleting it.','warn');return;}
      UX.confirmModal('Delete Salesman','Delete '+s.name+'?',()=>{Data.remove(KEYS.sales,id);Data.audit('delete','salesman',id,'Deleted '+s.name);UX.toastUndo('Salesman deleted',()=>{Data.upsert(KEYS.sales,s);render();});render();},{confirmLabel:'Delete'});
    }).catch(error=>UI.toast(error.message,'error'));};

  // ---------------- Delivery Men ----------------
  const renderDeliveryMen=()=>{
    const deli=Data.list(KEYS.deli).filter(x=>!x.erpRoute),sales=Data.list(KEYS.sales),assign=Data.list(KEYS.assign),cust=Data.list(KEYS.cust);
    const regionMap={};
    cust.forEach(c=>{const rid=c.deliveryManId;if(!rid)return;const region=String(c.city||(c.erp&&c.erp.region)||'').trim();if(region){regionMap[rid]=regionMap[rid]||{};regionMap[rid][region]=(regionMap[rid][region]||0)+1;}});
    const regionsOf=id=>Object.entries(regionMap[id]||{}).sort((a,b)=>b[1]-a[1]).map(([name])=>name);
    const dsrOf=id=>assign.filter(a=>a.deliveryManId===id).map(a=>sales.find(x=>x.id===a.salesmanId)?.name).filter(Boolean);
    const search=($('#deliSearch').value||'').toLowerCase();
    const filtered=deli.filter(x=>`${x.name} ${x.routeName||''} ${x.phone||''} ${x.zone||''} ${x.vehicleType||''} ${regionsOf(x.id).join(' ')} ${dsrOf(x.id).join(' ')}`.toLowerCase().includes(search));
    const per=Config.get('itemsPerPage')||10;const start=(state.pages.deliverymen-1)*per;const page=filtered.slice(start,start+per);
    const filterBar=$('#deliFilterBar');if(filterBar)filterBar.innerHTML='';
    UI.table($('#deliTable'),[
      {key:'name',label:'Delivery Man',type:'html',render:x=>`<div class="customer-name-cell">${entityLink('deliveryman',x.id,x.name)}${x.routeName?`<small class="cell-sub">Route: ${UI.escapeHtml(x.routeName)}</small>`:''}</div>`},
      {key:'phone',label:'Phone'},
      {key:'regions',label:'Region(s)',type:'html',render:x=>{const regions=regionsOf(x.id);return regions.length?regions.slice(0,2).map(r=>`<span class="badge-soft">${UI.escapeHtml(r)}</span>`).join(' ')+(regions.length>2?`<span class="muted">+${regions.length-2}</span>`:''):'<span class="muted">—</span>';}},
      {key:'zone',label:'Zone'},{key:'vehicleType',label:'Vehicle',type:'badge'},
      {key:'covered',label:'Salesmen Covered',type:'html',render:(d)=>{const names=dsrOf(d.id);return names.length?names.map(n=>`<span class="badge-soft">${UI.escapeHtml(n)}</span>`).join(' '):'<span class="muted">None</span>';}},
      {key:'active',label:'Active',type:'active'}
    ],page,{
      empty:{title:'No delivery men yet',text:'Add the drivers who deliver your customers\' orders. Routes are managed on the Routes page.',action:Auth.can('manageRoutes')?{label:'+ New Delivery Man',onClick:()=>openDeliveryForm()}:null},
      rowActions:(d)=>Auth.can('manageRoutes')?`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.editDelivery('${d.id}')">Edit</button><button class="btn-outline btn-sm" onclick="App.assignDelivery('${d.id}')">Assign DSRs</button><button class="btn-danger btn-sm" onclick="App.deleteDelivery('${d.id}')">Del</button></div>`:''
    });
    UI.pagination($('#deliPagination'),filtered.length,state.pages.deliverymen,per,(p)=>{state.pages.deliverymen=p;renderDeliveryMen();});
  };

  // ---------------- Routes (from customer data + recorded routes) ----------------
  const renderRoutes=()=>{
    syncCustomerRoutes();
    const directory=routesDirectory();
    const regionsAll=new Set();directory.forEach(r=>r.regions.forEach(region=>regionsAll.add(region)));
    const withoutDriver=directory.filter(r=>!r.driver).length;
    const withoutSalesmen=directory.filter(r=>!r.dsr.length).length;
    const stats=$('#routeStats');
    if(stats){
      stats.innerHTML=[
        `<span class="audit-stat"><span>Routes</span><b>${directory.length}</b></span>`,
        `<span class="audit-stat"><span>Regions covered</span><b>${regionsAll.size}</b></span>`,
        `<span class="audit-stat ${withoutDriver?'danger':''}"><span>Routes without driver</span><b>${withoutDriver}</b></span>`,
        `<span class="audit-stat ${withoutSalesmen?'danger':''}"><span>Routes without salesmen</span><b>${withoutSalesmen}</b></span>`
      ].join('');
    }
    const routeAddBtn=$('#routeAdd');if(routeAddBtn)routeAddBtn.hidden=!Auth.can('manageRoutes');
    const routeSyncBtn=$('#routeCleanup');if(routeSyncBtn)routeSyncBtn.hidden=!Auth.can('manageRoutes');
    const search=($('#routeSearch')?.value||'').toLowerCase();
    let filtered=directory.filter(r=>`${r.name} ${r.driver||''} ${r.regions.join(' ')} ${r.dsr.join(' ')}`.toLowerCase().includes(search));
    const filterMode=state.routeFilter||'all';
    if(filterMode==='no-driver')filtered=filtered.filter(r=>!r.driver);
    if(filterMode==='no-salesmen')filtered=filtered.filter(r=>!r.dsr.length);
    const filterBar=$('#routeFilterBar');
    if(filterBar){
      filterBar.innerHTML=`<div class="quality-summary"><div><strong>Routes come from your customers (route names) and what you record here</strong><span>Each route belongs to a region — several routes can share one region. Assign salesmen to the routes they sell on; delivery men are separate and follow the route.</span></div><div class="quality-actions"><button class="filter-chip ${filterMode==='all'?'active':''}" data-rfilter="all">All ${directory.length}</button><button class="filter-chip attention-chip ${filterMode==='no-driver'?'active':''}" data-rfilter="no-driver">Needs a driver ${withoutDriver}</button><button class="filter-chip ${filterMode==='no-salesmen'?'active':''}" data-rfilter="no-salesmen">No salesmen ${withoutSalesmen}</button></div></div>`;
      $$('[data-rfilter]',filterBar).forEach(btn=>btn.onclick=()=>{state.routeFilter=btn.dataset.rfilter;state.pages.routes=1;renderRoutes();});
    }
    const per=Config.get('itemsPerPage')||10;
    const totalPages=Math.max(1,Math.ceil(filtered.length/per));
    if((state.pages.routes||1)>totalPages)state.pages.routes=totalPages;
    const start=((state.pages.routes||1)-1)*per;const page=filtered.slice(start,start+per);
    UI.table($('#routesTable'),[
      {key:'name',label:'Route',type:'html',render:r=>`<div class="customer-name-cell"><strong>${UI.escapeHtml(r.name)}</strong>${r.id?'':'<span class="needs-review">From customer data</span>'}</div>`},
      {key:'regions',label:'Region(s)',type:'html',render:r=>r.regions.length?r.regions.slice(0,2).map(region=>`<span class="badge-soft">${UI.escapeHtml(region)}</span>`).join(' ')+(r.regions.length>2?`<span class="muted">+${r.regions.length-2}</span>`:''):'<span class="muted">—</span>'},
      {key:'customers',label:'Customers',type:'html',render:r=>r.customers?`<span class="badge-soft">${r.customers}</span>`:'<span class="muted">0</span>'},
      {key:'driver',label:'Driver',type:'html',render:r=>r.driver?`<span class="badge-soft">${UI.escapeHtml(r.driver)}</span>`:'<span class="needs-review">Needs a driver</span>'},
      {key:'dsr',label:'Salesmen (DSRs)',type:'html',render:r=>r.dsr.length?r.dsr.map(name=>`<span class="badge-soft">${UI.escapeHtml(name)}</span>`).join(' '):'<span class="muted">None</span>'}
    ],page,{
      empty:{title:'No routes match',text:'Clear the search or filters — routes appear from customer data automatically.'},
      onRowClick:r=>openRouteCustomers(r.name),
      rowActions:r=>{
        if(!Auth.can('manageRoutes'))return `<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.openRouteCustomers('${UI.escapeHtml(r.name).replace(/'/g,'&#39;')}')">Customers</button></div>`;
        const id=r.id||'';
        const nameAttr=UI.escapeHtml(r.name).replace(/'/g,'&#39;');
        return `<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.openRouteCustomers('${nameAttr}')">Customers</button>${id?`<button class="btn-outline btn-sm" onclick="App.assignDelivery('${id}')">Assign salesmen</button>`:`<button class="btn-outline btn-sm" onclick="App.assignRouteSalesmen('${nameAttr}')">Assign salesmen</button>`}${r.driver?`<button class="btn-outline btn-sm" onclick="App.editRoute('${id}')">Edit</button>`:`<button class="btn-outline btn-sm" onclick="App.setRouteDriver('${id||nameAttr}')">Set driver</button><button class="btn-outline btn-sm" onclick="App.editRoute('${id||nameAttr}')">Edit</button>`}${id&&r.customers===0&&!r.dsr.length?`<button class="btn-danger btn-sm" onclick="App.deleteDelivery('${id}')">Del</button>`:''}</div>`;
      }
    });
    UI.pagination($('#routePagination'),filtered.length,state.pages.routes||1,per,p=>{state.pages.routes=p;renderRoutes();});
  };
  const openRouteCustomers=routeName=>{
    const name=String(routeName||'').trim();if(!name)return;
    if(Auth.canPage('customers')){
      go('customers');
      setTimeout(()=>{const sel=$('#custFilterRoute');if(sel&&[...sel.options].some(option=>option.value===name)){sel.value=name;state.pages.customers=1;renderCustomers();}},80);
    }else if(Auth.canPage('statements')){
      state.pendingStatementRoute=name;state.statementTypeOverride='overview';go('statements');
    }
  };
  const assignRouteSalesmen=routeName=>{const id=ensureRouteRecord(routeName);if(id)assignDelivery(id);};
  const setRouteDriver=target=>{
    const id=String(target||'').startsWith('virtual:')||!findById(KEYS.deli,target)?ensureRouteRecord(target):target;
    if(id)assignDriver(id);
  };
  const openRouteForm=target=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can manage routes.','warn');return;}
    const d=target?findById(KEYS.deli,target):null;
    const currentName=d?routeDisplayName(d):(typeof target==='string'&&!target.startsWith('virtual:')?target:'');
    const body=`
      <div class="form-row">
        <div class="form-group"><label>Route name *</label><input type="text" id="fRouteName" value="${UI.escapeHtml(currentName)}" placeholder="e.g. Bunju A Kibaha"></div>
        <div class="form-group"><label>Region</label><input type="text" id="fRouteRegion" value="${d?UI.escapeHtml(d.region||''):''}" placeholder="From customer data when empty"></div>
      </div>
      ${d&&!d.erpRoute?`<p class="hint">This route is currently driven by ${UI.escapeHtml(d.name)} — renaming keeps the driver and reassigns the label.</p>`:'<p class="hint">A route is a selling/delivery area (e.g. Bunju A Kibaha, Mbezi Tangibovu). Regions group several routes and come from your customers when left empty.</p>'}`;
    UI.openModal(d?'Edit route':'New route',body,()=>{
      const name=Data.sanitizeName($('#fRouteName').value);
      if(!name){UI.toast('Route name is required','error');return false;}
      const region=Data.sanitizeName($('#fRouteRegion').value);
      let item;
      if(d){
        item={...d,routeName:name,region,erpRoute:d.erpRoute?true:false,name:d.erpRoute?name:d.name};
        if(d.erpRoute&&d.name!==name){ /* keep route record name aligned */ }
      }else{
        item={id:Data.uid(),name,routeName:name,phone:'',zone:region,vehicleType:'',region,active:true,commissionRate:0,created:Data.today(),erpRoute:true};
      }
      Data.upsert(KEYS.deli,item);
      Data.audit(d?'update':'create','delivery_man',item.id,(d?'Updated':'Created')+' route '+name);
      UI.toast(d?'Route updated':'Route created','success');render();return true;
    },undefined,d?'Save changes':'Create route');
  };

  const assignDriver=(id)=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can assign drivers.','warn');return;}
    const d=findById(KEYS.deli,id);if(!d)return;
    const routeLabel=String(d.routeName||d.name).trim();
    const body=`
      <div class="form-group"><label>Route</label><input type="text" value="${UI.escapeHtml(routeLabel)}" disabled></div>
      <div class="form-row">
        <div class="form-group"><label>Driver name *</label><input type="text" id="fDriver" placeholder="e.g. Juma Komba"></div>
        <div class="form-group"><label>Phone</label><input type="text" id="fDPhone" placeholder="+255…"></div>
      </div>
      <p class="hint">Customers on this route stay linked — only the name changes from the route to your driver. Re-importing your ERP sheet links new customers straight to this driver.</p>`;
    UI.openModal('Set driver for this route',body,()=>{
      const name=Data.sanitizeName($('#fDriver').value);
      if(!name){UI.toast("Enter the driver's name",'error');return false;}
      const item={...d,name,phone:Data.sanitizePhone($('#fDPhone').value)||d.phone||'',routeName:routeLabel,erpRoute:false,driverAssigned:Data.today()};
      Data.upsert(KEYS.deli,item);Data.audit('update','delivery_man',id,`Assigned driver ${name} to route ${routeLabel}`);
      UI.toast(name+' now covers '+routeLabel,'success');render();return true;
    },'Cancel','Set driver');
  };
  const openDeliveryForm=(id)=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can manage delivery profiles.','warn');return;}
    const d=id?findById(KEYS.deli,id):null;
    const body=`
      <div class="form-row">
        <div class="form-group"><label>Driver name *</label><input type="text" id="fName" value="${d?UI.escapeHtml(d.name):''}"></div>
        <div class="form-group"><label>Phone</label><input type="text" id="fPhone" value="${d?UI.escapeHtml(d.phone||''):''}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Zone</label><input type="text" id="fZone" value="${d?UI.escapeHtml(d.zone||''):''}"></div>
        <div class="form-group"><label>Vehicle</label><select id="fVehicle">${listOptions(Config.getList('vehicleTypes'),d?d.vehicleType:'Van')}</select></div>
      </div>
      <div class="form-group"><label class="toggle inline"><input type="checkbox" id="fActive" ${!d||d.active?'checked':''}><span>Active</span></label></div>
      <p class="hint">Delivery men are the drivers. Routes (e.g. Bunju A Kibaha) are managed on the Routes page — assign a driver to a route there.</p>`;
    UI.openModal(d?'Edit Delivery Man':'New Delivery Man',body,()=>{
      const name=Data.sanitizeName($('#fName').value);
      if(!name){UI.toast('Name is required','error');return false;}
      const item={...(d||{}),id:d?d.id:Data.uid(),name,phone:Data.sanitizePhone($('#fPhone').value),zone:Data.sanitizeName($('#fZone').value),vehicleType:$('#fVehicle').value,region:d?(d.region||''):'',active:$('#fActive').checked,commissionRate:d?(d.commissionRate||0):0,created:d?d.created:Data.today(),erpRoute:false,routeName:d?(d.routeName||''):''};
      Data.upsert(KEYS.deli,item);Data.audit(d?'update':'create','delivery_man',item.id,(d?'Updated ':'Created ')+name);
      UI.toast(d?'Delivery man updated':'Delivery man created','success');render();return true;
    },undefined,d?'Save Changes':'Create');
  };
  const deleteDelivery=(id)=>{const d=findById(KEYS.deli,id);if(!d)return;
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can manage delivery profiles.','warn');return;}
    if(Data.list(KEYS.rcv).some(r=>r.deliveryManId===id)||Data.list(KEYS.assign).some(a=>a.deliveryManId===id)){UI.toast('This route is linked to business records. Deactivate the profile instead of deleting it.','warn');return;}
    Auth.users().then(result=>{
      if((result.users||[]).some(u=>u.profileId===id||(u.supervisorDeliveryIds||[]).includes(id))){UI.toast('This route is linked to a login or supervisor team. Deactivate the profile instead of deleting it.','warn');return;}
      UX.confirmModal('Delete Delivery Man','Delete '+d.name+'?',()=>{Data.remove(KEYS.deli,id);Data.set(KEYS.assign,Data.list(KEYS.assign).filter(a=>a.deliveryManId!==id));Data.audit('delete','delivery_man',id,'Deleted '+d.name);UX.toastUndo('Delivery man deleted',()=>{Data.upsert(KEYS.deli,d);render();});render();},{confirmLabel:'Delete'});
    }).catch(error=>UI.toast(error.message,'error'));};

  const withRequiredAssignments=assignList=>{
    const seen=new Set(assignList.map(a=>`${a.salesmanId}|${a.deliveryManId}`));
    Data.list(KEYS.rcv).forEach(r=>{
      if(!r.salesmanId||!r.deliveryManId)return;
      const key=`${r.salesmanId}|${r.deliveryManId}`;
      if(seen.has(key))return;
      seen.add(key);
      assignList.push({id:Data.uid(),salesmanId:r.salesmanId,deliveryManId:r.deliveryManId});
    });
    return assignList;
  };
  const assignSalesmanRoutes=(salesmanId)=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can change route assignments.','warn');return;}
    const s=findById(KEYS.sales,salesmanId);if(!s)return;
    let routes=routesDirectory();
    routes.filter(r=>!r.id).forEach(r=>ensureRouteRecord(r.name));
    routes=routesDirectory();
    const assign=Data.list(KEYS.assign);
    if(!routes.length){UI.toast('No routes yet — add routes or customers with routes first.','info');return;}
    const rows=routes.map(r=>{const on=assign.some(a=>a.salesmanId===salesmanId&&a.deliveryManId===r.id);
      const meta=[r.driver?`Driver: ${r.driver}`:(r.placeholder?'Needs a driver':''),r.regions.length?`Region: ${r.regions.slice(0,2).join(', ')}`:'',`${r.customers} customer${r.customers===1?'':'s'}`].filter(Boolean).join(' · ');
      return `<label class="assign-row"><input type="checkbox" data-rid="${r.id}" ${on?'checked':''}><span><strong>${UI.escapeHtml(r.name)}</strong><small class="cell-sub">${UI.escapeHtml(meta)}</small></span></label>`;}).join('');
    const body=`<p class="hint" style="padding:0 0 .75rem">Routes come from your customer data and your route list. Choose every route ${UI.escapeHtml(s.name)} sells on — delivery men follow automatically from the route.</p><div class="assign-list">${rows}</div>`;
    UI.openModal('Assign routes — '+s.name,body,async()=>{
      const checked=$$('#modalBody input[data-rid]').filter(c=>c.checked).map(c=>c.dataset.rid);
      const required=[...new Set(Data.list(KEYS.rcv).filter(r=>r.salesmanId===salesmanId&&r.deliveryManId).map(r=>r.deliveryManId))];
      const kept=[...new Set([...checked,...required])];
      const chosen=kept.map(id=>Data.list(KEYS.deli).find(d=>d.id===id)).filter(Boolean);
      const byName={};chosen.forEach(r=>{byName[String(r.name||'').toLowerCase()]=r.id;if(r.routeName)byName[String(r.routeName).toLowerCase()]=r.id;});
      try{
        // 1) save the assignment pairs first so the new route links are valid
        let list=Data.list(KEYS.assign).filter(a=>a.salesmanId!==salesmanId);
        kept.forEach(rid=>list.push({id:Data.uid(),salesmanId,deliveryManId:rid}));
        list=withRequiredAssignments(list);
        await Auth.request('/api/data/assign',{method:'PUT',body:JSON.stringify({records:list})});
        // 2) link this salesman's customers (and their invoices) that only carry a route name
        for(const c of Data.list(KEYS.cust)){
          if(c.salesmanId!==salesmanId||c.deliveryManId)continue;
          const rn=String(c.routeName||'').trim().toLowerCase();
          if(!rn||!byName[rn])continue;
          await Auth.request('/api/data/cust/'+encodeURIComponent(c.id),{method:'PUT',body:JSON.stringify({record:{...c,deliveryManId:byName[rn]}})});
        }
        for(const r of Data.list(KEYS.rcv)){
          if(r.salesmanId!==salesmanId||r.deliveryManId)continue;
          const c=Data.list(KEYS.cust).find(x=>x.id===r.customerId);
          const rn=String(c?.routeName||'').trim().toLowerCase();
          const target=rn?byName[rn]:null;
          if(!target)continue;
          await Auth.request('/api/data/rcv/'+encodeURIComponent(r.id),{method:'PUT',body:JSON.stringify({record:{...r,deliveryManId:target}})});
        }
        const leftovers=Data.list(KEYS.rcv).filter(r=>r.salesmanId===salesmanId&&!r.deliveryManId).length;
        await Data.refreshServerData();
        Data.audit('assign','salesman',salesmanId,`Updated routes for ${s.name}: ${kept.length}`);
        UI.toast(`Routes updated for ${s.name}`+(leftovers?` — ${leftovers} invoice${leftovers===1?'':'s'} still have no route; set routes on their customers.`:''),leftovers?'warn':'success');
        render();return true;
      }catch(error){
        try{await Data.refreshServerData();}catch(e){}
        UI.toast(error.message,'error');render();return false;
      }
    },undefined,'Save routes');
  };
  const assignDelivery=(deliId)=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can change route assignments.','warn');return;}
    const d=findById(KEYS.deli,deliId);if(!d)return;
    const sales=Data.list(KEYS.sales),assign=Data.list(KEYS.assign);
    if(!sales.length){UI.toast('Add salesmen first','warn');return;}
    const rows=sales.map(s=>{const on=assign.some(a=>a.deliveryManId===deliId&&a.salesmanId===s.id);
      return `<label class="assign-row"><input type="checkbox" data-sid="${s.id}" ${on?'checked':''}><span>${UI.escapeHtml(s.name)}</span></label>`;}).join('');
    const body=`<p class="hint" style="padding:0 0 .75rem">Assign which salesmen ${UI.escapeHtml(d.name)} delivers for. One delivery man can cover many salesmen.</p><div class="assign-list">${rows}</div>`;
    UI.openModal('Assign Salesmen',body,()=>{
      const checked=$$('#modalBody input[data-sid]').filter(c=>c.checked).map(c=>c.dataset.sid);
      let list=Data.list(KEYS.assign).filter(a=>a.deliveryManId!==deliId);
      checked.forEach(sid=>list.push({id:Data.uid(),deliveryManId:deliId,salesmanId:sid}));
      list=withRequiredAssignments(list);
      Data.set(KEYS.assign,list);Data.audit('assign','delivery_man',deliId,'Updated salesman assignments');
      // Customers follow their DSR: these salesmen's customers that have no
      // route yet are linked to this route. Customers already on any route
      // keep their route — routes are never stolen by an assignment.
      let claimed=0;
      const custData=Data.list(KEYS.cust).map(c=>{
        if(!checked.includes(c.salesmanId))return c;
        const rid=String(c.deliveryManId||'');
        if(rid)return c;                                   // already has a route — leave it
        claimed++;return{...c,deliveryManId:deliId};
      });
      if(claimed){Data.set(KEYS.cust,custData);Data.audit('assign','customers',deliId,`Linked ${claimed} customer${claimed===1?'':'s'} of the assigned salesmen to ${d.name}`);}
      UI.toast(claimed?`Assignments updated — ${claimed} customer${claimed===1?'':'s'} now delivered by ${d.name}`:'Assignments updated','success');render();return true;
    },undefined,'Save');
  };

  // ---------------- Aging ----------------
  const renderAging=()=>{
    const range=$('#agingRange').value;
    const now=new Date();let start=new Date(now);
    if(range==='30d')start.setDate(now.getDate()-30);else if(range==='90d')start.setDate(now.getDate()-90);else if(range==='1y')start.setFullYear(now.getFullYear()-1);
    const rcv=Data.list(KEYS.rcv).filter(x=>range==='all'||new Date(x.created||0)>=start);
    const cust=Data.list(KEYS.cust),sales=Data.list(KEYS.sales);
    const buckets={};rcv.forEach(x=>{const b=x.agingBucket||Data.agingBucket(x.dueDate);buckets[b]=(buckets[b]||0)+(x.balance||0);});
    const order=Data.agingLabels();
    const keys=Object.keys(buckets).sort((a,b)=>{const ia=order.indexOf(a),ib=order.indexOf(b);return (ia<0?99:ia)-(ib<0?99:ib);});
    UI.renderChart('chartAgingBuckets',keys.length?keys:['current'],keys.length?keys.map(k=>buckets[k]):[0],cssVar('--accent','#2563eb'));
    const detail=rcv.filter(x=>(x.balance||0)>0).map(x=>{const c=cust.find(y=>y.id===x.customerId),s=sales.find(y=>y.id===x.salesmanId);return{_id:x.id,invoice:x.invoice,customerId:x.customerId,customer:c?c.name:'—',salesmanId:x.salesmanId,salesman:s?s.name:'—',balance:x.balance,bucket:x.agingBucket||Data.agingBucket(x.dueDate),dueDate:x.dueDate,status:x.status};}).sort((a,b)=>b.balance-a.balance);
    state.agingDetail=detail;
    const per=Config.get('itemsPerPage')||10;
    const totalPages=Math.max(1,Math.ceil(detail.length/per));
    if(state.pages.aging>totalPages)state.pages.aging=totalPages;
    const pageStart=(state.pages.aging-1)*per;
    UI.table($('#agingTable'),[
      {key:'invoice',label:'Invoice',type:'html',render:r=>entityLink('receivable',r._id,r.invoice)},{key:'customer',label:'Customer',type:'html',render:r=>entityLink('customer',r.customerId,r.customer)},{key:'salesman',label:'Salesman',type:'html',render:r=>entityLink('salesman',r.salesmanId,r.salesman)},{key:'balance',label:'Balance',type:'money',align:'right'},{key:'bucket',label:'Bucket',type:'badge'},{key:'dueDate',label:'Due',type:'date'},{key:'status',label:'Status',type:'status'}
    ],detail.slice(pageStart,pageStart+per),{
      empty:{title:'No outstanding balances',text:'Nothing is owed in this period.'},
      rowActions:(r)=>`<div class="row-actions">${Auth.can('collectPayment')?`<button class="btn-success btn-sm" onclick="App.collectPayment('${r._id}')">Collect</button>`:''}<button class="btn-outline btn-sm" onclick="App.printReceipt('${r._id}')">Print</button></div>`
    });
    UI.pagination($('#agingPagination'),detail.length,state.pages.aging,per,p=>{state.pages.aging=p;renderAging();});
  };

  // ---------------- Payments ----------------
  const renderPayments=()=>{
    maybeRestoreViewPrefs('payments',{paySearch:'search'});
    const pay=Data.list(KEYS.pay),rcv=Data.list(KEYS.rcv),cust=Data.list(KEYS.cust);
    const add=$('#payAdd');if(add)add.hidden=!Auth.can('collectPayment');
    const search=($('#paySearch').value||'').toLowerCase();
    const filtered=pay.filter(p=>{const r=rcv.find(y=>y.id===p.receivableId);const c=r?cust.find(y=>y.id===r.customerId):null;return `${p.amount} ${p.method} ${p.reference} ${p.collectorName||''} ${p.returnItem||''} ${p.returnReason||''} ${r?r.invoice:''} ${c?c.name:''}`.toLowerCase().includes(search);});
    const per=Config.get('itemsPerPage')||10;
    const totalPages=Math.max(1,Math.ceil(filtered.length/per));
    if(state.pages.payments>totalPages)state.pages.payments=totalPages;
    const start=(state.pages.payments-1)*per;
    const page=filtered.slice(start,start+per);
    UI.table($('#payTable'),[
      {key:'date',label:'Date',type:'date'},{key:'reference',label:'Reference'},{key:'invoice',label:'Invoice',type:'html',render:p=>p.receivableId?entityLink('receivable',p.receivableId,p.invoice):'<span class="muted">—</span>'},{key:'customer',label:'Customer',type:'html',render:p=>entityLink('customer',p.customerId,p.customer)},{key:'amount',label:'Amount / credit',type:'money',align:'right'},{key:'method',label:'Type',type:'badge'},{key:'collector',label:'Collected by',type:'html',render:p=>entityLink(p.collectorRole==='salesman'?'salesman':'deliveryman',p.collectorProfileId,p.collector)},{key:'notes',label:'Details'}
    ],page.map(p=>{const r=rcv.find(y=>y.id===p.receivableId);const c=r?cust.find(y=>y.id===r.customerId):null;const isReturn=p.type==='goods_return';return{payId:p.id,_id:r?r.id:'',receivableId:r?r.id:'',customerId:r?r.customerId:'',date:p.date,reference:p.reference||'—',invoice:r?r.invoice:'—',customer:c?c.name:'—',amount:p.amount,method:isReturn?'Goods return · '+(p.returnItem||'item'):(p.method||'Cash'),collector:p.collectorName||'—',collectorProfileId:p.collectorProfileId||'',collectorRole:p.collectorRole||'',notes:isReturn?`${p.returnQuantity||''} × ${p.returnItem||'item'} · ${p.returnReason||''}`:(p.notes||'—')};}),{
      empty:{title:'No payments recorded',text:'Use + Record Payment to collect cash or record returned goods.'},
      totals:filtered.length?{invoice:filtered.length+' shown',amount:filtered.reduce((a,p)=>a+(p.amount||0),0)}:null,
      onRowClick:(p)=>p.payId?viewPayment(p.payId):(p._id?viewReceivable(p._id):null),
      rowActions:(r)=>r.payId?`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.viewPayment('${r.payId}')">Info</button>${canEditPayment(findById(KEYS.pay,r.payId))?`<button class="btn-success btn-sm" onclick="App.editPayment('${r.payId}')">Edit</button><button class="btn-danger btn-sm" onclick="App.deletePayment('${r.payId}')">Delete</button>`:''}<button class="btn-outline btn-sm" onclick="App.viewReceivable('${r._id}')">Invoice</button></div>`:''
    });
    UI.pagination($('#payPagination'),filtered.length,state.pages.payments,per,(p)=>{state.pages.payments=p;renderPayments();});
    renderShortages();
  };

  // ---------------- Worker shortages (money held by staff) ----------------
  const shortageReasons=()=>{const list=Config.getList('shortageReasons');return list.length?list:['Collected but not delivered','Lost or stolen','Counting error','Damaged or missing goods','Other responsibility failure'];};
  const shortageCategoryLabel=key=>String(key||'');
  const shortageStatusLabel=status=>({open:'Open — worker owes',recovered:'Recovered — money received',written_off:'Written off'}[status]||'Open');
  const renderShortages=()=>{
    const wrap=$('#shortageBlock');if(!wrap)return;
    const canManage=Auth.can('manageShortages');
    wrap.hidden=false;
    const add=$('#shortAdd');if(add)add.hidden=!canManage;
    const shorts=Data.list(KEYS.short)||[];
    const open=shorts.filter(s=>(s.status||'open')==='open');
    const recovered=shorts.filter(s=>s.status==='recovered');
    const writtenOff=shorts.filter(s=>s.status==='written_off');
    const sum=list=>list.reduce((a,s)=>a+(s.amount||0),0);
    const byWorker={};open.forEach(s=>{byWorker[s.workerName||'—']=(byWorker[s.workerName||'—']||0)+(s.amount||0);});
    const topWorker=Object.entries(byWorker).sort((a,b)=>b[1]-a[1])[0];
    const summary=$('#shortSummary');
    if(summary)summary.innerHTML=shorts.length?[
      `<span class="ls-item danger"><span>Open shortages</span><b>${open.length} · ${UI.formatMoney(sum(open))}</b></span>`,
      `<span class="ls-item"><span>Recovered</span><b>${recovered.length} · ${UI.formatMoney(sum(recovered))}</b></span>`,
      `<span class="ls-item"><span>Written off</span><b>${writtenOff.length} · ${UI.formatMoney(sum(writtenOff))}</b></span>`,
      topWorker?`<span class="ls-item danger"><span>Highest now</span><b>${UI.escapeHtml(topWorker[0])} · ${UI.formatMoney(topWorker[1])}</b></span>`:''
    ].join(''):`<span class="ls-item"><span>Worker shortages</span><b>None recorded</b></span>`;
    UI.table($('#shortTable'),[
      {key:'date',label:'Date',type:'date'},
      {key:'worker',label:'Worker',type:'html',render:s=>`<div class="worker-cell">${entityLink(s.workerRole==='salesman'?'salesman':'deliveryman',s.workerProfileId,s.workerName||'—')}<span class="badge-role badge-role-${s.workerRole||'deliveryman'}">${s.workerRole==='salesman'?'DSR':'Delivery'}</span></div>`},
      {key:'invoice',label:'Invoice',type:'html',render:s=>s.receivableId?entityLink('receivable',s.receivableId,s.invoice):'<span class="muted">Float</span>'},
      {key:'amount',label:'Shortage',type:'money',align:'right'},
      {key:'categoryLabel',label:'Reason',type:'badge'},
      {key:'statusLabel',label:'Status',type:'html',render:s=>`<span class="badge-status ${s.status==='recovered'?'status-paid':s.status==='written_off'?'status-pending':'status-partial'}">${UI.escapeHtml(s.statusLabel)}</span>`},
      {key:'notes',label:'Notes'}
    ],shorts.map(s=>({...s,categoryLabel:shortageCategoryLabel(s.category),statusLabel:shortageStatusLabel(s.status),invoice:s.invoice||'—',notes:s.notes||'—'})).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))),{
      empty:{title:'No shortages recorded',text:canManage?'Customer paid, money not delivered — record it here.':'No shortages have been recorded for your account.'},
      totals:shorts.length?{invoice:shorts.length+' records',amount:shorts.reduce((a,s)=>a+(s.amount||0),0)}:null,
      rowActions:(s)=>canManage?`<div class="row-actions">${(s.status||'open')==='open'?`<button class="btn-success btn-sm" onclick="App.setShortageStatus('${s.id}','recovered')">Recovered</button><button class="btn-outline btn-sm" onclick="App.setShortageStatus('${s.id}','written_off')">Write off</button>`:`<button class="btn-outline btn-sm" onclick="App.setShortageStatus('${s.id}','open')">Reopen</button>`}</div>`:''
    });
  };

  const openShortageForm=()=>{
    if(!Auth.can('manageShortages')){UI.toast('Only an administrator can record a worker shortage.','warn');return;}
    const deli=Data.list(KEYS.deli),sales=Data.list(KEYS.sales),cust=Data.list(KEYS.cust);
    const categories=shortageReasons().map(label=>`<option value="${UI.escapeHtml(label)}">${UI.escapeHtml(label)}</option>`).join('');
    const invoiceOptions=(role,workerId)=>{
      const rcv=Data.list(KEYS.rcv).filter(r=>(r.balance||0)>0&&(role==='deliveryman'?r.deliveryManId===workerId:r.salesmanId===workerId));
      return `<option value="">No specific invoice (company float)</option>`+rcv.map(r=>`<option value="${r.id}">${UI.escapeHtml(r.invoice)} · ${UI.escapeHtml(cust.find(c=>c.id===r.customerId)?.name||'—')} · ${UI.formatMoney(r.balance)} due</option>`).join('');
    };
    const body=`<div class="pay-summary"><div><div class="ps-label">What happened</div><div class="ps-val">Customer paid — money not delivered</div></div><div><div class="ps-label">Effect</div><div class="ps-val">Invoice settled · worker owes</div></div></div>
      <div class="form-row">
        <div class="form-group"><label>Worker type *</label><select id="sRole"><option value="deliveryman">Delivery Man</option><option value="salesman">DSR Salesman</option></select></div>
        <div class="form-group"><label>Worker *</label><select id="sWorker"></select></div>
      </div>
      <div class="form-group"><label>Linked invoice</label><select id="sInvoice"></select><div class="hint">The invoice is settled and the worker owes it. Leave unlinked for lost float.</div></div>
      <div class="form-row">
        <div class="form-group"><label>Shortage amount *</label><input type="number" id="sAmount" min="0" step="0.01" placeholder="0.00"></div>
        <div class="form-group"><label>Date</label><input type="date" id="sDate" value="${Data.today()}"></div>
      </div>
      <div class="form-group"><label>Reason *</label><select id="sCategory">${categories}</select></div>
      <div class="form-group"><label>Notes</label><textarea id="sNotes" rows="2" maxlength="500" placeholder="What happened, where the money is, what was agreed…"></textarea></div>`;
    UI.openModal('Record Worker Shortage',body,()=>{
      const workerId=$('#sWorker').value,amount=Data.num($('#sAmount').value);
      if(!workerId){UI.toast('Choose the responsible worker.','error');return false;}
      if(amount<=0){UI.toast('Enter the shortage amount.','error');return false;}
      const payload={workerRole:$('#sRole').value,workerProfileId:workerId,receivableId:$('#sInvoice').value||'',amount,date:$('#sDate').value||Data.today(),category:$('#sCategory').value,notes:Data.sanitizeText($('#sNotes').value)};
      const linked=Data.list(KEYS.rcv).find(r=>r.id===payload.receivableId);
      if(linked&&amount>(linked.balance||0)){UI.toast('The shortage amount exceeds the invoice balance of '+UI.formatMoney(linked.balance)+'.','error');return false;}
      if(Data.serverMode){
        Auth.request('/api/shortages',{method:'POST',body:JSON.stringify(payload)})
          .then(async()=>{await Data.refreshServerData();UI.toast('Shortage recorded — worker now owes '+UI.formatMoney(amount),'success');render();})
          .catch(error=>UI.toast(error.message,'error'));
        return true;
      }
      const worker=Data.list(payload.workerRole==='salesman'?KEYS.sales:KEYS.deli).find(x=>x.id===workerId)||{name:'Worker'};
      let invoice='',customerId='',paymentId='';
      if(linked){
        linked.paid=(linked.paid||0)+amount;linked.balance=Math.max(0,(linked.balance||0)-amount);linked.status=linked.balance<=0?'paid':'partial';
        Data.upsert(KEYS.rcv,linked);invoice=linked.invoice;customerId=linked.customerId;
        paymentId=Data.uid();
        Data.upsert(KEYS.pay,{id:paymentId,receivableId:linked.id,amount,type:'cash',method:'Worker Collection',date:payload.date,reference:'SHORTAGE',notes:'Customer paid '+(worker.name||'worker')+'; recorded with the shortage file.',collectorUserId:Auth.currentUser()?.id||'',collectorName:worker.name||'Worker',collectorProfileId:workerId,collectorRole:payload.workerRole==='salesman'?'salesman':'deliveryman',createdBy:Auth.currentUser()?.id||'',createdAt:new Date().toISOString()});
        Data.audit('payment','receivable',linked.id,'Customer payment of '+UI.formatMoney(amount)+' on '+invoice+' was collected by '+(worker.name||'worker')+' and is held as a shortage');
      }
      Data.upsert(KEYS.short,{id:Data.uid(),workerRole:payload.workerRole,workerProfileId:workerId,workerName:worker.name||'Worker',receivableId:payload.receivableId,invoice,customerId,paymentId,amount,date:payload.date,category:payload.category,notes:payload.notes,status:'open',recoveredAt:'',recoveredBy:'',createdBy:Auth.currentUser()?.id||'',createdAt:new Date().toISOString()});
      Data.audit('shortage','worker',workerId,'Shortage of '+UI.formatMoney(amount)+' against '+(worker.name||'worker')+' ('+shortageCategoryLabel(payload.category)+')'+(invoice?' on invoice '+invoice:''));
      UI.toast('Shortage recorded — worker now owes '+UI.formatMoney(amount),'success');
      render();
      return true;
    },undefined,'Record Shortage');
    const roleSelect=$('#sRole'),workerSelect=$('#sWorker'),invoiceSelect=$('#sInvoice'),amountInput=$('#sAmount');
    const fillWorkers=()=>{
      const role=roleSelect.value,items=role==='salesman'?sales:deli;
      workerSelect.innerHTML=items.length?items.map(x=>`<option value="${x.id}">${UI.escapeHtml(x.name)}</option>`).join(''):'<option value="">Add profiles first</option>';
      fillInvoices();
    };
    const fillInvoices=()=>{
      const role=roleSelect.value,workerId=workerSelect.value;
      invoiceSelect.innerHTML=invoiceOptions(role,workerId);
      syncAmount();
    };
    const syncAmount=()=>{const linked=Data.list(KEYS.rcv).find(r=>r.id===invoiceSelect.value);if(linked)amountInput.value=Number(linked.balance||0).toFixed(2);};
    roleSelect.onchange=fillWorkers;workerSelect.onchange=fillInvoices;invoiceSelect.onchange=syncAmount;
    fillWorkers();
  };

  const setShortageStatus=(id,status)=>{
    if(!Auth.can('manageShortages')){UI.toast('Only an administrator can update a shortage.','warn');return;}
    const record=(Data.list(KEYS.short)||[]).find(s=>s.id===id);if(!record)return;
    const labels={recovered:'mark this shortage recovered',written_off:'write off this shortage',open:'reopen this shortage'};
    UX.confirmModal('Update shortage',`You will ${labels[status]||'update this shortage'} for ${record.workerName||'this worker'} — ${UI.formatMoney(record.amount)}.`,async()=>{
      try{
        if(Data.serverMode){await Auth.request('/api/shortages/status',{method:'POST',body:JSON.stringify({id,status})});await Data.refreshServerData();}
        else{record.status=status;record.recoveredAt=status==='recovered'?Data.today():'';record.recoveredBy=status==='recovered'?(Auth.currentUser()?.fullName||''):'',Data.upsert(KEYS.short,record);Data.audit('shortage_status','worker',record.workerProfileId,'Shortage of '+UI.formatMoney(record.amount)+' against '+(record.workerName||'worker')+' '+(status==='recovered'?'marked recovered':status==='written_off'?'written off':'reopened'));}
        UI.toast(status==='recovered'?'Shortage recovered':status==='written_off'?'Shortage written off':'Shortage reopened','success');
        render();
      }catch(error){UI.toast(error.message,'error');}
    },{confirmLabel:status==='recovered'?'Mark recovered':status==='written_off'?'Write off':'Reopen',danger:status==='written_off'});
  };

  // ---------------- Customer, salesman and delivery statements ----------------
  const openCustomerStatement=customerId=>{
    if(!customerId)return;
    state.statementTypeOverride='customer';state.statementTypeChosen=true;state.statementProfileId=customerId;state.statementTypeOverride='customer';
    state.pendingStatementOpen=customerId;
    go('statements');
  };
  const resetStatementFilters=()=>{
    const setVal=(id,val)=>{const el=$('#'+id);if(el)el.value=val;};
    setVal('statementDriver','');setVal('statementSalesman','all');setVal('statementRoute','');setVal('statementRegion','');
    setVal('statementCustomer','');setVal('statementStatus','all');setVal('statementSearch','');
    setVal('statementSort','owes-desc');setVal('statementRange','all');setVal('statementFrom','');setVal('statementTo','');
    state.pendingStatementRoute=null;state.pages.statements=1;renderStatements();UI.toast('Statement filters cleared','info');
  };
  const renderStatements=()=>{
    const current=Auth.currentUser(),customerOnly=current?.role==='customer';
    const typeSelect=$('#statementType'),profileSelect=$('#statementProfile'),profileField=$('#statementProfileField'),rangeSelect=$('#statementRange');
    const canCustomer=customerOnly||Auth.can('viewCustomerStatements');
    if(typeSelect){
      const prevType=typeSelect.value;
      typeSelect.innerHTML=[['customer','Customer'],['salesman','DSR Salesman'],['deliveryman','Route'],['overview','Route / Region report']]
        .filter(([value])=>value!=='customer'||canCustomer)
        .map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
      typeSelect.disabled=customerOnly;
      if(state.statementTypeOverride&&[...typeSelect.options].some(option=>option.value===state.statementTypeOverride)){
        typeSelect.value=state.statementTypeOverride;state.statementTypeOverride=null;
      }
      else if(!state.statementTypeChosen&&['salesman','deliveryman','supervisor'].includes(current?.role))typeSelect.value='overview';
      else if(prevType&&[...typeSelect.options].some(option=>option.value===prevType))typeSelect.value=prevType;
      else if(customerOnly)typeSelect.value='customer';
      else typeSelect.value=canCustomer?'customer':'salesman';
    }
    const type=customerOnly?'customer':(typeSelect?.value||'salesman');
    const key=type==='customer'?KEYS.cust:type==='salesman'?KEYS.sales:KEYS.deli;
    const profileRows=Data.list(key);
    const profileLabel=item=>type==='deliveryman'?`${routeDisplayName(item)}${item.erpRoute?'':` · ${item.name}`}`:item.name;
    if(profileSelect){
      profileSelect.innerHTML=profileRows.map(item=>`<option value="${UI.escapeHtml(item.id)}">${UI.escapeHtml(profileLabel(item))}</option>`).join('');
      const desired=customerOnly?current.profileId:((state.pendingStatementOpen&&type==='customer'?state.pendingStatementOpen:'')||state.statementProfileId||profileSelect.value||profileRows[0]?.id||'');
      profileSelect.value=profileRows.some(item=>item.id===desired)?desired:(profileRows[0]?.id||'');
      state.statementProfileId=profileSelect.value;
    }
    if(state.pendingStatementOpen&&type==='customer')state.pendingStatementOpen=null;
    if(rangeSelect&&!rangeSelect.value)rangeSelect.value='all';
    const fromInput=$('#statementFrom'),toInput=$('#statementTo');
    const fromField=$('#statementFromField'),toField=$('#statementToField');
    const isCustom=rangeSelect?.value==='custom';
    if(fromField)fromField.hidden=!isCustom;
    if(toField)toField.hidden=!isCustom;
    const rangeVal=rangeSelect?.value||'all';
    let rangeStart='',rangeEnd='';
    if(isCustom){rangeStart=fromInput?.value||'';rangeEnd=toInput?.value||'';}
    else{
      const days=parseInt(rangeVal,10)||0;
      if(days){const cutoff=new Date(Data.today()+'T00:00:00Z');cutoff.setUTCDate(cutoff.getUTCDate()-days);rangeStart=cutoff.toISOString().slice(0,10);}
    }
    const rangeLabel=isCustom
      ?(rangeStart&&rangeEnd?UI.formatDate(rangeStart)+' → '+UI.formatDate(rangeEnd):rangeStart?UI.formatDate(rangeStart)+' → '+UI.formatDate(Data.today()):rangeEnd?'Up to '+UI.formatDate(rangeEnd):'Choose dates')
      :(rangeSelect?.selectedOptions?.[0]?.textContent||'All available history');
    const inPeriod=date=>{const d=String(date||'').slice(0,10);return (!rangeStart||d>=rangeStart)&&(!rangeEnd||d<=rangeEnd);};
    const profileId=customerOnly?current.profileId:profileSelect?.value;
    const profile=profileRows.find(item=>item.id===profileId);
    const records=Data.list(KEYS.rcv),payments=Data.list(KEYS.pay),customers=Data.list(KEYS.cust);
    const routeSelect=$('#statementRoute'),regionSelect=$('#statementRegion'),statusSelect=$('#statementStatus'),printBtn=$('#statementPrint');
    const salesmanSelect=$('#statementSalesman'),searchInput=$('#statementSearch');
    const driverSelect=$('#statementDriver'),customerSelect=$('#statementCustomer'),filterGrid=$('#statementFilterGrid');
    const sortSelect=$('#statementSort');
    const exportBtn=$('#statementExport');
    const heading=$('#statementHeading'),hint=$('#statementHint');
    const caption=$('#statementCaption'),captionSub=$('#statementCaptionSub'),periodChip=$('#statementPeriodChip');
    const activeBox=$('#statementActiveFilters');
    const isOverview=type==='overview';
    if(profileField)profileField.hidden=customerOnly||isOverview;
    else if(profileSelect)profileSelect.hidden=customerOnly||isOverview;
    if(filterGrid)filterGrid.hidden=!isOverview;
    if(printBtn)printBtn.hidden=isOverview;
    if(exportBtn)exportBtn.textContent=isOverview?'Export':'Export Excel';
    if(activeBox)activeBox.hidden=!isOverview;
    if(periodChip)periodChip.textContent=rangeLabel;
    if(sortSelect){
      const prevSort=sortSelect.value;
      if(isOverview){
        const options=[['owes-desc','Highest owing'],['owes-asc','Lowest owing'],['name','Name A–Z'],['billed-desc','Billed high→low'],['collected-desc','Collected high→low'],['overdue-desc','Overdue high→low'],['activity-desc','Latest activity']];
        sortSelect.innerHTML=options.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
        sortSelect.value=options.some(o=>o[0]===prevSort)?prevSort:'owes-desc';
        sortSelect.closest('.stmt-sort-wrap').hidden=false;
      }else{
        sortSelect.innerHTML='';
        sortSelect.closest('.stmt-sort-wrap').hidden=true;
      }
    }
    if(isOverview){
      // ================= Route / Region report — cascading filters =================
      const routes=Data.list(KEYS.deli),sales=Data.list(KEYS.sales),assignAll=Data.list(KEYS.assign);
      const drivers=routes.filter(r=>!r.erpRoute);
      const routeDir=routesDirectory();
      const customerRoute=c=>{const d=c.deliveryManId?routes.find(x=>x.id===c.deliveryManId):null;return d?routeDisplayName(d):String(c.routeName||'').trim();};
      const customerRegion=c=>String(c.city||((c.erp||{}).region)||'').trim();
      const routeLabelById=rid=>{const r=routes.find(x=>x.id===rid);return r?(routeDisplayName(r)||r.name):'';};
      const driverRoute=drv=>(routeDisplayName(drv)||drv.name||'').toLowerCase();
      const customerDriver=c=>{
        if(c.deliveryManId){const d=routes.find(x=>x.id===c.deliveryManId);if(d&&!d.erpRoute)return d.id;}
        const rn=customerRoute(c).toLowerCase();if(!rn)return '';
        const byRoute=drivers.find(dv=>driverRoute(dv)===rn);
        return byRoute?byRoute.id:'';
      };
      const roster=routeDir.map(r=>r.name);
      customers.forEach(c=>{const r=customerRoute(c);if(r&&!roster.includes(r))roster.push(r);});
      roster.sort((a,b)=>a.localeCompare(b));
      // 1. Delivery Man
      if(driverSelect){
        const prev0=driverSelect.value||'';
        const defaultDriver=!prev0&&current?.role==='deliveryman'&&drivers.some(d=>d.id===current.profileId)?current.profileId:'';
        driverSelect.innerHTML='<option value="">All delivery men</option>'+drivers.map(d=>{const rl=routeDisplayName(d);return `<option value="${d.id}">${UI.escapeHtml(d.name)}${rl&&rl!==d.name?` · ${UI.escapeHtml(rl)}`:''}</option>`;}).join('');
        const target=prev0||defaultDriver;
        driverSelect.value=drivers.some(d=>d.id===target)?target:'';
      }
      const driverId=driverSelect?.value||'';
      const driverRec=driverId?routes.find(r=>r.id===driverId):null;
      const afterDriver=driverId?customers.filter(c=>customerDriver(c)===driverId):customers;
      // 2. DSR Salesman — narrowed to salesmen serving the chosen driver
      if(salesmanSelect){
        const prev=salesmanSelect.value||'all';
        let available;
        if(driverId){
          const ids=new Set();
          afterDriver.forEach(c=>{if(c.salesmanId)ids.add(c.salesmanId);});
          assignAll.forEach(a=>{if(a.deliveryManId===driverId&&a.salesmanId)ids.add(a.salesmanId);});
          available=sales.filter(s2=>ids.has(s2.id));
        }else available=sales.slice();
        salesmanSelect.innerHTML='<option value="all">All DSRs</option>'+available.map(s2=>`<option value="${s2.id}">${UI.escapeHtml(s2.name)}</option>`).join('');
        salesmanSelect.value=[...salesmanSelect.options].some(o=>o.value===prev)?prev:'all';
      }
      const salesmanFilter=salesmanSelect?.value||'all';
      const dsrRec=sales.find(s2=>s2.id===salesmanFilter);
      const afterDsr=salesmanFilter!=='all'?afterDriver.filter(c=>c.salesmanId===salesmanFilter):afterDriver;
      // 3. Route — narrowed to routes this DSR interacted with / driver routes
      if(routeSelect){
        const prevPending=state.pendingStatementRoute||'';
        if(state.pendingStatementRoute)state.pendingStatementRoute=null;
        let names;
        if(driverId){
          names=new Set();afterDsr.forEach(c=>{const r=customerRoute(c);if(r)names.add(r);});
          const rl=driverRec?routeDisplayName(driverRec):'';if(rl)names.add(rl);
        }else if(salesmanFilter!=='all'){
          names=new Set();afterDsr.forEach(c=>{const r=customerRoute(c);if(r)names.add(r);});
          assignAll.filter(a=>a.salesmanId===salesmanFilter).forEach(a=>{const rl=routeLabelById(a.deliveryManId);if(rl)names.add(rl);});
          records.filter(r=>r.salesmanId===salesmanFilter).forEach(r=>{const rl=routeLabelById(r.deliveryManId);if(rl)names.add(rl);});
        }else names=new Set(roster);
        let prev=prevPending||routeSelect.value||'';
        if(!prev&&current?.role==='deliveryman'&&current.profileId){const own=routes.find(r=>r.id===current.profileId);if(own&&routeDisplayName(own))prev=routeDisplayName(own);}
        const opts=[...names].filter(Boolean).sort((a,b)=>a.localeCompare(b));
        routeSelect.innerHTML='<option value="">All routes</option>'+opts.map(r=>`<option value="${UI.escapeHtml(r)}">${UI.escapeHtml(r)}</option>`).join('');
        routeSelect.value=opts.includes(prev)?prev:'';
      }
      const routeFilter=routeSelect?.value||'';
      const afterRoute=routeFilter?afterDsr.filter(c=>customerRoute(c)===routeFilter):afterDsr;
      // 4. Region — narrowed by the selections above
      if(regionSelect){
        const prev=regionSelect.value||'';
        const regions=[...new Set(afterRoute.map(customerRegion).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
        regionSelect.innerHTML='<option value="">All regions</option>'+regions.map(r=>`<option value="${UI.escapeHtml(r)}">${UI.escapeHtml(r)}</option>`).join('');
        regionSelect.value=regions.includes(prev)?prev:'';
      }
      const regionFilter=regionSelect?.value||'';
      const afterRegion=regionFilter?afterRoute.filter(c=>customerRegion(c)===regionFilter):afterRoute;
      const statusFilter=statusSelect?.value||'all';
      const overviewSearch=(searchInput?.value||'').trim().toLowerCase();
      const searchMatch=c=>!overviewSearch||`${c.name} ${(c.aliases||[]).join(' ')} ${c.phone||''} ${c.code||''} ${c.tin||''}`.toLowerCase().includes(overviewSearch);
      // 5. Customer — narrowed by everything above and by the search text
      if(customerSelect){
        const prev=customerSelect.value||'';
        let list=afterRegion.filter(searchMatch).slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||'')));
        const totalCandidates=list.length;
        if(list.length>400){
          const dueByCustomer={};records.forEach(r=>{if(r.customerId)dueByCustomer[r.customerId]=(dueByCustomer[r.customerId]||0)+(r.balance||0);});
          list=list.slice().sort((a,b)=>(dueByCustomer[b.id]||0)-(dueByCustomer[a.id]||0)||String(a.name||'').localeCompare(String(b.name||''))).slice(0,400);
        }
        customerSelect.innerHTML='<option value="">All customers</option>'+list.map(c=>`<option value="${c.id}">${UI.escapeHtml(c.name)}${customerRoute(c)?` — ${UI.escapeHtml(customerRoute(c))}`:''}${customerRegion(c)?` · ${UI.escapeHtml(customerRegion(c))}`:''}</option>`).join('')+(totalCandidates>list.length?`<option value="" disabled>… ${totalCandidates-list.length} more — type in Search to narrow</option>`:'');
        customerSelect.value=list.some(c=>c.id===prev)?prev:'';
      }
      const customerFilter=customerSelect?.value||'';
      const customerRec=customerFilter?customers.find(c=>c.id===customerFilter):null;
      const dsrName=sid=>sales.find(x=>x.id===sid)?.name||'—';
      const byCustomer={};
      records.forEach(r=>{const id=r.customerId;if(!id)return;(byCustomer[id]=byCustomer[id]||{rows:[]}).rows.push(r);});
      const hasSelection=!!(driverId||salesmanFilter!=='all'||routeFilter||regionFilter||customerFilter||overviewSearch);
      let base=hasSelection?afterRegion.filter(searchMatch):customers.filter(c=>byCustomer[c.id]);
      if(customerFilter)base=base.filter(c=>c.id===customerFilter);
      const overdueAmount=rcv=>(rcv.balance>0&&(rcv.dueDate||'')<Data.today())?(rcv.balance||0):0;
      const report=[];
      base.forEach(c=>{
        const group=byCustomer[c.id]||{rows:[]};
        if(statusFilter==='owing'&&group.rows.reduce((sum,r)=>sum+(r.balance||0),0)<=0)return;
        const billed=group.rows.filter(r=>inPeriod(r.created||r.sourceDate)).reduce((sum,r)=>sum+(r.amount||0),0);
        const rcvIds=new Set(group.rows.map(r=>r.id));
        const periodPays=payments.filter(p=>rcvIds.has(p.receivableId)&&inPeriod(p.date||p.createdAt));
        const collected=periodPays.filter(p=>p.type!=='goods_return').reduce((sum,p)=>sum+(p.amount||0),0);
        const returnAmount=periodPays.filter(p=>p.type==='goods_return').reduce((sum,p)=>sum+(p.amount||0),0);
        const owes=group.rows.reduce((sum,r)=>sum+(r.balance||0),0);
        const overdue=group.rows.reduce((sum,r)=>sum+overdueAmount(r),0);
        const lastActivity=[...group.rows.map(r=>r.created||r.sourceDate||''),...payments.filter(p=>rcvIds.has(p.receivableId)).map(p=>p.date||p.createdAt||'')].filter(Boolean).sort().pop()||'';
        if(statusFilter==='clear'&&(owes!==0||!group.rows.length))return;
        if(statusFilter==='credit'&&owes>=0)return;
        if(statusFilter==='overdue'&&overdue<=0)return;
        const region=customerRegion(c)||'—';
        report.push({c,name:c.name,invoices:group.rows.length,region,dsr:dsrName(group.rows[0]?.salesmanId||c.salesmanId),route:customerRoute(c)||'—',billed,collected,returnAmount,owes,overdue,lastActivity});
      });
      const sortMode=sortSelect?.value||'owes-desc';
      const cmp={
        'owes-desc':(a,b)=>b.owes-a.owes||String(a.name).localeCompare(String(b.name)),
        'owes-asc':(a,b)=>a.owes-b.owes||String(a.name).localeCompare(String(b.name)),
        'name':(a,b)=>String(a.name).localeCompare(String(b.name)),
        'billed-desc':(a,b)=>b.billed-a.billed||b.owes-a.owes,
        'collected-desc':(a,b)=>b.collected-a.collected||b.owes-a.owes,
        'overdue-desc':(a,b)=>b.overdue-a.overdue||b.owes-a.owes,
        'activity-desc':(a,b)=>String(b.lastActivity||'').localeCompare(String(a.lastActivity||''))||b.owes-a.owes
      }[sortMode]||((a,b)=>b.owes-a.owes);
      report.sort(cmp);
      const totals=report.reduce((acc,r)=>{acc.invoices+=r.invoices;acc.billed+=r.billed;acc.collected+=r.collected;acc.returnAmount+=r.returnAmount;acc.owes+=r.owes;acc.overdue+=r.overdue;return acc;},{invoices:0,billed:0,collected:0,returnAmount:0,owes:0,overdue:0});
      const rate=totals.billed>0?Math.round(totals.collected/totals.billed*100)+'%':'—';
      const overdueCount=report.filter(r=>r.overdue>0).length;
      const creditTotal=report.filter(r=>r.owes<0).reduce((sum,r)=>sum+Math.abs(r.owes),0);
      if(heading)heading.textContent='Route / Region report';
      if(hint)hint.textContent=current?.role==='salesman'?'Your customers, what each owes and recent activity.':current?.role==='deliveryman'?'Your route\'s customers, what each owes and recent activity.':current?.role==='supervisor'?'Your group\'s customers, what each owes and recent activity.':'Every customer, filtered by route and region — balances respect this account\'s access rules.';
      const summary=$('#statementSummary');
      if(summary){
        const items=[
          {label:'Customers',value:String(report.length)},
          {label:'Billed in period',value:UI.formatMoney(totals.billed)},
          {label:'Collected in period',value:UI.formatMoney(totals.collected)},
          {label:'Goods returned (credit)',value:UI.formatMoney(totals.returnAmount)},
          {label:'Owing now',value:UI.formatMoney(totals.owes),accent:true},
          {label:'Overdue',value:UI.formatMoney(totals.overdue),danger:totals.overdue>0},
          {label:'Collection rate',value:rate},
          {label:'Overdue customers',value:String(overdueCount),danger:overdueCount>0}
        ];
        if(creditTotal>0)items.push({label:'Credit balances',value:UI.formatMoney(creditTotal)});
        summary.innerHTML=items.map(item=>`<div class="statement-metric${item.accent?' outstanding':''}${item.danger?' metric-danger':''}"><span>${UI.escapeHtml(item.label)}</span><strong>${UI.escapeHtml(item.value)}</strong></div>`).join('');
      }
      const filterBits=[];
      if(driverId&&driverRec)filterBits.push('Delivery Man: '+driverRec.name);
      if(salesmanFilter!=='all'&&dsrRec)filterBits.push('DSR: '+dsrRec.name);
      if(routeFilter)filterBits.push('Route: '+routeFilter);
      if(regionFilter)filterBits.push('Region: '+regionFilter);
      if(customerRec)filterBits.push('Customer: '+customerRec.name);
      if(statusFilter!=='all')filterBits.push('Balance: '+({owing:'Owing',overdue:'Overdue',credit:'Credit',clear:'Settled'}[statusFilter]||statusFilter));
      if(overviewSearch)filterBits.push('Search: '+overviewSearch);
      if(isCustom&&(rangeStart||rangeEnd))filterBits.push('Dates: '+rangeLabel);
      if(activeBox){
        activeBox.hidden=!filterBits.length;
        activeBox.innerHTML=filterBits.length?`<span class="stmt-chips-label">Active filters</span>${filterBits.map(bit=>`<span class="stmt-chip">${UI.escapeHtml(bit)}</span>`).join('')}<button type="button" class="stmt-chip-clear" onclick="App.resetStatementFilters()">Clear all</button>`:'';
      }
      if(caption)caption.textContent='Customer report';
      if(captionSub)captionSub.textContent=`${report.length} customer${report.length===1?'':'s'} · ${filterBits.length?filterBits.join(' · '):'All customers'}`;
      const per=Config.get('itemsPerPage')||10;
      const totalPages=Math.max(1,Math.ceil(report.length/per));
      if((state.pages.statements||1)>totalPages)state.pages.statements=totalPages;
      const startIdx=((state.pages.statements||1)-1)*per;const page=report.slice(startIdx,startIdx+per);
      UI.table($('#statementTable'),[
        {key:'name',label:'Customer',type:'html',render:r=>entityLink('customer',r.c.id,r.c.name)},
        {key:'dsr',label:'DSR'},
        {key:'route',label:'Route'},
        {key:'region',label:'Region'},
        {key:'invoices',label:'Invoices',type:'html',render:r=>`<span class="num">${r.invoices}</span>`},
        {key:'billed',label:'Billed',type:'money',align:'right'},
        {key:'collected',label:'Collected',type:'money',align:'right'},
        {key:'returnAmount',label:'Returns',type:'money',align:'right'},
        {key:'owes',label:'Owes',type:'html',render:r=>`<span class="num ${r.owes>0?(r.overdue>0?'danger-text':''):'muted'}">${UI.formatMoney(r.owes)}</span>`},
        {key:'overdue',label:'Overdue',type:'html',render:r=>r.overdue>0?`<span class="num danger-text">${UI.formatMoney(r.overdue)}</span>`:'<span class="muted">—</span>'},
        {key:'lastActivity',label:'Last activity',type:'date'}
      ],page,{
        onRowClick:r=>openEntity('customer',r.c.id),
        totals:{invoices:totals.invoices,billed:totals.billed,collected:totals.collected,returnAmount:totals.returnAmount,owes:UI.formatMoney(totals.owes),overdue:totals.overdue?UI.formatMoney(totals.overdue):'—'},
        rowActions:r=>`<div class="row-actions"><button class="btn-outline btn-sm" onclick="event.stopPropagation();App.openCustomerStatement('${r.c.id}')">Statement</button><button class="btn-outline btn-sm" onclick="event.stopPropagation();App.openEntity('customer','${r.c.id}')">Profile</button></div>`,
        empty:{title:'No customers match these filters',text:'Use the filters above — each choice narrows the next — or press Reset filters.'}
      });
      UI.pagination($('#statementPagination'),report.length,state.pages.statements||1,per,p=>{state.pages.statements=p;renderStatements();});
      state.statementExportRows=report.map(r=>({name:r.name,dsr:r.dsr,route:r.route,region:r.region,invoices:r.invoices,billed:r.billed,collected:r.collected,returnAmount:r.returnAmount,owes:r.owes,overdue:r.overdue,lastActivity:r.lastActivity}));
      state.statementView=null;
      try{UI.enhanceAllSelects();}catch(e){}
      try{if(window.applyI18n)window.applyI18n(document.querySelector('#view-statements'));}catch(e){}
      return;
    }
    // ================= Single profile statement (Customer / DSR / Route) =================
    state.statementExportRows=null;
    const scoped=type==='customer'?records.filter(r=>r.customerId===profileId):type==='salesman'?records.filter(r=>r.salesmanId===profileId):records.filter(r=>r.deliveryManId===profileId);
    const scopedIds=new Set(scoped.map(r=>r.id));
    const customerName=id=>customers.find(c=>c.id===id)?.name||'Customer';
    const allRows=[];
    const sheetDriftWarnings=[];
    const workerShortages=(Data.list(KEYS.short)||[]).filter(s=>s.workerProfileId===profileId);
    const shortageRow=s=>({date:s.date||s.createdAt||'',kind:'Shortage · '+shortageCategoryLabel(s.category),reference:s.invoice||'—',customer:s.customerId?customerName(s.customerId):'—',debit:0,cash:0,returned:0,collector:s.workerName||'—',details:UI.formatMoney(s.amount)+' · '+shortageStatusLabel(s.status)+(s.notes?' · '+s.notes:'')});
    if(type==='deliveryman'){
      scoped.forEach(r=>{const deliveryState=r.deliveryStatus||(r.isOpeningBalance?'delivered':'pending');allRows.push({receivableId:r.id,date:r.deliveredAt||r.created||Data.today(),kind:'Order · '+(({pending:'Awaiting delivery',out_for_delivery:'Out for delivery',delivered:'Delivered',partially_delivered:'Part delivered',returned:'Returned'})[deliveryState]||deliveryState),reference:r.invoice||'—',customer:customerName(r.customerId),orderAmount:r.amount||0,debit:0,cash:0,returned:0,details:r.deliveryNotes||'Delivery status'});});
      payments.filter(p=>p.collectorProfileId===profileId||(!p.collectorProfileId&&!p.collectorUserId&&scopedIds.has(p.receivableId))).forEach(p=>{
        const receivable=records.find(r=>r.id===p.receivableId);if(!receivable)return;
        const goods=p.type==='goods_return';
        allRows.push({receivableId:receivable.id,paymentId:p.id,date:p.date||p.createdAt||'',kind:goods?'Goods returned':'Cash collected',reference:receivable.invoice||p.reference||'—',customer:customerName(receivable.customerId),orderAmount:0,debit:0,cash:goods?0:(p.amount||0),returned:goods?(p.amount||0):0,details:(goods?`${p.returnQuantity||''} × ${p.returnItem||'item'} — ${p.returnReason||''}`:(p.method||'Cash')+' · '+(p.reference||''))+(p.collectorName?' · Collected by '+p.collectorName:'')});
      });
      workerShortages.forEach(s=>allRows.push({date:s.date||s.createdAt||'',kind:'Shortage · '+shortageCategoryLabel(s.category),reference:s.invoice||'—',customer:s.customerId?customerName(s.customerId):'—',orderAmount:0,debit:0,cash:0,returned:0,details:UI.formatMoney(s.amount)+' · '+shortageStatusLabel(s.status)+(s.notes?' · '+s.notes:'')}));
    }else{
      scoped.forEach(r=>{
        const invoice=String(r.invoice||'Opening balance');
        allRows.push({receivableId:r.id,date:r.created||r.sourceDate||Data.today(),kind:r.isOpeningBalance?'Opening receivable':'Order',reference:invoice,customer:customerName(r.customerId),debit:r.amount||0,cash:0,returned:0,collector:'',details:r.notes||''});
        const recordedCash=payments.filter(p=>p.receivableId===r.id&&p.type!=='goods_return').reduce((sum,p)=>sum+(p.amount||0),0);
        const carriedPaid=Math.max(0,(r.paid||0)-recordedCash);
        if(carriedPaid>0)allRows.push({receivableId:r.id,date:r.created||r.sourceDate||Data.today(),kind:r.isOpeningBalance?'Opening payments already on sheet':'Initial payment',reference:invoice,customer:customerName(r.customerId),debit:0,cash:carriedPaid,returned:0,collector:r.isOpeningBalance?'Opening sheet':'Recorded with order',details:r.isOpeningBalance?'Paid before this app began':'Initial cash received with this order'});
        payments.filter(p=>p.receivableId===r.id).forEach(p=>{
          const goods=p.type==='goods_return';
          allRows.push({receivableId:r.id,paymentId:p.id,date:p.date||p.createdAt||'',kind:goods?'Goods returned':'Cash collected',reference:invoice,customer:customerName(r.customerId),debit:0,cash:goods?0:(p.amount||0),returned:goods?(p.amount||0):0,collector:p.collectorName||'—',details:goods?`${p.returnQuantity||''} × ${p.returnItem||'item'} — ${p.returnReason||''}`:(p.method||'Cash')+(p.reference?' · '+p.reference:'')});
        });
        // House rule: DENI - collected = balance. If a stored balance drifted
        // (e.g. an altered Excel BALANCE cell was imported), the statement keeps
        // following the math and warns instead of bending to the stored value.
        const returnsAll=payments.filter(p=>p.receivableId===r.id&&p.type==='goods_return').reduce((sum,p)=>sum+(p.amount||0),0);
        const expectedBalance=Number(r.amount||0)-Number(r.paid||0)-returnsAll;
        const drift=Math.round((Number(r.balance||0)-expectedBalance)*100)/100;
        if(Math.abs(drift)>=0.5)sheetDriftWarnings.push({invoice,customer:customerName(r.customerId),expectedBalance,stored:Number(r.balance||0)});
      });
      if(type==='salesman')workerShortages.forEach(s=>allRows.push(shortageRow(s)));
    }
    allRows.sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.reference||'').localeCompare(String(b.reference||'')));
    const visible=allRows.filter(row=>inPeriod(row.date));
    const beforeStart=row=>rangeStart&&String(row.date||'').slice(0,10)<rangeStart;
    const openingBalance=type==='deliveryman'?0:(rangeStart?allRows.filter(beforeStart):[]).reduce((sum,row)=>sum+(row.debit||0)-(row.cash||0)-(row.returned||0)+(row.adjust||0),0);
    let balance=openingBalance;
    const rows=visible.map(row=>{balance+=(row.debit||0)-(row.cash||0)-(row.returned||0)+(row.adjust||0);return {...row,balance};});
    if(rangeStart&&type!=='deliveryman'&&openingBalance!==0)rows.unshift({date:rangeStart,kind:'Opening balance',reference:'',customer:'',debit:0,cash:0,returned:0,collector:'',balance:openingBalance,details:'Balance brought forward'});
    state.statementRows=rows;
    const debit=visible.reduce((sum,row)=>sum+(row.debit||0),0),cash=visible.reduce((sum,row)=>sum+(row.cash||0),0),returned=visible.reduce((sum,row)=>sum+(row.returned||0),0),adjustTotal=visible.reduce((sum,row)=>sum+(row.adjust||0),0);
    const outstanding=scoped.reduce((sum,r)=>sum+(r.balance||0),0);
    if(heading)heading.textContent=(type==='customer'?'Customer':type==='salesman'?'DSR Salesman':'Route')+' statement · '+(profile?(type==='deliveryman'?profileLabel(profile):profile.name):'');
    if(hint)hint.textContent=customerOnly?`${Config.get('companyName')||'Guled Credit Management'} · Your private account activity and balances.`:'Orders, cash collections, returned goods and balance activity. Server access rules limit the history available to this account.';
    const shortOpen=workerShortages.filter(s=>(s.status||'open')==='open');
    const shortOpenAmount=shortOpen.reduce((sum,s)=>sum+(s.amount||0),0);
    const shortageChip=workerShortages.length?{label:'Open shortages',value:shortOpen.length?UI.formatMoney(shortOpenAmount):'None',danger:shortOpen.length>0&&shortOpenAmount>0}:null;
    let summaryItems;
    const periodClosing=openingBalance+debit-cash-returned+adjustTotal;
    if(type==='deliveryman'){
      summaryItems=[{label:'Assigned orders',value:String(scoped.length)},{label:'Awaiting delivery',value:String(scoped.filter(r=>(r.deliveryStatus||'pending')==='pending').length)},{label:'Cash collected',value:UI.formatMoney(cash)},{label:'Returned goods credit',value:UI.formatMoney(returned)},...(shortageChip?[shortageChip]:[]),{label:'Route balance outstanding',value:UI.formatMoney(outstanding),accent:true}];
    }else{
      summaryItems=[{label:'Opening balance',value:UI.formatMoney(openingBalance)},{label:type==='customer'?'Total invoiced':'Orders / opening debits',value:UI.formatMoney(debit)},{label:type==='customer'?'Payments made':'Cash collected',value:UI.formatMoney(cash)},{label:'Goods returned',value:UI.formatMoney(returned)},...(adjustTotal?[{label:'Balance adjustments',value:UI.formatMoney(adjustTotal)}]:[]),{label:shortageChip&&type==='salesman'?'Open shortages':'Outstanding now',value:shortageChip&&type==='salesman'?shortageChip.value:UI.formatMoney(outstanding),danger:!!(shortageChip&&type==='salesman'&&shortageChip.danger)},...(type==='salesman'&&shortageChip?[{label:'Outstanding now',value:UI.formatMoney(outstanding)}]:[]),{label:'Closing balance',value:UI.formatMoney(periodClosing),accent:true}];
    }
    const summary=$('#statementSummary');
    if(summary){
      summary.innerHTML=summaryItems.map(item=>`<div class="statement-metric${item.accent?' outstanding':''}${item.danger?' metric-danger':''}"><span>${UI.escapeHtml(item.label)}</span><strong>${UI.escapeHtml(item.value)}</strong></div>`).join('');
      summary.innerHTML+='<div class="stmt-closing-note">Closing balance = opening + debits − cash − returns for the selected period (always follows DENI − collected = balance) · Outstanding now = current total of every open invoice.</div>';
      if(sheetDriftWarnings.length)summary.innerHTML+=`<div class="stmt-closing-note danger-text"><strong>${sheetDriftWarnings.length} Excel balance warning${sheetDriftWarnings.length===1?'':'s'}:</strong> stored balance${sheetDriftWarnings.length===1?'':'s'} differ from DENI − MALIPO — this statement follows the math; an administrator should apply the opening-balance fix in Settings → Data Management.</div>`;
      if(customerOnly&&profile){const companyPhone=Config.get('companyPhone'),companyEmail=Config.get('companyEmail'),companyAddress=Config.get('companyAddress');summary.innerHTML+=`<div class="statement-profile"><strong>Your account:</strong> ${UI.escapeHtml(profile.phone||'Phone not recorded')} · ${UI.escapeHtml(profile.email||'Email not recorded')} · ${UI.escapeHtml([profile.address,profile.city].filter(Boolean).join(', ')||'Address not recorded')} · ${UI.escapeHtml(profile.group||'Customer')} · Credit terms ${Number(profile.termsDays||0)} days${profile.creditLimit?` · Credit limit ${UI.formatMoney(profile.creditLimit)}`:''}<br><strong>${UI.escapeHtml(Config.get('companyName')||'Guled Credit Management')}:</strong> ${UI.escapeHtml(Config.get('companyTagline')||'')} · ${UI.escapeHtml(companyPhone||'')} · ${UI.escapeHtml(companyEmail||'')} · ${UI.escapeHtml(companyAddress||'')}</div>`;}
    }
    const columns=type==='deliveryman'?
      [{key:'date',label:'Date',type:'date'},{key:'kind',label:'Activity',type:'badge'},{key:'customer',label:'Customer'},{key:'reference',label:'Invoice'},{key:'orderAmount',label:'Order value',type:'money',align:'right'},{key:'cash',label:'Money collected',type:'money',align:'right'},{key:'returned',label:'Goods credit',type:'money',align:'right'},{key:'details',label:'Details'}]:
      [{key:'date',label:'Date',type:'date'},{key:'kind',label:'Activity',type:'badge'},{key:'reference',label:'Invoice / Ref'},{key:'debit',label:type==='customer'?'Invoice amount':'Debit',type:'money',align:'right'},{key:'cash',label:type==='customer'?'Payments made':'Cash collected',type:'money',align:'right'},{key:'returned',label:'Goods returned',type:'money',align:'right'},{key:'balance',label:'Balance',type:'money',align:'right'},{key:'collector',label:'Collected by'},{key:'details',label:'Details'}];
    const profileMeta=profile?[profile.phone?`Phone ${profile.phone}`:'',profile.email?`Email ${profile.email}`:'',[profile.address,profile.city].filter(Boolean).join(', '),profile.group?`Group ${profile.group}`:'',profile.termsDays?`Terms ${profile.termsDays} days`:'',profile.creditLimit?`Credit limit ${UI.formatMoney(profile.creditLimit)}`:''].filter(Boolean).join(' · '):'';
    if(caption)caption.textContent='Transactions';
    if(captionSub)captionSub.textContent=`${rows.length} row${rows.length===1?'':'s'} · ${rangeLabel}`;
    state.statementView={type,title:(type==='customer'?'Customer':type==='salesman'?'DSR Salesman':'Route')+' statement',profileName:profile?(type==='deliveryman'?profileLabel(profile):profile.name):'—',profileMeta,rangeLabel,summary:summaryItems,columns,rows};
    UI.table($('#statementTable'),columns,rows,{empty:{title:'No activity in this period',text:'Try a wider range or another profile.'},
      onRowClick:row=>row.paymentId?viewPayment(row.paymentId):(row.receivableId?viewReceivable(row.receivableId):null),
      rowActions:row=>row.paymentId?`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.viewPayment('${row.paymentId}')">Info</button>${canEditPayment(findById(KEYS.pay,row.paymentId))?`<button class="btn-success btn-sm" onclick="App.editPayment('${row.paymentId}')">Edit</button><button class="btn-danger btn-sm" onclick="App.deletePayment('${row.paymentId}')">Delete</button>`:''}</div>`:(row.receivableId?`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.viewReceivable('${row.receivableId}')">Open</button>${Auth.can('editReceivable')?`<button class="btn-outline btn-sm" onclick="App.editReceivable('${row.receivableId}')">Edit</button>`:''}</div>`:'')
    });
    UI.pagination($('#statementPagination'),0,1,10,()=>{});
    try{UI.enhanceAllSelects();}catch(e){}
    try{if(window.applyI18n)window.applyI18n(document.querySelector('#view-statements'));}catch(e){}
  };

  const exportStatement=()=>{
    if(state.statementExportRows){
      const rows=state.statementExportRows;if(!rows.length){UI.toast('No customers match the current filters.','info');return;}
      Data.audit('export','statement','route_report',`Exported a Route / Region report with ${rows.length} customers`);
      exportChooser('Route / Region report','guled_route_report_'+Data.today(),[['name','Customer'],['dsr','DSR'],['route','Route'],['region','Region'],['invoices','Invoices'],['billed','Billed'],['collected','Collected'],['returnAmount','Returns'],['owes','Owes'],['overdue','Overdue'],['lastActivity','Last activity']],rows,{moneyKeys:['billed','collected','returnAmount','owes','overdue'],numbers:['invoices'],dateKeys:['lastActivity']});
      return;
    }
    const view=state.statementView;
    const type=view?.type||$('#statementType').value,profile=Data.list(type==='customer'?KEYS.cust:type==='salesman'?KEYS.sales:KEYS.deli).find(x=>x.id===state.statementProfileId);
    const rows=state.statementRows||[];if(!rows.length){UI.toast('There is no statement activity to export.','info');return;}
    const cols=view?.columns||[];
    if(!cols.length){UI.toast('Refresh the statement before exporting.','warn');return;}
    const moneyKeys=cols.filter(c=>c.type==='money').map(c=>c.key);
    const dateKeys=cols.filter(c=>c.type==='date').map(c=>c.key);
    Data.audit('export','statement',profile?.id||'',`Exported a ${type} statement with ${rows.length} rows`);
    downloadExcel('guled_statement_'+Data.sanitizeName(profile?.name||'customer').replace(/\s+/g,'_')+'_'+Data.today(),(view?.title||'Statement')+(profile?.name?' — '+profile.name:''),cols.map(c=>[c.key,c.label]),rows,{moneyKeys,dateKeys});
  };

  // ---------------- Reports & analytics ----------------
  const reportRangeCutoff=(days)=>{
    if(!days)return '';
    const d=new Date(Data.today()+'T00:00:00Z');
    d.setUTCDate(d.getUTCDate()-days);
    return d.toISOString().slice(0,10);
  };
  const reportWeekLabel=(date)=>{
    const d=new Date(date+'T00:00:00Z');
    return d.toLocaleDateString(undefined,{day:'2-digit',month:'short'});
  };
  const renderReports=()=>{
    const rangeDays=parseInt($('#reportRange')?.value,10)||0;
    const cutoff=reportRangeCutoff(rangeDays);
    const inRange=value=>!cutoff||String(value||'').slice(0,10)>=cutoff;
    const rcv=Data.list(KEYS.rcv)||[],payments=Data.list(KEYS.pay)||[],cust=Data.list(KEYS.cust)||[],sales=Data.list(KEYS.sales)||[],deli=Data.list(KEYS.deli)||[];
    const cash=payments.filter(p=>p.type!=='goods_return'&&inRange(p.date||p.createdAt));
    const collected=cash.reduce((sum,p)=>sum+(p.amount||0),0);
    const billed=rcv.filter(r=>inRange(r.created||r.sourceDate)).reduce((sum,r)=>sum+(r.amount||0),0);
    const outstanding=rcv.reduce((sum,r)=>sum+(r.balance||0),0);
    const today=Data.today();
    const overdueRows=rcv.filter(r=>(r.balance||0)>0&&r.dueDate&&r.dueDate<today);
    const overdueAmount=overdueRows.reduce((sum,r)=>sum+(r.balance||0),0);
    const totalBilledAll=rcv.reduce((sum,r)=>sum+(r.amount||0),0);
    const rate=totalBilledAll>0?Math.round(((totalBilledAll-outstanding)/totalBilledAll)*100):0;
    const stats=$('#reportStats');
    if(stats){
      stats.innerHTML=[
        `<span class="audit-stat"><span>Collected ${rangeDays?('· last '+rangeDays+' days'):'· all time'}</span><b>${UI.formatMoney(collected)}</b></span>`,
        `<span class="audit-stat"><span>Billed in range</span><b>${UI.formatMoney(billed)}</b></span>`,
        `<span class="audit-stat"><span>Outstanding now</span><b>${UI.formatMoney(outstanding)}</b></span>`,
        `<span class="audit-stat ${overdueAmount?'danger':''}"><span>Overdue now</span><b>${UI.formatMoney(overdueAmount)}</b></span>`,
        `<span class="audit-stat"><span>Collection rate</span><b>${rate}%</b></span>`
      ].join('');
    }
    // weekly collections (8 weeks)
    const weeklyEl=$('#reportWeekly');
    if(weeklyEl){
      const weeks=[];const anchor=new Date(today+'T00:00:00Z');
      anchor.setUTCDate(anchor.getUTCDate()-((anchor.getUTCDay()+6)%7));
      for(let i=7;i>=0;i--){
        const start=new Date(anchor);start.setUTCDate(start.getUTCDate()-i*7);
        const end=new Date(start);end.setUTCDate(end.getUTCDate()+6);
        const startKey=start.toISOString().slice(0,10),endKey=end.toISOString().slice(0,10);
        const total=cash.filter(p=>{const d=String(p.date||p.createdAt||'').slice(0,10);return d>=startKey&&d<=endKey;}).reduce((sum,p)=>sum+(p.amount||0),0);
        weeks.push({label:reportWeekLabel(startKey),total});
      }
      const max=Math.max(1,...weeks.map(week=>week.total));
      weeklyEl.innerHTML=weeks.map(week=>`<div class="report-bar-wrap" title="${UI.formatMoney(week.total)}"><span class="report-bar-value">${week.total?UI.formatMoney(week.total):'—'}</span><div class="report-bar" style="height:${Math.max(4,Math.round(week.total/max*100))}%"></div><span class="report-bar-label">${week.label}</span></div>`).join('');
    }
    // DSR performance (collected)
    const bySales={};
    cash.forEach(p=>{const r=rcv.find(x=>x.id===p.receivableId);if(!r||!r.salesmanId)return;bySales[r.salesmanId]=(bySales[r.salesmanId]||0)+(p.amount||0);});
    const dsrRows=Object.entries(bySales).map(([id,amount])=>({id,name:sales.find(s=>s.id===id)?.name||'Unknown DSR',amount})).sort((a,b)=>b.amount-a.amount).slice(0,8);
    const dsrEl=$('#reportDsr');
    if(dsrEl){
      const max=Math.max(1,...dsrRows.map(r2=>r2.amount));
      dsrEl.innerHTML=dsrRows.length?dsrRows.map((r2,i)=>`<div class="rank-row"><span class="rank-no">${i+1}</span><div class="rank-main"><div class="rank-name">${UI.escapeHtml(r2.name)}</div><div class="rank-bar"><i style="width:${Math.round(r2.amount/max*100)}%"></i></div></div><div class="rank-val">${UI.formatMoney(r2.amount)}</div></div>`).join(''):'<p class="hint">No collections in this period.</p>';
    }
    // route standings (outstanding now)
    const byRoute={};
    rcv.forEach(r=>{if((r.balance||0)>0&&r.deliveryManId)byRoute[r.deliveryManId]=(byRoute[r.deliveryManId]||0)+(r.balance||0);});
    const routeRows=Object.entries(byRoute).map(([id,amount])=>({id,name:deli.find(d=>d.id===id)?.name||'Unknown route',amount})).sort((a,b)=>b.amount-a.amount).slice(0,8);
    const routesEl=$('#reportRoutes');
    if(routesEl){
      const max=Math.max(1,...routeRows.map(r2=>r2.amount));
      routesEl.innerHTML=routeRows.length?routeRows.map((r2,i)=>`<div class="rank-row"><span class="rank-no">${i+1}</span><div class="rank-main"><div class="rank-name">${UI.escapeHtml(r2.name)}</div><div class="rank-bar"><i style="width:${Math.round(r2.amount/max*100)}%"></i></div></div><div class="rank-val">${UI.formatMoney(r2.amount)}</div></div>`).join(''):'<p class="hint">No outstanding balances.</p>';
    }
    // risk watchlist (overdue customers)
    const byCustomer={};
    overdueRows.forEach(r=>{
      if(!r.customerId)return;
      const entry=byCustomer[r.customerId]||{amount:0,days:0,name:''};
      entry.amount+=r.balance||0;
      const days=Math.max(1,Math.round((new Date(today)-new Date(r.dueDate))/86400000));
      entry.days=Math.max(entry.days,days);
      entry.name=cust.find(c=>c.id===r.customerId)?.name||'Unknown customer';
      byCustomer[r.customerId]=entry;
    });
    const riskRows=Object.values(byCustomer).sort((a,b)=>b.amount-a.amount).slice(0,8);
    const riskEl=$('#reportRisk');
    if(riskEl){
      const max=Math.max(1,...riskRows.map(r2=>r2.amount));
      riskEl.innerHTML=riskRows.length?riskRows.map((r2,i)=>`<div class="rank-row"><span class="rank-no">${i+1}</span><div class="rank-main"><div class="rank-name">${UI.escapeHtml(r2.name)}</div><div class="rank-sub">${r2.days} day${r2.days===1?'':'s'} overdue</div><div class="rank-bar danger"><i style="width:${Math.round(r2.amount/max*100)}%"></i></div></div><div class="rank-val">${UI.formatMoney(r2.amount)}</div></div>`).join(''):'<p class="hint">No overdue customers — nice.</p>';
    }
    // export handlers (idempotent)
    const bindReportExport=(id,fn)=>{const el=$(id);if(el)el.onclick=fn;};
    bindReportExport('#reportExport',()=>{
      const weeks=[];const anchor=new Date(today+'T00:00:00Z');anchor.setUTCDate(anchor.getUTCDate()-((anchor.getUTCDay()+6)%7));
      for(let i=7;i>=0;i--){
        const start=new Date(anchor);start.setUTCDate(start.getUTCDate()-i*7);
        const end=new Date(start);end.setUTCDate(end.getUTCDate()+6);
        const startKey=start.toISOString().slice(0,10),endKey=end.toISOString().slice(0,10);
        const total=cash.filter(p=>{const d=String(p.date||p.createdAt||'').slice(0,10);return d>=startKey&&d<=endKey;}).reduce((sum,p)=>sum+(p.amount||0),0);
        weeks.push({week:startKey+' → '+endKey,collected:total});
      }
      exportChooser('Weekly collections','weekly_collections_'+Data.today(),[['week','Week'],['collected','Collected']],weeks,{moneyKeys:['collected']});
    });
    bindReportExport('#reportExportDsr',()=>{
      exportChooser('DSR performance','dsr_performance_'+Data.today(),[['name','DSR'],['amount','Collected in range']],dsrRows,{moneyKeys:['amount']});
    });
    bindReportExport('#reportExportRoutes',()=>{
      exportChooser('Route standings','route_standings_'+Data.today(),[['name','Route'],['amount','Outstanding now']],routeRows,{moneyKeys:['amount']});
    });
    bindReportExport('#reportExportRisk',()=>{
      exportChooser('Risk watchlist','risk_watchlist_'+Data.today(),[['name','Customer'],['days','Days overdue'],['amount','Overdue balance']],riskRows,{moneyKeys:['amount'],numbers:['days']});
    });
  };

  // ---------------- Audit ----------------
  const auditActionClass=action=>{
    const a=String(action||'').toLowerCase();
    if(/delete|remove|clear/.test(a))return 'audit-act-danger';
    if(/denied|restore|reset|fail|alert/.test(a))return 'audit-act-warn';
    if(/create|record|import|collect/.test(a))return 'audit-act-success';
    if(/update|modify|status|delivery|login|logout/.test(a))return 'audit-act-info';
    return 'audit-act-muted';
  };
  const auditCutoff=range=>{
    if(range==='today')return Data.today();
    if(range==='7'||range==='30'){
      const days=parseInt(range,10);
      const d=new Date(Data.today()+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-days);
      return d.toISOString().slice(0,10);
    }
    return '';
  };
  const auditFilteredRows=()=>{
    const all=Data.list(KEYS.audit)||[];
    const search=($('#auditSearch')?.value||'').toLowerCase();
    const action=$('#auditAction')?.value||'all';
    const entity=$('#auditEntity')?.value||'all';
    const userFilter=$('#auditUser')?.value||'all';
    const severity=$('#auditSeverity')?.value||'all';
    const range=$('#auditRange')?.value||'all';
    const cutoff=auditCutoff(range);
    const from=range==='custom'?($('#auditFrom')?.value||''):'';
    const to=range==='custom'?($('#auditTo')?.value||''):'';
    return all.filter(x=>{
      const hay=`${x.action||''} ${x.entity||''} ${x.entityId||''} ${x.details||''} ${x.user||''}`.toLowerCase();
      if(search&&!hay.includes(search))return false;
      if(action!=='all'&&x.action!==action)return false;
      if(entity!=='all'&&x.entity!==entity)return false;
      if(userFilter!=='all'&&x.user!==userFilter)return false;
      if(severity==='alert'&&x.severity!=='alert')return false;
      if(severity==='normal'&&x.severity==='alert')return false;
      const day=String(x.timestamp||'').slice(0,10);
      if(cutoff&&day<cutoff)return false;
      if(from&&day<from)return false;
      if(to&&day>to)return false;
      return true;
    });
  };
  const viewAuditEntry=(id)=>{
    const a=(Data.list(KEYS.audit)||[]).find(x=>x.id===id);if(!a)return;
    const receivable=a.entity==='receivable'?findById(KEYS.rcv,a.entityId):null;
    const customer=a.entity==='customer'?findById(KEYS.cust,a.entityId):null;
    const payment=a.entity==='pay'?findById(KEYS.pay,a.entityId):null;
    const openTarget=receivable?'receivable':customer?'customer':payment?'payment':'';
    const openLabel=receivable?'Open receivable':customer?'Open customer':payment?'Open payment':'';
    const body=`<div class="pay-summary">
        <div><div class="ps-label">Action</div><div class="ps-val">${UI.escapeHtml(a.action||'—')}</div></div>
        <div><div class="ps-label">User</div><div class="ps-val">${UI.escapeHtml(a.user||'—')}</div></div>
        <div><div class="ps-label">When</div><div class="ps-val">${a.timestamp?UI.formatDate(a.timestamp):'—'}</div></div>
      </div>
      <div class="record-detail-grid">
        <div><span>Record type</span><strong>${UI.escapeHtml(a.entity||'—')}</strong></div>
        <div><span>Record ID</span><strong>${UI.escapeHtml(a.entityId||'—')}</strong></div>
        <div><span>Severity</span><strong>${a.severity==='alert'?'Security / high impact':'Normal activity'}</strong></div>
        <div><span>Account role</span><strong>${UI.escapeHtml(a.role||'—')}</strong></div>
        <div><span>Exact time</span><strong>${a.timestamp?new Date(a.timestamp).toLocaleString():'—'}</strong></div>
        <div><span>User ID</span><strong>${UI.escapeHtml(a.userId||'—')}</strong></div>
        <div class="wide"><span>Details</span><strong>${UI.escapeHtml(a.details||'—')}</strong></div>
      </div>
      <div class="record-detail-actions">
        ${openTarget?`<button type="button" class="btn-outline btn-sm" id="auditOpenTarget">${openLabel}</button>`:''}
        ${a.user?`<button type="button" class="btn-outline btn-sm" id="auditOnlyUser">Only this user</button>`:''}
        ${a.action?`<button type="button" class="btn-outline btn-sm" id="auditOnlyAction">Only this action</button>`:''}
        <button type="button" class="btn-outline btn-sm" id="auditCopy">Copy details</button>
      </div>`;
    UI.openModal('Audit entry',body,()=>true,'Close','',{hideSave:true});
    const openBtn=$('#auditOpenTarget');
    if(openBtn)openBtn.onclick=()=>{
      UI.closeModal();
      if(receivable)viewReceivable(a.entityId);
      else if(customer)openEntity('customer',a.entityId);
      else if(payment)viewPayment(a.entityId);
    };
    const onlyUser=$('#auditOnlyUser');
    if(onlyUser)onlyUser.onclick=()=>{
      UI.closeModal();state.pages.audit=1;
      const sel=$('#auditUser');
      if(sel&&[...sel.options].some(o=>o.value===a.user))sel.value=a.user;
      renderAudit();
    };
    const onlyAction=$('#auditOnlyAction');
    if(onlyAction)onlyAction.onclick=()=>{
      UI.closeModal();state.pages.audit=1;
      const sel=$('#auditAction');
      if(sel&&[...sel.options].some(o=>o.value===a.action))sel.value=a.action;
      renderAudit();
    };
    const copyBtn=$('#auditCopy');
    if(copyBtn)copyBtn.onclick=async()=>{
      try{await navigator.clipboard.writeText(JSON.stringify(a,null,2));UI.toast('Audit entry copied','success');}
      catch(e){UI.toast('Copy not available here — select the text manually.','warn');}
    };
  };
  const exportAudit=()=>{
    const rows=(state.auditFiltered||[]).map(a=>({timestamp:a.timestamp||'',user:a.user||'',action:a.action||'',entity:a.entity||'',entityId:a.entityId||'',details:a.details||''}));
    exportChooser('Audit log','audit_'+Data.today(),[['timestamp','Time'],['user','User'],['action','Action'],['entity','Record type'],['entityId','Record'],['details','Details']],rows,{dateKeys:['timestamp']});
  };
  const renderAudit=()=>{
    const all=Data.list(KEYS.audit)||[];
    const actionSel=$('#auditAction'),entitySel=$('#auditEntity'),userSel=$('#auditUser');
    if(actionSel){
      const current=actionSel.value||'all';
      const actions=[...new Set(all.map(a=>a.action).filter(Boolean))].sort();
      actionSel.innerHTML='<option value="all">All actions</option>'+actions.map(a=>`<option value="${UI.escapeHtml(a)}">${UI.escapeHtml(a)}</option>`).join('');
      actionSel.value=current==='all'||actions.includes(current)?current:'all';
    }
    if(entitySel){
      const current=entitySel.value||'all';
      const entities=[...new Set(all.map(a=>a.entity).filter(Boolean))].sort();
      entitySel.innerHTML='<option value="all">All record types</option>'+entities.map(e=>`<option value="${UI.escapeHtml(e)}">${UI.escapeHtml(e)}</option>`).join('');
      entitySel.value=current==='all'||entities.includes(current)?current:'all';
    }
    if(userSel){
      const current=userSel.value||'all';
      const names=[...new Set(all.map(a=>a.user).filter(Boolean))].sort();
      userSel.innerHTML='<option value="all">All users</option>'+names.map(n=>`<option value="${UI.escapeHtml(n)}">${UI.escapeHtml(n)}</option>`).join('');
      userSel.value=current==='all'||names.includes(current)?current:'all';
      if(state.auditPresetUser){
        if(names.includes(state.auditPresetUser))userSel.value=state.auditPresetUser;
        state.auditPresetUser=null;
      }
    }
    maybeRestoreViewPrefs('audit',{auditSearch:'search',auditAction:'action',auditEntity:'entity',auditUser:'user',auditSeverity:'severity',auditRange:'range',auditSort:'sort',auditFrom:'from',auditTo:'to'});
    const rangeSel=$('#auditRange'),fromEl=$('#auditFrom'),toEl=$('#auditTo');
    const customRange=rangeSel?.value==='custom';
    if(fromEl)fromEl.hidden=!customRange;
    if(toEl)toEl.hidden=!customRange;
    const filtered=auditFilteredRows();
    const sortOrder=$('#auditSort')?.value||'newest';
    filtered.sort((a,b)=>sortOrder==='oldest'?String(a.timestamp||'').localeCompare(String(b.timestamp||'')):String(b.timestamp||'').localeCompare(String(a.timestamp||'')));
    state.auditFiltered=filtered;
    const alerts=all.filter(x=>x.severity==='alert');
    const today=Data.today();
    const todayCount=all.filter(x=>String(x.timestamp||'').slice(0,10)===today).length;
    const users=[...new Set(all.map(x=>x.user).filter(Boolean))];
    const byUser={},byAction={};
    all.forEach(x=>{if(x.user)byUser[x.user]=(byUser[x.user]||0)+1;if(x.action)byAction[x.action]=(byAction[x.action]||0)+1;});
    const topUser=Object.entries(byUser).sort((a,b)=>b[1]-a[1])[0];
    const topAction=Object.entries(byAction).sort((a,b)=>b[1]-a[1])[0];
    const stats=$('#auditStats');
    if(stats){
      stats.innerHTML=[
        `<span class="audit-stat"><span>Total events</span><b>${all.length.toLocaleString()}</b></span>`,
        `<span class="audit-stat"><span>Today</span><b>${todayCount}</b></span>`,
        `<span class="audit-stat ${alerts.length?'danger':''}"><span>Security alerts</span><b>${alerts.length}</b></span>`,
        `<span class="audit-stat"><span>Users involved</span><b>${users.length}</b></span>`,
        topUser?`<span class="audit-stat"><span>Most active user</span><b>${UI.escapeHtml(topUser[0])}</b><small>${topUser[1]} events</small></span>`:'',
        topAction?`<span class="audit-stat"><span>Top action</span><b>${UI.escapeHtml(topAction[0])}</b><small>${topAction[1]} times</small></span>`:'',
        `<span class="audit-stat"><span>Showing</span><b>${filtered.length.toLocaleString()}</b></span>`
      ].join('');
    }
    const trendEl=$('#auditTrend');
    if(trendEl){
      const days=[];
      for(let i=6;i>=0;i--){
        const d=new Date(Data.today()+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-i);
        const key=d.toISOString().slice(0,10);
        days.push({key,label:d.toLocaleDateString(undefined,{weekday:'short'}),count:all.filter(x=>String(x.timestamp||'').slice(0,10)===key).length});
      }
      const max=Math.max(1,...days.map(d=>d.count));
      trendEl.innerHTML=`<div class="audit-trend-title">Last 7 days</div><div class="audit-trend-bars">${days.map(d=>`<div class="audit-bar-wrap" title="${d.count} event${d.count===1?'':'s'} on ${d.key}"><span class="audit-bar-count">${d.count}</span><div class="audit-bar" style="height:${Math.max(5,Math.round(d.count/max*100))}%"></div><span class="audit-bar-day">${d.label}</span></div>`).join('')}</div>`;
    }
    const alertBox=$('#auditAlertSummary');if(alertBox)alertBox.innerHTML=alerts.length?`<div class="audit-alert"><strong>${alerts.length} security or high-impact event${alerts.length===1?'':'s'}</strong><span>Review failed sign-ins, access denials, removals, restores and password resets in the activity table.</span></div>`:'';
    const per=Config.get('itemsPerPage')||10;
    const totalPages=Math.max(1,Math.ceil(filtered.length/per));
    if(state.pages.audit>totalPages)state.pages.audit=totalPages;
    const start=(state.pages.audit-1)*per;
    const page=filtered.slice(start,start+per);
    UI.table($('#auditTable'),[
      {key:'timestamp',label:'When',type:'html',render:r=>`<div class="audit-when"><span>${UI.formatDate(r.timestamp)}</span><small>${r.timestamp?new Date(r.timestamp).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}):''}</small></div>`},
      {key:'user',label:'User'},
      {key:'action',label:'Action',type:'html',render:r=>`<span class="badge-soft audit-act ${auditActionClass(r.action)}">${UI.escapeHtml(r.action||'—')}</span>`},
      {key:'entity',label:'Record',type:'html',render:r=>`<div class="audit-record"><span>${UI.escapeHtml(r.entity||'—')}</span>${r.entityId?`<small>${UI.escapeHtml(String(r.entityId).slice(0,16))}</small>`:''}</div>`},
      {key:'details',label:'Details',type:'html',render:r=>`<span class="audit-details">${UI.escapeHtml(r.details||'—')}</span>`}
    ],page,{
      empty:{title:'No activity in this view',text:'Try All actions and All time, or clear the search.'},
      onRowClick:r=>viewAuditEntry(r.id),
      rowActions:r=>`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.viewAuditEntry('${r.id}')">View</button></div>`
    });
    UI.pagination($('#auditPagination'),filtered.length,state.pages.audit,per,p=>{state.pages.audit=p;renderAudit();});
  };

  // ---------------- User and team administration ----------------
  const timeAgo=iso=>{
    if(!iso)return 'Never';
    const diff=Date.now()-new Date(iso).getTime();
    if(!Number.isFinite(diff)||diff<0)return 'Just now';
    const mins=Math.floor(diff/60000);
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    if(mins<1)return T('Just now');
    if(mins<60)return mins+' '+T('min ago');
    const hours=Math.floor(mins/60);
    if(hours<24)return hours+' '+T('h ago');
    const days=Math.floor(hours/24);
    if(days<30)return days+' '+T('d ago');
    return UI.formatDate(iso);
  };
  const viewUserSessions=async(id)=>{
    if(!Auth.can('manageUsers')){UI.toast('Only an administrator can view sessions.','warn');return;}
    const existing=state.managedUsers.find(u=>u.id===id);if(!existing)return;
    try{
      const result=await Auth.userSessions(id);
      const sessions=result.sessions||[];
      const rows=sessions.length?sessions.map(s2=>`<div class="merge-row"><div><strong>Signed in ${s2.createdAt?UI.formatDate(s2.createdAt):'—'}</strong><small>Started ${s2.createdAt?new Date(s2.createdAt).toLocaleString():'—'} · expires ${s2.expiresAt?new Date(s2.expiresAt).toLocaleString():'—'}</small></div></div>`).join(''):'<p class="hint">No active sessions — this account is currently signed out everywhere.</p>';
      const body=`<div class="pay-summary">
          <div><div class="ps-label">Account</div><div class="ps-val">${UI.escapeHtml(existing.fullName||existing.username)}</div></div>
          <div><div class="ps-label">Active sessions</div><div class="ps-val accent">${sessions.length}</div></div>
          <div><div class="ps-label">Last seen</div><div class="ps-val">${existing.online?'Online now':timeAgo(existing.lastSeenAt)}</div></div>
        </div>
        <div class="merge-list">${rows}</div>
        <p class="hint">Sessions are device sign-ins. Tokens are never shown. Use Sign out everywhere to cut every device immediately.</p>`;
      UI.openModal('Sessions — '+existing.username,body,()=>true,'Close','',{hideSave:true});
    }catch(error){UI.toast(error.message,'error');}
  };
  const prefStorageKey=page=>{const u=Auth.currentUser();return u?'guled_viewprefs_'+u.id+'_'+page:'';};
  const loadViewPrefs=page=>{try{const key=prefStorageKey(page);return key?JSON.parse(localStorage.getItem(key)||'{}')||{}:{};}catch(e){return {};}};
  const saveViewPref=(page,name,value)=>{try{const key=prefStorageKey(page);if(!key)return;const prefs=loadViewPrefs(page);prefs[name]=value;localStorage.setItem(key,JSON.stringify(prefs));}catch(e){}};
  const maybeRestoreViewPrefs=(page,mapping)=>{
    state.prefsRestored=state.prefsRestored||{};
    if(state.prefsRestored[page])return;
    state.prefsRestored[page]=true;
    const prefs=loadViewPrefs(page);
    Object.entries(mapping).forEach(([id,name])=>{
      const el=$('#'+id);if(!el||prefs[name]===undefined||prefs[name]===null)return;
      if(el.tagName==='SELECT'){
        if([...el.options].some(option=>option.value===String(prefs[name])))el.value=prefs[name];
      }else if(el.type==='checkbox'){el.checked=!!prefs[name];}
      else if(prefs[name]!==''){el.value=prefs[name];}
    });
  };
  const bindViewPrefs=(mapping)=>{
    Object.entries(mapping).forEach(([id,name])=>{
      const el=$('#'+id);if(!el||el.dataset.prefsBound)return;
      el.dataset.prefsBound='1';
      const page=el.dataset.prefsPage||'';
      if(!page)return;
      const event=el.tagName==='SELECT'||el.type==='checkbox'?'change':'input';
      el.addEventListener(event,()=>saveViewPref(page,name,el.type==='checkbox'?el.checked:el.value));
    });
  };

  const signOutUser=(id)=>{
    if(!Auth.can('manageUsers')){UI.toast('Only an administrator can manage accounts.','warn');return;}
    const existing=state.managedUsers.find(u=>u.id===id);if(!existing)return;
    UX.confirmModal('Sign out '+existing.fullName+'?','Every device signed in with this account is disconnected immediately. They can sign in again with their password.',async()=>{
      try{await Auth.signOutUser(id);UI.toast('Signed out on every device','success');renderUserManagement(true);}catch(error){UI.toast(error.message,'error');}
    },{confirmLabel:'Sign out everywhere'});
  };
  const viewUserActivity=(id)=>{
    const existing=state.managedUsers.find(u=>u.id===id);if(!existing)return;
    state.auditPresetUser=existing.fullName||existing.username;
    go('audit');
  };
  const renderUserManagement=async(fetch=true)=>{
    if(!Auth.can('manageUsers'))return;
    const table=$('#usersTable');if(table&&fetch)table.innerHTML='<div class="empty small"><h3>Loading accounts…</h3></div>';
    maybeRestoreViewPrefs('users',{userSearch:'search',userRoleFilter:'role',userStatusFilter:'status',userSort:'sort'});
    try{
      if(fetch){const result=await Auth.users();state.managedUsers=result.users||[];}
      const presence=$('#userPresence');if(presence)presence.textContent=`${state.managedUsers.filter(u=>u.online&&u.active).length} online · ${state.managedUsers.filter(u=>u.active).length} active`;
      const stats=$('#userStats');
      if(stats){
        const online=state.managedUsers.filter(u=>u.online&&u.active).length;
        const active=state.managedUsers.filter(u=>u.active).length;
        const pending=state.managedUsers.filter(u=>u.mustChangePassword&&u.active).length;
        const disabled=state.managedUsers.length-active;
        const sessions=state.managedUsers.reduce((sum,u)=>sum+(u.sessions||0),0);
        stats.innerHTML=[
          `<span class="audit-stat"><span>Accounts</span><b>${state.managedUsers.length}</b></span>`,
          `<span class="audit-stat"><span>Enabled</span><b>${active}</b></span>`,
          `<span class="audit-stat"><span>Online now</span><b>${online}</b></span>`,
          `<span class="audit-stat ${pending?'danger':''}"><span>Password reset pending</span><b>${pending}</b></span>`,
          `<span class="audit-stat"><span>Disabled</span><b>${disabled}</b></span>`,
          `<span class="audit-stat"><span>Active sessions</span><b>${sessions}</b></span>`
        ].join('');
      }
      const overview=$('#roleOverview');
      if(overview){
        const counts={};state.managedUsers.forEach(u=>{if(u.active)counts[u.role]=(counts[u.role]||0)+1;});
        const meta=[['super_admin','Super Admin','Everything, including admin accounts and settings'],['admin','Admin','All records, staff accounts and shared settings'],['supervisor','Supervisor','Team routes and their DSRs; adds customers, updates delivery'],['deliveryman','Delivery Man','Route orders, cash collection and returns'],['salesman','DSR Salesman','Own customers and new orders; no cash'],['customer','Customer','Private statement portal for one account']];
        overview.innerHTML=meta.map(([role,label,desc])=>`<div class="role-overview-card"><div class="role-overview-head"><span class="role-dot role-dot-${role}"></span><strong>${label}</strong><b>${counts[role]||0}</b></div><span>${desc}</span></div>`).join('');
      }
      const deli=Data.list(KEYS.deli),sales=Data.list(KEYS.sales),current=Auth.currentUser();
      const search=(($('#userSearch')?.value||'').trim()).toLowerCase();
      const roleFilter=$('#userRoleFilter')?.value||'all',statusFilter=$('#userStatusFilter')?.value||'all';
      const sortBy=$('#userSort')?.value||'name';
      const roleOrder={super_admin:0,admin:1,sales_manager:2,supervisor:3,deliveryman:4,salesman:5,customer:6};
      const enriched=state.managedUsers.map(u=>{
        let profile='—';
        if(u.role==='salesman')profile=sales.find(x=>x.id===u.profileId)?.name||'Profile missing';
        if(u.role==='deliveryman')profile=deli.find(x=>x.id===u.profileId)?.name||'Profile missing';
        if(u.role==='customer')profile=Data.list(KEYS.cust).find(x=>x.id===u.profileId)?.name||'Profile missing';
        if(u.role==='supervisor')profile=(u.supervisorDeliveryIds||[]).map(id=>deli.find(x=>x.id===id)?.name).filter(Boolean).join(', ')||'No team assigned';
        return{...u,profile};
      });
      let rows=enriched.filter(u=>{
        const hay=`${u.fullName||''} ${u.username||''} ${u.roleLabel||''} ${u.profile}`.toLowerCase();
        const statusOk=statusFilter==='all'||(statusFilter==='online'?u.online&&u.active:statusFilter==='active'?u.active:statusFilter==='disabled'?!u.active:u.mustChangePassword);
        return hay.includes(search)&&(roleFilter==='all'||u.role===roleFilter)&&statusOk;
      });
      rows.sort((a,b)=>{
        if(sortBy==='role')return (roleOrder[a.role]??9)-(roleOrder[b.role]??9)||String(a.fullName||'').localeCompare(String(b.fullName||''));
        if(sortBy==='lastSeen')return String(b.lastSeenAt||'').localeCompare(String(a.lastSeenAt||''))||String(a.fullName||'').localeCompare(String(b.fullName||''));
        if(sortBy==='created')return String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(a.fullName||'').localeCompare(String(b.fullName||''));
        return String(a.fullName||'').localeCompare(String(b.fullName||''));
      });
      rows=rows.map(u=>{
        const canEdit=u.id!==current?.id&&(current?.role==='super_admin'||!['super_admin','admin'].includes(u.role));
        const ownRules=[];
        if(u.editEnabled!=null)ownRules.push(u.editEnabled?'Edit: allowed':'Edit: blocked');
        if(u.editWindowDays>=0)ownRules.push(u.editWindowDays===0?'Edit window: any time':'Edit window: '+u.editWindowDays+' days');
        if(u.reportRangeDays>=0)ownRules.push(u.reportRangeDays===0?'History: full':'History: '+u.reportRangeDays+' days');
        const sessions=u.sessions||0;
        return{...u,canEdit,
          userCell:`<div class="user-cell"><span class="online-dot ${u.online&&u.active?'on':''}"></span><div><strong>${UI.escapeHtml(u.fullName||'—')}</strong><small>@${UI.escapeHtml(u.username||'—')}</small></div></div>`,
          roleBadge:`<span class="badge-role badge-role-${u.role}">${UI.escapeHtml(u.roleLabel||u.role)}</span>`,
          statusCell:`<div class="user-status"><span class="badge-status ${u.active?'status-paid':'status-pending'}">${u.active?'Active':'Disabled'}</span>${u.active&&u.mustChangePassword?'<span class="mini-chip warn">PW reset pending</span>':''}</div>`,
          activityCell:`<div class="user-activity"><strong>${u.online&&u.active?'Online now':timeAgo(u.lastSeenAt)}</strong><small>${sessions} session${sessions===1?'':'s'}${u.lastSeenAt?' · seen '+timeAgo(u.lastSeenAt):''}</small></div>`,
          createdCell:u.createdAt?UI.formatDate(u.createdAt):'—',
          policy:ownRules.length?ownRules.map(rule=>`<span class="own-rule-chip">${UI.escapeHtml(rule)}</span>`).join(''):'<span class="muted">Role default</span>'};
      });
      UI.table(table,[
        {key:'userCell',label:'User',type:'html'},{key:'roleBadge',label:'Role',type:'html'},
        {key:'profile',label:'Linked profile / team'},{key:'activityCell',label:'Activity',type:'html'},
        {key:'statusCell',label:'Status',type:'html'},{key:'createdCell',label:'Created'},{key:'policy',label:'Own rules',type:'html'}
      ],rows,{
        empty:{title:'No matching accounts',text:'Try the search or filters, or create a login.'},
        rowActions:u=>u.id===current?.id?'<span class="muted">Signed in</span>':u.canEdit?`<div class="row-actions"><button class="btn-outline btn-sm" onclick="App.editUser('${u.id}')">Manage</button><button class="btn-outline btn-sm" onclick="App.viewUserActivity('${u.id}')">Activity</button>${(u.sessions||0)>0?`<button class="btn-outline btn-sm" onclick="App.signOutUser('${u.id}')">Sign out</button>`:''}<button class="btn-outline btn-sm" onclick="App.resetUserPassword('${u.id}')">Reset PW</button><button class="btn-outline btn-sm ${u.active?'btn-danger':''}" onclick="App.toggleUserActive('${u.id}')">${u.active?'Disable':'Enable'}</button></div>`:'<span class="muted">Protected</span>'
      });
    }catch(error){if(table)table.innerHTML=`<div class="empty small"><h3>Could not load accounts</h3><p>${UI.escapeHtml(error.message)}</p><button class="btn-outline" id="retryUsers">Retry</button></div>`;const retry=$('#retryUsers');if(retry)retry.onclick=()=>renderUserManagement(true);}
  };

  const resetUserPassword=(id)=>{
    if(!Auth.can('manageUsers')){UI.toast('Only an administrator can manage accounts.','warn');return;}
    const existing=state.managedUsers.find(u=>u.id===id);if(!existing)return;
    const current=Auth.currentUser();
    if(existing.id===current?.id){UI.toast('Use your account menu to change your own password.','warn');return;}
    if(current?.role!=='super_admin'&&['super_admin','admin'].includes(existing.role)){UI.toast('This account is protected from your role.','warn');return;}
    const body=`<div class="pay-summary"><div><div class="ps-label">Account</div><div class="ps-val">${UI.escapeHtml(existing.fullName)} · ${UI.escapeHtml(existing.username)}</div></div><div><div class="ps-label">Role</div><div class="ps-val">${UI.escapeHtml(existing.roleLabel||'')}</div></div></div><div class="form-group"><label>New temporary password *</label><div class="password-row"><input id="uQuickPassword" type="password" minlength="12" autocomplete="new-password" placeholder="At least 12 characters"><button type="button" class="btn-outline btn-sm" id="uQuickGen">Generate</button></div><div class="hint">The user is signed out everywhere and must choose a new password at the next sign-in.</div></div>`;
    UI.openModal('Reset password',body,()=>{
      const password=$('#uQuickPassword').value;
      if(password.length<12){UI.toast('Password must be at least 12 characters.','error');return false;}
      Auth.saveUser(id,{password}).then(result=>{if(result.user){const i=state.managedUsers.findIndex(x=>x.id===result.user.id);if(i>=0)state.managedUsers[i]={...state.managedUsers[i],...result.user};}UI.toast('Temporary password set for '+existing.username,'success');renderUserManagement(false);showCredentials(existing.username,password);}).catch(error=>UI.toast(error.message,'error'));
      return true;
    },undefined,'Set password');
    const quickGen=$('#uQuickGen');
    if(quickGen)quickGen.onclick=()=>{const input=$('#uQuickPassword');input.value=generatePassword();input.type='text';input.focus();};
  };

  const toggleUserActive=(id)=>{
    if(!Auth.can('manageUsers')){UI.toast('Only an administrator can manage accounts.','warn');return;}
    const existing=state.managedUsers.find(u=>u.id===id);if(!existing)return;
    const current=Auth.currentUser();
    if(existing.id===current?.id){UI.toast('You cannot disable your own account here.','warn');return;}
    if(current?.role!=='super_admin'&&['super_admin','admin'].includes(existing.role)){UI.toast('This account is protected from your role.','warn');return;}
    if(existing.active){
      UX.confirmModal('Disable '+existing.fullName+'?','They are signed out immediately and cannot sign in until you re-enable the account.',async()=>{
        try{const result=await Auth.saveUser(id,{active:false});if(result.user){const i=state.managedUsers.findIndex(x=>x.id===result.user.id);if(i>=0)state.managedUsers[i]={...state.managedUsers[i],...result.user};}UI.toast('Account disabled','success');renderUserManagement(false);}catch(error){UI.toast(error.message,'error');}
      },{confirmLabel:'Disable account'});
    }else{
      Auth.saveUser(id,{active:true}).then(result=>{if(result.user){const i=state.managedUsers.findIndex(x=>x.id===result.user.id);if(i>=0)state.managedUsers[i]={...state.managedUsers[i],...result.user};}UI.toast('Account enabled','success');renderUserManagement(false);}).catch(error=>UI.toast(error.message,'error'));
    }
  };

  const generatePassword=()=>{
    const upper='ABCDEFGHJKLMNPQRSTUVWXYZ',lower='abcdefghijkmnopqrstuvwxyz',digits='23456789',symbols='!@#$%*?';
    const all=upper+lower+digits+symbols;
    const pick=set=>set[Math.floor(Math.random()*set.length)];
    let value=pick(upper)+pick(lower)+pick(digits)+pick(symbols);
    for(let i=0;i<12;i++)value+=pick(all);
    return value.split('').sort(()=>Math.random()-0.5).join('');
  };
  const showCredentials=(username,password)=>{
    const body=`<div class="cred-box">
      <div><span>Username</span><strong>${UI.escapeHtml(username)}</strong><button type="button" class="btn-outline btn-sm" data-copy="${UI.escapeHtml(username)}">Copy</button></div>
      <div><span>Temporary password</span><strong class="mono">${UI.escapeHtml(password)}</strong><button type="button" class="btn-outline btn-sm" data-copy="${UI.escapeHtml(password)}">Copy</button></div>
    </div><p class="hint">Share these once — the person must choose a new password at first sign-in. You can reset it again any time from User Management.</p>`;
    UI.openModal('Account ready',body,()=>true,'Close','',{hideSave:true});
    $$('#modalBody [data-copy]').forEach(btn=>btn.onclick=async()=>{
      try{await navigator.clipboard.writeText(btn.dataset.copy);UI.toast('Copied to clipboard','success');}
      catch(e){UI.toast('Copy not available here — select the text manually.','warn');}
    });
  };

  const openUserForm=(id)=>{
    if(!Auth.can('manageUsers')){UI.toast('Only an administrator can manage accounts.','warn');return;}
    const existing=id?state.managedUsers.find(u=>u.id===id):null,current=Auth.currentUser();
    if(existing&&(existing.id===current?.id||current?.role!=='super_admin'&&['super_admin','admin'].includes(existing.role))){UI.toast('This account is protected from your role.','warn');return;}
    const roles=current?.role==='super_admin'?[
      ['super_admin','Super Admin'],['admin','Admin'],['sales_manager','Sales Manager'],['supervisor','Supervisor'],['deliveryman','Delivery Man'],['salesman','DSR Salesman'],['customer','Customer']
    ]:[['sales_manager','Sales Manager'],['supervisor','Supervisor'],['deliveryman','Delivery Man'],['salesman','DSR Salesman'],['customer','Customer']];
    const selectedRole=existing?.role||'salesman';
    const roleOptions=roles.map(([value,label])=>`<option value="${value}" ${value===selectedRole?'selected':''}>${label}</option>`).join('');
    const teamRows=Data.list(KEYS.deli).slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))).map(d=>`<label class="team-check" data-team-name="${UI.escapeHtml(String(d.name||'').toLowerCase())}"><input type="checkbox" data-team-delivery="${d.id}" ${(existing?.supervisorDeliveryIds||[]).includes(d.id)?'checked':''}><span>${UI.escapeHtml(d.name)}</span></label>`).join('');
    const meta=existing?`<div class="user-meta-grid">
      <div><span>User ID</span><strong>${UI.escapeHtml(existing.id)}</strong></div>
      <div><span>Created</span><strong>${existing.createdAt?UI.formatDate(existing.createdAt):'—'}</strong></div>
      <div><span>Last seen</span><strong>${existing.online?'Online now':timeAgo(existing.lastSeenAt)}</strong></div>
      <div><span>Active sessions</span><strong>${existing.sessions||0}</strong><button type="button" class="btn-outline btn-sm" id="viewSessionsBtn" style="margin-top:4px">View sessions</button></div>
      <div><span>Password</span><strong>${existing.mustChangePassword?'Must change at next sign-in':'Set by the user'}</strong></div>
      <div><span>Status</span><strong>${existing.active?'Enabled':'Disabled'}</strong></div>
    </div>`:'';
    const body=`${meta}<div class="form-row"><div class="form-group"><label>Full name *</label><input id="uFullName" value="${UI.escapeHtml(existing?.fullName||'')}" required></div><div class="form-group"><label>Username *</label><input id="uUsername" value="${UI.escapeHtml(existing?.username||'')}" ${existing?'disabled':''} autocomplete="off" required></div></div>
      <div class="form-row"><div class="form-group"><label>Role *</label><select id="uRole">${roleOptions}</select></div><div class="form-group"><label id="uProfileLabel">Linked profile</label><select id="uProfile"></select></div></div>
      <div id="uTeamGroup" class="form-group"><label>Supervisor delivery team *</label><p class="hint">The supervisor will see these routes and all DSRs assigned to them. Use the search to find routes quickly.</p><div class="team-picker-tools"><input type="search" id="uTeamSearch" placeholder="Search routes…"><span class="desc" id="uTeamCount">0 selected</span><button type="button" class="btn-outline btn-sm" id="uTeamAll">Select shown</button><button type="button" class="btn-outline btn-sm" id="uTeamNone">Clear</button></div><div class="team-picker" id="uTeamPicker">${teamRows||'<span class="muted">Add delivery profiles first.</span>'}</div></div>
      <div class="form-group"><label>${existing?'Reset password (optional)':'Temporary password *'}</label><div class="password-row"><input id="uPassword" type="password" minlength="12" autocomplete="new-password" placeholder="At least 12 characters"><button type="button" class="btn-outline btn-sm" id="uGenPass">Generate</button></div><div class="hint">${existing?'A reset password must be changed at next sign-in.':'The user will change this password at first sign-in. Use Generate for a strong temporary password.'}</div></div>
      <div class="user-policy-fields"><div class="form-group"><label>Receivable editing permission</label><select id="uEditEnabled"><option value="inherit" ${existing?.editEnabled==null?'selected':''}>Use role rule</option><option value="yes" ${existing?.editEnabled===true?'selected':''}>Allow</option><option value="no" ${existing?.editEnabled===false?'selected':''}>Block</option></select></div><div class="form-group"><label>Edit window (days)</label><select id="uEditDays"><option value="-1" ${!existing||existing.editWindowDays===-1?'selected':''}>Use role rule</option><option value="0" ${existing?.editWindowDays===0?'selected':''}>Unlimited</option>${[1,3,7,14,30,60,90,180,365].map(x=>`<option value="${x}" ${existing?.editWindowDays===x?'selected':''}>${x} days</option>`).join('')}</select></div><div class="form-group"><label>Report history</label><select id="uReportDays"><option value="-1" ${!existing||existing.reportRangeDays===-1?'selected':''}>Use role rule</option><option value="0" ${existing?.reportRangeDays===0?'selected':''}>Full history</option>${[7,30,90,180,365].map(x=>`<option value="${x}" ${existing?.reportRangeDays===x?'selected':''}>Last ${x} days</option>`).join('')}</select></div></div>
      ${existing?`<label class="toggle inline account-active"><input type="checkbox" id="uActive" ${existing.active?'checked':''}><span>Account enabled</span></label>`:''}`;
    UI.openModal(existing?'Manage user':'Create user',body,()=>{
      const role=$('#uRole').value,password=$('#uPassword').value,profileId=$('#uProfile').value;
      const editChoice=$('#uEditEnabled').value;
      const payload={fullName:Data.sanitizeName($('#uFullName').value),username:$('#uUsername').value.trim(),role,profileId,password,
        editEnabled:editChoice==='inherit'?null:editChoice==='yes',editWindowDays:parseInt($('#uEditDays').value,10),reportRangeDays:parseInt($('#uReportDays').value,10),
        supervisorDeliveryIds:role==='supervisor'?$$('#modalBody [data-team-delivery]').filter(x=>x.checked).map(x=>x.dataset.teamDelivery):[],active:existing?$('#uActive').checked:true};
      if(!payload.fullName||!payload.username){UI.toast('Full name and username are required.','error');return false;}
      if(!existing&&!password){UI.toast('Set a temporary password with at least 12 characters.','error');return false;}
      if(password.length>0&&password.length<12){UI.toast('Password must be at least 12 characters.','error');return false;}
      if(['salesman','deliveryman','customer'].includes(role)&&!profileId){UI.toast('Link this account to its DSR, delivery, or customer profile.','error');return false;}
      if(role==='supervisor'&&payload.active&&!payload.supervisorDeliveryIds.length){UI.toast('Assign at least one delivery man to this active supervisor.','error');return false;}
      Auth.saveUser(id,payload).then(result=>{UI.toast(existing?'User updated':'User created','success');if(result.user){const i=state.managedUsers.findIndex(x=>x.id===result.user.id);if(i>=0)state.managedUsers[i]=result.user;else state.managedUsers.push(result.user);}renderUserManagement();if(!existing)showCredentials(payload.username,password);})
        .catch(error=>UI.toast(error.message,'error'));
      return true;
    },undefined,existing?'Save User':'Create Login');
    const gen=$('#uGenPass');
    if(gen)gen.onclick=()=>{const input=$('#uPassword');input.value=generatePassword();input.type='text';input.focus();};
    const sessionsBtn=$('#viewSessionsBtn');
    if(sessionsBtn)sessionsBtn.onclick=()=>{UI.closeModal();setTimeout(()=>viewUserSessions(existing.id),30);};
    const roleSelect=$('#uRole'),profileSelect=$('#uProfile'),teamGroup=$('#uTeamGroup'),profileLabel=$('#uProfileLabel');
    const teamPicker=$('#uTeamPicker'),teamSearch=$('#uTeamSearch'),teamCount=$('#uTeamCount');
    const teamBoxes=()=>$$('#modalBody [data-team-delivery]');
    const updateTeamCount=()=>{if(teamCount){const n=teamBoxes().filter(x=>x.checked).length;teamCount.textContent=n+' selected';}};
    if(teamSearch){teamSearch.oninput=()=>{const q=teamSearch.value.trim().toLowerCase();$$('#modalBody .team-check').forEach(lbl=>{lbl.hidden=!!q&&!String(lbl.dataset.teamName||'').includes(q);});};}
    const teamAll=$('#uTeamAll');if(teamAll)teamAll.onclick=()=>{$$('#modalBody .team-check').filter(l=>!l.hidden).forEach(l=>{const box=l.querySelector('input[data-team-delivery]');if(box)box.checked=true;});updateTeamCount();};
    const teamNone=$('#uTeamNone');if(teamNone)teamNone.onclick=()=>{teamBoxes().forEach(box=>{box.checked=false;});updateTeamCount();};
    if(teamPicker)teamPicker.addEventListener('change',updateTeamCount);
    updateTeamCount();
    const updateRoleFields=()=>{
      const role=roleSelect.value,items=role==='salesman'?Data.list(KEYS.sales):role==='deliveryman'?Data.list(KEYS.deli):role==='customer'?Data.list(KEYS.cust):[];
      profileLabel.textContent=role==='salesman'?'DSR profile':role==='deliveryman'?'Delivery profile':role==='customer'?'Customer account profile':'Linked profile';
      profileSelect.innerHTML=`<option value="">${role==='salesman'?'Select DSR…':role==='deliveryman'?'Select delivery man…':role==='customer'?'Select customer…':'Not required'}</option>`+items.map(x=>`<option value="${x.id}" ${x.id===existing?.profileId?'selected':''}>${UI.escapeHtml(x.name)}</option>`).join('');
      profileSelect.disabled=!['salesman','deliveryman','customer'].includes(role);profileSelect.closest('.form-group').hidden=!['salesman','deliveryman','customer'].includes(role);
      teamGroup.hidden=role!=='supervisor';
    };
    roleSelect.onchange=updateRoleFields;updateRoleFields();
  };

  // ---------------- Settings ----------------
  const syncSharedConfig=patch=>{
    Object.entries(patch).forEach(([k,v])=>Config.set(k,v));
    render();
    if(!Auth.can('admin'))return;
    Auth.saveSettings({companyName:Config.get('companyName')||'Guled Credit Management',appConfig:patch})
      .then(()=>UI.toast('Saved — applies to every signed-in device','success'))
      .catch(error=>UI.toast(error.message,'error'));
  };

  const renderSettings=()=>{
    const fy=$('#footYear');if(fy)fy.textContent=String(new Date().getFullYear());
    const isAdminRole=Auth.can('admin');
    $$('#view-settings details.settings-group').forEach(g=>{g.hidden=!isAdminRole&&!['personalSettings','profileSettings'].includes(g.id);});
    const syncRow=$('#sheetSyncRow');if(syncRow)syncRow.hidden=!isAdminRole;
    const mathCard=$('#balanceMathCard');
    if(mathCard){
      mathCard.hidden=!isAdminRole;
      if(isAdminRole){
        const issues=balanceMathIssues();
        if(issues.count){
          mathCard.innerHTML=`<div class="math-check danger"><strong>${issues.count} receivable balance${issues.count===1?'':'s'} differ from DENI − MALIPO</strong><span>Rule: DENI − collected = balance. Excel BALANCE cells are ignored — applying the math corrects these rows (net change ${UI.formatMoney(issues.netDelta)}).</span><div class="math-list">${issues.rows.slice(0,5).map(x=>`<div><span>${UI.escapeHtml(findById(KEYS.cust,x.r.customerId)?.name||x.r.invoice||'Opening row')}</span><small>stored ${UI.formatMoney(x.r.balance)} → math ${UI.formatMoney(x.expected)}</small></div>`).join('')}</div><button type="button" class="btn-primary btn-sm" id="fixBalanceMathBtn">Apply math — fix ${issues.count} row${issues.count===1?'':'s'}</button></div>`;
          const btn=$('#fixBalanceMathBtn');
          if(btn)btn.onclick=()=>UX.confirmModal('Apply DENI − collected = balance?','Recalculate '+issues.count+' receivable balance'+(issues.count===1?'':'s')+' using amount − paid − goods returned. Net change '+UI.formatMoney(issues.netDelta)+'.',async()=>{
            try{const result=await Auth.request('/api/opening-balances/fix-math',{method:'POST',body:'{}'});await Data.refreshServerData();UI.toast('Balance math applied — '+result.fixed+' row'+(result.fixed===1?'':'s')+' corrected','success');render();}
            catch(error){UI.toast(error.message,'error');}
          },{confirmLabel:'Apply math'});
        }else{
          mathCard.innerHTML='<div class="math-check ok"><strong>Balances follow DENI − collected = balance ✓</strong><span>Every receivable balance matches the math.</span></div>';
        }
      }
    }
    const syncBtn=$('#sheetSyncBtn');if(syncBtn&&!syncBtn.dataset.bound){syncBtn.dataset.bound='1';syncBtn.onclick=openOpeningSheetSync;}
    const resettleBtn=$('#resettleSheetBtn');
    if(resettleBtn&&!resettleBtn.dataset.bound){
      resettleBtn.dataset.bound='1';
      resettleBtn.onclick=()=>{
        if(!Auth.can('admin')){UI.toast('Only an administrator can resettle opening balances.','warn');return;}
        const openingCount=(Data.list(KEYS.rcv)||[]).filter(r=>r.isOpeningBalance||r.debtImport).length;
        UX.confirmModal('Resettle ALL opening balances from the Google Sheet?','This removes the '+openingCount+' imported opening-balance row'+(openingCount===1?'':'s')+' (and any payments linked to them) and rebuilds them from the live CREDITS workbook using DENI − MALIPO = balance. Manually created invoices and their payments are NOT touched. Totals can change significantly — use “Re-sync…” first to preview differences if unsure.',async()=>{
          UX.loading(true,'Resettling opening balances from the Google Sheet…');
          try{
            const result=await Auth.request('/api/opening-balances/resettle-sheet',{method:'POST',body:'{}'});
            await Data.refreshServerData();
            UX.loading(false);
            UI.toast('Resettled — '+result.totals.rows+' opening rows, total balance '+UI.formatMoney(result.totals.balance),'success');
            render();
          }catch(error){UX.loading(false);UI.toast(error.message,'error');}
        },{confirmLabel:'Resettle from sheet',danger:true});
      };
    }
    const prof=$('#profileSummary');
    if(prof){
      const u=Auth.currentUser()||{};
      const caps=Auth.capabilitiesForUser()||{};
      const linked=u.profileId?(findById(KEYS.sales,u.profileId)||findById(KEYS.deli,u.profileId)||findById(KEYS.cust,u.profileId)):null;
      const team=(u.supervisorDeliveryIds||[]).map(id=>findById(KEYS.deli,id)?.name).filter(Boolean);
      prof.innerHTML=`<div class="profile-grid">
        <div><span>Name</span><strong>${UI.escapeHtml(u.fullName||'—')}</strong></div>
        <div><span>Username</span><strong>${UI.escapeHtml(u.username||'—')}</strong></div>
        <div><span>Role</span><strong>${UI.escapeHtml(u.roleLabel||u.role||'—')}</strong></div>
        <div><span>Linked profile</span><strong>${linked?UI.escapeHtml(linked.name):'—'}</strong></div>
        ${team.length?`<div class="wide"><span>Team routes</span><strong>${team.map(UI.escapeHtml).join(' · ')}</strong></div>`:''}
        <div class="wide"><span>Your access</span><strong>${Object.entries(caps).filter(([,v])=>v).map(([k])=>k.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase())).slice(0,8).join(' · ')||'—'}</strong></div>
      </div>`;
    }
    const pw=$('#profileChangePw');if(pw&&!pw.dataset.bound){pw.dataset.bound='1';pw.onclick=()=>Auth.changeOwnPassword();}
    const avl=$('#appVersionLabel');if(avl)avl.textContent='v'+(Config.get('appVersion')||'4.1');
    const smartToggle=$('#setSmartDefaults');
    if(smartToggle){smartToggle.checked=Config.get('smartDefaults')!==false;if(!smartToggle.dataset.bound){smartToggle.dataset.bound='1';smartToggle.onchange=()=>{Config.set('smartDefaults',smartToggle.checked);UI.toast(smartToggle.checked?'Smart form defaults on':'Smart form defaults off','info');};}}
    const road=$('#roadmapList');
    if(road&&!road.dataset.bound){road.dataset.bound='1';road.innerHTML=['SMS & WhatsApp payment reminders','Email statements with PDF attachment','Barcode / QR scan for goods returns','Route cash reconciliation sheet','Multi-currency & multi-branch ledgers','Customer portal PIN sign-in','Scheduled backup health reports','Bulk customer merge & cleanup','DSR sales targets & commission reports','Installable offline app (PWA)'].map(x=>`<span class="badge-soft">${UI.escapeHtml(x)}</span>`).join('');}
    const isAdmin=Auth.can('admin');
    const currentRole=(Auth.currentUser()||{}).role;
    const canSync=isAdmin;
    const businessSettings=$('#businessProfileSettings');if(businessSettings)businessSettings.hidden=!isAdmin;
    const dataSettings=$('#dataManagementSettings');if(dataSettings)dataSettings.hidden=!isAdmin;
    const presenceSettings=$('#rolePolicySettings');if(presenceSettings)presenceSettings.hidden=!isAdmin;
    const dashSettings=$('#dashboardLayoutSettings');
    if(dashSettings){
      const isSuper=currentRole==='super_admin';
      dashSettings.hidden=!isSuper;
      if(isSuper){
        const rangeSel=$('#setDashRange');
        if(rangeSel){rangeSel.value=Config.get('dashboardDefaultRange')||'all';rangeSel.onchange=()=>syncSharedConfig({dashboardDefaultRange:rangeSel.value});}
        const chipRow=(container,labels,selected,onToggle)=>{
          if(!container)return;
          container.innerHTML=Object.entries(labels).map(([id,label])=>`<button type="button" class="filter-chip ${selected.includes(id)?'active':''}" data-id="${id}">${UI.escapeHtml(label)}</button>`).join('');
          $$('.filter-chip',container).forEach(chip=>chip.onclick=()=>{
            const id=chip.dataset.id;
            const next=selected.includes(id)?selected.filter(x=>x!==id):[...selected,id];
            if(!next.length){UI.toast('Keep at least one item on the dashboard.','warn');return;}
            selected.length=0;selected.push(...next);
            chip.classList.toggle('active',selected.includes(id));
            onToggle([...selected]);
          });
        };
        chipRow($('#dashKpiToggles'),DASH_KPI_LABELS,Config.get('dashboardKpis')||Object.keys(DASH_KPI_LABELS),next=>syncSharedConfig({dashboardKpis:next}));
        chipRow($('#dashPanelToggles'),DASH_PANEL_LABELS,Config.get('dashboardPanels')||Object.keys(DASH_PANEL_LABELS),next=>syncSharedConfig({dashboardPanels:next}));
        const resetBtn=$('#dashLayoutReset');
        if(resetBtn)resetBtn.onclick=()=>syncSharedConfig({dashboardPanels:Object.keys(DASH_PANEL_LABELS),dashboardKpis:Object.keys(DASH_KPI_LABELS),dashboardDefaultRange:'all'});
      }
    }
    // Appearance
    const langSel=$('#setLanguage');if(langSel){langSel.value=Config.get('uiLanguage')||'en';langSel.onchange=()=>{Config.set('uiLanguage',langSel.value);UI.toast(langSel.value==='sw'?'UI imebadilishwa kuwa Kiswahili':'UI switched to English','success');render();};}
    const st=$('#setTheme');if(st){st.value=Config.get('theme');st.onchange=()=>{Config.set('theme',st.value);applyTheme();};}
    const sw=$('#accentSwatches');
    if(sw){
      sw.innerHTML=Config.ACCENTS.map(c=>`<button class="swatch ${c===Config.get('accent')?'active':''}" style="background:${c}" data-c="${c}" title="${c}"></button>`).join('');
      $$('.swatch',sw).forEach(b=>b.onclick=()=>{Config.set('accent',b.dataset.c);applyTheme();renderSettings();});
    }
    const us=$('#setUiScale'),usl=$('#uiScaleLabel');
    if(us){us.value=String(Config.get('uiScale')||100);if(usl)usl.textContent=us.value+'%';us.oninput=()=>{Config.set('uiScale',clampInt(us.value,60,130,100));if(usl)usl.textContent=us.value+'%';applyTheme();};}
    const glassLabels=()=>{
      const bl=$('#glassBlurLabel'),sl=$('#glassStrengthLabel'),tl=$('#glassSatLabel');
      if(bl)bl.textContent=clampInt(Config.get('glassBlur'),0,40,18)+' px';
      if(sl)sl.textContent=clampInt(Config.get('glassStrength'),20,100,68)+'%';
      if(tl)tl.textContent=clampInt(Config.get('glassSat'),100,240,170)+'%';
    };
    glassLabels();
    const ge=$('#setGlassEnabled');
    if(ge){ge.checked=Config.get('glassEnabled')!==false;ge.onchange=()=>{Config.set('glassEnabled',ge.checked);applyTheme();};}
    const gb=$('#setGlassBlur');
    if(gb){gb.value=String(clampInt(Config.get('glassBlur'),0,40,18));gb.oninput=()=>{Config.set('glassBlur',clampInt(gb.value,0,40,18));glassLabels();applyTheme();};}
    const gs=$('#setGlassStrength');
    if(gs){gs.value=String(clampInt(Config.get('glassStrength'),20,100,68));gs.oninput=()=>{Config.set('glassStrength',clampInt(gs.value,20,100,68));glassLabels();applyTheme();};}
    const gt=$('#setGlassSat');
    if(gt){gt.value=String(clampInt(Config.get('glassSat'),100,240,170));gt.oninput=()=>{Config.set('glassSat',clampInt(gt.value,100,240,170));glassLabels();applyTheme();};}
    const gtint=$('#setGlassTint');
    if(gtint){gtint.value=Config.get('glassTint')||'neutral';gtint.onchange=()=>{Config.set('glassTint',gtint.value);applyTheme();};}
    const gedge=$('#setGlassEdge');
    if(gedge){gedge.checked=Config.get('glassEdgeLight')!==false;gedge.onchange=()=>{Config.set('glassEdgeLight',gedge.checked);applyTheme();};}
    const gfluid=$('#setFluidMotion');
    if(gfluid){gfluid.checked=Config.get('fluidMotion')!==false;gfluid.onchange=()=>{Config.set('fluidMotion',gfluid.checked);applyTheme();};}
    const gr=$('#glassReset');
    if(gr)gr.onclick=()=>{['glassEnabled','glassBlur','glassStrength','glassSat','glassTint','glassEdgeLight','fluidMotion'].forEach(k=>Config.set(k,Config.DEFAULTS[k]));applyTheme();renderSettings();UI.toast('Glass settings reset','success');};
    const dn=$('#setDensity');if(dn){dn.value=Config.get('density')||'standard';dn.onchange=()=>{Config.set('density',dn.value);applyTheme();};}
    const tt=$('#setTouchTarget');if(tt){tt.value=Config.get('touchTarget')||'default';tt.onchange=()=>{Config.set('touchTarget',tt.value);applyTheme();};}
    const swd=$('#setSidebarWidth'),swl=$('#sidebarWidthLabel');
    if(swd){swd.value=String(Config.get('sidebarWidth')||270);if(swl)swl.textContent=swd.value+'px';swd.oninput=()=>{Config.set('sidebarWidth',clampInt(swd.value,200,340,270));if(swl)swl.textContent=swd.value+'px';applyTheme();};}
    const ml=$('#setMobileLayout');if(ml){ml.value=Config.get('mobileLayout')||'auto';ml.onchange=()=>{Config.set('mobileLayout',ml.value);applyTheme();};}
    const sr=$('#setRadius');if(sr){sr.value=Config.get('radius');sr.oninput=()=>{Config.set('radius',parseInt(sr.value));applyTheme();};}
    const ff=$('#setFontFamily');if(ff){ff.value=Config.get('fontFamily')||'system';ff.onchange=()=>{Config.set('fontFamily',ff.value);applyTheme();};}
    const fs=$('#setFontSize');if(fs){fs.value=String(Config.get('fontSize')||14);fs.onchange=()=>{Config.set('fontSize',parseInt(fs.value,10));applyTheme();};}
    const td=$('#setTableDensity');if(td){td.value=Config.get('tableDensity')||'comfortable';td.onchange=()=>{Config.set('tableDensity',td.value);applyTheme();};}
    const tf=$('#setTableFontSize');if(tf){tf.value=Config.get('tableFontSize')||13;tf.oninput=()=>{Config.set('tableFontSize',parseInt(tf.value,10));applyTheme();};}
    const sticky=$('#setStickyTables');if(sticky){sticky.checked=Config.get('stickyTableHeaders')!==false;sticky.onchange=()=>{Config.set('stickyTableHeaders',sticky.checked);applyTheme();};}
    const striped=$('#setStripedTables');if(striped){striped.checked=!!Config.get('stripedTables');striped.onchange=()=>{Config.set('stripedTables',striped.checked);applyTheme();};}
    const cw=$('#setContentWidth');if(cw){cw.value=Config.get('contentWidth')||'wide';cw.onchange=()=>{Config.set('contentWidth',cw.value);applyTheme();};}
    const rm=$('#setReduceMotion');if(rm){rm.checked=!!Config.get('reduceMotion');rm.onchange=()=>{Config.set('reduceMotion',rm.checked);applyTheme();};}
    const rd=$('#resetDisplay');
    if(rd)rd.onclick=()=>UX.confirmModal('Reset display settings?','Theme, accent, scale, density, touch size, sidebar width, radius, fonts, tables and mobile layout return to defaults. Business data and accounts are not changed.',()=>{['theme','accent','uiScale','density','touchTarget','sidebarWidth','mobileLayout','radius','fontFamily','fontSize','tableDensity','tableFontSize','stickyTableHeaders','stripedTables','contentWidth','reduceMotion','glassEnabled','glassBlur','glassStrength','glassSat','glassTint','glassEdgeLight','fluidMotion'].forEach(k=>Config.set(k,Config.DEFAULTS[k]));applyTheme();renderSettings();UI.toast('Display settings reset','success');},{confirmLabel:'Reset display'});

    // Format — shared with every signed-in device
    const cur=$('#setCurrency');if(cur){cur.innerHTML=Config.CURRENCIES.map(c=>`<option ${c===Config.get('currency')?'selected':''}>${c}</option>`).join('');cur.disabled=!canSync;cur.onchange=()=>syncSharedConfig({currency:cur.value});}
    const loc=$('#setLocale');if(loc){const locales=[['en-TZ','English (Tanzania)'],['sw-TZ','Kiswahili (Tanzania)'],['en-GB','English (UK)'],['en-US','English (US)']];loc.innerHTML=locales.map(([value,label])=>`<option value="${value}" ${value===Config.get('locale')?'selected':''}>${label}</option>`).join('');loc.disabled=!canSync;loc.onchange=()=>syncSharedConfig({locale:loc.value});}
    const df=$('#setDateFormat');if(df){df.innerHTML=Config.DATE_FORMATS.map(f=>`<option ${f===Config.get('dateFormat')?'selected':''}>${UI.escapeHtml(f)}</option>`).join('');df.disabled=!canSync;df.onchange=()=>syncSharedConfig({dateFormat:df.value});}
    const pp=$('#setPerPage');if(pp){pp.innerHTML=[10,20,25,50,100].map(n=>`<option ${n===Config.get('itemsPerPage')?'selected':''}>${n}</option>`).join('');pp.disabled=!canSync;pp.onchange=()=>syncSharedConfig({itemsPerPage:parseInt(pp.value,10)||10});}
    const dec=$('#setDecimals');if(dec){dec.checked=Config.get('showDecimals')!==false;dec.disabled=!canSync;dec.onchange=()=>syncSharedConfig({showDecimals:dec.checked});}

    // Business profile
    const cn=$('#setCompany');if(cn){cn.value=Config.get('companyName')||'Guled Credit Management';cn.onchange=()=>{const companyName=Data.sanitizeText(cn.value)||'Guled Credit Management';Auth.saveSettings({companyName}).then(()=>{Config.set('companyName',companyName);applyTheme();render();}).catch(error=>UI.toast(error.message,'error'));};}
    const tg=$('#setTagline'),phone=$('#setCompanyPhone'),email=$('#setCompanyEmail'),address=$('#setCompanyAddress');
    if(tg)tg.value=Config.get('companyTagline')||'';if(phone)phone.value=Config.get('companyPhone')||'';if(email)email.value=Config.get('companyEmail')||'';if(address)address.value=Config.get('companyAddress')||'';
    const saveCompanyProfile=()=>{const companyProfile={tagline:Data.sanitizeText(tg?.value),phone:Data.sanitizeText(phone?.value),email:Data.sanitizeText(email?.value),address:Data.sanitizeText(address?.value)};Auth.saveSettings({companyName:Config.get('companyName')||'Guled Credit Management',companyProfile}).catch(error=>UI.toast(error.message,'error'));};
    [tg,phone,email,address].forEach(input=>{if(input)input.onchange=saveCompanyProfile;});
    const tm=$('#setTerms');if(tm){tm.value=Config.get('termsDays');tm.disabled=!canSync;tm.onchange=()=>syncSharedConfig({termsDays:parseInt(tm.value)||0});}

    // Server-side access policies for edit age and report history.
    const policyBox=$('#rolePolicySettings');
    if(policyBox){policyBox.hidden=!Auth.can('admin');if(!policyBox.hidden){
      const rules=Auth.policies(),labels={super_admin:'Super Admin',admin:'Admin',supervisor:'Supervisor',deliveryman:'Delivery Man',salesman:'DSR Salesman',customer:'Customer'};
      const pageLabels={dashboard:'Dashboard',receivables:'Receivables',customers:'Customers',salesmen:'Salesmen',deliverymen:'Delivery men',aging:'Aging analysis',payments:'Payments',statements:'Statements',audit:'Audit log',users:'User management',settings:'Settings'};
      const draft=JSON.parse(JSON.stringify(rules));
      const optionsFor=(value,items)=>items.map(([v,l])=>`<option value="${v}" ${String(value)===String(v)?'selected':''}>${l}</option>`).join('');
      const policyActor=Auth.currentUser();
      const table=$('#rolePolicyTable');if(table)table.innerHTML=`<table><thead><tr><th>Role</th><th>Pages</th><th>Can edit receivables</th><th>Edit window</th><th>Report history</th><th>Customer statements</th></tr></thead><tbody>${Object.keys(labels).map(role=>{const p=rules[role]||{editEnabled:false,editWindowDays:0,reportRangeDays:0,customerStatements:false,pages:[]},locked=policyActor?.role!=='super_admin'&&['super_admin','admin'].includes(role),disabled=locked?'disabled':'',csLocked=role==='super_admin'?'disabled':disabled;return `<tr><td>${labels[role]}</td><td><button type="button" class="btn-outline btn-sm" data-pages-role="${role}" ${disabled}>Configure (${(p.pages||[]).length})</button></td><td><select data-policy="${role}" data-field="editEnabled" ${disabled}>${optionsFor(p.editEnabled?1:0,[[1,'Allowed'],[0,'Blocked']])}</select></td><td><select data-policy="${role}" data-field="editWindowDays" ${disabled}>${optionsFor(p.editWindowDays,[[0,'Unlimited'],[1,'1 day'],[3,'3 days'],[7,'7 days'],[14,'14 days'],[30,'30 days'],[60,'60 days'],[90,'90 days'],[180,'180 days'],[365,'365 days']])}</select></td><td><select data-policy="${role}" data-field="reportRangeDays" ${disabled}>${optionsFor(p.reportRangeDays,[[0,'Full history'],[7,'Last 7 days'],[30,'Last 30 days'],[90,'Last 3 months'],[180,'Last 6 months'],[365,'Last year']])}</select></td><td><select data-policy="${role}" data-field="customerStatements" ${csLocked}>${optionsFor(p.customerStatements!==false?1:0,[[1,'Allowed'],[0,'Blocked']])}</select></td></tr>`;}).join('')}</tbody></table>`;
      $$('[data-pages-role]').filter(button=>!button.disabled).forEach(button=>button.onclick=()=>{const role=button.dataset.pagesRole,currentPages=draft[role]?.pages||[];const body=`<p class="hint">Choose which pages appear for the ${labels[role]} role. Server role and record permissions still apply.</p><div class="page-access-picker">${Object.entries(pageLabels).map(([key,label])=>{const required=role==='super_admin'&&['settings','users'].includes(key);return `<label class="team-check"><input type="checkbox" data-role-page="${key}" ${currentPages.includes(key)?'checked':''} ${required?'disabled':''}><span>${label}${required?' · required':''}</span></label>`;}).join('')}</div>`;UI.openModal(`Pages for ${labels[role]}`,body,()=>{draft[role]=draft[role]||{};draft[role].pages=$$('#modalBody [data-role-page]').filter(x=>x.checked||x.disabled).map(x=>x.dataset.rolePage);button.textContent=`Configure (${draft[role].pages.length})`;return true;},undefined,'Save Pages');});
      const save=$('#saveRolePolicies');if(save)save.onclick=()=>{const next=JSON.parse(JSON.stringify(draft));$$('#rolePolicyTable [data-policy]').forEach(input=>{const role=input.dataset.policy,field=input.dataset.field;next[role]=next[role]||{};next[role][field]=field==='editEnabled'||field==='customerStatements'?input.value==='1':parseInt(input.value,10);});Auth.saveSettings({companyName:Config.get('companyName')||'Guled Credit Management',rolePolicies:next}).then(async()=>{const status=$('#rolePolicyStatus');if(status)status.textContent='Saved and applied.';await Auth.checkSession();UI.toast('Role policies saved','success');}).catch(error=>UI.toast(error.message,'error'));};
    }}

    // Option lists
    renderOptionLists(canSync);

    // Data management
    const b1=$('#dataBackup');if(b1)b1.onclick=async()=>{try{const backup=await Auth.downloadBackup();download('guled_credit_management_backup_'+Data.today()+'.json',JSON.stringify(backup,null,2),'application/json');UI.toast('Backup downloaded','success');}catch(error){UI.toast(error.message,'error');}};
    const r1=$('#dataRestore');const rf=$('#dataRestoreFile');
    if(r1&&rf){r1.onclick=()=>rf.click();rf.onchange=e=>{const f=e.target.files[0];if(!f)return;const rd=new FileReader();rd.onload=ev=>{try{const obj=JSON.parse(ev.target.result);UX.confirmModal('Restore this backup?','Restoring replaces the included business record lists. A copy of current business records will download first. User accounts and supervisor teams are managed separately.',()=>{(async()=>{try{const current=await Auth.downloadBackup();download('gcm_before_restore_'+Data.today()+'.json',JSON.stringify(current,null,2),'application/json');const result=await Auth.restoreBackup(obj);await Data.refreshServerData();UI.toast('Restored '+result.count+' records','success');render();}catch(error){UI.toast(error.message,'error');}})();},{confirmLabel:'Back up & restore',danger:false});}catch(err){UI.toast('Invalid JSON: '+err.message,'error');}};rd.readAsText(f);rf.value='';};}
    const ex=$('#dataExportAll');if(ex)ex.onclick=()=>{['rcv','cust','sales','deli','assign','pay','audit'].forEach(k=>{const csv=Data.exportCSV(KEYS[k]);if(csv)download('guled_'+k+'.csv',csv,'text/csv');});UI.toast('Exported all CSV files','success');};
    const tpl=$('#dataTemplate');if(tpl)tpl.onclick=downloadImportTemplate;
    const mst=$('#dataMasterTemplate');if(mst)mst.onclick=downloadMasterTemplate;
    const impX=$('#dataImportExcel');if(impX)impX.onclick=()=>{const f=$('#rcvImportXlsx');if(f){f.value='';f.click();}};
    const demo=$('#dataDemo');if(demo)demo.onclick=()=>UX.confirmModal('Load demo data?','This clears all business records (customers, routes, invoices, payments, shortages) and loads a demo dataset: 15 customers, 4 DSRs, 3 routes and 15 invoices with collections, returns, shortages and delivery events. User accounts stay.',()=>{(async()=>{
      try{
        const current=await Auth.downloadBackup();download('gcm_before_demo_'+Data.today()+'.json',JSON.stringify(current,null,2),'application/json');
        const report=await Auth.request('/api/seed-demo',{method:'POST',body:'{}'});
        await Data.refreshServerData();
        UI.toast(`Demo loaded: ${report.totals?.created||0} records`,'success');
        render();
      }catch(error){UI.toast(error.message,'error');}
    })();},{confirmLabel:'Back up & load demo'});
    const cl=$('#dataClear');if(cl)cl.onclick=()=>UX.confirmModal('Clear All Business Records','This permanently deletes receivables, customers, routes, assignments and payment history. User logins remain. A copy of current business records will download first.',()=>{(async()=>{try{const current=await Auth.downloadBackup();download('gcm_before_clear_'+Data.today()+'.json',JSON.stringify(current,null,2),'application/json');await Auth.clearData();await Data.refreshServerData();UI.toast('Business records cleared','success');render();}catch(error){UI.toast(error.message,'error');}})();},{confirmLabel:'Back up & clear'});

    // System stats
    const a=Data.aggregate();
    const sys=$('#sysDataStats');
    if(sys)sys.innerHTML=`<div class="stat-grid"><div><b>${a.counts.rcv}</b><span>Receivables</span></div><div><b>${a.counts.cust}</b><span>Customers</span></div><div><b>${a.counts.sales}</b><span>Salesmen</span></div><div><b>${a.counts.deli}</b><span>Delivery Men</span></div><div><b>${a.counts.pay}</b><span>Payments</span></div></div>`;
    const health=customerHealth(),healthBox=$('#settingsDataHealth');
    if(healthBox)healthBox.innerHTML=`<div class="health-stats"><span><b>${health.missingNames}</b> unnamed customer rows</span><span><b>${health.brokenLinks}</b> missing customer links</span><span><b>${health.unassignedSalesmen}</b> receivables without a DSR</span><span><b>${health.duplicateSuggestions}</b> spelling suggestions</span></div><div class="desc storage-note">Server database connected. Data shown here is limited to your account role.</div>`;
  };

  const renderOptionLists=(canSync)=>{
    const wrap=$('#optionLists');if(!wrap)return;
    const defs=[{key:'paymentMethods',label:'Payment Methods'},{key:'customerGroups',label:'Customer Groups'},{key:'vehicleTypes',label:'Vehicle Types'},{key:'regions',label:'Regions'},{key:'shortageReasons',label:'Shortage Reasons'},{key:'agingBuckets',label:'Aging Buckets (days)',numeric:true}];
    wrap.innerHTML=defs.map(d=>{
      const values=Config.getList(d.key);
      const chips=values.map(v=>`<span class="chip">${UI.escapeHtml(String(v))}${canSync?`<button class="chip-x" data-key="${d.key}" data-val="${UI.escapeHtml(String(v))}">&times;</button>`:''}</span>`).join('');
      return `<div class="settings-row col"><div class="ol-label">${d.label}</div><div class="chips">${chips}${canSync?`<span class="chip-add"><input type="${d.numeric?'number':'text'}" ${d.numeric?'min="1" max="365"':''} placeholder="${d.numeric?'Days…':'Add new…'}" data-add="${d.key}" data-numeric="${d.numeric?'1':''}"><button class="chip-add-btn" data-key="${d.key}" data-numeric="${d.numeric?'1':''}">+</button></span>`:''}</div></div>`;
    }).join('');
    const addValue=(key,raw,numeric)=>{
      if(numeric){
        const days=parseInt(raw,10);
        if(!Number.isFinite(days)||days<1||days>365){UI.toast('Aging buckets are day counts from 1 to 365.','error');return;}
        const list=Config.getList(key).map(x=>parseInt(x,10)||0);
        if(list.includes(days)){UI.toast(days+' days is already a bucket.','info');return;}
        syncSharedConfig({[key]:[...list,days].sort((a,b)=>a-b)});
      }else{
        const text=Data.sanitizeText(raw);
        if(!text)return;
        syncSharedConfig({[key]:Config.addToList(key,text)});
      }
    };
    if(canSync){
      $$('.chip-x',wrap).forEach(b=>b.onclick=()=>{
        const key=b.dataset.key;
        if(key==='agingBuckets')syncSharedConfig({[key]:Config.getList(key).map(x=>parseInt(x,10)||0).filter(x=>String(x)!==b.dataset.val)});
        else syncSharedConfig({[key]:Config.removeFromList(key,b.dataset.val)});
      });
      $$('.chip-add-btn',wrap).forEach(b=>b.onclick=()=>{const inp=b.previousElementSibling;if(inp.value.trim()||inp.value!=='')addValue(b.dataset.key,inp.value,b.dataset.numeric==='1');});
      $$('input[data-add]',wrap).forEach(inp=>inp.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(inp.value.trim()){addValue(inp.dataset.add,inp.value,inp.dataset.numeric==='1');}}}));
    }
  };

  const download=(name,content,type)=>{
    const blob=new Blob([content],{type:type||'text/plain'});const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const excelEscape=value=>String(value==null?'':value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  // ---------- Real .xlsx writer (OOXML zip, no libraries) ----------
  const CRC_TABLE=(()=>{
    const table=new Uint32Array(256);
    for(let n=0;n<256;n++){
      let c=n;
      for(let k=0;k<8;k++)c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);
      table[n]=c>>>0;
    }
    return table;
  })();
  const crc32=bytes=>{
    let crc=0xFFFFFFFF;
    for(let i=0;i<bytes.length;i++)crc=CRC_TABLE[(crc^bytes[i])&0xFF]^(crc>>>8);
    return (crc^0xFFFFFFFF)>>>0;
  };
  const utf8=value=>new TextEncoder().encode(value);
  const zipStore=files=>{
    const chunks=[];const central=[];let offset=0;
    const u16=n=>[n&0xFF,(n>>>8)&0xFF];
    const u32=n=>[n&0xFF,(n>>>8)&0xFF,(n>>>16)&0xFF,(n>>>24)&0xFF];
    files.forEach(file=>{
      const name=utf8(file.name);const data=file.data;const crc=crc32(data);
      const local=[0x50,0x4B,0x03,0x04,...u16(20),...u16(0x0800),...u16(0),...u16(0),...u16(0),...u32(crc),...u32(data.length),...u32(data.length),...u16(name.length),...u16(0)];
      chunks.push(new Uint8Array(local),name,data);
      central.push({name,crc,size:data.length,offset});
      offset+=local.length+name.length+data.length;
    });
    const centralStart=offset;let centralSize=0;
    central.forEach(entry=>{
      const header=[0x50,0x4B,0x01,0x02,...u16(20),...u16(20),...u16(0x0800),...u16(0),...u16(0),...u16(0),...u32(entry.crc),...u32(entry.size),...u32(entry.size),...u16(entry.name.length),...u16(0),...u16(0),...u16(0),...u16(0),...u32(0),...u32(entry.offset)];
      chunks.push(new Uint8Array(header),entry.name);
      centralSize+=header.length+entry.name.length;
    });
    chunks.push(new Uint8Array([0x50,0x4B,0x05,0x06,...u16(0),...u16(0),...u16(central.length),...u16(central.length),...u32(centralSize),...u32(centralStart),...u16(0)]));
    const total=chunks.reduce((sum,chunk)=>sum+chunk.length,0);
    const out=new Uint8Array(total);let pos=0;
    chunks.forEach(chunk=>{out.set(chunk,pos);pos+=chunk.length;});
    return out;
  };
  const columnLetter=index=>{
    let value=index+1,letters='';
    while(value>0){const rem=(value-1)%26;letters=String.fromCharCode(65+rem)+letters;value=Math.floor((value-1)/26);}
    return letters;
  };
  const buildXlsx=({title,company,columns,rows,accent,moneyKeys,numberKeys})=>{
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    title=T(title);
    const accentHex=String(accent||'#2563eb').replace('#','').toUpperCase();
    const lastCol=columnLetter(columns.length-1);
    const money=new Set(moneyKeys||[]),numbers=new Set(numberKeys||[]);
    const cell=(ref,style,value)=>{
      if(value==null||value==='')return `<c r="${ref}" s="${style}"/>`;
      return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${excelEscape(value)}</t></is></c>`;
    };
    const numCell=(ref,style,value)=>`<c r="${ref}" s="${style}"><v>${Number(value||0)}</v></c>`;
    const widths=columns.map(([key,label])=>{
      let longest=String(label).length;
      rows.slice(0,400).forEach(row=>{const length=String(row[key]==null?'':row[key]).length;if(length>longest)longest=length;});
      return Math.min(46,Math.max(10,longest+2));
    });
    const headerCells=columns.map(([,label],i)=>cell(columnLetter(i)+'3','1',T(label))).join('');
    const bodyRows=rows.map((row,rowIndex)=>{
      const rowNumber=rowIndex+4;
      const zebra=(rowIndex%2)===1;
      const cells=columns.map(([key],colIndex)=>{
        const ref=columnLetter(colIndex)+rowNumber;
        const value=row[key];
        if(money.has(key)||numbers.has(key))return numCell(ref,'3',Number(value||0));
        return cell(ref,zebra?'2':'0',value==null?'':value);
      }).join('');
      return `<row r="${rowNumber}"${zebra?' s="0" customFormat="0"':''}>${cells}</row>`;
    }).join('');
    const sheet=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((width,i)=>`<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('')}</cols>
<sheetData>
<row r="1" ht="24" customHeight="1">${cell('A1','4',`${company} — ${title}`)}</row>
<row r="2">${cell('A2','5',`${T('Exported')} ${new Date().toLocaleString()} · ${rows.length} ${T(rows.length===1?'row':'rows')}`)}</row>
<row r="3" ht="20" customHeight="1">${headerCells}</row>
${bodyRows}
</sheetData>
<autoFilter ref="A3:${lastCol}${Math.max(3,rows.length+3)}"/>
<printOptions horizontalCentered="0"/>
<pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.2" footer="0.2"/>
<pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>&amp;L${excelEscape(company)}&amp;C&amp;P of &amp;N&amp;R${excelEscape(title)}</oddFooter></headerFooter>
<mergeCells count="1"><mergeCell ref="A1:${lastCol}1"/></mergeCells>
</worksheet>`;
    const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="4">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><color rgb="FF${accentHex}"/><name val="Calibri"/></font>
<font><sz val="9"/><color rgb="FF64748B"/><name val="Calibri"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF${accentHex}"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF4F6FB"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFD9DEE7"/></left><right style="thin"><color rgb="FFD9DEE7"/></right><top style="thin"><color rgb="FFD9DEE7"/></top><bottom style="thin"><color rgb="FFD9DEE7"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="0"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
    const workbook=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${excelEscape(title).replace(/[\\\/\?\*\[\]:]/g,' ').slice(0,31)||'Sheet1'}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
    const contentTypes=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;
    const rootRels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
    const workbookRels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
    return zipStore([
      {name:'[Content_Types].xml',data:utf8(contentTypes)},
      {name:'_rels/.rels',data:utf8(rootRels)},
      {name:'xl/workbook.xml',data:utf8(workbook)},
      {name:'xl/_rels/workbook.xml.rels',data:utf8(workbookRels)},
      {name:'xl/styles.xml',data:utf8(styles)},
      {name:'xl/worksheets/sheet1.xml',data:utf8(sheet)}
    ]);
  };
  const downloadExcel=(baseName,title,columns,rows,opts={})=>{
    try{
      const bytes=buildXlsx({
        title,
        company:Config.get('companyName')||'Guled Credit Management',
        columns,
        rows,
        accent:Config.get('accent')||'#2563eb',
        moneyKeys:opts.moneyKeys||[],
        numberKeys:opts.numbers||[]
      });
      const blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download=baseName+'.xlsx';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1500);
    }catch(error){
      UI.toast('Could not build the Excel file: '+error.message,'error');
    }
  };
  const exportChooser=(title,baseName,columns,rows,opts={})=>{
    if(!rows.length){UI.toast('Nothing to export yet.','info');return;}
    const body=`<div class="export-choices">
      <button type="button" class="export-choice" id="expExcel"><span class="export-ico">XLS</span><strong>Excel spreadsheet</strong><span>Styled .xls — accent headers, zebra rows, real number formats, fits A4 print with page numbers.</span></button>
      <button type="button" class="export-choice" id="expPdf"><span class="export-ico">PDF</span><strong>PDF document</strong><span>Opens the in-app preview — then Print or Save as PDF to your device.</span></button>
    </div><p class="hint">${rows.length} row${rows.length===1?'':'s'} ready${opts.note?' · '+opts.note:''}.</p>`;
    UI.openModal('Export — '+title,body,()=>true,'Close','',{hideSave:true});
    const excel=$('#expExcel'),pdf=$('#expPdf');
    if(excel)excel.onclick=()=>{UI.closeModal();downloadExcel(baseName,title,columns,rows,opts);UI.toast('Excel file saved to your device','success');};
    if(pdf)pdf.onclick=()=>{UI.closeModal();UX.printTable(title,columns,rows,opts);};
  };

  const openGlobalSearch=(prefill='')=>{
    const currentModal=$('#modal');
    if(currentModal?.open){
      const existingSearch=$('#globalSearchInput');
      if(existingSearch){
        if(typeof prefill==='string'&&prefill&&existingSearch.value!==prefill){existingSearch.value=prefill;existingSearch.dispatchEvent(new Event('input'));}
        existingSearch.focus();return;
      }
      return;
    }
    const body='<div class="global-search"><div class="search-box"><input id="globalSearchInput" type="search" placeholder="Customer, invoice, phone, DSR…" autocomplete="off"></div><div id="globalSearchResults" class="global-search-results"><div class="search-empty">Start typing to search customers, receivables and routes.</div></div></div>';
    UI.openModal('Search all records',body,()=>true,'Close','Open',{hideSave:true});
    window.__paletteOpen=true;
    const input=$('#globalSearchInput'),results=$('#globalSearchResults');if(!input||!results)return;
    const findResults=()=>{
      const q=input.value.trim().toLowerCase();
      if(q.length<2){results.innerHTML='<div class="search-empty">Type at least 2 characters to search.</div>';return;}
      const customers=Data.list(KEYS.cust),sales=Data.list(KEYS.sales),deliveries=Data.list(KEYS.deli),receivables=Data.list(KEYS.rcv);
      const rows=[];
      customers.forEach(c=>{if(`${c.name} ${(c.aliases||[]).join(' ')} ${c.phone||''} ${c.email||''} ${c.city||''}`.toLowerCase().includes(q))rows.push({kind:'customer',id:c.id,title:c.name,detail:[c.phone,c.city].filter(Boolean).join(' · ')||'Customer'});});
      receivables.forEach(r=>{const c=customers.find(x=>x.id===r.customerId),s=sales.find(x=>x.id===r.salesmanId);if(`${r.invoice} ${r.reference||''} ${r.notes||''} ${c?.name||''} ${(c?.aliases||[]).join(' ')} ${s?.name||''}`.toLowerCase().includes(q))rows.push({kind:'receivable',id:r.id,title:r.invoice,detail:`${c?.name||'Unknown Customer'} · ${UI.formatMoney(r.balance)} due`});});
      sales.forEach(s=>{if(`${s.name} ${s.phone||''} ${s.region||''}`.toLowerCase().includes(q))rows.push({kind:'salesman',id:s.id,title:s.name,detail:'Salesman'});});
      deliveries.forEach(d=>{if(`${d.name} ${d.phone||''} ${d.zone||''}`.toLowerCase().includes(q))rows.push({kind:'delivery',id:d.id,title:d.name,detail:'Delivery man'});});
      (Data.list(KEYS.short)||[]).forEach(sh=>{if(`${sh.workerName||''} ${sh.invoice||''} ${sh.notes||''} ${sh.status||''}`.toLowerCase().includes(q))rows.push({kind:'shortage',id:sh.id,title:(sh.workerName||'Worker')+' — '+UI.formatMoney(sh.amount),detail:'Shortage · '+(sh.invoice||'company float')+' · '+(sh.status||'open')});});
      const shown=rows.slice(0,12);
      results.innerHTML=shown.length?shown.map(r=>`<button class="search-result" data-search-kind="${r.kind}" data-search-id="${r.id}"><span class="search-result-type">${r.kind==='receivable'?'INV':r.kind==='delivery'?'ROUTE':r.kind==='shortage'?'SHORT':r.kind.toUpperCase()}</span><span class="search-result-copy"><strong>${UI.escapeHtml(r.title)}</strong><small>${UI.escapeHtml(r.detail)}</small></span><span class="search-arrow">↗</span></button>`).join(''):'<div class="search-empty">No matching records.</div>';
      $$('.search-result',results).forEach(button=>button.onclick=()=>{
        const kind=button.dataset.searchKind,id=button.dataset.searchId;
        UI.closeModal();
        if(kind==='shortage'){go('payments');return;}
        if(kind==='receivable'){const record=findById(KEYS.rcv,id);go('receivables');if(record){if(Auth.can('editReceivable'))openReceivableForm(id);else viewReceivable(id);}return;}
        const entity=kind==='customer'?findById(KEYS.cust,id):kind==='salesman'?findById(KEYS.sales,id):findById(KEYS.deli,id);
        const page=kind==='customer'?'customers':kind==='salesman'?'salesmen':'deliverymen';
        go(page);
        const field=kind==='customer'?'#custSearch':kind==='salesman'?'#salesSearch':'#deliSearch';
        if(entity){$(field).value=entity.name;if(kind==='customer')state.customerFilter='all';if(kind==='customer')renderCustomers();else if(kind==='salesman')renderSalesmen();else renderDeliveryMen();}
      });
    };
    input.oninput=UX.debounce(findResults,100);
    const seed=typeof prefill==='string'&&prefill?prefill:($('#globalSearchBar')?.value||'');
    if(seed){input.value=seed;findResults();}
    input.addEventListener('keydown',event=>{if(event.key==='Enter'){const first=results.querySelector('.search-result');if(first)first.click();}});
    requestAnimationFrame(()=>input.focus());
  };

  // ---------------- Import ----------------
  const importReceivables=(text)=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can import receivables.','warn');return;}
    const res=Data.importCSV(text);
    if(!res.ok){UI.toast(res.error||'Import failed','error');return;}
    const findOrCreate=(key,name,extra)=>{
      if(!name)return '';
      let item=Data.list(key).find(x=>x.name.toLowerCase()===name.toLowerCase()||(x.aliases||[]).some(alias=>String(alias).toLowerCase()===name.toLowerCase()));
      if(item)return item.id;
      const base={id:Data.uid(),name,phone:'',active:true,created:Data.today()};
      item=Data.upsert(key,{...base,...(extra||{})});
      return item.id;
    };
    let imported=0,skipped=0;
    res.rows.forEach(row=>{
      const get=(...keys)=>{for(const k of keys){if(row[k]!=null&&row[k]!=='')return row[k];}return '';};
      const customerText=Data.cleanName(get('Customer','customer','Name','name','JINA LA MTEJA'));
      const cName=missingCustomerName(customerText)?'':customerText;
      const sName=Data.sanitizeName(get('Salesman','salesman','DSR NAME','DSR'));
      const dName=Data.sanitizeName(get('Delivery Man','deliveryManId','DELIVERY NAME','Delivery'));
      if(!cName||!sName||!dName){skipped++;return;}
      const existingSales=Data.list(KEYS.sales).find(x=>x.name.toLowerCase()===sName.toLowerCase());
      const existingDelivery=Data.list(KEYS.deli).find(x=>x.name.toLowerCase()===dName.toLowerCase());
      if(!existingSales||!existingDelivery||!Data.list(KEYS.assign).some(a=>a.salesmanId===existingSales.id&&a.deliveryManId===existingDelivery.id)){skipped++;return;}
      const amt=Data.num(get('Amount','amount','Amount Owed','amount owed','DENI','Debt'));
      const paid=Data.num(get('Paid','paid','MALIPO'));
      const sourceBalance=get('Balance','balance','BALANCE');
      if(!amt&&!paid&&!Data.num(sourceBalance)){skipped++;return;}
      const customerId=findOrCreate(KEYS.cust,cName,{group:'Retail',creditLimit:0,termsDays:30,owes:0,status:'active',email:'',address:'',city:''});
      const salesmanId=existingSales.id;
      const deliveryManId=existingDelivery.id;
      const due=get('Due Date','dueDate');
      const sourceDate=get('Source Date','sourceDate','TAREHE');
      const created=get('Date','Created','Opening Date','created')||Data.today();
      const rec=Data.normalizeRecord({id:Data.uid(),invoice:get('Invoice','invoice'),customerId,salesmanId,deliveryManId,amount:amt,paid,balance:sourceBalance!==''?Data.num(sourceBalance):amt-paid,dueDate:due,sourceDate,created,reference:get('Reference','reference'),notes:get('Notes','notes'),isOpeningBalance:/^(true|1|yes)$/i.test(get('Opening Balance','openingBalance'))},Data.today());
      Data.upsert(KEYS.rcv,rec);imported++;
    });
    Data.audit('import','receivables',String(imported),'Imported '+imported+' rows from CSV');
    UI.toast('Imported '+imported+' receivables'+(skipped?' · skipped '+skipped+' unnamed or unassigned rows':''),skipped?'warn':'success');render();
  };

  const downloadImportTemplate=()=>{
    const a=document.createElement('a');
    a.href='assets/guled_initial_data_template.xlsx';a.download='guled_initial_data_template.xlsx';
    document.body.appendChild(a);a.click();a.remove();
    UI.toast('Template downloaded. Fill the five data sheets, keep the grey headers.','success');
  };

  const downloadMasterTemplate=()=>{
    const a=document.createElement('a');
    a.href='assets/guled_master_data_template.xlsx';a.download='guled_master_data_template.xlsx';
    document.body.appendChild(a);a.click();a.remove();
    UI.toast('Master data template downloaded. Routes, DSRs and supervisors included.','success');
  };

  const downloadErpTemplate=()=>{
    const a=document.createElement('a');
    a.href='assets/guled_erp_format_template.xlsx';a.download='guled_erp_format_template.xlsx';
    document.body.appendChild(a);a.click();a.remove();
    UI.toast('ERP format template downloaded. Same columns as your ERP export.','success');
  };

  // ---------------- Debt workbook (CREDITS Google Sheet) ----------------
  const showDebtReport=report=>{
    const fmt=v=>UI.formatMoney(v||0);
    const sheetRows=(report.sheets||[]).map(sh=>({
      sheet:sh.sheet,delivery:sh.delivery+(sh.deliveryNote?` (${sh.deliveryNote})`:''),
      blocks:(sh.blocks||[]).map(b=>`${b.dsr}: ${b.rows} rows · owes ${fmt(b.balance)}${b.jumlaBalance!=null&&Math.abs((b.jumlaBalance||0)-b.balance)>1?' · reconciled':''}`).join('<br>')||'no blocks'
    }));
    const recs=(report.reconciliations||[]).slice(0,12).map(r=>`<div class="skip-row"><span>${UI.escapeHtml(r.sheet)} · ${UI.escapeHtml(r.dsr)}</span><small>rows summed ${fmt(r.rowsSum)} vs JUMLA ${fmt(r.jumla)} — added ${fmt(r.adjustment)} so the DSR total matches the sheet</small></div>`).join('');
    const accounts=(report.accounts||[]).map(a=>`<tr><td>${UI.escapeHtml(a.username)}</td><td>${UI.escapeHtml(a.password)}</td><td>${UI.escapeHtml(a.role)}</td><td>${UI.escapeHtml(a.name)}</td><td class="muted">${UI.escapeHtml(a.team||'')}</td></tr>`).join('');
    const body=`<div class="import-report">
      <div class="import-report-totals"><div class="ir-chip success"><b>${report.receivables||0}</b><span>opening balances</span></div>
      <div class="ir-chip"><b>${report.customersCreated||0}</b><span>new customers (flagged)</span></div>
      <div class="ir-chip info"><b>${report.customersMatched||0}</b><span>matched existing</span></div></div>
      ${report.deliveryRenamed?.length?`<div class="erp-auto"><strong>Delivery men matched &amp; renamed</strong><span>${report.deliveryRenamed.map(UI.escapeHtml).join(' · ')}</span></div>`:''}
      ${report.deliveryCreated?.length?`<div class="erp-auto"><strong>New delivery men (flagged)</strong><span>${report.deliveryCreated.map(UI.escapeHtml).join(' · ')}</span></div>`:''}
      ${report.dsrsCreated?.length?`<div class="erp-auto"><strong>New DSRs (flagged)</strong><span>${report.dsrsCreated.map(UI.escapeHtml).join(' · ')}</span></div>`:''}
      ${sheetRows.length?`<div class="table-wrap"><table><thead><tr><th>Sheet</th><th>Delivery man</th><th>DSR blocks (owes = reconciled to JUMLA)</th></tr></thead><tbody>${sheetRows.map(r=>`<tr><td>${UI.escapeHtml(r.sheet)}</td><td>${UI.escapeHtml(r.delivery)}</td><td><small>${r.blocks}</small></td></tr>`).join('')}</tbody></table></div>`:''}
      ${recs?`<div class="import-skips"><strong>JUMLA reconciliations</strong>${recs}</div>`:''}
      ${accounts?`<div class="table-wrap"><table><thead><tr><th>Username</th><th>Temp password</th><th>Role</th><th>Name</th><th>Scope</th></tr></thead><tbody>${accounts}</tbody></table></div><p class="hint">Every account must choose a new password at first sign-in. Supervisor team splits are provisional — reassign them in User Management.</p>`:''}
    </div>`;
    UI.openModal('Debt workbook imported',body,()=>true,'Close','',{hideSave:true});
  };

  const openDebtImport=()=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can import the debt workbook.','warn');return;}
    const body=`<div class="form-group"><label>Google Sheet link</label><input type="url" id="debtUrl" placeholder="https://docs.google.com/spreadsheets/d/…/htmlview" value="https://docs.google.com/spreadsheets/d/11zenlh9a_KAfUEdesgWa93c7xSe9yJM4tNXm0oWpRYI/htmlview"></div>
    <p class="hint">Imports every sheet exactly as-is: each row becomes a customer (matched by name when possible, otherwise created and flagged), holding its opening balance under the sheet's DSR and delivery man. Each DSR's total is reconciled to the sheet's JUMLA. Accounts are created for all delivery men and DSRs, plus the supervisors and sales manager.</p>`;
    UI.openModal('Import debt workbook',body,async()=>{
      const url=($('#debtUrl').value||'').trim();
      if(!url){UI.toast('Paste the Google Sheet link first.','error');return false;}
      UX.loading(true,'Importing the debt workbook…');
      try{
        const report=await Auth.request('/api/import-debtors',{method:'POST',body:JSON.stringify({url})});
        await Data.refreshServerData();
        UX.loading(false);
        showDebtReport(report);
        render();
      }catch(error){UX.loading(false);UI.toast(error.message,'error');}
      return false;
    },undefined,'Import');
  };

  // ---------------- ERP bulk import ----------------
  const showErpReport=report=>{
    const chips=`<div class="import-report-totals"><div class="ir-chip success"><b>${report.created||0}</b><span>created</span></div><div class="ir-chip info"><b>${report.updated||0}</b><span>updated</span></div>${report.skipped?`<div class="ir-chip danger"><b>${report.skipped}</b><span>skipped</span></div>`:''}<div class="ir-chip"><b>${report.rows||0}</b><span>rows</span></div></div>`;
    const autos=[];
    if(report.businessTypesAdded?.length)autos.push(`<div class="erp-auto"><strong>Business type${report.businessTypesAdded.length===1?'':'s'} added to your option lists</strong><span>${report.businessTypesAdded.map(UI.escapeHtml).join(' · ')} — reusable in Settings and on customer forms.</span></div>`);
    if(report.routesCreated?.length)autos.push(`<div class="erp-auto"><strong>${report.routesCreated.length} route${report.routesCreated.length===1?'':'s'} auto-created</strong><span>${report.routesCreated.slice(0,8).map(UI.escapeHtml).join(' · ')}${report.routesCreated.length>8?' +'+(report.routesCreated.length-8)+' more':''}</span></div>`);
    if(report.unlinkedRoutes?.length){
      const shown=report.unlinkedRoutes.slice(0,10).map(r=>`${UI.escapeHtml(r.name)}${r.customers?` (${r.customers})`:''}`).join(' · ');
      autos.push(`<div class="erp-auto"><strong>${report.unlinkedRouteCount} route${report.unlinkedRouteCount===1?'':'s'} still need${report.unlinkedRouteCount===1?'s':''} a delivery man</strong><span>${shown}${report.unlinkedRoutes.length>10?' +'+(report.unlinkedRoutes.length-10)+' more':''}</span><small>Your ERP sheet links customers to routes, not to drivers. Go to Delivery Men → “Needs a driver” to set a driver for each route — afterwards, re-imports link new customers straight to that driver.</small></div>`);
    }
    if(report.dsrsCreated?.length)autos.push(`<div class="erp-auto"><strong>${report.dsrsCreated.length} DSR${report.dsrsCreated.length===1?'':'s'} auto-created</strong><span>${report.dsrsCreated.slice(0,8).map(UI.escapeHtml).join(' · ')}${report.dsrsCreated.length>8?' +'+(report.dsrsCreated.length-8)+' more':''}</span></div>`);
    if(report.assignmentsCreated)autos.push(`<div class="erp-auto"><strong>${report.assignmentsCreated} DSR-route link${report.assignmentsCreated===1?'':'s'} added</strong><span>Statements work right away for the new team members.</span></div>`);
    const flags=[];
    if(report.blocked)flags.push(`<div class="erp-auto"><strong>${report.blocked} blocked in ERP</strong><span>Imported as inactive customers.</span></div>`);
    if(report.withGeo)flags.push(`<div class="erp-auto"><strong>${report.withGeo} with GPS coordinates</strong><span>Each customer card links to Google Maps.</span></div>`);
    const warns=(report.warnings||[]).slice(0,5).map(w=>`<div class="skip-row"><span>Heads-up</span><small>${UI.escapeHtml(w)}</small></div>`).join('');
    const skips=(report.skippedList||[]).slice(0,20).map(s=>`<div class="skip-row"><span>${UI.escapeHtml(s.code||'row '+s.row)}</span><small>${UI.escapeHtml(s.reason)}</small></div>`).join('');
    const body=`<div class="import-report">${chips}
      ${autos.length?`<div class="erp-autos">${autos.join('')}</div>`:''}
      ${flags.length?`<div class="erp-autos">${flags.join('')}</div>`:''}
      ${(report.warnings||[]).length?`<div class="import-skips">${warns}${report.warnings.length>5?`<div class="hint">+ ${report.warnings.length-5} more notes.</div>`:''}</div>`:''}
      ${(report.skippedList||[]).length?`<div class="import-skips"><strong>Why rows were skipped</strong>${skips}${report.skippedList.length>20?`<div class="hint">+ ${report.skippedList.length-20} more skipped rows.</div>`:''}</div>`:''}
      ${report.updated?`<p class="hint">Existing customers were matched by ERP number. Blank cells never erase data that is already here.</p>`:''}
    </div>`;
    UI.openModal('ERP import report',body,()=>true,'Close','',{hideSave:true});
  };

  const runErpImport=async file=>{
    if(!Auth.can('manageCustomers')&&!Auth.can('manageRoutes')){UI.toast('Only an administrator can import ERP data.','warn');return;}
    if(file.size>25*1024*1024){UI.toast('The ERP sheet is larger than 25 MB. Split the export or remove unused columns.','error');return;}
    UX.loading(true,'Reading '+file.name+'…');
    try{
      const contentBase64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]||'');r.onerror=()=>reject(new Error('The file could not be read. Save it again and retry.'));r.readAsDataURL(file);});
      UX.loading(true,'Importing ERP customers…');
      const report=await Auth.request('/api/import-erp',{method:'POST',body:JSON.stringify({filename:file.name,contentBase64,autoRoutes:true,autoDsr:true})});
      await Data.refreshServerData();
      UX.loading(false);
      state.pages.customers=1;
      showErpReport(report);
      render();
    }catch(error){UX.loading(false);UI.toast(error.message,'error');}
  };

  const showImportReport=report=>{
    const totals=report.totals||{created:0,updated:0,skipped:0};
    const sheetRows=Object.entries(report.sheets||{}).filter(([,s])=>s.created||s.updated||s.skipped);
    const body=`<div class="import-report">
      <div class="import-report-totals"><div class="ir-chip success"><b>${totals.created}</b><span>created</span></div><div class="ir-chip info"><b>${totals.updated}</b><span>updated</span></div>${totals.skipped?`<div class="ir-chip danger"><b>${totals.skipped}</b><span>skipped</span></div>`:''}</div>
      ${sheetRows.length?`<div class="table-wrap"><table><thead><tr><th>Sheet</th><th>Created</th><th>Updated</th><th>Skipped</th></tr></thead><tbody>${sheetRows.map(([name,s])=>`<tr><td>${UI.escapeHtml(name)}</td><td>${s.created}</td><td>${s.updated}</td><td class="${s.skipped?'danger-text':''}">${s.skipped}</td></tr>`).join('')}</tbody></table></div>`:'<p class="hint">No data rows were found. Open the workbook, fill the sheets and keep the header rows.</p>'}
      ${(report.skipped||[]).length?`<div class="import-skips"><strong>Why rows were skipped</strong>${report.skipped.slice(0,20).map(s=>`<div class="skip-row"><span>${UI.escapeHtml(s.sheet)} · row ${s.row}</span><small>${UI.escapeHtml(s.reason)}</small></div>`).join('')}${report.skipped.length>20?`<div class="hint">+ ${report.skipped.length-20} more skipped rows.</div>`:''}</div>`:''}
    </div>`;
    UI.openModal('Import report',body,()=>true,'Close','',{hideSave:true});
  };

  const runExcelImport=async file=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can import starter data.','warn');return;}
    if(file.size>6*1024*1024){UI.toast('The workbook is larger than 6 MB. Remove unused sheets or split the data.','error');return;}
    UX.loading(true,'Reading '+file.name+'…');
    try{
      const contentBase64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]||'');r.onerror=()=>reject(new Error('The file could not be read. Try saving it again from Excel.'));r.readAsDataURL(file);});
      UX.loading(true,'Checking and importing rows…');
      const report=await Auth.request('/api/import',{method:'POST',body:JSON.stringify({filename:file.name,contentBase64})});
      await Data.refreshServerData();
      UX.loading(false);
      showImportReport(report);
      render();
    }catch(error){UX.loading(false);UI.toast(error.message,'error');}
  };

  const openImportDialog=()=>{
    if(!Auth.can('manageRoutes')){UI.toast('Only an administrator can import data.','warn');return;}
    const body=`<div class="import-options">
      <button type="button" class="import-option" id="importExcelOption"><span class="import-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h2v2H8zM8 17h2v2H8zM12 13h2v2h-2zM12 17h2v2h-2z"/></svg></span><span class="import-option-copy"><strong>Excel workbook (.xlsx)</strong><small>All starter data in one file.</small></span></button>
      <button type="button" class="import-option" id="importCsvOption"><span class="import-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span><span class="import-option-copy"><strong>Receivables CSV</strong><small>Add rows to existing salesmen, routes and customers.</small></span></button>
      <button type="button" class="import-option" id="importErpOption"><span class="import-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg></span><span class="import-option-copy"><strong>ERP customer sheet (.xlsx / .csv)</strong><small>Bulk import from your ERP export — SAP-style columns, auto-creates routes and DSRs.</small></span></button>
      <button type="button" class="import-option" id="importTemplateOption"><span class="import-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span><span class="import-option-copy"><strong>Download the Excel template</strong><small>Blank workbook with instructions.</small></span></button>
      <button type="button" class="import-option" id="importMasterOption"><span class="import-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7h-7m7 5h-7m7 5h-7M5 5l3 3-3 3"/><path d="M5 17h3v-3"/></svg></span><span class="import-option-copy"><strong>Download the Master Data template</strong><small>Customers with routes, DSRs, delivery men and supervisor logins.</small></span></button>
      <button type="button" class="import-option" id="importDebtOption"><span class="import-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M7 15h4"/></svg></span><span class="import-option-copy"><strong>Debt workbook (Google Sheet link)</strong><small>The CREDITS sheets: delivery men, DSR blocks, opening balances — imported as-is and flagged for later correction.</small></span></button>
      <button type="button" class="import-option" id="importErpTemplateOption"><span class="import-option-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg></span><span class="import-option-copy"><strong>Download the ERP format sample</strong><small>The exact column layout with an example row.</small></span></button>
    </div><p class="hint">Rows are validated; skipped rows show the reason. ERP rows are matched by customer number, so re-uploading updates instead of duplicating.</p>`;
    UI.openModal('Import data',body,()=>true,'Close','',{hideSave:true});
    const excelBtn=$('#importExcelOption');if(excelBtn)excelBtn.onclick=()=>{const f=$('#rcvImportXlsx');if(f){f.value='';f.click();}};
    const csvBtn=$('#importCsvOption');if(csvBtn)csvBtn.onclick=()=>{const f=$('#rcvImportFile');if(f){f.value='';f.click();}};
    const erpBtn=$('#importErpOption');if(erpBtn)erpBtn.onclick=()=>{UI.closeModal();const f=$('#erpImportFile');if(f){f.value='';f.click();}};
    const debtBtn=$('#importDebtOption');if(debtBtn)debtBtn.onclick=()=>{UI.closeModal();openDebtImport();};
    const tplBtn=$('#importTemplateOption');if(tplBtn)tplBtn.onclick=()=>{UI.closeModal();downloadImportTemplate();};
    const mstBtn=$('#importMasterOption');if(mstBtn)mstBtn.onclick=()=>{UI.closeModal();downloadMasterTemplate();};
    const erpTplBtn=$('#importErpTemplateOption');if(erpTplBtn)erpTplBtn.onclick=()=>{UI.closeModal();downloadErpTemplate();};
  };

  // ---------------- Bind ----------------
  const bind=()=>{
    if(bind.__bound)return;bind.__bound=true;
    $$('.nav-item').forEach(n=>n.onclick=e=>{e.preventDefault();go(n.dataset.view);UI.setSidebarOpen(false);});
    const menu=$('#menuBtn');if(menu)menu.onclick=()=>UI.setSidebarOpen(!$('#sidebar').classList.contains('open'));
    const ov=$('#overlay');if(ov)ov.onclick=()=>UI.setSidebarOpen(false);
    const tb=$('#themeBtn');if(tb)tb.onclick=()=>{const t=Config.get('theme');Config.set('theme',t==='light'?'dark':t==='dark'?'system':'light');applyTheme();UI.toast('Theme: '+Config.get('theme'));};
    const nt=$('#notifyBtn'),notifyWrap=$('#notifyWrap'),notifyMenu=$('#notifyMenu');
    if(nt){
      nt.onclick=event=>{event.stopPropagation();openNotifications();};
      if(notifyWrap){
        let notifyLeaveTimer=null;
        notifyWrap.addEventListener('mouseenter',()=>{if(window.matchMedia('(hover:hover)').matches){clearTimeout(notifyLeaveTimer);openNotifyMenu();}});
        notifyWrap.addEventListener('mouseleave',()=>{clearTimeout(notifyLeaveTimer);notifyLeaveTimer=setTimeout(closeNotifyMenu,280);});
      }
      const openAll=$('#nmOpenAll');if(openAll)openAll.onclick=()=>openNotifications();
      document.addEventListener('click',event=>{if(notifyWrap&&!notifyWrap.contains(event.target))closeNotifyMenu();});
      document.addEventListener('keydown',event=>{if(event.key==='Escape')closeNotifyMenu();});
    }
    setTimeout(()=>{try{refreshNotifyUsers();}catch(e){}},1400);
    window.setInterval(()=>{try{refreshNotifyUsers();renderNotifyBadge();}catch(e){}},90000);
    const nb=$('#navBack');if(nb)nb.onclick=()=>goBack();
    const nf=$('#navForward');if(nf)nf.onclick=()=>goForward();
    const nr=$('#navReload');if(nr)nr.onclick=()=>reloadApp();
    let lastPaletteClose=0;
    const paletteModal=$('#modal');
    if(paletteModal){
      paletteModal.addEventListener('close',()=>{
        const wasPalette=!!window.__paletteOpen;
        window.__paletteOpen=false;
        window.__paletteClosedAt=Date.now();
        if(!wasPalette)return;
        const gb=$('#globalSearchBar');
        if(gb)gb.value='';
        try{window.applyI18n&&window.applyI18n();}catch(e){}
      });
    }
    const gbar=$('#globalSearchBar');
    if(gbar){
      gbar.addEventListener('focus',()=>{
        if(Date.now()-(window.__paletteClosedAt||0)<450){try{gbar.blur();}catch(e){}return;}
        openGlobalSearch(gbar.value||'');
      });
      gbar.addEventListener('input',UX.debounce(()=>{
        const palette=$('#globalSearchInput');
        if($('#modal')?.open&&palette){palette.value=gbar.value;palette.dispatchEvent(new Event('input'));}
        else if(gbar.value.trim().length>=2){openGlobalSearch(gbar.value);}
      },180));
    }
    const profileBtn=$('#profileBtn'),profileMenu=$('#profileMenu'),profileWrap=$('#profileWrap');
    const setProfileMenu=open=>{
      if(!profileMenu)return;
      profileMenu.hidden=!open;
      if(profileBtn)profileBtn.setAttribute('aria-expanded',open?'true':'false');
    };
    if(profileBtn&&profileMenu){
      profileBtn.onclick=event=>{event.stopPropagation();setProfileMenu(profileMenu.hidden);};
      let hoverTimer=null;
      if(profileWrap){
        profileWrap.addEventListener('mouseenter',()=>{if(matchMedia('(hover:hover)').matches){clearTimeout(hoverTimer);setProfileMenu(true);}});
        profileWrap.addEventListener('mouseleave',()=>{clearTimeout(hoverTimer);hoverTimer=setTimeout(()=>setProfileMenu(false),260);});
      }
      document.addEventListener('click',event=>{if(profileWrap&&!profileWrap.contains(event.target))setProfileMenu(false);});
      document.addEventListener('keydown',event=>{if(event.key==='Escape')setProfileMenu(false);});
    }
    const pmClose=()=>setProfileMenu(false);
    const pmProfile=$('#pmProfile');
    if(pmProfile)pmProfile.onclick=()=>{pmClose();if(Auth.canPage('settings'))go('settings');else UI.toast('Settings are not available for your account.','info');};
    const pmPassword=$('#pmPassword');if(pmPassword)pmPassword.onclick=()=>{pmClose();Auth.changeOwnPassword();};
    const pmTheme=$('#pmTheme');if(pmTheme)pmTheme.onclick=()=>{pmClose();const t=Config.get('theme');Config.set('theme',t==='light'?'dark':t==='dark'?'system':'light');applyTheme();renderSettings();UI.toast('Theme: '+Config.get('theme'));};
    const pmTour=$('#pmTour');if(pmTour)pmTour.onclick=()=>{pmClose();openTour(0);};
    const pmAbout=$('#pmAbout');if(pmAbout)pmAbout.onclick=()=>{pmClose();openAbout();};
    const ab=$('#addBtn');if(ab)ab.onclick=()=>{if(state.page==='receivables')openReceivableForm();else if(state.page==='customers')openCustomerForm();else if(state.page==='salesmen')openSalesmanForm();else if(state.page==='deliverymen')openDeliveryForm();};

    const on=(sel,ev,fn)=>{const el=$(sel);if(el)el[ev]=fn;};
    on('#rcvSearch','oninput',UX.debounce(()=>{state.pages.receivables=1;state.selected.clear();renderReceivables();},250));
    on('#rcvFilterStatus','onchange',()=>{state.pages.receivables=1;state.selected.clear();renderReceivables();});
    on('#rcvFilterDeli','onchange',()=>{state.pages.receivables=1;state.selected.clear();renderReceivables();});
    on('#rcvFilterSalesman','onchange',()=>{state.pages.receivables=1;state.selected.clear();renderReceivables();});
    on('#rcvSort','onchange',()=>{state.rcvSort=$('#rcvSort').value;state.pages.receivables=1;state.selected.clear();renderReceivables();});
    on('#rcvClearFilters','onclick',clearReceivableFilters);
    on('#rcvBulk','onclick',toggleBulk);
    on('#bulkSelectAll','onclick',selectAllPage);
    on('#bulkClear','onclick',clearSelection);
    on('#bulkDelete','onclick',bulkDelete);
    on('#rcvAdd','onclick',()=>openReceivableForm());
    on('#rcvExport','onclick',()=>{
      const arr=Data.list(KEYS.rcv),cust=Data.list(KEYS.cust),sales=Data.list(KEYS.sales),deli=Data.list(KEYS.deli);
      const{filtered}=receivableData(arr,cust,sales,deli);
      if(!filtered.length){UI.toast('No receivables to export','warn');return;}
      const rows=filtered.map(r=>({invoice:r.invoice,created:r.created,customer:cust.find(c=>c.id===r.customerId)?.name||'—',route:deli.find(d=>d.id===r.deliveryManId)?.name||'',dsr:sales.find(x=>x.id===r.salesmanId)?.name||'',amount:r.amount||0,paid:r.paid||0,balance:r.balance||0,dueDate:r.dueDate,status:Data.effectiveStatus(r),reference:r.reference||'',notes:r.notes||''}));
      exportChooser('Receivables','receivables_'+Data.today(),[['invoice','Invoice'],['created','Date'],['customer','Customer'],['route','Route'],['dsr','DSR'],['amount','Amount'],['paid','Paid'],['balance','Balance'],['dueDate','Due date'],['status','Status'],['reference','Reference'],['notes','Notes']],rows,{moneyKeys:['amount','paid','balance'],dateKeys:['created','dueDate']});
    });
    on('#rcvImport','onclick',openImportDialog);
    on('#rcvImportXlsx','onchange',e=>{const f=e.target.files[0];e.target.value='';if(f)runExcelImport(f);});
    on('#rcvImportFile','onchange',e=>{const f=e.target.files[0];if(!f)return;const rd=new FileReader();rd.onload=ev=>importReceivables(ev.target.result);rd.readAsText(f);e.target.value='';});
    on('#erpImportFile','onchange',e=>{const f=e.target.files[0];e.target.value='';if(f)runErpImport(f);});
    on('#custImportErp','onclick',()=>{const f=$('#erpImportFile');if(f){f.value='';f.click();}});
    on('#custCleanup','onclick',openCustomerCleaner);

    on('#custSearch','oninput',UX.debounce(()=>{state.pages.customers=1;renderCustomers();},250));
    on('#custFilterRoute','onchange',()=>{state.pages.customers=1;renderCustomers();});
    on('#custFilterRegion','onchange',()=>{state.pages.customers=1;renderCustomers();});
    on('#custAdd','onclick',()=>openCustomerForm());
    on('#custExport','onclick',()=>{
      const deli=Data.list(KEYS.deli),sales=Data.list(KEYS.sales),rcv=Data.list(KEYS.rcv);
      const rows=Data.list(KEYS.cust).map(c=>({
        code:c.code||'',name:c.name,phone:c.phone||'',email:c.email||'',contact:c.contact||'',tin:c.tin||'',
        route:deli.find(d=>d.id===c.deliveryManId)?.name||'',dsr:sales.find(x=>x.id===c.salesmanId)?.name||'',
        visitDay:c.visitDay||'',city:c.city||'',village:c.village||'',address:c.address||'',
        group:c.group||'',creditLimit:c.creditLimit||0,termsDays:c.termsDays||30,
        outstanding:rcv.filter(r=>r.customerId===c.id).reduce((a,r)=>a+(r.balance||0),0),
        lat:c.geo?.lat??'',lng:c.geo?.lng??'',status:(c.status||'active')==='active'?'Active':'Inactive',created:c.created||''
      }));
      exportChooser('Customers','customers_'+Data.today(),[['code','ERP number'],['name','Name'],['phone','Phone'],['email','Email'],['contact','Contact person'],['tin','TIN'],['route','Route'],['dsr','DSR salesman'],['visitDay','Visit day'],['city','City'],['village','Village'],['address','Address'],['group','Group'],['creditLimit','Credit limit'],['termsDays','Terms days'],['outstanding','Outstanding'],['lat','Latitude'],['lng','Longitude'],['status','Status'],['created','Created']],rows,{moneyKeys:['creditLimit','outstanding'],numbers:['termsDays'],dateKeys:['created']});
    });
    on('#salesSearch','oninput',UX.debounce(()=>{state.pages.salesmen=1;renderSalesmen();},250));
    on('#salesAdd','onclick',()=>openSalesmanForm());
    on('#deliSearch','oninput',UX.debounce(()=>{state.pages.deliverymen=1;renderDeliveryMen();},250));
    on('#deliAdd','onclick',()=>openDeliveryForm());
    on('#routeSearch','oninput',UX.debounce(()=>{state.pages.routes=1;renderRoutes();},250));
    on('#routeAdd','onclick',()=>openRouteForm());
    on('#routeCleanup','onclick',()=>{state.customerRoutesSynced=false;renderRoutes();UI.toast('Routes re-synced from customer data','success');});
    on('#userAdd','onclick',()=>openUserForm());
    on('#usersRefresh','onclick',()=>renderUserManagement(true));
    on('#userSearch','oninput',UX.debounce(()=>renderUserManagement(false),200));
    on('#userRoleFilter','onchange',()=>renderUserManagement(false));
    on('#userStatusFilter','onchange',()=>renderUserManagement(false));
    on('#userSort','onchange',()=>renderUserManagement(false));
    on('#agingRange','onchange',renderAging);
    on('#agingExport','onclick',()=>{const rows=state.agingDetail||[];if(!rows.length){UI.toast('No outstanding balances to export.','info');return;}exportChooser('Aging analysis','aging_'+Data.today(),[['invoice','Invoice'],['customer','Customer'],['salesman','DSR'],['balance','Outstanding'],['bucket','Aging bucket'],['dueDate','Due date'],['status','Status']],rows,{moneyKeys:['balance'],dateKeys:['dueDate']});});
    on('#paySearch','oninput',UX.debounce(()=>{state.pages.payments=1;renderPayments();},250));
    on('#payAdd','onclick',()=>collectPayment());
    on('#shortAdd','onclick',openShortageForm);
    on('#shortExport','onclick',()=>{const rows=Data.list(KEYS.short)||[];if(!rows.length){UI.toast('No shortages recorded yet.','info');return;}const mapped=rows.map(x=>({date:x.date||x.createdAt||'',worker:x.workerName||'',amount:x.amount||0,category:x.category||'',status:x.status||'open',invoice:x.invoice||'',notes:x.notes||''}));exportChooser('Worker shortages','shortages_'+Data.today(),[['date','Date'],['worker','Worker'],['amount','Amount'],['category','Reason'],['status','Status'],['invoice','Invoice'],['notes','Notes']],mapped,{moneyKeys:['amount'],dateKeys:['date']});});
    on('#payExport','onclick',()=>{
      const pays=Data.list(KEYS.pay)||[],rcv=Data.list(KEYS.rcv)||[],cust=Data.list(KEYS.cust)||[];
      if(!pays.length){UI.toast('No payments to export yet.','info');return;}
      const rows=pays.map(p=>{const r=rcv.find(x=>x.id===p.receivableId),c=r?cust.find(x=>x.id===r.customerId):null;return{date:p.date||p.createdAt||'',invoice:r?r.invoice:'',customer:c?c.name:'',amount:p.amount||0,type:p.type==='goods_return'?'Goods return':'Cash',method:p.method||'',reference:p.reference||'',collector:p.collectorName||'',notes:p.type==='goods_return'?`${p.returnQuantity||''} × ${p.returnItem||'item'} — ${p.returnReason||''}`:(p.notes||'')};});
      exportChooser('Payments','payments_'+Data.today(),[['date','Date'],['invoice','Invoice'],['customer','Customer'],['amount','Amount'],['type','Type'],['method','Method'],['reference','Reference'],['collector','Collected by'],['notes','Details']],rows,{moneyKeys:['amount'],dateKeys:['date']});
    });
    on('#auditSearch','oninput',UX.debounce(renderAudit,250));
    on('#auditExport','onclick',()=>{exportAudit();});
    on('#auditSearch','oninput',UX.debounce(()=>{state.pages.audit=1;renderAudit();},200));
    on('#auditAction','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditEntity','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditUser','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditSeverity','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditRange','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditFrom','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditTo','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditSort','onchange',()=>{state.pages.audit=1;renderAudit();});
    on('#auditRefresh','onclick',()=>{renderAudit();UI.toast('Audit log refreshed','info');});
    on('#reportRange','onchange',()=>{state.pages.reports=1;renderReports();});
    const markPref=(id,page)=>{const el=$('#'+id);if(el)el.dataset.prefsPage=page;};
    ['rcvSearch','rcvFilterStatus','rcvFilterDeli','rcvFilterSalesman','rcvSort'].forEach(id=>markPref(id,'receivables'));
    ['userSearch','userRoleFilter','userStatusFilter','userSort'].forEach(id=>markPref(id,'users'));
    ['paySearch'].forEach(id=>markPref(id,'payments'));
    ['auditSearch','auditAction','auditEntity','auditUser','auditSeverity','auditRange','auditSort','auditFrom','auditTo'].forEach(id=>markPref(id,'audit'));
    bindViewPrefs({rcvSearch:'search',rcvFilterStatus:'status',rcvFilterDeli:'deli',rcvFilterSalesman:'salesman',rcvSort:'sort',userSearch:'search',userRoleFilter:'role',userStatusFilter:'status',userSort:'sort',paySearch:'search',auditSearch:'search',auditAction:'action',auditEntity:'entity',auditUser:'user',auditSeverity:'severity',auditRange:'range',auditSort:'sort',auditFrom:'from',auditTo:'to'});
    on('#statementProfile','onchange',()=>{state.statementProfileId=$('#statementProfile').value;renderStatements();});
    on('#statementRange','onchange',renderStatements);
    on('#statementRoute','onchange',()=>{state.pages.statements=1;renderStatements();});
    on('#statementDriver','onchange',()=>{state.pages.statements=1;renderStatements();});
    on('#statementCustomer','onchange',()=>{state.pages.statements=1;renderStatements();});
    on('#statementResetFilters','onclick',resetStatementFilters);
    on('#statementSort','onchange',()=>{state.pages.statements=1;renderStatements();});
    on('#statementSalesman','onchange',()=>{state.pages.statements=1;renderStatements();});
    on('#statementSearch','oninput',UX.debounce(()=>{state.pages.statements=1;renderStatements();},250));
    on('#statementRegion','onchange',()=>{state.pages.statements=1;renderStatements();});
    on('#statementStatus','onchange',()=>{state.pages.statements=1;renderStatements();});
    on('#statementType','onchange',()=>{state.statementProfileId='';state.statementTypeChosen=true;state.pages.statements=1;renderStatements();});
    on('#statementFrom','onchange',renderStatements);
    on('#statementTo','onchange',renderStatements);
    on('#statementExport','onclick',exportStatement);
    try{UI.enhanceAllSelects();}catch(e){}
    const installBtn=$('#installAppBtn');
    if(installBtn){
      installBtn.hidden=!deferredInstallPrompt;
      installBtn.onclick=async()=>{
        if(!deferredInstallPrompt){UI.toast('Use your browser menu → Add to Home screen to install.','info');return;}
        deferredInstallPrompt.prompt();
        try{await deferredInstallPrompt.userChoice;}catch(e){}
        deferredInstallPrompt=null;installBtn.hidden=true;
      };
    }
    on('#footAbout','onclick',openAbout);on('#footContact','onclick',openContact);on('#footHelp','onclick',openHelp);
    on('#footTop','onclick',()=>window.scrollTo({top:0,behavior:'smooth'}));
    on('#setAbout','onclick',openAbout);on('#setContact','onclick',openContact);on('#setHelp','onclick',openHelp);
    on('#statementPrint','onclick',()=>{const view=state.statementView;if(!view||!view.rows.length){UI.toast('There is no statement activity to print.','info');return;}Data.audit('print','statement',state.statementProfileId||'',`Printed ${view.type} statement`);UX.printStatement(view);});
    on('#viewAllReceivables','onclick',()=>go('receivables'));
    $$('#dashRange .range-chip').forEach(chip=>chip.onclick=()=>{state.dashRange=chip.dataset.range;state.dashRangeTouched=true;state.dashAnimated=false;$$('#dashRange .range-chip').forEach(c=>c.classList.toggle('active',c===chip));renderDashboard();});
    $$('.mobile-nav-item[data-view]').forEach(n=>n.onclick=()=>go(n.dataset.view));
    try{window.applyI18n&&window.applyI18n();}catch(e){}
    setInterval(()=>{if(state.page==='users'&&Auth.can('manageUsers')&&!$('#modal')?.open&&!document.body.classList.contains('auth-locked'))renderUserManagement(true);},30000);
    const mobileMore=$('#mobileMore');if(mobileMore)mobileMore.onclick=()=>UI.setSidebarOpen(true);
    let gestureStart=null;
    document.addEventListener('touchstart',e=>{
      if(e.touches.length!==1)return;
      const t=e.touches[0],drawer=e.target.closest('#sidebar');
      gestureStart={x:t.clientX,y:t.clientY,inDrawer:!!drawer,drawerOpen:$('#sidebar').classList.contains('open')};
    },{passive:true});
    document.addEventListener('touchend',e=>{
      if(!gestureStart||!e.changedTouches.length)return;
      const t=e.changedTouches[0],dx=t.clientX-gestureStart.x,dy=t.clientY-gestureStart.y;
      if(Math.abs(dx)>72&&Math.abs(dx)>Math.abs(dy)*1.3){
        if(!gestureStart.drawerOpen&&gestureStart.x<24&&dx>0)UI.setSidebarOpen(true);
        else if(gestureStart.drawerOpen&&gestureStart.inDrawer&&dx<0)UI.setSidebarOpen(false);
      }
      gestureStart=null;
    },{passive:true});

    // Keyboard shortcuts
    document.addEventListener('keydown',(e)=>{
      const tag=(e.target.tagName||'').toUpperCase();
      const typing=['INPUT','TEXTAREA','SELECT'].includes(tag);
      if(e.key==='Escape'){UI.closeModal();if(state.bulk)toggleBulk();return;}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();const gb=$('#globalSearchBar');if(gb){gb.focus();gb.select();}else openGlobalSearch();return;}
      if((e.ctrlKey||e.metaKey)&&e.key==='n'){if($('#modal')?.open)return;e.preventDefault();const ab2=$('#addBtn');if(ab2&&ab2.style.display!=='none')ab2.click();}
      if((e.ctrlKey||e.metaKey)&&e.key==='s'){e.preventDefault();const m=$('#modal');if(m&&m.open)$('#modalSave').click();}
      if(e.key==='/'&&!typing){e.preventDefault();const map={receivables:'#rcvSearch',customers:'#custSearch',salesmen:'#salesSearch',deliverymen:'#deliSearch',payments:'#paySearch',audit:'#auditSearch'};const el=$(map[state.page]);if(el)el.focus();}
    });
  };

  const start=()=>{
    try{Config.load();}catch(e){console.error(e);}
    try{Data.init();}catch(e){console.error(e);}
    try{bind();}catch(e){UI.toast('Init error: '+e.message,'error');}
    try{render();}catch(e){UI.toast('Render error: '+e.message,'error');console.error(e);}
    if(Data.serverMode)Data.audit('view','page','dashboard','Opened the Dashboard page');
    window.addEventListener('resize',UX.debounce(()=>{if(['dashboard','aging'].includes(state.page))render();},250));
  };

  const clearSessionData=()=>{
    state.page='dashboard';state.bulk=false;state.selected.clear();state.rcvFilterKey=null;state.statementView=null;state.dashRange=state.dashRangeTouched?state.dashRange:(Config.get('dashboardDefaultRange')||'all');state.dashAnimated=false;state.managedUsers=[];
    duplicateCacheKey='';duplicateCache=[];state.customerFilter='all';state.showAllMatches=false;
    ['dashAlert','dashDataHealth','recentTable','topCustomers','rcvTable','customerQuality','custTable','duplicateReview','salesTable','deliTable','agingTable','payTable','auditTable','auditAlertSummary','statementSummary','statementTable','usersTable','settingsDataHealth','sysDataStats','modalBody'].forEach(id=>{const el=$('#'+id);if(el)el.replaceChildren();});
    ['kpiTotal','kpiTotalMeta','kpiCollected','kpiCollectedMeta','kpiOutstanding','kpiOutstandingMeta','kpiOverdue','kpiOverdueMeta','kpiRate','kpiRateMeta','kpiDeli','kpiDeliMeta','sessionUser','chipCompany','chipTheme'].forEach(id=>{const el=$('#'+id);if(el)el.textContent='';});
    document.querySelectorAll('canvas').forEach(canvas=>{const context=canvas.getContext('2d');if(context)context.clearRect(0,0,canvas.width,canvas.height);});
    document.querySelectorAll('input[type="search"]').forEach(input=>{input.value='';});
    ['rcvFilterStatus','rcvFilterDeli','rcvFilterSalesman'].forEach(id=>{const select=$('#'+id);if(select)select.value='';});
    state.rcvSort='newest';const rcvSort=$('#rcvSort');if(rcvSort)rcvSort.value='newest';
  };

  window.addEventListener('error',(ev)=>{try{UI.toast('Error: '+(ev.message||'unknown'),'error');}catch(e){}});

  const api={
    start,go,render,clearSessionData,
    openReceivable:openReceivableForm,editReceivable:openReceivableForm,viewReceivable,deleteReceivable,collectPayment,printReceipt,viewPayment,editPayment:openPaymentForm,deletePayment,openAbout,openContact,openHelp,viewAuditEntry,signOutUser,viewUserActivity,viewUserSessions,reviewMerge,openNotifications,openTour,goBack,goForward,reloadApp,assignSalesmanRoutes,openRouteCustomers,assignRouteSalesmen,setRouteDriver,editRoute:openRouteForm,openCustomerStatement,resetStatementFilters,
    editCustomer:openCustomerForm,deleteCustomer,mergeCustomers:openMergeReview,editSalesman:openSalesmanForm,deleteSalesman,editUser:openUserForm,
    editDelivery:openDeliveryForm,deleteDelivery,assignDelivery,assignDriver,updateDelivery,
    resetUserPassword,toggleUserActive,openImportDialog,downloadImportTemplate,downloadMasterTemplate,runExcelImport,
    openShortageForm,setShortageStatus,openEntity,viewCustomerDetails,
    toggleSelect,selectAllPage,clearSelection,bulkDelete,toggleBulk
  };
  api.applyTheme=applyTheme;
  window.App=api;
  return api;
})();
