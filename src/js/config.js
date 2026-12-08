const Config = (()=>{
  const DEFAULTS = {
    theme:'system',
    uiLanguage:'en',
    accent:'#2563eb',
    compact:false,
    uiScale:100,
    density:'compact',
    touchTarget:'default',
    sidebarWidth:270,
    mobileLayout:'auto',
    radius:14,
    fontFamily:'system',
    fontSize:14,
    tableDensity:'compact',
    stickyTableHeaders:true,
    stripedTables:false,
    contentWidth:'wide',
    reduceMotion:false,
    currency:'TZS',
    dashboardPanels:['team','dsr','trend','deliChart','statusChart','agingChart','topCustomers','recent'],
    dashboardKpis:['billed','collected','outstanding','overdue','rate','context'],
    dashboardDefaultRange:'all',
    locale:'en-TZ',
    dateFormat:'MMM d, yyyy',
    itemsPerPage:10,
    companyName:'Guled Credit Management',
    companyTagline:'Receivables Management',
    companyPhone:'',
    companyEmail:'',
    companyAddress:'',
    termsDays:30,
    smartDefaults:true,
    glassEnabled:true,
    glassBlur:18,
    glassStrength:68,
    glassSat:170,
    glassTint:'neutral',
    glassEdgeLight:true,
    fluidMotion:true,
    companyOwner:'Abdirisaq Xiish',
    appVersion:'4.1',
    showDecimals:false,
    paymentMethods:['Cash','Mobile Money','Bank Transfer','Cheque','Credit Card'],
    customerGroups:['Retail','Wholesale','Distributor','VIP'],
    vehicleTypes:['Motorcycle','Van','Truck','Bicycle'],
    regions:['Kariakoo','Kisutu','Mchikichini','Sinza','Mbezi','Msasani','Kinondoni','Ubungo','Tandale','Buguruni','Temeke','Kigamboni','Tegeta','Mbagala','Mikocheni','Kurasini'],
    agingBuckets:[30,60,90],
    shortageReasons:['Collected but not delivered','Lost or stolen','Counting error','Damaged or missing goods','Other responsibility failure'],
    roles:{
      super_admin:['all'],
      admin:['all_data','manage_team'],
      supervisor:['assigned_team:view'],
      deliveryman:['assigned_route:view','payments:create'],
      salesman:['own_dsr:view','receivables:create'],
      customer:['own_customer:view','statements:view']
    }
};
  const ACCENTS = ['#2563eb','#0f172a','#16a34a','#dc2626','#9333ea','#ea580c','#0891b2','#db2777'];
  const CURRENCIES = ['USD','EUR','GBP','KES','SOS','TZS','UGX','ETB','ZAR','AED','SAR','INR','NGN','GHS'];
  const DATE_FORMATS = ['MMM d, yyyy','yyyy-MM-dd','dd/MM/yyyy','MM/dd/yyyy','d MMM yyyy','EEE, MMM d, yyyy'];
  // Business settings shared from the server to every signed-in device (display preferences stay personal).
  const SHARED_KEYS = ['currency','locale','dateFormat','itemsPerPage','termsDays','showDecimals','paymentMethods','customerGroups','vehicleTypes','regions','agingBuckets','shortageReasons','dashboardPanels','dashboardKpis','dashboardDefaultRange'];

  let store = JSON.parse(JSON.stringify(DEFAULTS));
  let storageOk = false;
  try{ localStorage.setItem('__guled_test','1'); localStorage.removeItem('__guled_test'); storageOk = true; }catch(e){ storageOk = false; }

  const clone = o => JSON.parse(JSON.stringify(o));
  const clampInt=(v,min,max,fallback)=>{const n=parseInt(v,10);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;};
  const oneOf=(v,list,fallback)=>list.includes(v)?v:fallback;

  const load=()=>{
    if(!storageOk) return store;
    try{
      const raw=localStorage.getItem('guled_rcv_config');
      if(raw){
        const saved=JSON.parse(raw);
        store={...clone(DEFAULTS),...saved};
        if(store.companyName==='Guled Receivables'||store.companyName==='Guled Credit')store.companyName='Guled Credit Management';
        // Ensure list fields are always arrays
        ['paymentMethods','customerGroups','vehicleTypes','regions','agingBuckets'].forEach(k=>{
          if(!Array.isArray(store[k])) store[k]=clone(DEFAULTS[k]);
        });
        // Migrate legacy compact toggle and validate the display engine values.
        if(saved.compact===true && !saved.density) store.density='compact';
        store.uiScale=clampInt(store.uiScale,60,130,100);
        store.density=oneOf(store.density,['ultra','compact','standard','comfortable','spacious'],'standard');
        store.touchTarget=oneOf(store.touchTarget,['compact','default','large'],'default');
        store.sidebarWidth=clampInt(store.sidebarWidth,200,340,270);
        store.mobileLayout=oneOf(store.mobileLayout,['auto','compact','spacious'],'auto');
        if(store.tableDensity==='dense')store.tableDensity='compact';
        store.tableDensity=oneOf(store.tableDensity,['tiny','compact','standard','comfortable','spacious'],'comfortable');
      }
    }catch(e){}
    return store;
  };
  const save=()=>{ if(!storageOk) return; try{ localStorage.setItem('guled_rcv_config', JSON.stringify(store)); }catch(e){} };
  const get=k=>store[k];
  const set=(k,v)=>{ store[k]=v; save(); return store[k]; };
  const patch=(obj)=>{ store={...store,...obj}; save(); return store; };
  const reset=()=>{ store=clone(DEFAULTS); save(); return store; };

  const getList=k=>Array.isArray(store[k])?store[k]:clone(DEFAULTS[k]||[]);
  const addToList=(k,v)=>{v=String(v||'').trim();if(!v)return getList(k);const list=getList(k);if(!list.some(x=>x.toLowerCase()===v.toLowerCase()))list.push(v);store[k]=list;save();return list;};
  const removeFromList=(k,v)=>{const list=getList(k).filter(x=>x!==v);store[k]=list;save();return list;};

  const applyServer=(obj={})=>{
    if(!obj||typeof obj!=='object')return store;
    SHARED_KEYS.forEach(k=>{if(obj[k]!==undefined&&obj[k]!==null)store[k]=obj[k];});
    ['paymentMethods','customerGroups','vehicleTypes','regions','shortageReasons'].forEach(k=>{if(!Array.isArray(store[k])||!store[k].length)store[k]=clone(DEFAULTS[k]);});
    if(!Array.isArray(store.agingBuckets)||!store.agingBuckets.length)store.agingBuckets=clone(DEFAULTS.agingBuckets);
    store.itemsPerPage=clampInt(store.itemsPerPage,5,200,DEFAULTS.itemsPerPage);
    store.termsDays=clampInt(store.termsDays,0,3650,DEFAULTS.termsDays);
    store.showDecimals=store.showDecimals!==false;
    save();
    return store;
  };

  return {load,get,set,patch,reset,getList,addToList,removeFromList,applyServer,DEFAULTS,ACCENTS,CURRENCIES,DATE_FORMATS,SHARED_KEYS,storageOk};
})();
