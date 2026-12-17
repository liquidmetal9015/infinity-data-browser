// ============================================================================
// Core Data Types - Used by both frontend and MCP server
// ============================================================================

// Re-export ProcessedUnit as the canonical unit data type
export type { ProcessedUnit } from './game-model.js';

export interface Item {
    id: number;
    name: string;
    type: 'WEAPON' | 'SKILL' | 'EQUIPMENT';
    wiki?: string;
}

// Rule summaries for agent context - compact explanations of skills/equipment
export interface RuleSummary {
    name: string;
    summary: string;
}

export interface RuleSummariesData {
    skills: Record<string, RuleSummary>;
    equipment: Record<string, RuleSummary>;
}


// Re-export profile/loadout types from game-model for consumers that need them
export type { Profile, Loadout } from './game-model.js';

// Represents a skill/equipment with its modifier value(s)
export interface ItemWithModifier {
    id: number;
    name: string;
    type: 'skill' | 'equipment' | 'weapon';
    modifiers: string[];  // Decoded modifier display strings, e.g. ["-6"] for Mimetism(-6)
}

export interface Unit {
    id: number;
    /** Infinity Army's numeric ID for this unit (may differ from our internal id) */
    idArmy?: number;
    isc: string;
    name: string;
    /** Faction IDs where this unit is part of the native roster (ITS extras disabled). */
    factions: number[];
    /** Faction IDs where this unit is available only when the ITS Mercenaries extra is enabled. */
    mercenaryFactions?: number[];
    // Computed Set of IDs for fast lookup
    allWeaponIds: Set<number>;
    allSkillIds: Set<number>;
    allEquipmentIds: Set<number>;
    // Skills/Equipment with their modifiers for detailed search
    allItemsWithMods: ItemWithModifier[];
    // Pre-computed points range [min, max] across all options
    pointsRange: [number, number];
    raw: import('./game-model.js').ProcessedUnit; // Processed unit data for display (faction-agnostic fallback)
    /** Per-faction raw data for units whose stats (e.g. AVA) differ by faction. */
    rawByFaction: Map<number, import('./game-model.js').ProcessedUnit>;
}

/**
 * Returns the faction-specific ProcessedUnit for a unit if available, falling back to unit.raw.
 * Use this whenever displaying profile stats (especially AVA) in a faction context.
 */
export function getRawForFaction(
    unit: Unit,
    factionId: number | null | undefined,
): import('./game-model.js').ProcessedUnit {
    if (factionId != null) return unit.rawByFaction.get(factionId) ?? unit.raw;
    return unit.raw;
}

export interface DatabaseMetadata {
    version?: string;
    generatedAt?: string;
    sourceVersion?: string;
    factions: {
        id: number;
        parent: number;
        name: string;
        slug: string;
        discontinued: boolean;
        logo: string;
    }[];
    weapons: {
        id: number;
        name: string;
        wiki?: string;
        properties?: string[];
        type?: string;
        burst?: string;
        damage?: string;
        saving?: string;
        savingNum?: string;
        ammunition?: number;
        distance?: {
            short?: { max: number; mod: string };
            med?: { max: number; mod: string };
            long?: { max: number; mod: string };
            max?: { max: number; mod: string };
        } | null;
    }[];
    skills: { id: number; name: string; wiki?: string }[];
    equips: { id: number; name: string; wiki?: string }[];
    ammunitions: { id: number; name: string; wiki?: string }[];
}

export interface SearchSuggestion {
    id: number;
    name: string;              // Base name "Mimetism"
    displayName: string;       // "Mimetism(-6)" or "Mimetism (any)"
    type: 'weapon' | 'skill' | 'equipment';
    modifiers: string[];       // Decoded modifier display strings, e.g. ["-6"]
    isAnyVariant: boolean;     // True for the "any" option
    wiki?: string;
}

// ============================================================================
// Fireteam Types — canonical definitions in game-model.ts
// ============================================================================

export type { FireteamUnit, Fireteam, FireteamChart, FireteamType, FireteamSpec } from './game-model.js';

export interface FireteamBonus {
    level: number;
    description: string;
    isActive: boolean;
}

// ============================================================================
// Faction Registry Types
// ============================================================================

export interface FactionInfo {
    id: number;
    parentId: number;
    name: string;
    shortName: string;
    slug: string;
    discontinued: boolean;
    logo: string;
    isVanilla: boolean;  // parent === id means it's a "vanilla" or super-faction
    hasData: boolean;    // Whether we have a JSON file for this faction
}

export interface SuperFaction {
    id: number;
    name: string;
    shortName: string;
    vanilla: FactionInfo | null;  // The vanilla version (if exists)
    sectorials: FactionInfo[];    // Child sectorials
}

// ============================================================================
// Wiki & ITS Types (MCP-specific but shared for type compatibility)
// ============================================================================

export interface WikiPage {
    slug: string;
    title: string;
    content: string;
    url: string;
}

export interface ITSRules {
    toc: {
        title: string;
        page_id: number;
    }[];
    content: string;
}

// ============================================================================
// Army List Types (for list building and MCP analysis)
// ============================================================================

export interface HydratedItem {
    name: string;
    wiki?: string;
    modifiers: string[];
    summary?: string;
    stats?: ParsedWeapon;
}

export interface HydratedUnit {
    isc: string;
    name: string;
    points: number;
    swc: number;
    profile: {
        move: string;
        cc: number;
        bs: number;
        ph: number;
        wip: number;
        arm: number;
        bts: number;
        w: number;
        s: number;
        str: boolean;
    };
    weapons: HydratedItem[];
    skills: HydratedItem[];
    equipment: HydratedItem[];
    orders?: import('./game-model.js').OrderEntry[];
    characteristics?: string[];
    upgrades?: string[];
}

export interface HydratedGroup {
    groupNumber: number;
    units: HydratedUnit[];
}

export interface HydratedList {
    faction: string;
    factionSlug: string;
    armyName: string;
    points: number;
    maxPoints: number;
    swc: number;
    maxSwc: number;
    groups: HydratedGroup[];
    warnings?: string[];
}

// ============================================================================
// Filter Types (for search)
// ============================================================================

export interface SearchFilter {
    type: 'weapon' | 'skill' | 'equipment' | 'stat';
    baseId?: number;
    modifiers?: string[];
    matchAnyModifier?: boolean;
    stat?: string;
    statOperator?: '>' | '>=' | '=' | '<=' | '<';
    value?: number;
}
// ============================================================================
// Weapon Analysis Types
// ============================================================================

export interface RangeBand {
    start: number;
    end: number;
    mod: number;
    label?: string; // Optional for display, e.g. '0-8"'
}

export interface ParsedWeapon {
    id: number;
    name: string;
    bands: RangeBand[];
    burst: string;
    damage: string;
    saving: string;
    savingNum: string;
    ammunition: string; // resolved name
    properties: string[];
    templateType?: 'small' | 'large' | 'none';
}
