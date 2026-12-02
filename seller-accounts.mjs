const manager = '9775e1fa-43ea-42d7-8d86-848df4e42fff';
const money = new Intl.NumberFormat('tr-TR', {style:'currency', currency:'TRY'});
const kinds = {
  opening:'Açılış bakiyesi', cash:'Nakit tahsilat', remittance:'Havale',
  payout:'Satışçıya ödeme', adjustment:'Düzeltme', reversal:'İptal',
  period_commission:'Hesap kesimi', depot_commission:'Depodan teslim'
};

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function button(text, action) {
  const node = element('button', text);
  node.type = 'button';
  node.onclick = action;
  return node;
}

export function mountSellerAccounts(db, user, menu, dialog) {
  const admin = user.id === manager && user.app_metadata?.firma === 'gazi' && user.app_metadata?.role !== 'seller';
  if (!admin && user.app_metadata?.role !== 'seller') return;
  const body = dialog.querySelector('[data-statement]');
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

  const statement = (account, cursor = null) =>
    withTimeout(db.rpc('gazi_cari_statement', {p_account:account, p_before:cursor, p_extended:true}));
  const errorText = error => ['42501','22023'].includes(error?.code)
    ? error.message : 'İşlem tamamlanamadı. Tekrar deneyin.';

  async function open(account = null, label = '') {
    const current = ++view;
    const active = () => dialog.open && current === view;
    body.replaceChildren(element('p', 'Yükleniyor…'));
    try {
      const {data, error} = await statement(account);
      if (!active()) return;
      if (error) throw error;
      body.replaceChildren();
      if (data.accounts) {
        if (!data.accounts.length) body.append(element('p', 'Satışçı hesabı bulunamadı.'));
        for (const item of data.accounts) {
          body.append(button(item.label + ' · ' + money.format(item.balance), () => open(item.id, item.label)));
        }
        return;
      }

      if (data.admin) body.append(button('← Satışçı hesapları', () => open()));
      if (label) body.append(element('h3', label));
      body.append(element('p', 'Bakiye: ' + money.format(data.balance)));
      body.append(element('p', 'Toplam alacak: ' + money.format(data.credit_total) +
        ' · Toplam borç: ' + money.format(data.debit_total)));
      if (data.admin) renderForm(account, () => open(account, label), active);
      const history = element('ul', '');
      history.setAttribute('aria-label', 'Hareket geçmişi');
      body.append(element('h3','Hareketler'), history);
      if (!data.entries.length) history.append(element('li','Henüz hareket yok.'));
      const append = rows => {
        for (const row of rows) {
          history.append(element('li', [row.date, kinds[row.kind] || row.kind, money.format(row.delta),
            row.customer, row.note, row.reversed ? 'İptal edildi' : null].filter(Boolean).join(' · ')));
        }
      };
      append(data.entries);
      let cursor = data.next;
      const status = element('p', '');
      status.setAttribute('role', 'alert');
      const more = button('Daha fazla hareket', async () => {
        more.disabled = true;
        status.textContent = '';
        try {
          const {data: page, error} = await statement(account, cursor);
          if (!active()) return;
          if (error) throw error;
          append(page.entries);
          cursor = page.next;
          more.hidden = !cursor;
        } catch (error) {
          if (active()) status.textContent = errorText(error);
        } finally {
          more.disabled = false;
        }
      });
      more.hidden = !cursor;
      body.append(more, status);
    } catch (error) {
      if (active()) body.replaceChildren(element('p', errorText(error)), button('Tekrar dene', () => open(account, label)));
    }
  }

  function renderForm(account, refresh, active) {
    const form = document.createElement('form');
    form.innerHTML = `<fieldset>
      <legend>Hareket ekle</legend>
      <label>Hareket türü <select name="kind"><option value="cash">Nakit tahsilat</option><option value="remittance">Havale</option></select></label>
      <label>Tutar (TL) <input name="amount" inputmode="decimal" maxlength="15" required></label>
      <label>İşlem tarihi <input name="date" type="date" min="1900-01-01" required></label>
      <label>Müşteri adı soyadı <input name="customer" maxlength="160" required></label>
      <label>Açıklama <input name="note" maxlength="500"></label>
      <p>Kaydedilen tutar satışçının bakiyesini azaltır.</p>
      <p role="alert"></p>
      <button type="submit">Kaydet</button>
    </fieldset>`;
    body.append(form);
    const date = form.elements.namedItem('date');
    date.max = date.value = new Intl.DateTimeFormat('en-GB', {
      timeZone:'Europe/Istanbul', year:'numeric', month:'2-digit', day:'2-digit'
    }).format(new Date()).split('/').reverse().join('-');
    const kind = form.elements.namedItem('kind');
    const customer = form.elements.namedItem('customer');
    kind.onchange = () => {
      const cash = kind.value === 'cash';
      customer.closest('label').hidden = customer.disabled = !cash;
      customer.required = cash;
    };
    const fields = form.querySelector('fieldset');
    const status = form.querySelector('[role="alert"]');
    form.onsubmit = async event => {
      event.preventDefault();
      if (fields.disabled) return;
      const input = new FormData(form);
      const amount = input.get('amount').trim().replace(',','.');
      if (!/^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(amount) || Number(amount) <= 0) {
        status.textContent = 'Geçerli bir tutar girin.';
        return;
      }
      const payload = {p_account:account, p_kind:kind.value, p_amount:Number(amount), p_date:date.value,
        p_customer:input.get('customer')?.trim() || null, p_note:input.get('note').trim() || null};
      fields.disabled = true;
      status.textContent = '';
      try {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
        if (!active()) return;
        const key = 'gazi-cari:' + user.id + ':' + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
        const request = sessionStorage.getItem(key) || crypto.randomUUID();
        sessionStorage.setItem(key, request);
        const {error} = await db.rpc('gazi_cari_post', {p_request:request, ...payload});
        if (error) throw error;
        sessionStorage.removeItem(key);
        if (active()) await refresh();
      } catch (error) {
        if (active()) status.textContent = errorText(error);
      } finally {
        fields.disabled = false;
      }
    };
  }

  trigger.onclick = () => {
    if (!dialog.open) dialog.showModal();
    open();
  };
  menu.hidden = false;
}
