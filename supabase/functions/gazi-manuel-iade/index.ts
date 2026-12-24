const base = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const origin = "https://gazi.ozkanceylan.uk";
const gateway = "https://n8n.ozkanceylan.uk/webhook/gazi_iade_olustur";
const headers = {
  "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin",
  "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { headers, status });

async function rest(path: string, init: RequestInit = {}) {
  const response = await fetch(base + "/rest/v1/" + path, {
    ...init, signal: AbortSignal.timeout(12000),
    headers: { apikey: service, Authorization: "Bearer " + service, "Content-Type": "application/json", ...init.headers },
  });
  if (!response.ok) throw Error("İade kaydı okunamadı veya güncellenemedi.");
  return response.json();
}

function readText(value: unknown, name: string, limit: number) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || Array.from(text).length > limit) throw Error(name + " zorunlu ve en fazla " + limit + " karakter olabilir.");
  return text;
}

function parseForm(input: Record<string, unknown>) {
  const id = String(input.request_id ?? "");
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)) throw Error("İstek kimliği geçersiz.");
  const phone = String(input.phone ?? "").replace(/[\s()+-]/g, "").replace(/^90(?=5\d{9}$)|^0(?=5\d{9}$)/, "");
  if (!/^5\d{9}$/.test(phone)) throw Error("Gönderici telefonu geçersiz.");
  const city = String(input.city ?? ""), district = String(input.district ?? "");
  if (!/^\d{1,2}$/.test(city) || Number(city) < 1 || Number(city) > 81 || !/^\d{1,4}$/.test(district)) throw Error("İl ve ilçe seçin.");
  const raw = String(input.weights ?? "").split("+").map(part => part.trim());
  if (raw.length > 100 || raw.some(part => !/^\d{1,4}(?:[.,]\d{1,3})?$/.test(part) || Number(part.replace(",", ".")) <= 0))
    throw Error("Paket KG değerlerini + ile ayırın. Örnek 5+10.");
  return {
    id, note: readText(input.note, "Açıklama", 500),
    shipper: {
      fullName: readText(input.name, "Gönderici adı", 100),
      mobilePhoneNumber: phone, address: readText(input.address, "Adres", 200),
      cityCode: Number(city), districtCode: Number(district),
    },
    weights: raw.map(part => Number(part.replace(",", "."))),
  };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply({ message: "POST gerekli." }, 405);
  if (request.headers.get("origin") && request.headers.get("origin") !== origin) return reply({ message: "İstek kaynağı izinli değil." }, 403);
  let rowPath = "", reference = "";
  try {
    const bearer = request.headers.get("authorization") || "";
    if (!bearer.startsWith("Bearer ")) return reply({ message: "Oturum gerekli." }, 401);
    const auth = await fetch(base + "/auth/v1/user", {
      headers: { apikey: anon, Authorization: bearer }, signal: AbortSignal.timeout(12000),
    });
    if (!auth.ok) return reply({ message: "Oturum doğrulanamadı." }, 401);
    const user = await auth.json();
    if (!user.id || user.app_metadata?.firma !== "gazi" || user.app_metadata?.role === "seller")
      return reply({ message: "Gazi yönetici yetkisi gerekli." }, 403);
    const input = await request.json();
    if (input.action === "list") {
      const offset = Number(input.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0) return reply({ message: "Sayfa geçersiz." }, 400);
      const rows = await rest("gazi_manuel_iadeler?select=reference,created_at,status,sender,note,weights,label_url&order=created_at.desc,reference.desc&limit=26&offset=" + offset);
      return reply({ rows: rows.slice(0, 25), more: rows.length > 25 });
    }
    if (input.action !== "create") return reply({ message: "İşlem geçersiz." }, 400);
    const form = parseForm(input);
    const key = await rest("rpc/gazi_manuel_iade_gateway", { method: "POST", body: "{}" });
    if (typeof key !== "string" || !key) throw Error("DHL iade bağlantısı ayarlanmamış.");
    const entry = await rest("rpc/gazi_manuel_iade_begin", {
      method: "POST", body: JSON.stringify({
        p_id: form.id, p_user: user.id, p_sender: form.shipper, p_note: form.note, p_weights: form.weights,
      }),
    });
    reference = entry.reference;
    if (!entry.is_new) {
      if (entry.label_url) return reply({ reference, url: entry.label_url });
      return reply({ reference, message: "Bu istek kayıtlı. Durumunu Manuel İadeler listesinde kontrol edin." }, 409);
    }
    rowPath = "gazi_manuel_iadeler?request_id=eq." + form.id + "&status=eq.creating";
    const content = "Manuel iade";
    const response = await fetch(gateway, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(55000),
      headers: { "Content-Type": "application/json", "x-gazi-return-key": key },
      body: JSON.stringify({ path: "standardcmdapi/createReturnOrder", method: "POST", body: {
        order: { referenceId: reference, barcode: reference, billOfLandingId: "", isCOD: 0, codAmount: 0,
          shipmentServiceType: 1, packagingType: 3, content, smsPreference1: 0, smsPreference2: 0, smsPreference3: 0,
          paymentType: 2, deliveryType: 1, description: content, marketPlaceShortCode: "", marketPlaceSaleCode: "", pudoId: "" },
        orderPieceList: form.weights.map((kg, index) => ({ barcode: reference + "-" + (index + 1), kg, desi: 0, content })),
        shipper: form.shipper,
      } }),
    });
    const result = await response.json();
    const dhl = Array.isArray(result.data) ? result.data[0] : result.data;
    const url = dhl?.returnOrderLabelURL;
    const valid = response.ok && result.status === 200 && dhl?.orderInvoiceId &&
      dhl.referenceId === reference && typeof url === "string" && /^https:\/\/mn\.tc\/\?rtnid=[A-Za-z0-9]{8,80}$|^https:\/\/mn\.tc\?rtnid=[A-Za-z0-9]{8,80}$/.test(url);
    if (!valid && [400, 401, 403, 422].includes(result.status) && !dhl?.orderInvoiceId) {
      await rest(rowPath, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ status: "failed" }) });
      return reply({ reference, message: "DHL iade isteğini reddetti. Gönderici ve paket bilgilerini kontrol edin." }, 422);
    }
    if (!valid) throw Error("DHL iade sonucu doğrulanamadı.");
    const saved = await rest(rowPath, {
      method: "PATCH", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status: "created", label_url: url, dhl_invoice_id: String(dhl.orderInvoiceId) }),
    });
    if (saved.length !== 1) throw Error("İade sonucu kayda yazılamadı.");
    return reply({ reference, url });
  } catch (error) {
    if (rowPath) {
      try {
        await rest(rowPath, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ status: "uncertain" }) });
      } catch { /* The creating row still prevents replay of this request. */ }
      return reply({ reference, message: "İade sonucu belirsiz. Tekrar fiş açmadan önce DHL kaydını kontrol edin." }, 502);
    }
    return reply({ message: error instanceof Error ? error.message : "Manuel iade işlemi tamamlanamadı." }, 400);
  }
});
