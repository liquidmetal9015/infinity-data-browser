import { describe, it, expect, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeArmyList } from '../shared/armyCode.js';
import type { Unit } from '../shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TSX_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
const SERVER_ENTRY = path.join(REPO_ROOT, 'mcp-server', 'index.ts');

async function startClient(extraEnv: Record<string, string> = {}) {
    const transport = new StdioClientTransport({
        command: TSX_BIN,
        args: [SERVER_ENTRY],
        // Deliberately launch from os.tmpdir() to prove CWD independence (P0 #1)
        cwd: os.tmpdir(),
        env: {
            ...Object.fromEntries(
                Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
            ),
            ...extraEnv,
        },
        stderr: 'pipe',
    });

    const client = new Client({ name: 'mcp-smoke-test', version: '1.0.0' });
    await client.connect(transport);
    return { client, transport };
}

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
    const content = result.content as Array<{ type: string; text?: string }>;
    const first = content[0];
    if (!first || first.type !== 'text' || typeof first.text !== 'string') {
        throw new Error(`Expected text tool response, got: ${JSON.stringify(result)}`);
    }
    return JSON.parse(first.text) as T;
}

describe('MCP Server stdio smoke test (launched outside repo root)', () => {
    const cleanups: Array<() => Promise<void>> = [];

    afterEach(async () => {
        while (cleanups.length > 0) {
            const fn = cleanups.pop();
            if (fn) await fn();
        }
    });

    it('boots from an arbitrary CWD, reports freshness via server_info, parses army codes in summary/full modes, and persists lists across restarts', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'infinity-mcp-smoke-'));
        const listsFile = path.join(tmpDir, 'lists.json');
        cleanups.push(async () => {
            await fs.rm(tmpDir, { recursive: true, force: true });
        });

        // --- Session 1 ---
        const session1 = await startClient({ INFINITY_LISTS_FILE: listsFile });
        cleanups.push(async () => {
            await session1.client.close();
        });

        // 1. Handshake + list tools
        const { tools } = await session1.client.listTools();
        const toolNames = tools.map(t => t.name);
        expect(toolNames).toContain('server_info');
        expect(toolNames).toContain('parse_army_code');
        expect(toolNames).toContain('create_list');

        // 2. server_info reports freshness & loaded data
        const info = parseToolJson<{
            serverVersion: string;
            dataVersion: string | null;
            generatedAt: string | null;
            sourceVersion: string | null;
            unitCount: number;
            factionCount: number;
            wikiPageCount: number;
            listsFile: string | null;
        }>(await session1.client.callTool({ name: 'server_info', arguments: {} }));

        expect(info.unitCount).toBeGreaterThan(100);
        expect(info.factionCount).toBeGreaterThan(20);
        expect(info.generatedAt).toBeTruthy();
        expect(info.listsFile).toBe(listsFile);

        // 3. Build a real Kestrel list and export its army code
        await session1.client.callTool({
            name: 'create_list',
            arguments: {
                factionSlug: 'kestrel-colonial-force',
                armyName: 'Smoke Test Kestrel',
                pointsLimit: 300,
            },
        });
        await session1.client.callTool({
            name: 'add_unit',
            arguments: { unitSlug: 'fusiliers', groupNumber: 1 },
        });
        const status1 = parseToolJson<{
            armyName: string;
            faction: string;
            points: { current: number; max: number };
            modelCount: number;
        }>(await session1.client.callTool({
            name: 'add_unit',
            arguments: { unitSlug: 'fusiliers', groupNumber: 1 },
        }));

        expect(status1.armyName).toBe('Smoke Test Kestrel');
        expect(status1.modelCount).toBe(2);
        expect(status1.points.current).toBeGreaterThan(0);

        const exported = parseToolJson<{ code: string }>(
            await session1.client.callTool({ name: 'export_army_code', arguments: {} })
        );
        expect(exported.code.length).toBeGreaterThan(10);

        // 4. parse_army_code default ("summary") vs "full"
        const summaryRes = await session1.client.callTool({
            name: 'parse_army_code',
            arguments: { armyCode: exported.code },
        });
        const fullRes = await session1.client.callTool({
            name: 'parse_army_code',
            arguments: { armyCode: exported.code, detail: 'full' },
        });

        const summaryText = (summaryRes.content as Array<{ text: string }>)[0].text;
        const fullText = (fullRes.content as Array<{ text: string }>)[0].text;
        expect(summaryText.length).toBeLessThan(fullText.length);

        const summary = JSON.parse(summaryText) as {
            factionSlug: string;
            points: number;
            trooperCount: number;
            warnings: string[];
        };
        expect(summary.factionSlug).toBe('kestrel-colonial-force');
        expect(summary.points).toBe(status1.points.current);
        expect(summary.trooperCount).toBe(2);
        expect(summary.warnings).toEqual([]);

        // 5. parse_army_code warns honestly on unknown unit IDs
        const badCode = encodeArmyList(
            {
                factionId: 108,
                name: 'Stale List',
                pointsLimit: 300,
                groups: [{
                    units: [{
                        unit: { id: 30000 } as unknown as Unit,
                        profileGroupId: 1,
                        optionId: 1,
                    }],
                }],
            },
            'kestrel-colonial-force',
            (u) => u.id
        );
        const badSummary = parseToolJson<{ warnings: string[]; trooperCount: number }>(
            await session1.client.callTool({
                name: 'parse_army_code',
                arguments: { armyCode: badCode },
            })
        );
        expect(badSummary.warnings.length).toBeGreaterThan(0);
        expect(badSummary.warnings[0]).toContain('30000');

        // 6. parse_army_code decodes real official CB Army codes with zero warnings
        const officialSqualosRedeye =
            'axZrZXN0cmVsLWNvbG9uaWFsLWZvcmNlESBTcXVhbG9zICYgUmVkZXllgSwCAQEACgCGcwEBAAAAEAECAAAAhyABBAAAAIcYAQEAAACHDAEFAAAAhxUBAQAAAIcVAQEAAAAkAQMAAAAmAQEAAACDpwECAAACAQAFAIcQAQMAAACHCwEHAAAAhwsBCQAAAIcPAQQAAACGIgEEAAA%3D';
        const officialSummary = parseToolJson<{
            factionSlug: string;
            points: number;
            swc: number;
            trooperCount: number;
            warnings: string[];
            groups: Array<{ units: Array<{ name: string }> }>;
        }>(await session1.client.callTool({
            name: 'parse_army_code',
            arguments: { armyCode: officialSqualosRedeye },
        }));
        expect(officialSummary.factionSlug).toBe('kestrel-colonial-force');
        expect(officialSummary.trooperCount).toBe(15);
        expect(officialSummary.points).toBeGreaterThanOrEqual(295);
        expect(officialSummary.swc).toBeLessThanOrEqual(6);
        expect(officialSummary.warnings).toEqual([]);
        const officialUnitNames = officialSummary.groups.flatMap(g => g.units.map(u => u.name.toLowerCase()));
        expect(officialUnitNames.some(n => n.includes('squalos'))).toBe(true);
        expect(officialUnitNames.some(n => n.includes('redeye'))).toBe(true);

        // 7. parse_army_code decodes & surfaces ITS18 Team-Ops upgrades (weapon, stat, skill)
        const teamOpsCode =
            'axZrZXN0cmVsLWNvbG9uaWFsLWZvcmNlFyBPdGhlciBEZWZlbnNpdmUgTGlzdCAxgSwCAQEACQCHDAEFAAAAhxUBAQAAAIcVAQEAAACHCwEHAAAAhwsBCgAAAIcQAQMAAACHFQEFAAAAJgEBAAAAh4YBAwABARxbeyJ0eXBlIjoid2VhcG9uIiwiaWQiOjIxM31dAgEABgCHFQEFAAAAhw4BCAAAAIcgAQMAAAATAQEAAACHhgIBAAEBJFt7InR5cGUiOiJzdGF0Iiwic3RhdCI6IndpcCIsInEiOjF9XQCHhgMCAAEBG1t7InR5cGUiOiJza2lsbCIsImlkIjoyMTN9XQ%3D%3D';
        const teamOpsSummary = parseToolJson<{
            trooperCount: number;
            points: number;
            warnings: string[];
            groups: Array<{ units: Array<{ name: string; upgrades?: string[]; weapons: string[]; skills: string[] }> }>;
        }>(await session1.client.callTool({
            name: 'parse_army_code',
            arguments: { armyCode: teamOpsCode },
        }));
        expect(teamOpsSummary.trooperCount).toBe(15);
        expect(teamOpsSummary.warnings).toEqual([]);
        const upgradedUnits = teamOpsSummary.groups.flatMap(g => g.units).filter(u => u.upgrades && u.upgrades.length > 0);
        expect(upgradedUnits).toHaveLength(3);
        const allUpgrades = upgradedUnits.flatMap(u => u.upgrades || []);
        expect(allUpgrades).toContain('+E/M Carbine');
        expect(allUpgrades).toContain('+1 WIP');
        expect(allUpgrades).toContain('+Tactical Awareness');

        // 8. search_units supports factionSlug, includeMercenaries, and detail modes ('count' | 'summary')
        const kestrelTriphammerDefault = parseToolJson<{ count: number; units?: Array<{ slug: string }> }>(
            await session1.client.callTool({
                name: 'search_units',
                arguments: { query: 'Triphammer', factionSlug: 'kestrel-colonial-force', detail: 'count' },
            })
        );
        expect(kestrelTriphammerDefault.count).toBe(0);
        expect(kestrelTriphammerDefault.units).toBeUndefined();

        const kestrelTriphammerMercs = parseToolJson<{ count: number; units: Array<{ name: string; slug: string }> }>(
            await session1.client.callTool({
                name: 'search_units',
                arguments: { query: 'Triphammer', factionSlug: 'kestrel-colonial-force', includeMercenaries: true, detail: 'summary' },
            })
        );
        expect(kestrelTriphammerMercs.count).toBe(1);
        expect(kestrelTriphammerMercs.units[0].slug).toBe('triphammers-repurposed-industrial-tags');

        // 9. get_unit_profile surfaces orders, characteristics, and peripheral costIncludedInController
        const squalosProfile = parseToolJson<{
            loadouts: Array<{
                name: string;
                orders?: Array<{ type: string; inPool: boolean; count: number }>;
                characteristics?: string[];
                isPeripheral?: boolean;
                costIncludedInController?: boolean;
                stats: { move: string };
            }>;
        }>(await session1.client.callTool({
            name: 'get_unit_profile',
            arguments: { slug: 'squalos-mk-ii' },
        }));
        const mainSqualo = squalosProfile.loadouts.find(l => !l.isPeripheral);
        const crabbot = squalosProfile.loadouts.find(l => l.isPeripheral);
        expect(mainSqualo?.orders?.some(o => o.type === 'REGULAR')).toBe(true);
        expect(mainSqualo?.characteristics).toContain('Regular');
        expect(crabbot?.costIncludedInController).toBe(true);

        // Close session 1
        await session1.client.close();
        cleanups.pop();

        // --- Session 2 (verify list state survived restart) ---
        const session2 = await startClient({ INFINITY_LISTS_FILE: listsFile });
        cleanups.push(async () => {
            await session2.client.close();
        });

        const status2 = parseToolJson<{
            armyName: string;
            faction: string;
            points: { current: number; max: number };
            modelCount: number;
        }>(await session2.client.callTool({ name: 'get_list_status', arguments: {} }));

        expect(status2.armyName).toBe('Smoke Test Kestrel');
        expect(status2.faction).toBe('kestrel-colonial-force');
        expect(status2.modelCount).toBe(2);
        expect(status2.points.current).toBe(status1.points.current);
    });
});
