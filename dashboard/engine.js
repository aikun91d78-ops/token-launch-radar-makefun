// SIGNAL Token Launch Radar — Deterministic Valuation & Farm-Plan Engine
// Single source of truth for Node 22 (main.ts) and the offline dashboard UI.
(function (root) {
  'use strict';

  const EXCLUDED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const VER_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  const WRAP_RE = /\b(wrapped|staked|staking)\b/i;
  const CEX_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const HIGH_FEE = new Set(['Ethereum', 'Bitcoin']);

  const DEFAULT_CONFIG = { priorK: 6, scaleExp: -0.06, growthWeight: 0.30, tenureMaxBoost: 0.40, chainCap: 0.15, linkedDiscount: 0.70 };

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  function parseUtcDay(ymd) {
    if (typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
    const p = ymd.split('-').map(Number);
    return Math.floor(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
  }

  function daysBetween(listedAt, asOf) {
    const a = parseUtcDay(listedAt), b = parseUtcDay(asOf);
    return a === null || b === null ? null : Math.max(0, b - a);
  }

  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    const pos = clamp(q, 0, 1) * (sorted.length - 1), lo = Math.floor(pos), hi = Math.ceil(pos);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function fmtCompactUsd(n) {
    if (!Number.isFinite(n)) return '$0';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }

  // Calibrate empirical Mcap/TVL multiples from live-token peers in snapshot.json
  function calibratePeers(protocols) {
    const live = [], byCat = Object.create(null);
    for (let i = 0; i < protocols.length; i++) {
      const p = protocols[i];
      if ((p.gecko_id === null && p.symbol === null) || typeof p.mcap_usd !== 'number' || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
      const ratio = p.mcap_usd / p.tvl_usd, cat = p.category || 'Uncategorized';
      live.push({ slug: p.slug, name: p.name, category: cat, symbol: p.symbol || p.gecko_id || 'LIVE', tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, ratio: Number(ratio.toFixed(4)) });
      (byCat[cat] || (byCat[cat] = [])).push(clamp(ratio, 0.04, 0.85));
    }
    const allW = live.map((x) => clamp(x.ratio, 0.04, 0.85)).sort((a, b) => a - b);
    const globalMedian = allW.length ? clamp(quantile(allW, 0.5), 0.08, 0.65) : 0.21;
    const categories = Object.create(null);
    Object.keys(byCat).sort(byCode).forEach((c) => {
      const arr = byCat[c].slice().sort((a, b) => a - b);
      categories[c] = [arr.length, Number(quantile(arr, 0.5).toFixed(4))];
    });
    live.sort((a, b) => b.mcap_usd - a.mcap_usd || b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));
    return {
      peerCount: live.length,
      globalMedian: Number(globalMedian.toFixed(4)),
      globalP25: Number((allW.length ? quantile(allW, 0.25) : 0.06).toFixed(4)),
      globalP75: Number((allW.length ? quantile(allW, 0.75) : 0.55).toFixed(4)),
      categories,
      liveComps: live,
    };
  }

  // Separate pre-token cohorts from live tokens and wrapped/staked/bridge/CEX derivatives
  function classifyProtocol(p, watchlistSet, floorUsd) {
    if (watchlistSet.has(p.slug)) return 'watchlist';
    if (p.gecko_id !== null || p.symbol !== null) return 'live';
    if (EXCLUDED_CATS.has(p.category || '') || VER_RE.test(p.name) || WRAP_RE.test(p.name) || CEX_RE.test(p.name)) return 'excluded_derivative';
    return p.tvl_usd < floorUsd ? 'early' : 'linked';
  }

  // Compute implied launch value and factor decomposition strictly from snapshot fields
  function evaluateProtocol(p, cohort, peers, asOf, userConfig) {
    const cfg = Object.assign({}, DEFAULT_CONFIG, userConfig || {});
    const stat = peers.categories[p.category || 'Uncategorized'] || null;
    const catN = stat ? stat[0] : 0, catMed = stat ? stat[1] : null;
    const effN = catN >= 3 ? catN : 0;
    const baseMult = clamp(effN > 0 ? (effN * catMed + cfg.priorK * peers.globalMedian) / (effN + cfg.priorK) : peers.globalMedian, 0.10, 0.55);

    const scaleF = clamp(Math.pow(Math.max(1, p.tvl_usd) / 5e7, cfg.scaleExp), 0.80, 1.15);
    const c7d = p.change_7d === null || !Number.isFinite(p.change_7d) ? null : clamp(p.change_7d, -60, 150);
    const growthF = c7d === null ? 1.0 : 1.0 + cfg.growthWeight * Math.tanh(c7d / 35);
    const tenDays = daysBetween(p.listed_at, asOf);
    const tenMo = tenDays === null ? null : tenDays / 30.4375;
    const tenureF = tenMo === null ? 0.85 : 0.76 + cfg.tenureMaxBoost * (1 - Math.exp(-tenMo / 10));
    const chCount = Array.isArray(p.chains) ? p.chains.length : 0;
    const chainF = 1.0 + Math.min(cfg.chainCap, 0.045 * Math.log(Math.max(1, chCount)));
    const cohortF = cohort === 'watchlist' ? 1.0 : cohort === 'early' ? 0.95 : cfg.linkedDiscount;

    const effMult = baseMult * scaleF * growthF * tenureF * chainF * cohortF;
    const implied = clamp(Math.round(p.tvl_usd * effMult), 1, 1e14);

    const score = Math.round(clamp(
      clamp((Math.log10(Math.max(5e6, p.tvl_usd)) - 6.7) / 2.8, 0, 1) * 38 +
      (c7d === null ? 10 : clamp((c7d + 25) / 70, 0, 1) * 24) +
      (tenMo === null ? 8 : clamp(tenMo / 18, 0, 1) * 18) +
      clamp(Math.log2(Math.max(1, chCount) + 1) / 4, 0, 1) * 12 +
      ((p.chains || []).some((c) => !HIGH_FEE.has(c)) ? 8 : 3),
      1, 99
    ));

    return {
      implied_value_usd: implied,
      bear_usd: Math.max(1, Math.round(implied * 0.65)),
      bull_usd: Math.max(1, Math.round(implied * 1.55)),
      effective_multiple: Number(effMult.toFixed(4)),
      priority_score: score,
      breakdown: {
        base_multiple: Number(baseMult.toFixed(4)),
        cat_peer_count: catN,
        cat_peer_used: effN > 0,
        cat_peer_median: catMed,
        global_peer_median: peers.globalMedian,
        scale_factor: Number(scaleF.toFixed(4)),
        growth_factor: Number(growthF.toFixed(4)),
        clamped_7d: c7d === null ? null : Number(c7d.toFixed(2)),
        tenure_days: tenDays,
        tenure_months: tenMo === null ? null : Number(tenMo.toFixed(1)),
        tenure_factor: Number(tenureF.toFixed(4)),
        chain_factor: Number(chainF.toFixed(4)),
        cohort_factor: Number(cohortF.toFixed(4)),
      },
    };
  }

  const PROFILES = {
    curator: ['Allocate stablecoins or LST collateral into a flagship curated vault with deep liquidity', 'Hold vault shares continuously and rebalance once monthly across active curated markets', '0.1%-0.4% spread + 5%-15% performance fee on yield', 'Smart-contract and borrower utilization risk; confirm vault cap and redemption queue'],
    dex: ['Route organic spot swaps across 3+ liquid pairs and supply correlated/stable LP in a top pool', 'Log bi-weekly swaps across distinct weeks and keep LP active instead of single-day churning', '0.05%-0.30% swap fee + impermanent loss risk', 'Impermanent loss and active-range drift; stick to correlated pairs'],
    lending: ['Supply liquid collateral and borrow conservatively at 25%-35% LTV', 'Repay and redraw a small borrow tranche every 3-4 weeks to establish sustained history', '1%-4% annualized net borrow spread + tx gas', 'Liquidation risk during drawdowns; keep health factor strictly above 2.0'],
    yield: ['Deposit into a core yield-bearing vault, PT/YT maturity pool, or auto-compounding strategy', 'Hold across two reward epochs, roll matured positions once, and harvest monthly', '0.10%-0.35% mint/swap slippage + 4%-10% fee on yield', 'Layered contract exposure and yield compression on early exit'],
    rwa: ['Complete onboarding if required and subscribe into a tokenized Treasury, credit, or CeDeFi pool', 'Hold receipt tokens across monthly accrual checkpoints and verify native redemption rules', '0.10%-0.50% mint/redeem spread; KYC may take 1-3 business days', 'Off-chain issuer custody, jurisdiction rules, and T+1 to T+7 redemption windows'],
    derivs: ['Deposit margin collateral and run delta-neutral or <=2x hedged positions plus modest vault LP', 'Generate steady weekly maker/taker volume across 60+ days without wash-trading spikes', '0.03%-0.08% fee/side + funding drift (~0.3%-0.8% over 60d)', 'Liquidation, negative funding, and 7-14 day vault unstaking cooldowns'],
    cdp: ['Lock liquid collateral at 200%+ ratio to mint the native stablecoin and stake in the stability pool', 'Keep minted stablecoins deployed across 60+ days and check 1:1 peg redemption depth', '0.20%-0.50% mint fee + 2%-5% annualized stability fee', 'Collateral liquidation and secondary-market stablecoin depeg risk'],
    staking: ['Delegate native assets or wrap/bridge BTC into an audited staking, restaking, or collateral vault', 'Keep stake committed across consecutive validator epochs and claim/restake monthly', '0.05%-0.30% mint/bridge cost + 5%-10% validator commission', 'Operator slashing exposure and 3-14 day unbonding queues on exit'],
    network: ['Bridge native gas funds or route real settlement/card/prediction activity through core apps', 'Run 2-4 weekly organic transactions across 3+ native contracts or markets over 60-90 days', '$5-$25 total bridge, routing, or spread friction over 60-90d', 'Bridge custody, routing lockup, or binary market outcome risk'],
  };

  function archetypeOf(cat) {
    if (cat === 'Risk Curators' || cat === 'Onchain Capital Allocator') return PROFILES.curator;
    if (cat === 'Dexs' || cat === 'Liquidity Manager' || cat === 'Indexes') return PROFILES.dex;
    if (cat === 'Lending' || cat === 'Uncollateralized Lending' || cat === 'Leveraged Farming') return PROFILES.lending;
    if (cat === 'Yield' || cat === 'Yield Aggregator' || cat === 'Farm' || cat === 'Governance Incentives') return PROFILES.yield;
    if (cat === 'RWA' || cat === 'CeDeFi' || cat === 'Insurance') return PROFILES.rwa;
    if (cat === 'Derivatives' || cat === 'Basis Trading' || cat === 'Interest Rate Derivatives') return PROFILES.derivs;
    if (cat === 'CDP' || cat === 'Dual-Token Stablecoin' || cat === 'Stablecoin Wrapper') return PROFILES.cdp;
    if (cat === 'Staking Pool' || cat === 'Restaking' || cat === 'Collateral Markets' || cat === 'Anchor BTC' || cat === 'Decentralized BTC') return PROFILES.staking;
    return PROFILES.network;
  }

  // Generate 5 concrete, chain-aware farm steps with explicit Cost and Time
  function buildFarmPlan(p, cohort, ev) {
    const list = Array.isArray(p.chains) && p.chains.length ? p.chains : ['Ethereum'];
    const low = list.filter((c) => !HIGH_FEE.has(c));
    const pri = low.length ? low[0] : list[0];
    const sec = list.find((c) => c !== pri) || null;
    const isLow = !HIGH_FEE.has(pri);
    const cat = p.category || 'DeFi';
    const [dep, act, costDetail, risk] = archetypeOf(cat);
    const minCap = isLow ? (p.tvl_usd >= 2.5e8 ? '$500-$1,500' : '$250-$750') : (p.tvl_usd >= 2.5e8 ? '$2,000-$5,000' : '$1,000-$2,500');
    const gasEst = isLow ? '$0.05-$0.50/tx (~$2-$8 total)' : '$6-$20/tx (~$30-$90 total on ' + pri + ')';
    const horizon = ev.breakdown.tenure_months !== null && ev.breakdown.tenure_months >= 12 ? '60-90 days (mature pre-token run)' : '90-120 days (early pre-token phase)';
    const note = cohort === 'linked'
      ? 'Flagged Linked/Non-Watchlist (likely parent-linked): confirm standalone vs parent-token eligibility first.'
      : 'DefiLlama records no token (not proof): treat potential launch rewards as upside on organic utility.';

    const farm_steps = [
      '1. Setup & contract check on ' + pri + ': Verify ' + p.name + ' (' + cat + ', ' + fmtCompactUsd(p.tvl_usd) + ' TVL) audits and withdrawal terms; fund a dedicated wallet on ' + pri + '. Cost: $0 research + ' + (isLow ? '$1-$5 bridge/gas' : '$8-$20 L1 gas') + '. Time: 20-30 min.',
      '2. Core ' + cat + ' entry on ' + pri + ': ' + dep + ' with ' + minCap + ' (' + costDetail + '). Cost: ' + minCap + ' capital + ' + gasEst + '. Time: 15-20 min.',
      '3. Recurring cadence: ' + act + ' across ' + horizon + ' to span multiple potential snapshots. Cost: ' + (isLow ? '$1-$4/mo gas' : '$15-$40/mo gas') + ' + opportunity cost. Time: 10-15 min every 2-4 weeks.',
      sec
        ? '4. Cross-chain footprint (' + list.length + ' chains): Route 20%-30% of the ' + p.name + ' allocation onto ' + sec + ' for multi-chain depth. Cost: ' + (HIGH_FEE.has(sec) ? '$10-$25 bridge/gas' : '$1-$6 bridge/gas') + '. Time: 15-20 min once.'
        : '4. Feature breadth on ' + pri + ': Allocate 20%-30% into a second pool or module inside ' + p.name + ' to avoid single-action patterns. Cost: ' + (isLow ? '$0.20-$2 gas' : '$8-$20 gas') + '. Time: 15 min once.',
      '5. Risk controls & exit test: ' + risk + '. ' + note + ' Test a 10% withdrawal early. Cost: ' + (isLow ? '$0.10-$1 exit gas' : '$8-$20 exit gas') + '. Time: 10 min + cooldown if any.',
    ];

    return { farm_steps, farm_meta: { primary_chain: pri, secondary_chain: sec, low_fee: isLow, min_capital: minCap, gas_estimate: gasEst, horizon, risk_note: risk } };
  }

  function rankRows(rows) {
    rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || byCode(a.slug, b.slug));
    for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
    return rows;
  }

  function makeRow(p, cohort, peers, asOf, cfg) {
    const ev = evaluateProtocol(p, cohort, peers, asOf, cfg);
    const fm = buildFarmPlan(p, cohort, ev);
    return {
      slug: p.slug, name: p.name, category: p.category || 'Uncategorized', chains: p.chains.slice(),
      tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at, cohort, on_watchlist: cohort === 'watchlist',
      token_status: 'Records no token', rank: 0, implied_value_usd: ev.implied_value_usd, bear_usd: ev.bear_usd,
      bull_usd: ev.bull_usd, effective_multiple: ev.effective_multiple, priority_score: ev.priority_score,
      breakdown: ev.breakdown, farm_meta: fm.farm_meta, farm_steps: fm.farm_steps,
    };
  }

  function buildRadar(snapshot, userConfig) {
    const protocols = snapshot.protocols || [], wlSet = new Set(snapshot.watchlist || []);
    const floorUsd = typeof snapshot.floor_usd === 'number' ? snapshot.floor_usd : 5e7;
    const asOf = snapshot.as_of || '2026-11-14', peers = calibratePeers(protocols);
    const cohorts = { total: protocols.length, watchlist: 0, early: 0, linked: 0, live: 0, excluded_derivative: 0 };
    const rows = [];
    for (let i = 0; i < protocols.length; i++) {
      const p = protocols[i], cohort = classifyProtocol(p, wlSet, floorUsd);
      cohorts[cohort] += 1;
      if (cohort !== 'live' && cohort !== 'excluded_derivative') rows.push(makeRow(p, cohort, peers, asOf, userConfig));
    }
    return {
      meta: { as_of: asOf, source: snapshot.source || '', floor_usd: floorUsd, cohorts, config: Object.assign({}, DEFAULT_CONFIG, userConfig || {}), disclaimer: 'Implied values are peer-calibrated model estimates from snapshot figures, not token prices or launch predictions. "Records no token" reflects DefiLlama data, not proof.' },
      peers, rows: rankRows(rows),
    };
  }

  function buildRadarFromCompact(compact, userConfig) {
    const wlSet = new Set(compact.wl || []), chDict = compact.chains || [], catDict = compact.cats || [];
    const rows = compact.pre.map((t) => {
      const p = { slug: t[0], name: t[1], category: t[2] === null ? null : catDict[t[2]], chains: t[3].map((i) => chDict[i]), tvl_usd: t[4], change_7d: t[5], listed_at: t[6], mcap_usd: null, gecko_id: null, symbol: null };
      return makeRow(p, classifyProtocol(p, wlSet, compact.floor_usd), compact.peers, compact.as_of, userConfig);
    });
    return {
      meta: { as_of: compact.as_of, source: compact.source, floor_usd: compact.floor_usd, cohorts: compact.cohorts, config: Object.assign({}, DEFAULT_CONFIG, userConfig || {}), disclaimer: 'Implied values are peer-calibrated model estimates from snapshot figures, not token prices or launch predictions. "Records no token" reflects DefiLlama data, not proof.' },
      peers: compact.peers, rows: rankRows(rows),
    };
  }

  const api = { DEFAULT_CONFIG, calibratePeers, classifyProtocol, evaluateProtocol, buildFarmPlan, buildRadar, buildRadarFromCompact, fmtCompactUsd };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.SignalRadarEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
