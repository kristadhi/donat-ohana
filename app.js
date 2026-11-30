/* ==========================================================================
   DONAT KENTANG OHANA — SISTEM ORDER, KASIR & STOK REAL-TIME
   Kompatibel dengan GitHub Pages + Firebase Realtime Database (ES5 / Android 4+)
   ========================================================================== */

/* 1. KONFIGURASI FIREBASE REALTIME DATABASE
   Ganti nilai databaseURL dengan URL Firebase Realtime Database Anda (Gratis Selamanya).
   Contoh: "https://donat-ohana-default-rtdb.asia-southeast1.firebasedatabase.app"
   Jika belum diisi, sistem otomatis berjalan menggunakan penyimpanan lokal perangkat. */
var FIREBASE_CONFIG = {
  apiKey: "ISI_API_KEY_FIREBASE_ANDA",
  authDomain: "ISI_PROJECT_ID.firebaseapp.com",
  databaseURL: "https://donat-ohana-pos-default-rtdb.asia-southeast1.firebasedatabase.app/",
  projectId: "ISI_PROJECT_ID"
};

var useFirebase = false;
var dbRef = null;

if (
  typeof firebase !== 'undefined' &&
  FIREBASE_CONFIG.databaseURL &&
  FIREBASE_CONFIG.databaseURL.indexOf('https://') === 0
) {
  try {
    firebase.initializeApp(FIREBASE_CONFIG);
    dbRef = firebase.database().ref('donat_ohana_pos');
    useFirebase = true;
  } catch (e) {
    useFirebase = false;
  }
}

/* 2. STATE GLOBAL APLIKASI */
var appData = {
  settings: {
    pricePaket3: 11000,
    pricePaket6: 22000,
    priceSatuan: 4000,
    clientPass: 'ohana123',
    kasirPin: '1234',
    ownerPass: 'ohana2026',
    glazes: ['Coklat', 'Tiramisu', 'Green Tea', 'Stroberi'],
    toppings: ['Kacang', 'Red Velvet', 'Oreo Crumble', 'Keju Parut', 'Mesis Coklat', 'Mesis Warna']
  },
  stock: {
    totalSent: 0,
    logs: []
  },
  orders: {}
};

var clientSession = null;
var sessionTimerInterval = null;
var selectedPkgId = 'p3';
var selectedGlaze = '';
var selectedToppings = [];
var clientCart = [];

var wkSelectedGlaze = '';
var wkSelectedToppings = [];
var activePaymentOrderId = null;
var currentReportFilter = 'today';
var lastKnownPendingCount = 0;

/* 3. FUNGSI HELPER FORMAT & WAKTU */
function formatRupiah(num) {
  var n = parseInt(num, 10) || 0;
  var str = n.toString();
  var result = '';
  var count = 0;
  for (var i = str.length - 1; i >= 0; i--) {
    result = str.charAt(i) + result;
    count++;
    if (count % 3 === 0 && i !== 0) {
      result = '.' + result;
    }
  }
  return 'Rp ' + result;
}

function padZero(num) {
  return num < 10 ? '0' + num : '' + num;
}

function formatDateTime(ts) {
  var d = new Date(ts);
  return (
    padZero(d.getDate()) + '/' +
    padZero(d.getMonth() + 1) + '/' +
    d.getFullYear() + ' ' +
    padZero(d.getHours()) + ':' +
    padZero(d.getMinutes()) + ':' +
    padZero(d.getSeconds())
  );
}

function normalizePhoneWA(phone) {
  var clean = (phone || '').replace(/[^0-9]/g, '');
  if (clean.indexOf('0') === 0) {
    clean = '62' + clean.substring(1);
  }
  return clean;
}

function playBeep() {
  try {
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      var ctx = new AudioCtx();
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 880;
      osc.connect(ctx.destination);
      osc.start(0);
      setTimeout(function() {
        osc.stop(0);
      }, 180);
    }
  } catch (e) {}
}

/* 4. SINKRONISASI DATABASE REAL-TIME */
function initSync() {
  var badge = document.getElementById('conn-status');
  if (useFirebase && dbRef) {
    badge.innerHTML = 'LIVE CLOUD';
    badge.className = 'conn-badge';
    dbRef.on('value', function(snapshot) {
      var val = snapshot.val();
      if (val) {
        mergeAppData(val);
      } else {
        saveAllData();
      }
      renderAllViews();
    });
  } else {
    badge.innerHTML = 'MODE LOKAL';
    badge.className = 'conn-badge offline';
    loadLocalData();
    renderAllViews();
    setInterval(function() {
      loadLocalData();
      renderAllViews();
    }, 2000);
  }
}

function mergeAppData(val) {
  if (val.settings) {
    appData.settings.pricePaket3 = parseInt(val.settings.pricePaket3, 10) || 11000;
    appData.settings.pricePaket6 = parseInt(val.settings.pricePaket6, 10) || 22000;
    appData.settings.priceSatuan = parseInt(val.settings.priceSatuan, 10) || 4000;
    appData.settings.clientPass = val.settings.clientPass || 'ohana123';
    appData.settings.kasirPin = val.settings.kasirPin || '1234';
    appData.settings.ownerPass = val.settings.ownerPass || 'ohana2026';
    appData.settings.glazes = val.settings.glazes || ['Coklat', 'Tiramisu', 'Green Tea', 'Stroberi'];
    appData.settings.toppings = val.settings.toppings || ['Kacang', 'Red Velvet', 'Oreo Crumble', 'Keju Parut', 'Mesis Coklat', 'Mesis Warna'];
  }
  if (val.stock) {
    appData.stock.totalSent = parseInt(val.stock.totalSent, 10) || 0;
    appData.stock.logs = val.stock.logs || [];
  }
  appData.orders = val.orders || {};
}

function loadLocalData() {
  try {
    var raw = localStorage.getItem('ohana_pos_data');
    if (raw) {
      mergeAppData(JSON.parse(raw));
    }
  } catch (e) {}
}

function saveAllData() {
  if (useFirebase && dbRef) {
    dbRef.set(appData);
  } else {
    try {
      localStorage.setItem('ohana_pos_data', JSON.stringify(appData));
    } catch (e) {}
    renderAllViews();
  }
}

/* 5. PERHITUNGAN STOK REAL-TIME */
function getStockSummary() {
  var sent = parseInt(appData.stock.totalSent, 10) || 0;
  var sold = 0;
  var booked = 0;

  for (var id in appData.orders) {
    if (appData.orders.hasOwnProperty(id)) {
      var ord = appData.orders[id];
      if (ord.status === 'LUNAS') {
        sold += parseInt(ord.totalDonuts, 10) || 0;
      } else if (ord.status === 'MENUNGGU') {
        booked += parseInt(ord.totalDonuts, 10) || 0;
      }
    }
  }
  var remain = sent - sold - booked;
  if (remain < 0) remain = 0;
  return {
    sent: sent,
    sold: sold,
    booked: booked,
    remain: remain
  };
}

/* 6. NAVIGASI PORTAL */
function switchPortal(role) {
  document.getElementById('portal-client').className = 'portal-section hidden';
  document.getElementById('portal-kasir').className = 'portal-section hidden';
  document.getElementById('portal-owner').className = 'portal-section hidden';

  document.getElementById('tab-client').className = 'tab-btn';
  document.getElementById('tab-kasir').className = 'tab-btn';
  document.getElementById('tab-owner').className = 'tab-btn';

  document.getElementById('portal-' + role).className = 'portal-section';
  document.getElementById('tab-' + role).className = 'tab-btn active';

  if (role === 'kasir') {
    generateClientQR();
  }
}

/* 7. LOGIKA PEMBELI & SESI 10 MENIT */
function restoreClientSession() {
  try {
    var raw = localStorage.getItem('ohana_client_session');
    if (raw) {
      var sess = JSON.parse(raw);
      if (sess && sess.expireAt > Date.now()) {
        clientSession = sess;
        activateClientUI();
      } else {
        localStorage.removeItem('ohana_client_session');
      }
    }
  } catch (e) {}
}

function loginClient() {
  var name = document.getElementById('c-name').value.replace(/^\s+|\s+$/g, '');
  var phone = document.getElementById('c-phone').value.replace(/^\s+|\s+$/g, '');
  var pass = document.getElementById('c-pass').value;

  if (!name || !phone) {
    alert('Harap isi Nama dan Nomor HP Anda.');
    return;
  }
  if (pass !== appData.settings.clientPass) {
    alert('Password Akses Booth salah! Silakan cek password yang tertera di kasir.');
    return;
  }

  var now = Date.now();
  clientSession = {
    name: name,
    phone: phone,
    startAt: now,
    expireAt: now + (10 * 60 * 1000) // Tepat 10 menit
  };

  try {
    localStorage.setItem('ohana_client_session', JSON.stringify(clientSession));
  } catch (e) {}

  clientCart = [];
  activateClientUI();
}

function activateClientUI() {
  document.getElementById('client-login-box').className = 'card hidden';
  document.getElementById('client-order-box').className = '';
  document.getElementById('role-nav').className = 'role-tabs hidden';

  document.getElementById('active-client-label').innerHTML = clientSession.name;
  document.getElementById('active-client-phone').innerHTML = clientSession.phone;

  if (sessionTimerInterval) {
    clearInterval(sessionTimerInterval);
  }

  updateTimerDisplay();
  sessionTimerInterval = setInterval(function() {
    updateTimerDisplay();
  }, 1000);

  renderClientMenu();
  renderCart();
}

function updateTimerDisplay() {
  if (!clientSession) return;
  var diff = clientSession.expireAt - Date.now();
  if (diff <= 0) {
    logoutClient(true);
    return;
  }
  var totalSec = Math.floor(diff / 1000);
  var mins = Math.floor(totalSec / 60);
  var secs = totalSec % 60;
  document.getElementById('session-timer').innerHTML = padZero(mins) + ':' + padZero(secs);
}

function logoutClient(isExpired) {
  if (sessionTimerInterval) {
    clearInterval(sessionTimerInterval);
    sessionTimerInterval = null;
  }
  clientSession = null;
  clientCart = [];
  try {
    localStorage.removeItem('ohana_client_session');
  } catch (e) {}

  document.getElementById('client-login-box').className = 'card';
  document.getElementById('client-order-box').className = 'hidden';
  document.getElementById('role-nav').className = 'role-tabs';
  document.getElementById('c-pass').value = '';

  if (isExpired) {
    alert('Waktu sesi 10 menit Anda telah habis. Silakan scan ulang barcode di kasir untuk memesan kembali.');
  }
}

function getPackagesList() {
  return [
    { id: 'p3', name: 'Paket 3 Donat', donuts: 3, price: appData.settings.pricePaket3 },
    { id: 'p6', name: 'Paket 6 Donat', donuts: 6, price: appData.settings.pricePaket6 },
    { id: 'p1', name: 'Satuan (1 Biji Donat)', donuts: 1, price: appData.settings.priceSatuan }
  ];
}

function renderClientMenu() {
  var pkgs = getPackagesList();
  var pkgHtml = '';
  for (var i = 0; i < pkgs.length; i++) {
    var p = pkgs[i];
    var cls = (selectedPkgId === p.id) ? 'pkg-item selected' : 'pkg-item';
    pkgHtml +=
      '<div class="' + cls + '" onclick="selectPackage(\'' + p.id + '\')">' +
      '<div class="pkg-name">' + p.name + '</div>' +
      '<div class="pkg-price">' + formatRupiah(p.price) + '</div>' +
      '</div>';
  }
  document.getElementById('package-options').innerHTML = pkgHtml;

  // Render Glaze (Single select)
  var glazes = appData.settings.glazes;
  var gHtml = '';
  for (var g = 0; g < glazes.length; g++) {
    var gName = glazes[g];
    var gCls = (selectedGlaze === gName) ? 'chip selected' : 'chip';
    gHtml += '<span class="' + gCls + '" onclick="selectClientGlaze(\'' + gName.replace(/'/g, "\\'") + '\')">' + gName + '</span>';
  }
  document.getElementById('glaze-options').innerHTML = gHtml;

  // Render Topping (Multi-select / Single)
  var toppings = appData.settings.toppings;
  var tHtml = '';
  for (var t = 0; t < toppings.length; t++) {
    var tName = toppings[t];
    var isSel = selectedToppings.indexOf(tName) !== -1;
    var tCls = isSel ? 'chip selected' : 'chip';
    tHtml += '<span class="' + tCls + '" onclick="toggleClientTopping(\'' + tName.replace(/'/g, "\\'") + '\')">' + tName + '</span>';
  }
  document.getElementById('topping-options').innerHTML = tHtml;
}

function selectPackage(id) {
  selectedPkgId = id;
  renderClientMenu();
}

function selectClientGlaze(name) {
  selectedGlaze = name;
  renderClientMenu();
}

function toggleClientTopping(name) {
  var idx = selectedToppings.indexOf(name);
  if (idx === -1) {
    selectedToppings.push(name);
  } else {
    selectedToppings.splice(idx, 1);
  }
  renderClientMenu();
}

function addToCart() {
  if (!selectedGlaze) {
    alert('Silakan pilih 1 varian Glaze terlebih dahulu.');
    return;
  }
  var pkgs = getPackagesList();
  var chosenPkg = null;
  for (var i = 0; i < pkgs.length; i++) {
    if (pkgs[i].id === selectedPkgId) {
      chosenPkg = pkgs[i];
      break;
    }
  }
  if (!chosenPkg) return;

  var note = document.getElementById('c-note').value.replace(/^\s+|\s+$/g, '');
  var toppingText = selectedToppings.length > 0 ? selectedToppings.join(', ') : 'Tanpa Topping';

  clientCart.push({
    pkgId: chosenPkg.id,
    pkgName: chosenPkg.name,
    donuts: chosenPkg.donuts,
    price: chosenPkg.price,
    glaze: selectedGlaze,
    toppings: toppingText,
    note: note
  });

  selectedGlaze = '';
  selectedToppings = [];
  document.getElementById('c-note').value = '';
  renderClientMenu();
  renderCart();
}

function removeCartItem(index) {
  clientCart.splice(index, 1);
  renderCart();
}

function renderCart() {
  var listEl = document.getElementById('client-cart-list');
  var totalDonuts = 0;
  var totalPrice = 0;

  if (clientCart.length === 0) {
    listEl.innerHTML = '<div class="empty-msg">Belum ada pesanan dipilih.</div>';
  } else {
    var html = '';
    for (var i = 0; i < clientCart.length; i++) {
      var item = clientCart[i];
      totalDonuts += item.donuts;
      totalPrice += item.price;
      html +=
        '<div class="cart-row">' +
        '<div style="float:left; width:78%;">' +
        '<strong>' + item.pkgName + '</strong> (' + formatRupiah(item.price) + ')<br>' +
        '<small>Glaze: ' + item.glaze + ' | Topping: ' + item.toppings + '</small>' +
        (item.note ? '<br><small>Catatan: ' + item.note + '</small>' : '') +
        '</div>' +
        '<div style="float:right;">' +
        '<button type="button" class="btn btn-sm btn-danger" onclick="removeCartItem(' + i + ')">Hapus</button>' +
        '</div>' +
        '</div>';
    }
    listEl.innerHTML = html;
  }

  document.getElementById('cart-total-donuts').innerHTML = totalDonuts;
  document.getElementById('cart-total-price').innerHTML = formatRupiah(totalPrice);
}

function submitClientOrder() {
  if (!clientSession || clientSession.expireAt <= Date.now()) {
    logoutClient(true);
    return;
  }
  if (clientCart.length === 0) {
    alert('Keranjang masih kosong. Silakan tambah pesanan terlebih dahulu.');
    return;
  }

  var totalDonuts = 0;
  var totalPrice = 0;
  for (var i = 0; i < clientCart.length; i++) {
    totalDonuts += clientCart[i].donuts;
    totalPrice += clientCart[i].price;
  }

  var stock = getStockSummary();
  if (totalDonuts > stock.remain) {
    alert('Maaf, sisa stok donat di counter saat ini hanya ' + stock.remain + ' pcs. Silakan kurangi jumlah pesanan Anda.');
    return;
  }

  var orderId = 'ORD-' + Date.now();
  var newOrder = {
    id: orderId,
    clientName: clientSession.name,
    clientPhone: clientSession.phone,
    createdAt: Date.now(),
    items: clientCart,
    totalDonuts: totalDonuts,
    totalPrice: totalPrice,
    status: 'MENUNGGU',
    payMethod: '',
    cashPaid: 0,
    changeAmount: 0
  };

  appData.orders[orderId] = newOrder;
  saveAllData();

  clientCart = [];
  renderCart();

  document.getElementById('client-order-status-box').innerHTML =
    '<div class="order-card">' +
    '<strong>Order Terkirim! Kode: ' + orderId + '</strong><br>' +
    'Total: <strong>' + formatRupiah(totalPrice) + '</strong> (' + totalDonuts + ' donat)<br>' +
    '<span style="color:#b45309;">Silakan menuju kasir untuk melakukan pembayaran dan pengambilan donat.</span>' +
    '</div>';

  alert('Pesanan berhasil dikirim ke kasir! Silakan lakukan pembayaran di kasir.');
}

/* 8. LOGIKA KASIR & CETAK STRUK / WHATSAPP */
function loginKasir() {
  var pin = document.getElementById('k-pin').value;
  if (pin !== appData.settings.kasirPin) {
    alert('PIN Kasir salah!');
    return;
  }
  document.getElementById('kasir-login-box').className = 'card hidden';
  document.getElementById('kasir-main-box').className = '';
  renderKasirViews();
  generateClientQR();
}

function logoutKasir() {
  document.getElementById('kasir-login-box').className = 'card';
  document.getElementById('kasir-main-box').className = 'hidden';
  document.getElementById('k-pin').value = '';
}

function switchKasirTab(tabName, btnEl) {
  document.getElementById('kasir-tab-orders').className = 'hidden';
  document.getElementById('kasir-tab-walkin').className = 'hidden';
  document.getElementById('kasir-tab-qr').className = 'hidden';

  var btns = document.getElementById('kasir-main-box').getElementsByClassName('sub-btn');
  for (var i = 0; i < btns.length; i++) {
    btns[i].className = 'sub-btn';
  }
  btnEl.className = 'sub-btn active';
  document.getElementById('kasir-tab-' + tabName).className = '';

  if (tabName === 'walkin') {
    renderWalkinForm();
  } else if (tabName === 'qr') {
    generateClientQR();
  }
}

function generateClientQR() {
  var container = document.getElementById('qrcode-container');
  if (!container) return;
  container.innerHTML = '';
  var currentUrl = window.location.href.split('#')[0].split('?')[0];
  document.getElementById('qr-active-pass').innerHTML = appData.settings.clientPass;

  if (typeof QRCode !== 'undefined') {
    new QRCode(container, {
      text: currentUrl,
      width: 190,
      height: 190,
      colorDark: '#3e2723',
      colorLight: '#ffffff'
    });
  } else {
    container.innerHTML = '<small>' + currentUrl + '</small>';
  }
}

function renderWalkinForm() {
  var pkgs = getPackagesList();
  var optHtml = '';
  for (var i = 0; i < pkgs.length; i++) {
    optHtml += '<option value="' + pkgs[i].id + '">' + pkgs[i].name + ' - ' + formatRupiah(pkgs[i].price) + '</option>';
  }
  document.getElementById('wk-pkg').innerHTML = optHtml;

  var glazes = appData.settings.glazes;
  var gHtml = '';
  for (var g = 0; g < glazes.length; g++) {
    var gName = glazes[g];
    var gCls = (wkSelectedGlaze === gName) ? 'chip selected' : 'chip';
    gHtml += '<span class="' + gCls + '" onclick="selectWkGlaze(\'' + gName.replace(/'/g, "\\'") + '\')">' + gName + '</span>';
  }
  document.getElementById('wk-glaze-options').innerHTML = gHtml;

  var toppings = appData.settings.toppings;
  var tHtml = '';
  for (var t = 0; t < toppings.length; t++) {
    var tName = toppings[t];
    var tCls = (wkSelectedToppings.indexOf(tName) !== -1) ? 'chip selected' : 'chip';
    tHtml += '<span class="' + tCls + '" onclick="toggleWkTopping(\'' + tName.replace(/'/g, "\\'") + '\')">' + tName + '</span>';
  }
  document.getElementById('wk-topping-options').innerHTML = tHtml;
}

function selectWkGlaze(name) {
  wkSelectedGlaze = name;
  renderWalkinForm();
}

function toggleWkTopping(name) {
  var idx = wkSelectedToppings.indexOf(name);
  if (idx === -1) {
    wkSelectedToppings.push(name);
  } else {
    wkSelectedToppings.splice(idx, 1);
  }
  renderWalkinForm();
}

function submitWalkinOrder() {
  var name = document.getElementById('wk-name').value.replace(/^\s+|\s+$/g, '') || 'Pelanggan Booth';
  var phone = document.getElementById('wk-phone').value.replace(/^\s+|\s+$/g, '') || '-';
  var pkgId = document.getElementById('wk-pkg').value;
  var qty = parseInt(document.getElementById('wk-qty').value, 10) || 1;

  if (!wkSelectedGlaze) {
    alert('Pilih 1 Glaze terlebih dahulu.');
    return;
  }

  var pkgs = getPackagesList();
  var chosenPkg = pkgs[0];
  for (var i = 0; i < pkgs.length; i++) {
    if (pkgs[i].id === pkgId) {
      chosenPkg = pkgs[i];
      break;
    }
  }

  var totalDonuts = chosenPkg.donuts * qty;
  var totalPrice = chosenPkg.price * qty;
  var stock = getStockSummary();

  if (totalDonuts > stock.remain) {
    alert('Stok tidak mencukupi! Sisa stok counter: ' + stock.remain + ' pcs.');
    return;
  }

  var items = [];
  var toppingText = wkSelectedToppings.length > 0 ? wkSelectedToppings.join(', ') : 'Tanpa Topping';
  for (var q = 0; q < qty; q++) {
    items.push({
      pkgId: chosenPkg.id,
      pkgName: chosenPkg.name,
      donuts: chosenPkg.donuts,
      price: chosenPkg.price,
      glaze: wkSelectedGlaze,
      toppings: toppingText,
      note: 'Order Kasir'
    });
  }

  var orderId = 'ORD-' + Date.now();
  appData.orders[orderId] = {
    id: orderId,
    clientName: name,
    clientPhone: phone,
    createdAt: Date.now(),
    items: items,
    totalDonuts: totalDonuts,
    totalPrice: totalPrice,
    status: 'MENUNGGU',
    payMethod: '',
    cashPaid: 0,
    changeAmount: 0
  };

  saveAllData();
  wkSelectedGlaze = '';
  wkSelectedToppings = [];
  document.getElementById('wk-name').value = '';
  document.getElementById('wk-phone').value = '';
  document.getElementById('wk-qty').value = '1';

  var firstSubBtn = document.getElementById('kasir-main-box').getElementsByClassName('sub-btn')[0];
  switchKasirTab('orders', firstSubBtn);
  openPaymentModal(orderId);
}

function openPaymentModal(orderId) {
  var ord = appData.orders[orderId];
  if (!ord) return;
  activePaymentOrderId = orderId;

  var detailHtml =
    '<strong>Client: ' + ord.clientName + ' (' + ord.clientPhone + ')</strong><br>' +
    'Waktu: ' + formatDateTime(ord.createdAt) + '<br>' +
    'Jumlah Donat: ' + ord.totalDonuts + ' pcs<br>' +
    'Total Tagihan: <strong>' + formatRupiah(ord.totalPrice) + '</strong>';

  document.getElementById('modal-order-detail').innerHTML = detailHtml;
  document.getElementById('pay-method').value = 'TUNAI';
  document.getElementById('pay-cash').value = ord.totalPrice;
  toggleCashInput();
  calcChange();
  document.getElementById('payment-modal').className = 'modal-overlay';
}

function closePaymentModal() {
  activePaymentOrderId = null;
  document.getElementById('payment-modal').className = 'modal-overlay hidden';
}

function toggleCashInput() {
  var method = document.getElementById('pay-method').value;
  document.getElementById('cash-input-group').className = (method === 'TUNAI') ? 'form-group' : 'form-group hidden';
}

function calcChange() {
  if (!activePaymentOrderId) return;
  var ord = appData.orders[activePaymentOrderId];
  var cash = parseInt(document.getElementById('pay-cash').value, 10) || 0;
  var change = cash - ord.totalPrice;
  document.getElementById('pay-change').innerHTML = change >= 0 ? formatRupiah(change) : 'Uang Kurang!';
}

function confirmPayment() {
  if (!activePaymentOrderId) return;
  var ord = appData.orders[activePaymentOrderId];
  if (!ord) return;

  var method = document.getElementById('pay-method').value;
  var cash = parseInt(document.getElementById('pay-cash').value, 10) || 0;

  if (method === 'TUNAI' && cash < ord.totalPrice) {
    alert('Nominal uang tunai kurang dari total harga!');
    return;
  }

  ord.status = 'LUNAS';
  ord.paidAt = Date.now();
  ord.payMethod = method;
  ord.cashPaid = (method === 'TUNAI') ? cash : ord.totalPrice;
  ord.changeAmount = (method === 'TUNAI') ? (cash - ord.totalPrice) : 0;

  saveAllData();
  var paidId = activePaymentOrderId;
  closePaymentModal();
  alert('Pembayaran LUNAS! Stok counter otomatis berkurang.');
  printThermalReceipt(paidId);
}

function cancelOrder(orderId) {
  if (!confirm('Batalkan pesanan ini dan kembalikan stok?')) return;
  delete appData.orders[orderId];
  saveAllData();
}

function buildReceiptLines(ord) {
  var lines = [];
  lines.push('DONAT KENTANG OHANA');
  lines.push('IG: @donat.o.hana');
  lines.push('WA Owner: 081333640915');
  lines.push('--------------------------------');
  lines.push('No Order : ' + ord.id);
  lines.push('Waktu    : ' + formatDateTime(ord.createdAt));
  lines.push('Client   : ' + ord.clientName);
  lines.push('No. HP   : ' + ord.clientPhone);
  lines.push('--------------------------------');

  for (var i = 0; i < ord.items.length; i++) {
    var it = ord.items[i];
    lines.push((i + 1) + '. ' + it.pkgName + ' (' + it.donuts + ' pcs)');
    lines.push('   Harga   : ' + formatRupiah(it.price));
    lines.push('   Glaze   : ' + it.glaze);
    lines.push('   Topping : ' + it.toppings);
    if (it.note) {
      lines.push('   Catatan : ' + it.note);
    }
  }

  lines.push('--------------------------------');
  lines.push('Total Donat : ' + ord.totalDonuts + ' pcs');
  lines.push('HARGA TOTAL : ' + formatRupiah(ord.totalPrice));
  if (ord.status === 'LUNAS') {
    lines.push('Metode      : ' + ord.payMethod);
    lines.push('Bayar       : ' + formatRupiah(ord.cashPaid));
    lines.push('Kembali     : ' + formatRupiah(ord.changeAmount));
  }
  lines.push('--------------------------------');
  lines.push('Terima kasih telah berbelanja!');
  lines.push('Follow IG @donat.o.hana');
  return lines;
}

function printThermalReceipt(orderId) {
  var ord = appData.orders[orderId];
  if (!ord) return;
  var lines = buildReceiptLines(ord);
  var html = '<pre style="white-space:pre-wrap; margin:0;">' + lines.join('\n') + '</pre>';
  document.getElementById('print-area').innerHTML = html;
  window.print();
}

function sendWhatsAppReceipt(orderId) {
  var ord = appData.orders[orderId];
  if (!ord) return;
  var waNum = normalizePhoneWA(ord.clientPhone);
  if (!waNum || waNum.length < 9) {
    alert('Nomor HP/WA client tidak valid untuk pengiriman WhatsApp.');
    return;
  }

  var lines = buildReceiptLines(ord);
  lines[0] = '*DONAT KENTANG OHANA*';
  var msg = encodeURIComponent(lines.join('\n'));
  var url = 'https://wa.me/' + waNum + '?text=' + msg;
  window.open(url, '_blank');
}

/* 9. LOGIKA OWNER (STOK, HARGA, MENU, PASSWORD & LAPORAN) */
function loginOwner() {
  var pass = document.getElementById('o-pass').value;
  if (pass !== appData.settings.ownerPass) {
    alert('Password Owner salah!');
    return;
  }
  document.getElementById('owner-login-box').className = 'card hidden';
  document.getElementById('owner-main-box').className = '';
  renderOwnerViews();
}

function logoutOwner() {
  document.getElementById('owner-login-box').className = 'card';
  document.getElementById('owner-main-box').className = 'hidden';
  document.getElementById('o-pass').value = '';
}

function switchOwnerTab(tabName, btnEl) {
  document.getElementById('owner-tab-live').className = 'hidden';
  document.getElementById('owner-tab-stock').className = 'hidden';
  document.getElementById('owner-tab-menu').className = 'hidden';
  document.getElementById('owner-tab-security').className = 'hidden';

  var btns = document.getElementById('owner-main-box').getElementsByClassName('sub-btn');
  for (var i = 0; i < btns.length; i++) {
    btns[i].className = 'sub-btn';
  }
  btnEl.className = 'sub-btn active';
  document.getElementById('owner-tab-' + tabName).className = '';
  renderOwnerViews();
}

function ownerAddStock() {
  var qty = parseInt(document.getElementById('o-add-stock').value, 10) || 0;
  var note = document.getElementById('o-stock-note').value.replace(/^\s+|\s+$/g, '') || 'Pengiriman Stok';
  if (qty <= 0) {
    alert('Masukkan jumlah donat yang dikirim (minimal 1).');
    return;
  }

  appData.stock.totalSent = (parseInt(appData.stock.totalSent, 10) || 0) + qty;
  if (!appData.stock.logs) appData.stock.logs = [];
  appData.stock.logs.unshift({
    time: Date.now(),
    qty: qty,
    note: note
  });

  saveAllData();
  document.getElementById('o-add-stock').value = '';
  document.getElementById('o-stock-note').value = '';
  alert('Berhasil mengirim ' + qty + ' donat ke counter!');
}

function ownerResetDailyStock() {
  if (!confirm('Reset counter stok kiriman harian menjadi 0? (Riwayat transaksi tetap tersimpan di laporan)')) {
    return;
  }
  appData.stock.totalSent = 0;
  appData.stock.logs = [];
  saveAllData();
  alert('Counter stok harian telah di-reset ke 0.');
}

function savePrices() {
  var p3 = parseInt(document.getElementById('price-p3').value, 10) || 11000;
  var p6 = parseInt(document.getElementById('price-p6').value, 10) || 22000;
  var p1 = parseInt(document.getElementById('price-p1').value, 10) || 4000;

  appData.settings.pricePaket3 = p3;
  appData.settings.pricePaket6 = p6;
  appData.settings.priceSatuan = p1;
  saveAllData();
  alert('Harga paket & satuan berhasil diperbarui secara live!');
}

function addGlazeItem() {
  var name = document.getElementById('new-glaze-name').value.replace(/^\s+|\s+$/g, '');
  if (!name) return;
  appData.settings.glazes.push(name);
  document.getElementById('new-glaze-name').value = '';
  saveAllData();
}

function removeGlazeItem(idx) {
  if (appData.settings.glazes.length <= 1) {
    alert('Minimal harus ada 1 varian Glaze.');
    return;
  }
  appData.settings.glazes.splice(idx, 1);
  saveAllData();
}

function addToppingItem() {
  var name = document.getElementById('new-topping-name').value.replace(/^\s+|\s+$/g, '');
  if (!name) return;
  appData.settings.toppings.push(name);
  document.getElementById('new-topping-name').value = '';
  saveAllData();
}

function removeToppingItem(idx) {
  appData.settings.toppings.splice(idx, 1);
  saveAllData();
}

function savePasswords() {
  var cp = document.getElementById('set-client-pass').value.replace(/^\s+|\s+$/g, '');
  var kp = document.getElementById('set-kasir-pin').value.replace(/^\s+|\s+$/g, '');
  var op = document.getElementById('set-owner-pass').value.replace(/^\s+|\s+$/g, '');

  if (!cp || !kp || !op) {
    alert('Semua password/PIN tidak boleh kosong!');
    return;
  }
  appData.settings.clientPass = cp;
  appData.settings.kasirPin = kp;
  appData.settings.ownerPass = op;
  saveAllData();
  alert('Semua password berhasil diperbarui!');
}

function setReportFilter(period, btnEl) {
  currentReportFilter = period;
  var btns = document.getElementById('owner-tab-live').getElementsByClassName('filter-btn');
  for (var i = 0; i < btns.length; i++) {
    btns[i].className = 'filter-btn';
  }
  btnEl.className = 'filter-btn active';
  renderOwnerReport();
}

function getFilteredPaidOrders() {
  var now = new Date();
  var startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  var msDay = 24 * 60 * 60 * 1000;
  var list = [];

  for (var id in appData.orders) {
    if (appData.orders.hasOwnProperty(id)) {
      var ord = appData.orders[id];
      if (ord.status !== 'LUNAS') continue;
      var t = ord.paidAt || ord.createdAt;
      var include = false;

      if (currentReportFilter === 'today') {
        include = t >= startOfToday;
      } else if (currentReportFilter === 'week') {
        include = t >= (startOfToday - (6 * msDay));
      } else if (currentReportFilter === 'month') {
        include = t >= (startOfToday - (29 * msDay));
      } else {
        include = true;
      }

      if (include) {
        list.push(ord);
      }
    }
  }

  list.sort(function(a, b) {
    return (b.paidAt || b.createdAt) - (a.paidAt || a.createdAt);
  });
  return list;
}

function exportReportCSV() {
  var list = getFilteredPaidOrders();
  if (list.length === 0) {
    alert('Tidak ada data transaksi untuk diunduh.');
    return;
  }
  var csv = 'Kode Order,Waktu,Nama Client,No HP,Jumlah Donat,Total Harga,Metode Bayar\n';
  for (var i = 0; i < list.length; i++) {
    var o = list[i];
    csv +=
      '"' + o.id + '",' +
      '"' + formatDateTime(o.createdAt) + '",' +
      '"' + o.clientName + '",' +
      '"' + o.clientPhone + '",' +
      o.totalDonuts + ',' +
      o.totalPrice + ',' +
      '"' + o.payMethod + '"\n';
  }
  var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  var link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'Laporan_Donat_Ohana_' + currentReportFilter + '.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/* 10. RENDER SEMUA TAMPILAN REAL-TIME */
function renderAllViews() {
  var stock = getStockSummary();

  // Update badge stok di layar Pembeli
  var elPrev = document.getElementById('client-stock-preview');
  var elLive = document.getElementById('client-stock-live');
  if (elPrev) elPrev.innerHTML = stock.remain;
  if (elLive) elLive.innerHTML = stock.remain;

  if (clientSession) {
    renderClientMenu();
  }

  renderKasirViews();
  renderOwnerViews();
}

function renderKasirViews() {
  var stock = getStockSummary();
  document.getElementById('k-stock-sent').innerHTML = stock.sent;
  document.getElementById('k-stock-sold').innerHTML = stock.sold;
  document.getElementById('k-stock-remain').innerHTML = stock.remain;

  var remainBox = document.getElementById('k-stock-remain-box');
  if (stock.remain <= 12 && stock.sent > 0) {
    remainBox.className = 'kpi-box kpi-danger';
  } else {
    remainBox.className = 'kpi-box kpi-highlight';
  }

  var pendingList = [];
  var paidTodayList = [];
  var now = new Date();
  var startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  for (var id in appData.orders) {
    if (appData.orders.hasOwnProperty(id)) {
      var ord = appData.orders[id];
      if (ord.status === 'MENUNGGU') {
        pendingList.push(ord);
      } else if (ord.status === 'LUNAS' && (ord.paidAt || ord.createdAt) >= startToday) {
        paidTodayList.push(ord);
      }
    }
  }

  pendingList.sort(function(a, b) { return b.createdAt - a.createdAt; });
  paidTodayList.sort(function(a, b) { return (b.paidAt || b.createdAt) - (a.paidAt || a.createdAt); });

  if (pendingList.length > lastKnownPendingCount) {
    playBeep();
  }
  lastKnownPendingCount = pendingList.length;

  // Render Antrean Pending
  var pEl = document.getElementById('kasir-pending-list');
  if (pendingList.length === 0) {
    pEl.innerHTML = '<div class="empty-msg">Belum ada pesanan baru masuk.</div>';
  } else {
    var pHtml = '';
    for (var i = 0; i < pendingList.length; i++) {
      var o = pendingList[i];
      pHtml += buildKasirOrderCard(o, false);
    }
    pEl.innerHTML = pHtml;
  }

  // Render Transaksi Lunas Hari Ini
  var lEl = document.getElementById('kasir-paid-list');
  if (paidTodayList.length === 0) {
    lEl.innerHTML = '<div class="empty-msg">Belum ada transaksi lunas hari ini.</div>';
  } else {
    var lHtml = '';
    for (var j = 0; j < paidTodayList.length; j++) {
      lHtml += buildKasirOrderCard(paidTodayList[j], true);
    }
    lEl.innerHTML = lHtml;
  }
}

function buildKasirOrderCard(ord, isPaid) {
  var itemsDesc = '';
  for (var i = 0; i < ord.items.length; i++) {
    var it = ord.items[i];
    itemsDesc +=
      '<div>• <strong>' + it.pkgName + '</strong> (' + formatRupiah(it.price) + ') — ' +
      'Glaze: ' + it.glaze + ' | Topping: ' + it.toppings +
      (it.note ? ' [' + it.note + ']' : '') +
      '</div>';
  }

  var html =
    '<div class="order-card ' + (isPaid ? 'paid' : '') + '">' +
    '<div class="order-head">' +
    '<span>' + ord.clientName + ' (' + ord.clientPhone + ')</span>' +
    '<span class="badge-status ' + (isPaid ? 'lunas' : '') + '">' + ord.status + '</span>' +
    '</div>' +
    '<small>Waktu: ' + formatDateTime(ord.createdAt) + ' | Total: <strong>' + formatRupiah(ord.totalPrice) + '</strong> (' + ord.totalDonuts + ' donat)</small>' +
    '<div style="margin-top:6px; font-size:12px;">' + itemsDesc + '</div>' +
    '<div class="order-actions">';

  if (!isPaid) {
    html +=
      '<button type="button" class="btn btn-sm btn-success" onclick="openPaymentModal(\'' + ord.id + '\')">Terima Bayar</button>' +
      '<button type="button" class="btn btn-sm btn-danger" onclick="cancelOrder(\'' + ord.id + '\')">Batalkan</button>';
  } else {
    html +=
      '<button type="button" class="btn btn-sm btn-secondary" onclick="printThermalReceipt(\'' + ord.id + '\')">Cetak Struk Kertas</button>' +
      '<button type="button" class="btn btn-sm btn-wa" onclick="sendWhatsAppReceipt(\'' + ord.id + '\')">Kirim Struk ke WA Client</button>';
  }

  html += '</div></div>';
  return html;
}

function renderOwnerViews() {
  var stock = getStockSummary();
  document.getElementById('o-stock-sent').innerHTML = stock.sent;
  document.getElementById('o-stock-sold').innerHTML = stock.sold;
  document.getElementById('o-stock-remain').innerHTML = stock.remain;

  // Isi nilai input harga & password saat ini
  document.getElementById('price-p3').value = appData.settings.pricePaket3;
  document.getElementById('price-p6').value = appData.settings.pricePaket6;
  document.getElementById('price-p1').value = appData.settings.priceSatuan;

  document.getElementById('set-client-pass').value = appData.settings.clientPass;
  document.getElementById('set-kasir-pin').value = appData.settings.kasirPin;
  document.getElementById('set-owner-pass').value = appData.settings.ownerPass;

  // Render daftar kelola Glaze
  var gListEl = document.getElementById('owner-glaze-list');
  var gHtml = '';
  for (var g = 0; g < appData.settings.glazes.length; g++) {
    gHtml +=
      '<div class="manage-row">' +
      '<span>' + appData.settings.glazes[g] + '</span>' +
      '<button type="button" class="btn btn-sm btn-danger" onclick="removeGlazeItem(' + g + ')">Hapus</button>' +
      '</div>';
  }
  gListEl.innerHTML = gHtml;

  // Render daftar kelola Topping
  var tListEl = document.getElementById('owner-topping-list');
  var tHtml = '';
  for (var t = 0; t < appData.settings.toppings.length; t++) {
    tHtml +=
      '<div class="manage-row">' +
      '<span>' + appData.settings.toppings[t] + '</span>' +
      '<button type="button" class="btn btn-sm btn-danger" onclick="removeToppingItem(' + t + ')">Hapus</button>' +
      '</div>';
  }
  tListEl.innerHTML = tHtml;

  // Render Riwayat Kiriman Stok
  var logEl = document.getElementById('owner-stock-history');
  if (!appData.stock.logs || appData.stock.logs.length === 0) {
    logEl.innerHTML = '<div class="empty-msg">Belum ada riwayat pengiriman stok.</div>';
  } else {
    var logHtml = '';
    for (var l = 0; l < appData.stock.logs.length; l++) {
      var lg = appData.stock.logs[l];
      logHtml +=
        '<div class="manage-row">' +
        '<span>+' + lg.qty + ' pcs — ' + lg.note + ' <small>(' + formatDateTime(lg.time) + ')</small></span>' +
        '</div>';
    }
    logEl.innerHTML = logHtml;
  }

  renderOwnerReport();
}

function renderOwnerReport() {
  var list = getFilteredPaidOrders();
  var totalRev = 0;
  var totalDonuts = 0;

  for (var i = 0; i < list.length; i++) {
    totalRev += parseInt(list[i].totalPrice, 10) || 0;
    totalDonuts += parseInt(list[i].totalDonuts, 10) || 0;
  }

  document.getElementById('rep-revenue').innerHTML = formatRupiah(totalRev);
  document.getElementById('rep-count').innerHTML = list.length + ' trx';
  document.getElementById('rep-donuts').innerHTML = totalDonuts + ' pcs';

  var txEl = document.getElementById('owner-tx-list');
  if (list.length === 0) {
    txEl.innerHTML = '<div class="empty-msg">Belum ada transaksi lunas pada periode ini.</div>';
    return;
  }

  var html = '';
  for (var j = 0; j < list.length; j++) {
    var o = list[j];
    var rincian = [];
    for (var k = 0; k < o.items.length; k++) {
      rincian.push(o.items[k].pkgName + ' [' + o.items[k].glaze + ' + ' + o.items[k].toppings + ']');
    }
    html +=
      '<div class="order-card paid">' +
      '<div class="order-head">' +
      '<span>' + o.clientName + ' (' + o.clientPhone + ')</span>' +
      '<span class="badge-status lunas">' + o.payMethod + ' — ' + formatRupiah(o.totalPrice) + '</span>' +
      '</div>' +
      '<small>' + formatDateTime(o.paidAt || o.createdAt) + ' | ' + o.totalDonuts + ' donat</small>' +
      '<div style="font-size:12px; margin-top:4px;">' + rincian.join('; ') + '</div>' +
      '</div>';
  }
  txEl.innerHTML = html;
}

/* INISIALISASI SAAT HALAMAN DIBUKA */
window.onload = function() {
  restoreClientSession();
  initSync();
};
