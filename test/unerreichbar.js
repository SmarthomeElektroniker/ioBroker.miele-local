'use strict';

/*
 * Issue #34: info.unreachable (Rolle indicator.maintenance.unreach) neben info.connected
 * (indicator.reachable) - immer die Umkehrung, an allen Stellen, die connected schreiben.
 *
 * main.js wird mit einer Attrappe von @iobroker/adapter-core geladen; es spricht kein Geraet
 * und keine ioBroker-Datenbank an.
 */

const { expect } = require('chai');
const path = require('node:path');
const objdef = require('../lib/objects');

const ID = '000155555555';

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
    const geschrieben = [];
    a.zustaende = zustaende;
    a.geschrieben = geschrieben;
    a.namespace = 'miele-local.0';
    a.config = { germanNames: true };
    a.devices = {};
    a.log = { debug() {}, info() {}, warn() {}, error() {} };
    a.objekte = new Set();
    a.getObjectAsync = async id => (a.objekte.has(id) ? { type: 'state', common: {} } : null);
    a.getStateAsync = async id => zustaende[id] || null;
    a.setStateAsync = async (id, st) => {
        geschrieben.push(id);
        zustaende[id] = { ...st };
    };
    a.setStateChangedAsync = async (id, st) => {
        if (!zustaende[id] || zustaende[id].val !== st.val) {
            await a.setStateAsync(id, st);
        }
    };
    a.setTimeout = (f, ms) => setTimeout(f, Math.min(ms, 1));
    return a;
}

const wert = (a, sub) => (a.zustaende[`${ID}.${sub}`] || {}).val;

describe('info.unreachable (Issue #34)', () => {
    it('Objektdefinition: Rolle indicator.maintenance.unreach, boolean, Vorgabe true; connected bleibt', () => {
        const u = objdef.IDENT_FIELDS.find(f => f.sub === 'unreachable');
        const c = objdef.IDENT_FIELDS.find(f => f.sub === 'connected');
        expect(u).to.include({ role: 'indicator.maintenance.unreach', type: 'boolean', def: true });
        expect(u.path, 'kein Ident-Pfad - applyIdent muss es ueberspringen').to.equal(undefined);
        expect(c).to.include({ role: 'indicator.reachable', type: 'boolean' });
        const name = objdef.nameFor('info', 'unreachable', u.name, true);
        expect(name).to.include({ en: 'Not reachable', de: 'Nicht erreichbar' });
        expect(Object.keys(name)).to.have.length(11);
    });

    it('verbundenSetzen schreibt beide Datenpunkte, immer umgekehrt', async () => {
        const a = attrappe();
        await a.verbundenSetzen(ID, true);
        expect(wert(a, 'info.connected')).to.equal(true);
        expect(wert(a, 'info.unreachable')).to.equal(false);
        expect(a.zustaende[`${ID}.info.unreachable`].ack).to.equal(true);
        await a.verbundenSetzen(ID, false);
        expect(wert(a, 'info.connected')).to.equal(false);
        expect(wert(a, 'info.unreachable')).to.equal(true);
    });

    it('Abfrage: Antwort -> erreichbar, zwei Fehlversuche -> unerreichbar', async () => {
        const a = attrappe();
        let antwort = { Status: 1 };
        a.devices[ID] = {
            ip: '192.0.2.10',
            route: ID,
            deviceType: 2,
            api: {
                getState: async () => {
                    if (antwort instanceof Error) {
                        throw antwort;
                    }
                    return antwort;
                },
            },
        };
        a.stateRohMelden = () => {};
        a.applyState = async () => {};
        a.extendedStateDiagnose = async () => {};
        a.angebotAktualisieren = async () => {};
        a.abstandFuer = () => 30000;
        a.verbucheAbfrage = async () => {};
        await a.pollAll();
        expect(wert(a, 'info.connected')).to.equal(true);
        expect(wert(a, 'info.unreachable')).to.equal(false);

        antwort = new Error('connect EHOSTUNREACH');
        await a.pollAll();
        expect(wert(a, 'info.connected')).to.equal(false);
        expect(wert(a, 'info.unreachable')).to.equal(true);
    });

    it('beim Start nicht gefundenes Geraet: Begleiter nur, wenn das Objekt schon existiert', async () => {
        const a = attrappe();
        a.getDevicesAsync = async () => [{ _id: `miele-local.0.${ID}` }, { _id: 'miele-local.0.000177777777' }];
        a.objekte.add(`${ID}.info.connected`);
        a.objekte.add(`${ID}.info.unreachable`);
        a.objekte.add('000177777777.info.connected');
        a.zustaende[`${ID}.info.connected`] = { val: true };
        a.zustaende['000177777777.info.connected'] = { val: true };
        await a.unerreichbareMarkieren();
        expect(wert(a, 'info.connected')).to.equal(false);
        expect(wert(a, 'info.unreachable')).to.equal(true);
        expect(a.zustaende['000177777777.info.connected'].val).to.equal(false);
        expect(a.geschrieben).to.not.include('000177777777.info.unreachable');
    });
});
