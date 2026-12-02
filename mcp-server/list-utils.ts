import { DatabaseAdapter } from './DatabaseAdapter.js';
import type { DecodedArmyList, DecodedMember } from '../shared/armyCode.js';
import type { HydratedList, HydratedGroup, HydratedUnit, HydratedItem, Unit } from './types.js';
import {
    CharacteristicId,
    type Profile,
    type Loadout as Option,
    type SkillInstance,
    type EquipmentInstance,
    type WeaponInstance,
} from '../shared/game-model.js';

export interface SummaryUnit {
    name: string;
    isc: string;
    profileName: string;
    optionName: string;
    points: number;
    swc: number;
    weapons: string[];
    skills: string[];
    equipment: string[];
    flags: string[];
    unresolved?: boolean;
}

export interface SummaryGroup {
    groupNumber: number;
    trooperCount: number;
    points: number;
    swc: number;
    units: SummaryUnit[];
}

export interface SummaryList {
    faction: string;
    factionSlug: string;
    armyName: string;
    points: number;
    maxPoints: number;
    swc: number;
    maxSwc: number;
    trooperCount: number;
    groups: SummaryGroup[];
    warnings: string[];
}

interface ResolvedMember {
    unit: Unit;
    profile: Profile;
    option: Option;
    swc: number;
}

function resolveMember(
    db: DatabaseAdapter,
    groupNumber: number,
    member: DecodedMember,
    warnings: string[],
): ResolvedMember | null {
    const unit = db.getUnitById(member.unitId);
    if (!unit) {
        warnings.push(`Group ${groupNumber}: unknown unit ID ${member.unitId} (groupChoice=${member.groupChoice}, optionChoice=${member.optionChoice})`);
        return null;
    }

    let profileGroup = unit.raw.profileGroups.find(pg => pg.id === member.groupChoice);
    let option: Option | undefined;

    if (profileGroup) {
        option = profileGroup.options.find(o => o.id === member.optionChoice);
    }

    if (!option) {
        // Fallback: look across ALL profile groups
        const fallbackGroup = unit.raw.profileGroups.find(pg => pg.options.some(o => o.id === member.optionChoice));
        if (fallbackGroup) {
            profileGroup = fallbackGroup;
            option = fallbackGroup.options.find(o => o.id === member.optionChoice);
        }
    }

    if (!profileGroup || !option) {
        warnings.push(`Group ${groupNumber}: unit "${unit.name}" (ID ${member.unitId}) has unknown profileGroup/option (${member.groupChoice}/${member.optionChoice})`);
        return null;
    }

    const profile = profileGroup.profiles[0];
    if (!profile) {
        warnings.push(`Group ${groupNumber}: unit "${unit.name}" (ID ${member.unitId}) has no profile in group ${profileGroup.id}`);
        return null;
    }

    const swc = typeof option.swc === 'string' ? parseFloat(option.swc) : (option.swc || 0);
    return { unit, profile, option, swc };
}

function formatDisplayName(item: { name: string; displayName?: string; modifiers?: string[] }): string {
    if (item.displayName) return item.displayName;
    return item.modifiers?.length ? `${item.name} (${item.modifiers.join(', ')})` : item.name;
}

function extractFlags(
    profile: Profile,
    weapons: WeaponInstance[],
    skills: SkillInstance[],
    equipment: EquipmentInstance[],
): string[] {
    const flags = new Set<string>();

    if (profile.characteristics?.includes(CharacteristicId.HACKABLE)) {
        flags.add('hackable');
    }

    const skillNames = skills.map(s => s.name.toLowerCase());
    const equipNames = equipment.map(e => e.name.toLowerCase());
    const weaponNames = weapons.map(w => w.name.toLowerCase());

    if (skillNames.some(s => s.includes('lieutenant'))) flags.add('lieutenant');
    if (skillNames.some(s => s.includes('chain of command'))) flags.add('chain_of_command');
    if (skillNames.some(s => s.includes('doctor'))) flags.add('doctor');
    if (skillNames.some(s => s.includes('paramedic'))) flags.add('paramedic');
    if (skillNames.some(s => s.includes('engineer'))) flags.add('engineer');
    if (skillNames.some(s => s.includes('forward observer'))) flags.add('forward_observer');
    if (skillNames.some(s => s.includes('specialist operative'))) flags.add('specialist_operative');
    if (
        skillNames.some(s => s.includes('hacker')) ||
        equipNames.some(e => e.includes('hacking device'))
    ) {
        flags.add('hacker');
    }
    if (weaponNames.some(w => w.includes('d-charges'))) {
        flags.add('d_charges');
    }

    return Array.from(flags);
}

export function summarizeList(decoded: DecodedArmyList): SummaryList {
    const db = DatabaseAdapter.getInstance();
    const factionName = db.factionMap.get(decoded.factionId) || decoded.factionSlug;
    const warnings: string[] = [];

    let totalPoints = 0;
    let totalSwc = 0;
    let totalTroopers = 0;

    const groups: SummaryGroup[] = decoded.combatGroups.map(group => {
        let groupPoints = 0;
        let groupSwc = 0;

        const units: SummaryUnit[] = group.members.map(member => {
            try {
                const resolved = resolveMember(db, group.groupNumber, member, warnings);
                if (!resolved) {
                    const unit = db.getUnitById(member.unitId);
                    const fallbackName = unit
                        ? `${unit.name} (unresolved option ${member.optionChoice})`
                        : `Unknown Unit (ID ${member.unitId})`;
                    return {
                        name: fallbackName,
                        isc: unit?.isc || fallbackName,
                        profileName: '?',
                        optionName: '?',
                        points: 0,
                        swc: 0,
                        weapons: [],
                        skills: [],
                        equipment: [],
                        flags: [],
                        unresolved: true,
                    };
                }

                const { unit, profile, option, swc } = resolved;
                groupPoints += option.points;
                groupSwc += swc;

                const allWeapons = [...(profile.weapons || []), ...(option.weapons || [])];
                const allSkills = [...(profile.skills || []), ...(option.skills || [])];
                const allEquip = [...(profile.equipment || []), ...(option.equipment || [])];

                return {
                    name: unit.name,
                    isc: unit.isc,
                    profileName: profile.name,
                    optionName: option.name || unit.name,
                    points: option.points,
                    swc,
                    weapons: allWeapons.map(formatDisplayName),
                    skills: allSkills.map(formatDisplayName),
                    equipment: allEquip.map(formatDisplayName),
                    flags: extractFlags(profile, allWeapons, allSkills, allEquip),
                };
            } catch {
                warnings.push(`Group ${group.groupNumber}: error resolving unit ID ${member.unitId}`);
                return {
                    name: `Error Unit (ID ${member.unitId})`,
                    isc: `Error Unit (ID ${member.unitId})`,
                    profileName: '?',
                    optionName: '?',
                    points: 0,
                    swc: 0,
                    weapons: [],
                    skills: [],
                    equipment: [],
                    flags: [],
                    unresolved: true,
                };
            }
        });

        totalPoints += groupPoints;
        totalSwc += groupSwc;
        totalTroopers += units.length;

        return {
            groupNumber: group.groupNumber,
            trooperCount: units.length,
            points: groupPoints,
            swc: Math.round(groupSwc * 100) / 100,
            units,
        };
    });

    return {
        faction: factionName,
        factionSlug: decoded.factionSlug,
        armyName: decoded.armyName,
        points: totalPoints,
        maxPoints: decoded.maxPoints,
        swc: Math.round(totalSwc * 100) / 100,
        maxSwc: decoded.maxPoints / 50,
        trooperCount: totalTroopers,
        groups,
        warnings,
    };
}

export function hydrateList(decoded: DecodedArmyList): HydratedList {
    const db = DatabaseAdapter.getInstance();

    // Resolve faction name
    const factionName = db.factionMap.get(decoded.factionId) || decoded.factionSlug;
    const warnings: string[] = [];

    let totalPoints = 0;
    let totalSwc = 0;

    const groups: HydratedGroup[] = decoded.combatGroups.map(group => {
        const units: HydratedUnit[] = group.members.map(member => {
            try {
                const resolved = resolveMember(db, group.groupNumber, member, warnings);
                if (!resolved) {
                    const unit = db.getUnitById(member.unitId);
                    const fallbackName = unit
                        ? `${unit.name} (Option ${member.optionChoice}?)`
                        : `Unknown Unit (ID ${member.unitId})`;
                    return createUnknownUnit(member, fallbackName);
                }

                const { unit, profile, option, swc } = resolved;
                totalPoints += option.points;
                totalSwc += swc;

                return hydrateUnit(db, unit, profile, option, swc);
            } catch {
                warnings.push(`Group ${group.groupNumber}: error hydrating unit ID ${member.unitId}`);
                return createUnknownUnit(member, 'Error Unit');
            }
        }).filter(u => u !== null);

        return {
            groupNumber: group.groupNumber,
            units
        };
    });

    return {
        faction: factionName,
        factionSlug: decoded.factionSlug,
        armyName: decoded.armyName,
        points: totalPoints,
        maxPoints: decoded.maxPoints,
        swc: Math.round(totalSwc * 100) / 100,
        maxSwc: decoded.maxPoints / 50,
        groups,
        warnings,
    };
}

function createUnknownUnit(_member: DecodedMember, name: string = 'Unknown Unit'): HydratedUnit {
    return {
        isc: name,
        name: name,
        points: 0,
        swc: 0,
        profile: {
            move: '?', cc: 0, bs: 0, ph: 0, wip: 0, arm: 0, bts: 0, w: 0, s: 0, str: false
        },
        weapons: [],
        skills: [],
        equipment: []
    };
}

function resolveSkill(db: DatabaseAdapter, s: SkillInstance): HydratedItem {
    const displayName = formatDisplayName(s);
    const wiki = db.metadata?.skills.find(m => m.id === s.id)?.wiki;
    const ruleSummary = db.getRuleSummary('skill', s.id);
    return {
        name: displayName,
        wiki,
        modifiers: s.modifiers || [],
        summary: ruleSummary?.summary,
    };
}

function resolveEquipment(db: DatabaseAdapter, e: EquipmentInstance): HydratedItem {
    const displayName = formatDisplayName(e);
    const wiki = db.metadata?.equips.find(m => m.id === e.id)?.wiki;
    const ruleSummary = db.getRuleSummary('equipment', e.id);
    return {
        name: displayName,
        wiki,
        modifiers: e.modifiers || [],
        summary: ruleSummary?.summary,
    };
}

function resolveWeapon(db: DatabaseAdapter, w: WeaponInstance): HydratedItem {
    const displayName = formatDisplayName(w);
    const wiki = db.metadata?.weapons.find(m => m.id === w.id)?.wiki;
    const stats = db.getWeaponDetails(w.id);
    return {
        name: displayName,
        wiki,
        modifiers: w.modifiers || [],
        stats,
    };
}

export function hydrateUnit(
    db: DatabaseAdapter,
    unit: Unit,
    profile: Profile,
    option: Option,
    overrideSwc?: number
): HydratedUnit {
    const allWeapons = [...(profile.weapons || []), ...(option.weapons || [])];
    const allSkills = [...(profile.skills || []), ...(option.skills || [])];
    const allEquip = [...(profile.equipment || []), ...(option.equipment || [])];

    // Move values are already in inches from ETL processing
    const move = profile.move.join('-');

    return {
        isc: unit.isc,
        name: option.name || unit.name,
        points: option.points,
        swc: overrideSwc !== undefined ? overrideSwc : (typeof option.swc === 'string' ? parseFloat(option.swc) : (option.swc || 0)),
        profile: {
            move,
            cc: profile.cc,
            bs: profile.bs,
            ph: profile.ph,
            wip: profile.wip,
            arm: profile.arm,
            bts: profile.bts,
            w: profile.w,
            s: profile.s,
            str: profile.isStructure || false
        },
        weapons: allWeapons.map(w => resolveWeapon(db, w)),
        skills: allSkills.map(s => resolveSkill(db, s)),
        equipment: allEquip.map(e => resolveEquipment(db, e))
    };
}
