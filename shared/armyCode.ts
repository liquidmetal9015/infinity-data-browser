/**
 * Army Code Encoder/Decoder
 * 
 * Army codes are base64 encoded strings that represent army lists.
 * Format based on Corvus Belli's Infinity Army builder.
 */

import type { Unit } from './types.js';

// ============================================================================
// Types
// ============================================================================

export interface DecodedArmyList {
    factionId: number;
    factionSlug: string;
    armyName: string;
    maxPoints: number;
    combatGroups: DecodedCombatGroup[];
}

export interface DecodedCombatGroup {
    groupNumber: number;
    members: DecodedMember[];
}

export interface TeamOpsUpgrade {
    type: 'weapon' | 'skill' | 'equip' | 'equipment' | 'stat' | string;
    id?: number;
    stat?: string;
    q?: number;
    extra?: number[];
    [key: string]: unknown;
}

export interface DecodedMember {
    unitId: number;
    groupChoice: number;  // profileGroupId
    optionChoice: number; // optionId
    upgrades?: TeamOpsUpgrade[];
}

// Interface for army list (minimal definition for encoding)
export interface EncodableArmyList {
    factionId: number;
    name?: string;
    pointsLimit: number;
    groups: {
        units: {
            unit: Unit;
            profileGroupId: number;
            optionId: number;
            upgrades?: TeamOpsUpgrade[];
        }[];
    }[];
}

// ============================================================================
// VLI (Variable Length Integer) Encoding
// ============================================================================

/**
 * Read a Variable Length Integer from a DataView.
 */
function readVLI(view: DataView, offset: { value: number }): number {
    const firstByte = view.getUint8(offset.value);
    offset.value++;

    if (firstByte < 128) {
        return firstByte;
    }

    const secondByte = view.getUint8(offset.value);
    offset.value++;

    return ((firstByte & 0x7F) << 8) | secondByte;
}

/**
 * Write a Variable Length Integer to a byte array.
 */
function writeVLI(value: number): number[] {
    if (value < 128) {
        return [value];
    }

    const highByte = 0x80 | ((value >> 8) & 0x7F);
    const lowByte = value & 0xFF;
    return [highByte, lowByte];
}

/**
 * Read a string (length-prefixed) from a DataView.
 */
function readString(view: DataView, offset: { value: number }): string {
    const length = readVLI(view, offset);
    if (length === 0) return '';

    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
        bytes[i] = view.getUint8(offset.value);
        offset.value++;
    }

    return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Write a string (length-prefixed) to a byte array.
 */
function writeString(str: string): number[] {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(str);
    return [...writeVLI(bytes.length), ...bytes];
}

// ============================================================================
// Army Code Decoding
// ============================================================================

/**
 * Decode an army code string into its components.
 */
export function decodeArmyCode(armyCode: string): DecodedArmyList {
    // Handle URL encoding
    let cleanCode = armyCode;
    try {
        cleanCode = decodeURIComponent(armyCode);
    } catch {
        // Already decoded or not URL encoded
    }

    // Decode base64
    const binaryString = atob(cleanCode);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }

    const view = new DataView(bytes.buffer);
    const offset = { value: 0 };

    // Read header
    const factionId = readVLI(view, offset);
    const factionSlug = readString(view, offset);
    const armyName = readString(view, offset);
    const maxPoints = readVLI(view, offset);
    const combatGroupCount = readVLI(view, offset);

    // Read combat groups
    const combatGroups: DecodedCombatGroup[] = [];
    for (let i = 0; i < combatGroupCount; i++) {
        const groupNumber = readVLI(view, offset);

        const byte1 = view.getUint8(offset.value);
        offset.value++;

        let memberCount: number;
        if (byte1 === 0x01 || byte1 === 0x00) {
            const byte2 = view.getUint8(offset.value);
            offset.value++;
            if (byte2 === 0x00) {
                memberCount = readVLI(view, offset);
            } else {
                memberCount = byte2;
            }
        } else {
            memberCount = byte1;
        }

        const members: DecodedMember[] = [];
        for (let j = 0; j < memberCount; j++) {
            offset.value++; // Leading separator (0x00)

            const unitId = readVLI(view, offset);
            const groupChoice = readVLI(view, offset);
            const optionChoice = readVLI(view, offset);

            offset.value++; // First trailing byte (0x00 terminator)

            // Current official CB Army codes (ITS18 / Team-Ops era) follow the
            // terminator with an upgrades flag byte:
            //   - 0x00: no upgrades
            //   - 0x01: followed by a VLI count of length-prefixed JSON strings,
            //           e.g. `[{"type":"weapon","id":213}]`, `[{"type":"stat","stat":"wip","q":1}]`,
            //           `[{"type":"skill","id":213}]`.
            //
            // We also stay backwards-compatible with legacy 1-byte-trailer codes:
            //   - Mid-group: next member starts with [0x00 sep, unitId >= 1], so
            //     [0x00, 0x00] means [no-upgrades 0x00, next sep 0x00].
            //   - End-of-group: next group starts with groupNumber >= 2 (never 0x00/0x01),
            //     or EOF if last group.
            let upgrades: TeamOpsUpgrade[] | undefined;
            const hasMoreMembers = j < memberCount - 1;
            const nextByte = offset.value < bytes.length ? view.getUint8(offset.value) : -1;

            if (nextByte === 0x01) {
                offset.value++; // Consume hasUpgrades = 1
                const blockCount = readVLI(view, offset);
                const parsedUpgrades: TeamOpsUpgrade[] = [];
                for (let k = 0; k < blockCount; k++) {
                    const jsonStr = readString(view, offset);
                    try {
                        const parsed = JSON.parse(jsonStr);
                        if (Array.isArray(parsed)) {
                            parsedUpgrades.push(...(parsed as TeamOpsUpgrade[]));
                        } else if (parsed && typeof parsed === 'object') {
                            parsedUpgrades.push(parsed as TeamOpsUpgrade);
                        }
                    } catch {
                        // Preserve unparseable raw string as fallback upgrade entry
                        parsedUpgrades.push({ type: 'raw', value: jsonStr });
                    }
                }
                if (parsedUpgrades.length > 0) {
                    upgrades = parsedUpgrades;
                }
            } else if (hasMoreMembers) {
                if (
                    offset.value + 1 < bytes.length &&
                    nextByte === 0x00 &&
                    view.getUint8(offset.value + 1) === 0x00
                ) {
                    offset.value++;
                }
            } else if (nextByte === 0x00) {
                offset.value++;
            }

            members.push(upgrades ? { unitId, groupChoice, optionChoice, upgrades } : { unitId, groupChoice, optionChoice });
        }

        combatGroups.push({ groupNumber, members });
    }

    return {
        factionId,
        factionSlug,
        armyName,
        maxPoints,
        combatGroups,
    };
}

// ============================================================================
// Army Code Encoding
// ============================================================================

/**
 * Encode an army list into an army code string.
 */
export function encodeArmyList(
    list: EncodableArmyList,
    factionSlug: string,
    getUnitId: (unit: Unit) => number
): string {
    const bytes: number[] = [];

    // Header
    bytes.push(...writeVLI(list.factionId));
    bytes.push(...writeString(factionSlug));
    bytes.push(...writeString(list.name || ' '));
    bytes.push(...writeVLI(list.pointsLimit));
    bytes.push(...writeVLI(list.groups.length));

    // Combat groups
    list.groups.forEach((group, groupIndex) => {
        bytes.push(...writeVLI(groupIndex + 1));
        bytes.push(0x01);
        bytes.push(0x00);
        bytes.push(...writeVLI(group.units.length));

        group.units.forEach((listUnit) => {
            bytes.push(0x00);
            bytes.push(...writeVLI(getUnitId(listUnit.unit)));
            bytes.push(...writeVLI(listUnit.profileGroupId));
            bytes.push(...writeVLI(listUnit.optionId));
            bytes.push(0x00);
            if (listUnit.upgrades && listUnit.upgrades.length > 0) {
                bytes.push(0x01, 0x01);
                bytes.push(...writeString(JSON.stringify(listUnit.upgrades)));
            } else {
                bytes.push(0x00);
            }
        });
    });

    // Convert to base64
    const uint8Array = new Uint8Array(bytes);
    const binaryString = Array.from(uint8Array, byte => String.fromCharCode(byte)).join('');
    return btoa(binaryString);
}

/**
 * Validate that an army code is well-formed.
 */
export function isValidArmyCode(code: string): boolean {
    try {
        decodeArmyCode(code);
        return true;
    } catch {
        return false;
    }
}
