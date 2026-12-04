/* Kiswahili localization for Guled Credit Management.
   English UI strings are the keys; the DOM pass translates exact text-node
   matches and placeholders. Field staff switch it once in Settings → Lugha. */

const SW = {
  // ---- Navigation & pages
  'Dashboard': 'Dashibodi', 'Receivables': 'Madeni', 'Customers': 'Wateja',
  'Salesmen': 'Wauzaji', 'Delivery Men': 'Wasafirishaji', 'Aging Analysis': 'Uchambuzi wa Madeni',
  'Payments': 'Malipo', 'Statements': 'Taarifa', 'Audit Log': 'Kumbukumbu',
  'User Management': 'Usimamizi wa Watumiaji', 'Settings': 'Mipangilio',
  'Live overview': 'Muhtasari wa sasa', 'Invoices and balances': 'Ankara na baki',
  'Who owes you': 'Wenye madeni kwako', 'Field sales team': 'Timu ya wauzaji',
  'Routes': 'Njia', 'Outstanding by age': 'Baki kwa muda wake',
  'Collections and shortages': 'Makusanyo na upungufu', 'Balances and activity': 'Baki na shughuli',
  'Who did what, when': 'Nani alifanya nini, lini', 'Accounts and roles': 'Akaunti na majukumu',
  'App configuration': 'Usanidi wa mfumo',
  'Home': 'Mwanzo', 'Debts': 'Madeni', 'More': 'Zaidi',

  // ---- Auth
  'Sign in': 'Ingia', 'Username': 'Jina la mtumiaji', 'Password': 'Nenosiri',
  'New password': 'Nenosiri jipya', 'Confirm new password': 'Thibitisha nenosiri jipya',
  'Set password': 'Weka nenosiri', 'Temporary/current password': 'Nenosiri la awali / la sasa',
  'Use the account created for your role.': 'Tumia akaunti iliyotengwa kwako.',
  'Sign out': 'Toka', 'Online': 'Mtandaoni',

  // ---- Dashboard
  'Billed': 'Ankara', 'Collected': 'Makusanyo', 'Outstanding': 'Baki', 'Overdue': 'Yaliyochelewa',
  'Collection Rate': 'Kiwango cha Makusanyo', 'Active Delivery Men': 'Wasafirishaji Hai',
  'All time': 'Muda wote', 'now': 'sasa', 'Last 30 days': 'Siku 30 zilizopita', 'Last 3 months': 'Miezi 3 iliyopita',
  'Good morning, ': 'Habari za asubuhi, ', 'Good afternoon, ': 'Habari za mchana, ', 'Good evening, ': 'Habari za jioni, ',
  'Billed vs Collected': 'Ankara dhidi ya Makusanyo', 'Receivables by Delivery Man': 'Madeni kwa Msafirishaji',
  'Status Distribution': 'Uwiano wa Hali', 'Aging Summary': 'Muhtasari wa Muda wa Deni',
  'Top Outstanding Customers': 'Wateja Wenye Baki Kubwa', 'Recent Receivables': 'Ankara za Karibuni',
  'View All': 'Ona Zote', 'Aging': 'Uchambuzi', 'Aging Buckets': 'Vikundi vya Muda',

  // ---- Customer portal
  'Customer portal': 'Portal ya Mteja', 'Open my statement': 'Fungua taarifa yangu',
  'Review your orders, payments, returned goods and current balance.': 'Angaria ankara zako, malipo, bidhaa zilizorudishwa na baki la sasa.',
  'Welcome': 'Karibu',

  // ---- Buttons & actions
  '+ New Receivable': '+ Ankara Mpya', '+ New Customer': '+ Mteja Mpya', '+ New Salesman': '+ Muuzaji Mpya',
  '+ New Delivery Man': '+ Msafirishaji Mpya', '+ New User': '+ Mtumiaji Mpya', '+ Record Payment': '+ Rekodi Malipo',
  'Record Shortage': 'Rekodi Upungufu', 'Export CSV': 'Hamisha CSV',
  'Export': 'Hamisha', 'Select': 'Chagua', 'Done': 'Tayari',
  'Export Aging CSV': 'Hamisha CSV ya Uchambuzi', 'Export Log': 'Hamisha Kumbukumbu',
  'Export Customers': 'Hamisha Wateja', 'Backup JSON': 'Hifadhi JSON',
  'All Time': 'Muda Wote', 'Last 30 Days': 'Siku 30 Zilizopita', 'Last 90 Days': 'Siko 90 Zilizopita',
  'Last Year': 'Mwaka Uliopita', 'Sort: Newest': 'Panga: Mpya zaidi',
  'Sort: Oldest': 'Panga: Ya zamani', 'Sort: Due date': 'Panga: Tarehe ya kulipa',
  'Sort: Balance high to low': 'Panga: Baki kubwa hadi ndogo', 'Sort: Balance low to high': 'Panga: Baki ndogo hadi kubwa',
  'Sort: Amount high to low': 'Panga: Kiasi kubwa hadi ndogo', 'Sort: Customer A-Z': 'Panga: Mteja A-Z',
  'Sort: Invoice': 'Panga: Ankara', 'View Statement': 'Ona Taarifa',
  'Upungufu wafanyakazi': 'Upungufu wa wafanyakazi',
  'in wishtaking' : 'x', 'Import': 'Ingiza', 'Refresh': 'Onyesha Upya',
  'Collect': 'Kusanya', 'Edit': 'Hariri', 'View': 'Ona', 'Print': 'Chapisha', 'Del': 'Futa',
  'Delivery': 'Usafirishaji', 'Save': 'Hifadhi', 'Save Changes': 'Hifadhi Mabadiliko', 'Cancel': 'Ghairi',
  'Close': 'Funga', 'Create': 'Unda', 'Continue': 'Endelea', 'Clear filters': 'Futa vichujio',
  'Select': 'Chagua', 'All Delivery Men': 'Wasafirishaji Wote', 'All Salesmen': 'Wauzaji Wote',
  'All Status': 'Hali Zote', 'All roles': 'Majukumu Yote', 'All statuses': 'Hali Zote',

  // ---- Table headers
  'Invoice': 'Ankara', 'Customer': 'Mteja', 'Salesman': 'Muuzaji', 'Delivery progress': 'Maendeleo ya usafirishaji',
  'Amount': 'Kiasi', 'Balance': 'Baki', 'Balance status': 'Hali ya baki', 'Due': 'Inalipika', 'Date': 'Tarehe',
  'Last change': 'Badiliko la mwisho', 'Phone': 'Simu', 'Email': 'Barua pepe', 'City': 'Mji', 'Group': 'Kundi',
  'Route': 'Njia', 'Worker': 'Mfanyakazi', 'Reason': 'Sababu', 'Notes': 'Maelezo', 'Reference': 'Kumbukumbu',
  'Name': 'Jina', 'Zone': 'Eneo', 'Vehicle': 'Chombo', 'Active': 'Inatumika', 'Activity': 'Shughuli',
  'Linked profile / team': 'Wasifu / timu', 'Own rules': 'Sheria binafsi', 'When': 'Lini', 'Details': 'Maelezo',
  'Outstanding (column)': 'Baki', 'Shortage': 'Upungufu', 'User': 'Mtumiaji', 'Status': 'Hali', 'Bucket': 'Kundi la muda',
  'Assigned orders': 'Ankara zilizopeanwa', 'Awaiting delivery': 'Zinasubiri kusafirishwa',
  'Cash collected': 'Taslimu iliyokusanywa', 'Returned goods credit': 'Thamani ya bidhaa zilizorudishwa',
  'Route balance outstanding': 'Baki la njia', 'Total invoiced': 'Ankara jumla', 'Payments made': 'Malipo yaliyofanyika',
  'Goods returned': 'Bidhaa zilizorudishwa', 'Current outstanding': 'Baki la sasa',
  'Order value': 'Thamani ya oda', 'Money collected': 'Pesa zilizokusanywa', 'Goods credit': 'Thamani ya kurudisha',
  'Invoice / Ref': 'Ankara / Kumbukumbu', 'Activity ': 'Shughuli',

  // ---- Status labels
  'Paid': 'Amelipwa', 'Pending': 'Inasubiri', 'Partial': 'Nusu', 'Overdue ': 'Imechelewa',
  'Delivered': 'Imefikishwa', 'Out for delivery': 'Inasafirishwa', 'Returned': 'Imerudishwa',
  'Awaiting delivery ': 'Inasubiri', 'Part delivered': 'Imefikishwa kwa sehemu', 'Awaits delivery': 'Inasubiri',
  'Blocked': 'Imezuiwa', 'Allowed': 'Imeruhusiwa', 'Unlimited': 'Bila mpaka', 'Full history': 'Historia yote',
  'Enabled': 'Imewashwa', 'Disabled': 'Imezimwa', 'Never signed in': 'Hajawahi kuingia',

  // ---- Receivable form
  'Customer *': 'Mteja *', 'DSR *': 'Muuzaji *', 'Delivery Man *': 'Msafirishaji *',
  'Assigned Delivery Route *': 'Njia ya usafirishaji *', 'Amount *': 'Kiasi *',
  'Cash paid (recorded)': 'Taslimu iliyorekodiwa', 'Initial cash paid': 'Taslimu ya awali',
  'Due Date': 'Tarehe ya kulipa', 'Invoice No.': 'Namba ya ankara', 'Or type a new customer name': 'Au andika jina la mteja mpya',
  'Your DSR profile': 'Wasifu wako wa uuzaji', 'Linked profile': 'Wasifu husika',
  'Select customer…': 'Chagua mteja…', 'Select DSR…': 'Chagua muuzaji…',
  'Select delivery route…': 'Chagua njia ya usafirishaji…', 'Auto-generated if blank': 'Inatengewa kiotomatiki ikiwa hakuna',

  // ---- Collect / payment modal
  'Cash collected *': 'Taslimu iliyokusanywa *', 'Collection type': 'Aina ya mkusanyo',
  'Cash / payment': 'Taslimu / malipo', 'Returned goods': 'Bidhaa zilizorudishwa',
  'Payment method': 'Njia ya malipo', 'Returned item *': 'Bidhaa iliyorudishwa *', 'Quantity *': 'Idadi *',
  'Return reason *': 'Sababu ya kurudisha *', 'Save Collection': 'Hifadhi Mkusanyo',
  'Record a Payment': 'Rekodi Malipo', 'Find invoice or customer': 'Tafuta ankara au mteja',
  'Outstanding invoice *': 'Ankara iliyo na baki *',

  // ---- Shortage form
  'Worker type *': 'Aina ya mfanyakazi *', 'Delivery Man': 'Msafirishaji', 'DSR Salesman': 'Muuzaji DSR',
  'Linked invoice': 'Ankara husika', 'Shortage amount *': 'Kiasi cha upungufu *',
  'Worker shortages': 'Upungufu wa wafanyakazi',
  'Customer paid — money held by a delivery man or DSR': 'Mteja amelipa — pesa zinashikwa na msafirishaji au muuzaji',
  'Collected but not delivered': 'Alikusanya lakini hakutoa', 'Lost or stolen': 'Zimepotea au zibiwa',
  'Counting error': 'Kosa la kuhesabu', 'Damaged or missing goods': 'Bidhaa zilizoharibika au zilizopotea',
  'Other responsibility failure': 'Kosa lingine la wajibu', 'Recovered': 'Amerejesha', 'Reopen': 'Fungua tena',
  'Write off': 'Sitisha', 'Mark recovered': 'Thibitisha amerejesha', 'Open — worker owes': 'Bado — anadaiwa',

  // ---- Statements
  'All available history': 'Historia yote', 'Last 7 days': 'Siku 7 zilizopita',
  'Print / Save PDF': 'Chapisha / Hifadhi PDF', 'Export Shortages CSV': 'Hamisha CSV ya Upungufu',
  'Period:': 'Kipindi:', 'Rows:': 'Mistari:', 'Prepared by / Date': 'Imeandaliwa na / Tarehe',
  'Customer or receiver / Date': 'Mteja au mpokeaji / Tarehe',

  // ---- Settings (field-user relevant rows)
  'Language / Lugha': 'Lugha', 'Theme': 'Mandhari', 'Accent Color': 'Rangi ya msisitizo',
  'UI Scale': 'Kipimo cha mwonekano', 'Density': 'Msongamano', 'Touch targets': 'Ukubwa wa kugusa',
  'Corner Radius': 'Pembe za mwonekano', 'Interface Font': 'Fonti', 'Interface Text Size': 'Ukubwa wa maandishi',
  'Table Density': 'Msongamano wa majedwali', 'Table Text Size': 'Ukubwa wa maandishi ya jedwali',
  'Sticky table headers': 'Vichwa vinajitokeza juu', 'Striped table rows': 'Mistari yenye rangi mbadala',
  'Content Width': 'Upana wa maudhui', 'Sidebar width': 'Upana wa menyu', 'Mobile layout': 'Mpangilio wa simu',
  'Reduce motion': 'Punguza michezo', 'Reset display settings': 'Weka upya mwonekano',
  'Appearance': 'Mwonekano', 'Show decimals': 'Onyesha desimali',
  'Currency': 'Sarafu', 'Rows per page': 'Mistari kwa ukurasa', 'Date Format': 'Muundo wa Tarehe',
  'Number & language format': 'Muundo wa namba na lugha',
  'Backup JSON': 'Hifadhi JSON', 'Restore JSON': 'Rejesha JSON', 'Clear All Data': 'Futa Data Yote',
  'Change password': 'Badilisha nenosiri', 'Current password': 'Nenosiri la sasa',
  'Update Password': 'Weka Nenosiri Jipya', 'Password updated.': 'Nenosiri limebadilishwa.',

  // ---- ERP bulk import
  'Import ERP': 'Ingiza ERP', 'Import data': 'Ingiza data',
  'ERP customer sheet (.xlsx / .csv)': 'Karatasi ya wateja ya ERP (.xlsx / .csv)',
  'Bulk import from your ERP export — SAP-style columns, auto-creates routes and DSRs.': 'Ingiza wingi kutoka ERP yako — safu za SAP, inatengeneza njia na DSR kiotomatiki.',
  'Download the ERP format sample': 'Pakua mfano wa muundo wa ERP',
  'The exact column layout with an example row.': 'Mpangilio halisi wa safu na mstari mmoja wa mfano.',
  'ERP import report': 'Ripoti ya uingizaji wa ERP',
  'created': 'zimeongezwa', 'updated': 'zimebadilishwa', 'skipped': 'zimerukwa', 'rows': 'mistari',
  'route': 'njia', 'routes': 'njia', 'DSR': 'DSR', 'DSRs': 'DSR',
  'DSR-route links added': 'miunganisho ya DSR-njia imeongezwa',
  'Statements work right away for the new team members.': 'Taarifa zinafanya kazi mara moja kwa wanatu wapya.',
  'blocked in ERP': 'zimefungwa ERP', 'Imported as inactive customers.': 'Zimeingizwa kama wateja wasio hai.',
  'with GPS coordinates': 'zenye viwianishi vya GPS', 'Each customer card links to Google Maps.': 'Kadi ya kila mteja ina kiungo cha Google Maps.',
  'Customer profile': 'Wasifu wa mteja', 'Open in Google Maps': 'Fungua Google Maps',
  'ERP reference': 'Rejea za ERP', 'View statement': 'Angalia taarifa', 'Customer number': 'Namba ya mteja',
  'Contact person': 'Mtu wa mawasiliano', 'Visit day': 'Siku ya kutembelea', 'Visit frequency': 'Marudio ya kutembelea',
  'ERP Customer No.': 'Namba ya mteja ya ERP', 'Credit limit': 'Kikomo cha deni', 'Terms': 'Masharti',
  'Existing customers were matched by ERP number. Blank cells never erase data that is already here.':
    'Wateja walioopo walilinganishwa kwa namba ya ERP. Seli tupu hazifuti taarifa zilizoopo.',

  // ---- ERP routes / drivers
  'Set driver': 'Weka dereva', 'Set driver for this route': 'Weka dereva wa njia hii',
  'Driver name': 'Jina la dereva', 'Assign driver': 'Panga dereva',
  'ERP route — no driver yet': 'Njia ya ERP — bado hakuna dereva',
  'Needs a driver': 'Inahitaji dereva', 'Route': 'Njia',
  'All': 'Wote', 'No routes waiting for a driver': 'Hakuna njia zinazosubiri dereva',
  'Every imported route has a driver.': 'Kila njia iliyoingizwa ina dereva.',
  'Customers on this route stay linked — only the name changes from the route to your driver. Re-importing your ERP sheet links new customers straight to this driver.':
    'Wateja wa njia hii hubaki wameunganishwa — jina pekee linabadilika kutoka njia kwenda kwa dereva wako. Kuingiza tena karatasi ya ERP huunganisha wateja wapya moja kwa moja na dereva huyu.',
  'route': 'njia', 'routes': 'njia',
  'customers linked to their delivery team': 'wateja wameunganishwa na timu yao ya usafirishaji',
  'customer linked to their delivery team': 'mteja ameunganishwa na timu yake ya usafirishaji',
  'Matched by SalesRep name — each customer got its DSR and that team\'s delivery man.':
    'Wameunganishwa kwa jina la SalesRep — kila mteja amepata DSR wake na msafirishaji wa timu hiyo.',
  'from your ERP import still': 'kutoka ERP yako bado',
  'driver': 'dereva',
  'Search routes…': 'Tafuta njia…', 'No routes match': 'Hakuna njia zinazolingana', 'Try another search.': 'Jaribu utafutaji mwingine.',
  'Open shortage': 'Upungufu wazi', 'routes': 'njia', 'sorted by outstanding': 'zimepangwa kwa baki',
  'Dashboard Layout': 'Mpangilio wa Dashibodi', 'Default period': 'Kipindi chaguo-msingi',
  'KPI cards': 'Kadi za KPI', 'Panels & charts': 'Vibao na michoro',
  'Restore dashboard defaults': 'Rejesha mpangilio wa awali', 'Team routes': 'Njia za timu',
  'Receivables by Delivery Man': 'Madeni kwa Msafirishaji', 'Status Distribution': 'Uwiano wa Hali',
  'Aging Summary': 'Muhtasari wa Muda', 'Top Outstanding Customers': 'Wateja Wenye Baki Kubwa',
  'Recent Receivables': 'Ankara za Karibuni', 'Billed': 'Ankara', 'Collection Rate': 'Kiwango cha Makusanyo',
  'Toggles apply instantly to every signed-in user.': 'Mabadiliko yanaathiri kila mtumiaji mara moja.',
  'Keep at least one item on the dashboard.': 'Weka kipengele ch angalathimo kimoja kwenye dashibodi.',
  'Awaiting Delivery': 'Zinazosubiri Usafirishaji', 'My Customers': 'Wateja Wangu', 'Group Routes': 'Njia za Kikundi', 'DSRs in Debt': 'DSR Wenye Deni',
  'DSR performance': 'Utendaji wa DSR', "Your group's DSRs": 'DSR za kikundi chako',
  'What each salesman\'s customers owe · click for the statement': 'Wanachokopa wateja wa kila muuzaji · bonyeza kwa taarifa',
  'orders awaiting delivery on your route': 'zinazosubiri usafirishaji kwenye njia yako',
  'customers who buy through you': 'wateja wanaonunua kupitia wewe',
  'routes in your group': 'njia za kikundi chako', 'DSRs currently carrying debt': 'DSR wenye madeni sasa',
  'orders': 'zilizo', 'owed to you': 'anakopa kwako', 'All DSRs:': 'DSR wote:', 'outstanding across': 'baki kwa',
  'salesmen': 'wauzaji', 'No DSR debt on record': 'Hakuna deni la DSR', 'Nothing outstanding right now.': 'Hakuna baki kwa sasa.',
  'Owed': 'Anakopa', 'Billed': 'Ankara', 'Cash': 'Pesa', 'customer': 'mteja', 'customers': 'wateja', 'overdue': 'yaliyochelewa',
  'Route / Region report': 'Ripoti ya Njia / Mkoa',
  'All routes': 'Njia zote', 'All regions': 'Mikoa yote', 'All balances': 'Salio zote',
  'Owing something': 'Wenye deni', 'Overdue': 'Yaliyochelewa', 'Credit (overpaid)': 'Walipolipwa zaidi', 'Fully settled': 'Wamalipa kabisa',
  'Customers': 'Wateja', 'Billed in period': 'Ankara kwenye kipindi', 'Collected in period': 'Makusanyo kwenye kipindi', 'Owing now': 'Madeni sasa',
  'What they owe': 'Wanachokopa', 'Last activity': 'Shughuli ya mwisho', 'Billed': 'Ankara', 'Collected': 'Makusanyo',
  'No customers match these filters': 'Hakuna mteja anayelingana na vichujio hivi',
  'Try All routes and All regions, or clear the balance filter.': 'Jaribu Njia zote na Mikoa yote, au ondoa kichujio cha salio.',
  'Business type': 'Aina ya biashara', 'Business types added to your option lists': 'Aina za biashara zimeongezwa kwenye orodha zako',
  'Business type added to your option lists': 'Aina ya biashara imeongezwa kwenye orodha zako',
  '— reusable in Settings and on customer forms.': '— inatumika tena katika Mipangilio na fomu za wateja.',
  'Default Customers': 'Wateja wa Kawaida', 'Postal code': 'Kodi ya posta',
  'Automatic backups are failing': 'Hifadhi za kiotomatiki zimesimama',
  'Your data is still live, but a restart would lose new changes. Renew the GitHub token (GCM_BACKUP_TOKEN in Render) — see the RUNBOOK.':
    'Data yako ipo hai, lakini kuanzisha upya kutaleta hasara ya mabadiliko mapya. Weka upya tokeni ya GitHub (GCM_BACKUP_TOKEN kwenye Render) — angalia RUNBOOK.',
  'Restart could not restore your data from GitHub': 'Kuanzisha upya hakukuweza kurejesha data yako kutoka GitHub',
  'Backups on, last saved': 'Hifadhi zinaendelea, zilihifadhiwa', 'The ERP sheet links customers to routes, not to drivers. Assign a driver to each route below.':
    'Karatasi ya ERP inaunganisha wateja na njia, si na madereva. Panga dereva kwa kila njia hapa chini.',
  'still need': 'bado inahitaji', 'still needs': 'bado zinahitaji', 'a delivery man': 'msafirishaji',

  // ---- Empty states & common toasts
  'No receivables': 'Hakuna ankara', 'No customers yet': 'Hakuna wateja bado',
  'No payments recorded': 'Hakuna malipo yaliyorekodiwa', 'No shortages recorded': 'Hakuna upungufu uliorekodiwa',
  'No matching records.': 'Hakuna kinalolingana.',
  'Saved — applies to every signed-in device': 'Imehifadhiwa — inatumika kwa kila kifaa',
  'Password must be at least 12 characters.': 'Nenosiri linahitaji herufi 12 au zaidi.',
  'The new passwords do not match.': 'Nenosiri mpya hazifanani.',
  'Username or password is incorrect.': 'Jina la mtumiaji au nenosiri si sahihi.',
  'Team routes': 'Njia za timu',
  'Click a route to open its statement': 'Bofya njia kuona taarifa yake',
  'Short': 'Upungufu',
  'Float': 'Taslimu ya ofisi',
  'No routes assigned': 'Hakuna njia zilizopangwa',
  'Review customers': 'Kagua wateja',
  'Review': 'Kagua',
  'Records need review': 'Rekodi zinahitaji ukaguzi',
  'No routes assigned yet.': 'Hakuna njia zilizopangwa bado.',
  'Custom dates…': 'Tarehe maalum…',
  'Choose dates': 'Chagua tarehe',
  'From ': 'Kuanzia ',
  'Up to ': 'Hadi ',
  'All available history': 'Historia yote',
  'Last 7 days': 'Siku 7 zilizopita',
  'Last 30 days': 'Siku 30 zilizopita',
  'Last 3 months': 'Miezi 3 iliyopita',
};

const SW_PLACEHOLDER = {
  'Search payments…': 'Tafuta malipo…', 'Search invoices, customers…': 'Tafuta ankara, wateja…',
  'Search customers…': 'Tafuta wateja…', 'Search salesmen…': 'Tafuta wauzaji…',
  'Search delivery men…': 'Tafuta wasafirishaji…', 'Search name, username, profile…': 'Tafuta jina, akaunti, wasifu…',
  'Search audit log…': 'Tafuta kumbukumbu…', 'Type invoice, customer or phone': 'Andika ankara, mteja au simu',
  'Type to filter…': 'Andika kuchuja…', '+255…': '+255…', 'PO / receipt ref': 'Namba ya ankara / risiti',
  'Receipt no.': 'Namba ya risiti', 'Damaged, expired, customer rejected…': 'Ilizimia, mteja amekataa…',
  'What happened, where the money is, what was agreed…': 'Nini kilitokea, pesa ziko wapi, maelewano…',
  'Product or item name': 'Jina la bidhaa', 'Add new…': 'Ongeza…', 'Days…': 'Siku…', 'Optional': 'Hiari',
  'Type a real customer name': 'Andika jina halisi la mteja',
};

const isSw = () => typeof Config !== 'undefined' && Config.get('uiLanguage') === 'sw';

const translateText = (node) => {
  const raw = node.nodeValue || '';
  const key = raw.trim();
  if (!key) return;
  if (isSw()) {
    const hit = SW[key];
    if (hit && !node.__orig) node.__orig = raw;
    if (hit) node.nodeValue = hit;
  } else if (node.__orig) {
    node.nodeValue = node.__orig;
    node.__orig = null;
  }
};

const applyI18n = (root) => {
  try {
    const scope = root || document.body || document;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        const parent = n.parentElement;
        if (!parent || /^(SCRIPT|STYLE|svg|path|line|circle|rect|polyline)$/.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    while ((node = walker.nextNode())) translateText(node);
    scope.querySelectorAll && scope.querySelectorAll('[placeholder]').forEach((el) => {
      const key = el.getAttribute('placeholder');
      if (isSw() && SW_PLACEHOLDER[key]) {
        if (!el.__origPh) el.__origPh = key;
        el.setAttribute('placeholder', SW_PLACEHOLDER[key]);
      } else if (!isSw() && el.__origPh) {
        el.setAttribute('placeholder', el.__origPh);
        el.__origPh = null;
      }
    });
  } catch (e) { /* localization must never break the app */ }
};

const I18N_T = (text) => (isSw() && SW[text]) ? SW[text] : (isSw() && SW_PLACEHOLDER[text]) ? SW_PLACEHOLDER[text] : text;

window.applyI18n = applyI18n;
window.I18N_T = I18N_T;
