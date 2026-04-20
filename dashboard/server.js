'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const express = require('express');
const axios   = require('axios');
const path    = require('path');
const fs      = require('fs');
const dayjs   = require('dayjs');

const app  = express();
const PORT = process.env.DASHBOARD_PORT || 3000;
const ROOT = path.resolve(__dirname, '..');

function setNoStoreHeaders(res) {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
    'Surrogate-Control': 'no-store',
  });
}

app.use('/api', (req, res, next) => {
  setNoStoreHeaders(res);
  next();
});

// ── Shopify API client ────────────────────────────────────────────────────────
const shopify = axios.create({
  baseURL: `https://${process.env.SHOPIFY_STORE_DOMAIN}/admin/api/2024-01`,
  headers: { 'X-Shopify-Access-Token': process.env.SHOPIFY_ACCESS_TOKEN },
  timeout: 10000,
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function latestFile(dir, ext = '.json') {
  const full = path.join(ROOT, 'outputs', dir);
  if (!fs.existsSync(full)) return null;
  const files = fs.readdirSync(full).filter(f => f.endsWith(ext)).sort().reverse();
  return files.length ? path.join(full, files[0]) : null;
}

function readLatest(dir, ext = '.json') {
  const f = latestFile(dir, ext);
  if (!f) return null;
  try { return ext === '.json' ? JSON.parse(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f, 'utf8'); }
  catch { return null; }
}

function cronLogLines(n = 30) {
  const logPath = path.join(ROOT, 'outputs', 'logs', 'cron.log');
  if (!fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).slice(-n).reverse();
}

function allReports() {
  const dir = path.join(ROOT, 'outputs', 'reports');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort().reverse()
    .map(f => ({ name: f, date: f.replace('report-', '').replace('.md', '') }));
}

function lastRunInfo() {
  const f = latestFile('products');
  if (!f) return { lastRun: 'Never', lastRunDate: null };
  const stat = fs.statSync(f);
  return {
    lastRun: dayjs(stat.mtime).format('MMM D, YYYY h:mm A'),
    lastRunDate: stat.mtime,
  };
}

// ── Live Shopify fetchers ─────────────────────────────────────────────────────
async function getLiveProducts() {
  const res = await shopify.get('/products.json', {
    params: {
      limit: 50,
      status: 'any',
      order: 'updated_at desc',
      fields: 'id,title,status,product_type,variants,created_at,updated_at,image',
    },
  });
  return res.data.products || [];
}

async function getLiveOrders() {
  const since = dayjs().subtract(30, 'day').toISOString();
  const res = await shopify.get('/orders.json', {
    params: {
      status: 'any',
      created_at_min: since,
      limit: 250,
      order: 'created_at desc',
      fields: 'id,total_price,created_at,financial_status,line_items,customer',
    },
  });
  return res.data.orders || [];
}

async function getLiveCustomers() {
  const res = await shopify.get('/customers/count.json');
  return res.data.count || 0;
}

async function getShopInfo() {
  const res = await shopify.get('/shop.json');
  return res.data.shop || {};
}

// ── API: Main dashboard data ──────────────────────────────────────────────────
app.get('/api/live', async (req, res) => {
  try {
    const fetchedAt = new Date().toISOString();
    const [products, orders, customerCount, shop] = await Promise.all([
      getLiveProducts(),
      getLiveOrders(),
      getLiveCustomers(),
      getShopInfo(),
    ]);

    // Revenue
    const revenue30d = orders
      .filter(o => o.financial_status !== 'refunded')
      .reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0);

    const orderCount = orders.length;

    // Top products by order frequency
    const productSales = {};
    orders.forEach(o => {
      (o.line_items || []).forEach(item => {
        productSales[item.title] = (productSales[item.title] || 0) + item.quantity;
      });
    });
    const topProducts = Object.entries(productSales)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([title, qty]) => ({ title, qty }));

    // Product breakdown
    const activeProducts  = products.filter(p => p.status === 'active');
    const draftProducts   = products.filter(p => p.status === 'draft');
    const aiProducts      = products.filter(p => p.variants?.[0]?.inventory_quantity === 0 || p.status === 'draft');

    // Today's engine output (still useful for schedule/content)
    const todayContent  = readLatest('content')  || {};
    const schedule      = todayContent.schedule?.slots || todayContent.slots || [];
    const emailFlows    = todayContent.emailFlows?.flows || [];

    // Engine run info
    const { lastRun } = lastRunInfo();
    const nextRun = (() => {
      const t = dayjs().hour(6).minute(0).second(0);
      return (t.isBefore(dayjs()) ? t.add(1, 'day') : t).format('MMM D, YYYY h:mm A');
    })();

    res.json({
      fetchedAt,
      shop: { name: shop.name, domain: shop.domain, plan: shop.plan_name, currency: shop.currency },
      engine: {
        lastRun,
        nextRun,
        totalRuns: (fs.readdirSync(path.join(ROOT, 'outputs', 'products')).filter(f => f.endsWith('.json')).length),
        mockMode: process.env.USE_MOCK_DATA === 'true',
      },
      store: {
        totalProducts: products.length,
        activeProducts: activeProducts.length,
        draftProducts: draftProducts.length,
        customerCount,
      },
      revenue: {
        revenue30d: parseFloat(revenue30d.toFixed(2)),
        orderCount,
        avgOrderValue: orderCount > 0 ? parseFloat((revenue30d / orderCount).toFixed(2)) : 0,
        currency: shop.currency || 'USD',
      },
      topProducts,
      recentOrders: orders.slice(0, 8).map(o => ({
        id: o.id,
        total: parseFloat(o.total_price),
        status: o.financial_status,
        createdAt: dayjs(o.created_at).format('MMM D, h:mm A'),
        customer: o.customer ? `${o.customer.first_name || ''} ${o.customer.last_name || ''}`.trim() : 'Guest',
        items: (o.line_items || []).map(i => i.title).join(', '),
      })),
      allProducts: products.slice(0, 20).map(p => ({
        id: p.id,
        title: p.title,
        status: p.status,
        type: p.product_type,
        price: p.variants?.[0]?.price,
        inventory: p.variants?.[0]?.inventory_quantity ?? '∞',
        image: p.image?.src || null,
        createdAt: dayjs(p.created_at).format('MMM D'),
      })),
      schedule: schedule.slice(0, 10),
      emailFlows,
      reports: allReports().slice(0, 7),
      logs: cronLogLines(20),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/report/:date', (req, res) => {
  const f = path.join(ROOT, 'outputs', 'reports', `report-${req.params.date}.md`);
  if (!fs.existsSync(f)) return res.status(404).json({ error: 'Not found' });
  res.type('text').send(fs.readFileSync(f, 'utf8'));
});

// ── Dashboard HTML ────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.send(DASHBOARD_HTML));

app.listen(PORT, () => {
  console.log(`\n🚀 DigiVault AI Engine Dashboard — LIVE`);
  console.log(`   → http://localhost:${PORT}\n`);
});

// ── HTML ──────────────────────────────────────────────────────────────────────
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>DigiVault — Live Dashboard</title>
<style>
  :root {
    --bg:#0a0b0f; --surface:#13151e; --surface2:#1a1d2a; --border:#232636;
    --accent:#7c6fff; --green:#22c55e; --yellow:#f59e0b; --red:#ef4444;
    --blue:#38bdf8; --pink:#f472b6;
    --text:#e2e8f0; --muted:#556;
  }
  *{box-sizing:border-box;margin:0;padding:0;}
  body{background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;min-height:100vh;}

  /* Header */
  .header{background:var(--surface);border-bottom:1px solid var(--border);padding:14px 28px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:100;}
  .logo{display:flex;align-items:center;gap:10px;}
  .logo-icon{width:34px;height:34px;background:linear-gradient(135deg,var(--accent),var(--blue));border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:16px;}
  .logo-name{font-size:16px;font-weight:700;}
  .logo-sub{font-size:11px;color:var(--muted);margin-top:1px;}
  .header-right{display:flex;align-items:center;gap:12px;}
  .live-dot{width:8px;height:8px;background:var(--green);border-radius:50%;animation:pulse 2s infinite;}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
  .live-label{font-size:12px;color:var(--green);font-weight:600;}
  .last-updated{font-size:11px;color:var(--muted);}
  .refresh-btn{background:var(--surface2);border:1px solid var(--border);color:var(--text);padding:7px 14px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;transition:all .2s;}
  .refresh-btn:hover{border-color:var(--accent);color:var(--accent);}

  /* Layout */
  .main{padding:24px 28px;max-width:1440px;margin:0 auto;}
  .section-label{font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.1em;margin-bottom:14px;margin-top:28px;}

  /* KPI row */
  .kpi-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:4px;}
  .kpi{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:18px 20px;position:relative;overflow:hidden;}
  .kpi::before{content:'';position:absolute;top:0;left:0;right:0;height:2px;}
  .kpi-green::before{background:var(--green);}
  .kpi-blue::before{background:var(--blue);}
  .kpi-accent::before{background:var(--accent);}
  .kpi-yellow::before{background:var(--yellow);}
  .kpi-pink::before{background:var(--pink);}
  .kpi-label{font-size:11px;color:var(--muted);font-weight:500;margin-bottom:8px;}
  .kpi-value{font-size:30px;font-weight:800;line-height:1;}
  .kpi-sub{font-size:11px;color:var(--muted);margin-top:6px;}
  .kpi-green .kpi-value{color:var(--green);}
  .kpi-blue .kpi-value{color:var(--blue);}
  .kpi-accent .kpi-value{color:var(--accent);}
  .kpi-yellow .kpi-value{color:var(--yellow);}
  .kpi-pink .kpi-value{color:var(--pink);}

  /* Engine status bar */
  .engine-bar{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px 22px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;margin-bottom:4px;}
  .engine-item{text-align:center;}
  .engine-label{font-size:10px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.08em;}
  .engine-value{font-size:14px;font-weight:700;margin-top:3px;}
  .badge{display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:700;}
  .badge-live{background:rgba(34,197,94,.12);color:var(--green);border:1px solid rgba(34,197,94,.25);}
  .badge-mock{background:rgba(245,158,11,.12);color:var(--yellow);border:1px solid rgba(245,158,11,.25);}

  /* Grid layouts */
  .grid-2{display:grid;grid-template-columns:1fr 1fr;gap:18px;}
  .grid-3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:18px;}
  @media(max-width:1100px){.grid-3{grid-template-columns:1fr 1fr;}}
  @media(max-width:720px){.grid-2,.grid-3{grid-template-columns:1fr;}}

  /* Cards */
  .card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:20px;}
  .card-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;}
  .card-title{font-size:14px;font-weight:700;}
  .card-count{font-size:11px;color:var(--muted);background:var(--bg);padding:3px 9px;border-radius:20px;}

  /* Product rows */
  .product-row{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);}
  .product-row:last-child{border-bottom:none;padding-bottom:0;}
  .product-img{width:36px;height:36px;border-radius:8px;object-fit:cover;background:var(--surface2);flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:16px;}
  .product-img img{width:100%;height:100%;object-fit:cover;border-radius:8px;}
  .product-info{flex:1;min-width:0;}
  .product-name{font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .product-meta{font-size:11px;color:var(--muted);margin-top:2px;}
  .product-right{flex-shrink:0;text-align:right;}
  .product-price{font-size:13px;font-weight:700;color:var(--green);}
  .status-pill{display:inline-block;font-size:10px;padding:2px 7px;border-radius:10px;font-weight:700;}
  .pill-active{background:rgba(34,197,94,.12);color:var(--green);}
  .pill-draft{background:rgba(245,158,11,.12);color:var(--yellow);}

  /* Order rows */
  .order-row{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);font-size:13px;}
  .order-row:last-child{border-bottom:none;padding-bottom:0;}
  .order-id{color:var(--muted);font-size:11px;width:70px;flex-shrink:0;}
  .order-customer{flex:1;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .order-total{font-weight:700;color:var(--green);flex-shrink:0;}
  .order-status{flex-shrink:0;}
  .order-time{font-size:11px;color:var(--muted);flex-shrink:0;}

  /* Top products */
  .top-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);}
  .top-row:last-child{border-bottom:none;}
  .top-rank{width:22px;height:22px;background:var(--bg);border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:var(--muted);flex-shrink:0;}
  .top-bar-wrap{flex:1;min-width:0;}
  .top-bar-label{font-size:12px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:4px;}
  .top-bar-bg{background:var(--bg);border-radius:4px;height:6px;overflow:hidden;}
  .top-bar-fill{background:linear-gradient(90deg,var(--accent),var(--blue));height:100%;border-radius:4px;transition:width .5s ease;}
  .top-qty{font-size:12px;color:var(--muted);flex-shrink:0;width:40px;text-align:right;}

  /* Schedule */
  .slot-row{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);}
  .slot-row:last-child{border-bottom:none;}
  .slot-time{font-size:12px;font-weight:700;color:var(--accent);width:50px;flex-shrink:0;}
  .slot-platform{font-size:10px;font-weight:800;padding:2px 7px;border-radius:6px;flex-shrink:0;}
  .plt-tiktok{background:#111;color:#fff;border:1px solid #333;}
  .plt-instagram{background:rgba(244,114,182,.12);color:var(--pink);}
  .plt-email{background:rgba(124,111,255,.12);color:var(--accent);}
  .slot-title{font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}

  /* Log area */
  .log-box{background:var(--bg);border-radius:8px;padding:14px;font-family:'SF Mono','Fira Code',monospace;font-size:11px;line-height:1.8;max-height:200px;overflow-y:auto;}
  .log-info{color:var(--green);}
  .log-warn{color:var(--yellow);}
  .log-error{color:var(--red);}
  .log-empty{color:var(--muted);font-style:italic;}

  /* Report list */
  .report-row{display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--border);font-size:13px;}
  .report-row:last-child{border-bottom:none;}
  .report-link{color:var(--accent);cursor:pointer;font-size:12px;font-weight:600;}
  .report-link:hover{text-decoration:underline;}

  /* Error state */
  .error-state{background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.2);border-radius:12px;padding:24px;text-align:center;color:var(--red);}

  /* Empty */
  .empty{color:var(--muted);font-size:12px;text-align:center;padding:20px;font-style:italic;}

  /* Spinner */
  .spinner{display:inline-block;width:12px;height:12px;border:2px solid rgba(255,255,255,.2);border-top-color:var(--text);border-radius:50%;animation:spin .6s linear infinite;}
  @keyframes spin{to{transform:rotate(360deg)}}

  /* Full width card */
  .full{margin-top:18px;}
</style>
</head>
<body>

<div class="header">
  <div class="logo">
    <div class="logo-icon">⚡</div>
    <div>
      <div class="logo-name">DigiVault AI Engine</div>
      <div class="logo-sub" id="shop-name">Loading...</div>
    </div>
  </div>
  <div class="header-right">
    <div class="live-dot"></div>
    <span class="live-label">LIVE</span>
    <span class="last-updated" id="last-updated">—</span>
    <button class="refresh-btn" onclick="load()">↻ Refresh</button>
  </div>
</div>

<div class="main">

  <!-- Engine status -->
  <div class="section-label">Engine Status</div>
  <div class="engine-bar">
    <div class="engine-item"><div class="engine-label">Mode</div><div class="engine-value" id="eng-mode">—</div></div>
    <div class="engine-item"><div class="engine-label">Last Run</div><div class="engine-value" id="eng-last">—</div></div>
    <div class="engine-item"><div class="engine-label">Next Run</div><div class="engine-value" id="eng-next">—</div></div>
    <div class="engine-item"><div class="engine-label">Total Runs</div><div class="engine-value" id="eng-runs">—</div></div>
    <div class="engine-item"><div class="engine-label">Store Plan</div><div class="engine-value" id="eng-plan">—</div></div>
    <div class="engine-item"><div class="engine-label">Currency</div><div class="engine-value" id="eng-currency">—</div></div>
  </div>

  <!-- KPIs -->
  <div class="section-label">Store — Live from Shopify</div>
  <div class="kpi-row">
    <div class="kpi kpi-green"><div class="kpi-label">Revenue (30d)</div><div class="kpi-value" id="kpi-revenue">—</div><div class="kpi-sub" id="kpi-revenue-sub">live orders</div></div>
    <div class="kpi kpi-blue"><div class="kpi-label">Orders (30d)</div><div class="kpi-value" id="kpi-orders">—</div><div class="kpi-sub" id="kpi-aov">avg order value</div></div>
    <div class="kpi kpi-accent"><div class="kpi-label">Total Products</div><div class="kpi-value" id="kpi-products">—</div><div class="kpi-sub" id="kpi-products-sub">in store</div></div>
    <div class="kpi kpi-yellow"><div class="kpi-label">Active Listings</div><div class="kpi-value" id="kpi-active">—</div><div class="kpi-sub">live on storefront</div></div>
    <div class="kpi kpi-pink"><div class="kpi-label">Customers</div><div class="kpi-value" id="kpi-customers">—</div><div class="kpi-sub">total accounts</div></div>
  </div>

  <!-- Products + Orders -->
  <div class="section-label">Products & Orders</div>
  <div class="grid-2">
    <div class="card">
      <div class="card-header"><span class="card-title">📦 All Products in Store</span><span class="card-count" id="all-product-count">—</span></div>
      <div id="all-products-list"><div class="empty">Loading...</div></div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">🛒 Recent Orders</span><span class="card-count" id="order-count-label">last 30 days</span></div>
      <div id="orders-list"><div class="empty">Loading...</div></div>
    </div>
  </div>

  <!-- Top sellers + Schedule -->
  <div class="section-label">Performance & Content</div>
  <div class="grid-3">
    <div class="card">
      <div class="card-header"><span class="card-title">🏆 Top Selling Products</span><span class="card-count">by units sold</span></div>
      <div id="top-products-list"><div class="empty">No sales yet — keep running the engine.</div></div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">📅 Today's Content Schedule</span><span class="card-count" id="schedule-count">—</span></div>
      <div id="schedule-list"><div class="empty">No schedule yet.</div></div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">📊 Daily Reports</span><span class="card-count" id="report-count">—</span></div>
      <div id="report-list"><div class="empty">No reports yet.</div></div>
    </div>
  </div>

  <!-- Logs -->
  <div class="section-label">System Logs</div>
  <div class="card full">
    <div class="card-header"><span class="card-title">🖥️ Cron Logs</span><span class="card-count">last 20 lines — auto-refreshes every 15s</span></div>
    <div class="log-box" id="log-area"><span class="log-empty">Logs appear here after first automatic cron run at 6:00 AM.</span></div>
  </div>

</div>

<script>
let maxTopQty = 1;

async function load() {
  const btn = document.querySelector('.refresh-btn');
  btn.innerHTML = '<span class="spinner"></span>';
  document.getElementById('last-updated').textContent = 'Refreshing...';

  try {
    const d = await fetch('/api/live?t=' + Date.now(), {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' }
    }).then(r => {
      if (!r.ok) throw new Error('API error ' + r.status);
      return r.json();
    });

    // Shop name
    document.getElementById('shop-name').textContent = d.shop?.domain || 'DigiVault';

    // Engine status
    document.getElementById('eng-mode').innerHTML = d.engine.mockMode
      ? '<span class="badge badge-mock">⚠ Mock</span>'
      : '<span class="badge badge-live">✅ Live</span>';
    document.getElementById('eng-last').textContent = d.engine.lastRun;
    document.getElementById('eng-next').textContent = d.engine.nextRun;
    document.getElementById('eng-runs').textContent = d.engine.totalRuns + ' days';
    document.getElementById('eng-plan').textContent = d.shop?.plan || '—';
    document.getElementById('eng-currency').textContent = d.shop?.currency || 'USD';

    // KPIs
    const cur = d.shop?.currency || 'USD';
    document.getElementById('kpi-revenue').textContent = '$' + d.revenue.revenue30d.toLocaleString();
    document.getElementById('kpi-revenue-sub').textContent = d.revenue.orderCount + ' orders this month';
    document.getElementById('kpi-orders').textContent = d.revenue.orderCount;
    document.getElementById('kpi-aov').textContent = 'avg $' + d.revenue.avgOrderValue;
    document.getElementById('kpi-products').textContent = d.store.totalProducts;
    document.getElementById('kpi-products-sub').textContent = d.store.activeProducts + ' active, ' + d.store.draftProducts + ' draft';
    document.getElementById('kpi-active').textContent = d.store.activeProducts;
    document.getElementById('kpi-customers').textContent = d.store.customerCount;

    // All products
    document.getElementById('all-product-count').textContent = d.allProducts.length + ' products';
    document.getElementById('all-products-list').innerHTML = d.allProducts.length
      ? d.allProducts.map(p => \`
        <div class="product-row">
          <div class="product-img">\${p.image ? \`<img src="\${p.image}" />\` : '📦'}</div>
          <div class="product-info">
            <div class="product-name">\${esc(p.title)}</div>
            <div class="product-meta">\${p.type || 'General'} · Added \${p.createdAt}</div>
          </div>
          <div class="product-right">
            <div class="product-price">\${p.price ? '$' + p.price : '—'}</div>
            <div style="margin-top:4px"><span class="status-pill \${p.status === 'active' ? 'pill-active' : 'pill-draft'}">\${p.status}</span></div>
          </div>
        </div>\`).join('')
      : '<div class="empty">No products yet.</div>';

    // Recent orders
    document.getElementById('orders-list').innerHTML = d.recentOrders.length
      ? d.recentOrders.map(o => \`
        <div class="order-row">
          <div class="order-id">#\${String(o.id).slice(-6)}</div>
          <div class="order-customer">\${esc(o.customer || 'Guest')}</div>
          <div class="order-total">$\${o.total.toFixed(2)}</div>
          <div class="order-status"><span class="status-pill \${o.status === 'paid' ? 'pill-active' : 'pill-draft'}">\${o.status}</span></div>
          <div class="order-time">\${o.createdAt}</div>
        </div>\`).join('')
      : '<div class="empty">No orders yet — products are live, keep driving traffic.</div>';

    // Top products bar chart
    maxTopQty = Math.max(1, ...d.topProducts.map(p => p.qty));
    document.getElementById('top-products-list').innerHTML = d.topProducts.length
      ? d.topProducts.map((p, i) => \`
        <div class="top-row">
          <div class="top-rank">\${i+1}</div>
          <div class="top-bar-wrap">
            <div class="top-bar-label">\${esc(p.title)}</div>
            <div class="top-bar-bg"><div class="top-bar-fill" style="width:\${Math.round(p.qty/maxTopQty*100)}%"></div></div>
          </div>
          <div class="top-qty">\${p.qty} sold</div>
        </div>\`).join('')
      : '<div class="empty">Sales data appears here once orders come in.</div>';

    // Schedule
    const pltCls = { TikTok:'plt-tiktok', Instagram:'plt-instagram', Email:'plt-email', tiktok:'plt-tiktok', instagram:'plt-instagram', email:'plt-email' };
    document.getElementById('schedule-count').textContent = d.schedule.length + ' slots';
    document.getElementById('schedule-list').innerHTML = d.schedule.length
      ? d.schedule.map(s => \`
        <div class="slot-row">
          <div class="slot-time">\${s.postAt ? s.postAt.split('T')[1].slice(0,5) : (s.time||'')}</div>
          <div class="slot-platform \${pltCls[s.platform]||''}">\${s.platform}</div>
          <div class="slot-title">\${esc(s.product||s.productTitle||'—')}</div>
        </div>\`).join('')
      : '<div class="empty">Run the engine to generate today\'s schedule.</div>';

    // Reports
    document.getElementById('report-count').textContent = d.reports.length + ' reports';
    document.getElementById('report-list').innerHTML = d.reports.length
      ? d.reports.map(r => \`
        <div class="report-row">
          <span>\${r.date}</span>
          <span class="report-link" onclick="viewReport('\${r.date}')">View →</span>
        </div>\`).join('')
      : '<div class="empty">No reports yet.</div>';

    // Logs
    document.getElementById('log-area').innerHTML = d.logs.length
      ? d.logs.map(l => {
          const cls = l.includes('ERROR') ? 'log-error' : l.includes('WARN') ? 'log-warn' : 'log-info';
          return \`<div class="\${cls}">\${esc(l)}</div>\`;
        }).join('')
      : '<span class="log-empty">Cron runs at 6:00 AM daily — logs will appear here.</span>';

    const fetchedAt = d.fetchedAt ? new Date(d.fetchedAt) : new Date();
    document.getElementById('last-updated').textContent = 'Live as of ' + fetchedAt.toLocaleTimeString();

  } catch (e) {
    console.error(e);
    document.getElementById('last-updated').textContent = 'Error: ' + e.message;
  }

  btn.textContent = '↻ Refresh';
}

async function viewReport(date) {
  const md = await fetch('/api/report/' + date).then(r => r.text());
  const w = window.open('', '_blank');
  w.document.write('<pre style="font:13px/1.8 monospace;padding:32px;background:#0a0b0f;color:#e2e8f0;white-space:pre-wrap">' + esc(md) + '</pre>');
}

function esc(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

load();
setInterval(load, 15000); // refresh every 15 seconds
</script>
</body>
</html>`;
