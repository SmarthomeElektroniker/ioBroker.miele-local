'use strict';

/*
 * Trockner TE100CWP (Merlin123, Logs vom 04. und 19.12.2026): SignalDoor steht waehrend des ganzen
 * Laufs auf true und wechselt erst beim Ausraeumen auf false - genau andersherum als bei den eigenen
 * Geraeten. state.signalDoor ("Tuer offen") zeigte dadurch stundenlang eine offene Tuer.
 */

const { expect } = require('chai');
const tuer = require('../lib/tuersignal');
const { attrappe } = require('./lib/adapterattrappe');

const ID = '000144444444';

describe('Tuersignal', () => {
    const folge = (dt, liste, start = false) => {
        let m = { umgekehrt: start, reihe: 0 };
        for (const [Status, SignalDoor] of liste) {
            m = tuer.lernen(m, dt, { Status, SignalDoor });
        }
        return m.umgekehrt;
    };

    it('Trockner in Betrieb mit SignalDoor true: nach drei Antworten umgekehrt', () => {
        expect(folge(2, [[5, true], [5, true]])).to.equal(false);
        expect(folge(2, [[5, true], [5, true], [5, true]])).to.equal(true);
    });
    it('andere Geraetearten lernen nie um (Backofen, Kuehlgeraet, Spuelmaschine, Waschmaschine)', () => {
        for (const dt of [1, 7, 12, 19, null]) {
            expect(folge(dt, Array(10).fill([5, true]))).to.equal(false);
        }
    });
    it('ausserhalb des Betriebs wird nichts gelernt', () => {
        expect(folge(2, [[1, true], [3, true], [7, true], [6, true], [9, true]])).to.equal(false);
    });
    it('ein Ausreisser kippt nichts, drei gleiche kehren zurueck', () => {
        expect(folge(2, [[5, false], [5, true]], true)).to.equal(true);
        expect(folge(2, [[5, false], [5, false], [5, false]], true)).to.equal(false);
    });

    it('Adapter: Lauf, Ausraeumen, Neustart', async () => {
        const a = attrappe({ cycleHistory: false });
        a.devices[ID] = { deviceType: 2, techType: 'TE100CWP' };
        a.leafScanBeimEinschalten = async () => {};
        a.objekte[ID] = { type: 'device', common: {}, native: {} };
        const offen = () => a.zustaende[`${ID}.state.signalDoor`].val;
        for (let i = 0; i < 3; i++) {
            await a.applyState(ID, { Status: 5, SignalDoor: true });
        }
        expect(offen()).to.equal(false);
        await a.applyState(ID, { Status: 3, SignalDoor: false });
        expect(offen()).to.equal(true);
        expect(a.objekte[ID].native.signalDoorInverted).to.equal(true);

        const b = attrappe({ cycleHistory: false });
        b.devices[ID] = { deviceType: 2 };
        b.leafScanBeimEinschalten = async () => {};
        b.objekte[ID] = a.objekte[ID];
        await b.applyState(ID, { Status: 1, SignalDoor: true });
        expect(b.zustaende[`${ID}.state.signalDoor`].val).to.equal(false);
    });
    it('Trockner mit normalem Signal: unveraendert', async () => {
        const a = attrappe({ cycleHistory: false });
        a.devices[ID] = { deviceType: 2 };
        a.leafScanBeimEinschalten = async () => {};
        for (let i = 0; i < 4; i++) {
            await a.applyState(ID, { Status: 5, SignalDoor: false });
        }
        await a.applyState(ID, { Status: 3, SignalDoor: true });
        expect(a.zustaende[`${ID}.state.signalDoor`].val).to.equal(true);
        expect(a.objekte[ID]).to.equal(undefined);
    });
});
