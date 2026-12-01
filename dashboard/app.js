// SIGNAL Token Launch Radar — Interactive Offline Dashboard Controller
(function () {
  'use strict';

  const DATA = window.SIGNAL_RADAR_DATA;
  const ENGINE = window.SignalRadarEngine;
  if (!DATA || !ENGINE) return;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtUsd = (n) => ENGINE.fmtCompactUsd(n);
  const fmtDelta = (v) =>
    v === null || v === undefined || !Number.isFinite(v)
      ? '<span class="delta-na">—</span>'
      : '<span class="' + (v > 0 ? 'delta-pos' : v < 0 ? 'delta-neg' : 'delta-na') + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  const cohortBadge = (c) =>
    c === 'watchlist' ? '<span class="pill pill-amber">WATCHLIST</span>' : c === 'early' ? '<span class="pill pill-cyan">EARLY &lt;$50M</span>' : '<span class="pill pill-violet">LINKED</span>';

  const state = {
    cohort: 'all', search: '', category: 'all', chain: 'all', pos7d: false, lowFee: false,
    sortKey: 'rank', sortDir: 'asc', config: Object.assign({}, ENGINE.DEFAULT_CONFIG),
    radar: null, filteredRows: [], selectedSlug: null,
  };

  function isCanonical() {
    const d = ENGINE.DEFAULT_CONFIG;
    return state.config.priorK === d.priorK && state.config.growthWeight === d.growthWeight &&
      state.config.tenureMaxBoost === d.tenureMaxBoost && state.config.linkedDiscount === d.linkedDiscount;
  }

  function verifyParity() {
    const badge = $('parityBadge'), pill = $('sandboxStatePill');
    if (!isCanonical()) {
      badge.textContent = 'Sandbox Active'; badge.className = 'pill pill-amber';
      pill.textContent = 'Custom Sandbox Parameters'; pill.className = 'pill pill-amber';
      return;
    }
    const rows = state.radar.rows;
    const sum = rows.reduce((a, r) => a + r.implied_value_usd, 0);
    const ok = rows.length === DATA.parity.row_count && rows[0] && rows[0].slug === DATA.parity.top_slug &&
      rows[0].implied_value_usd === DATA.parity.top_implied_usd && sum === DATA.parity.sum_implied_usd;
    badge.textContent = ok ? 'Parity ' + rows.length + '/' + rows.length + ' OK' : 'Parity Mismatch';
    badge.className = ok ? 'pill pill-emerald' : 'pill pill-crimson';
    pill.textContent = 'Canonical Model'; pill.className = 'pill pill-muted';
  }

  function renderKpis() {
    const rows = state.radar.rows;
    const wl = rows.filter((r) => r.on_watchlist);
    const wlImp = wl.reduce((a, r) => a + r.implied_value_usd, 0);
    const wlTvl = wl.reduce((a, r) => a + r.tvl_usd, 0);
    const totalImp = rows.reduce((a, r) => a + r.implied_value_usd, 0);
    const topMom = wl.filter((r) => typeof r.change_7d === 'number').slice().sort((a, b) => b.change_7d - a.change_7d)[0];
    const c = DATA.cohorts;

    $('kpiGrid').innerHTML = [
      ['Watchlist Coverage', wl.length + ' / ' + DATA.wl.length + ' (100%)', 'amber', 'Implied ' + fmtUsd(wlImp) + ' on ' + fmtUsd(wlTvl) + ' TVL'],
      ['Pre-Token Universe', rows.length + ' Ranked', 'cyan', c.watchlist + ' WL · ' + c.early + ' Early · ' + c.linked + ' Linked · ' + c.live + ' Live split'],
      ['Peer Calibration Median', DATA.peers.globalMedian.toFixed(3) + 'x', '', DATA.peers.peerCount + ' live Mcap/TVL comps · IQR ' + DATA.peers.globalP25.toFixed(2) + 'x–' + DATA.peers.globalP75.toFixed(2) + 'x'],
      ['Top Watchlist 7d Momentum', topMom ? '+' + topMom.change_7d.toFixed(1) + '%' : '—', 'emerald', topMom ? esc(topMom.name) + ' · Radar total ' + fmtUsd(totalImp) : ''],
    ].map((k) => '<div class="kpi-card"><div class="kpi-label">' + k[0] + '</div><div class="kpi-value ' + k[2] + '">' + k[1] + '</div><div class="kpi-sub">' + k[3] + '</div></div>').join('');
  }

  function renderCohortPills() {
    const c = DATA.cohorts;
    $('cohortPills').innerHTML = [
      ['all', 'All (' + state.radar.rows.length + ')'],
      ['watchlist', 'Watchlist (' + c.watchlist + ')'],
      ['early', 'Early (' + c.early + ')'],
      ['linked', 'Linked (' + c.linked + ')'],
    ].map((o) => '<button type="button" class="cohort-btn' + (state.cohort === o[0] ? ' active' : '') + '" data-cohort="' + o[0] + '">' + o[1] + '</button>').join('');
  }

  function populateDropdowns() {
    const catC = Object.create(null), chC = Object.create(null);
    state.radar.rows.forEach((r) => {
      catC[r.category] = (catC[r.category] || 0) + 1;
      r.chains.forEach((ch) => { chC[ch] = (chC[ch] || 0) + 1; });
    });
    const cats = Object.keys(catC).sort((a, b) => catC[b] - catC[a] || a.localeCompare(b));
    $('catSelect').innerHTML = '<option value="all">Categories (' + cats.length + ')</option>' + cats.map((c) => '<option value="' + esc(c) + '">' + esc(c) + ' (' + catC[c] + ')</option>').join('');
    const chs = Object.keys(chC).sort((a, b) => chC[b] - chC[a] || a.localeCompare(b));
    $('chainSelect').innerHTML = '<option value="all">Chains (' + chs.length + ')</option>' + chs.map((c) => '<option value="' + esc(c) + '">' + esc(c) + ' (' + chC[c] + ')</option>').join('');
  }

  function getFilteredAndSorted() {
    const q = state.search.trim().toLowerCase();
    const list = state.radar.rows.filter((r) => {
      if (state.cohort !== 'all' && r.cohort !== state.cohort) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (state.pos7d && !(typeof r.change_7d === 'number' && r.change_7d > 0)) return false;
      if (state.lowFee && !r.farm_meta.low_fee) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    const dir = state.sortDir === 'asc' ? 1 : -1, k = state.sortKey;
    list.sort((a, b) => {
      if (k === 'name') return a.name.localeCompare(b.name) * dir;
      if (k === 'tenure') return ((a.breakdown.tenure_days ?? -1) - (b.breakdown.tenure_days ?? -1)) * dir || a.rank - b.rank;
      if (k === 'change_7d') return ((a.change_7d ?? -99999) - (b.change_7d ?? -99999)) * dir || a.rank - b.rank;
      return ((a[k] || 0) - (b[k] || 0)) * dir || a.rank - b.rank;
    });
    return list;
  }

  function renderBoard() {
    const rows = getFilteredAndSorted();
    state.filteredRows = rows;
    const sumTvl = rows.reduce((a, r) => a + r.tvl_usd, 0);
    const sumImp = rows.reduce((a, r) => a + r.implied_value_usd, 0);
    const wlIn = rows.filter((r) => r.on_watchlist).length;
    const maxImp = rows.reduce((m, r) => (r.implied_value_usd > m ? r.implied_value_usd : m), 1);

    const chips = [];
    if (state.cohort !== 'all') chips.push('Cohort: ' + state.cohort);
    if (state.category !== 'all') chips.push('Category: ' + state.category);
    if (state.chain !== 'all') chips.push('Chain: ' + state.chain);
    if (state.pos7d) chips.push('7d > 0%');
    if (state.lowFee) chips.push('Low-Fee Chain');
    if (state.search.trim()) chips.push('Query: "' + state.search.trim() + '"');

    $('btnClearFilters').classList.toggle('hidden', chips.length === 0);
    $('filterSummary').innerHTML =
      '<div class="summary-metrics"><span>Showing <strong>' + rows.length + '</strong> / ' + state.radar.rows.length + ' pre-token</span><span>Watchlist: <strong>' + wlIn + '</strong></span><span>TVL: <strong>' + fmtUsd(sumTvl) + '</strong></span><span>Implied Total: <strong>' + fmtUsd(sumImp) + '</strong></span></div>' +
      '<div class="active-chips">' + (chips.length ? chips.map((c) => '<span class="pill pill-amber">' + esc(c) + '</span>').join('') : '<span class="pill pill-muted">No active filters · Click any row to inspect model &amp; farm plan</span>') + '</div>';

    document.querySelectorAll('#radarTable th.sortable').forEach((th) => th.classList.toggle('sorted', th.dataset.sort === state.sortKey));

    if (!rows.length) {
      $('boardTbody').innerHTML = '<tr><td colspan="9" style="text-align:center;padding:28px;color:var(--dim)">No pre-token protocols match the current filters.</td></tr>';
      return;
    }

    $('boardTbody').innerHTML = rows.map((r) => {
      const pct = Math.max(4, Math.round((r.implied_value_usd / maxImp) * 100));
      const chTags = r.chains.slice(0, 2).map((c) => '<span class="chain-tag' + (c !== 'Ethereum' && c !== 'Bitcoin' ? ' low' : '') + '">' + esc(c) + '</span>').join('') +
        (r.chains.length > 2 ? '<span class="chain-tag">+' + (r.chains.length - 2) + '</span>' : '');
      return '<tr class="clickable" data-slug="' + esc(r.slug) + '">' +
        '<td class="num"><span class="rank-num' + (r.rank <= 10 ? ' top' : '') + '">#' + r.rank + '</span></td>' +
        '<td><div class="proto-main"><span class="proto-name">' + esc(r.name) + '</span>' + cohortBadge(r.cohort) + '</div><div class="proto-meta"><span>' + esc(r.category) + '</span><span>·</span><span>' + esc(r.slug) + '</span></div></td>' +
        '<td><div class="chain-list">' + chTags + '</div></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtDelta(r.change_7d) + '</td>' +
        '<td class="num">' + (r.breakdown.tenure_months === null ? 'N/A' : r.breakdown.tenure_months.toFixed(1) + 'm') + '</td>' +
        '<td class="num">' + r.effective_multiple.toFixed(2) + 'x</td>' +
        '<td class="num"><div class="implied-cell"><span class="implied-val">' + fmtUsd(r.implied_value_usd) + '</span><div class="val-bar-track"><div class="val-bar-fill ' + r.cohort + '" style="width:' + pct + '%"></div></div></div></td>' +
        '<td><div class="farm-preview"><div class="farm-mini"><strong>' + esc(r.farm_meta.primary_chain) + '</strong> · ' + esc(r.farm_meta.min_capital) + '<br>5 steps · Score ' + r.priority_score + '/100</div><span class="inspect-link">Inspect →</span></div></td>' +
      '</tr>';
    }).join('');
  }

  function renderLiveCompsView() {
    const c = DATA.cohorts;
    $('compsMetaBadge').textContent = DATA.peers.peerCount + ' Live Comps · Median ' + DATA.peers.globalMedian.toFixed(3) + 'x';
    $('cohortAuditBadge').textContent = c.live + ' Live Tokens · ' + c.excluded_derivative + ' Wrapped/Staked/CEX Excluded';

    const cats = Object.keys(DATA.peers.categories).map((k) => ({ name: k, n: DATA.peers.categories[k][0], med: DATA.peers.categories[k][1] })).sort((a, b) => b.med - a.med);
    const maxM = Math.max(0.75, cats.reduce((m, x) => (x.med > m ? x.med : m), 0.5));
    const h = cats.length * 25 + 20, medX = 210 + Math.round((DATA.peers.globalMedian / maxM) * 420);
    $('peerChartWrap').innerHTML = '<svg viewBox="0 0 700 ' + h + '" width="100%" style="max-width:760px;display:block">' +
      cats.map((x, i) => {
        const y = i * 25 + 6, w = Math.max(8, Math.round((x.med / maxM) * 420));
        return '<text x="0" y="' + (y + 13) + '" fill="#cbd5e1" font-size="11.5" font-family="sans-serif">' + esc(x.name) + ' (n=' + x.n + ')</text>' +
          '<rect x="210" y="' + (y + 2) + '" width="420" height="14" rx="4" fill="#151f2e"/>' +
          '<rect x="210" y="' + (y + 2) + '" width="' + w + '" height="14" rx="4" fill="#38bdf8"/>' +
          '<text x="' + (218 + w) + '" y="' + (y + 13) + '" fill="#fbbf24" font-size="11.5" font-family="monospace">' + x.med.toFixed(3) + 'x</text>';
      }).join('') +
      '<line x1="' + medX + '" y1="0" x2="' + medX + '" y2="' + (h - 8) + '" stroke="#f59e0b" stroke-dasharray="4 3" stroke-width="1.5"/>' +
      '<text x="' + (medX + 5) + '" y="' + (h - 2) + '" fill="#f59e0b" font-size="10.5" font-family="monospace">Global Median ' + DATA.peers.globalMedian.toFixed(3) + 'x</text></svg>';

    $('liveCompsTbody').innerHTML = DATA.peers.liveTop.map((r) =>
      '<tr><td><span class="proto-name">' + esc(r[1]) + '</span> <span class="proto-meta" style="display:inline">' + esc(r[0]) + '</span></td>' +
      '<td><span class="pill pill-emerald">' + esc(r[3]) + '</span></td><td>' + esc(r[2]) + '</td>' +
      '<td class="num">' + fmtUsd(r[4]) + '</td><td class="num">' + fmtUsd(r[5]) + '</td>' +
      '<td class="num">' + r[7].toFixed(2) + 'x</td><td class="num">' + fmtDelta(r[6]) + '</td></tr>'
    ).join('');
  }

  function renderModal(slug) {
    const r = state.radar.rows.find((x) => x.slug === slug);
    if (!r) return;
    state.selectedSlug = slug;
    const b = r.breakdown;
    $('modalRank').textContent = '#' + r.rank;
    $('modalTitle').textContent = r.name;
    $('modalCohortPill').textContent = r.cohort === 'watchlist' ? 'WATCHLIST' : r.cohort === 'early' ? 'EARLY <$50M' : 'LINKED';
    $('modalCohortPill').className = 'pill ' + (r.cohort === 'watchlist' ? 'pill-amber' : r.cohort === 'early' ? 'pill-cyan' : 'pill-violet');
    const chSummary = r.chains.length > 5 ? r.chains.slice(0, 5).join(', ') + ' +' + (r.chains.length - 5) + ' more' : r.chains.join(', ');
    $('modalSub').textContent = r.category + ' · ' + r.chains.length + ' chains (' + chSummary + ') · Listed ' + (r.listed_at || 'Unreported') + (b.tenure_months !== null ? ' (' + b.tenure_months.toFixed(1) + ' mo pre-token)' : '');

    const peerNote = b.cat_peer_used
      ? 'Category median ' + b.cat_peer_median.toFixed(3) + 'x (n=' + b.cat_peer_count + ') shrunk w/ k=' + state.config.priorK
      : 'Sparse category (<3 live comps) → snapshot median ' + b.global_peer_median.toFixed(3) + 'x';

    const stepHtml = r.farm_steps.map((st) => {
      const cM = st.match(/Cost:\s*(.+?)\.\s+Time:/);
      const tM = st.match(/Time:\s*(.+)$/);
      return '<div class="step-card"><p class="step-text">' + esc(st) + '</p><div class="step-tags">' +
        (cM ? '<span class="step-tag">Cost: ' + esc(cM[1]) + '</span>' : '') +
        (tM ? '<span class="step-tag time">Time: ' + esc(tM[1].replace(/\.$/, '')) + '</span>' : '') + '</div></div>';
    }).join('');

    $('modalBody').innerHTML =
      '<div class="detail-card"><h3>Implied Launch Valuation Waterfall</h3>' +
        '<div class="val-hero"><span class="val-hero-num">' + fmtUsd(r.implied_value_usd) + '</span><span class="val-hero-mult">Eff. Multiple ' + r.effective_multiple.toFixed(3) + 'x · Farm Score ' + r.priority_score + '/100</span></div>' +
        '<div class="range-box"><div class="range-labels"><span>Bear (0.65x): <strong>' + fmtUsd(r.bear_usd) + '</strong></span><span>Base: <strong>' + fmtUsd(r.implied_value_usd) + '</strong></span><span>Bull (1.55x): <strong>' + fmtUsd(r.bull_usd) + '</strong></span></div>' +
        '<svg viewBox="0 0 360 14" width="100%" height="14"><rect x="0" y="5" width="360" height="4" rx="2" fill="#1b283b"/><rect x="42" y="4" width="276" height="6" rx="3" fill="#f59e0b" fill-opacity=".35"/><circle cx="152" cy="7" r="5" fill="#fbbf24"/></svg></div>' +
        '<table class="factor-table">' +
          '<tr><td>Snapshot TVL<span class="factor-note">DefiLlama snapshot (' + esc(DATA.as_of) + ')</span></td><td>' + fmtUsd(r.tvl_usd) + '</td></tr>' +
          '<tr><td>Empirical Peer Base<span class="factor-note">' + esc(peerNote) + '</span></td><td>× ' + b.base_multiple.toFixed(3) + 'x</td></tr>' +
          '<tr><td>TVL Scale Elasticity<span class="factor-note">(TVL / $50M)^' + state.config.scaleExp + ' clamped [0.80, 1.15]</span></td><td>× ' + b.scale_factor.toFixed(3) + 'x</td></tr>' +
          '<tr><td>7d Momentum Factor<span class="factor-note">Raw 7d Δ: ' + (r.change_7d === null ? 'Unreported (neutral)' : r.change_7d.toFixed(2) + '%') + '</span></td><td>× ' + b.growth_factor.toFixed(3) + 'x</td></tr>' +
          '<tr><td>Pre-Token Tenure<span class="factor-note">' + (b.tenure_days === null ? 'Unreported listing date' : b.tenure_days + ' days (' + b.tenure_months + ' mo) without token') + '</span></td><td>× ' + b.tenure_factor.toFixed(3) + 'x</td></tr>' +
          '<tr><td>Multi-Chain Footprint<span class="factor-note">' + r.chains.length + ' active chains</span></td><td>× ' + b.chain_factor.toFixed(3) + 'x</td></tr>' +
          '<tr><td>Cohort Structure<span class="factor-note">' + esc(r.cohort) + ' cohort adjustment</span></td><td>× ' + b.cohort_factor.toFixed(3) + 'x</td></tr>' +
        '</table>' +
        '<div class="raw-audit"><span>slug: ' + esc(r.slug) + '</span><span>gecko_id / symbol: null / null</span><span>tvl_usd: $' + r.tvl_usd.toLocaleString('en-US') + '</span><span>listed_at: ' + esc(r.listed_at || 'null') + '</span></div>' +
      '</div>' +
      '<div class="detail-card"><h3>Concrete Farm Playbook (5 Steps · Cost &amp; Time)</h3>' +
        '<div class="farm-meta-grid">' +
          '<div class="farm-meta-item"><span>Execution Chain</span><strong>' + esc(r.farm_meta.primary_chain) + (r.farm_meta.low_fee ? ' (Low Fee)' : ' (L1 High Fee)') + '</strong></div>' +
          '<div class="farm-meta-item"><span>Min Capital</span><strong>' + esc(r.farm_meta.min_capital) + '</strong></div>' +
          '<div class="farm-meta-item"><span>Est. Gas Budget</span><strong>' + esc(r.farm_meta.gas_estimate) + '</strong></div>' +
          '<div class="farm-meta-item"><span>Target Horizon</span><strong>' + esc(r.farm_meta.horizon) + '</strong></div>' +
        '</div><div class="step-list">' + stepHtml + '</div></div>';
    $('detailModal').classList.remove('hidden');
  }

  function recompute() {
    state.radar = ENGINE.buildRadarFromCompact(DATA, state.config);
    verifyParity();
    $('snapshotStamp').textContent = 'As of ' + DATA.as_of + ' · ' + DATA.cohorts.total + ' Protocols';
    $('tabPreToken').textContent = 'Pre-Token Radar (' + state.radar.rows.length + ')';
    $('tabLiveComps').textContent = 'Live-Token Comps (' + DATA.peers.peerCount + ')';
    $('footerSource').textContent = 'Source: ' + DATA.source + ' · Watchlist floor ' + fmtUsd(DATA.floor_usd);
    renderKpis();
    renderCohortPills();
    renderBoard();
    if (state.selectedSlug) renderModal(state.selectedSlug);
  }

  function stepModal(delta) {
    if (!state.selectedSlug || !state.filteredRows.length) return;
    const i = state.filteredRows.findIndex((r) => r.slug === state.selectedSlug);
    if (i >= 0) renderModal(state.filteredRows[(i + delta + state.filteredRows.length) % state.filteredRows.length].slug);
  }

  function bindEvents() {
    $('tabPreToken').onclick = () => { $('tabPreToken').classList.add('active'); $('tabLiveComps').classList.remove('active'); $('viewPreToken').classList.remove('hidden'); $('viewLiveComps').classList.add('hidden'); };
    $('tabLiveComps').onclick = () => { $('tabLiveComps').classList.add('active'); $('tabPreToken').classList.remove('active'); $('viewLiveComps').classList.remove('hidden'); $('viewPreToken').classList.add('hidden'); };
    $('toggleSandboxBtn').onclick = () => { const hid = $('sandboxPanel').classList.toggle('hidden'); $('toggleSandboxBtn').classList.toggle('active', !hid); };

    const onSlider = () => {
      state.config.priorK = Number($('slPriorK').value);
      state.config.growthWeight = Number($('slGrowthW').value);
      state.config.tenureMaxBoost = Number($('slTenureB').value);
      state.config.linkedDiscount = Number($('slLinkedD').value);
      $('valPriorK').textContent = String(state.config.priorK);
      $('valGrowthW').textContent = state.config.growthWeight.toFixed(2);
      $('valTenureB').textContent = state.config.tenureMaxBoost.toFixed(2);
      $('valLinkedD').textContent = state.config.linkedDiscount.toFixed(2) + 'x';
      recompute();
    };
    ['slPriorK', 'slGrowthW', 'slTenureB', 'slLinkedD'].forEach((id) => $(id).addEventListener('input', onSlider));
    $('resetSandboxBtn').onclick = () => {
      const d = ENGINE.DEFAULT_CONFIG;
      $('slPriorK').value = d.priorK; $('slGrowthW').value = d.growthWeight; $('slTenureB').value = d.tenureMaxBoost; $('slLinkedD').value = d.linkedDiscount;
      onSlider();
    };

    $('searchInput').oninput = () => { state.search = $('searchInput').value; renderBoard(); };
    $('cohortPills').onclick = (e) => { const b = e.target.closest('.cohort-btn'); if (b) { state.cohort = b.dataset.cohort; renderCohortPills(); renderBoard(); } };
    $('catSelect').onchange = () => { state.category = $('catSelect').value; renderBoard(); };
    $('chainSelect').onchange = () => { state.chain = $('chainSelect').value; renderBoard(); };
    $('sortSelect').onchange = () => { const p = $('sortSelect').value.split(':'); state.sortKey = p[0]; state.sortDir = p[1]; renderBoard(); };
    $('btnPos7d').onclick = () => { state.pos7d = !state.pos7d; $('btnPos7d').classList.toggle('active', state.pos7d); renderBoard(); };
    $('btnLowFee').onclick = () => { state.lowFee = !state.lowFee; $('btnLowFee').classList.toggle('active', state.lowFee); renderBoard(); };
    $('btnClearFilters').onclick = () => {
      state.cohort = 'all'; state.search = ''; state.category = 'all'; state.chain = 'all'; state.pos7d = false; state.lowFee = false;
      $('searchInput').value = ''; $('catSelect').value = 'all'; $('chainSelect').value = 'all';
      $('btnPos7d').classList.remove('active'); $('btnLowFee').classList.remove('active');
      renderCohortPills(); renderBoard();
    };
    document.querySelectorAll('#radarTable th.sortable').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.sort;
        state.sortDir = state.sortKey === k ? (state.sortDir === 'asc' ? 'desc' : 'asc') : (k === 'rank' || k === 'name' ? 'asc' : 'desc');
        state.sortKey = k; renderBoard();
      };
    });
    $('boardTbody').onclick = (e) => { const tr = e.target.closest('tr[data-slug]'); if (tr) renderModal(tr.dataset.slug); };
    $('btnCloseModal').onclick = () => { state.selectedSlug = null; $('detailModal').classList.add('hidden'); };
    $('detailModal').onclick = (e) => { if (e.target === $('detailModal')) { state.selectedSlug = null; $('detailModal').classList.add('hidden'); } };
    $('btnPrevProto').onclick = () => stepModal(-1);
    $('btnNextProto').onclick = () => stepModal(1);
    document.addEventListener('keydown', (e) => {
      if ($('detailModal').classList.contains('hidden')) return;
      if (e.key === 'Escape') { state.selectedSlug = null; $('detailModal').classList.add('hidden'); }
      if (e.key === 'ArrowLeft') stepModal(-1);
      if (e.key === 'ArrowRight') stepModal(1);
    });
  }

  function applyQueryState() {
    const p = new URLSearchParams(window.location.search);
    if (p.get('tab') === 'live') $('tabLiveComps').click();
    if (p.get('sandbox') === '1') $('toggleSandboxBtn').click();
    if (p.get('cohort')) { state.cohort = p.get('cohort'); renderCohortPills(); }
    if (p.get('category')) { state.category = p.get('category'); $('catSelect').value = state.category; }
    if (p.get('chain')) { state.chain = p.get('chain'); $('chainSelect').value = state.chain; }
    if (p.get('pos7d') === '1') { state.pos7d = true; $('btnPos7d').classList.add('active'); }
    if (p.get('lowfee') === '1') { state.lowFee = true; $('btnLowFee').classList.add('active'); }
    if (p.get('sort')) { const s = p.get('sort').split(':'); state.sortKey = s[0]; state.sortDir = s[1] || 'desc'; $('sortSelect').value = state.sortKey + ':' + state.sortDir; }
    renderBoard();
    if (p.get('detail')) renderModal(p.get('detail'));
  }

  window.__SIGNAL_RADAR_TEST__ = () => ({ rows: state.radar.rows, filtered: state.filteredRows, parityText: $('parityBadge').textContent });

  bindEvents();
  recompute();
  populateDropdowns();
  renderLiveCompsView();
  applyQueryState();
})();
