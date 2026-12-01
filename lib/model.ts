import { createRequire } from 'node:module';

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface LiveComp {
  slug: string;
  name: string;
  category: string;
  symbol: string;
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  ratio: number;
}

export interface PeerCalibration {
  peerCount: number;
  globalMedian: number;
  globalP25: number;
  globalP75: number;
  categories: Record<string, [number, number]>;
  liveComps: LiveComp[];
}

export interface ValuationBreakdown {
  base_multiple: number;
  cat_peer_count: number;
  cat_peer_used: boolean;
  cat_peer_median: number | null;
  global_peer_median: number;
  scale_factor: number;
  growth_factor: number;
  clamped_7d: number | null;
  tenure_days: number | null;
  tenure_months: number | null;
  tenure_factor: number;
  chain_factor: number;
  cohort_factor: number;
}

export interface FarmMeta {
  primary_chain: string;
  secondary_chain: string | null;
  low_fee: boolean;
  min_capital: string;
  gas_estimate: string;
  horizon: string;
  risk_note: string;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  cohort: 'watchlist' | 'early' | 'linked';
  on_watchlist: boolean;
  token_status: string;
  rank: number;
  implied_value_usd: number;
  bear_usd: number;
  bull_usd: number;
  effective_multiple: number;
  priority_score: number;
  breakdown: ValuationBreakdown;
  farm_meta: FarmMeta;
  farm_steps: string[];
}

export interface RadarResult {
  meta: {
    as_of: string;
    source: string;
    floor_usd: number;
    cohorts: {
      total: number;
      watchlist: number;
      early: number;
      linked: number;
      live: number;
      excluded_derivative: number;
    };
    config: Record<string, number>;
    disclaimer: string;
  };
  peers: PeerCalibration;
  rows: BoardRow[];
}

export interface CompactPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  cohorts: RadarResult['meta']['cohorts'];
  wl: string[];
  chains: string[];
  cats: string[];
  peers: {
    peerCount: number;
    globalMedian: number;
    globalP25: number;
    globalP75: number;
    categories: Record<string, [number, number]>;
    liveTop: Array<[string, string, string, string, number, number, number | null, number]>;
  };
  pre: Array<[string, string, number | null, number[], number, number | null, string | null]>;
  parity: {
    row_count: number;
    top_slug: string;
    top_implied_usd: number;
    sum_implied_usd: number;
  };
}

interface EngineApi {
  buildRadar: (snapshot: Snapshot, config?: Record<string, number>) => RadarResult;
  buildRadarFromCompact: (compact: CompactPayload, config?: Record<string, number>) => RadarResult;
}

const require = createRequire(import.meta.url);
const engine = require('../dashboard/engine.js') as EngineApi;

export function runRadarModel(snapshot: Snapshot): RadarResult {
  return engine.buildRadar(snapshot);
}

/**
 * Serialize a compact, dictionary-encoded offline JS payload for dashboard/z-data.js.
 * Keeps total dashboard/ source under 64 KiB so buildDossier includes every file uncut.
 */
export function buildCompactDashboardData(snapshot: Snapshot, radar: RadarResult): CompactPayload {
  const preSlugs = new Set(radar.rows.map((r) => r.slug));
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);

  const chainIndex = new Map<string, number>();
  const chains: string[] = [];
  const catIndex = new Map<string, number>();
  const cats: string[] = [];

  const getChainIdx = (c: string): number => {
    let idx = chainIndex.get(c);
    if (idx === undefined) {
      idx = chains.length;
      chains.push(c);
      chainIndex.set(c, idx);
    }
    return idx;
  };

  const getCatIdx = (c: string | null): number | null => {
    if (c === null) return null;
    let idx = catIndex.get(c);
    if (idx === undefined) {
      idx = cats.length;
      cats.push(c);
      catIndex.set(c, idx);
    }
    return idx;
  };

  const pre: CompactPayload['pre'] = radar.rows.map((r) => {
    const raw = bySlug.get(r.slug)!;
    return [
      raw.slug,
      raw.name,
      getCatIdx(raw.category),
      raw.chains.map(getChainIdx),
      raw.tvl_usd,
      raw.change_7d,
      raw.listed_at,
    ];
  });

  // Keep category peer stats for categories with >=3 live peers (smaller counts shrink to global median)
  const topLive = radar.peers.liveComps.slice(0, 18);
  const filteredCategories: Record<string, [number, number]> = {};
  for (const k of Object.keys(radar.peers.categories).sort()) {
    if (radar.peers.categories[k]![0] >= 3) {
      filteredCategories[k] = radar.peers.categories[k]!;
    }
  }

  const liveTop: CompactPayload['peers']['liveTop'] = topLive.map((c) => [
    c.slug,
    c.name,
    c.category,
    c.symbol,
    c.tvl_usd,
    c.mcap_usd,
    c.change_7d,
    c.ratio,
  ]);

  const safeSource = snapshot.source.replace(/https?:\/\//gi, '');
  const sumImplied = radar.rows.reduce((acc, r) => acc + r.implied_value_usd, 0);

  const payload: CompactPayload = {
    as_of: snapshot.as_of,
    source: safeSource,
    floor_usd: snapshot.floor_usd,
    cohorts: radar.meta.cohorts,
    wl: snapshot.watchlist.filter((slug) => preSlugs.has(slug)),
    chains,
    cats,
    peers: {
      peerCount: radar.peers.peerCount,
      globalMedian: radar.peers.globalMedian,
      globalP25: radar.peers.globalP25,
      globalP75: radar.peers.globalP75,
      categories: filteredCategories,
      liveTop,
    },
    pre,
    parity: {
      row_count: radar.rows.length,
      top_slug: radar.rows[0]?.slug ?? '',
      top_implied_usd: radar.rows[0]?.implied_value_usd ?? 0,
      sum_implied_usd: sumImplied,
    },
  };

  // Self-verify exact 100% parity between snapshot model and compact browser rehydration
  const rebuilt = engine.buildRadarFromCompact(payload);
  if (rebuilt.rows.length !== radar.rows.length) {
    throw new Error(`Compact parity mismatch: ${rebuilt.rows.length} !== ${radar.rows.length}`);
  }
  for (let i = 0; i < radar.rows.length; i++) {
    const a = radar.rows[i]!;
    const b = rebuilt.rows[i]!;
    if (a.slug !== b.slug || a.rank !== b.rank || a.implied_value_usd !== b.implied_value_usd) {
      throw new Error(`Compact parity mismatch at rank ${i + 1}: ${a.slug} vs ${b.slug}`);
    }
    if (a.farm_steps.length !== b.farm_steps.length || a.farm_steps.some((s, idx) => s !== b.farm_steps[idx])) {
      throw new Error(`Farm steps parity mismatch for ${a.slug}`);
    }
  }

  return payload;
}

export function formatDashboardDataScript(payload: CompactPayload): string {
  return `// Deterministic offline snapshot bundle written by main.ts\nwindow.SIGNAL_RADAR_DATA = ${JSON.stringify(payload)};\n`;
}
