'use strict';

/* Review-Altbefunde vom 18.12.2026: Abfrageschleife, Ueberlappung, Loeschen mit custom, Metadaten. */

const { expect } = require('chai');
const enums = require('../lib/enums');
const objdef = require('../lib/objects');
const io = require('../io-package.json');
const { attrappe } = require('./lib/adapterattrappe');

const ID = '000155555555';
const pause = ms => new Promise(r => setTimeout(r, ms));

describe('Robustheit', () => {
    it('ein Fehler in pollAll beendet die Abfrageschleife nicht', async () => {
        const a = attrappe();
        let laeufe = 0;
        a.pollAll = async () => {
            laeufe++;
            if (laeufe >= 3) {
                a.stopping = true;
            }
            throw new Error('DB closed');
        };
        a.schedulePoll(true);
        await pause(60);
        expect(laeufe).to.equal(3);
    });

    it('pollEco laeuft nie doppelt', async () => {
        const a = attrappe();
        let offen = 0;
        let hoechstens = 0;
        a.devices[ID] = { deviceType: 1 };
        a._ecoErkundet = {};
        a.ecoAbfragenSinnvoll = () => true;
        a.kontextAbfragen = async () => {
            offen++;
            hoechstens = Math.max(hoechstens, offen);
            await pause(5);
            offen--;
        };
        a._ecoAbsagen = { [ID]: 3 };
        await Promise.all([a.pollEco(), a.pollEco(), a.pollEco()]);
        expect(hoechstens).to.equal(1);
        await a.pollEco();
        expect(hoechstens).to.equal(1);
    });

    it('leere Eco-Datenpunkte mit custom-Einstellung (History) bleiben stehen', async () => {
        const a = attrappe();
        a.getAdapterObjectsAsync = async () =>
            Object.fromEntries(Object.entries(a.objekte).map(([k, v]) => [`miele-local.0.${k}`, v]));
        a.objekte[`${ID}.eco`] = { type: 'channel' };
        a.objekte[`${ID}.eco.energy`] = { type: 'state', common: { custom: { 'influxdb.0': { enabled: true } } } };
        a.objekte[`${ID}.eco.water`] = { type: 'state', common: {} };
        await a.removeEcoObjects(ID);
        expect(Object.keys(a.objekte)).to.have.members([`${ID}.eco`, `${ID}.eco.energy`]);
    });

    it('dataSource passt zum Regelbetrieb (Abfrage, Push ist aus)', () => {
        expect(io.native.usePush).to.equal(false);
        expect(io.common.dataSource).to.equal('poll');
    });

    it('Programm 123 = Dunkles/Jeans (Cloud-Klartext WWD660, WWF664); 24 bleibt Jeans, 50 Dunkles', () => {
        expect(enums.programText(1, 123)).to.equal('dark_jeans');
        const text = id =>
            objdef.STATE_FIELDS.ProgramID.decode(id, { deviceType: 1, german: true }).find(p => p.sub === 'programText')
                .val;
        expect([text(123), text(24), text(50)]).to.deep.equal(['Dunkles/Jeans', 'Jeans', 'Dunkles']);
    });
});
