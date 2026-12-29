// A head start on finding an app's screens: what a quick automatic scan already knows (ways in, routes, components,
// folders), so the agent spends its reading on the screens and not on finding where they are.
import { initTreeSitter, scanRepoFacts, type RepoScan } from '@illuminate/facts';

const MAX_LINES = 40;
/** Components are worth a longer list: they are the screens. In a bigger app a cut-off list would name the wrong ones. */
const MAX_COMPONENT_FILES = 150;
/** Tests, fixtures and mocks: their pages and routes aren't the app's. */
const TEST_FILE = /(^|\/)(test|tests|__tests__|__mocks__|e2e|fixtures?)\/|\.(test|spec|stories)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]*\.py$/;
const section = (title: string, lines: string[], max = MAX_LINES) =>
  lines.length ? [`${title}:`, ...lines.slice(0, max), ...(lines.length > max ? [`  …and ${lines.length - max} more`] : []), ''] : [];

export async function headStart(root: string): Promise<string> {
  await initTreeSitter();
  let scan: RepoScan;
  try {
    scan = scanRepoFacts(root);
  } catch {
    return '(The automatic scan could not read this repo; explore it directly.)';
  }
  const facts = Object.values(scan.fileFacts).filter((f) => !TEST_FILE.test(f.path)).sort((a, b) => a.path.localeCompare(b.path));
  const entries = facts.flatMap((f) => f.entries).map((e) => `  - ${e.kind} ${e.label}${e.symbol ? ` → ${e.symbol}` : ` (${e.file})`}`);
  const routes = facts.flatMap((f) => f.routes).map((r) => `  - ${r.method} ${r.path} → ${r.handler ?? r.file}`);
  const components = facts
    .map((f) => ({ path: f.path, names: f.symbols.filter((s) => s.kind === 'component' && !s.name.includes('<')).map((s) => s.name) }))
    .filter((f) => f.names.length)
    .map((f) => `  - ${f.path}: ${f.names.join(', ')}`);
  const folders = new Map<string, number>();
  for (const f of scan.files) {
    if (TEST_FILE.test(f)) continue;
    const top = f.includes('/') ? f.slice(0, f.indexOf('/')) : '(root)';
    folders.set(top, (folders.get(top) ?? 0) + 1);
  }
  const text = [
    ...section('Ways in (entry points)', entries),
    ...section('Routes and their handlers', routes),
    ...(components.length <= MAX_COMPONENT_FILES ? section('Components by file', components, MAX_COMPONENT_FILES) : []),
    ...section('Top-level folders', [...folders].sort((a, b) => b[1] - a[1]).map(([d, n]) => `  - ${d}/ (${n} files)`)),
  ].join('\n');
  return text || '(The automatic scan found nothing to start from; explore the repo directly.)';
}
