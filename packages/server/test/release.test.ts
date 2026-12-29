// The plugins and the install steps all name the same release (CLAUDE.md, Publishing).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('a release', () => {
  it('has the plugins and the install steps download the release they say they are', () => {
    const text = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
    const json = (p: string) => JSON.parse(text(p));
    const { version } = json('release/package.json');
    // Not on npm: the plugin comes from the repo, its server from that repo's release (CLAUDE.md, Publishing).
    const url = `https://github.com/johnz4021/illuminate-ux/releases/download/v${version}/illuminate-ux-${version}.tgz`;
    const claude = json('plugin/.claude-plugin/plugin.json');
    const codex = json('plugin/.codex-plugin/plugin.json');
    const codexMcp = json('plugin/.codex-mcp.json');
    expect([claude.version, codex.version]).toEqual([version, version]);
    expect(claude.mcpServers.illuminate.args).toEqual(['-y', url, 'channel', '--via', 'plugin']);
    expect(codexMcp.mcpServers.illuminate.args).toEqual(claude.mcpServers.illuminate.args);
    for (const doc of ['README.md', 'INSTALL.md', 'plugin/skills/ux/SKILL.md']) {
      const links = [...text(doc).matchAll(/https:\S+?\.tgz/g)].map((m) => m[0]);
      expect(links.length, doc).toBeGreaterThan(0);
      expect(new Set(links), doc).toEqual(new Set([url]));
    }
    expect(codex.name).toBe(claude.name);
    // Codex only takes a path here (an object inline makes the manifest invalid there).
    expect(codex.mcpServers).toBe('./.codex-mcp.json');
  });
});
