import { beforeAll, describe, expect, it } from 'vitest';
import { extract } from '../src/facts/extract';
import { initTreeSitter } from '../src/facts/treesitter';

beforeAll(async () => { await initTreeSitter(); });

/** The placeholders the scan finds in a file, `name: why`. */
function stubs(path: string, source: string): Record<string, string> {
  const { facts } = extract(path, source, () => null);
  return Object.fromEntries(facts.symbols.filter((s) => s.stub).map((s) => [s.name, s.stub!.why]));
}

// A data app built halfway, like a tester's: a backend whose endpoints were wired up before what they serve.
const BACKEND = `
from abc import ABC, abstractmethod
from typing import Protocol

def emissions_by_region(region: str) -> dict:
    # TODO: read from the warehouse once it is connected
    return {"co2": 412.5, "trend": [1.2, 1.4, 1.1]}

def forecast(region: str, years: int) -> list[float]:
    """Project emissions forward."""
    raise NotImplementedError("forecast model not built yet")

def load_sources() -> None:
    pass

def scenario_totals():
    return MOCK_TOTALS

def default_region() -> str:
    return "us-east"

def score(rows):
    total = 0
    for r in rows:
        total += r["co2"]
    return total

class Source(ABC):
    @abstractmethod
    def fetch(self) -> list[dict]:
        pass

class Store(Protocol):
    def save(self, row: dict) -> None: ...

class Plugin:
    def setup(self) -> None:
        """Deliberately does nothing: plugins override it when they need to."""
        pass

    def run(self):
        raise NotImplementedError

def legacy_pause() -> None:
    """Deprecated no-op."""
    return
`;

const FRONTEND = `
import { MOCK_METRICS } from './mock-data';

export function fetchMetrics() {
  return MOCK_METRICS;
}

export async function saveScenario(name: string) {}

// hardcoded until the backend is ready
export const getTotals = () => ({ total: 1234, change: 0.12 });

export function exportCsv(rows: string[]) {
  throw new Error('Not implemented');
}

export function limit() {
  return 50;
}

export function emptyList() {
  return [];
}

export function sum(xs: number[]) {
  let t = 0;
  for (const x of xs) t += x;
  return t;
}

export function makeHost() {
  return {
    send(text: string) { console.log(text); },
    closed() {},
  };
}

export function attach(el: { on(e: string, f: () => void): void }) {
  el.on('click', () => {});
}

class Panel {
  onResize() {
    // TODO: relayout the charts
  }
  render() { return 'panel'; }
}
`;

describe('placeholders', () => {
  it('finds the unfinished parts of a Python backend and leaves interfaces and real code alone', () => {
    expect(stubs('app/api.py', BACKEND)).toEqual({
      emissions_by_region: 'fixed-value',
      forecast: 'not-implemented',
      load_sources: 'empty',
      scenario_totals: 'fixed-value',
      'Plugin.run': 'not-implemented',
    });
  });

  it('finds them in TypeScript, where an empty hook or callback is a placeholder only when marked', () => {
    expect(stubs('web/api.ts', FRONTEND)).toEqual({
      fetchMetrics: 'fixed-value',
      saveScenario: 'empty',
      getTotals: 'fixed-value',
      exportCsv: 'not-implemented',
      'Panel.onResize': 'empty',
    });
  });

  it('finds them in Go', () => {
    const go = `package api

func Forecast(region string) []float64 {
	panic("not implemented")
}

func Sync() {}

func Limit() int {
	return 50
}
`;
    expect(stubs('api/api.go', go)).toEqual({ Forecast: 'not-implemented', Sync: 'empty' });
  });
});
