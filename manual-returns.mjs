export function mountManualReturns({db, supabaseUrl, apiKey, user, loadCities, loadDistricts, renderOptions, labelUrl}) {
  if (user.app_metadata?.firma !== "gazi" || user.app_metadata?.role === "seller") return () => {};
  const section = document.getElementById("manualReturns");
  const dialog = document.getElementById("manualReturnDialog");
  const form = dialog.querySelector("[data-create]");
  const feedback = dialog.querySelector("[data-feedback]");
  const history = section.querySelector("details");
  const items = section.querySelector("[data-records]");
  const status = section.querySelector("[data-list-status]");
  const more = section.querySelector("[data-more]");
  const city = form.elements.city;
  const district = form.elements.district;
  const states = {creating:"İşlem bekleniyor", created:"Fiş hazır", failed:"DHL isteği reddetti", uncertain:"DHL kaydı kontrol edilmeli"};
  let requestId, page = 0, loading = false, submitting = false, districtRequest = 0;

  async function call(payload) {
    const {data} = await db.auth.getSession();
    if (!data.session?.access_token) throw Error("Panele yeniden giriş yapın.");
    const response = await fetch(supabaseUrl + "/functions/v1/gazi-manuel-iade", {
      method: "POST", signal: AbortSignal.timeout(90000),
      headers: {apikey:apiKey, Authorization:"Bearer " + data.session.access_token, "Content-Type":"application/json"},
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw Error([result.reference, result.message || "Manuel iade işlemi tamamlanamadı."].filter(Boolean).join(" · "));
    return result;
  }

  function addLink(parent, value) {
    const url = labelUrl(value);
    if (!url) return;
    const link = document.createElement("a");
    link.href = url;
    link.className = "btn-return-label";
    link.textContent = "DHL İade Fişini Aç";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    parent.append(link);
  }

  async function loadList(reset = false) {
    if (loading) return;
    loading = true;
    more.disabled = true;
    if (reset) { page = 0; items.replaceChildren(); }
    status.textContent = "Manuel iadeler yükleniyor…";
    try {
      const result = await call({action:"list", offset:page});
      for (const row of result.rows) {
        const item = document.createElement("li");
        const heading = document.createElement("strong");
        heading.textContent = "Manuel İade · " + row.reference;
        const summary = document.createElement("p");
        summary.textContent = [row.sender.fullName, row.weights.length + " paket", states[row.status],
          new Date(row.created_at).toLocaleString("tr-TR", {timeZone:"Europe/Istanbul"})].join(" · ");
        const note = document.createElement("p");
        note.textContent = row.note;
        item.append(heading, summary, note);
        addLink(item, row.label_url);
        items.append(item);
      }
      page += result.rows.length;
      more.hidden = !result.more;
      status.textContent = page ? "" : "Henüz manuel iade yok.";
    } catch (error) {
      status.textContent = error.message;
      more.hidden = false;
      more.textContent = "Tekrar dene";
    } finally {
      loading = false;
      more.disabled = false;
    }
  }

  history.addEventListener("toggle", () => { if (history.open) void loadList(true); });
  more.addEventListener("click", () => { more.textContent = "Daha fazla göster"; void loadList(); });
  section.querySelector("[data-open]").addEventListener("click", async () => {
    if (submitting) return;
    dialog.showModal();
    if (!requestId) requestId = crypto.randomUUID();
    if (city.options.length <= 1) renderOptions(city, await loadCities(), {placeholder:"İl seçin"});
  });
  city.addEventListener("change", async () => {
    const current = ++districtRequest;
    district.disabled = true;
    renderOptions(district, [], {placeholder:"İlçe seçin"});
    const districts = await loadDistricts(city.value);
    if (current !== districtRequest) return;
    renderOptions(district, districts, {placeholder:"İlçe seçin", includeCode:true});
    district.disabled = !districts.length;
  });
  dialog.addEventListener("cancel", event => { if (submitting) event.preventDefault(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submitting || district.disabled) return;
    submitting = true;
    const payload = Object.fromEntries(new FormData(form));
    payload.district = district.selectedOptions[0]?.dataset.code ?? "";
    const fields = form.querySelector("fieldset");
    const close = dialog.querySelector("[data-close]");
    fields.disabled = close.disabled = true;
    feedback.textContent = "DHL iade fişi hazırlanıyor…";
    try {
      const result = await call({...payload, action:"create", request_id:requestId});
      feedback.textContent = result.reference + " · İade fişi hazır. ";
      addLink(feedback, result.url);
      requestId = null;
      form.reset();
      renderOptions(district, [], {placeholder:"İlçe seçin"});
      district.disabled = true;
    } catch (error) {
      feedback.textContent = error.name === "TimeoutError"
        ? "Yanıt süresi doldu. DHL kaydını Manuel İadeler listesinde kontrol edin." : error.message;
      if (/^GZ-M\d+ · DHL iade isteğini reddetti/.test(error.message)) requestId = crypto.randomUUID();
    } finally {
      if (!requestId) requestId = crypto.randomUUID();
      fields.disabled = close.disabled = false;
      submitting = false;
      if (history.open) void loadList(true);
    }
  });
  return active => { section.hidden = !active; };
}
