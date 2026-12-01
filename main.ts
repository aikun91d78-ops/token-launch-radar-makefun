import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCompactDashboardData, formatDashboardDataScript, runRadarModel, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const TEXT_MAX_BYTES = 65536;

function parseArgs(argv: string[]): { inputPath: string; outputDir: string } {
  const defaultInputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  let inputPath = process.env.MAKEFUN_INPUT_PATH ?? join(defaultInputDir, 'snapshot.json');
  let outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--input' && argv[i + 1]) {
      inputPath = argv[++i]!;
    } else if (arg.startsWith('--input=')) {
      inputPath = arg.slice('--input='.length);
    } else if (arg === '--output' && argv[i + 1]) {
      outputDir = argv[++i]!;
    } else if (arg.startsWith('--output=')) {
      outputDir = arg.slice('--output='.length);
    }
  }
  return { inputPath: resolve(inputPath), outputDir: resolve(outputDir) };
}

function ensureOutputRoot(dir: string): void {
  // Never chmod /output itself (it is a root-owned mount point in the grader sandbox)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o755 });
}

function ensureSubdir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  chmodSync(dir, 0o755);
}

function writePublicFile(path: string, content: string | Uint8Array): void {
  writeFileSync(path, content, { mode: 0o644 });
  chmodSync(path, 0o644);
}

function copyTreeDeterministic(srcDir: string, dstDir: string, skipNames: Set<string> = new Set()): void {
  ensureSubdir(dstDir);
  const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    if (entry.name.startsWith('.') || skipNames.has(entry.name)) continue;
    const srcPath = join(srcDir, entry.name);
    const dstPath = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyTreeDeterministic(srcPath, dstPath);
    } else if (entry.isFile()) {
      // Read and write fresh bytes so files copied from read-only /bot (0444) land mode 0644
      writePublicFile(dstPath, readFileSync(srcPath));
    }
  }
}

function main(): void {
  process.umask(0o022);
  const { inputPath, outputDir } = parseArgs(process.argv.slice(2));

  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
  const radar = runRadarModel(snapshot);
  const compactData = buildCompactDashboardData(snapshot, radar);
  const dataScript = formatDashboardDataScript(compactData);

  ensureOutputRoot(outputDir);

  // 1. Write /output/board.json deterministically
  const boardDoc = {
    schema: 'signal-radar/board/v1',
    as_of: radar.meta.as_of,
    source: radar.meta.source,
    floor_usd: radar.meta.floor_usd,
    cohorts: radar.meta.cohorts,
    peer_calibration: {
      peer_count: radar.peers.peerCount,
      global_median_mcap_tvl: radar.peers.globalMedian,
      global_p25_mcap_tvl: radar.peers.globalP25,
      global_p75_mcap_tvl: radar.peers.globalP75,
    },
    model_config: radar.meta.config,
    disclaimer: radar.meta.disclaimer,
    rows: radar.rows,
  };
  writePublicFile(join(outputDir, 'board.json'), `${JSON.stringify(boardDoc, null, 2)}\n`);

  // 2. Copy static dashboard/ and write deterministic z-data.js inside /output/dashboard/
  const srcDashboard = join(ROOT_DIR, 'dashboard');
  const outDashboard = join(outputDir, 'dashboard');
  copyTreeDeterministic(srcDashboard, outDashboard, new Set(['z-data.js']));
  writePublicFile(join(outDashboard, 'z-data.js'), dataScript);

  // 3. Copy screenshots/ if present
  const srcScreenshots = join(ROOT_DIR, 'screenshots');
  const outScreenshots = join(outputDir, 'screenshots');
  if (existsSync(srcScreenshots)) {
    copyTreeDeterministic(srcScreenshots, outScreenshots);
  }

  // 4. Write /output/dossier.json when screenshots exist (required in sandbox runs)
  const hasShots =
    existsSync(outScreenshots) &&
    readdirSync(outScreenshots).some((name) => !name.startsWith('.') && /\.(png|jpe?g)$/i.test(name));
  if (hasShots) {
    const dossierBytes = buildDossier(outputDir, { text_max_bytes: TEXT_MAX_BYTES });
    writePublicFile(join(outputDir, 'dossier.json'), dossierBytes);
  }
}

main();
