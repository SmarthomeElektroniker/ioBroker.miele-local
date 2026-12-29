'use strict';

/*
 * Dunstabzug und Kuehlgeraete haben kein Programm: kein Betriebstakt, kein Verlauf - "In Betrieb" heisst dort nur "an".
 */

const { expect } = require('chai');
const { attrappe } = require('./lib/adapterattrappe');

const ID = '000111111111';

async function lauf(deviceType, folge, vorher = {}) {
    const a = attrappe({});
    a.devices[ID] = { route: ID, deviceType, protocolVersion: 4 };
    Object.assign(a.zustaende, vorher);
    const gebucht = [];
    a.appendCycle = async () => gebucht.push(1);
    a.ensureHistoryObjects = async () => gebucht.push('objekte');
    a.kontextZaehlerStand = async () => null;
    for (const Status of folge) {
        await a.applyState(ID, { Status });
    }
    return { a, gebucht, aktiv: a.devices[ID].active, offen: !!(a._cycles && a._cycles[ID]) };
}

describe('Geraete ohne Programm', () => {
    it('kein Betriebstakt, kein offener Lauf, keine Verlaufsobjekte', async () => {
        for (const art of [18, 19, 20, 21, 32, 33, 34, 68]) {
            const r = await lauf(art, [1, 5, 5, 1]);
            expect(r.gebucht, String(art)).to.deep.equal([]);
            expect((await lauf(art, [5])).aktiv, String(art)).to.equal(false);
            expect((await lauf(art, [5])).offen, String(art)).to.equal(false);
        }
    });

    it('ein von frueher offener Lauf wird geschlossen, aber nicht gebucht', async () => {
        const id = `${ID}.history.runningSince`;
        const r = await lauf(20, [5], { [id]: { val: 1700000000000, ack: true } });
        expect(r.a.zustaende[id]).to.deep.equal({ val: 0, ack: true });
        expect(r.gebucht).to.deep.equal([]);
    });

    it('Waschmaschine, Backofen und Kochfeld wie bisher', async () => {
        for (const art of [1, 12, 27]) {
            const r = await lauf(art, [5]);
            expect(r.aktiv, String(art)).to.equal(true);
            expect(r.offen, String(art)).to.equal(true);
        }
    });
});
