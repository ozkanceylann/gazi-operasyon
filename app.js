/* ============================================================
   CONFIG YÜKLENENE KADAR BEKLE
============================================================ */
await window.waitConfig();
const {bindBranchSelector}=await import("./branch-selector.js?v=20261017-dhl-branch-73");
let branchSelector=null;

/* ============================================================
   SUPABASE
============================================================ */
const SUPABASE_URL = "https://jarsxtpqzqzhlshpmgot.supabase.co";
const SUPABASE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImphcnN4dHBxenF6aGxzaHBtZ290Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjIyODExMTcsImV4cCI6MjA3Nzg1NzExN30.98oYONSkb8XSDrfGW2FxhFmt2BLB5ZRo3Ho50GhZYgE";

const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const sessionUser = await window.requireSession(db);
const { installLabelScanner } = await import('./label-scanner.js?v=20261015-label-scanner-44');
installLabelScanner({ db, table: CONFIG.table, openOrder, toast });
CustomerOrderHistory.bind(openOrder);


/* ============================================================
   REFERANS VERİLER (ŞEHİR / İLÇE)
============================================================ */
const cityCache = [];
const districtCache = new Map();

/* ============================================================
   MARKA AYARLARI
============================================================ */
const TABLE         = CONFIG.table;
const LIST_TABLE = "gazi_order_list";
const WH_KARGOLA    = CONFIG.webhooks.kargola;
const WH_BARKOD     = CONFIG.webhooks.barkod;
const WH_IPTAL      = CONFIG.webhooks.iptal;
const WH_SEHIR_ILCE = CONFIG.webhooks.sehir_ilce;

/* ============================================================
   GLOBAL STATE
============================================================ */
let currentTab = "bekleyen";
let showManualReturns = () => {};
let cargoFilter = "all";
let cargoFilterGlobal = false;
let operationFilter = "";
let currentPage = 1;
const PAGE_SIZE = 10;
let selectedOrder = null;
const orderTakerNames = new Map();
const isGaziAdmin = sessionUser.app_metadata?.role !== "seller";
const priceListMenu = document.getElementById("priceListMenu");
if (priceListMenu) {
  import("./price-list.mjs?v=20261212-product-numbers").then(({mountPriceList}) => {
    mountPriceList(db, sessionUser, priceListMenu, document.getElementById("priceListDialog"));
  }).catch(error => console.error("Fiyat listesi yüklenemedi:", error));
}
OrderSplit.bind({db,table:TABLE,isAdmin:isGaziAdmin,toast,onDone:async()=>{closeModal();setTab("bekleyen","",true);}});

const busy = { kargola: new Set(), barkod: new Set(), iade: new Set(), sube: new Set() };



/* ============================================================
   UI HELPERS
============================================================ */
function getColumnCount(){
  return orderColumnRoles().length;
}

function shouldShowNoteColumn(tab) {
  return tab === "bekleyen";
}

function shouldShowCargoCode(tab) {
  return ["kargolandi", "tamamlandi", "sorunlu", "iade"].includes(tab);
}


function cargoCountBadge(value) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) {
    return '<span class="cargo-count cargo-count--empty" aria-label="Paket adedi belirtilmemiş">—</span>';
  }
  const hue = count === 1 ? 42 : ((count - 1) * 137.508 + 145) % 360;
  return `<span class="cargo-count${count === 1 ? ' cargo-count--gold' : ''}" style="--count-hue:${hue.toFixed(3)}" aria-label="${count} paket">${count}</span>`;
}

function orderColumnRoles(){
  if(["bekleyen","web"].includes(currentTab))return ["number","primary","count","customer","product","total","status","note","taker"];
  return ["number","count","customer","product","total","status","code","taker","actions"];
}
function labelOrderCells(row){
  const roles=orderColumnRoles();
  const labels={number:"Sipariş",primary:"İşlem",count:"Paket",customer:"Müşteri",product:"Ürün",total:"Tutar",status:"Durum",note:"Not",taker:"Sipariş alan",code:"Takip no",actions:"İşlemler"};
  [...row.children].forEach((cell,i)=>{cell.classList.add("order-cell--"+roles[i]);cell.dataset.label=labels[roles[i]];});
}

function renderTableHeader(){
  const head = document.getElementById("ordersHeadRow");
  if(!head) return;

  head.closest("table")?.classList.remove("orders-table--prepared");
  head.closest("table")?.classList.toggle("orders-table--pending", ["bekleyen","web"].includes(currentTab));
  head.innerHTML = ["bekleyen","web"].includes(currentTab)
  ? `
    <th>S.No</th>
    <th>İşlem</th>
    <th class="cargo-count-column" aria-label="Kargo Adet">Kargo<br>Adet</th>
    <th>İsim</th>
    <th>Ürün</th>
    <th>Tutar</th>
    <th>Durum</th>
    <th>Not</th>
    <th>Sipariş Alan</th>
  `
  : `
    <th>S.No</th>
    <th class="cargo-count-column" aria-label="Kargo Adet">Kargo<br>Adet</th>
    <th>İsim</th>
    <th>Ürün</th>
    <th>Tutar</th>
    <th>Durum</th>
    <th>${shouldShowNoteColumn(currentTab) ? "Not" : "Kargo Kodu"}</th>
    <th>Sipariş Alan</th>
    <th>İşlem</th>
  `;

  labelOrderCells(head);
}

function toast(msg, ms=2500){
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function toggleLoadMore(visible){
  const btn = document.getElementById("loadMoreBtn");
  if(!btn) return;
  btn.style.display = visible ? "block" : "none";
  const lastButton=document.getElementById("lastOrderBtn");
  if(lastButton)lastButton.style.display=(currentTab==="bekleyen" && !cargoFilterGlobal
    && !document.getElementById("tabSearchInput")?.value.trim()
    && !document.getElementById("searchInput")?.value.trim()
    && document.querySelector("#ordersBody tr[data-order-id]"))?"block":"none";
}

// Sidebar menü tıklanınca otomatik kapanması (mobil)
document.querySelectorAll(".sidebar .menu li:not(.menu-more)").forEach(item => {
  item.addEventListener("click", () => {
    const sidebar = document.querySelector(".sidebar");
    if (sidebar.classList.contains("open")) {
      sidebar.classList.remove("open"); // KAPAT
    }
  });
});

function confirmModal({title, text, confirmText="Onayla", cancelText="Vazgeç"}){
  return new Promise(res=>{
    const root = document.getElementById("alertRoot");
    const wrap = document.createElement("div");
    wrap.className = "alert-backdrop";
    wrap.innerHTML = `
      <div class="alert-card">
        <div class="alert-title">${title}</div>
        <div class="alert-text">${(text||"").replace(/\n/g,"<br>")}</div>
        <div class="alert-actions">
          <button class="btn-ghost" id="cCancel">${cancelText}</button>
          <button class="btn-brand" id="cOk">${confirmText}</button>
        </div>
      </div>`;
    root.appendChild(wrap);
    const finish = value => { wrap.remove(); res(value); };
    wrap.dismiss = () => finish(false);
    wrap.querySelector("#cCancel").onclick = wrap.dismiss;
    wrap.querySelector("#cOk").onclick = () => finish(true);
  });
}

async function logout(){
  const { error } = await db.auth.signOut({ scope: "local" });
  if (error) return toast("Çıkış yapılamadı. Yeniden deneyin.");
  if(window.caches)await caches.delete("gazi-pdf-previews-v1").catch(()=>{});
  ["session", "firma", "rol", "print_order"].forEach(key => localStorage.removeItem(key));
  location.href = "login.html";
}


function formatDateTimeTR(iso) {
  if (!iso) return "-";

  const d = new Date(iso);
  if (isNaN(d)) return iso;

  const date = d.toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });

  const time = d.toLocaleTimeString("tr-TR", {
    hour: "2-digit",
    minute: "2-digit"
  });

  return `${date} • ${time}`;
}

/* ============================================================
   LİSTELEME
============================================================ */
let listRequest = 0;
let listLoading = false;
function applyTabFilter(q, tab=currentTab, operation=operationFilter, allCargo=false) {
  if(allCargo)return q.or("kargo_durumu.eq.Kargolandı,kargo_durumu.eq.Tamamlandı,isDelivered.eq.true,shipmentStatusCode.gt.0,kargo_takip_kodu.not.is.null,iade_kodu.not.is.null,and(shipmentStatus.not.is.null,shipmentStatus.neq.)");
  if(tab==="web") q=q.eq("is_web_order",true);
  if(tab==="bekleyen")   q = q.in("kargo_durumu",["Bekliyor","Hazırlandı"]);
  const deliveredFilter = "shipmentStatusCode.eq.5,isDelivered.eq.true,shipmentStatus.eq.Teslim_Edildi,shipmentStatus.eq.Teslim Edildi";
  if(tab==="kargolandi") {
    q = q.in("kargo_durumu",["Kargolandı","Tamamlandı"])
      .or("isDelivered.is.null,isDelivered.eq.false")
      .or("shipmentStatusCode.is.null,shipmentStatusCode.neq.5")
      .or("shipmentStatus.is.null,and(shipmentStatus.neq.Teslim_Edildi,shipmentStatus.neq.Teslim Edildi)");
  }
  if(tab==="tamamlandi") q = q.or(deliveredFilter);
  if(tab==="sorunlu") q=q.or([cargoStateFilter("failed"),cargoStateFilter("support")].join(","));
  if(tab==="iade") q=q.not("iade_kodu","is",null);
  if(tab==="iptal")      q = q.eq("kargo_durumu","İptal");

  return applyOperationFilter(q, operation);
}

// Dashboard and list share the same server-side predicates and session permissions.
const OPERATION_CARDS = {
  prepare: {tab:"bekleyen", title:"Bekleyen Siparişler"},
  label: {tab:"kargolandi", title:"Etiket Bekleyen Siparişler"},
  handover: {tab:"kargolandi", title:"DHL Teslim Alımı Bekleyen Siparişler"},
  attention: {tab:"sorunlu", title:"Müdahale Gereken Siparişler"},
  receipt: {tab:"dekont", title:"Dekont / Onay Bekleyen Siparişler"}
};
function applyOperationFilter(query, key){
  if(key==="missing")return query.in("siparis_no",missingOperationIds.length?missingOperationIds:[-1]);
  if(key==="receipt"){
    const ids=receiptApprovalIds;
    return ids.length?query.or(`dekont_bekliyor.eq.true,siparis_no.in.(${ids.join(",")})`):query.eq("dekont_bekliyor",true);
  }
  if(key!=="label" && key!=="handover")return query;
  query=query.or(cargoStateFilter("created"));
  return key==="handover"
    ? query.or("and(kargo_zpl.not.is.null,kargo_zpl.neq.),zpl_base64.like.JVBER%")
    : query.or("and(or(kargo_zpl.is.null,kargo_zpl.eq.),or(zpl_base64.is.null,zpl_base64.not.like.JVBER%)),etiket_yazdirma_sayisi.is.null,etiket_yazdirma_sayisi.eq.0");
}
let missingOperationIds=[],missingOperationActive=false,missingOperationBusy=false;
function renderMissingOperationNotice(){
  const slot=document.getElementById("missingOperationSlot");
  if(!slot)return;
  slot.innerHTML=missingOperationIds.length?`<button class="missing-operation-notice" type="button" onclick="openMissingOperationQueue()"><span aria-hidden="true">⚠</span><span>Eksik bilgili sipariş var<small>${missingOperationIds.length} bekleyen sipariş · Kontrol et</small></span></button>`:"";
}
async function openMissingOperationQueue(){
 const pending=setTab("bekleyen","missing"),request=listRequest;
 await pending;
 if(request!==listRequest||operationFilter!=="missing"||currentTab!=="bekleyen")return;
 const behavior=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';
 (document.querySelector('#ordersBody tr[data-order-id]')||document.querySelector('.table-wrapper'))?.scrollIntoView({behavior,block:'center'});
}
window.openMissingOperationQueue=openMissingOperationQueue;
function missingOperationNavigation(){
  return missingOperationActive&&missingOperationIds.length?`<div class="missing-operation-navigation"><span>Eksik bilgili ${missingOperationIds.length} bekleyen sipariş</span><button type="button" onclick="openNextMissingOperation()">Sıradaki ›</button></div>`:"";
}
async function openNextMissingOperation(){
  if(missingOperationBusy)return;
  if(!missingOperationIds.length){missingOperationActive=false;closeModal();toast("Eksik bilgili bekleyen sipariş kalmadı.");return;}
  missingOperationBusy=true;
  try{
    const index=missingOperationIds.indexOf(Number(selectedOrder?.siparis_no));
    const ids=[...missingOperationIds.slice(index+1),...missingOperationIds.slice(0,index+1)];
    for(const id of ids){
      const order=await openOrder(id,{missingQueue:true});
      if(!order)return;
      if(order.kargo_durumu==="Bekliyor"&&missingDeliveryFields(order).length){renderDetails();return;}
      missingOperationIds=missingOperationIds.filter(value=>value!==id);renderMissingOperationNotice();
    }
    missingOperationActive=false;closeModal();toast("Eksik bilgili bekleyen sipariş kalmadı.");
  }finally{missingOperationBusy=false;}
}
window.openNextMissingOperation=openNextMissingOperation;
let receiptApprovalIds=[];
let receiptApprovalQueue=null;
async function refreshReceiptApprovalQueue(){
  const {data,error}=await db.rpc("gazi_operation_approval_queue");
  if(error){receiptApprovalIds=[];receiptApprovalQueue=null;return error;}
  receiptApprovalIds=[...new Set((Array.isArray(data?.ids)?data.ids:[]).map(Number).filter(Number.isSafeInteger))];
  receiptApprovalQueue={count:Number(data?.count)||0,parcels:Number(data?.parcels)||0};
  return null;
}
let operationCountsLoading = false;
let operationCountsUpdatedAt = 0;
let operationCountsForceQueued = false;
async function refreshOperationCounts(force=true){
  const panel=document.getElementById("operationCounters");
  if(!panel)return;
  if(operationCountsLoading){if(force)operationCountsForceQueued=true;return;}
  if(!force && operationCountsUpdatedAt && Date.now()-operationCountsUpdatedAt<60000)return;
  operationCountsLoading=true;
  panel.setAttribute("aria-busy","true");
  let complete=true;
  try{
    const {data,error}=await db.rpc("gazi_operation_counts");
    const approvalQueueError=await refreshReceiptApprovalQueue();
    if(!error&&Array.isArray(data?.missing_pending_ids)){missingOperationIds=[...new Set(data.missing_pending_ids.map(Number).filter(Number.isSafeInteger))];renderMissingOperationNotice();}
    for(const [key,card] of Object.entries(OPERATION_CARDS)){
      const value=panel.querySelector(`[data-operation-count="${key}"]`);
      const parcelValue=panel.querySelector(`[data-operation-parcels="${key}"]`);
      if(error || (key==="receipt"&&approvalQueueError) || typeof data?.[key]!=="number" || typeof data?.[key+"_parcels"]!=="number"){
        complete=false;value.textContent="—";parcelValue.textContent="— parça";
        value.closest("button").title="Sayı alınamadı. Yenile düğmesiyle tekrar deneyin.";
      }else{
        const count=data[key]+(key==="receipt"?receiptApprovalQueue.count:0);
        const parcels=data[key+"_parcels"]+(key==="receipt"?receiptApprovalQueue.parcels:0);
        value.textContent=count.toLocaleString("tr-TR");
        parcelValue.textContent=parcels.toLocaleString("tr-TR")+" parça";
        value.closest("button").title=card.title+": "+count+" sipariş · "+parcels+" parça";
      }
    }
    operationCountsUpdatedAt=complete?Date.now():0;
  }catch{
    operationCountsUpdatedAt=0;
    for(const key of Object.keys(OPERATION_CARDS)){
      panel.querySelector(`[data-operation-count="${key}"]`).textContent="—";
      panel.querySelector(`[data-operation-parcels="${key}"]`).textContent="— parça";
    }
  }finally{
    operationCountsLoading=false;panel.setAttribute("aria-busy","false");
    if(operationCountsForceQueued){operationCountsForceQueued=false;void refreshOperationCounts(true);}
  }
}
async function openOperationQueue(key){
  const card=OPERATION_CARDS[key];
  if(!card)return;
  if(key==="receipt"){
    const error=await refreshReceiptApprovalQueue();
    if(error)toast("Onay bekleyenler yüklenemedi; dekont bekleyenler gösteriliyor.",6000);
  }
  setTab(card.tab,key);
  document.querySelector(".sidebar")?.classList.remove("open");
}
window.openOperationQueue=openOperationQueue;

// Orders needing label creation come first; saved labels follow, newest creation first. Count queues before ranges: an exhausted queue must never
// receive an offset beyond its last row (PostgREST PGRST103 / HTTP 416).
async function loadCargoLabelQueue(start, end){
  const query = (saved, head=false) => {
    let q=applyCargoFilter(applyTabFilter(db.from(LIST_TABLE)
      .select("*", {count:"exact", head})
      .or("kargo_durumu.is.null,kargo_durumu.neq.Silindi"),currentTab,operationFilter,cargoFilterGlobal));
    return saved
      ? q.or("and(kargo_zpl.not.is.null,kargo_zpl.neq.),zpl_base64.like.JVBER%")
      : q.or("kargo_zpl.is.null,kargo_zpl.eq.")
          .or("zpl_base64.is.null,zpl_base64.not.like.JVBER%");
  };
  // Capture the current tab/filter before the first await.
  const pendingRows=query(false), savedRows=query(true);
  const [pending,saved]=await Promise.all([query(false,true),query(true,true)]);
  if(pending.error||saved.error)return {error:pending.error||saved.error};
  const pendingCount=pending.count||0, savedCount=saved.count||0;
  const pendingTake=Math.max(0,Math.min(end+1,pendingCount)-start);
  const savedStart=Math.max(0,start-pendingCount);
  const savedTake=Math.max(0,Math.min(end-start+1-pendingTake,savedCount-savedStart));
  const requests=[];
  if(pendingTake)requests.push(pendingRows.order("liste_sira_no",{ascending:false}).order("siparis_no",{ascending:true}).range(start,start+pendingTake-1));
  if(savedTake)requests.push(savedRows.order("liste_etiket_tarihi",{ascending:false,nullsFirst:false}).order("liste_sira_no",{ascending:false}).order("siparis_no",{ascending:true}).range(savedStart,savedStart+savedTake-1));
  const pages=await Promise.all(requests);
  const error=pages.find(page=>page.error)?.error;
  return {data:pages.flatMap(page=>page.data||[]),error:error||null,count:pendingCount+savedCount};
}

async function loadOrders(reset=false, forceCounts=true, lastPage=false){
  if(reset)void refreshOperationCounts(forceCounts);
  if(document.getElementById("tabSearchInput")?.value.trim()) return searchOrders("tab",!reset);
  if(document.getElementById("searchInput")?.value.trim()) return searchOrders("all",!reset);
  syncCargoTools();
  const request = ++listRequest;
  const loadButton=document.getElementById("loadMoreBtn");
  listLoading=true;
  if(loadButton){loadButton.disabled=true;loadButton.textContent="Yükleniyor…";}
  try {
  const tbody = document.getElementById("ordersBody");
  if(reset && !lastPage){
    currentPage = 1;
    tbody.innerHTML = "";
  }

  renderTableHeader();
  updateListHeading(false, "Siparişler yükleniyor…");

  let q = db.from(LIST_TABLE).select("*", { count: "exact" })
    .or("kargo_durumu.is.null,kargo_durumu.neq.Silindi");

  q = applyTabFilter(q,currentTab,operationFilter,cargoFilterGlobal);

  q = applyCargoFilter(q);

  const start = lastPage ? 0 : (currentPage - 1) * PAGE_SIZE;
  const end = start + PAGE_SIZE - 1;

  const labelQueue = cargoFilterGlobal ? cargoFilter === "created" : currentTab === "kargolandi";
  const { data, error, count } = labelQueue
    ? await loadCargoLabelQueue(start, end)
    : await orderReturnQuery(q,currentTab === "iade" && !cargoFilterGlobal).order("liste_sira_no", { ascending: !lastPage && currentTab === "bekleyen" }).order("siparis_no", { ascending: !lastPage }).range(start, end);
  if (request !== listRequest) return;
  if(error){
    if(lastPage)throw error;
    if(!reset)currentPage=Math.max(1,currentPage-1);
    if(reset)tbody.innerHTML = `<tr><td colspan="${getColumnCount()}">Liste yüklenemedi. Yeniden deneyin.</td></tr>`;
    toast("Liste yüklenemedi: " + error.message,6000);
    toggleLoadMore(false);
    updateListHeading(false, "Liste yüklenemedi. Yeniden deneyin.");
    return;
  }

  const hasMore = !lastPage && (typeof count === "number"
    ? count > currentPage * PAGE_SIZE
    : data?.length === PAGE_SIZE);
  if(lastPage)data.reverse();

  if(!reset && (!data || data.length === 0)){
    toggleLoadMore(false);
    return toast("Gösterilecek başka kayıt yok.");
  }

  await loadReturnRefundStatuses(data);
  if(request!==listRequest)return;
  markExtras(data);
  renderTable(data, { append: !reset, hasMore });
  if(lastPage)tbody.querySelector("tr[data-order-id]:last-child")?.scrollIntoView({behavior:"smooth",block:"center"});
  void hydrateExtras(data,()=>tbody.isConnected!==false,tbody);
  updateListHeading(false, `${tbody.children.length} sipariş gösteriliyor · Toplam ${count ?? data.length} kayıt`);
  } catch(error) {
    if(request!==listRequest)return;
    if(!reset)currentPage=Math.max(1,currentPage-1);
    toast("Liste yüklenemedi. Yeniden deneyin.",6000);
    if(lastPage)updateListHeading(false,"Son sipariş yüklenemedi. Yeniden deneyin.");
  } finally {
    if(request===listRequest){
      listLoading=false;
      if(loadButton){loadButton.disabled=false;loadButton.textContent="Daha Fazla";}
    }
  }
}

function needsCargoLabelRetry(order){
  return !["sending","sent","uncertain","historical"].includes(order?.sube_etiket_durumu)
    && order?.kargo_durumu==="Kargolandı"
    && !!(order.orderinvoiceid || order.kargo_takip_kodu)
    && !hasCargoLabel(order)
    && cargoEnvironment(order)!=="test";
}


const customerNotes = new Map();
const customerNoteOrderIds = new Map();
function customerNotePhone(value){return String(value||"").replace(/\D/g,"").replace(/^90/,"").replace(/^0/,"");}
async function loadCustomerNotes(rows){
  if(!rows?.length)return;
  const ids=[...new Set(rows.map(o=>Number(o.musteri_no)).filter(n=>Number.isSafeInteger(n)&&n>0))];
  ids.forEach(id=>customerNotes.delete(id));
  const missing=rows.filter(o=>!Number(o.musteri_no));
  const phones=[...new Set(missing.flatMap(o=>{const n=customerNotePhone(o.musteri_tel);return /^5\d{9}$/.test(n)?[String(o.musteri_tel),n,"0"+n,"90"+n,"+90"+n]:[];}))];
  const reads=[];
  if(ids.length)reads.push(db.from("musteriler").select("musteri_no,musteri_tel,not").in("musteri_no",ids));
  if(phones.length)reads.push(db.from("musteriler").select("musteri_no,musteri_tel,not").in("musteri_tel",phones));
  const results=await Promise.all(reads.map(q=>Promise.resolve(q).catch(error=>({data:null,error}))));let failed=false;const customers=[];
  for(const r of results){if(r.error){failed=true;continue;}for(const c of r.data||[]){customerNotes.set(Number(c.musteri_no),c);customers.push(c);}}
  for(const o of rows){
    const number=Number(o.musteri_no);
    if(number>0){customerNoteOrderIds.set(Number(o.siparis_no),number);o._customerNoteUnavailable=failed&&!customers.some(c=>Number(c.musteri_no)===number);}
    else{o._customerNoteUnavailable=failed;const matches=customers.filter(c=>customerNotePhone(c.musteri_tel)===customerNotePhone(o.musteri_tel));const unique=[...new Set(matches.map(c=>Number(c.musteri_no)))];customerNoteOrderIds.delete(Number(o.siparis_no));if(unique.length===1)customerNoteOrderIds.set(Number(o.siparis_no),unique[0]);}
  }
}
function customerNoteRecord(order){const id=Number(order?.musteri_no)||customerNoteOrderIds.get(Number(order?.siparis_no));return customerNotes.get(id);}
function customerNoteCard(order){
  if(!["bekleyen","kargolandi"].includes(currentTab))return "";
  const note=String(customerNoteRecord(order)?.not||"").trim();
  if(!note)return "";
  return `<button type="button" class="customer-note-card" title="${escapeHtml(note)}" onclick="event.stopPropagation();openOrder(${Number(order.siparis_no)})"><span>Müşteri notu</span><strong>${escapeHtml(note)}</strong></button>`;
}
function customerNoteDetail(order){
  const customer=customerNoteRecord(order),note=String(customer?.not||"");
  const unavailable=order._customerNoteUnavailable===true;
  return `<section class="detail-group customer-note-panel"><div class="customer-note-heading"><strong>Müşteri notu</strong><span>Kalıcı · tüm siparişlerde</span>${isGaziAdmin&&customer&&!unavailable?'<button type="button" onclick="editCustomerNote()">'+(note.trim()?"Düzenle":"Not ekle")+'</button>':""}</div>${note.trim()?`<p class="customer-note-content">${escapeHtml(note)}</p>`:""}${unavailable?'<p class="customer-note-content">Müşteri notu alınamadı. Siparişi yeniden açın.</p>':!customer?'<p class="customer-note-content">Müşteri kaydı eşleştirilemedi.</p>':""}${isGaziAdmin&&customer&&!unavailable?`<form id="customerNoteForm" hidden onsubmit="event.preventDefault();saveCustomerNote(this)"><label for="customerNoteInput">Bu müşterinin tüm siparişlerinde görünür</label><textarea id="customerNoteInput" name="note" rows="3" maxlength="10000">${escapeHtml(note)}</textarea><div><button type="submit">Müşteri notunu kaydet</button><button type="button" onclick="this.closest('form').hidden=true">Vazgeç</button></div><p role="status"></p></form>`:""}</section>`;
}
window.editCustomerNote=function(){const form=document.getElementById("customerNoteForm");if(form){form.hidden=!form.hidden;if(!form.hidden)form.elements.namedItem("note").focus();}};
window.saveCustomerNote=async function(form){
  const order=selectedOrder,customer=customerNoteRecord(order);
  if(!isGaziAdmin||!customer||form.dataset.saving)return;
  const id=Number(customer.musteri_no),note=form.elements.namedItem("note").value.trim()||null;
  const button=form.querySelector('[type="submit"]'),status=form.querySelector('[role="status"]');
  form.dataset.saving="true";button.disabled=true;status.textContent="Kaydediliyor…";
  try{
    let q=db.from("musteriler").update({not:note}).eq("musteri_no",id);
    q=customer.not===null?q.is("not",null):q.eq("not",customer.not);
    const {data,error}=await q.select("musteri_no,musteri_tel,not").maybeSingle();
    if(error)throw error;
    if(!data)throw Error("Müşteri notu başka bir yerde değişmiş olabilir. Siparişi yeniden açıp kontrol edin.");
    customerNotes.set(id,data);toast("Müşteri notu kaydedildi. Tüm siparişlerinde görünecek.",5000);
    const inTab=!!document.getElementById("tabSearchInput")?.value.trim();
    if(inTab||document.getElementById("searchInput")?.value.trim())await searchOrders(inTab?"tab":"all");else await loadOrders(true);
    if(selectedOrder?.siparis_no===order.siparis_no)renderDetails();
  }catch(error){status.textContent=error.message||"Müşteri notu kaydedilemedi.";}
  finally{delete form.dataset.saving;button.disabled=false;}
};

function orderDateMarkup(value) {
  // The order timestamp has no timezone; retain its recorded calendar date.
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(String(value ?? "").trim());
  if (!match) return "";
  const iso = match.slice(1).join("-");
  const date = new Date(iso + "T00:00:00Z");
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return "";
  const label = date.toLocaleDateString("tr-TR", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "UTC"
  });
  return `<span class="order-date"><span>Sipariş ·</span> <time datetime="${iso}">${escapeHtml(label)}</time></span>`;
}


function hasZeroOrderTotal(value) {
  if (typeof value === "number") return Number.isFinite(value) && value === 0;
  if (typeof value !== "string" || !value.trim()) return false;
  const amount = value.trim().replace(/\s*(?:TL|TRY|₺)\s*$/i, "").replace(/\s/g, "");
  return /^[+-]?0+(?:[.,]0+)*$/.test(amount);
}



function orderTakerPhoneKey(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 10) return "90" + digits;
  if (digits.length === 11 && digits.startsWith("0")) return "90" + digits.slice(1);
  return digits;
}

function orderTakerPhoneSlot(value) {
  const label = String(value ?? "").trim();
  if (!label || label === "-" || label === "—") return "—";
  const key = orderTakerPhoneKey(label);
  if (key.length < 10 || key.length > 15) {
    return `<span class="order-taker-phone">${escapeHtml(label)}</span>`;
  }
  let hash = 2166136261;
  for (const digit of key) hash = Math.imul(hash ^ digit.charCodeAt(0), 16777619) >>> 0;
  const hue = (hash % 36000) / 100;
  const number = key.startsWith("90") && key.length === 12 ? "+" + key : (label.startsWith("+") ? "+" : "") + key;
  return `<a class="order-taker-phone" style="--phone-hue:${hue}" href="tel:${number}" onclick="event.stopPropagation()" aria-label="Sipariş alan kişiyi ara: ${escapeHtml(label)}">${escapeHtml(label)}</a>`;
}


function orderTakerMarkup(order) {
  if (order.is_web_order === true) return '<span class="order-taker-person">Web Sitesi · Ortak</span>';
  const phone = String(order.siparis_tel ?? "").trim();
  const name = String(order.siparis_alan ?? "").trim();
  const nameIsPhone = /^[+\d\s().-]+$/.test(name);
  // Siparişi alan bilgisi sipariş oluşturulurken kaydedilir; düzenleme alanlarındaki telefon değişse bile bu bilgi esas alınır.
  if (name && !nameIsPhone && name !== "-" && name !== "—") return `<span class="order-taker-person">${escapeHtml(name)}</span>`;
  const sourcePhone = nameIsPhone ? name : phone;
  const key = orderTakerPhoneKey(sourcePhone);
  const displayName = orderTakerNames.get(key);
  if (displayName) {
    return `<a class="order-taker-person" href="tel:+${key}" title="${escapeHtml(sourcePhone)}" onclick="event.stopPropagation()">${escapeHtml(displayName)}</a>`;
  }
  return `<span class="order-taker-person order-taker-person--unknown">${escapeHtml(name || phone || "—")}</span>`;
}

async function loadOrderTakerNames() {
  if (!isGaziAdmin) return [];
  const {data,error} = await db.from("gazi_order_takers").select("phone,display_name").order("phone");
  if (error) throw error;
  orderTakerNames.clear();
  for (const row of data || []) if (row.display_name) orderTakerNames.set(row.phone,row.display_name);
  return data || [];
}

async function openOrderTakerSettings() {
  if (!isGaziAdmin) return;
  let rows;
  try { rows = await loadOrderTakerNames(); } catch { return toast("Telefon tanımları yüklenemedi. Yeniden deneyin."); }
  const root = document.getElementById("alertRoot");
  const wrap = document.createElement("div");
  wrap.className = "alert-backdrop";
  wrap.innerHTML = `
    <section class="alert-card taker-settings" role="dialog" aria-modal="true" aria-labelledby="takerSettingsTitle">
      <div class="taker-settings-heading"><h2 id="takerSettingsTitle">Telefon / Kişi Tanımları</h2><button type="button" data-close aria-label="Kapat">×</button></div>
      <p>Numarayı kullanan kişinin adını yaz. Siparişlerde bu isim görünecek.</p>
      <div class="taker-settings-rows"></div>
    </section>`;
  const finish = () => wrap.remove();
  wrap.dismiss = finish;
  wrap.querySelector("[data-close]").onclick = finish;
  wrap.addEventListener("click", e => { if(e.target === wrap) finish(); });
  const container = wrap.querySelector(".taker-settings-rows");
  const addRow = (phone="",displayName="") => {
    const form = document.createElement("form");
    form.className = "taker-settings-row";
    form.innerHTML = `<label>Telefon<input name="phone" type="tel" value="${escapeHtml(phone)}" ${phone ? "readonly" : ""} placeholder="Yeni telefon" required></label><label>İsim<input name="display_name" value="${escapeHtml(displayName || "")}" maxlength="80" placeholder="Kişinin adı"></label><button type="submit">Kaydet</button><span class="taker-row-status" role="status"></span>`;
    form.addEventListener("submit",async e=>{
      e.preventDefault();
      const input = form.elements.namedItem("phone");
      const key = orderTakerPhoneKey(input.value);
      const name = form.elements.namedItem("display_name").value.trim();
      const status = form.querySelector(".taker-row-status");
      if(!/^[0-9]{10,15}$/.test(key)) { status.textContent="Geçerli telefon yazın."; return; }
      const button = form.querySelector("button");
      button.disabled=true; status.textContent="Kaydediliyor…";
      try {
        const {error}=await db.from("gazi_order_takers").upsert({phone:key,display_name:name || null},{onConflict:"phone"});
        if(error) throw error;
        await loadOrderTakerNames();
        input.value=key; input.readOnly=true;
        status.textContent="Kaydedildi";
        if(!phone) { phone=key; addRow(); }
        await loadOrders(true);
        if(selectedOrder && document.getElementById("orderModal").style.display==="flex") renderDetails();
      } catch { status.textContent="Kaydedilemedi. Yeniden deneyin."; }
      finally {button.disabled=false;}
    });
    container.appendChild(form);
  };
  for(const row of rows) addRow(row.phone,row.display_name);
  addRow();
  root.appendChild(wrap);
  wrap.querySelector('input[name="display_name"]')?.focus();
}
function orderLifecycleStage(order) {
  const stage = String(order?.kargo_durumu || "").trim();
  if (["İptal", "Silindi", "İade"].includes(stage)) return stage;
  if (order?.isDelivered === true || Number(order?.shipmentStatusCode) === 5) return "Tamamlandı";
  return stage === "Hazırlandı" ? "Bekliyor" : stage || "Aşama belirtilmemiş";
}

function orderStageBadge(order) {
  let stage = orderLifecycleStage(order);
  const code = Number(order?.shipmentStatusCode);
  const movement = String(order?.shipmentStatus || "").replace(/_/g, " ").trim();
  if (!["İptal", "Silindi"].includes(stage)) {
    if (order?.iade_kodu || code === 7 || movement === "Geri Geliyor") stage = "İade";
    else if (stage === "Kargolandı" && ([6, 8].includes(code) || ["Teslim Edilemedi", "Destek Gerekiyor"].includes(movement))) stage = "Sorunlu";
  }
  const states = {
    "Bekliyor": ["Bekleyenler", "waiting"],
    "Kargolandı": ["Kargolandı", "shipped"],
    "Tamamlandı": ["Tamamlananlar", "completed"],
    "İade": ["İade", "return"],
    "İptal": ["İptal", "cancelled"],
    "Sorunlu": ["Sorunlu Siparişler", "problem"]
  };
  const [label, tone] = states[stage] || [stage, "unknown"];
  const delivery = order?.teslim_sekli_kontrol === true ? '<span class="order-stage-badge order-stage-badge--problem">Teslim şekli kontrol</span>' : order?.subeden_teslim === true ? '<span class="order-stage-badge order-stage-badge--prepared">Şubeden teslim</span>' : '';
  const split = order?.bolunme_ana_siparis_no ? '<span class="order-stage-badge order-stage-badge--split">Bölünmüş sipariş</span>' : '';
  return `<span class="order-stage-badge order-stage-badge--${tone}" aria-label="Sipariş durumu: ${escapeHtml(label)}">${escapeHtml(label)}</span>${split}${delivery}${branchLabelBadge(order)}`;
}

function missingDeliveryFields(order){
  const empty=value=>!String(value??"").trim();
  const fields=[];
  if(order.teslim_sekli_kontrol===true||order.subeden_teslim==null||/^(teslim( şekli)? seç(in|iniz)?|seç(in|iniz)?)$/i.test(String(order.teslim_subesi??" ").trim().toLocaleLowerCase("tr-TR")))fields.push("Teslim şekli seçilmeli");
  if(empty(order.sehir))fields.push("İl eksik");
  if(empty(order.ilce))fields.push("İlçe eksik");
  if(empty(order.sehir_kodu))fields.push("İl kodu eksik");
  if(empty(order.ilce_kodu))fields.push("İlçe kodu eksik");
  if(order.subeden_teslim===true){
    if(empty(order.teslim_subesi)||/^(dhl( kargo)?( şubesi)?|kargo( şubesi)?|şube( seç(in|iniz)?)?|teslim alınacak (dhl )?şube(si)?|seç(in|iniz)?)$/i.test(String(order.teslim_subesi).trim().replace(/\s+/g," ").toLocaleLowerCase("tr-TR")))fields.push("Teslim şubesi eksik");
  }else if(empty(order.adres))fields.push("Adres eksik");
  return fields;
}
function deliveryWarning(order){
  const fields=missingDeliveryFields(order);
  return fields.length?`<div class="order-data-warning"><strong><span aria-hidden="true">⚠</span> Eksik teslimat bilgisi</strong><span class="order-data-warning-fields">${fields.map(label=>`<span class="order-field-missing">${label}</span>`).join("")}</span></div>`:"";
}

function mobileOrderInfo(order){
  const phone=String(order.musteri_tel||order.siparis_tel||"").trim();
  const dial=phone.replace(/[^\d+]/g,"");
  const place=[order.sehir,order.ilce].map((value,i)=>String(value??"").trim()?escapeHtml(value):`<span class="order-field-missing">${i===0?"İl eksik":"İlçe eksik"}</span>`).join(" / ");
  const kg=CargoWeights.display(order.kargo_kg,order.kargo_adet);
  const field=(label,value)=>value?`<div class="order-mobile-field"><span>${label}</span><strong>${value}</strong></div>`:"";
  return `<div class="order-mobile-info">${field("Telefon",phone?`<a href="tel:${escapeHtml(dial)}">${escapeHtml(phone)}</a>`:"")}${field("İl / İlçe",place)}${field("KG",kg?`${escapeHtml(kg)} kg`:"")}${field("Ödeme",escapeHtml(order.odeme_sekli||"Belirtilmemiş"))}</div>
    ${order.adres?`<p class="order-mobile-address">${escapeHtml(order.adres)}</p>`:""}
    <span class="order-mobile-delivery${order.subeden_teslim===true?" order-mobile-delivery--branch":""}">${order.subeden_teslim===true?"Şubeden teslim"+(order.teslim_subesi?" · "+escapeHtml(order.teslim_subesi):""):"Adrese teslim"}</span>
    <details class="card-original-message"><summary>Orjinal mesaj <span class="disclosure-action"></span></summary><div class="original-message-text">${escapeHtml(order.whatsapp_message_text===undefined?"Mesajı görmek için açın.":order.whatsapp_message_text||"Bu siparişin orijinal mesajı kayıtlı değil.")}</div></details>`;
}
function bindOrderCardSwipe(row){
  let start=null;
  row.addEventListener("pointerdown",event=>{
    if(!window.matchMedia("(max-width: 1200px)").matches||event.button>0||event.target.closest("button,a,details,input,textarea,select"))return;
    start={x:event.clientX,y:event.clientY,time:Date.now()};
  },{passive:true});
  row.addEventListener("pointercancel",()=>{start=null;},{passive:true});
  row.addEventListener("pointerup",event=>{
    const from=start;start=null;if(!from)return;
    const dx=event.clientX-from.x,dy=event.clientY-from.y;
    if(dx>=65&&dx>Math.abs(dy)*2&&Date.now()-from.time<800){
      row.dataset.swipeUntil=String(Date.now()+500);
      const panel=row.querySelector(".card-original-message");
      if(panel)panel.open=true;
    }
  },{passive:true});
}


const operationSupportOrders = new Map();
let operationSupportToken=0;
function needsSupportExplanation(o){return currentTab==='sorunlu'||['failed','support'].includes(cargoStatusInfo(o).key);}
async function loadOperationSupportNotes(rows){
 const eligible=rows.filter(needsSupportExplanation);
 const tokens=new Map(eligible.map(o=>{o._supportToken=++operationSupportToken;operationSupportOrders.set(Number(o.siparis_no),o);return [o,o._supportToken];}));
 for(let start=0;start<eligible.length;start+=100){
  const batch=eligible.slice(start,start+100);
  const {data,error}=await db.rpc('seller_support_notes',{p_order_ids:batch.map(o=>Number(o.siparis_no))});
  for(const o of batch){if(o._supportToken!==tokens.get(o))continue;o._supportLoaded=!error;if(!error)o.support_note=data?.[String(o.siparis_no)]||null;}
  if(error)throw error;
 }
}
function operationSupportButton(o){
 if(!needsSupportExplanation(o))return '';
 const saved=!!String(o.support_note?.note||'').trim(),state=!o._supportLoaded?'unknown':saved?'saved':'missing';
 const label=!o._supportLoaded?'Satış ekibi açıklamasını yükle':saved?'Satış ekibi açıklaması var':'Satış ekibi açıklaması yok';
 return `<button type="button" class="operation-support-note operation-support-note--${state}" data-support-order="${Number(o.siparis_no)}" title="${label}" aria-label="${label}" onclick="event.stopPropagation();openOperationSupportNote(${Number(o.siparis_no)},this)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 3h14v14H9l-4 4V3Z"/><path d="M8 7h8M8 11h6"/></svg></button>`;
}
let operationSupportDialogRequest=0;
async function openOperationSupportNote(id,button){
 const o=operationSupportOrders.get(Number(id));if(!o)return;
 const root=document.getElementById('alertRoot');if(!root)return;
 const request=++operationSupportDialogRequest;
 root.querySelectorAll('.alert-backdrop').forEach(n=>n.remove());
 const wrap=document.createElement('div');wrap.className='alert-backdrop';
 wrap.innerHTML=`<section class="alert-card operation-support-dialog" role="dialog" aria-modal="true" aria-labelledby="operationSupportTitle"><div class="alert-title" id="operationSupportTitle">Satış ekibi açıklaması · #${Number(id)}</div><p>${escapeHtml(o.ad_soyad||'')}</p><div class="operation-support-content" role="status">Açıklama yükleniyor…</div><div class="alert-actions"><button type="button" class="btn-brand" data-support-close>Kapat</button></div></section>`;
 const close=()=>{operationSupportDialogRequest++;wrap.remove();const target=root.ownerDocument.querySelector(`[data-support-order="${Number(id)}"]`);if(target)target.focus();};
 wrap.querySelector('[data-support-close]').onclick=close;
 wrap.onclick=e=>{if(e.target===wrap)close();};wrap.onkeydown=e=>{if(e.key==='Escape')close();if(e.key==='Tab'){e.preventDefault();wrap.querySelector('button').focus();}};
 root.appendChild(wrap);wrap.querySelector('button').focus();
 const content=wrap.querySelector('.operation-support-content');
 try{
  const {data,error}=await db.rpc('seller_support_notes',{p_order_ids:[Number(id)]});if(error)throw error;
  if(request!==operationSupportDialogRequest||!wrap.isConnected)return;
  const note=data?.[String(id)];content.textContent=note?.note||'Satış ekibi henüz açıklama eklememiş.';
  if(note?.updated_at){const time=document.createElement('small');time.textContent='Son güncelleme: '+new Date(note.updated_at).toLocaleString('tr-TR');content.after(time);}
  o.support_note=note||null;o._supportLoaded=true;o._supportToken=++operationSupportToken;
  if(button?.isConnected)button.outerHTML=operationSupportButton(o);
 }catch(error){if(wrap.isConnected)content.textContent='Açıklama alınamadı. Kapatıp yeniden deneyin.';}
}

let extrasToken=0;
function markExtras(rows,kinds=['history','receipts','note','support']){for(const o of rows){o._extrasToken=++extrasToken;for(const kind of kinds)o['_loading_'+kind]=true;}}
function extraContent(o,kind){
 if(o['_loading_'+kind])return kind==='support'?operationSupportButton(o):kind==='note'?'':`<small role="status">${kind==='history'?'Sipariş geçmişi':kind==='receipts'?'Dekont durumu':'Müşteri notu'} yükleniyor…</small>`;
 const renderers={history:()=>CustomerOrderHistory.markup(o),receipts:()=>OrderReceipts.badge(o),note:()=>customerNoteCard(o),noteDetail:()=>customerNoteDetail(o),support:()=>operationSupportButton(o)};return renderers[kind]();
}
function extraSlot(o,kind){if(!o['_loading_'+kind])return extraContent(o,kind);return `<span class="order-extra" style="display:contents" data-order-extra="${kind}:${Number(o.siparis_no)}:${o._extrasToken}">${extraContent(o,kind)}</span>`;}
async function hydrateExtras(rows,isCurrent,root,kinds=['history','receipts','note','support']){
 const loaders={history:()=>CustomerOrderHistory.load(db,rows),receipts:()=>OrderReceipts.load(db,rows),note:()=>loadCustomerNotes(rows),noteDetail:()=>loadCustomerNotes(rows),support:()=>loadOperationSupportNotes(rows)};
 await Promise.allSettled(kinds.map(async kind=>{
  try{await loaders[kind]();}catch(error){console.warn('Ek sipariş bilgisi alınamadı',kind);}
  for(const o of rows)o['_loading_'+kind]=false;
  if(!isCurrent())return;
  for(const o of rows)for(const slot of root.querySelectorAll(`[data-order-extra="${kind}:${Number(o.siparis_no)}:${o._extrasToken}"]`)){
   slot.outerHTML=extraContent(o,kind);
  }
  if(kind==='receipts'){
   for(const o of rows){
    const id=Number(o.siparis_no),orderRow=root.querySelector(`tr[data-order-id="${id}"]`);
    const cargoBadge=orderRow?.querySelector('.shipping-control-badge');
    if(!orderRow||!cargoBadge)continue;
    let badgeRow=root.querySelector(`tr.order-shipping-extra-row[data-order-id="${id}"]`);
    if(!badgeRow){
     badgeRow=document.createElement('tr');badgeRow.className='order-shipping-extra-row';badgeRow.dataset.orderId=String(id);
     const cell=document.createElement('td');cell.colSpan=getColumnCount();
     const strip=document.createElement('div');strip.className='order-shipping-extra-strip';
     cell.appendChild(strip);badgeRow.appendChild(cell);orderRow.insertAdjacentElement('afterend',badgeRow);
    }
    const strip=badgeRow.querySelector('.order-shipping-extra-strip');
    for(const badge of orderRow.querySelectorAll('.shipping-control-badge'))strip.appendChild(badge);
   }
  }
 }));
}

function renderTable(rows, { append=false, hasMore } = {}){
  const tbody = document.getElementById("ordersBody");
  if(!tbody) return;

  if(!append) tbody.innerHTML = "";

  if(!rows || rows.length===0){
    if(!append) tbody.innerHTML = `<tr><td colspan="${getColumnCount()}">Kayıt bulunamadı</td></tr>`;
    toggleLoadMore(false);
    return;
  }

  rows.forEach(o=>{
    const tr = document.createElement("tr");
    tr.dataset.orderId=String(o.siparis_no);
    if(missingDeliveryFields(o).length)tr.classList.add("order-has-missing-data");
    if (hasZeroOrderTotal(o.toplam_tutar)) tr.classList.add("order-zero-total");
    if (OrderSplit.over(o)) tr.classList.add("order-over-cod");

    const orderStage = orderLifecycleStage(o);
    const canLabel = canPrintCargoLabel(o);

    const isTrackingTab = ["kargolandi", "tamamlandi", "sorunlu", "iade"].includes(currentTab);

    const isPendingTab = ["bekleyen","web"].includes(currentTab);
  const retryLabel = false;
  if(retryLabel) tr.classList.add("cargo-label-retry");

  const actionBtn = (orderStage === "Tamamlandı" || orderStage === "İade")
    ? returnOrderActions(o)
    : "";

const errorPreview = isPendingTab && o.gonder_hata_bilgisi
  ? `<button class="error-chip"
        data-error="${escapeHtml(o.gonder_hata_bilgisi ?? "")}"
        onclick="event.stopPropagation(); showErrorDetail(this.dataset.error)">
        <span class="error-chip__label">Kargo hatası</span>
        <span class="error-chip__text">${escapeHtml(shortenError(o.gonder_hata_bilgisi))}</span>
     </button>`
  : actionBtn;


// Not chip'i (Hata chip'i ile aynı class)
const noteChip = o.notlar ? `
  <button class="error-chip"
      data-note="${escapeHtml(o.notlar ?? "")}"
      onclick="event.stopPropagation(); showNoteDetail(this.dataset.note)">
      <span class="error-chip__label">Not</span>
      <span class="error-chip__text">${escapeHtml(shortenNote(o.notlar, 20))}</span>
  </button>
` : "—";

tr.innerHTML = isPendingTab
  ? `
    <td>${o.siparis_no}${OrderSplit.related(o)}</td>
    <td>${orderStage === "Bekliyor" ? `<div class="order-primary-actions"><button type="button" class="btn-direct-cargo" onclick="event.stopPropagation(); directShipFromList(${Number(o.siparis_no)}, this)">Kargola</button>${errorPreview===actionBtn?"":errorPreview}</div>` : actionBtn}</td>
    <td class="cargo-count-column">${cargoCountBadge(o.kargo_adet)}</td>
    <td><div class="order-customer-meta"><span class="order-customer-name" title="${escapeHtml(o.ad_soyad)}">${escapeHtml(o.ad_soyad)}</span>${orderDateMarkup(o.tarih)}</div>${deliveryWarning(o)}${extraSlot(o,'history')}${extraSlot(o,'receipts')}${extraSlot(o,'note')}</td>
    <td>
  <span class="order-product-limit"
        title="${escapeHtml(parseProduct(o.urun_bilgisi))}">
    ${escapeHtml(parseProduct(o.urun_bilgisi))}
  </span>
</td>

    <td><span class="order-total-amount">${escapeHtml(OrderSplit.formatAmount(o.toplam_tutar))} <small>TL</small></span>${OrderSplit.button(o)}</td>
    <td class="order-status-cell">${orderStageBadge(o)}</td>
    <td>${noteChip}</td>
    <td><span class="order-taker-support">${orderTakerMarkup(o)}${extraSlot(o,'support')}</span></td>
  `
  : `
    <td>${o.siparis_no}${OrderSplit.related(o)}</td>
    <td class="cargo-count-column">${cargoCountBadge(o.kargo_adet)}</td>
    <td><div class="order-customer-meta"><span class="order-customer-name" title="${escapeHtml(o.ad_soyad)}">${escapeHtml(o.ad_soyad)}</span>${orderDateMarkup(o.tarih)}</div>${deliveryWarning(o)}${extraSlot(o,'history')}${extraSlot(o,'receipts')}${extraSlot(o,'note')}</td>
    <td>
  <span class="order-product-limit"
        title="${escapeHtml(parseProduct(o.urun_bilgisi))}">
    ${escapeHtml(parseProduct(o.urun_bilgisi))}
  </span>
</td>

    <td><span class="order-total-amount">${escapeHtml(OrderSplit.formatAmount(o.toplam_tutar))} <small>TL</small></span>${OrderSplit.button(o)}</td>
<td class="order-status-cell">${orderStageBadge(o)}${isTrackingTab && ["Kargolandı","Tamamlandı","İade"].includes(orderStage) ? ` ${cargoStatusBadge(o)}` : ""}</td>

<td>
  ${
    shouldShowNoteColumn(currentTab)
      ? noteChip
      : escapeHtml(o.kargo_takip_kodu ?? "-")
  }
</td>

<td><span class="order-taker-support">${orderTakerMarkup(o)}${extraSlot(o,'support')}</span></td>
<td>${errorPreview}${currentTab === "kargolandi" && ["sent","uncertain","historical"].includes(o.sube_etiket_durumu) ? branchLabelButton(o) : ""}${currentTab === "kargolandi" && canLabel ? `<button type="button" class="btn-cargo-label ${hasCargoLabel(o)?"cargo-label-print":"cargo-label-create"}" data-label-operation="${hasCargoLabel(o)?"print":"create"}" onclick="event.stopPropagation(); retryCargoLabel(${Number(o.siparis_no)}, this)">${cargoLabelButtonText(o)}</button>` : ""}</td>

  `;

labelOrderCells(tr);
const mobileInfo=document.createElement("td");
mobileInfo.className="order-mobile-extra";
mobileInfo.innerHTML=mobileOrderInfo(o);
tr.appendChild(mobileInfo);
bindOriginalMessage(o,mobileInfo.querySelector(".card-original-message"));
bindOrderCardSwipe(tr);
tr.tabIndex=0;
tr.setAttribute("aria-label", `${o.siparis_no} numaralı siparişin detayını aç`);
tr.addEventListener("keydown", (event)=>{
  if(event.target===tr && ["Enter"," "].includes(event.key)){
    event.preventDefault();
    openOrder(o.siparis_no);
  }
});
// Satır tıklama kontrolü (chip'e tıklayınca detay açılmasın)
tr.addEventListener("click", (e)=>{
  if(Number(tr.dataset.swipeUntil||0)>Date.now())return;
  if (
    e.target.closest("button,a,details,input,textarea,select") ||
    e.target.closest(".error-chip")
  ) return;
  openOrder(o.siparis_no);
});


if(o.is_web_order===true)tr.classList.add("order-web-source");
tbody.appendChild(tr);
});

  if(typeof hasMore === "boolean") toggleLoadMore(hasMore);
  syncSingleLabelCreateButtons();
}

function parseProduct(v){
  if(!v) return "-";
  if(Array.isArray(v)) return v.join(", ");
  v = String(v);
  try{
    if(v.startsWith("[") && v.endsWith("]")) return JSON.parse(v).join(", ");
  }catch{}
  return v;
}

function shortenError(text, max=55){
  if(!text) return "Hata bilgisi yok";
  const raw=String(text);
  let detail;
  try{detail=JSON.parse(raw);}catch{detail=null;}
  if(!detail||typeof detail!=="object")return raw.length<=max?raw:raw.slice(0,max)+"...";
  const find=(value,keys,depth=0)=>{
    if(!value||typeof value!=="object"||depth>5)return "";
    for(const key of keys){const found=value[key];if(found!==undefined&&found!==null&&String(found).trim())return String(found).trim();}
    for(const child of Object.values(value)){const found=find(child,keys,depth+1);if(found)return found;}
    return "";
  };
  const code=find(detail,["errorCode","error_code","ErrorCode","code","Code","statusCode","status_code"]);
  const message=find(detail,["message","description","Message","Description","title","error"]);
  const summary=[code&&`Kod ${code}`,message].filter(Boolean).join(": ")||raw;
  return summary.length<=max?summary:summary.slice(0,max-3)+"...";
}
function shortenNote(text, max = 40){
  if (!text) return "";
  return text.length <= max ? text : text.slice(0, max) + "...";
}


function escapeHtml(str=""){
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function showNoteDetail(note = "") {
  console.log("NOT CLICK:", note); // 🔥 DEBUG (bunu görmelisin)

  if (!note) {
    toast("Not bilgisi yok");
    return;
  }

  const root = document.getElementById("alertRoot");
  if (!root) {
    alert(note); // fallback
    return;
  }

  // varsa eskisini kapat
  root.querySelectorAll(".alert-backdrop").forEach(n => n.remove());

  const wrap = document.createElement("div");
  wrap.className = "alert-backdrop";
  wrap.innerHTML = `
    <div class="alert-card">
      <div class="alert-title">📝 Sipariş Notu</div>
      <div class="alert-text">
        <textarea class="error-detail-text" readonly>${escapeHtml(note)}</textarea>
      </div>
      <div class="alert-actions">
        <button class="btn-brand" id="noteCloseBtn">Kapat</button>
      </div>
    </div>
  `;

  root.appendChild(wrap);

  wrap.querySelector("#noteCloseBtn").onclick = () => wrap.remove();
}


/* ============================================================
   KARGO SORGULAMA
============================================================ */
function openTrackingUrl(url){
  if(!url) return toast("Kargo sorgulama linki yok.");
  try { const safe = new URL(url); if(safe.protocol !== "https:") throw new Error(); window.open(safe.href, "_blank", "noopener,noreferrer"); }
  catch { toast("Kargo takip bağlantısı geçersiz."); }
}

function returnLabelUrl(value){
  try {
    const url=new URL(value);
    return url.protocol==="https:" && url.hostname==="mn.tc" && !url.username && !url.password && !url.port
      && url.pathname==="/" && /^[A-Za-z0-9]+$/.test(url.searchParams.get("rtnid")||"") ? url.href : "";
  } catch { return ""; }
}
function returnImageUrl(reference,value){
  const url=returnLabelUrl(value);
  return url ? "/iade-fisi.html?"+new URLSearchParams({ref:String(reference),url}).toString() : "";
}
function returnNoteMarkup(order){
  const note=order.iade_notu?.trim();
  return note ? `<p class="return-note"><strong>İade notu:</strong> ${escapeHtml(note)}</p>` : "";
}
const refundBucket = "gazi-return-refunds";
const refundTypes = {"application/pdf":"pdf","image/jpeg":"jpg","image/png":"png","image/webp":"webp"};

function canRecordReturnRefund(order){
  return Boolean(order.iade_kodu?.trim() || order.iade_teslim_tarihi);
}

async function loadReturnRefundStatuses(orders){
  if(!isGaziAdmin)return;
  const ids = orders.filter(canRecordReturnRefund).map(order=>order.siparis_no);
  if(!ids.length)return;
  const {data,error}=await db.from("gazi_return_refunds").select("siparis_no,refunded_at").in("siparis_no",ids);
  if(error)return;
  const dates=new Map(data.map(row=>[row.siparis_no,row.refunded_at]));
  for(const order of orders)order.return_refunded_at=dates.get(order.siparis_no);
}

function returnRefundAction(order){
  if(!isGaziAdmin || !canRecordReturnRefund(order))return "";
  const recorded=order.return_refunded_at;
  return `<div class="return-action-buttons">${recorded?'<strong>Para iadesi yapıldı</strong>':""}<button class="btn-return-label" type="button" onclick="event.stopPropagation();openReturnRefund(${Number(order.siparis_no)})">${recorded?"Dekontu Gör":"Dekont Gir"}</button></div>`;
}

window.openReturnRefund=async function(id){
  if(!isGaziAdmin || !Number.isSafeInteger(id) || id<1 || document.getElementById("returnRefundDialog"))return;
  const wrap=document.createElement("div");
  wrap.id="returnRefundDialog";
  wrap.className="alert-backdrop";
  wrap.innerHTML=`<form class="alert-card" role="dialog" aria-modal="true" aria-labelledby="returnRefundTitle">
    <div class="alert-title" id="returnRefundTitle">Para İadesi · #${id}</div>
    <div data-refund-body><p>İade kaydı yükleniyor…</p></div>
    <p data-refund-status role="status"></p>
    <div class="alert-actions"><button class="btn-ghost" type="button" data-refund-close>Kapat</button>
    <button class="btn-brand" type="submit" hidden>Para İadesi Yapılmıştır</button></div>
  </form>`;
  document.getElementById("alertRoot").appendChild(wrap);
  const form=wrap.querySelector("form");
  const body=form.querySelector("[data-refund-body]");
  const status=form.querySelector("[data-refund-status]");
  const close=form.querySelector("[data-refund-close]");
  const submit=form.querySelector('[type="submit"]');
  const originalFocus=document.activeElement;
  const dismiss=()=>{wrap.remove();originalFocus?.focus();};
  close.onclick=dismiss;
  close.focus();
  wrap.addEventListener("keydown",event=>{if(event.key==="Escape" && !close.disabled){event.preventDefault();dismiss();}});

  const storage=db.storage.from(refundBucket);
  const {data:record,error:loadError}=await db.from("gazi_return_refunds")
    .select("object_path,refunded_at").eq("siparis_no",id).maybeSingle();
  if(!wrap.isConnected)return;
  if(loadError){body.textContent="Para iadesi okunamadı. Kapatıp yeniden deneyin.";return;}
  if(record){
    body.innerHTML=`<p><strong>Para iadesi yapıldı.</strong> ${escapeHtml(formatDateTimeTR(record.refunded_at))}</p>`;
    const {data,error}=await storage.createSignedUrl(record.object_path,120);
    if(!wrap.isConnected)return;
    if(error){status.textContent="Dekont açılamadı. Kapatıp yeniden deneyin.";return;}
    const link=document.createElement("a");
    link.className="btn-return-label";
    link.href=data.signedUrl;
    link.target="_blank";
    link.rel="noopener noreferrer";
    link.textContent="Dekontu Aç";
    body.append(link);
    return;
  }

  body.innerHTML=`<p>Para iadesi yapıldıktan sonra dekontu yükleyin.</p>
    <p><label>İade dekontu <input type="file" name="refundReceipt" required accept="application/pdf,image/jpeg,image/png,image/webp"></label></p>
    <p><label><input type="checkbox" required> Müşteri başka ürün istemiyor ve para iadesi yapıldı.</label></p>`;
  const fileInput=form.elements.namedItem("refundReceipt");
  let path=null;
  fileInput.onchange=()=>{path=null;};
  submit.hidden=false;
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const file=fileInput.files[0];
    const extension=refundTypes[file?.type];
    if(!extension || !file.size || file.size>10*1024*1024){
      status.textContent="PDF, JPG, PNG veya WEBP biçiminde en fazla 10 MB bir dekont seçin.";
      return;
    }
    path??=`${id}/${crypto.randomUUID()}.${extension}`;
    submit.disabled=close.disabled=fileInput.disabled=true;
    status.textContent="Dekont kaydediliyor…";
    try{
      const {error:uploadError}=await storage.upload(path,file,{contentType:file.type,upsert:false});
      // A retried upload may already exist if the connection dropped after it was received.
      const {error}=await db.rpc("gazi_record_return_refund",{p_id:id,p_object_path:path});
      if(error){
        if(error.code==="23505")throw new Error(error.message);
        throw new Error(uploadError?"Dekont kaydedilemedi. Aynı dosyayla yeniden deneyin.":error.message);
      }
      dismiss();
      toast("Para iadesi ve dekont kaydedildi.");
      if(selectedOrder?.siparis_no===id && document.getElementById("orderModal").style.display==="flex")void openOrder(id);
      void loadOrders(true,false);
    }catch(error){
      status.textContent=error.message||"Para iadesi kaydedilemedi.";
    }finally{
      submit.disabled=close.disabled=fileInput.disabled=false;
    }
  };
};

function returnOrderActions(order){
  const url=returnLabelUrl(order.iade_etiket_url);
  if(url)return `<div class="return-actions"><div class="return-action-buttons"><a class="btn-return-label" href="${escapeHtml(returnImageUrl(order.iade_kodu,url))}" data-return-image-preview target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">İade Fişini Aç</a></div><span class="return-code">${escapeHtml(order.iade_kodu)}</span>${order.iade_parca_adet!=null&&Number.isSafeInteger(Number(order.iade_parca_adet))?`<span class="return-code">İade talebi: ${Number(order.iade_parca_adet)} paket</span>`:""}${returnNoteMarkup(order)}${returnRefundAction(order)}</div>`;
  if(currentTab==="tamamlandi" && (order.isDelivered===true||Number(order.shipmentStatusCode)===5))
    return `<button class="btn-return-label btn-return-label-create" type="button" onclick="event.stopPropagation(); createReturnLabel(${Number(order.siparis_no)}, this)">İADE Etiketi Oluştur</button>`;
  return `<span class="cargo-checked">Geri dönüş kargosu</span>${returnRefundAction(order)}`;
}
function orderReturnQuery(query,isReturn){
  return isReturn ? query.order("iade_tamamlandi",{ascending:true}).order("iade_teslim_tarihi",{ascending:false,nullsFirst:false}).order("iade_tarihi",{ascending:false,nullsFirst:false}) : query;
}
function returnStage(order){return order.iade_durumu && order.iade_durumu !== "Etiket Oluşturuldu" ? order.iade_durumu : "İade teslim bekliyor";}
function renderReturnMovements(order){
  if(!order.iade_kodu)return "";
  const events=Array.isArray(order.iade_hareketleri)?order.iade_hareketleri:[];
  const sorted=sortCargoMovements(events);
  return `<details class="detail-group detail-movement-history"><summary>İade Hareketleri · ${escapeHtml(returnStage(order))}</summary><p>İade referansı: ${escapeHtml(order.iade_kodu)} · Takip no: ${escapeHtml(order.iade_takip_kodu||"DHL teslim alımı bekleniyor")}</p>${order.iade_teslim_tarihi?`<p>Teslim: ${escapeHtml(formatDateTimeTR(order.iade_teslim_tarihi))}</p>`:""}<ol class="cargo-timeline">${sorted.map(e=>`<li><strong>${escapeHtml(e.eventStatus||"İade hareketi")}</strong><span>${escapeHtml(e.eventDateTime||"")} · ${escapeHtml(e.location||"")}</span><span>${escapeHtml(e.description||"")}</span></li>`).join("")||`<li><strong>İade teslim bekliyor</strong><span>${escapeHtml(formatDateTimeTR(order.iade_tarihi))}</span></li>`}</ol>${order.iade_takip_hatasi?`<p class="cargo-warning">${escapeHtml(order.iade_takip_hatasi)}</p>`:""}</details>`;
}
function renderReturnDetail(order){
  const url=returnLabelUrl(order.iade_etiket_url);
  if(!url)return returnRefundAction(order);
  return `<div class="detail-group return-detail"><div class="detail-title">İade Fişi</div><p>İade kodu: <strong>${escapeHtml(order.iade_kodu)}</strong></p>${order.iade_parca_adet!=null&&Number.isSafeInteger(Number(order.iade_parca_adet))?`<p>Sistemde kayıtlı iade talebi: <strong>${Number(order.iade_parca_adet)} paket</strong></p>`:""}<p>${escapeHtml(returnStage(order))} · ${escapeHtml(formatDateTimeTR(order.iade_tarihi))}</p>${returnNoteMarkup(order)}<div class="return-action-buttons return-detail-buttons"><a class="btn-return-label" href="${escapeHtml(returnImageUrl(order.iade_kodu,url))}" data-return-image-preview target="_blank" rel="noopener noreferrer">İade Fişini Aç</a>${returnCancelButton(order)}<button type="button" class="btn-return-label" data-return-url="${escapeHtml(url)}" onclick="copyReturnDetailLink(this)">Fiş Linkini Kopyala</button></div>${returnRefundAction(order)}</div>`;
}
window.copyReturnDetailLink=async function(button){
  const url=returnLabelUrl(button.dataset.returnUrl);
  if(!url)return;
  try{
    await navigator.clipboard.writeText(url);
    toast("İade fişi bağlantısı kopyalandı.");
  }catch{
    toast("İade fişi bağlantısı kopyalanamadı.");
  }
};

function showReturnLabel(result){
  const url=returnLabelUrl(result.url);if(!url)throw new Error("İade fişi bağlantısı doğrulanamadı.");
  const root=document.getElementById("alertRoot"),wrap=document.createElement("div");
  wrap.className="alert-backdrop";
  wrap.innerHTML=`<div class="alert-card return-result" role="dialog" aria-modal="true" aria-label="İade etiketi"><div class="alert-title">İade Etiketi Hazır</div><p>İade kodu: <strong>${escapeHtml(result.reference)}</strong></p>${result.iade_parca_adet!=null&&Number.isSafeInteger(Number(result.iade_parca_adet))?`<p>Sisteme kaydedilen iade talebi: <strong>${Number(result.iade_parca_adet)} paket</strong></p>`:""}<p>Müşteri bu kodla DHL şubesine başvurabilir. Kargo ücreti Gazi hesabına aittir.</p><a class="btn-return-label" href="${escapeHtml(returnImageUrl(result.reference,url))}" data-return-image-preview target="_blank" rel="noopener noreferrer">İade Fişini Aç</a><div class="alert-actions"><button class="btn-ghost" type="button" data-copy-return>Fiş Linkini Kopyala</button><button class="btn-brand" type="button" data-close-return>Kapat</button></div><p role="status" data-copy-status></p></div>`;
  root.appendChild(wrap);
  wrap.querySelector("[data-close-return]").onclick=()=>wrap.remove();
  wrap.querySelector("[data-copy-return]").onclick=async()=>{
    try{await navigator.clipboard.writeText(url);wrap.querySelector("[data-copy-status]").textContent="İade fişi bağlantısı kopyalandı.";}
    catch{wrap.querySelector("[data-copy-status]").textContent="Bağlantıyı İade Fişini Aç düğmesinden açıp kopyalayabilirsiniz.";}
  };
  wrap.querySelector("a").focus();
}
async function createReturnLabel(id,button){
  id=Number(id);if(!Number.isSafeInteger(id)||id<1||busy.iade.has(id))return;
  const buttonLabel=button?.textContent;
  busy.iade.add(id);if(button)button.disabled=true;
  try {
    const {data:order,error}=await db.from(TABLE).select("*").eq("siparis_no",id).single();
    if(error||!order)throw new Error("Sipariş okunamadı.");
    if(returnLabelUrl(order.iade_etiket_url)){showReturnLabel({reference:order.iade_kodu,url:order.iade_etiket_url,iade_parca_adet:order.iade_parca_adet});return;}
    const sentPackageCount=Number(String(order.kargo_adet||"1").trim());
    if(!Number.isSafeInteger(sentPackageCount)||sentPackageCount<1)throw new Error("Siparişin gönderilen paket adedi okunamadı.");
    const request=await promptReturnRequest(sentPackageCount);
    if(request===null)return;
    if(button)button.textContent="İade etiketi hazırlanıyor…";
    const {data:session}=await db.auth.getSession();
    if(!session.session?.access_token)throw new Error("Panele yeniden giriş yapın.");
    const response=await fetch(SUPABASE_URL+"/functions/v1/gazi-return-label",{method:"POST",
      headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+session.session.access_token,"Content-Type":"application/json"},
      body:JSON.stringify({siparis_no:id,...request}),signal:AbortSignal.timeout(90000)});
    const result=await response.json();
    if(!response.ok||result.success!==true)throw new Error(result.message||"İade etiketi oluşturulamadı.");
    if(Number(selectedOrder?.siparis_no)===id && document.getElementById("orderModal").style.display==="flex"){
      selectedOrder={...selectedOrder,iade_kodu:result.reference,iade_etiket_url:result.url,
        iade_parca_adet:result.iade_parca_adet,iade_notu:result.iade_notu};
      renderDetails();
    }
    showReturnLabel(result);
    if(document.getElementById("searchInput").value.trim())await searchOrders();else await loadOrders(true);
  }catch(error){toast(error.name==="TimeoutError"?"İade isteğinin sonucu bekleniyor. Tekrar oluşturmadan önce kaydı kontrol edin.":error.message,10000);}
  finally{busy.iade.delete(id);if(button?.isConnected){button.disabled=false;button.textContent=buttonLabel;}}
}

function promptReturnRequest(sentPackageCount){
  return new Promise(resolve=>{
    const root=document.getElementById("alertRoot"),wrap=document.createElement("div");
    wrap.className="alert-backdrop";
    const selectableCount=Math.min(sentPackageCount,100);
    const options=Array.from({length:selectableCount},(_,i)=>`<option value="${i+1}"${i===selectableCount-1?" selected":""}>${i+1} paket</option>`).join("");
    wrap.innerHTML=`<form class="alert-card" role="dialog" aria-modal="true" aria-label="İade talebi"><div class="alert-title">İade Talebi</div><div class="alert-text">Gönderilen ${sentPackageCount} paketten kaç tanesi için iade talebi var?<br>Bu sayı Gazi sistemine kaydedilir; DHL fişindeki paket adedi değişmez.</div><label for="returnPackageCount">İade paket adedi</label><select id="returnPackageCount" name="count" style="width:100%;box-sizing:border-box;padding:12px;margin:8px 0 16px">${options}</select><label for="returnRequestNote">İade açıklaması (isteğe bağlı)</label><textarea id="returnRequestNote" name="note" rows="3" maxlength="500" placeholder="Örn. Müşteri iade kargosunu kabul etti"></textarea><div class="alert-actions"><button class="btn-ghost" type="button" data-cancel-return>Vazgeç</button><button class="btn-brand" type="submit">İade Fişini Oluştur</button></div></form>`;
    root.appendChild(wrap);
    const finish=value=>{wrap.remove();resolve(value);};
    wrap.querySelector("[data-cancel-return]").onclick=()=>finish(null);
    wrap.querySelector("form").onsubmit=event=>{
      event.preventDefault();
      const fields=event.currentTarget.elements;
      finish({iade_parca_adet:Number(fields.count.value),iade_notu:fields.note.value.trim()||null});
    };
    wrap.querySelector("select").focus();
  });
}

window.linkBranchShipment=async function(id){
  if(!isGaziAdmin||busy.sube.has(Number(id)))return;
  const wrap=document.createElement("div");wrap.className="alert-backdrop";
  wrap.innerHTML=`<form class="alert-card" role="dialog" aria-modal="true"><div class="alert-title">Şube takip numarası</div><p>Şubenin bu müşteri için kestiği 12 haneli DHL gönderi numarasını yazın. DHL doğrulamasından sonra siparişe bağlanacak.</p><input name="shipment" aria-label="12 haneli DHL takip numarası" inputmode="numeric" pattern="[0-9]{12}" maxlength="12" required style="width:100%;box-sizing:border-box;padding:12px;margin:8px 0"><p role="status"></p><button type="submit" class="btn-primary">Bağla ve hareketleri getir</button><button type="button" data-cancel>Vazgeç</button></form>`;
  document.getElementById("alertRoot").appendChild(wrap);const form=wrap.querySelector("form");const input=form.elements.namedItem("shipment");input.focus();
  wrap.querySelector('[data-cancel]').onclick=()=>{if(!busy.sube.has(Number(id)))wrap.remove();};
  form.onsubmit=async event=>{event.preventDefault();if(busy.sube.has(Number(id)))return;const number=input.value.trim();if(!/^\d{12}$/.test(number))return;
    const button=form.querySelector('[type=submit]'),status=form.querySelector('[role=status]');busy.sube.add(Number(id));button.disabled=true;status.textContent="DHL gönderisi doğrulanıyor…";
    try{await cargoRequest(CONFIG.webhooks.hareket,{siparis_no:String(id),branch_shipment_id:number});wrap.remove();toast("Şube gönderisi bağlandı ve kargo hareketleri güncellendi.",6000);await loadOrders(true);if(selectedOrder?.siparis_no===Number(id))await openOrder(Number(id));}
    catch(error){status.textContent=error.message||"Gönderi bağlanamadı";}
    finally{busy.sube.delete(Number(id));button.disabled=false;}
  };
};
window.sendBranchLabel=async function(id,button,operation="send"){
  id=Number(id);if(busy.sube.has(id))return;busy.sube.add(id);
  if(operation==="send"){
    const confirmed=await confirmModal({
      title:"Şubeye İlet",
      text:`${id} numaralı sipariş şubeye WhatsApp grubundan iletilecektir.\nBu siparişi eski haline getiremeyeceksiniz.\nDevam etmek istiyor musunuz?`,
      confirmText:"Evet, Şubeye İlet",
      cancelText:"Vazgeç"
    });
    if(!confirmed){busy.sube.delete(id);return;}
  }
  button.disabled=true;button.textContent="Şubeye iletiliyor…";
  try{
    const {data,error}=await db.functions.invoke("gazi-branch-label",{body:{siparis_no:id,operation}});
    if(error){let detail;try{detail=await error.context?.json();}catch{}throw Error(detail?.message||error.message);}
    if(!data?.success)throw Error(data?.message||"Gönderim tamamlanamadı");
    toast(data.status==="historical"?"Şubeden kesilen olarak işaretlendi.":data.status==="sent"?"Şubeye iletildi. Tekrar gönderim kapatıldı.":"Bu sipariş için daha önce işlem başlatılmış. Tekrar gönderilmedi.",6000);
  }catch(error){toast(error.message||"Şubeye iletilemedi",8000);}
  finally{
    busy.sube.delete(id);await loadOrders(true);
    if(selectedOrder?.siparis_no===id){const {data}=await db.from(TABLE).select("*").eq("siparis_no",id).single();if(data){selectedOrder=data;renderDetails();}}
  }
};

const CARGO_STATES = [{"key":"created","code":1,"label":"Gönderi Hazırlandı","tone":"created","raw":"Gönderi_Hazırlandı"},{"key":"transfer","code":2,"label":"Transfer Aşamasında","tone":"transit","raw":"Transfer_Aşamasında"},{"key":"branch","code":3,"label":"Teslimat Birimine Ulaştı","tone":"transit","raw":"Teslimat_Birimine_Ulaştı"},{"key":"delivery","code":4,"label":"Alıcı Adresine Yönlendirildi","tone":"delivery","raw":"Alıcı_Adresine_Yönlendirildi"},{"key":"delivered","code":5,"label":"Teslim Edildi","tone":"delivered","raw":"Teslim_Edildi"},{"key":"failed","code":6,"label":"Teslim Edilemedi","tone":"problem","raw":"Teslim_Edilemedi"},{"key":"return","code":7,"label":"Geri Geliyor","tone":"return","raw":"Geri_Geliyor"},{"key":"support","code":8,"label":"Destek Gerekiyor","tone":"problem","raw":"Destek_Gerekiyor"}];
function cargoStatusInfo(order){
  const code=Number(order.shipmentStatusCode);
  const normalized=String(order.shipmentStatus||"").replace(/_/g," ").trim().toLocaleLowerCase("tr-TR");
  const state=CARGO_STATES.find(s=>s.code===code)
    ||CARGO_STATES.find(s=>s.label.toLocaleLowerCase("tr-TR")===normalized)
    ||(order.isDelivered===true ? CARGO_STATES.find(s=>s.key==="delivered") : null);
  if(isCargoAwaitingHandover(order)&&["sending","sent","uncertain","historical"].includes(order?.sube_etiket_durumu))return {key:"created",tone:"created",label:order.sube_etiket_durumu==="historical"?"Şubeden kesilen · takip bilgisi bekleniyor":"Etiket işlemi şubede"};
  if(isCargoAwaitingHandover(order))return {key:"created",tone:"created",label:hasCargoLabel(order)?"Etiket hazır · DHL teslim alımı bekleniyor":"Etiket oluşturulacak"};
  return state ? {...state} : {key:"unknown",tone:"unknown",label:String(order.shipmentStatus||"DHL durumu henüz alınmadı").replace(/_/g," ")};
}
function isCargoAwaitingHandover(order){
  const code=Number(order?.shipmentStatusCode);
  const status=String(order?.shipmentStatus||"").replace(/_/g," ").trim();
  return order?.kargo_durumu==="Kargolandı" && order?.isDelivered!==true
    && (!code||code===1) && ["","Gönderi Hazırlandı","DHL sipariş kaydı oluşturuldu; barkod bekleniyor"].includes(status);
}
function canRequestBranchLabel(order){
  return isGaziAdmin && isCargoAwaitingHandover(order) && !hasCargoLabel(order)
    && cargoEnvironment(order)!=="test" && !["sending","sent","uncertain","historical"].includes(order?.sube_etiket_durumu);
}
function branchLabelBadge(order){
  const labels={sending:"Şubeye gönderiliyor",sent:"Şubeye iletildi",uncertain:"Şube gönderimi kontrol edilmeli",historical:"Şubeden kesilen"};
  const label=labels[order?.sube_etiket_durumu];
  return label?`<span class="order-stage-badge order-stage-badge--branch">${label}</span>`:"";
}
function branchLabelButton(order,compact=false){
  if(isGaziAdmin&&order?.sube_etiket_durumu==="historical"&&!order.kargo_takip_kodu)return `<button type="button" class="btn-cargo-label cargo-label-branch" onclick="event.stopPropagation(); refreshCargoMovements()">Şube gönderisini bul</button>`;
  if(isGaziAdmin&&["sent","uncertain"].includes(order?.sube_etiket_durumu))return `<button type="button" class="btn-cargo-label cargo-label-branch" onclick="event.stopPropagation(); sendBranchLabel(${Number(order.siparis_no)},this,'confirm')">Şubeden Kesildi İşaretle</button>`;
  return canRequestBranchLabel(order)?`<button type="button" class="btn-cargo-label cargo-label-branch${compact?" cargo-label-branch--compact":""}" onclick="event.stopPropagation(); sendBranchLabel(${Number(order.siparis_no)},this)">Şubeye İlet</button>`:"";
}

function canPrintCargoLabel(order){
  return !["sending","sent","uncertain","historical"].includes(order?.sube_etiket_durumu) && isCargoAwaitingHandover(order) && !!order?.orderinvoiceid;
}
function cargoStateFilter(key){
  if(key==="created")return 'and(kargo_durumu.eq.Kargolandı,or(isDelivered.is.null,isDelivered.eq.false),or(shipmentStatusCode.is.null,shipmentStatusCode.eq.1),or(shipmentStatus.is.null,shipmentStatus.eq.,shipmentStatus.eq.Gönderi_Hazırlandı,shipmentStatus.eq.Gönderi Hazırlandı,shipmentStatus.eq.DHL sipariş kaydı oluşturuldu; barkod bekleniyor))';
  const state=CARGO_STATES.find(s=>s.key===key);
  if(!state)return "";
  const fallback=`or(shipmentStatus.is.null,shipmentStatus.eq.),isDelivered.eq.true`;
  let expression=`shipmentStatusCode.eq.${state.code},and(shipmentStatusCode.is.null,or(shipmentStatus.eq.${state.raw},shipmentStatus.eq.${state.label}))`;
  if(key==="delivered")expression+=`,and(shipmentStatusCode.is.null,${fallback})`;
  return expression;
}

function cargoBranchPhones(value){
  let area="";
  return String(value||"").split(/\s*[-/;,]\s*/).map(part=>{
    let digits=part.replace(/\D/g,"");
    if(digits.length===12&&digits.startsWith("90"))digits="0"+digits.slice(2);
    if(digits.length===10)digits="0"+digits;
    if(digits.length===11&&digits.startsWith("0"))area=digits.slice(0,4);
    else if(digits.length===7&&area)digits=area+digits;
    else return null;
    return {number:digits,label:digits.replace(/^(\d{4})(\d{3})(\d{2})(\d{2})$/,"$1 $2 $3 $4")};
  }).filter(Boolean);
}
function cargoBranchContact(movement){
  if(!movement)return "";
  const name=movement.locationAddress||movement.location||"";
  const phones=cargoBranchPhones(movement.locationPhone);
  return `<span class="cargo-branch-contact">${escapeHtml(name)}${phones.map(phone=>` · <a href="tel:${phone.number}" onclick="event.stopPropagation()" aria-label="${escapeHtml(name)} şubesini ara: ${phone.label}" style="color:inherit;text-decoration:underline;white-space:nowrap">☎ ${phone.label}</a>`).join("")}</span>`;
}
function cargoMovementTime(event) {
  function parse(value) {
    let text = String(value ?? "").trim();
    const local = text.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})(.*)$/);
    if (local) text = local[3] + "-" + local[2].padStart(2, "0") + "-" + local[1].padStart(2, "0") + local[4];
    const m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i);
    if (!m) return null;
    const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4] || 0, m[5] || 0, m[6] || 0].map(Number);
    const ms = Number((m[7] || "").padEnd(3, "0"));
    const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    const date = new Date(utc);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day ||
        date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) return null;
    // DHL dates without an offset are recorded in Türkiye time.
    let offset = 180;
    if (m[8]) {
      if (m[8].toUpperCase() === "Z") offset = 0;
      else {
        const zone = m[8].replace(":", "");
        const hours = Number(zone.slice(1, 3)), minutes = Number(zone.slice(3, 5));
        if (hours > 23 || minutes > 59) return null;
        offset = (hours * 60 + minutes) * (zone[0] === "-" ? -1 : 1);
      }
    }
    return { time: utc - offset * 60000, hasTime: m[4] !== undefined };
  }
  const dates = [event?.eventDateTime2, event?.eventDateTime].map(parse).filter(Boolean);
  return (dates.find(date => date.hasTime) || dates[0])?.time ?? -Infinity;
}

function sortCargoMovements(movements) {
  if (!Array.isArray(movements)) return [];
  return movements.map((event, index) => ({event, index, time: cargoMovementTime(event)}))
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map(item => item.event);
}

function cargoTrackingData(order){
  try{const response=typeof order.kargo_api_yanit==="string"?JSON.parse(order.kargo_api_yanit||"{}"):order.kargo_api_yanit;return response?.tracking||{};}catch{return {};}
}

function cargoStatusBadge(order,{compact=false}={}){
  const {tone,label}=cargoStatusInfo(order);
  const checked=order.kargo_gunc_saat ? `<small class="cargo-checked">${escapeHtml(formatDateTimeTR(order.kargo_gunc_saat))}</small>` : "";
  const movements=cargoTrackingData(order).movements;
  const latest=sortCargoMovements(movements)[0] || null;
  const contact=cargoStatusInfo(order).key==="failed"&&latest ? `<small style="display:block;margin-top:5px">${cargoBranchContact(latest)}</small>` : "";
  const returnBadge = order.iade_kodu ? `<small class="cargo-checked"><span class="cargo-status cargo-status--return">${escapeHtml(returnStage(order))}</span>${order.iade_teslim_tarihi?escapeHtml(formatDateTimeTR(order.iade_teslim_tarihi)):""}</small>` : "";
  return `<span class="cargo-status-actions"><span class="cargo-status cargo-status--${tone}">${escapeHtml(label)}</span>${currentTab==="kargolandi"&&canRequestBranchLabel(order)?branchLabelButton(order,true):""}</span>${returnBadge}${checked}${contact}`;
}
function cargoEnvironment(order){
  try {
    const response=typeof order?.kargo_api_yanit==="string" ? JSON.parse(order.kargo_api_yanit||"{}") : order?.kargo_api_yanit;
    return response?.environment;
  } catch { return undefined; }
}
function isLiveShipment(order){
  try { return JSON.parse(order.kargo_api_yanit||"{}").environment!=="test" && !!order.kargo_takip_kodu; }
  catch { return false; }
}
function syncCargoTools(){
  syncBulkLabelButton();
  const tools=document.getElementById("cargoTools");
  if(tools) tools.hidden=operationFilter==="label" || !["kargolandi","tamamlandi","sorunlu","iade"].includes(currentTab);
  if(tools&&!tools.hidden&&!cargoSyncBusy)void showLatestCargoSummary();
  document.querySelectorAll("[data-cargo-filter]").forEach(button=>{
    button.setAttribute("aria-pressed",String(button.dataset.cargoFilter===cargoFilter));
  });
}
const CARGO_FILTER_GROUPS={created:["created"],transit:["transfer","branch"],delivery:["delivery"],delivered:["delivered"],return:["return"],problem:["failed","support"]};
function matchesCargoFilter(order){
  if(cargoFilter==="created")return isCargoAwaitingHandover(order);
  return cargoFilter==="all"||(CARGO_FILTER_GROUPS[cargoFilter]||[]).includes(cargoStatusInfo(order).key);
}
function applyCargoFilter(query){
  if((!cargoFilterGlobal&&!["kargolandi","tamamlandi","sorunlu","iade"].includes(currentTab))||cargoFilter==="all")return query;
  const expression=(CARGO_FILTER_GROUPS[cargoFilter]||[]).map(cargoStateFilter).filter(Boolean).join(',');
  return expression ? query.or(expression) : query;
}
function filterCargo(key){
  cancelAutoSearch();
  operationFilter="";
  document.querySelectorAll("[data-operation]").forEach(button=>button.setAttribute("aria-pressed","false"));
  if(key!=="all"&&!CARGO_FILTER_GROUPS[key])return;
  cargoFilter=key;
  cargoFilterGlobal=true;
  document.getElementById("searchInput").value="";
  document.getElementById("tabSearchInput").value="";
  loadOrders(true,false);
}
window.filterCargo=filterCargo;
async function cargoRequest(url,body={},timeoutMs=210000){
  if(!url) throw new Error("Canlı kargo bağlantısı ayarlanmamış.");
  const {data:sessionData}=await db.auth.getSession();
  if(!sessionData.session?.access_token)throw new Error("Oturum gerekli. Panele yeniden giriş yapın.");
  body={...body,accessToken:sessionData.session.access_token,publicKey:SUPABASE_KEY};
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await fetch(url,{method:"POST",body:new URLSearchParams(body),signal:controller.signal});
    let result;try{result=JSON.parse(await response.text());}catch{throw new Error("n8n geçerli JSON yanıtı döndürmedi.");}
    if(!response.ok||result.success!==true||result.environment!=="production")throw new Error(result.message||"DHL canlı işlemi başarısız.");
    return result;
  }catch(error){if(error.name==="AbortError")throw new Error("DHL canlı isteği zaman aşımına uğradı.");if(error instanceof TypeError)throw new Error("Kargo bağlantısına ulaşılamadı. n8n erişimini kontrol edin.");throw error;}
  finally{clearTimeout(timeout);}
}
let cargoSyncBusy=false;
async function connectCargo(){
  const button=document.getElementById("connectCargoBtn");if(button.disabled)return;
  button.disabled=true;const label=button.textContent;button.textContent="Bağlanıyor…";
  try{
    if(!await verifyDhlLogin())throw new Error(document.getElementById("dhlLoginStatus")?.textContent||"DHL bağlantısı kurulamadı.");
    toast("DHL canlı hesabına bağlanıldı. Token n8n'de saklandı.");
  }catch(error){toast(error.message,8000);}
  finally{button.disabled=false;button.textContent=label;}
}
async function verifyDhlLogin(credentials={},quiet=false){
  const username=document.getElementById("dhlUsername"),password=document.getElementById("dhlPassword");
  const button=document.getElementById("dhlSaveCredentials"),status=document.getElementById("dhlLoginStatus");
  if(!username||!password||!button||!status)return false;
  const startup=!credentials.Kullanici_adi&&!credentials.Sifre&&!password.value&&(username.disabled||!username.value);
  const submitted=startup?{}:{Kullanici_adi:String(credentials.Kullanici_adi||username.value||"").trim(),Sifre:String(credentials.Sifre||password.value||"")};
  if(!startup&&(!submitted.Kullanici_adi||!submitted.Sifre)){
    status.textContent="Kullanıcı adı ve şifreyi birlikte girin.";status.dataset.state="error";return false;
  }
  const label=button.textContent;button.disabled=true;button.textContent=startup?"Kontrol ediliyor…":"Giriş yapılıyor…";
  status.textContent=startup?"Kayıtlı DHL bağlantısı kontrol ediliyor…":"DHL token'ı alınıyor…";status.dataset.state="";
  try{
    const result=await cargoRequest(CONFIG.webhooks.baglan,{operation:"baglan",...submitted});
    if(result.Kullanici_adi)username.value=result.Kullanici_adi;
    else if(submitted.Kullanici_adi)username.value=submitted.Kullanici_adi;
    password.value="";password.placeholder="n8n'de güvenli olarak kayıtlı";
    username.disabled=true;password.disabled=true;button.disabled=true;button.textContent="Kaydedildi";
    status.textContent="DHL bağlantısı başarılı. Token n8n Data Table'a kaydedildi."+(result.jwtExpireDate?" Geçerlilik: "+result.jwtExpireDate:"");
    status.dataset.state="success";
    const cargoStatus=document.getElementById("cargoSyncStatus");
    if(cargoStatus)cargoStatus.textContent="DHL canlı bağlantısı hazır. Token geçerlilik: "+(result.jwtExpireDate||"");
    return true;
  }catch(error){
    button.disabled=false;button.textContent=label;
    status.textContent=startup?"Kayıtlı DHL girişi bulunamadı. Kullanıcı adı ve şifrenizi girin.":error.message;
    status.dataset.state="error";return false;
  }
}
function initDhlLoginPanel(){
  const button=document.getElementById("dhlSaveCredentials");
  const toggle=document.getElementById("dhlLoginToggle");
  const form=document.getElementById("dhlLoginForm");
  if(button)button.addEventListener("click",()=>verifyDhlLogin());
  if(toggle&&form)toggle.addEventListener("click",()=>{
    const open=toggle.getAttribute("aria-expanded")!=="true";
    toggle.setAttribute("aria-expanded",String(open));
    form.hidden=!open;
    document.getElementById("dhlLoginPanel")?.classList.toggle("is-open",open);
    if(open){
      const firstInput=form.querySelector("input:not(:disabled)");
      if(firstInput)firstInput.focus();
    }
  });
  verifyDhlLogin({},true);
}
initDhlLoginPanel();
let cargoSummaryReadAt=0;
let cargoSummaryReadVersion=0;
function formatCargoSummary(result, completedAt){
  const time=new Date(completedAt||result.checked_at);
  const stamp=Number.isFinite(+time)?new Intl.DateTimeFormat("tr-TR",{
    timeZone:"Europe/Istanbul",dateStyle:"short",timeStyle:"short"
  }).format(time):"";
  let message=(stamp?"Son toplu sorgu · "+stamp+" · ":"")+
    `${result.received} gönderi incelendi · ${result.updated} kayıt güncellendi · ${result.unchanged} değişmedi · ${result.unmatched} eşleşmedi.`;
  if(result.ambiguous)message+=` ${result.ambiguous} belirsiz eşleşme atlandı.`;
  if(result.has_more)message+=" Kalan günler için tekrar güncelleyin.";
  return message;
}
async function showLatestCargoSummary(force=false){
  if(!force&&Date.now()-cargoSummaryReadAt<30000)return false;
  cargoSummaryReadAt=Date.now();
  const version=++cargoSummaryReadVersion;
  try{
    const {data,error}=await db.from("gazi_dhl_bulk_state")
      .select("last_completed_at,summary").eq("id",1).maybeSingle();
    if(error||!data?.summary?.success||version!==cargoSummaryReadVersion||(!force&&cargoSyncBusy))return false;
    document.getElementById("cargoSyncStatus").textContent=formatCargoSummary(data.summary,data.last_completed_at);
    return true;
  }catch(error){
    console.warn("Son DHL sorgu özeti okunamadı:",error);
    return false;
  }
}
async function refreshCargoMovements(){
  if(cargoSyncBusy)return;
  cargoSyncBusy=true;const button=document.getElementById("refreshCargoBtn");const status=document.getElementById("cargoSyncStatus");const label=button.textContent;
  button.disabled=true;button.setAttribute("aria-busy","true");button.textContent="Sorgulanıyor…";
  try{
    status.textContent="Kargo durumları toplu sorgulanıyor…";
    const url=CONFIG.webhooks.hareket_toplu||new URL("gazi_hareket_toplu",CONFIG.webhooks.hareket).href;
    const result=await cargoRequest(url,{operation:"hareket_toplu"},300000);
    if(!await showLatestCargoSummary(true))status.textContent=formatCargoSummary(result);
    await loadOrders(true);
    if(selectedOrder&&document.getElementById("orderModal").style.display==="flex")await openOrder(selectedOrder.siparis_no);
    toast(result.has_more?"Geçmiş günler toplu güncellendi. Kalan günler için tekrar güncelleyin.":"Kargo durumları toplu güncellendi.",6000);
  }catch(error){status.textContent="Güncelleme tamamlanamadı: "+error.message;toast(error.message,8000);}
  finally{cargoSyncBusy=false;button.disabled=false;button.setAttribute("aria-busy","false");button.textContent=label;}
}
let cargoDetailBusy=false;
async function refreshSelectedCargoMovements(id){
  if(cargoDetailBusy)return;
  const orderId=Number(id);
  if(!Number.isSafeInteger(orderId)||orderId<1)return;
  cargoDetailBusy=true;
  const button=document.querySelector("[data-cargo-detail-refresh]");
  if(button){button.disabled=true;button.textContent="Hareketler getiriliyor…";}
  try{
    const result=await cargoRequest(CONFIG.webhooks.hareket,{operation:"hareket",siparis_no:String(orderId)});
    if(selectedOrder?.siparis_no==orderId&&document.getElementById("orderModal").style.display==="flex")await openOrder(orderId);
    toast(result.warning||"Kargo hareket geçmişi güncellendi.",6000);
  }catch(error){toast(error.message,8000);}
  finally{cargoDetailBusy=false;if(button?.isConnected){button.disabled=false;button.textContent="Hareket geçmişini getir";}}
}
function cargoQrCodes(order){
  const raw=order?.kargo_qr_kod;
  if(raw===null||raw===undefined||raw==='')return [];
  let values=raw;
  if(typeof raw==='string'){
    try{values=JSON.parse(raw);}catch{values=raw.trim().startsWith('[')?[]:[raw.trim()];}
  }
  if(typeof values==='string')values=[values];
  if(!Array.isArray(values))return [];
  return [...new Set(values.filter(x=>typeof x==='string').map(x=>x.trim()).filter(x=>x.length>0&&x.length<=100))];
}

function savedCargoPieces(order){
  try{
    const raw=String(order.kargo_zpl||'').trim();
    const qrCodes=cargoQrCodes(order);
    let labels=[];
    try{labels=raw?JSON.parse(raw.startsWith('[')?raw:new TextDecoder().decode(Uint8Array.from(atob(raw),c=>c.charCodeAt(0)))):[];}catch{}
    if(!Array.isArray(labels)||labels.length>100)labels=[];
    // QR is authoritative. Match the original label by exact code, never list position.
    if(qrCodes.length)labels=qrCodes.map((barcode,index)=>({...labels.find(x=>x?.barcode===barcode),barcode,pieceNumber:labels.find(x=>x?.barcode===barcode)?.pieceNumber||index+1}));
    const seen=new Set();
    return labels.filter(x=>{
      if(typeof x?.barcode!=='string'||!x.barcode.trim()||seen.has(x.barcode))return false;
      seen.add(x.barcode);return true;
    }).map(x=>({...x,printable:typeof x.value==='string'&&x.value.trim().startsWith('^XA')&&x.value.trim().endsWith('^XZ')&&(x.value.match(/\^XA/g)||[]).length===1&&(x.value.match(/\^XZ/g)||[]).length===1}));
  }catch{return [];}
}
function hasPackageMovementData(order){
  const movements=cargoTrackingData(order).movements;
  return Array.isArray(movements)&&movements.some(m=>String(m.barcode||m.pieceBarcode||m.packageBarcode||'').trim());
}
function cargoPieceHasExit(order,barcode){
  const movements=cargoTrackingData(order).movements;
  return Array.isArray(movements)&&movements.some(m=>String(m.barcode||m.pieceBarcode||m.packageBarcode||'').trim()===barcode&&['2','3','4','5','6','7','8','9'].includes(String(m.eventSequence)));
}
function canReprintCargoPiece(order,piece){
  let meta;try{meta=typeof order.kargo_api_yanit==='string'?JSON.parse(order.kargo_api_yanit||'{}'):order.kargo_api_yanit||{};}catch{return false;}
  return isGaziAdmin&&piece.printable&&order.kargo_durumu==='Kargolandı'&&meta.environment!=='test'&&meta.activeShipmentCancelled!==true&&order.isDelivered!==true&&Number(order.shipmentStatusCode)!==5&&!cargoPieceHasExit(order,piece.barcode);
}
function renderCargoPieces(order){
  const pieces=savedCargoPieces(order);
  if(!pieces.length)return '';
  return `<details class="cargo-pieces cargo-label-archive"><summary>Kayıtlı etiketler <span class="disclosure-count">${pieces.length} paket</span><span class="disclosure-action"></span></summary><small data-label-print-count="${Number(order.siparis_no)}">${Math.max(0,Number(order.etiket_yazdirma_sayisi)||0)} kez yazdırma açıldı</small>${pieces.map((piece,index)=>`<div class="cargo-piece"><div><strong>Paket ${escapeHtml(piece.pieceNumber||index+1)}</strong><code>QR / Paket barkodu: ${escapeHtml(piece.barcode)}</code></div>${!piece.printable?'<small>Bu QR koduna ait orijinal etiket bulunamadı.</small>':''}${canReprintCargoPiece(order,piece)?`<button type="button" class="btn-open cargo-label-print" onclick="reprintCargoPiece(${Number(order.siparis_no)},${index},this)">Etiketi Yazdır</button>`:''}</div>`).join('')}</details>`;
}

const piecePrintBusy=new Set();
async function reprintCargoPiece(orderId,index,button){
  const id=Number(orderId);
  if(!isGaziAdmin||!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(index)||index<0||piecePrintBusy.has(id))return;
  const wanted=savedCargoPieces(selectedOrder||{})[index]?.barcode;
  if(selectedOrder?.siparis_no!==id||!wanted)return;
  const w=window.open('','_blank');
  if(!w)return toast('Etiket için açılır pencerelere izin verin.');
  w.document.body.textContent='Seçilen orijinal paket etiketi hazırlanıyor…';
  piecePrintBusy.add(id);button.disabled=true;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
  try{
    const {data:order,error}=await db.from(TABLE).select('*').eq('siparis_no',id).single();
    if(error)throw error;
    const piece=savedCargoPieces(order).find(p=>p.barcode===wanted);
    if(!piece||!canReprintCargoPiece(order,piece))throw Error('Paket durumu değişmiş veya orijinal etiketi bulunamıyor. Hareketleri yenileyin.');
    // Render the existing barcode only, using the same renderer as the cargo workflow.
    const response=await fetch('https://api.labelary.com/v1/printers/8dpmm/labels/4.1x4.8/0/',{method:'POST',headers:{Accept:'application/pdf','Content-Type':'application/x-www-form-urlencoded'},body:piece.value,signal:controller.signal});
    if(!response.ok)throw Error('Etiket görüntüsü hazırlanamadı ('+response.status+'). Tekrar deneyin.');
    const bytes=new Uint8Array(await response.arrayBuffer());
    let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    await openCargoPdf(w,btoa(binary),{...order,ad_soyad:order.ad_soyad+' - Paket '+(piece.pieceNumber||index+1)});
    toast('Yalnızca seçilen paketin orijinal etiketi açıldı.');
  }catch(error){if(!w.closed)w.close();toast(error.name==='AbortError'?'Etiket isteği zaman aşımına uğradı.':error.message,8000);}
  finally{clearTimeout(timeout);piecePrintBusy.delete(id);if(button.isConnected)button.disabled=false;}
}
window.reprintCargoPiece=reprintCargoPiece;

// Only carrier-provided piece barcodes identify a package. A shipment ID is shared.
function cargoMovementIdentity(movement){
  const barcode=String(movement?.barcode||movement?.pieceBarcode||movement?.packageBarcode||'').trim();
  const shipment=String(movement?.shipmentId||'').trim();
  const reference=String(movement?.referenceId||'').trim();
  const fields=[];
  if(barcode)fields.push(`Barkod: ${escapeHtml(barcode)}`);
  if(shipment)fields.push(`Gönderi takip no: ${escapeHtml(shipment)}`);
  if(reference)fields.push(`Referans: ${escapeHtml(reference)}`);
  return `<span class="cargo-movement-identity">${fields.join(' · ')}</span>`;
}

function returnCreateButton(order){
  if(!isGaziAdmin||order.iade_kodu||returnLabelUrl(order.iade_etiket_url)
    ||["İptal","Silindi"].includes(order.kargo_durumu)
    ||(order.isDelivered!==true&&Number(order.shipmentStatusCode)!==5))return "";
  return `<button type="button" class="btn-return-label btn-return-label-create" onclick="createReturnLabel(${Number(order.siparis_no)},this)">İade Oluştur</button>`;
}

function returnTrackingButton(order){
  if(!isGaziAdmin||!order.iade_kodu||!returnLabelUrl(order.iade_etiket_url))return "";
  return `<button type="button" class="btn-open" onclick="refreshReturnMovements(${Number(order.siparis_no)},this)">İade Hareketlerini Güncelle</button>`;
}

window.refreshReturnMovements=async function(id,button){
  if(!isGaziAdmin||busy.iade.has(id))return;
  busy.iade.add(id);
  button.disabled=true;
  button.textContent="İade hareketleri sorgulanıyor…";
  try{
    const {data:session}=await db.auth.getSession();
    if(!session.session?.access_token)throw new Error("Panele yeniden giriş yapın.");
    const response=await fetch(SUPABASE_URL+"/functions/v1/gazi-return-tracking",{method:"POST",
      headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+session.session.access_token,"Content-Type":"application/json"},
      body:JSON.stringify({siparis_no:id}),signal:AbortSignal.timeout(50000)});
    const result=await response.json();
    if(!response.ok||result.success!==true)throw new Error(result.message||"İade hareketleri alınamadı.");
    toast(result.message,7000);
    if(Number(selectedOrder?.siparis_no)===id)await openOrder(id);
  }catch(error){toast(error.message||"İade hareketleri alınamadı.",10000);}
  finally{busy.iade.delete(id);button.disabled=false;button.textContent="İade Hareketlerini Güncelle";}
};

function returnCancelButton(order){
  if(!isGaziAdmin||!order.iade_kodu||!returnLabelUrl(order.iade_etiket_url)
    ||order.iade_takip_kodu||order.iade_teslim_tarihi
    ||!["İade teslim bekliyor","Etiket Oluşturuldu"].includes(returnStage(order)))return "";
  return `<button type="button" class="btn-danger" data-return-reference="${escapeHtml(order.iade_kodu)}" onclick="event.stopPropagation(); cancelReturnLabel(${Number(order.siparis_no)},this)">İade Fişini İptal Et</button>`;
}

window.cancelReturnLabel=async function(id,button){
  if(!isGaziAdmin||busy.iade.has(id))return;
  busy.iade.add(id);
  button.disabled=true;
  try{
    const reference=button.dataset.returnReference;
    if(!await confirmModal({title:"İade Fişini İptal Et",text:`${reference} numaralı iade fişi DHL üzerinden iptal edilsin mi?`,confirmText:"İade Fişini İptal Et",cancelText:"Vazgeç"}))return;
    if(!await confirmModal({title:"Eski İade Fişi",text:"İptal edilen fişi imha edin ve müşteriyle paylaşılmışsa artık kullanılmaması gerektiğini bildirin.",confirmText:"İptali Onayla",cancelText:"Vazgeç"}))return;
    button.textContent="İptal ediliyor…";
    const {data:session}=await db.auth.getSession();
    if(!session.session?.access_token)throw new Error("Panele yeniden giriş yapın.");
    const response=await fetch(SUPABASE_URL+"/functions/v1/gazi-return-cancel",{method:"POST",
      headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+session.session.access_token,"Content-Type":"application/json"},
      body:JSON.stringify({siparis_no:id,reference}),signal:AbortSignal.timeout(70000)});
    const result=await response.json();
    if(!response.ok||result.success!==true)throw new Error(result.message||"İade fişi iptal edilemedi.");
    toast("İade fişi iptal edildi. Yeni iade etiketi oluşturabilirsiniz.",7000);
    if(document.getElementById("searchInput").value.trim())await searchOrders();else await loadOrders(true);
    if(Number(selectedOrder?.siparis_no)===id)await openOrder(id);
  }catch(error){toast(error.name==="TimeoutError"?"İptal sonucu bekleniyor. DHL ve sipariş kaydını kontrol edin.":error.message,10000);}
  finally{busy.iade.delete(id);button.disabled=false;button.textContent="İade Fişini İptal Et";}
};

function renderCargoTracking(order){
  if(!order.kargo_takip_kodu&&!order.orderinvoiceid)return `<details class="detail-group detail-movement-history"><summary>Kargo hareketleri <span class="disclosure-action"></span></summary><div class="detail-cargo-actions">${returnCreateButton(order)}${returnTrackingButton(order)}</div><p class="cargo-empty">Henüz kayıtlı kargo hareketi yok.</p></details>`;
  const tracking=cargoTrackingData(order);
  const movements=sortCargoMovements(tracking?.movements);
  const timeline=movements.map(m=>`<li><strong>${escapeHtml(m.eventStatus||"Kargo hareketi")}</strong><span>${escapeHtml(m.eventDateTime||m.eventDateTime2||"")} · ${cargoBranchContact(m)}</span>${m.description?`<span>${escapeHtml(m.description)}</span>`:""}${cargoMovementIdentity(m)}</li>`).join("");
  const url=order.kargo_takip_url;
  let link="";try{if(new URL(url).protocol==="https:")link=`<a class="btn-open" target="_blank" rel="noopener noreferrer" href="${escapeHtml(url)}">Kargo Takip Sayfası</a>`;}catch{}
  const detailButton=isLiveShipment(order)?`<button class="btn-open" type="button" data-cargo-detail-refresh onclick="refreshSelectedCargoMovements(${Number(order.siparis_no)})">Hareket geçmişini getir</button>`:"";
  return `<details class="detail-group cargo-detail detail-movement-history"><summary>Kargo hareketleri <span class="disclosure-count">${movements.length} kayıt</span><span class="disclosure-action"></span></summary><div class="detail-cargo-heading"><div class="detail-title">Kargo ve teslimat</div><span class="detail-tracking-number">${escapeHtml(order.kargo_takip_kodu||"Takip no bekleniyor")}</span></div>${cargoStatusBadge(order,{compact:true})}<div class="detail-cargo-actions">${link}${detailButton}${returnCreateButton(order)}${returnTrackingButton(order)}${isGaziAdmin&&canCancelShipment(order)?`<button type="button" class="btn-danger" data-cancel-shipment onclick="cancelShipmentToWaiting(${Number(order.siparis_no)},this)">Gönderiyi İptal Et</button>`:""}</div><div class="detail-cargo-events">${renderCargoPieces(order)}${timeline?`<ol class="cargo-timeline">${timeline}</ol>`:"<p class='cargo-empty'>Henüz kayıtlı kargo hareketi yok.</p>"}${tracking?.movementError?`<p class="cargo-warning">${escapeHtml(tracking.movementError)}</p>`:""}</div></details>`;
}


function printEtiket(){
  localStorage.setItem("print_order", JSON.stringify(selectedOrder));
  window.open("printetiket-v2.html?v=20261011-4", "_blank", "width=320,height=240");
}
function openPrintChooser(){
  const root = document.getElementById("alertRoot");
  root.innerHTML = "";

  const wrap = document.createElement("div");
  wrap.className = "alert-backdrop";

  wrap.innerHTML = `
    <div class="alert-card">
      <div class="alert-title">🖨 Yazdırma Seçimi</div>

      <div class="alert-actions" style="flex-direction:column;gap:10px">
        <button class="btn-primary" id="btnPrintAdisyon">
          🧾 Adisyon Yazdır
        </button>

        <button class="btn-secondary" id="btnPrintEtiket">
          🏷 Etiket Yazdır (58×40 mm)
        </button>

        <button class="btn-close" id="btnCancelPrint">
          Vazgeç
        </button>
      </div>
    </div>
  `;

  root.appendChild(wrap);

  // 🔥 JS EVENT BIND (EN KRİTİK KISIM)
  document.getElementById("btnPrintAdisyon").onclick = () => {
    printSiparis(selectedOrder);
  };

  document.getElementById("btnPrintEtiket").onclick = () => {
    printEtiket();
  };

  document.getElementById("btnCancelPrint").onclick = () => {
    wrap.remove();
  };
}



/* ============================================================
   İPTALDEN SİLME
============================================================ */

async function deleteCanceledOrder() {

  const ok = await confirmModal({
    title: "Siparişi Sil",
    text: "Bu sipariş tamamen listelerden kaldırılacaktır. İşlem geri alınamaz.\nOnaylıyor musunuz?",
    confirmText: "Sil",
    cancelText: "Vazgeç"
  });

  if (!ok) return;

  if (!await updateSelectedOrder({kargo_durumu:"Silindi", iptal_nedeni:null, iptal_tarihi:new Date().toISOString()})) return;

  toast("Sipariş silindi");
  closeModal();

  setTimeout(() => loadOrders(true), 1000);
}




/* ============================================================
   GÖNDERİM HATA DETAYI
============================================================ */
function showErrorDetail(message=""){
  const root = document.getElementById("alertRoot");
  const wrap = document.createElement("div");
  wrap.className = "alert-backdrop";

  const safeMessage = message || "Gönderim hatası kaydı bulunamadı.";

  wrap.innerHTML = `
    <div class="alert-card error-detail-card">
      <div class="alert-title">Gönderim Hata Bilgisi</div>
      <div class="alert-text">
        <textarea class="error-detail-text" readonly>${escapeHtml(safeMessage)}</textarea>
      </div>
      <div class="alert-actions">
        <button class="btn-brand" id="errorClose">Kapat</button>
      </div>
    </div>`;

  root.appendChild(wrap);

  wrap.querySelector("#errorClose").onclick = () => wrap.remove();
}

/* ============================================================
   API ÖNİZLEME POPUP (tek örnek, güvenli)
============================================================ */
function showApiResult(content) {
  const root = document.getElementById("alertRoot");
  // Önce var olanı sil (tek örnek olsun)
  root.querySelectorAll(".alert-backdrop").forEach(n => n.remove());

  const wrap = document.createElement("div");
  wrap.className = "alert-backdrop";
  // Backdrop tıklamasıyla kapansın (karta tıklamada kapanmasın)
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) wrap.remove();
  });

  // İçerik: PNG <img> ya da metin (ZPL/JSON)
  const isString = typeof content === "string";
  const html = isString && content.trim().startsWith("<img")
    ? content
    : `<textarea class="error-detail-text" readonly>${
        isString ? content : JSON.stringify(content, null, 2)
      }</textarea>`;

  wrap.innerHTML = `
    <div class="alert-card" style="pointer-events:auto">
      <div class="alert-title">API Yanıtı</div>
      <div class="alert-text">${html}</div>
      <div class="alert-actions">
        <button class="btn-brand" id="apiOkBtn">Kapat</button>
      </div>
    </div>
  `;
  root.appendChild(wrap);

  wrap.querySelector("#apiOkBtn").onclick = () => wrap.remove();
}

/* ============================================================
   DETAY
============================================================ */
let detailLoadRequest=0;
async function openOrder(id,{missingQueue=false}={}){
  missingOperationActive=missingQueue;
  const request=++detailLoadRequest;
  const { data } = await db.from(TABLE).select("*").eq("siparis_no", id).single();
  if(request!==detailLoadRequest)return;
  if(!data) return toast("Sipariş bulunamadı!");
  if(data.kargo_durumu==="Silindi"){
    let mergedInto;try{mergedInto=JSON.parse(data.kargo_api_yanit||"{}").one_time_reconciliation?.merged_into;}catch{}
    if(Number.isSafeInteger(Number(mergedInto))&&Number(mergedInto)>0&&Number(mergedInto)!==Number(id))return openOrder(Number(mergedInto));
    return toast("Bu sipariş arşivlendi.");
  }
  await loadReturnRefundStatuses([data]);
  if(request!==detailLoadRequest)return;
  markExtras([data],['history','noteDetail']);
  const modal = document.getElementById("orderModal");
  const resetScroll = selectedOrder?.siparis_no !== data.siparis_no || modal.style.display !== "flex";
  selectedOrder = data;
  renderDetails();
  modal.style.display = "flex";
  if (resetScroll) modal.scrollTop = 0;
  void hydrateExtras([data],()=>request===detailLoadRequest&&selectedOrder===data&&modal.style.display==="flex",document.getElementById("orderDetails"),["history","noteDetail"]);
  return data;
}

function closeModal(){
  ++detailLoadRequest;
  document.getElementById("orderModal").style.display = "none";
}

function renderOriginalMessage(order) {
  const message = order.whatsapp_message_text;
  return `<details class="detail-group original-message">
    <summary>Orjinal mesaj <span class="disclosure-action"></span></summary>
    <p class="original-message-hint">Sipariş bilgileriyle karşılaştırmak için gelen mesajı açın.</p>
    <div class="original-message-text">${escapeHtml(message === undefined ? "Mesajı görmek için bölümü açın." : (message || "Bu siparişin orijinal mesajı kayıtlı değil."))}</div>
  </details>`;
}

function renderPreviousWhatsAppMessages(history) {
  const entries = Array.isArray(history) ? history : [];
  if (!entries.length) return "";
  return '<div class="previous-whatsapp-messages" style="margin-top:12px;border-top:1px solid #ddd;padding-top:10px"><strong>Önceki Mesajlar (' + entries.length + ')</strong>' +
    entries.map((entry, index) => {
      const date = entry.degistirilme_tarihi || entry.kayit_tarihi;
      const label = date && !Number.isNaN(Date.parse(date)) ? new Date(date).toLocaleString("tr-TR") : "Tarih belirtilmemiş";
      return '<div style="margin-top:10px"><small>Önceki mesaj ' + (index + 1) + ' · ' + escapeHtml(label) + '</small><div class="original-message-text" style="white-space:pre-wrap;margin-top:4px">' + escapeHtml(entry.mesaj || "") + '</div></div>';
    }).join("") + '</div>';
}
function bindOriginalMessage(order, panel = document.querySelector("#orderDetails .original-message")) {
  if (!panel) return;
  let loading = false;
  panel.addEventListener("toggle", async () => {
    if (!panel.open || loading || order.whatsapp_mesaj_gecmisi !== undefined) return;
    loading = true;
    const content = panel.querySelector(".original-message-text");
    content.textContent = "Orijinal mesaj yükleniyor…";
    try {
      const { data, error } = await db.from("tum_siparisler")
        .select("whatsapp_message_text,whatsapp_mesaj_gecmisi").eq("siparis_no", order.siparis_no).maybeSingle();
      if (error) throw error;
      order.whatsapp_message_text = data?.whatsapp_message_text ?? null;
      order.whatsapp_mesaj_gecmisi = data?.whatsapp_mesaj_gecmisi ?? [];
      content.textContent = order.whatsapp_message_text || "Bu siparişin orijinal mesajı kayıtlı değil.";
      panel.querySelector(".previous-whatsapp-messages")?.remove();
      content.insertAdjacentHTML("afterend", renderPreviousWhatsAppMessages(order.whatsapp_mesaj_gecmisi));
    } catch (error) {
      content.textContent = "Orijinal mesaj alınamadı. Bölümü kapatıp yeniden açarak tekrar deneyin.";
      console.error("Orijinal mesaj alınamadı:", error);
    } finally {
      loading = false;
    }
  });
}

function renderDetails() {
  const d = selectedOrder;

  /* — TÜM BUTONLARI RESETLE — */
  document.querySelectorAll("#actionButtons button").forEach(btn => {
    btn.style.display = "inline-block";
  });

  /* — DETAY HTML — */
document.getElementById("orderDetails").innerHTML = `
${missingOperationNavigation()}
<section class="detail-overview" aria-label="Sipariş özeti">
 <div class="detail-overview-main"><div class="detail-order-identifiers"><span class="detail-eyebrow">SİPARİŞ #${Number(d.siparis_no)}</span><span class="detail-reference-number">Referans No: <strong>${escapeHtml(d.kargo_siparis_no || "—")}</strong></span></div>${OrderSplit.related(d)}<h3>${escapeHtml(d.ad_soyad || "Müşteri")}</h3><div class="detail-overview-status">${orderStageBadge(d)}</div></div>
 <div class="detail-overview-total"><strong>${escapeHtml(OrderSplit.formatAmount(d.toplam_tutar))} <small>TL</small></strong><span>${escapeHtml(d.odeme_sekli || "Belirtilmemiş")}</span>${OrderSplit.button(d)}</div>
</section>
<div class="detail-compact-meta">
 ${d.musteri_tel?`<a class="detail-contact-phone" href="tel:${escapeHtml(String(d.musteri_tel).replace(/[^0-9+]/g,""))}">${escapeHtml(d.musteri_tel)}</a>`:""}
 <span>${escapeHtml(formatDateTimeTR(d.tarih))}</span><span class="detail-taker">Sipariş alan: ${orderTakerMarkup(d)}</span>
</div>
<div class="detail-layout detail-layout--compact">
 <div class="detail-column detail-column-customer"><div class="detail-group">
  <div class="detail-title">Teslimat adresi</div>
  <div class="detail-item detail-delivery-type">${d.subeden_teslim===true?"Şubeden teslim"+(d.teslim_subesi?" · "+escapeHtml(d.teslim_subesi):""):"Adrese teslim"}</div>
  ${d.teslim_sekli_kontrol===true?'<div class="detail-item" role="alert">Teslim şeklini kontrol edin.</div>':""}
  <div class="detail-item detail-address-text">${escapeHtml(d.adres??"—")}</div>
  <div class="detail-item detail-city-line"><strong>${escapeHtml(d.sehir??"—")} / ${escapeHtml(d.ilce??"—")}</strong><button class="btn-mini" onclick="queryCityDistrictCodes()">Sor</button></div>
  <div class="detail-address-tools"><small>Kodlar: ${escapeHtml(d.sehir_kodu??"—")} / ${escapeHtml(d.ilce_kodu??"—")}</small>${d.kargo_durumu==="Kargolandı"&&isGaziAdmin?'<button id="btnReferenceLabel" class="btn-reference-mini" type="button" onclick="printReferenceLabel()">Referans Etiketi</button>':""}</div>
 </div></div>
 <div class="detail-column detail-column-order"><div class="detail-group">
  <div class="detail-title">Ürün bilgisi</div><div class="detail-product-lines">${escapeHtml(parseProduct(d.urun_bilgisi))}</div>
  <div class="detail-parcel-line">${cargoCountBadge(d.kargo_adet)}<span>paket</span><strong>${escapeHtml(CargoWeights.display(d.kargo_kg,d.kargo_adet)||"—")} kg</strong></div>
 </div></div>
 ${d.notlar?`<div class="detail-group detail-note"><div class="detail-title">Sipariş notu</div><div class="note-text">${escapeHtml(d.notlar)}</div></div>`:""}
 ${d.sistem_notu?`<div class="detail-group detail-system-note"><div class="detail-title">Sistem notu</div><div class="note-text">${escapeHtml(d.sistem_notu)}</div></div>`:""}
</div>
${OrderReceipts.markup(d)}
${OrderInvoices.markup(d,{isAdmin:isGaziAdmin,table:TABLE})}
${extraSlot(d,'noteDetail')}
${extraSlot(d,'history')}
${renderOriginalMessage(d)}
`;

  document.getElementById("orderDetails").insertAdjacentHTML("beforeend",renderCargoTracking(d) + renderReturnMovements(d) + renderReturnDetail(d));
  bindOriginalMessage(d);
  OrderReceipts.mount(db,d,document.getElementById("orderDetails"),()=>loadOrders(true));
  OrderInvoices.mount(db,d,document.getElementById("orderDetails"),{isAdmin:isGaziAdmin,table:TABLE,publicKey:SUPABASE_KEY});
  /* ============================================================
      1) SOR BUTONU — SADECE Bekliyor & Hazırlandı
  ============================================================ */
  try {
    const sorBtn = document.querySelector(".btn-mini");
    if (sorBtn) {
      sorBtn.style.display = ["Bekliyor", "Hazırlandı"].includes(d.kargo_durumu)
        ? "inline-block"
        : "none";
    }
  } catch {}

  /* ============================================================
      2) DÜZENLE BUTONU
         Hazırlandı → Göster
         Kargolandı → Gizle
  ============================================================ */
  try {
    const duzenleBtn = document.querySelector("#actionButtons .btn-warning");
    if (duzenleBtn && d.kargo_durumu === "Kargolandı") {
      duzenleBtn.style.display = "none";
    }
  } catch {}


  /* ============================================================
      3) BEKLİYOR BUTONU
         Bekleyen → gizle
         Hazırlandı → göster
         Diğer durumlar → gizle
  ============================================================ */
  try {
    const bekliyorBtn = document.getElementById("btnWaiting");

    if (bekliyorBtn) {
      if (d.kargo_durumu === "Bekliyor") {
        bekliyorBtn.style.display = "none";
      } else if (d.kargo_durumu === "Hazırlandı") {
        bekliyorBtn.style.display = "inline-block";
      } else {
        bekliyorBtn.style.display = "none";
      }
    }
  } catch {}


  /* ============================================================
      4) DİĞER BUTONLAR
  ============================================================ */

  const iptal = d.kargo_durumu === "İptal";
  const kargo = d.kargo_durumu === "Kargolandı";
  const tamam = currentTab === "tamamlandi" || d.kargo_durumu === "Tamamlandı" || d.isDelivered === true || Number(d.shipmentStatusCode) === 5;

  // Bekleyen siparişler doğrudan kargoya gönderilir.
  document.getElementById("btnCargo").style.display =
    ["Bekliyor","Hazırlandı"].includes(d.kargo_durumu) ? "inline-block" : "none";

  // Gönderi iptali Kargo hareketleri bölümünden yapılır.
  const cancelOrderButton=document.getElementById("btnCancelOrder");
  if(cancelOrderButton)cancelOrderButton.style.display=hasExistingShipment(d) ? "none" : "inline-block";

  // Mevcut etiketi tekrar aç; yeni kargo / barkod oluşturma.
  document.getElementById("btnBarcode").style.display =
    canPrintCargoLabel(d) ? "inline-block" : "none";
  updateCargoLabelButton(document.getElementById("btnBarcode"),d);

  // Tamamlandı → butonları kapat, sadece kapat butonu açık kalsın
  if (tamam) {
    document.querySelectorAll("#actionButtons button").forEach(btn => {
      btn.style.display = "none";
    });
    document.querySelector("#actionButtons .btn-close").style.display = "inline-block";
  }

  // İptal → tüm actionButtons gizli, restoreButtons açık
  document.getElementById("actionButtons").style.display = iptal ? "none" : "flex";
  document.getElementById("restoreButtons").style.display = iptal ? "flex" : "none";

  // edit mode kapanmalı
  document.getElementById("editButtons").style.display = "none";
  document.getElementById("cancelForm").style.display = "none";
}


/* ============================================================
   ŞEHİR/İLÇE KODU SOR  (ORİJİNAL - WEBHOOK İLE)
============================================================ */
async function queryCityDistrictCodes(){
  const id=selectedOrder?.siparis_no;if(!id)return;
  toast("Şehir / ilçe kodları sorgulanıyor…");
  try{await cargoRequest(WH_SEHIR_ILCE,{siparis_no:String(id)});toast("Kodlar güncellendi");await openOrder(id);}
  catch(error){toast(error.message,10000);}
}

/* ============================================================
   ŞEHİR / İLÇE REFERANSI
============================================================ */
async function loadCities(){
  if(cityCache.length) return cityCache;

  const { data, error } = await db
    .from("sehir")
    .select("id, name")
    .order("name", { ascending:true });

  if(error){
    toast("Şehir listesi alınamadı");
    return [];
  }

  cityCache.splice(0, cityCache.length, ...(data || []));
  return cityCache;
}

function normalizeDistrictKey(value){
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g,"")
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g,"i")
    .replace(/[^a-z0-9]/g,"");
}

function deduplicateDistricts(rows){
  const unique=new Map();
  const score=row=>{
    const code=String(row.code ?? "").trim();
    const legacyId=/^\d{2}-/.test(String(row.id ?? ""));
    return (/^\d{2}$/.test(code)?2:0)+(legacyId?1:0);
  };

  for(const row of rows || []){
    const key=normalizeDistrictKey(row.name);
    if(!key)continue;
    const current=unique.get(key);
    if(!current||score(row)>score(current))unique.set(key,row);
  }

  return [...unique.values()].sort((a,b)=>String(a.name ?? "").localeCompare(String(b.name ?? ""),"tr"));
}

async function loadDistricts(cityId){
  if(!cityId) return [];
  if(districtCache.has(cityId)) return districtCache.get(cityId) || [];

  const { data, error } = await db
    .from("ilce")
    .select("id, city_id, name, code")
    .eq("city_id", cityId)
    .order("name", { ascending:true });

  if(error){
    toast("İlçe listesi alınamadı");
    districtCache.set(cityId, []);
    return [];
  }

  const districts=deduplicateDistricts(data || []);
  districtCache.set(cityId, districts);
  return districts;
}

function findCityIdForOrder(order, cities){
  if(order?.sehir_kodu){
    const hit = cities.find(c => String(c.id) === String(order.sehir_kodu));
    if(hit) return String(hit.id);
  }

  if(order?.sehir){
    const hit = cities.find(c => c.name?.toLowerCase() === order.sehir.toLowerCase());
    if(hit) return String(hit.id);
  }

  return "";
}

function findDistrictIdForOrder(order, districts){
  if(order?.ilce_kodu){
    const hit = districts.find(d => String(d.code) === String(order.ilce_kodu));
    if(hit) return String(hit.id);
  }

  if(order?.ilce){
    const hit = districts.find(d => d.name?.toLowerCase() === order.ilce.toLowerCase());
    if(hit) return String(hit.id);
  }

  return "";
}

function renderOptions(selectEl, list, { placeholder="Seçiniz", selectedValue="", includeCode=false } = {}){
  if(!selectEl) return;
  const opts = [`<option value="">${placeholder}</option>`];
  (list || []).forEach(item => {
    const attrs = [
      `value="${item.id}"`,
      includeCode ? `data-code="${item.code ?? ''}"` : ""
    ].filter(Boolean).join(" ");

    opts.push(`<option ${attrs}>${item.name}</option>`);
  });

  selectEl.innerHTML = opts.join("");
  if(selectedValue) selectEl.value = String(selectedValue);
}

async function populateDistrictSelect(cityId, selectedDistrictId){
  const districtSelect = document.getElementById("ilce_select");
  const ilceInput      = document.getElementById("ilce");
  const ilceKoduInput  = document.getElementById("ilce_kodu");

  const districts = await loadDistricts(cityId);

  renderOptions(districtSelect, districts, {
    placeholder: cityId ? "İlçe seçiniz" : "Önce şehir seçin",
    selectedValue: selectedDistrictId,
    includeCode: true,
  });

  const active = districtSelect?.selectedOptions?.[0];
  if(active){
    ilceInput.value = active.textContent;
    ilceKoduInput.value = active.dataset.code || "";
  }else{
    ilceInput.value = "";
    ilceKoduInput.value = "";
  }
}

/* ============================================================
   DÜZENLEME
============================================================ */
function bindCargoPackageControls(){
  const kgInput=document.getElementById("kargo_kg");
  const countInput=document.getElementById("kargo_adet");
  const controls=document.getElementById("cargo_package_controls");
  const summary=document.getElementById("cargo_package_summary");
  if(!kgInput||!countInput||!controls)return;

  const readWeights=({syncCount=false}={})=>{
    const raw=String(kgInput.value??"").replace(/kg/gi,"").trim();
    if(!raw)return [];
    if(raw.includes("+")){
      const weights=raw.split("+").map(value=>Number(value.trim().replace(",", ".")));
      if(weights.some(weight=>!Number.isFinite(weight)||weight<=0))return null;
      if(syncCount)countInput.value=String(weights.length);
      return weights;
    }
    const count=Number(countInput.value);
    if(Number.isSafeInteger(count)&&count>0){
      try{return CargoWeights.parse(raw,count);}
      catch{return null;}
    }
    const weight=Number(raw.replace(",", "."));
    return Number.isFinite(weight)&&weight>0?[weight]:null;
  };

  const refresh=({syncCount=false}={})=>{
    const weights=readWeights({syncCount});
    if(!weights){
      summary.textContent="KG listesini kontrol edin.";
      return;
    }
    controls.querySelectorAll(".cargo-package-stepper").forEach(row=>{
      const target=Number(row.dataset.weight);
      row.querySelector("output").textContent=String(weights.filter(weight=>Math.abs(weight-target)<0.000001).length);
    });
    summary.textContent=weights.length?"Toplam "+weights.length+" paket":"Paket eklemek için + tuşunu kullanın.";
  };

  kgInput.addEventListener("input",()=>refresh({syncCount:true}));
  countInput.addEventListener("input",()=>refresh());

  controls.addEventListener("click",event=>{
    const button=event.target.closest("button[data-cargo-step]");
    if(!button)return;
    const row=button.closest(".cargo-package-stepper");
    const weight=Number(row?.dataset.weight);
    const weights=readWeights();
    if(!weights){
      toast("Önce Kargo KG listesindeki değerleri düzeltin.",5000);
      return;
    }
    if(button.dataset.cargoStep==="plus"){
      if(weights.length>=100){
        toast("Paket adedi 100'ü geçemez.",5000);
        return;
      }
      weights.push(weight);
    }else{
      let index=-1;
      for(let i=weights.length-1;i>=0;i--){
        if(Math.abs(weights[i]-weight)<0.000001){index=i;break;}
      }
      if(index<0)return;
      if(weights.length===1){
        toast("En az bir paket kalmalı.",5000);
        return;
      }
      weights.splice(index,1);
    }
    kgInput.value=weights.join("+");
    countInput.value=String(weights.length);
    refresh();
  });

  refresh();
}

async function enterEditMode(){
  branchSelector=null;
  const d = selectedOrder;
  const deliveryLocked = !!(d.orderinvoiceid || d.kargo_takip_kodu);
  const cities = await loadCities();
  const selectedCityId = findCityIdForOrder(d, cities);
  const districts = selectedCityId ? await loadDistricts(selectedCityId) : [];
  const selectedDistrictId = findDistrictIdForOrder(d, districts);

  document.getElementById("orderDetails").innerHTML = `
    <div class="edit-card">
      <div class="edit-card__header">
        <div>
          <p class="eyebrow">Sipariş No</p>
          <p class="title">${d.siparis_no}</p>
        </div>
        <div class="pill">Durum: ${d.kargo_durumu}</div>
      </div>

      <div class="edit-grid">
        <div class="form-field"><label>Ad Soyad</label><input id="ad_soyad" value="${d.ad_soyad??""}"></div>
        <div class="form-field"><label>Sipariş Tel</label><input id="siparis_tel" value="${d.siparis_tel??""}"></div>
        <div class="form-field"><label>Müşteri Tel</label><input id="musteri_tel" value="${d.musteri_tel??""}"></div>

        <div class="form-field full-row"><label>Adres</label><textarea id="adres">${d.adres??""}</textarea></div>

        <div class="form-field">
          <label for="delivery_select">Teslim şekli</label>
          <select id="delivery_select" ${deliveryLocked ? "disabled" : ""}>
            ${d.teslim_sekli_kontrol === true && !deliveryLocked ? '<option value="" selected>Kontrol gerekli — seçim yapın</option>' : ""}
            <option value="false" ${!d.teslim_sekli_kontrol && d.subeden_teslim !== true || deliveryLocked && d.subeden_teslim !== true ? "selected" : ""}>Adrese teslim</option>
            <option value="true" ${!d.teslim_sekli_kontrol && d.subeden_teslim === true || deliveryLocked && d.subeden_teslim === true ? "selected" : ""}>Şubeden teslim</option>
          </select>
        </div>
        <div class="form-field" id="delivery_branch_field" ${d.subeden_teslim === true ? "" : "hidden"}>
          <label for="delivery_branch_select">Teslim alınacak DHL şubesi</label><select id="delivery_branch_select" disabled><option>Önce il ve ilçe seçin</option></select><input id="delivery_branch" type="hidden" value="${escapeHtml(d.teslim_subesi ?? "")}"><p id="delivery_branch_info" class="branch-selector-info" role="status"></p><button id="delivery_branch_retry" class="btn-mini" type="button" hidden>Şubeleri yeniden getir</button>
        </div>
        ${deliveryLocked ? '<div class="form-field full-row"><small>Mevcut DHL kaydı var. Teslim şekli değişikliği için kargo kaydının yeniden açılması gerekir.</small></div>' : ""}

        <div class="form-field">
          <label>Şehir</label>
          <select id="sehir_select" required></select>
          <input id="sehir" type="hidden" value="${d.sehir ?? ""}">
        </div>

        <div class="form-field">
          <label>İlçe</label>
          <select id="ilce_select" required></select>
          <input id="ilce" type="hidden" value="${d.ilce ?? ""}">
        </div>

        <div class="form-field">
          <label>Şehir Kodu</label>
          <input id="sehir_kodu" class="input-ghost" value="${d.sehir_kodu ?? ""}" readonly>
        </div>

        <div class="form-field">
          <label>İlçe Kodu</label>
          <input id="ilce_kodu" class="input-ghost" value="${d.ilce_kodu ?? ""}" readonly>
        </div>

        <div class="form-field">
          <label for="kargo_adet">Kargo Adet</label>
          <input id="kargo_adet" value="${d.kargo_adet??""}">
          <small class="cargo-package-help">+ / − ile paket sayısını ayarlayabilirsiniz.</small>
        </div>
        <div class="form-field full-row cargo-kg-field">
          <label for="kargo_kg">Kargo KG</label>
          <div class="cargo-kg-editor">
            <input id="kargo_kg" value="${escapeHtml(CargoWeights.display(d.kargo_kg,d.kargo_adet))}" placeholder="10+5+1">
            <div class="cargo-package-controls" id="cargo_package_controls" role="group" aria-label="Paket ağırlığı ekle veya çıkar">
              <div class="cargo-package-stepper" data-weight="10">
                <span class="cargo-package-weight">10 kg</span>
                <button type="button" data-cargo-step="plus" aria-label="10 kg paket ekle">+</button>
                <output aria-live="polite">0</output>
                <button type="button" data-cargo-step="minus" aria-label="10 kg paketi çıkar">−</button>
              </div>
              <div class="cargo-package-stepper" data-weight="5">
                <span class="cargo-package-weight">5 kg</span>
                <button type="button" data-cargo-step="plus" aria-label="5 kg paket ekle">+</button>
                <output aria-live="polite">0</output>
                <button type="button" data-cargo-step="minus" aria-label="5 kg paketi çıkar">−</button>
              </div>
              <div class="cargo-package-stepper" data-weight="1">
                <span class="cargo-package-weight">1 kg</span>
                <button type="button" data-cargo-step="plus" aria-label="1 kg paket ekle">+</button>
                <output aria-live="polite">0</output>
                <button type="button" data-cargo-step="minus" aria-label="1 kg paketi çıkar">−</button>
              </div>
            </div>
          </div>
          <small id="cargo_package_summary" class="cargo-package-summary" aria-live="polite"></small>
        </div>

        <div class="form-field full-row"><label>Ürün</label><textarea id="urun_bilgisi">${d.urun_bilgisi??""}</textarea></div>
        <div class="form-field"><label>Tutar</label><input id="toplam_tutar" value="${escapeHtml(OrderSplit.formatAmount(d.toplam_tutar??"",false))}"></div>
        <div class="form-field"><label>Ödeme</label><input id="odeme_sekli" value="${d.odeme_sekli??""}"></div>
        <div class="form-field full-row"><label>Not</label><textarea id="notlar">${d.notlar??""}</textarea></div>
      </div>
    </div>
    ${renderOriginalMessage(d)}`;
  bindOriginalMessage(d);
  bindCargoPackageControls();

  document.getElementById("delivery_select").addEventListener("change", event => {
    document.getElementById("delivery_branch_field").hidden = event.target.value !== "true";
  });

  renderOptions(document.getElementById("sehir_select"), cities, {
    placeholder: "Şehir seçiniz",
    selectedValue: selectedCityId,
  });

  await populateDistrictSelect(selectedCityId, selectedDistrictId);

  const citySelect = document.getElementById("sehir_select");
  const districtSelect = document.getElementById("ilce_select");
  const sehirInput = document.getElementById("sehir");
  const ilceInput = document.getElementById("ilce");
  const sehirKoduInput = document.getElementById("sehir_kodu");
  const ilceKoduInput = document.getElementById("ilce_kodu");

  // ilk açılış değerleri
  sehirInput.value = citySelect?.selectedOptions?.[0]?.textContent || (d.sehir ?? "");
  sehirKoduInput.value = citySelect?.value || (d.sehir_kodu ?? "");

  const activeDistrict = districtSelect?.selectedOptions?.[0];
  if(activeDistrict){
    ilceInput.value = activeDistrict.textContent;
    ilceKoduInput.value = activeDistrict.dataset.code || "";
  }

  citySelect?.addEventListener("change", async()=>{
    const name = citySelect.selectedOptions?.[0]?.textContent || "";
    sehirInput.value = name;
    sehirKoduInput.value = citySelect.value || "";
    await populateDistrictSelect(citySelect.value, "");
  });

  districtSelect?.addEventListener("change", ()=>{
    const opt = districtSelect.selectedOptions?.[0];
    ilceInput.value = opt?.textContent || "";
    ilceKoduInput.value = opt?.dataset.code || "";
  });

  branchSelector=bindBranchSelector({order:d,locked:deliveryLocked,request:body=>cargoRequest(CONFIG.webhooks.subeler,body)});
  document.getElementById("actionButtons").style.display = "none";
  document.getElementById("editButtons").style.display = "flex";
}

async function saveEdit(){
  const citySelect = document.getElementById("sehir_select");
  const districtSelect = document.getElementById("ilce_select");

  const delivery = document.getElementById("delivery_select")?.value;
  if (!["true", "false"].includes(delivery)) return toast("Adrese teslim veya Şubeden teslim seçin.", 6000);
  if (!citySelect?.value || citySelect.disabled) {
    citySelect?.focus();
    return toast("Devam etmek için il seçin.", 6000);
  }
  const districtOption = districtSelect?.selectedOptions?.[0];
  if (!districtSelect?.value || districtSelect.disabled || !districtOption?.dataset.code) {
    districtSelect?.focus();
    return toast("Devam etmek için ilçe seçin.", 6000);
  }
  const deliveryLocked = !!(selectedOrder.orderinvoiceid || selectedOrder.kargo_takip_kodu);
  const branchName = document.getElementById("delivery_branch")?.value.trim();
  if (delivery === "true" && (!branchName || !branchSelector?.valid())) {
    document.getElementById("delivery_branch_select")?.focus();
    return toast(deliveryLocked ? "Teslim alınacak DHL şubesi eksik. Mevcut DHL kaydını iptal edip şube seçin." : "Teslim alınacak DHL şubesini listeden seçin.", 6000);
  }
  const sehirName = citySelect.selectedOptions[0].textContent;
  const ilceName = districtOption.textContent;
  const sehirKoduVal = citySelect.value;
  const ilceKoduVal = districtOption.dataset.code;

  let normalizedKg;
  try { normalizedKg = CargoWeights.normalize(kargo_kg.value, kargo_adet.value); }
  catch(error) { return toast(error.message,6000); }
  const updated = {
    ad_soyad: ad_soyad.value, siparis_tel: siparis_tel.value, musteri_tel: musteri_tel.value,
    adres: adres.value, sehir: sehirName, ilce: ilceName,
    sehir_kodu: sehirKoduVal, ilce_kodu: ilceKoduVal,
    kargo_adet: kargo_adet.value, kargo_kg: normalizedKg,
    urun_bilgisi: urun_bilgisi.value, toplam_tutar: toplam_tutar.value,
    odeme_sekli: odeme_sekli.value, notlar: notlar.value
  };
  if (!(selectedOrder.orderinvoiceid || selectedOrder.kargo_takip_kodu)) {
    updated.subeden_teslim = delivery === "true";
    updated.teslim_subesi = updated.subeden_teslim ? document.getElementById("delivery_branch").value.trim() || null : null;
    updated.teslim_sekli_kontrol = false;
  }
  if (!await updateSelectedOrder(updated)) return;
  toast("Kaydedildi");
  const continueMissing=missingOperationActive&&!missingDeliveryFields({...selectedOrder,...updated}).length;
  closeModal();
  await refreshOperationCounts();
  void loadOrders(true);
  if(continueMissing)await openNextMissingOperation();
}

async function updateSelectedOrder(values) {
  if (!selectedOrder?.siparis_no) { toast("Önce sipariş seçin."); return false; }
  try {
    const { data, error } = await db.from(TABLE).update(values)
      .eq("siparis_no", selectedOrder.siparis_no).select("siparis_no").single();
    if (error || !data) throw error || new Error("Kayıt güncellenemedi");
    return true;
  } catch (error) {
    console.error("Güncelleme hatası:", error);
    toast("İşlem tamamlanamadı. Değişiklikler kaydedilmedi.");
    return false;
  }
}

function cancelEdit(){
  renderDetails();
  document.getElementById("editButtons").style.display = "none";
  document.getElementById("actionButtons").style.display = "flex";
}

/* ============================================================
   DURUMLAR
============================================================ */
let waitingBusy = false;

async function setWaiting(){
  if (waitingBusy) return;
  waitingBusy = true;

  const siparisNo = selectedOrder?.siparis_no;

  if(!siparisNo){
    waitingBusy = false;
    return toast("Sipariş numarası bulunamadı.");
  }

  // Önce panel/veritabanı durumunu değiştir
  const { error } = await db
    .from(TABLE)
    .update({ kargo_durumu: "Bekliyor" })
    .eq("siparis_no", siparisNo);

  if(error){
    waitingBusy = false;
    console.error(error);
    return toast("Sipariş güncellenemedi.");
  }

  // Kullanıcıya ANINDA sonucu göster
  toast("Sipariş Bekliyor ⏳");
  closeModal();
  loadOrders(true);

  // WhatsApp işlemini arkada yap.
  // Panel bunun bitmesini BEKLEMİYOR.
  db.functions.invoke("whatsapp-reaction", {
    body: {
      siparis_no: siparisNo,
      emoji: "⏳"
    }
  }).then(({ error }) => {
    if(error) console.error("WhatsApp reaksiyon hatası:", error);
  }).catch(err => {
    console.error("WhatsApp reaksiyon hatası:", err);
  }).finally(() => {
    waitingBusy = false;
  });
}

async function directShipFromDetail(button){
  if(button.disabled)return;
  button.disabled=true;
  try{await sendToCargo(selectedOrder?.siparis_no);}
  finally{button.disabled=false;}
}

let bulkLabelJob=null;
function syncSingleLabelCreateButtons(){
  const locked=bulkLabelJob?.kind==='create';
  document.querySelectorAll('.btn-cargo-label, #btnBarcode').forEach(button=>{
    const isCreate=button.dataset.labelOperation==='create'||button.classList.contains('cargo-label-create');
    if(locked&&isCreate){
      if(!button.disabled||button.dataset.bulkCreateLocked==='1'){
        button.dataset.bulkCreateLocked='1';button.disabled=true;
      }
    }else if(button.dataset.bulkCreateLocked==='1'){
      delete button.dataset.bulkCreateLocked;
      const id=Number(button.closest('[data-order-id]')?.dataset.orderId||selectedOrder?.siparis_no);
      button.disabled=busy.kargola.has(id)||busy.barkod.has(id);
    }
  });
}
function syncBulkLabelButton(){
  syncSingleLabelCreateButtons();
  const box=document.getElementById('bulkLabelTools');
  if(!box)return;
  box.hidden=operationFilter!=='label'&&!bulkLabelJob;
  document.getElementById('bulkLabelPrintBtn').disabled=!!bulkLabelJob;
  const createButton=document.getElementById('bulkLabelCreateBtn');
  if(createButton)createButton.disabled=!!bulkLabelJob;
}
function bulkLabelStatus(message){document.getElementById('bulkLabelStatus').textContent=message;}
async function bulkLabelIds(mode='print'){
  const ids=[];let after=0;
  for(;;){
    let query=db.from(LIST_TABLE).select('siparis_no').or(cargoStateFilter('created'));
    query=mode==='create'
      ? query.or('and(or(kargo_zpl.is.null,kargo_zpl.eq.),or(zpl_base64.is.null,zpl_base64.not.like.JVBER%))')
      : query.or('etiket_yazdirma_sayisi.is.null,etiket_yazdirma_sayisi.eq.0')
        .or('and(kargo_zpl.not.is.null,kargo_zpl.neq.),zpl_base64.like.JVBER%');
    const {data,error}=await query.gt('siparis_no',after).order('siparis_no',{ascending:true}).limit(200);
    if(error)throw error;
    if(!data?.length)break;
    ids.push(...data.map(o=>Number(o.siparis_no)));after=Number(data[data.length-1].siparis_no);
  }
  return ids;
}
async function fetchBulkLabel(id){
  if(busy.kargola.has(id)||busy.barkod.has(id))throw Error('Siparişin başka kargo işlemi sürüyor.');
  busy.kargola.add(id);busy.barkod.add(id);
  try{
    const read=async()=>{
      const {data,error}=await db.from(TABLE).select('*').eq('siparis_no',id).single();
      if(error)throw error;
      if(Number(data.etiket_yazdirma_sayisi||0)!==0)throw Error('Bu sipariş zaten yazdırılmış.');
      if(!canPrintCargoLabel(data)||cargoEnvironment(data)==='test')throw Error('Gönderi artık etiket yazdırmaya uygun değil.');
      return data;
    };
    const order=await read();
    if(!hasCargoLabel(order))throw Error('Etiket henüz oluşmamış. Önce Tamamına etiket oluştur butonunu kullanın.');
    const result=await cargoRequest(WH_BARKOD,{siparis_no:String(id),operation:'print'});
    // Re-read in case a single-label print or shipment update happened during preparation.
    const latest=await read();
    if(String(latest.orderinvoiceid)!==String(order.orderinvoiceid))throw Error('Gönderi kaydı değişti.');
    return {order:latest,base64:result.pdf_base64};
  }finally{busy.kargola.delete(id);busy.barkod.delete(id);}
}
async function saveBulkLabelCounter(order){
  // Set to one only if still unprinted and still the same shipment; never overwrite a newer count.
  const {data,error}=await db.from(TABLE).update({etiket_yazdirma_sayisi:1})
    .eq('siparis_no',order.siparis_no).eq('orderinvoiceid',order.orderinvoiceid)
    .or('etiket_yazdirma_sayisi.is.null,etiket_yazdirma_sayisi.eq.0').select('siparis_no');
  if(error)throw error;
  if(!data?.length){
    const {data:current,error:readError}=await db.from(TABLE).select('orderinvoiceid,etiket_yazdirma_sayisi').eq('siparis_no',order.siparis_no).single();
    if(readError)throw readError;
    if(String(current.orderinvoiceid)!==String(order.orderinvoiceid)||Number(current.etiket_yazdirma_sayisi)<1)throw Error('Gönderi değişti; sayaç güncellenmedi.');
  }
}

function showBulkLabelErrors(errors){
  const box=document.getElementById('bulkLabelErrors');
  box.replaceChildren();box.hidden=!errors.length;
  if(!errors.length)return;
  const summary=document.createElement('summary');summary.textContent=errors.length+' siparişte işlem tamamlanamadı';
  const list=document.createElement('ul');
  for(const error of errors){const li=document.createElement('li');li.textContent='#'+error.id+': '+error.message;list.append(li);}
  box.append(summary,list);
}
async function createBulkLabel(id){
  if(busy.kargola.has(id)||busy.barkod.has(id))throw Error('Siparişin başka kargo işlemi sürüyor.');
  busy.kargola.add(id);busy.barkod.add(id);
  try{
    const {data:order,error}=await db.from(TABLE).select('*').eq('siparis_no',id).single();
    if(error)throw error;
    if(hasCargoLabel(order))return false;
    if(!canPrintCargoLabel(order)||!needsCargoLabelRetry(order)||cargoEnvironment(order)==='test')throw Error('Gönderi artık etiket oluşturmaya uygun değil.');
    await cargoRequest(WH_BARKOD,{siparis_no:String(id),operation:'create'});
    const {data:saved,error:saveError}=await db.from(TABLE).select('*').eq('siparis_no',id).single();
    if(saveError)throw saveError;
    if(String(saved.orderinvoiceid)!==String(order.orderinvoiceid)||!hasCargoLabel(saved))throw Error('Etiket kaydı doğrulanamadı.');
    return true;
  }finally{busy.kargola.delete(id);busy.barkod.delete(id);}
}
async function createAllMissingLabels(){
  if(bulkLabelJob||operationFilter!=='label')return;
  const job={kind:'create',preparing:true};bulkLabelJob=job;syncBulkLabelButton();showBulkLabelErrors([]);
  let created=0,skipped=0;const errors=[];
  try{
    bulkLabelStatus('Etiketi oluşmamış siparişler bulunuyor…');
    const ids=await bulkLabelIds('create');
    if(!ids.length){bulkLabelStatus('Etiketi oluşturulacak uygun sipariş bulunamadı.');return;}
    const uniqueIds=[...new Set(ids)];let completed=0;
    bulkLabelStatus('0 / '+uniqueIds.length+' sipariş tamamlandı · Tüm etiket işlemleri eş zamanlı başlatılıyor…');
    await Promise.all(uniqueIds.map(async id=>{
      try{if(await createBulkLabel(id))created++;else skipped++;}
      catch(error){errors.push({id,message:error.message||'Etiket oluşturulamadı.'});}
      finally{
        completed++;
        bulkLabelStatus(completed+' / '+uniqueIds.length+' sipariş tamamlandı · '+(uniqueIds.length-completed)+' işlem sürüyor…');
      }
    }));
    bulkLabelStatus(created+' siparişin etiketi oluşturuldu'+(skipped?' · '+skipped+' zaten oluşmuştu':'')+(errors.length?' · '+errors.length+' hata':'')+'. Yazdırmak için sağdaki butonu kullanın.');
    showBulkLabelErrors(errors);
    await loadOrders(true);
  }catch(error){bulkLabelStatus(error.message||'Toplu etiket oluşturulamadı.');}
  finally{if(bulkLabelJob===job)bulkLabelJob=null;syncBulkLabelButton();}
}
window.createAllMissingLabels=createAllMissingLabels;

async function printAllUnprintedLabels(){
  if(bulkLabelJob||operationFilter!=='label')return;
  const w=window.open('','_blank');
  if(!w)return toast('Toplu etiket için açılır pencerelere izin verin.');
  const job={w,preparing:true,pending:[]};bulkLabelJob=job;syncBulkLabelButton();showBulkLabelErrors([]);
  const release=()=>{clearInterval(job.timer);if(bulkLabelJob===job)bulkLabelJob=null;syncBulkLabelButton();};
  job.timer=setInterval(()=>{if(w.closed&&!job.preparing&&!job.saving){bulkLabelStatus('Pencere kapatıldı. Yazdır’a basılmayan etiketlerin sayaçları değiştirilmedi.');release();}},1000);
  w.document.body.textContent='Yazdırılmamış siparişler bulunuyor…';
  bulkLabelStatus('Tüm yazdırılmamış siparişler bulunuyor…');
  try{
    const {prepareBulkLabels,confirmBulkLabels}=await import('./bulk-labels.js?v=20261105-bulk-labels');
    const ids=await bulkLabelIds();
    if(!ids.length)throw Error('Oluşmuş ve hiç yazdırılmamış etiket bulunamadı. Önce etiket oluşturabilirsiniz.');
    const result=await prepareBulkLabels(ids,{PDFLib:window.PDFLib,fetchLabel:fetchBulkLabel,decorate:(bytes,order)=>CargoPdfText.apply(bytes,order),isCancelled:()=>w.closed,onProgress:(done,total)=>{
      const message=`${done} / ${total} siparişin etiketi hazırlanıyor…`;
      bulkLabelStatus(message);if(!w.closed)w.document.body.textContent=message;
    }});
    if(!result.orders.length)throw Error('Etiket hazırlanamadı. '+result.failed.map(e=>`#${e.id}: ${e.message}`).join(' · '));
    let binary='';for(const byte of result.bytes)binary+=String.fromCharCode(byte);
    const preview=await openCargoPdf(w,btoa(binary),{ad_soyad:'Toplu Etiketler',siparis_no:new Date().toISOString().slice(0,10),kargo_adet:result.pageCount},{trackPrint:false});
    job.pending=result.orders;
    const panel=w.document.createElement('section');
    panel.style.cssText='padding:10px;background:#f3f5f4;font:14px system-ui;color:#263c2e';
    panel.hidden=!result.failed.length;
    const retry=w.document.createElement('button');retry.type='button';retry.textContent='Sayaç kaydını tekrar dene';retry.hidden=true;
    const status=w.document.createElement('p');status.setAttribute('role','status');
    panel.append(retry,status);
    if(result.failed.length){const errors=w.document.createElement('details'),summary=w.document.createElement('summary'),list=w.document.createElement('ul');summary.textContent=`${result.failed.length} sipariş PDF’ye eklenemedi`;
      for(const error of result.failed){const li=w.document.createElement('li');li.textContent=`#${error.id}: ${error.message}`;list.append(li);}errors.append(summary,list);panel.append(errors);}
    w.document.body.insertBefore(panel,w.document.querySelector('iframe'));
    w.document.body.style.cssText='margin:0;height:100dvh;display:flex;flex-direction:column';
    panel.style.flex='0 0 auto';panel.style.maxHeight='35vh';panel.style.overflow='auto';
    const frame=w.document.querySelector('iframe');frame.style.height='auto';frame.style.flex='1';frame.style.minHeight='200px';
    const saveCounters=async()=>{
      if(job.saving||!job.pending.length)return;
      job.saving=true;preview.print.disabled=true;retry.disabled=true;
      status.textContent='Yazdırma sayaçları kaydediliyor…';
      try{
        const saved=await confirmBulkLabels(job.pending,saveBulkLabelCounter);job.pending=saved.remaining;
        retry.hidden=!saved.errors.length;
        panel.hidden=!result.failed.length&&!saved.errors.length;
        status.textContent=saved.errors.length?saved.errors.map(e=>`#${e.id}: ${e.message}`).join(' · '):'Yazdırma sayaçları güncellendi.';
        if(!saved.errors.length){bulkLabelStatus(`${result.orders.length} siparişin yazdırma sayacı güncellendi.`);release();}
        await loadOrders(true);
      }finally{job.saving=false;preview.print.disabled=false;retry.disabled=false;}
    };
    retry.onclick=saveCounters;
    const openPrintDialog=preview.print.onclick;
    preview.print.onclick=async()=>{
      if(job.saving)return;
      // Open synchronously from the click, preserving browser print permission.
      // Cancelling the native print dialog still counts as opening print.
      try{openPrintDialog();}catch(error){panel.hidden=false;status.textContent='Yazdırma penceresi açılamadı: '+(error.message||'');return;}
      await saveCounters();
    };
    bulkLabelStatus(`${result.orders.length} sipariş · ${result.pageCount} etiket hazır${result.failed.length?` · ${result.failed.length} hata`:''}. PDF penceresindeki Yazdır butonunu kullanın.`);
  }catch(error){
    bulkLabelStatus(error.message||'Toplu etiket hazırlanamadı.');
    if(!w.closed)w.document.body.textContent=error.message||'Toplu etiket hazırlanamadı.';
    release();
  }finally{job.preparing=false;}
}
window.printAllUnprintedLabels=printAllUnprintedLabels;

function cargoPdfFilename(order) {
  const clean=value=>String(value??"").normalize("NFC")
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g," ")
    .replace(/\s+/g," ").trim().replace(/[. ]+$/g,"");
  const name=Array.from(clean(order?.ad_soyad)||"Sipariş").slice(0,140).join("");
  const number=clean(order?.siparis_no)||"Numarasız";
  return `${name} - ${number}.pdf`;
}

async function openCargoPdf(w, base64, order, {trackPrint=true}={}){
  if(!base64?.startsWith("JVBER")) throw new Error("Geçerli etiket PDF'si alınamadı.");
  if(w.closed)throw new Error("Etiket penceresi kapatıldı. Etiketi Yazdır ile tekrar açabilirsiniz.");
  const filename=cargoPdfFilename(order);
  let bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
  if(Object.prototype.hasOwnProperty.call(order||{}, "urun_bilgisi")){
    bytes=await CargoPdfText.apply(bytes,order);
    if(w.closed)throw new Error("Etiket penceresi kapatıldı.");
  }
  // Keep the original PDF in the preview window. The named download link
  // saves these bytes directly, without requesting a virtual server URL.
  const file=new w.File([bytes],filename,{type:"application/pdf"});
  const url=w.URL.createObjectURL(file);
  // The browser releases this window's object URLs when it closes. Do not
  // revoke on unload: that can race with a download already starting.
  w.document.title=filename.replace(/\.pdf$/i,"");
  w.document.body.replaceChildren();
  w.document.body.style.cssText="margin:0;height:100dvh;display:flex;flex-direction:column";
  // Always expose the complete original multi-page PDF; the embedded viewer can initially show only page one.
  const download=w.document.createElement("a");
  download.href=url;download.download=filename;
  const parcelCount=Number(order?.kargo_adet);
  download.textContent=(Number.isSafeInteger(parcelCount)&&parcelCount>1?parcelCount+" koli · ":"")+"PDF indir · "+filename;
  download.style.cssText="display:block;box-sizing:border-box;min-height:42px;padding:10px;background:#e6f1ea;color:#20543b;font:14px system-ui;text-decoration:none";
  const toolbar=w.document.createElement("div");
  toolbar.style.cssText="display:flex;align-items:center;gap:12px;padding:8px 12px;box-sizing:border-box;background:#e6f1ea;min-height:64px;flex:0 0 auto";
  download.style.flex="1";download.style.minWidth="0";download.style.overflowWrap="anywhere";
  const print=w.document.createElement("button");
  print.type="button";print.textContent="Yazdır";
  print.style.cssText="flex:0 0 auto;min-width:136px;min-height:46px;margin:0;padding:12px 28px;border:1px solid #1b4930;border-radius:999px;background:linear-gradient(135deg,#357c51,#20543b);color:#fff;font:700 16px system-ui;letter-spacing:.2px;box-shadow:0 4px 12px #163c2933;cursor:pointer";
  toolbar.append(download,print);
  w.document.body.appendChild(toolbar);
  const frame=w.document.createElement("iframe");
  frame.title=filename;frame.src=url+"#view=FitH&toolbar=0";
  frame.style.cssText=`display:block;border:0;width:100%;flex:1;min-height:0`;
  w.document.body.appendChild(frame);
  const openPrintDialog=()=>{frame.contentWindow.focus();frame.contentWindow.print();};
  print.onclick=trackPrint?()=>{
    try{openPrintDialog();}
    catch(error){toast("Yazdırma penceresi açılamadı. "+(error.message||""),8000);}
  }:openPrintDialog;
  w.document.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();w.close();}});
  // Single labels count once when opened. Bulk printing supplies its own button handler.
  if(trackPrint)await recordCargoLabelPrint(order);
  return {print,frame};
}

async function directShipFromList(siparisNo, button){
  const id=Number(siparisNo);
  if(button.disabled||busy.kargola.has(id))return;
  const label=button.textContent;
  button.disabled=true;button.textContent="Kontrol ediliyor…";
  let shipped=false;
  try{shipped=await sendToCargo(id,{keepList:true})===true;}
  finally{
    button.disabled=shipped;
    button.textContent=shipped?"Kargolandı":label;
    if(!shipped)await loadOrders(true);
  }
}

async function sendToCargo(orderId,{keepList=false}={}){
  const siparisNo=Number(orderId ?? selectedOrder?.siparis_no);
  if(!siparisNo)return toast("Önce sipariş seçin.");
  if(busy.kargola.has(siparisNo))return toast("Kargolama sürüyor.");
  const ok=await confirmModal({title:"Siparişi Kargola",text:"DHL sipariş kaydı oluşturulup Kargolandı aşamasına alınacak. Etiketi Kargolandı sekmesinden ayrıca oluşturabilirsiniz. Devam etmek istiyor musunuz?",confirmText:"Evet, Kargola",cancelText:"Vazgeç"});
  if(!ok||busy.kargola.has(siparisNo))return;
  busy.kargola.add(siparisNo);
  try{
    await ShippingApproval.assert(db,siparisNo);
    const {data:order,error:readError}=await db.from(TABLE).select("*").eq("siparis_no",siparisNo).single();
    if(readError)throw readError;
    if(!["Bekliyor","Hazırlandı"].includes(order?.kargo_durumu))throw new Error("Siparişin aşaması değişmiş. Listeyi yenileyin.");
    if(cargoEnvironment(order)==="test")throw new Error("Test gönderisi canlı bağlantıyla kargolanamaz.");
    if(order.teslim_sekli_kontrol===true)throw new Error("Önce siparişin teslim şeklini kontrol edin.");
    CargoWeights.parse(order.kargo_kg,order.kargo_adet);
    const result=await cargoRequest(WH_KARGOLA,{operation:"kargola",siparis_no:String(siparisNo)});
    if(!result.already_created)db.functions.invoke("whatsapp-reaction",{body:{siparis_no:siparisNo,emoji:"🚚"}}).then(({error})=>{if(error)toast("Kargolandı; WhatsApp emojisi gönderilemedi.",6000);}).catch(()=>toast("WhatsApp emojisi gönderilemedi.",6000));
    toast(result.message||"Sipariş kargolandı. Etiketi ayrıca oluşturabilirsiniz.",6000);
    if(keepList)void refreshOperationCounts();
    else{closeModal();setTab("kargolandi","",true);}
    return true;
  }catch(error){
    toast(error.message,10000);
    if(!keepList)await loadOrders(true);
    return false;
  }
  finally{busy.kargola.delete(siparisNo);}
}

function cargoLabelButtonText(order){
  return hasCargoLabel(order)?`Etiket Yazdır · ${Math.max(0,Number(order?.etiket_yazdirma_sayisi)||0)} kez`:"Etiket Oluştur";
}
function updateCargoLabelButton(button,order){
  if(!button)return;
  button.textContent=cargoLabelButtonText(order);
  button.dataset.labelOperation=hasCargoLabel(order)?"print":"create";
  button.classList.toggle("cargo-label-print",hasCargoLabel(order));
  button.classList.toggle("cargo-label-create",!hasCargoLabel(order));
  syncSingleLabelCreateButtons();
}
async function recordCargoLabelPrint(order){
  try{
    const {data,error}=await db.rpc("gazi_record_label_print",{p_siparis_no:Number(order.siparis_no)});
    if(error)throw error;
    if(!Number.isSafeInteger(data)||data<1)throw Error("Yazdırma sayacı doğrulanamadı");
    order.etiket_yazdirma_sayisi=data;
    void refreshOperationCounts();
    if(Number(selectedOrder?.siparis_no)===Number(order.siparis_no)){
      selectedOrder.etiket_yazdirma_sayisi=data;
      updateCargoLabelButton(document.getElementById("btnBarcode"),selectedOrder);
    }
    document.querySelectorAll('[data-order-id]').forEach(row=>{
      if(Number(row.dataset.orderId)===Number(order.siparis_no)){
        row.querySelectorAll('.btn-cargo-label').forEach(button=>updateCargoLabelButton(button,order));
      }
    });
    document.querySelectorAll('[data-label-print-count]').forEach(el=>{
      if(Number(el.dataset.labelPrintCount)===Number(order.siparis_no))el.textContent=`${data} kez yazdırma açıldı`;
    });
  }catch(error){
    console.error("Etiket yazdırma sayacı:",error);
    toast("Yazdırma açıldı, ancak yazdırma sayısı kaydedilemedi. "+(error.message||""),8000);
  }
}

function hasCargoLabel(order){
  return !!(String(order?.kargo_zpl||"").trim() || String(order?.zpl_base64||"").startsWith("JVBER"));
}

async function retryCargoLabel(siparisNo,button){
  const id=Number(siparisNo);
  if(!Number.isSafeInteger(id)||id<1||button.disabled)return;
  if(busy.kargola.has(id)||busy.barkod.has(id))return toast("Bu siparişin kargo işlemi sürüyor.");
  const operation=button.dataset.labelOperation||(/Yazdır/.test(button.textContent)?"print":"create");
  if(operation==="create"&&bulkLabelJob?.kind==="create")return toast("Toplu etiket oluşturma sürüyor. İşlem bitince tekrar deneyin.");
  // Only an explicit Print click opens a window, synchronously for popup permission.
  const w=operation==="print"?window.open("","_blank"):null;
  if(operation==="print"&&!w)return toast("Etiket ekranı için açılır pencerelere izin verin.");
  if(w)w.document.body.textContent="Paket etiketi hazırlanıyor…";
  busy.kargola.add(id);busy.barkod.add(id);
  const label=button.textContent;button.disabled=true;button.textContent=operation==="create"?"Etiket oluşturuluyor…":"Yazdırma açılıyor…";
  let latestLabelOrder=null;
  try{
    const {data:order,error}=await db.from(TABLE).select("*").eq("siparis_no",id).single();
    if(error)throw error;
    if(!canPrintCargoLabel(order))throw new Error("Bu gönderi kargo hareketine geçmiş. Etiket işlemi kapatıldı.");
    if(operation==="create"&&hasCargoLabel(order)){
      toast("Etiket zaten oluşturulmuş. Etiket Yazdır butonunu kullanabilirsiniz.",6000);
      return;
    }
    if(operation==="print"&&!hasCargoLabel(order))throw new Error("Önce Etiket Oluştur işlemini tamamlayın.");
    if(operation==="create"&&!needsCargoLabelRetry(order))throw new Error("Siparişin durumu değişti. Liste yenileniyor.");
    const result=await cargoRequest(WH_BARKOD,{siparis_no:String(id),operation});
    if(operation==="create"){
      if(!result.label_saved&&!result.pdf_base64)throw new Error("Etiket yanıtı doğrulanamadı.");
      const {data:saved,error:saveError}=await db.from(TABLE).select("*").eq("siparis_no",id).single();
      if(saveError)throw saveError;
      if(!hasCargoLabel(saved))throw new Error("Etiket kaydı doğrulanamadı. Siparişin durumunu kontrol edin.");
      toast("Etiket oluşturuldu. Etiket Yazdır butonuyla açabilirsiniz.",6000);
    }else{
      if(!result.pdf_base64)throw new Error("Etiket PDF'si alınamadı. Etiket Yazdır ile tekrar deneyin.");
      await openCargoPdf(w,result.pdf_base64,order);
      toast((result.kargo_adet||order.kargo_adet||"")+" paket etiketi açıldı.",6000);
    }
  }catch(error){if(w&&!w.closed)w.close();toast(error.message||"Kargo etiketi hazırlanamadı.",10000);}
  finally{
    busy.kargola.delete(id);busy.barkod.delete(id);
    try{
      const {data,error}=await db.from(TABLE).select("*").eq("siparis_no",id).single();
      if(!error&&data){
        latestLabelOrder=data;
        if(selectedOrder?.siparis_no===id)selectedOrder={...selectedOrder,...data};
      }
    }catch(error){console.error("Etiket durumu yenilenemedi:",error);}
    button.disabled=false;
    if(latestLabelOrder)updateCargoLabelButton(button,latestLabelOrder);else button.textContent=label;
    const detailButton=document.getElementById("btnBarcode");
    if(selectedOrder?.siparis_no===id&&detailButton)updateCargoLabelButton(detailButton,selectedOrder);
    await loadOrders(true);
  }
}

const referenceLabelBusy = new Set();
async function printReferenceLabel(orderId){
  const id=Number(orderId ?? selectedOrder?.siparis_no);
  if(!isGaziAdmin||!Number.isSafeInteger(id)||id<1)return;
  if(referenceLabelBusy.has(id))return toast("Referans etiketi hazırlanıyor.");
  const ok=await confirmModal({title:"Referans Etiketi",text:id+" numaralı mevcut DHL gönderisinin referans etiketi açılacak. Bu çıktı referans barkodudur; normal kargo etiketinden ayrıdır.",confirmText:"Etiketi Aç"});
  if(!ok)return;
  const w=window.open("","_blank");if(!w)return toast("Etiket için açılır pencerelere izin verin.");
  w.document.body.textContent="Referans etiketi hazırlanıyor…";
  referenceLabelBusy.add(id);
  try{
    const result=await cargoRequest(CONFIG.webhooks.referans_etiketi,{siparis_no:String(id)});
    if(result.label_type!=="reference")throw new Error("Referans etiketi yanıtı doğrulanamadı.");
    const {data:labelOrder,error:labelOrderError}=await db.from(TABLE).select("siparis_no,ad_soyad").eq("siparis_no",id).single();
    if(labelOrderError)throw labelOrderError;
    await openCargoPdf(w,result.pdf_base64,labelOrder,{trackPrint:false});
    toast("Referans etiketi yazdırmaya hazır.",5000);
  }catch(error){if(!w.closed)w.close();toast(error.message||"Referans etiketi alınamadı.",8000);}
  finally{referenceLabelBusy.delete(id);}
}

async function printBarcode(){
  const id=selectedOrder?.siparis_no;if(!id)return toast("Önce sipariş seçin.");
  const button=document.getElementById("btnBarcode");
  await retryCargoLabel(id,button);
}

function cancelCancelForm(){
  document.getElementById("cancelForm").style.display = "none";
  document.getElementById("actionButtons").style.display = "flex";
}

async function openCancelForm() {
  const isShipped = hasExistingShipment(selectedOrder);

  // 🚨 Kargolanmışsa → daha form açılmadan uyarı ver!
  if (isShipped) {
    const ok = await confirmModal({
      title: "Kargolanmış Siparişi İptal Et",
      text: `Bu sipariş kargoya gönderilmiş durumda. Siparişi iptal etseniz de kargo firmasından ek ücret çıkabilir. Devam etmek istiyor musunuz?`,
      confirmText: "Devam Et",
      cancelText: "Vazgeç"
    });

    if (!ok) return; // vazgeçerse form açma
  }

  // 🟢 Kargolanmamışsa veya onay verildiyse → formu aç
  document.getElementById("cancelForm").style.display = "block";
  document.getElementById("actionButtons").style.display = "none";
}

function hasExistingShipment(order){
  return !!(order?.kargo_takip_kodu || order?.orderinvoiceid || order?.zpl_base64 || ["Kargolandı","Tamamlandı"].includes(order?.kargo_durumu) || Number(order?.shipmentStatusCode)>0);
}



/* ============================================================
   KARGOLANMIŞ İPTAL
============================================================ */

function canCancelShipment(order){
  // Etiketli gönderiler de DHL teslim almadan, iki ayrı onayla iptal edilebilir.
  if(!isGaziAdmin
    || ["sending","sent","uncertain","historical"].includes(order?.sube_etiket_durumu)
    || !isCargoAwaitingHandover(order)
    || ![0,1].includes(Number(order?.shipmentStatusCode))
    || !(order?.orderinvoiceid||order?.kargo_takip_kodu)
    || cargoEnvironment(order)==="test")return false;
  const tracking=cargoTrackingData(order);
  const status=tracking.status||{};
  if(status.isDelivered===true || (Number(status.shipmentStatusCode)>1))return false;
  return !Array.isArray(tracking.movements) || !tracking.movements.some(m=>Number(m.eventSequence)>=2);
}
async function cancelShipmentToWaiting(orderId,button){
  const id=Number(orderId??selectedOrder?.siparis_no);
  if(!isGaziAdmin||!Number.isSafeInteger(id)||id<1||cancelBusy||busy.kargola.has(id)||busy.barkod.has(id))return;
  cancelBusy=true;busy.kargola.add(id);busy.barkod.add(id);
  const label=button?.textContent;
  if(button){button.disabled=true;button.textContent="İptal ediliyor…";}
  try{
    const {data:order,error}=await db.from(TABLE).select("*").eq("siparis_no",id).single();
    if(error)throw error;
    if(!canCancelShipment(order))throw new Error("Yalnızca DHL teslim alımı bekleyen gönderiler iptal edilebilir.");
    const labelled=hasCargoLabel(order)||Number(order.etiket_yazdirma_sayisi)>0||order.print===true;
    const accepted=await confirmModal({title:"Gönderi İptal",text:labelled?"Etiket çıkartılmış. Kargo iptal edilecek. Kabul ediyor musunuz?":"Bu gönderi DHL üzerinden iptal edilecek. DHL onayladığında sipariş Bekleyen aşamasına alınacak. Devam edilsin mi?",confirmText:"Evet, kabul ediyorum",cancelText:"Vazgeç"});
    if(!accepted)return;
    if(labelled&&!await confirmModal({title:"Etiketleri İmha Et",text:"Etiketler imha edilecek. Kabul ediyor musunuz? Eski etiketleri paketlerden çıkarıp fiziksel olarak imha etmelisiniz.",confirmText:"Evet, kabul ediyorum",cancelText:"Vazgeç"}))return;
    const result=await cargoRequest(CONFIG.webhooks.iptal,{operation:"gonderi_iptal",siparis_no:String(id),labelCancellationConfirmed:labelled,labelsDestructionConfirmed:labelled,expectedReference:String(order.kargo_siparis_no||""),expectedShipment:String(order.kargo_takip_kodu||""),reason:"Kargo gönderisi iptal edilerek sipariş yeniden hazırlamak üzere Bekleyen aşamasına alınıyor."});
    if(result.cancelled!==true||result.recordVerified!==true||result.kargo_durumu!=="Bekliyor")throw new Error("İptal ve Bekleyen kaydı doğrulanamadı. Siparişin durumunu kontrol edin.");
    toast(result.message||"Gönderi iptal edildi; sipariş Bekleyen aşamasına alındı.",7000);
    closeModal();setTab("bekleyen","",true);
  }catch(error){toast(error.message||"Gönderi iptali tamamlanamadı.",10000);await loadOrders(true);}
  finally{cancelBusy=false;busy.kargola.delete(id);busy.barkod.delete(id);if(button){button.disabled=false;button.textContent=label;}}
}

let cancelBusy=false;
async function confirmCancel(){
  if(cancelBusy)return;
  const reason=document.getElementById("iptalInput").value.trim();if(!reason)return toast("İptal nedeni gerekli");
  const id=selectedOrder?.siparis_no;if(!id)return;
  cancelBusy=true;
  try{
    const {data:order,error}=await db.from(TABLE).select("*").eq("siparis_no",id).single();if(error)throw error;
    if(hasExistingShipment(order) && cargoEnvironment(order)==="test")throw new Error("Test gönderisi canlı bağlantıyla iptal edilemez.");
    if(hasExistingShipment(order)){
      const result=await cargoRequest(CONFIG.webhooks.iptal,{operation:"iptal",siparis_no:String(id),reason});toast(result.message,6000);
    }else{
      if(!await updateSelectedOrder({kargo_durumu:"İptal",iptal_nedeni:reason,iptal_tarihi:new Date().toISOString()}))return;
      toast("Sipariş iptal edildi");
    }
    closeModal();await loadOrders(true);
  }catch(error){toast(error.message,10000);}
  finally{cancelBusy=false;}
}

async function restoreOrder(){
  const ok = await confirmModal({
    title: "Bekleyenlere Geri Al",
    text: "Bu sipariş bekleyen siparişlere geri alınacaktır. Onaylıyor musunuz?",
    confirmText: "Evet",
    cancelText: "Hayır"
  });

  if(!ok) return;

  if (!await updateSelectedOrder({
    kargo_durumu:"Bekliyor",
    iptal_nedeni:null,
    iptal_tarihi:null
  })) return;

  toast("Sipariş geri alındı");
  closeModal();

  setTimeout(() => loadOrders(true), 1000);
}

/* ============================================================
   ARAMA
============================================================ */
function customerNameSearchPattern(input){
  const raw=String(input||'').trim().toLocaleLowerCase('tr-TR');
  // Name matching only: accents are equivalent; one vowel typo is tolerated in longer names.
  const groups={c:'[cç]',ç:'[cç]',g:'[gğ]',ğ:'[gğ]',o:'[oö]',ö:'[oö]',s:'[sş]',ş:'[sş]',u:'[uü]',ü:'[uü]',i:'[iıİI]',ı:'[iıİI]'};
  const chars=Array.from(raw);
  const escaped=chars.map(c=>groups[c]||(/^[a-z0-9 ]$/.test(c)?c:'\\'+c));
  const patterns=[escaped.join('')];
  if(chars.filter(c=>/[a-zçğıöşü]/.test(c)).length>=5){
    chars.forEach((c,index)=>{if(/[aeıioöuü]/.test(c)){const variant=[...escaped];variant[index]='[aeıiİIoöuü]';patterns.push(variant.join(''));}});
  }
  return '(?:'+patterns.join('|')+')';
}

function buildOrderSearchFilter(input) {
  const raw = input.trim();
  // Match the complete stored reference, including revision/parcel suffixes.
  if (/^AKH45200/i.test(raw))
    return "kargo_siparis_no.eq." + JSON.stringify(raw.toUpperCase());
  const pattern = value => JSON.stringify("%" + value.replace(/[\\%_]/g, character => "\\" + character) + "%");
  const text = pattern(raw);
  const filters = ["ad_soyad", "adres", "kargo_takip_kodu", "iade_kodu"]
    .map(column => column + ".ilike." + text);
  if(/[a-zçğıöşüİ]/i.test(raw))filters.push('ad_soyad.imatch.'+JSON.stringify(customerNameSearchPattern(raw)));
  const digits = raw.replace(/\D/g, "");
  const phoneInput = /^[+\d\s().-]+$/.test(raw) && digits.length >= 3;
  const phone = phoneInput
    ? JSON.stringify("%" + (digits.length >= 10 ? digits.slice(-10) : digits).split("").join("%") + "%")
    : text;
  filters.push("siparis_tel.ilike." + phone, "musteri_tel.ilike." + phone);
  if (/^\d+$/.test(raw)) {
    const value = Number(raw);
    if (Number.isSafeInteger(value) && value <= 2147483647)
      filters.push("siparis_no.eq." + value);
    if (Number.isSafeInteger(value) && value <= 32767)
      filters.push("musteri_no.eq." + value);
  }
  return filters.join(",");
}


function searchActiveOrders() {
  const inTab = !!document.getElementById("tabSearchInput").value.trim();
  return searchOrders(inTab ? "tab" : "all");
}

// Search only after typing pauses; ignore stale responses immediately.
let autoSearchTimer=null;
function cancelAutoSearch(){clearTimeout(autoSearchTimer);autoSearchTimer=null;}
function queueAutoSearch(event){
  const id=event.target?.id;
  if(!["searchInput","tabSearchInput"].includes(id))return;
  cancelAutoSearch();
  document.getElementById(id==="searchInput"?"tabSearchInput":"searchInput").value="";
  ++listRequest;
  if(event.isComposing)return;
  const value=event.target.value;
  autoSearchTimer=setTimeout(()=>{
    autoSearchTimer=null;
    if(document.getElementById(id).value!==value)return;
    searchOrders(id==="tabSearchInput"?"tab":"all");
  },350);
}
document.addEventListener("input",queueAutoSearch);
document.addEventListener("compositionstart",event=>{
  if(["searchInput","tabSearchInput"].includes(event.target?.id)){cancelAutoSearch();++listRequest;}
});
document.addEventListener("compositionend",queueAutoSearch);

async function searchOrders(scope = "all", append=false) {
  syncCargoTools();
  const inTab = scope === "tab";
  const inputId = inTab ? "tabSearchInput" : "searchInput";
  document.getElementById(inTab ? "searchInput" : "tabSearchInput").value = "";
  const raw = document.getElementById(inputId).value.trim();
  if (!raw) return loadOrders(true);
  if(!append)currentPage=1;
  const request = ++listRequest;
  listLoading=true;
  const loadButton=document.getElementById("loadMoreBtn");
  if(loadButton){loadButton.disabled=true;loadButton.textContent="Yükleniyor…";}
  updateListHeading(!inTab, "Aranıyor…");
  try {
    let query = db.from(LIST_TABLE).select("*",{count:"exact"})
      .or("kargo_durumu.is.null,kargo_durumu.neq.Silindi");
    if (inTab) query = applyCargoFilter(applyTabFilter(query,currentTab,operationFilter,cargoFilterGlobal));
    const start=(currentPage-1)*PAGE_SIZE;
    const { data, error, count } = await orderReturnQuery(query.or(buildOrderSearchFilter(raw)),inTab && currentTab === "iade" && !cargoFilterGlobal)
      .order("liste_sira_no", { ascending: inTab && currentTab === "bekleyen" }).order("siparis_no", { ascending: true }).range(start,start+PAGE_SIZE-1);
    if (request !== listRequest) return;
    if (error) throw error;
    renderTableHeader();
    const matches = data || [];
    await loadReturnRefundStatuses(matches);
    if(request!==listRequest)return;
    markExtras(matches);
    const hasMore=typeof count==="number"?count>currentPage*PAGE_SIZE:matches.length===PAGE_SIZE;
    renderTable(matches, { append, hasMore });
    void hydrateExtras(matches,()=>document.getElementById("ordersBody")?.isConnected!==false,document.getElementById("ordersBody"));
    const shown=document.getElementById("ordersBody").querySelectorAll('tr[data-order-id]').length;
    updateListHeading(!inTab, `${shown} kayıt gösteriliyor · ${count ?? shown} sonuç · ${inTab ? "Bu sekmede arama" : "Tüm siparişlerde arama"}`);
  } catch (error) {
    if (request !== listRequest) return;
    if(append)currentPage=Math.max(1,currentPage-1);
    updateListHeading(!inTab, "Arama tamamlanamadı. Yeniden deneyin.");
    toast("Arama yapılırken bir hata oluştu!");
  } finally {
    if(request===listRequest){listLoading=false;if(loadButton){loadButton.disabled=false;loadButton.textContent="Daha Fazla";}}
  }
}

function clearSearch(){
  cancelAutoSearch();
  document.getElementById("searchInput").value="";
  document.getElementById("tabSearchInput").value="";
  loadOrders(true,false);
}

/* ============================================================
   TAB / LOAD MORE / MOBİL MENÜ
============================================================ */
function updateListHeading(search, summary) {
  const titles = {web:"Web Siparişleri",bekleyen:"Bekleyen Siparişler", kargolandi:"Kargolanan Siparişler", tamamlandi:"Tamamlanan Siparişler", iade:"İade Siparişleri", sorunlu:"Sorunlu Siparişler", iptal:"İptal Edilen Siparişler"};
  const title = document.getElementById("pageTitle");
  const info = document.getElementById("listSummary");
  const cargoTitles={all:"Tüm Kargolar",created:"Hazırlandı · Tüm Kargolar",transit:"Yolda · Tüm Kargolar",delivery:"Dağıtımda · Tüm Kargolar",delivered:"Teslim Edildi · Tüm Kargolar",problem:"Sorun · Tüm Kargolar",return:"Geri Geliyor · Tüm Kargolar"};
  if (title) title.textContent = search ? "Arama Sonuçları" : (cargoFilterGlobal ? cargoTitles[cargoFilter] : OPERATION_CARDS[operationFilter]?.title || (operationFilter==="missing"?"Eksik Bilgili Bekleyen Siparişler":titles[currentTab]));
  if (info) info.textContent = summary;
}

function setTab(tab, operation="", forceCounts=false){
  cancelAutoSearch();
  operationFilter=operation==="missing"&&tab==="bekleyen"?"missing":OPERATION_CARDS[operation]?.tab===tab ? operation : "";
  document.querySelectorAll("[data-operation]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.operation===operationFilter)));
  document.getElementById("searchInput").value = "";
  document.getElementById("tabSearchInput").value = "";
  currentTab = tab;
  showManualReturns(tab === "iade");
  cargoFilterGlobal = false;
  cargoFilter = tab === "kargolandi" ? "created" : "all";
  document.querySelectorAll(".menu li:not(.menu-more)").forEach(li=>li.classList.remove("active"));
  const el = document.getElementById(`tab_${tab}`);
  if(el) el.classList.add("active");
  return loadOrders(true,forceCounts);
}

async function goToLastOrder(button){
  if(listLoading||button.disabled||button.style.display==="none"||currentTab!=="bekleyen")return;
  const request=++listRequest,originalText=button.textContent;
  const more=document.getElementById("loadMoreBtn");
  button.disabled=true;listLoading=true;
  if(more)more.disabled=true;
  const rows=new Map(),batchSize=200;
  try{
    let offset=0,total=null;
    for(;;){
      if(request!==listRequest)return;
      button.textContent=total===null?"Tüm siparişler yükleniyor…":rows.size+" / "+total+" sipariş yükleniyor…";
      let query=db.from(LIST_TABLE).select("*",{count:"exact"})
        .or("kargo_durumu.is.null,kargo_durumu.neq.Silindi");
      query=applyCargoFilter(applyTabFilter(query,currentTab,operationFilter,cargoFilterGlobal));
      const {data,error,count}=await query.order("liste_sira_no",{ascending:true})
        .order("siparis_no",{ascending:true}).range(offset,offset+batchSize-1);
      if(request!==listRequest)return;
      if(error)throw error;
      if(typeof count==="number")total=count;
      for(const order of data||[])rows.set(Number(order.siparis_no),order);
      if(!data?.length||data.length<batchSize)break;
      offset+=data.length;
    }
    const all=[...rows.values()],tbody=document.getElementById("ordersBody");
    currentPage=Math.max(1,Math.ceil(all.length/PAGE_SIZE));
    markExtras(all);renderTableHeader();
    renderTable(all,{append:false,hasMore:false});
    updateListHeading(false,all.length+" sipariş gösteriliyor · Tüm liste yüklendi");
    tbody.querySelector("tr[data-order-id]:last-child")?.scrollIntoView({
      behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"center"
    });
    // Enrich in bounded groups without delaying the last-order navigation.
    void (async()=>{
      for(let i=0;i<all.length&&request===listRequest;i+=batchSize){
        await hydrateExtras(all.slice(i,i+batchSize),()=>request===listRequest&&tbody.isConnected!==false,tbody);
      }
    })().catch(error=>console.error("Sipariş ek bilgileri:",error));
  }catch(error){
    if(request===listRequest){
      toast("Tüm liste yüklenemedi. Yeniden deneyin.",6000);
      updateListHeading(false,"Tüm liste yüklenemedi; mevcut siparişler korunuyor.");
    }
  }finally{
    button.disabled=false;button.textContent=originalText;
    if(request===listRequest){listLoading=false;if(more)more.disabled=false;}
  }
}

function loadMore(){
  if(listLoading)return;
  currentPage++;
  loadOrders(false);
}

function toggleMenu(){
  document.querySelector(".sidebar").classList.toggle("open");
}

document.addEventListener("click", e=>{
  const sidebar = document.querySelector(".sidebar");
  const btn = document.querySelector(".mobile-menu-btn");
  if(!sidebar.classList.contains("open")) return;
  if(sidebar.contains(e.target) || btn.contains(e.target)) return;
  sidebar.classList.remove("open");
});

/* ============================================================
   FİŞ (Adisyon)
============================================================ */
function printSiparis(order){
  const w = window.open("adisyon_print.html", "_blank");
  if(!w){ toast("Pop-up engellendi. Lütfen bu site için pop-up izni verin."); return; }

  const html = `
    <div style="font-size:12px">
      <div><b>No:</b> ${order.siparis_no}</div>
      <div><b>İsim:</b> ${order.ad_soyad}</div>
      <div><b>Tel:</b> ${order.musteri_tel ?? ""}</div>
      <div><b>Adres:</b> ${order.adres ?? ""}</div>
      <div><b>Şehir/İlçe:</b> ${order.sehir ?? ""} / ${order.ilce ?? ""}</div>
      <div style="margin:6px 0;border-bottom:1px dashed #000;"></div>
      <div><b>Ürünler:</b> ${parseProduct(order.urun_bilgisi)}</div>
      <div><b>Adet:</b> ${order.kargo_adet ?? "-"}</div>
      <div><b>KG:</b> ${escapeHtml(CargoWeights.display(order.kargo_kg,order.kargo_adet) || "—")}</div>
      <div><b>Tutar:</b> ${escapeHtml(OrderSplit.formatAmount(order.toplam_tutar))} TL</div>
      <div><b>Ödeme:</b> ${order.odeme_sekli ?? "-"}</div>
      <div><b>Not:</b> ${order.notlar ?? "-"}</div>
    </div>`;

  const inject = ()=>{
    try{
      const el = w.document.getElementById("content");
      if(el){
        el.innerHTML = html;
        if(typeof w.doPrint === "function") w.doPrint();
        else w.print();
        return true;
      }
      return false;
    }catch{ return false; }
  };

  let tries = 0;
  const t = setInterval(()=>{
    tries++;
    if(inject() || tries>40) clearInterval(t);
  }, 100);
}
/* ============================================================
   ENNTER İLE ARA
============================================================ */

// Delegation also works when config loading finishes after DOMContentLoaded.
document.addEventListener("keydown", (event) => {
  if(event.key === "Escape" && !event.isComposing){
    const overlays=document.querySelectorAll("#alertRoot .alert-backdrop");
    const top=overlays[overlays.length-1];
    if(top){event.preventDefault();if(typeof top.dismiss==="function")top.dismiss();else top.remove();return;}
    const modal=document.getElementById("orderModal");
    if(modal?.style.display==="flex"){
      event.preventDefault();
      if(document.getElementById("cancelForm").style.display==="block")cancelCancelForm();
      else closeModal();
      return;
    }
    document.querySelector(".sidebar")?.classList.remove("open");
  }
  if (["searchInput", "tabSearchInput"].includes(event.target?.id) && event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    cancelAutoSearch();
    searchOrders(event.target.id === "tabSearchInput" ? "tab" : "all");
  }
});

/* ============================================================
   GLOBAL EXPORT
============================================================ */
Object.assign(window, {
  logout,
  openOrderTakerSettings,
  loadOrders,
   loadMore,
   goToLastOrder,
  setTab,
  searchOrders,
  searchActiveOrders,
  clearSearch,
  toggleMenu,

  openOrder,
  closeModal,

  openTrackingUrl,
  showErrorDetail,

  sendToCargo,
  directShipFromList,
  printBarcode,
  printReferenceLabel,
  retryCargoLabel,
  createReturnLabel,
  connectCargo,
  refreshCargoMovements,
  refreshSelectedCargoMovements,

  enterEditMode,
  saveEdit,
  cancelEdit,

  openCancelForm,
  cancelCancelForm,
  confirmCancel,
  cancelShipmentToWaiting,
  restoreOrder,

  queryCityDistrictCodes,
deleteCanceledOrder,
showNoteDetail,
openOperationSupportNote,

  openPrintChooser,
  printSiparis,
  printEtiket
});
/* ============================================================
   BAŞLAT
============================================================ */

// Menü öğeleri klavye ile de kullanılabilir.
document.querySelectorAll(".menu li:not(.menu-more)").forEach(item => {
  item.tabIndex = 0;
  item.setAttribute("role", "button");
  item.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); item.click(); }
  });
});

document.getElementById("takerSettingsMenu").hidden = !isGaziAdmin;
document.getElementById("tab_web").hidden = !isGaziAdmin;
document.getElementById("shipmentQueryMenu").hidden = !isGaziAdmin;
try { await loadOrderTakerNames(); } catch { toast("Kişi isimleri yüklenemedi. Sayfayı yenileyin."); }

const requestedTab = new URLSearchParams(location.search).get("tab");
if (requestedTab === "hazirlandi") currentTab = "bekleyen";
else if (["bekleyen","kargolandi","tamamlandi","iade","sorunlu","iptal","web"].includes(requestedTab)) currentTab = requestedTab;
document.querySelectorAll(".menu li:not(.menu-more)").forEach(item => item.classList.toggle("active", item.id === "tab_" + currentTab));
if (document.getElementById("manualReturns")) {
  import("./manual-returns.mjs?v=20261224").then(({mountManualReturns}) => {
    showManualReturns = mountManualReturns({
      db, supabaseUrl:SUPABASE_URL, apiKey:SUPABASE_KEY, user:sessionUser,
      loadCities, loadDistricts, renderOptions, labelUrl:returnLabelUrl,
    });
    showManualReturns(currentTab === "iade");
  }).catch(error => console.error("Manuel iadeler yüklenemedi:", error));
}














// Refresh visible dashboards once a minute; no background polling.
setInterval(()=>{if(!document.hidden)void refreshOperationCounts(false);},60000);

(async()=>{const {data}=await db.auth.getUser();if(data?.user?.app_metadata?.firma!=="gazi"||data.user.app_metadata?.role==="seller")return;const b=document.createElement("button");b.type="button";b.className="btn-mini";b.textContent="Eşleşmeyen dekontlar";b.onclick=()=>OrderReceipts.unmatched(db);const stack=document.createElement("div");stack.className="receipt-warning-stack";const slot=document.createElement("div");slot.id="missingOperationSlot";slot.setAttribute("aria-live","polite");stack.append(b,slot);document.querySelector(".page-header-actions")?.append(stack);renderMissingOperationNotice();})();

document.addEventListener("click", event => {
  const link = event.target.closest("a[data-return-image-preview]");
  if (!link || !window.HTMLDialogElement || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "DHL iade fişi");
  dialog.style.cssText = "width:min(92vw,425px);max-height:90vh;padding:10px;border:0;border-radius:12px;background:#fff;color:#222;box-shadow:0 8px 40px #0008";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "✕";
  close.setAttribute("aria-label", "Kapat");
  close.style.cssText = "display:block;margin-left:auto;width:44px;height:44px;border:0;border-radius:8px;background:#eee;color:#222;cursor:pointer";
  close.onclick = () => dialog.close();
  const frame = document.createElement("iframe");
  frame.title = "DHL iade fişi";
  frame.src = link.href;
  frame.style.cssText = "display:block;width:100%;height:min(85vw,60vh,400px);border:0";
  const toolbar = document.createElement("div");
  toolbar.style.cssText = "display:flex;align-items:center;gap:8px";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "btn-return-label";
  copy.textContent = "DHL Linkini Kopyala";
  copy.dataset.returnUrl = returnLabelUrl(new URL(link.href).searchParams.get("url"));
  copy.onclick = () => window.copyReturnDetailLink(copy);
  toolbar.append(copy, close);
  dialog.append(toolbar, frame);
  dialog.addEventListener("close", () => { dialog.remove(); link.focus(); }, { once:true });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}, true);


