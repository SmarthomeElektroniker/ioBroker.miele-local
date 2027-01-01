'use strict';

/*
 * Kochfelder: Stufe, Booster und Timer je Platz (Issues #35 und #42), dazu die Phasentexte des
 * Dunstabzugs (Issue #40).
 *
 * KMDA7876: die Rohzeilen stehen woertlich in Issue #35 (Stefan/LeideX, 30.12.2026).
 * KM7678: Issue #42 nennt nur einzelne Bytes und Felder, keine ganze Zeile. Die Zeilen hier sind daraus
 * NACHGEBAUT; Laenge und Byte 0 sind angenommen.
 */

const { expect } = require('chai');
const { attrappe } = require('./lib/adapterattrappe');
const { SPRACHEN, pruefe } = require('./lib/sprachpruefung');
const kochfeld = require('../lib/kochfeld');
const werte = require('../lib/werte');
const objdef = require('../lib/objects');

const ID = '000111111111';
const LINKS_VORNE = 0;
const LINKS_HINTEN = 1;
const RECHTS_HINTEN = 2;
const RECHTS_VORNE = 3;

/** Luefter Stufe 1, 2, 3, ohne Kochfeld */
const NUR_LUEFTER = [
    '0D0000000100000800080000080000080000080000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000',
    '0D0000000100000800080000080000080000080000000000000000000000000000000000000000000000000000000000000000000000000000000000000002000000',
    '0D0000000100000800080000080000080000080000000000000000000000000000000000000000000000000000000000000000000000000000000000000003000000',
];
/** [Bezeichnung, Rohzeile, Platz, Stufe, Booster] */
const KMDA = [
    [
        'links vorne 1',
        '050000000100000801080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        LINKS_VORNE,
        1,
        false,
    ],
    [
        'links vorne 2',
        '050000000100000802080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        LINKS_VORNE,
        2,
        false,
    ],
    [
        'links vorne Boost',
        '050000000100000809480000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        LINKS_VORNE,
        9,
        true,
    ],
    [
        'links hinten 1',
        '050000000100000800000001080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        LINKS_HINTEN,
        1,
        false,
    ],
    [
        'links hinten 2',
        '050000000100000800000002080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        LINKS_HINTEN,
        2,
        false,
    ],
    [
        'rechts hinten 1',
        '050000000100000800000000000001080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        RECHTS_HINTEN,
        1,
        false,
    ],
    [
        'rechts hinten 2',
        '050000000100000800000000000002080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        RECHTS_HINTEN,
        2,
        false,
    ],
    [
        'rechts vorne 1',
        '050000000100000800000000000000000001080000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        RECHTS_VORNE,
        1,
        false,
    ],
    [
        'rechts vorne 2',
        '050000000100000800000000000000000002080000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        RECHTS_VORNE,
        2,
        false,
    ],
    [
        'links vorne 2, ohne Topf',
        '050000000100000802000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        LINKS_VORNE,
        2,
        false,
    ],
    [
        'links hinten 2, ohne Topf',
        '050000000100000800000002000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001040000',
        LINKS_HINTEN,
        2,
        false,
    ],
];

/** Einzelne Bytes einer Rohzeile aendern. */
function mit(hex, bytes, laenge) {
    let b = Buffer.from(hex, 'hex');
    if (laenge !== undefined) {
        b = Buffer.concat([b, Buffer.alloc(200)]).subarray(0, laenge);
    }
    for (const [i, v] of Object.entries(bytes)) {
        b[Number(i)] = v;
    }
    return b.toString('hex').toUpperCase();
}

/** /State eines KM7678, nachgebaut: plaetze = [[Stufe, Info, Timer in ExtendedState, PlateRemainingMinutes], …] */
function km7678(plaetze, { laenge = 66, bytes = {} } = {}) {
    const voll = [...plaetze, ...Array.from({ length: 6 - plaetze.length }, () => [0, 0, 0, 0])];
    const b = { 0: plaetze.length ? 0x05 : 0x0d };
    voll.forEach(([stufe, info, timer], i) => {
        b[8 + 3 * i] = stufe;
        b[9 + 3 * i] = info;
        b[28 + 4 * i] = timer;
    });
    return {
        Status: 5,
        PlateStep: voll.map(p => p[0]),
        PlateRemainingHeat: voll.map(p => p[0]),
        PlateRemainingMinutes: voll.map(p => p[3]),
        PlateElapsedMinutes: [7, 7, 0, 0, 0, 0],
        PlateTimerSeconds: [0, 0, 0, 0, 0, 0],
        ExtendedState: mit('', { ...b, ...bytes }, laenge),
    };
}

const lies = (ext, techType = 'KMDA7876') => kochfeld.lesen({ Status: 5, ExtendedState: ext }, techType, 27);
const leer = n => ({ aktiv: null, plaetze: Array(n).fill({ stufe: null, booster: null, minuten: null }) });

async function geraet(techType, deviceType, germanNames = true) {
    const a = attrappe({ allowControl: true, germanNames });
    a.devices[ID] = { route: ID, deviceType, protocolVersion: 2, techType };
    await a.createDeviceTree(ID, techType, deviceType, 2);
    return a;
}
const plattenObjekte = a => Object.keys(a.objekte).filter(id => /plate/i.test(id));
const wert = (a, sub) => (a.zustaende[`${ID}.state.${sub}`] || {}).val;

describe('Kochfeld KMDA7876: Rohzeilen aus Issue #35', () => {
    for (const [name, hex, platz, stufe, booster] of KMDA) {
        it(name, () => {
            expect(hex).to.have.length(132);
            const r = lies(hex);
            expect(r.aktiv).to.equal(1);
            r.plaetze.forEach((p, i) =>
                expect(p, `Platz ${i + 1}`).to.deep.equal(
                    i === platz ? { stufe, booster, minuten: 0 } : { stufe: 0, booster: false, minuten: 0 },
                ),
            );
        });
    }

    it('nur der Luefter laeuft: kein Platz aktiv, obwohl ueberall 0x08 steht', () => {
        for (const hex of NUR_LUEFTER) {
            expect(hex).to.have.length(132);
            const r = lies(hex);
            expect(r.aktiv).to.equal(0);
            expect(r.plaetze).to.deep.equal(Array(4).fill({ stufe: 0, booster: false, minuten: 0 }));
        }
    });

    it('mehrere Plaetze zugleich werden gezaehlt', () => {
        const r = lies(mit(KMDA[2][1], { 17: 4, 18: 0x08 }));
        expect(r.aktiv).to.equal(2);
        expect(r.plaetze.map(p => p.stufe)).to.deep.equal([9, 0, 0, 4]);
        expect(r.plaetze.map(p => p.booster)).to.deep.equal([true, false, false, false]);
    });

    it('fremde Laenge, fremdes Byte 0, kein Hex, falsche Zonenzahl, halbe Stufen: alles leer', () => {
        const gut = KMDA[0][1];
        const fremd = [
            ...[0, 1, 8, 28, 62, 65, 67, 105].map(l => mit(gut, {}, l)),
            ...[0x00, 0x01, 0x04, 0x0c, 0xff].map(v => mit(gut, { 0: v })),
            mit(gut, { 7: 0x0b }),
            mit(gut, { 6: 0x10 }),
            mit(gut, { 0: 0x0d }),
            'zz'.repeat(66),
            `${gut}0`,
            undefined,
            null,
            42,
        ];
        for (const e of fremd) {
            expect(lies(e), String(e)).to.deep.equal(leer(4));
        }
    });

    it('unplausible Stufe: dieser Platz und die Anzahl bleiben leer', () => {
        for (const v of [10, 17, 100, 103, 110, 220, 255]) {
            const r = lies(mit(KMDA[0][1], { 11: v }));
            expect(r.plaetze[1], String(v)).to.deep.equal({ stufe: null, booster: null, minuten: null });
            expect(r.plaetze[0].stufe).to.equal(1);
            expect(r.aktiv).to.equal(null);
        }
    });

    it('nie ein falsches "kein Booster": ungemessene Booster-Bits bleiben leer', () => {
        for (const [stufe, info] of [
            [9, 0x88],
            [9, 0xc8],
            [5, 0x48],
            [0, 0x48],
        ]) {
            const r = lies(mit(KMDA[2][1], { 8: stufe, 9: info }));
            expect(r.plaetze[0].booster, `${stufe}/${info}`).to.equal(null);
            expect(r.plaetze[0].stufe).to.equal(stufe);
        }
    });
});

describe('Kochfeld KM7678: nachgebaut nach Issue #42', () => {
    const km = s => kochfeld.lesen(s, 'KM7678', 27);

    it('ein Topf: Stufe 5, Timer 12 min, Stufe 9, Booster', () => {
        expect(km(km7678([[5, 0x08, 0, 0]])).plaetze[0]).to.deep.equal({ stufe: 5, booster: false, minuten: 0 });
        expect(km(km7678([[5, 0x08, 12, 12]])).plaetze[0]).to.deep.equal({ stufe: 5, booster: false, minuten: 12 });
        expect(km(km7678([[9, 0x08, 0, 0]])).plaetze[0]).to.deep.equal({ stufe: 9, booster: false, minuten: 0 });
        expect(km(km7678([[9, 0x48, 11, 11]])).plaetze[0]).to.deep.equal({ stufe: 9, booster: true, minuten: 11 });
    });

    it('zwei Toepfe: 360 in PlateRemainingMinutes ist 6 min (Stunden und Minuten vertauscht)', () => {
        const r = km(km7678([[3, 0x08, 0, 0], [6, 0x08, 6, 360]]));
        expect(r.aktiv).to.equal(2);
        expect(r.plaetze.map(p => p.stufe)).to.deep.equal([3, 6, 0, 0, 0, 0]);
        expect(r.plaetze[1].minuten).to.equal(6);
        // 360 = 6 h * 60; vertauschte Bytes waeren 0x0600 = 1536
        expect(6 * 60).to.equal(360);
        expect(Buffer.from([6, 0]).readUInt16BE(0)).to.equal(1536);
    });

    it('ab einer Stunde nur, wenn PlateRemainingMinutes dazu passt', () => {
        const eine = (prm, bytes = { 29: 1 }) => km(km7678([[5, 0x08, 30, prm]], { bytes })).plaetze[0].minuten;
        expect(eine(90)).to.equal(90);
        expect(eine(30 * 60 + 1)).to.equal(90);
        expect(eine(12)).to.equal(null);
        expect(eine(0)).to.equal(null);
    });

    it('Timer unklar: leer statt 0', () => {
        // PlateRemainingMinutes sagt "laeuft", die Bytes sagen 0
        expect(km(km7678([[5, 0x08, 0, 12]])).plaetze[0].minuten).to.equal(null);
        // unbekannte Zeitart in den oberen zwei Bits, 60 und mehr Minuten
        for (const v of [0x40 | 5, 0x80 | 5, 60, 255]) {
            expect(km(km7678([[5, 0x08, v, 5]])).plaetze[0].minuten, String(v)).to.equal(null);
        }
    });

    it('unbekannte Laenge oder fremdes Byte 0: nur die Stufe aus PlateStep, Booster und Timer leer', () => {
        for (const o of [{ laenge: 105 }, { laenge: 20 }, { laenge: 0 }, { bytes: { 0: 0x01 } }]) {
            const r = km(km7678([[9, 0x48, 12, 12]], o));
            expect(r.aktiv).to.equal(1);
            expect(r.plaetze[0], JSON.stringify(o)).to.deep.equal({ stufe: 9, booster: null, minuten: null });
        }
    });

    it('PlateStep und ExtendedState widersprechen sich, oder PlateStep ist fremd: alles leer', () => {
        const s = km7678([[5, 0x08, 0, 0]]);
        for (const PlateStep of [[4, 0, 0, 0, 0, 0], [5, 0, 0, 0], [], undefined, '5']) {
            expect(km({ ...s, PlateStep }), JSON.stringify(PlateStep)).to.deep.equal(leer(6));
        }
    });
});

describe('Kochfeld: Datenpunkte', () => {
    it('KMDA7876 mit Lage, KM7678 nur mit Nummer; nur lesend und ohne Vorgabewert', async () => {
        const k = await geraet('KMDA7876', 27);
        const namenK = [1, 2, 3, 4].map(n => k.objekte[`${ID}.state.plate${n}Step`].common.name.de);
        expect(namenK).to.deep.equal([
            'Links vorne: Stufe',
            'Links hinten: Stufe',
            'Rechts hinten: Stufe',
            'Rechts vorne: Stufe',
        ]);
        expect(plattenObjekte(k)).to.have.length(4 * 3 + 1);
        const m = await geraet('KM7678', 27);
        expect(plattenObjekte(m)).to.have.length(6 * 3 + 1);
        for (let n = 1; n <= 6; n++) {
            expect(m.objekte[`${ID}.state.plate${n}Step`].common.name.de).to.equal(`Platz ${n}: Stufe`);
        }
        for (const a of [k, m]) {
            for (const id of plattenObjekte(a)) {
                expect(id).to.match(/\.state\./);
                expect(a.objekte[id].common, id).to.include({ read: true, write: false });
                expect(a.objekte[id].common, id).to.not.have.property('def');
            }
        }
        expect(JSON.stringify(m.objekte)).to.not.match(/Links|Rechts|Front left/);
    });

    it('Namen in allen elf Sprachen, auf Wunsch nur englisch', async () => {
        for (const t of ['KMDA7876', 'KM7678']) {
            const a = await geraet(t, 27);
            const funde = plattenObjekte(a).flatMap(id => pruefe(id, t, a.objekte[id].common.name));
            // "Booster" ist Mieles Begriff und bleibt in vielen Sprachen gleich
            expect(funde.filter(f => !/Booster/.test(f)), funde.join('\n')).to.deep.equal([]);
            expect(Object.keys(a.objekte[`${ID}.state.platesActive`].common.name)).to.have.members(SPRACHEN);
        }
        const en = await geraet('KM7678', 27, false);
        expect(en.objekte[`${ID}.state.plate2Step`].common.name).to.equal('Place 2: level');
    });

    it('andere Modelle und Geraetearten bekommen nichts', async () => {
        for (const [t, art] of [
            ['KM7576', 27],
            ['KM76780', 27],
            ['KMDA7634', 27],
            ['KMDA9999', 27],
            ['', 27],
            ['KM7678', 12],
            ['KMDA7876', 18],
            ['DA 3598', 18],
            ['WCR860', 1],
            ['H7460BP', 12],
            ['DGM7440', 16],
            ['G7565', 7],
        ]) {
            const a = await geraet(t, art);
            await a.applyState(ID, { ...km7678([[5, 0x08, 12, 12]]), Status: 1 });
            expect(plattenObjekte(a), `${t}/${art}`).to.deep.equal([]);
            expect(Object.keys(a.zustaende).filter(id => /plate/i.test(id)), `${t}/${art}`).to.deep.equal([]);
        }
    });

    it('applyState schreibt die Werte; nichts davon heisst Restwaerme oder Laufzeit', async () => {
        const a = await geraet('KM7678 000111111111', 27);
        await a.applyState(ID, km7678([[9, 0x48, 12, 12], [6, 0x08, 6, 360]]));
        expect(wert(a, 'platesActive')).to.equal(2);
        expect(wert(a, 'plate1Step')).to.equal(9);
        expect(wert(a, 'plate1Booster')).to.equal(true);
        expect(wert(a, 'plate1RemainingMinutes')).to.equal(12);
        expect(wert(a, 'plate2Booster')).to.equal(false);
        expect(wert(a, 'plate2RemainingMinutes')).to.equal(6);
        expect(wert(a, 'plate6Step')).to.equal(0);
        expect(plattenObjekte(a).join()).to.not.match(/heat|elapsed|pot/i);
        expect(a.zustaende[`${ID}.state.plate1Step`].ack).to.equal(true);
    });

    it('unlesbar von Anfang an: nichts geschrieben; spaeter unlesbar: alter Wert wird geleert', async () => {
        const a = await geraet('KMDA7876', 27);
        await a.applyState(ID, { Status: 1, ExtendedState: 'FF' });
        expect(Object.keys(a.zustaende).filter(id => /plate/i.test(id))).to.deep.equal([]);
        await a.applyState(ID, { Status: 5, ExtendedState: KMDA[2][1] });
        expect(wert(a, 'plate1Booster')).to.equal(true);
        await a.applyState(ID, { Status: 5 });
        expect(wert(a, 'plate1Booster')).to.equal(null);
        expect(wert(a, 'plate1Step')).to.equal(null);
        expect(wert(a, 'platesActive')).to.equal(null);
    });

    it('die Luefterstufe des KMDA7876 kommt weiter an', async () => {
        const a = await geraet('KMDA7876', 27);
        await a.applyState(ID, { Status: 5, ExtendedState: NUR_LUEFTER[1] });
        expect(wert(a, 'ventilationStep')).to.equal(2);
        expect(wert(a, 'platesActive')).to.equal(0);
    });
});

describe('Dunstabzug: Phasentexte (Issue #40)', () => {
    const text = (v, ctx) =>
        objdef.STATE_FIELDS.ProgramPhase.decode(v, { deviceType: 18, ...ctx }).find(p => p.sub === 'programPhaseText')
            .val;

    it('4608 und 4609 auf Deutsch, Englisch und in den uebrigen neun Sprachen', () => {
        expect(text(4608, {})).to.equal('Lüfter aus');
        expect(text(4609, {})).to.equal('Lüfter läuft');
        expect(text(4608, { german: false })).to.equal('Fan off');
        expect(text(4609, { german: false })).to.equal('Fan running');
        for (const code of [4608, 4609]) {
            const alle = Object.fromEntries(SPRACHEN.map(sp => [sp, text(code, { sprache: sp })]));
            expect(pruefe('phase', String(code), alle)).to.deep.equal([]);
            expect(new Set(Object.values(alle)).size, String(code)).to.equal(SPRACHEN.length);
        }
    });

    it('andere Phasen und Programme bleiben eine Nummer, andere Geraetearten unberuehrt', () => {
        expect(text(4610, {})).to.equal('Phase 4610');
        expect(objdef.STATE_FIELDS.ProgramID.decode(7, { deviceType: 18 })[1].val).to.equal('Programm 7');
        expect(text(4608, { deviceType: 7 })).to.equal('Phase 4608');
        // ohne Programmtabelle bleibt die Geraetekarte beim Textdatenpunkt
        expect(werte.werteTabelle('program', 'de', 18)).to.equal(null);
        expect(objdef.zustandsTexte('programPhase', 18, true)).to.deep.equal({
            4608: 'Lüfter aus',
            4609: 'Lüfter läuft',
        });
    });
});
