const PROJECT_URL="https://jarsxtpqzqzhlshpmgot.supabase.co";
const PUBLIC_KEY="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImphcnN4dHBxenF6aGxzaHBtZ290Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjIyODExMTcsImV4cCI6MjA3Nzg1NzExN30.98oYONSkb8XSDrfGW2FxhFmt2BLB5ZRo3Ho50GhZYgE";
const TABLE="gazi_eslesmeyen_kargolar";
const PAGE_SIZE=100;
const state={db:null,rows:[],offset:0,total:0,loading:false};
const byId=id=>document.getElementById(id);
const statusEl=byId("unmatchedStatus");
function setStatus(message,error=false){statusEl.textContent=message;statusEl.dataset.error=String(error);}
function dateTR(value){
  if(!value)return "—";
  const date=new Date(value);
  return Number.isNaN(date.getTime())?String(value):date.toLocaleString("tr-TR",{timeZone:"Europe/Istanbul"});
}
function addField(parent,label,value){
  const item=document.createElement("div");
  item.className="shipment-field";
  const term=document.createElement("span");term.className="shipment-field-label";term.textContent=label;
  const detail=document.createElement("strong");detail.textContent=value==null||value===""?"—":String(value);
  item.append(term,detail);parent.append(item);
}
function makeCard(row){
  const card=document.createElement("article");card.className="unmatched-card";
  const head=document.createElement("div");head.className="unmatched-card-head";
  const ident=document.createElement("div");
  const title=document.createElement("h2");title.textContent=row.shipment_id||"Takip numarası yok";
  const ref=document.createElement("p");ref.className="reference-line";ref.textContent="Referans: "+(row.reference||"—");
  ident.append(title,ref);
  const badge=document.createElement("span");badge.className="match-badge match-badge--"+(row.match_status||"unmatched");
  badge.textContent=row.match_status==="resolved"?"Sipariş eşleşti":row.match_status==="ambiguous"?"Birden fazla eşleşme":"Sipariş bulunamadı";
  head.append(ident,badge);card.append(head);
  const grid=document.createElement("div");grid.className="shipment-fields";
  addField(grid,"Kargo durumu",row.status||"—");
  addField(grid,"Durum kodu",row.status_code);
  addField(grid,"Teslim alan",row.delivery_to);
  addField(grid,"Teslimat tarihi",row.delivery_date);
  addField(grid,"Görülen kaynak",row.last_source==="hourly"?"Saatlik":row.last_source==="manual"?"Manuel":"Bilinmiyor");
  addField(grid,"Kontrol sayısı",row.seen_count);
  addField(grid,"İlk görülme",dateTR(row.first_seen_at));
  addField(grid,"Son görülme",dateTR(row.last_seen_at));
  if(row.match_status==="resolved")addField(grid,"Eşleşen sipariş",row.matched_order_no);
  card.append(grid);
  if(row.description){const desc=document.createElement("p");desc.className="shipment-description";desc.textContent=row.description;card.append(desc);}
  if(row.tracking_url){const url=document.createElement("p");url.className="shipment-url";url.textContent="Takip bağlantısı: "+row.tracking_url;card.append(url);}
  const details=document.createElement("details");details.className="raw-details";
  const summary=document.createElement("summary");summary.textContent="Kargo firmasından gelen tüm ham veri";
  const pre=document.createElement("pre");pre.textContent=JSON.stringify(row.raw||{},null,2);
  details.append(summary,pre);card.append(details);
  return card;
}
function render(){
  const query=byId("unmatchedSearch").value.trim().toLocaleLowerCase("tr-TR");
  const visible=state.rows.filter(row=>{
    if(!query)return true;
    return [row.shipment_id,row.reference,row.status,row.delivery_to,row.delivery_date,row.description,row.last_source,JSON.stringify(row.raw||{})]
      .some(value=>String(value||"").toLocaleLowerCase("tr-TR").includes(query));
  });
  const list=byId("unmatchedRows");list.replaceChildren();
  if(!visible.length){
    const empty=document.createElement("p");empty.className="empty-state";
    empty.textContent=state.rows.length?"Aramanızla eşleşen kayıt bulunamadı.":"Bu filtrede kayıt yok.";
    list.append(empty);
  }else visible.forEach(row=>list.append(makeCard(row)));
  byId("unmatchedCount").textContent=state.rows.length+" / "+state.total+" kayıt yüklendi · "+visible.length+" gösteriliyor";
  byId("unmatchedMore").hidden=state.offset>=state.total;
}
async function loadRows(reset=true){
  if(state.loading)return;
  state.loading=true;byId("unmatchedRefresh").disabled=true;byId("unmatchedMore").disabled=true;
  if(reset){state.offset=0;state.total=0;state.rows=[];render();}
  setStatus("Eşleşmeyen kargo kayıtları yükleniyor…");
  try{
    let request=state.db.from(TABLE).select("*",{count:"exact"}).order("last_seen_at",{ascending:false}).range(state.offset,state.offset+PAGE_SIZE-1);
    if(byId("unmatchedFilter").value==="open")request=request.in("match_status",["unmatched","ambiguous"]);
    const {data,error,count}=await request;
    if(error)throw error;
    state.total=count??0;state.rows=reset?(data||[]):state.rows.concat(data||[]);
    state.offset=state.rows.length;render();
    setStatus(state.total?"Kayıtlar yüklendi.":"Bu filtrede eşleşmeyen kargo bulunamadı.");
  }catch(error){setStatus("Kayıtlar alınamadı: "+(error.message||"Supabase isteği başarısız."),true);}
  finally{state.loading=false;byId("unmatchedRefresh").disabled=false;byId("unmatchedMore").disabled=false;}
}
async function start(){
  await window.waitConfig();
  state.db=window.supabase.createClient(PROJECT_URL,PUBLIC_KEY);
  const user=await window.requireSession(state.db);
  const metadata=user.app_metadata||{};
  if(String(metadata.firma||"").trim().toLocaleLowerCase("tr-TR")!=="gazi"||metadata.role==="seller")
    throw new Error("Bu ekran Gazi yönetici hesabına açıktır.");
  byId("unmatchedRefresh").addEventListener("click",()=>void loadRows(true));
  byId("unmatchedMore").addEventListener("click",()=>void loadRows(false));
  byId("unmatchedFilter").addEventListener("change",()=>void loadRows(true));
  byId("unmatchedSearch").addEventListener("input",render);
  await loadRows(true);
}
start().catch(error=>setStatus(error.message||"Ekran başlatılamadı.",true));
