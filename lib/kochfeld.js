'use strict';

/*
 * Kochfelder: Stufe, Booster und Timer-Restzeit je Platz, dazu die Zahl der eingeschalteten Plaetze.
 * NUR LESEN - geschaltet wird ein Kochfeld nie (befehle.KOCHFELD_ARTEN).
 *
 * QUELLEN. KMDA7876: 14 Rohzeilen in Issue #35. KM7678: einzelne Bytes und Felder in Issue #42. Den Aufbau
 * beschreibt ebenso ha-miele-at-lan (MIT), extended_state.py, dort aus der Miele-App abgeleitet.
 *
 *   Byte 0       05 = in Betrieb, 0D = kein Platz eingeschaltet (KMDA7876: dabei kann der Luefter laufen)
 *   Byte 6       Bit 0x10 = Stufen zaehlen halb (ha-miele-at-lan); bei beiden Geraeten nicht der Fall - ein solcher
 *                Wert wird nicht gedeutet. Deshalb passt hier auch enums.HobPlateStep nicht: 5 heisst 5, nicht 3.
 *   Byte 7       Bits 1-4 = Anzahl der Kochstellen (ha-miele-at-lan); KMDA7876 08 = vier
 *   Byte 8+3n    Stufe 0-9 von Platz n+1
 *   Byte 9+3n    Zustand; 0x40 = Booster, dabei steht die Stufe auf 9
 *   Byte 28+4n   Timer-Restzeit in Minuten; das Byte danach sind Stunden (ha-miele-at-lan, hier nicht gemessen)
 *
 * 0x08 IM ZUSTAND IST KEIN TOPF. Mit Topf steht es da und ohne Topf fehlt es - solange Byte 0 05 ist. In den Zeilen
 * "nur Luefter, ohne Kochfeld" (Byte 0 = 0D) steht es aber bei allen vier Zonen. Deshalb kein Datenpunkt.
 *
 * TIMER. PlateRemainingMinutes taugt nicht: Auf Platz 2 stand dort 360 statt 6 (Issue #42, einmal beobachtet).
 * 360 = 6 * 60 - das Geraet hat die Minuten fuer Stunden genommen; vertauschte Bytes waeren 0x0600 = 1536. Das Feld
 * dient nur als Gegenprobe. Gemessen sind Platz 1 und 2 am KM7678; fuer die Plaetze 3 bis 6 und den Timer am
 * KMDA7876 ist derselbe Abstand nur angenommen (in ha-miele-at-lan passt dazu Platz 3 eines KM8684).
 *
 * NICHT ANGEZEIGT. PlateRemainingHeat (im Betrieb gleich der Stufe, kurz nach dem Ausschalten 0 bei heissem Glas) und
 * PlateElapsedMinutes (bei zwei Toepfen gleich) sind laut Issue #42 unbrauchbar.
 *
 * LEER STATT GERATEN. Was nicht ins Bild passt, ergibt null. Ein falsches "kein Booster" oder "Stufe 0" soll nicht
 * stehen - und selbst ein richtiges heisst nicht "kalt": Warmhalten meldet ein KMDA7876 laut ha-miele-at-lan #105 als 0.
 */

const objdef = require('./objects');
const namen = require('./names');

/** Miele-Geraeteart Induktionskochfeld. */
const INDUKTION = 27;
const IN_BETRIEB = 0x05;
const KEIN_PLATZ_AN = 0x0d;
const STUFE_MAX = 9;
const HALBE_STUFEN = 0x10;
const BOOSTER_BITS = 0xc0;
const BOOSTER = 0x40;

/**
 * lagen: feste Zonen in der Reihenfolge der Bytes. Fehlen sie, ruecken die Plaetze nach und haben keine Lage.
 * laengen: 66 ist am KMDA7876 gemessen. Die Laenge am KM7678 steht nicht in Issue #42; 62 und 66 sind die Laengen,
 * die ha-miele-at-lan von diesem Modul (EK039W 02.80) kennt.
 */
const MODELLE = [
    {
        muster: /^KMDA7876(?!\d)/,
        plaetze: 4,
        lagen: ['Links vorne', 'Links hinten', 'Rechts hinten', 'Rechts vorne'],
        laengen: [66],
        stufeAusPlateStep: false,
    },
    { muster: /^KM7678(?!\d)/, plaetze: 6, lagen: null, laengen: [62, 66], stufeAusPlateStep: true },
];

/**
 * @param {unknown} techType Modell aus Ident
 * @param {unknown} deviceType Miele-Geraeteart
 * @returns {object|null} Eintrag aus MODELLE, null fuer alle anderen Geraete
 */
function modell(techType, deviceType) {
    if (Number(deviceType) !== INDUKTION) {
        return null;
    }
    const t = objdef.modellKurz(techType).replace(/\s+/g, '').toUpperCase();
    return MODELLE.find(m => m.muster.test(t)) || null;
}

/**
 * ExtendedState als Bytes, wenn es zum Modell passt.
 *
 * @param {unknown} hex Rohwert
 * @param {object} m Eintrag aus MODELLE
 * @returns {Buffer|null} Bytes oder null, wenn der Aufbau nicht bekannt ist
 */
function bytesAus(hex, m) {
    if (typeof hex !== 'string' || !/^([0-9a-f]{2})+$/i.test(hex.trim())) {
        return null;
    }
    const b = Buffer.from(hex.trim(), 'hex');
    if (!m.laengen.includes(b.length) || ![IN_BETRIEB, KEIN_PLATZ_AN].includes(b[0]) || b[6] & HALBE_STUFEN) {
        return null;
    }
    if (m.lagen && ((b[7] >> 1) & 0x0f) !== m.plaetze) {
        return null;
    }
    // "Kein Platz an" und trotzdem eine Stufe: nie beobachtet, also nicht deuten.
    for (let i = 0; b[0] === KEIN_PLATZ_AN && i < m.plaetze; i++) {
        if (b[8 + 3 * i] !== 0) {
            return null;
        }
    }
    return b;
}

/**
 * @param {number} zustand Zustandsbyte des Platzes
 * @param {number} stufe Stufe des Platzes
 * @returns {boolean|null} Booster an? null bei Kombinationen, die nicht gemessen sind
 */
function boosterAus(zustand, stufe) {
    const bits = zustand & BOOSTER_BITS;
    if (bits === 0) {
        return false;
    }
    return bits === BOOSTER && stufe === STUFE_MAX ? true : null;
}

/**
 * @param {number} minuten Byte 28+4n
 * @param {number} stunden Byte 29+4n
 * @param {unknown} gegenprobe PlateRemainingMinutes desselben Platzes
 * @returns {number|null} Restzeit in Minuten, 0 = kein Timer, null = unklar
 */
function timerAus(minuten, stunden, gegenprobe) {
    // Die oberen zwei Bits sind laut ha-miele-at-lan eine Zeitart - nicht gemessen, also nicht deuten.
    if (minuten > 59 || stunden > 23) {
        return null;
    }
    const gesamt = stunden * 60 + minuten;
    if (gesamt === 0) {
        return Number(gegenprobe) > 0 ? null : 0;
    }
    if (stunden > 0 && gegenprobe !== gesamt && gegenprobe !== minuten * 60 + stunden) {
        return null;
    }
    return gesamt;
}

/**
 * Plaetze eines Kochfelds aus /State.
 *
 * @param {Record<string, unknown>} state Antwort von /State
 * @param {unknown} techType Modell aus Ident
 * @param {unknown} deviceType Miele-Geraeteart
 * @returns {{aktiv: number|null, plaetze: {stufe: number|null, booster: boolean|null, minuten: number|null}[]}|null}
 *   null fuer andere Geraete; einzelne null = "nicht lesbar"
 */
function lesen(state, techType, deviceType) {
    const m = modell(techType, deviceType);
    if (!m) {
        return null;
    }
    const nummern = Array.from({ length: m.plaetze }, (_, i) => i);
    const b = bytesAus(state.ExtendedState, m);
    let stufen = b ? nummern.map(i => b[8 + 3 * i]) : [];
    if (m.stufeAusPlateStep) {
        // Am KM7678 steht die Stufe in PlateStep; ExtendedState muss ihr entsprechen, sonst gilt keins von beiden.
        const p = state.PlateStep;
        const passt = Array.isArray(p) && p.length === m.plaetze && (!b || nummern.every(i => p[i] === stufen[i]));
        stufen = passt ? p : [];
    }
    const plaetze = nummern.map(i => {
        const stufe = stufen[i];
        if (!Number.isInteger(stufe) || stufe < 0 || stufe > STUFE_MAX) {
            return { stufe: null, booster: null, minuten: null };
        }
        const gegenprobe = Array.isArray(state.PlateRemainingMinutes) ? state.PlateRemainingMinutes[i] : undefined;
        return {
            stufe,
            booster: b ? boosterAus(b[9 + 3 * i], stufe) : null,
            minuten: b ? timerAus(b[28 + 4 * i], b[29 + 4 * i], gegenprobe) : null,
        };
    });
    const aktiv = plaetze.some(p => p.stufe === null) ? null : plaetze.filter(p => Number(p.stufe) > 0).length;
    return { aktiv, plaetze };
}

/**
 * Dieselben Werte als Datenpunkte unter state.
 *
 * @param {Record<string, unknown>} state Antwort von /State
 * @param {unknown} techType Modell aus Ident
 * @param {unknown} deviceType Miele-Geraeteart
 * @returns {{sub: string, val: number|boolean|null}[]} leer fuer andere Geraete
 */
function werte(state, techType, deviceType) {
    const r = lesen(state, techType, deviceType);
    if (!r) {
        return [];
    }
    return [
        { sub: 'platesActive', val: r.aktiv },
        ...r.plaetze.flatMap((p, i) => [
            { sub: `plate${i + 1}Step`, val: p.stufe },
            { sub: `plate${i + 1}Booster`, val: p.booster },
            { sub: `plate${i + 1}RemainingMinutes`, val: p.minuten },
        ]),
    ];
}

/**
 * Die Objekte dazu. Absichtlich ohne common.def: Vor dem ersten lesbaren Wert soll kein "0" oder "false" dastehen.
 *
 * @param {unknown} techType Modell aus Ident
 * @param {unknown} deviceType Miele-Geraeteart
 * @param {boolean} german deutsche bzw. mehrsprachige Namen
 * @returns {{sub: string, common: object}[]} leer fuer andere Geraete
 */
function objekte(techType, deviceType, german) {
    const m = modell(techType, deviceType);
    if (!m) {
        return [];
    }
    const lesbar = { read: true, write: false };
    const aus = [
        {
            sub: 'platesActive',
            common: {
                name: namen.kochplatz(null, 'aktiv', german),
                desc: namen.beschreibung('state.platesActive', german),
                role: 'value',
                type: 'number',
                ...lesbar,
            },
        },
    ];
    for (let n = 1; n <= m.plaetze; n++) {
        const platz = m.lagen ? m.lagen[n - 1] : n;
        for (const [teil, art, mehr] of [
            ['Step', 'stufe', { role: 'value', type: 'number' }],
            ['Booster', 'booster', { role: 'indicator', type: 'boolean' }],
            ['RemainingMinutes', 'timer', { role: 'value.interval', type: 'number', unit: 'min' }],
        ]) {
            aus.push({
                sub: `plate${n}${teil}`,
                common: {
                    name: namen.kochplatz(platz, art, german),
                    desc: namen.beschreibung(`state.plate${teil}`, german),
                    ...mehr,
                    ...lesbar,
                },
            });
        }
    }
    return aus;
}

module.exports = { modell, lesen, werte, objekte };
