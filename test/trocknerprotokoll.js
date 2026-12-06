'use strict';

/*
 * Feldbericht Merlin123 (Forum 85536, 04.12.2026): Trockner TE100CWP, xkmType leer,
 * protocolVersion 0. Jede DOP2-Adresse antwortet mit 404, ExtendedState fehlt - die einzige
 * Quelle ist /State.
 *
 * Die /State-Antworten unten stehen so im Debug-Log von 0.7.0, das er gepostet hat (nur die
 * Felder, die der Adapter auswertet; RemoteStatus weggelassen). Das Log schreibt eine Antwort
 * nur, wenn sie sich aendert. Zwischen 07:46:42 (Start, Status 5) und 09:40:56 (Ende, Status 7)
 * hat der Trockner also fast zwei Stunden lang dieselbe Antwort geliefert: Restzeit 2:35,
 * verstrichene Zeit 0:00, Phase 11000. Der Test spielt diesen Lauf im 30-s-Takt nach.
 *
 * Geprueft wird, was in 0.7.0 still stand (Restzeit, verstrichene Zeit, Fortschritt) und wie
 * die unbekannte Phase 11000 behandelt wird (Rohwert bleibt, Text "Phase 11000", einmal info).
 */

const { expect } = require('chai');
const path = require('node:path');

const ID = '000144444444';

/** [Uhrzeit, /State] aus dem Log, Ortszeit 04.12.2026 */
const PROTOKOLL = [
    [
        '06:24:21',
        {
            Status: 1,
            ProgramID: 10004,
            ProgramPhase: 11000,
            RemainingTime: [2, 24],
            StartTime: [9, 35],
            ElapsedTime: [0, 0],
        },
    ],
    [
        '06:26:26',
        {
            Status: 3,
            ProgramID: 10004,
            ProgramPhase: 11000,
            RemainingTime: [2, 24],
            StartTime: [0, 0],
            ElapsedTime: [0, 0],
        },
    ],
    [
        '06:41:33',
        {
            Status: 1,
            ProgramID: 10004,
            ProgramPhase: 11000,
            RemainingTime: [2, 24],
            StartTime: [5, 40],
            ElapsedTime: [0, 0],
        },
    ],
    [
        '07:46:11',
        {
            Status: 3,
            ProgramID: 10001,
            ProgramPhase: 11000,
            RemainingTime: [2, 29],
            StartTime: [0, 0],
            ElapsedTime: [0, 0],
        },
    ],
    [
        '07:46:42',
        {
            Status: 5,
            ProgramID: 10001,
            ProgramPhase: 11000,
            RemainingTime: [2, 35],
            StartTime: [6, 46],
            ElapsedTime: [0, 0],
        },
    ],
    [
        '09:40:56',
        {
            Status: 7,
            ProgramID: 10001,
            ProgramPhase: 11012,
            RemainingTime: [0, 0],
            StartTime: [8, 40],
            ElapsedTime: [0, 1],
        },
    ],
];

const ms = uhr => {
    const [h, m, s] = uhr.split(':').map(Number);
    return new Date(2026, 11, 4, h, m, s).getTime();
};

function adapterLaden() {
    const kern = require.resolve('@iobroker/adapter-core');
    const vorher = require.cache[kern];
    require.cache[kern] = {
        id: kern,
        filename: kern,
        loaded: true,
        exports: {
            Adapter: class {
                on() {}
            },
        },
    };
    const hauptdatei = path.join(__dirname, '..', 'main.js');
    delete require.cache[hauptdatei];
    try {
        return require(hauptdatei);
    } finally {
        if (vorher) {
            require.cache[kern] = vorher;
        } else {
            delete require.cache[kern];
        }
        delete require.cache[hauptdatei];
    }
}

function attrappe() {
    const a = adapterLaden()({});
    const zustaende = {};
    a.zustaende = zustaende;
    a.infos = [];
    a.namespace = 'miele-local.0';
    a.config = { germanNames: true, cycleHistory: false };
    a.devices = { [ID]: { deviceType: 2, techType: 'TE100CWP' } };
    a.log = { debug() {}, info: t => a.infos.push(t), warn() {}, error() {} };
    a.getStateAsync = async id => zustaende[id] || null;
    a.setStateAsync = async (id, st) => {
        zustaende[id] = { ...st };
    };
    a.setStateChangedAsync = a.setStateAsync;
    a.getObjectAsync = async () => ({ type: 'state', common: {} });
    a.leafScanBeimEinschalten = async () => {};
    a.ensureStartObjects = async () => {};
    // DOP2 beantwortet dieser Trockner ohnehin mit 404; hier wird kein Geraet angesprochen
    a.ecoSchlussstandHolen = () => {};
    a.setTimeout = () => null;
    a.clearTimeout = () => {};
    return a;
}

const wert = (a, sub) => (a.zustaende[`${ID}.${sub}`] || {}).val;

describe('Trockner TE100CWP: /State-Protokoll von Merlin123 nachgespielt', () => {
    const echt = Date.now;
    let jetzt;
    beforeEach(() => {
        Date.now = () => jetzt;
    });
    afterEach(() => {
        Date.now = echt;
    });

    /**
     * Spielt das Protokoll im 30-s-Takt ab und ruft bei den genannten Minuten nach dem Start
     * (07:46:42) pruefe(minute) auf.
     *
     * @param {object} a Adapter-Attrappe
     * @param {Record<number, Function>} pruefungen Minute nach Start -> Pruefung
     */
    async function abspielen(a, pruefungen) {
        for (let i = 0; i < PROTOKOLL.length; i++) {
            const [uhr, antwort] = PROTOKOLL[i];
            jetzt = ms(uhr);
            await a.applyState(ID, structuredClone(antwort));
            const naechste = i + 1 < PROTOKOLL.length ? ms(PROTOKOLL[i + 1][0]) : jetzt;
            // bis zur naechsten Aenderung liefert das Geraet bei jeder Abfrage dieselbe Antwort
            while (jetzt + 30_000 < naechste) {
                jetzt += 30_000;
                await a.applyState(ID, structuredClone(antwort));
                if (antwort.Status === 5) {
                    const minute = (jetzt - ms('07:46:42')) / 60_000;
                    if (pruefungen[minute]) {
                        pruefungen[minute]();
                    }
                }
            }
        }
    }

    it('Restzeit, verstrichene Zeit und Fortschritt laufen weiter; Ende setzt zurück', async () => {
        const a = attrappe();
        const gesehen = [];
        await abspielen(a, {
            // Merlin notierte die Werte nach 5 und nach 20 Minuten
            5: () => {
                gesehen.push(5);
                expect(wert(a, 'state.remainingEstimated')).to.equal(true);
                expect(wert(a, 'state.remainingMinutes')).to.equal(150);
                expect(wert(a, 'state.remainingHHMM')).to.equal('2:30');
                expect(wert(a, 'state.elapsedMinutes')).to.equal(5);
                expect(wert(a, 'state.progress')).to.be.greaterThan(0);
            },
            20: () => {
                gesehen.push(20);
                expect(wert(a, 'state.remainingMinutes')).to.equal(135);
                expect(wert(a, 'state.remainingHHMM')).to.equal('2:15');
                expect(wert(a, 'state.elapsedMinutes')).to.equal(20);
                expect(wert(a, 'state.elapsedHHMM')).to.equal('0:20');
                expect(wert(a, 'state.progress')).to.equal(13);
                expect(wert(a, 'state.estimatedEndTime')).to.equal(Date.now() + 135 * 60_000);
            },
            // kurz vor dem echten Ende (114 min) zaehlt die Schaetzung noch, nie unter 0
            110: () => {
                gesehen.push(110);
                expect(wert(a, 'state.remainingMinutes')).to.equal(45);
                expect(wert(a, 'state.elapsedMinutes')).to.equal(110);
            },
        });
        expect(gesehen).to.deep.equal([5, 20, 110]);
        // genau eine Meldung "steht still" fuer diesen Lauf
        expect(a.infos.filter(t => /remaining time stands still at 2:35/.test(t))).to.have.length(1);

        // Programmende: Geraetewerte gelten wieder, Schaetzung aus
        expect(wert(a, 'state.status')).to.equal(7);
        expect(wert(a, 'state.remainingEstimated')).to.equal(false);
        expect(wert(a, 'state.remainingMinutes')).to.equal(0);
        expect(wert(a, 'state.progress')).to.equal(0);
        expect(wert(a, 'state.programPhase')).to.equal(11012);
        expect(wert(a, 'state.programPhaseText')).to.equal('Ende');
    });

    it('Phase 11000: Rohwert bleibt, Text "Phase 11000", genau eine info-Meldung', async () => {
        const a = attrappe();
        jetzt = ms('07:46:42');
        for (let i = 0; i < 10; i++) {
            await a.applyState(ID, structuredClone(PROTOKOLL[4][1]));
            jetzt += 30_000;
        }
        expect(wert(a, 'state.programPhase')).to.equal(11000);
        expect(wert(a, 'state.programPhaseText')).to.equal('Phase 11000');
        const meldungen = a.infos.filter(t => /programme phase 11000 is not in any known/.test(t));
        expect(meldungen).to.have.length(1);
        expect(meldungen[0]).to.include('device type 2');
        // keine Seriennummer im Log
        expect(meldungen[0]).not.to.include(ID);

        // bekannte Phase: keine Meldung
        await a.applyState(ID, structuredClone(PROTOKOLL[5][1]));
        expect(a.infos.filter(t => /programme phase 11012/.test(t))).to.have.length(0);
    });
});

describe('enums.phaseUnbekannt', () => {
    const enums = require('../lib/enums');

    it('erkennt unbekannte Phasen nur bei Geräten mit Phasentabelle', () => {
        expect(enums.phaseUnbekannt(2, 11000)).to.equal(true);
        expect(enums.phaseUnbekannt(2, 11012)).to.equal(false);
        expect(enums.phaseUnbekannt(2, 0)).to.equal(false);
        expect(enums.phaseUnbekannt(2, 65535)).to.equal(false);
        // unbekannter Geraetetyp, fehlender oder nicht numerischer Wert: keine Aussage
        expect(enums.phaseUnbekannt(999, 11000)).to.equal(false);
        expect(enums.phaseUnbekannt(null, 11000)).to.equal(false);
        expect(enums.phaseUnbekannt(2, undefined)).to.equal(false);
        expect(enums.phaseUnbekannt(2, '11000')).to.equal(false);
    });

    it('Phasen aus Home Assistant (dev, Dezember 2026) nachgetragen', () => {
        expect(enums.phaseText(2, 525)).to.equal('hygiene_drying');
        expect(enums.phaseText(1, 11052)).to.equal('paused');
        expect(enums.phaseText(1, 11053)).to.equal('cancelled');
    });
});
