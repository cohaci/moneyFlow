/* 카드번호 창. 번호·CVC는 이 폰의 이 페이지(github.io)에만 지문 열쇠로 암호화해 두고, 앱(구글)에는 끝 네 자리와 카드사 종류만 알린다. */
(function () {
  var KEY = 'mf-cards';
  var SALT = new TextEncoder().encode('moneyflow-card-vault-v1');
  var APP = /^https:\/\/[a-z0-9-]+-script\.googleusercontent\.com$/;
  var HEX = /^#[0-9a-f]{6}$/i;
  var open = null; /* 지금 열린 창: { box, source, origin, hide } */

  function load() {
    try { var v = JSON.parse(localStorage.getItem(KEY)); if (v && v.cards) return v; } catch (e) {}
    return { cred: '', cards: {} };
  }
  function store(v) { localStorage.setItem(KEY, JSON.stringify(v)); }
  function usable() { return !!window.PublicKeyCredential && !!(window.crypto && crypto.subtle) && matchMedia('(pointer: coarse)').matches; }
  function to64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))); }
  function from64(text) { return Uint8Array.from(atob(text), function (c) { return c.charCodeAt(0); }); }
  function random(n) { return crypto.getRandomValues(new Uint8Array(n)); }

  /* 앱 틀 안(그 안의 안)에서 온 말인지 */
  function fromApp(source) {
    var frame = document.querySelector('iframe');
    if (!frame) return false;
    for (var w = source, i = 0; w && i < 6; i++) {
      if (w === frame.contentWindow) return true;
      if (w === w.parent) break;
      w = w.parent;
    }
    return false;
  }
  function tell(source, origin, extra) {
    var cards = {}, saved = load().cards;
    Object.keys(saved).forEach(function (id) { cards[id] = saved[id].last4; });
    var msg = Object.assign({ type: 'moneyflow:card-state', ready: usable(), cards: cards }, extra || {});
    try { source.postMessage(msg, origin); } catch (e) {}
  }

  /* ---------- 지문 열쇠 ---------- */
  function problem(text) { var e = new Error(text); e.shown = true; return e; }
  var NO_PRF = '이 폰·브라우저는 지문 열쇠를 만들 수 없습니다.';
  async function cryptoKey() {
    var vault = load(), first = null;
    if (!vault.cred) {
      var made = await navigator.credentials.create({ publicKey: {
        challenge: random(32), rp: { name: 'MoneyFlow 카드', id: location.hostname },
        user: { id: random(16), name: 'MoneyFlow 카드', displayName: 'MoneyFlow 카드' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
        extensions: { prf: { eval: { first: SALT } } }
      } });
      var ext = made.getClientExtensionResults().prf || {};
      if (!ext.enabled && !ext.results) throw problem(NO_PRF);
      vault.cred = to64(made.rawId);
      store(vault);
      first = ext.results && ext.results.first;
    }
    if (!first) {
      var got = await navigator.credentials.get({ publicKey: {
        challenge: random(32), rpId: location.hostname, userVerification: 'required',
        allowCredentials: [{ type: 'public-key', id: from64(vault.cred) }],
        extensions: { prf: { eval: { first: SALT } } }
      } });
      var prf = got.getClientExtensionResults().prf;
      first = prf && prf.results && prf.results.first;
    }
    if (!first) throw problem(NO_PRF);
    return crypto.subtle.importKey('raw', first, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async function seal(id, data) {
    var key = await cryptoKey(), iv = random(12);
    var box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: new TextEncoder().encode(id) }, key, new TextEncoder().encode(JSON.stringify(data)));
    var vault = load();
    vault.cards[id] = { iv: to64(iv), box: to64(box), last4: data.n.slice(-4) };
    store(vault);
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  }
  async function unseal(id) {
    var key = await cryptoKey(), item = load().cards[id];
    var bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: from64(item.iv), additionalData: new TextEncoder().encode(id) }, key, from64(item.box));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function why(e) {
    if (e && e.shown) return e.message;
    if (e && e.name === 'NotAllowedError') return '지문 확인을 취소했거나 시간이 지났습니다.';
    if (e && e.name === 'OperationError') return '저장한 번호를 풀 수 없습니다. 다시 넣어 주세요.';
    return '안 됐습니다: ' + String((e && e.name) || e).slice(0, 60);
  }

  /* ---------- 번호 모양 ---------- */
  function digits(s) { return String(s).replace(/\D/g, ''); }
  function spaced(n) {
    if (/^3[47]/.test(n)) return [n.slice(0, 4), n.slice(4, 10), n.slice(10, 15)].filter(Boolean).join(' ');
    return n.replace(/(\d{4})(?=\d)/g, '$1 ');
  }
  function brand(n) {
    if (/^4/.test(n)) return 'VISA';
    if (/^(5[1-5]|2[2-7])/.test(n)) return 'Mastercard';
    if (/^3[47]/.test(n)) return 'AMEX';
    if (/^62/.test(n)) return 'UnionPay';
    if (/^35/.test(n)) return 'JCB';
    if (/^9/.test(n)) return '국내전용';
    return '';
  }

  /* ---------- 창 ---------- */
  var CSS = '#mfc{position:fixed;inset:0;z-index:10;display:flex;flex-direction:column;background:var(--bg);color:var(--t1);font:400 15px/1.5 "Malgun Gothic",system-ui,sans-serif}' +
    '#mfc *{box-sizing:border-box}#mfc header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--ln)}#mfc header b{font-size:18px;font-weight:600}' +
    '#mfc .body{flex:1;overflow:auto;padding:16px;display:flex;flex-direction:column;gap:12px;max-width:520px;width:100%;margin:0 auto}' +
    '#mfc button{min-height:44px;padding:0 14px;font:inherit;font-weight:500;color:var(--t1);background:var(--sf);border:1px solid var(--ln);border-radius:8px}' +
    '#mfc button.go{color:var(--accOn);background:var(--acc);border-color:var(--acc)}#mfc button:disabled{opacity:.45}#mfc header button{border:0;background:none;color:var(--t2)}' +
    '#mfc .face{aspect-ratio:1.586;border-radius:14px;padding:18px 20px;display:flex;flex-direction:column;justify-content:space-between;background:var(--acc);color:var(--accOn);flex:none}' +
    '#mfc .no{font-size:20px;letter-spacing:1px;font-variant-numeric:tabular-nums;white-space:nowrap}#mfc .sub{display:flex;gap:24px;font-size:14px;font-variant-numeric:tabular-nums}' +
    '#mfc label{font-size:12px;color:var(--t2);display:block;margin-bottom:4px}#mfc input{width:100%;min-height:44px;padding:0 12px;font:inherit;font-size:17px;color:inherit;background:var(--sf);border:1px solid var(--ln);border-radius:8px}' +
    '#mfc #mfc-cvc{-webkit-text-security:disc}#mfc .row{display:grid;grid-template-columns:1fr 1fr;gap:8px}#mfc .note{min-height:44px;margin:0;font-size:13px;color:var(--t2)}';

  function el(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'onclick') node.onclick = attrs[k]; else if (k === 'text') node.textContent = attrs[k]; else node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) node.appendChild(arguments[i]);
    return node;
  }

  function close(popped) {
    if (!open) return;
    var o = open;
    open = null;
    clearTimeout(o.hide);
    o.box.remove();
    if (!popped && history.state && history.state.mfc) history.back();
    tell(o.source, o.origin, Object.assign({ closed: true }, o.result || {}));
  }

  function show(msg, source, origin) {
    if (open) close();
    var id = String(msg.id), c = msg.colors || {};
    var color = function (k, fallback) { return HEX.test(c[k] || '') ? c[k] : fallback; };
    var box = el('div', { id: 'mfc', role: 'dialog' });
    box.style.cssText = ['--bg:' + color('bg', '#f3eee3'), '--sf:' + color('sf', '#fbf8f1'), '--ln:' + color('ln', '#e3dac6'), '--t1:' + color('t1', '#2b2620'),
      '--t2:' + color('t2', '#5c5447'), '--acc:' + color('acc', '#2b2620'), '--accOn:' + color('accOn', '#fbf8f1')].join(';');
    var note = el('p', { class: 'note', id: 'mfc-note', role: 'status' });
    var body = el('div', { class: 'body' });
    box.append(el('style', { text: CSS }),
      el('header', {}, el('b', { text: String(msg.name || '').slice(0, 30) }), el('button', { type: 'button', id: 'mfc-close', text: '닫기', onclick: function () { close(); } })),
      body);
    document.body.appendChild(box);
    open = { box: box, source: source, origin: origin, hide: 0, result: null };
    try { history.pushState({ mfc: 1 }, ''); } catch (e) {}

    var busy = false;
    var run = async function (job) {
      if (busy) return;
      busy = true;
      note.textContent = load().cred ? '' : '처음 한 번은 지문을 두 번 확인할 수 있습니다.';
      try { await job(); } catch (e) { note.textContent = why(e); }
      busy = false;
    };
    var usableNow = usable();

    function editView() {
      var number = el('input', { id: 'mfc-number', inputmode: 'numeric', autocomplete: 'off', placeholder: '카드번호' });
      number.oninput = function () { number.value = spaced(digits(number.value).slice(0, 19)); };
      var cvc = el('input', { id: 'mfc-cvc', inputmode: 'numeric', autocomplete: 'off', maxlength: '4', placeholder: '3~4자리' });
      var save = el('button', { type: 'button', id: 'mfc-save', class: 'go', text: '지문으로 저장', onclick: function () {
        var n = digits(number.value), v = digits(cvc.value);
        if (n.length < 13 || n.length > 19) { note.textContent = '카드번호는 13~19자리입니다.'; return; }
        if (v && v.length < 3) { note.textContent = 'CVC는 3~4자리입니다. 모르면 비워 두세요.'; return; }
        run(async function () {
          await seal(id, { n: n, c: v });
          if (!open || open.box !== box) return;
          open.result = { saved: id, brand: brand(n) };
          close();
        });
      } });
      body.replaceChildren(
        el('div', {}, el('label', { for: 'mfc-number', text: '카드번호' }), number),
        el('div', {}, el('label', { for: 'mfc-cvc', text: 'CVC' }), cvc),
        note, save);
      if (!usableNow) { save.disabled = true; note.textContent = '번호는 지문이 있는 폰에서만 저장할 수 있습니다.'; }
    }

    function lookView(item) {
      var masked = '•••• •••• •••• ' + item.last4;
      var no = el('div', { class: 'no', text: masked });
      var code = el('span', { id: 'mfc-code', text: 'CVC •••' });
      var shown = null;
      var reveal = el('button', { type: 'button', id: 'mfc-show', class: 'go', text: '지문으로 보기' });
      var copy = el('button', { type: 'button', id: 'mfc-copy', text: '번호 복사' });
      copy.disabled = true;
      var hide = function () {
        shown = null;
        no.textContent = masked;
        code.textContent = 'CVC •••';
        reveal.textContent = '지문으로 보기';
        copy.textContent = '번호 복사';
        copy.disabled = true;
        if (open) clearTimeout(open.hide);
      };
      reveal.onclick = function () {
        if (shown) return hide();
        run(async function () {
          var data = await unseal(id);
          if (!open || open.box !== box) return;
          shown = data;
          no.textContent = spaced(data.n);
          code.textContent = 'CVC ' + (data.c || '-');
          reveal.textContent = '가리기';
          copy.disabled = false;
          note.textContent = '30초 뒤 저절로 가립니다.';
          open.hide = setTimeout(function () { hide(); note.textContent = ''; }, window.MF_CARD_HIDE || 30000);
        });
      };
      copy.onclick = function () {
        navigator.clipboard.writeText(shown.n).then(function () { copy.textContent = '복사했습니다'; }, function () { note.textContent = '복사가 안 됐습니다.'; });
      };
      open.mask = hide;
      body.replaceChildren(
        el('div', { class: 'face' }, el('b', { text: String(msg.name || '').slice(0, 30) }), no,
          el('div', { class: 'sub' }, el('span', { text: '유효기간 ' + String(msg.exp || '-').slice(0, 5) }), code)),
        note,
        reveal,
        el('div', { class: 'row' }, copy, el('button', { type: 'button', id: 'mfc-edit', text: '번호 다시 넣기', onclick: function () { hide(); note.textContent = ''; editView(); } })));
    }

    var item = load().cards[id];
    if (item && msg.mode !== 'edit' && usableNow) lookView(item); else editView();
  }

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.type !== 'moneyflow:card' || !APP.test(e.origin) || !fromApp(e.source)) return;
    if (m.action === 'ping') return tell(e.source, e.origin);
    if (m.action === 'forget') {
      var vault = load();
      delete vault.cards[String(m.id)];
      try { store(vault); } catch (x) {}
      return tell(e.source, e.origin);
    }
    if (m.action === 'open' && m.id) show(m, e.source, e.origin);
  });
  window.addEventListener('popstate', function () { close(true); });
  /* 다른 앱으로 갔다 오면 번호는 가려져 있다 */
  document.addEventListener('visibilitychange', function () { if (document.hidden && open && open.mask) open.mask(); });
})();
