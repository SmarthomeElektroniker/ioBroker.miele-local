'use strict';

/*
 * Zyklusbuchung (22.12.2026).
 *
 * 1. Merlin123, Log vom 19.12.2026 (Trockner TE100CWP): Ende 10:32:59 (Status 7), 10:33:59 Status 3,
 *    10:36:01 wieder Status 5. Der zweite Start lag in der Karenzzeit, der Adapter hielt ihn fuer die
 *    Fortsetzung - der erste Lauf wurde nie gebucht.
 * 2. Eigene Spuelmaschine G5840, 20.12.2026: "Eco, 1.1 kWh, 11 l" bei Geraetezaehler 500 Wh/8 l. Das
 *    waren die Werte des Intensiv-Laufs davor. Der Wiederaufnahme-Zweig (Geraet meldet beim ersten
 *    Blick schon 1 Minute) merkte sich den Eco-Stand beim Start nicht.
 */

const { expect } = require('chai');
const { attrappe } = require('./lib/adapterattrappe');

const ID = '000144444444';
const MIN = 60_000;

describe('Zyklusbuchung', () => {
    const echt = Date.now;
    let jetzt;
    beforeEach(() => {
        jetzt = new Date(2026, 11, 19, 8, 0, 0).getTime();
        Date.now = () => jetzt;
    });
    afterEach(() => {
        Date.now = echt;
    });

    function geraet() {
        const a = attrappe({ cycleHistory: true });
        a.devices[ID] = { deviceType: 2, techType: 'TE100CWP' };
        a.gebucht = [];
        a.ensureHistoryObjects = async () => {};
        a.zaehlerStand = async () => null;
        a.kontextZaehlerStand = async () => null;
        a.kontextVerbrauchBuchen = async () => {};
        a.appendCycle = async (_id, e) => a.gebucht.push(e);
        a.sammlungAufnehmen = async () => {};
        a.programm = 'Baumwolle';
        a.melde = async (status, minuten = 0, gelaufen = 0) => {
            jetzt += minuten * MIN;
            a.zustaende[`${ID}.state.elapsedMinutes`] = { val: gelaufen };
            a.zustaende[`${ID}.state.programText`] = { val: a.programm };
            await a.trackCycle(ID, status);
        };
        return a;
    }

    it('neues Programm 3 min nach dem Ende (7 -> 3 -> 5): beide Laeufe werden gebucht', async () => {
        const a = geraet();
        await a.melde(1);
        await a.melde(5, 1);
        await a.melde(5, 122);
        await a.melde(7, 1);
        const ende1 = jetzt;
        await a.melde(3, 1);
        await a.melde(5, 1);
        const start2 = jetzt;
        expect(a.gebucht).to.have.length(1);
        expect(a.gebucht[0].ende).to.equal(ende1);
        expect(a.gebucht[0].dauerS).to.equal(123 * 60);
        await a.melde(5, 88);
        await a.melde(7, 1);
        await a.melde(1, 4);
        expect(a.gebucht).to.have.length(2);
        expect(a.gebucht[1].start).to.equal(start2);
        expect(a.gebucht[1].dauerS).to.equal(89 * 60);
    });

    it('Aussetzer "Aus" mitten im Programm (5 -> 1 -> 5) bleibt EIN Lauf', async () => {
        const a = geraet();
        await a.melde(1);
        await a.melde(5, 1);
        await a.melde(5, 60);
        await a.melde(1, 1);
        await a.melde(5, 1);
        await a.melde(5, 30);
        await a.melde(7, 1);
        await a.melde(1, 4);
        expect(a.gebucht).to.have.length(1);
        expect(a.gebucht[0].dauerS).to.equal(93 * 60);
    });

    it('nur kurz Status 7 ohne neue Programmwahl (5 -> 7 -> 5) bleibt EIN Lauf', async () => {
        const a = geraet();
        await a.melde(5);
        await a.melde(5, 60);
        await a.melde(7, 1);
        await a.melde(5, 1);
        await a.melde(1, 10);
        await a.melde(1, 4);
        expect(a.gebucht).to.have.length(1);
    });

    describe('Eco-Werte des vorigen Programms', () => {
        const eco = (a, kwh, l) => {
            a.zustaende[`${ID}.eco.energy`] = { val: kwh };
            a.zustaende[`${ID}.eco.water`] = { val: l };
        };

        it('Geraet meldet beim ersten Blick schon 1 Minute: alter Stand zaehlt nicht', async () => {
            const a = geraet();
            eco(a, 1.1, 11);
            await a.melde(1);
            await a.melde(5, 1, 1);
            await a.melde(5, 230, 231);
            await a.melde(7, 1);
            await a.melde(1, 4);
            expect(a.gebucht[0].energyKwh).to.equal(null);
            expect(a.gebucht[0].waterL).to.equal(null);
        });

        it('geaenderter Wert zaehlt', async () => {
            const a = geraet();
            eco(a, 1.1, 11);
            await a.melde(1);
            await a.melde(5, 1, 1);
            eco(a, 0.5, 8);
            await a.melde(7, 230);
            await a.melde(1, 4);
            expect(a.gebucht[0]).to.include({ energyKwh: 0.5, waterL: 8 });
        });

        it('Geraet meldet seinen alten Wert erneut, eco.energy kam zwischendurch vom Zaehler (WCR860, 19.12.)', async () => {
            const a = geraet();
            a.devices[ID].ecoEnergieRoh = 2.58;
            eco(a, 0.216, 29);
            await a.melde(1);
            await a.melde(5, 1);
            eco(a, 2.58, 0);
            await a.melde(7, 40);
            await a.melde(1, 4);
            expect(a.gebucht[0].energyKwh).to.equal(null);
        });

        it('0 l vom Durchflussfeld, aber 29 l auf dem Geraetezaehler: der Zaehler gilt', async () => {
            const a = attrappe();
            a.ensureEcoObjects = async () => {};
            a.kontextZaehlerStand = async () => ({ energieWh: 1250, wasserL: 529, zeit: jetzt });
            const e = { energyKwh: 0.3, waterL: 0 };
            await a.kontextVerbrauchBuchen(ID, {}, { kontextStart: { energieWh: 1000, wasserL: 500 } }, e);
            expect(e).to.include({ energyKwh: 0.3, waterL: 29 });
        });

        it('Adapterneustart mitten im Lauf: laufend gelesene Werte bleiben erhalten', async () => {
            const a = geraet();
            eco(a, 0.77, 40);
            await a.melde(5, 0, 90);
            await a.melde(7, 30);
            await a.melde(1, 4);
            expect(a.gebucht[0]).to.include({ energyKwh: 0.77, waterL: 40 });
        });

        it('Neustart mitten im Lauf, Werte aus den Lebenszaehlern: immer die des vorigen Laufs', async () => {
            const a = geraet();
            eco(a, 1.1, 11);
            a.zustaende[`${ID}.eco.source`] = { val: 'Appliance (lifetime counters 2/1585)' };
            await a.melde(5, 0, 90);
            await a.melde(7, 30);
            await a.melde(1, 4);
            expect(a.gebucht[0].energyKwh).to.equal(null);
            expect(a.gebucht[0].waterL).to.equal(null);
        });
    });
});
