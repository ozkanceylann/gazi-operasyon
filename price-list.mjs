function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function mountPriceList(db, user, menu, dialog) {
  const admin = user.id === '9775e1fa-43ea-42d7-8d86-848df4e42fff' &&
    user.app_metadata?.firma === 'gazi' && user.app_metadata?.role !== 'seller';
  if (!admin) return;
  const body = dialog.querySelector('[data-prices]');
  const trigger = menu.querySelector('button');
  let view = 0;
  const withTimeout = promise => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 12000))]);
  dialog.addEventListener('close', () => {
    view++;
    body.replaceChildren();
  });
  db.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || session?.user.id !== user.id) {
      menu.hidden = true;
      if (dialog.open) dialog.close();
    }
  });

  function editor(row = null) {
    const form = document.createElement('form');
    form.innerHTML = `<fieldset>
      <legend></legend>
      <label>Ürün adı <input name="product" maxlength="120" required></label>
      <label>Fiyat / alt sınır (TL) <input name="price_min" inputmode="decimal" maxlength="13"></label>
      <label>Üst sınır (TL, isteğe bağlı) <input name="price_max" inputmode="decimal" maxlength="13"></label>
      <label>Not <input name="note" maxlength="160"></label>
      <label class="price-published"><input name="published" type="checkbox"> Mobil listede göster</label>
      <p role="status"></p><button type="submit">Kaydet</button>
    </fieldset>`;
    const legend = form.querySelector('legend');
    legend.textContent = row?.product || 'Yeni fiyat ekle';
    for (const key of ['product','price_min','price_max','note']) {
      form.elements.namedItem(key).value = row?.[key] ?? '';
    }
    const published = form.elements.namedItem('published');
    published.checked = row?.published ?? false;
    const fields = form.querySelector('fieldset');
    const status = form.querySelector('[role="status"]');
    form.onsubmit = async event => {
      event.preventDefault();
      if (fields.disabled) return;
      const data = new FormData(form);
      const [min, max] = ['price_min','price_max'].map(key => data.get(key).trim().replace(',','.'));
      const valid = value => !value || (/^[0-9]{1,10}(\.[0-9]{1,2})?$/.test(value) && Number(value) > 0);
      const product = data.get('product').trim();
      if (!product || !valid(min) || !valid(max) || (max && (!min || Number(max) < Number(min))) ||
          (published.checked && !min)) {
        status.textContent = 'Ürün adını ve geçerli bir fiyat aralığını girin. Yayımlamak için fiyat gerekli.';
        return;
      }
      const payload = {product, price_min:min || null, price_max:max || null,
        note:data.get('note').trim(), published:published.checked};
      const current = view;
      fields.disabled = true;
      status.textContent = 'Kaydediliyor…';
      try {
        const query = db.from('gazi_price_list');
        let write = row ? query.update(payload).eq('id',row.id) : query.insert(payload);
        if (row) {
          write = write.eq('product',row.product).eq('note',row.note).eq('published',row.published);
          for (const key of ['price_min','price_max']) {
            write = row[key] == null ? write.is(key,null) : write.eq(key,row[key]);
          }
        }
        const {data: saved, error} = await write.select('id,product,price_min,price_max,note,published').maybeSingle();
        if (current !== view || !dialog.open) return;
        if (error) throw error;
        if (!saved) {
          status.textContent = 'Kayıt değişmiş veya erişilemiyor. Listeyi yeniden açın.';
          return;
        }
        await load();
      } catch {
        if (current === view) status.textContent = 'Fiyat kaydedilemedi. Tekrar deneyin.';
      } finally {
        fields.disabled = false;
      }
    };
    return form;
  }

  async function load() {
    const current = ++view;
    body.textContent = 'Yükleniyor…';
    try {
      const {data,error} = await withTimeout(db.from('gazi_price_list')
        .select('id,product,price_min,price_max,note,published').order('id'));
      if (!dialog.open || current !== view) return;
    if (error) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Tekrar dene';
      retry.onclick = load;
      body.textContent = 'Fiyat listesi yüklenemedi. Bağlantıyı kontrol edip tekrar deneyin. ';
      body.append(retry);
      return;
    }
    const heading = document.createElement('div');
    heading.className = 'price-list-toolbar';
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = 'Yeni ekle';
    add.onclick = () => {
      body.querySelector('[data-price-editor="new"]')?.remove();
      const form = editor();
      form.dataset.priceEditor = 'new';
      body.querySelector('.price-list-rows').prepend(form);
      form.querySelector('[name="product"]').focus();
    };
    heading.append(element('h3', 'Fiyat listesi'), add);
    const rows = element('div', '');
    rows.className = 'price-list-rows';
    rows.append(...data.map(row => {
      const form = editor(row);
      form.classList.add('price-list-row');
      form.querySelector('legend').textContent = row.product;
      return form;
    }));
      body.replaceChildren(heading, rows);
    } catch (error) {
      if (!dialog.open || current !== view) return;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Tekrar dene';
      retry.onclick = load;
      body.replaceChildren(element('p', 'Fiyat listesi yüklenemedi. Bağlantıyı kontrol edip tekrar deneyin.'), retry);
    }
  }

  trigger.onclick = () => {
    if (!dialog.open) dialog.showModal();
    load();
  };
  menu.hidden = false;
}
