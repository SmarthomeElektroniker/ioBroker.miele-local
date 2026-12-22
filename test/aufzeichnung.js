'use strict';

/*
 * Verlauf je Programm in history, influxdb oder sql (Forum 85536, deta, 19.12.2026).
 * storeState nehmen alle drei gleich an - gelesen in history 5.5.0, influxdb 5.6.0, sql 4.9.0.
 */

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const aufz = require('../lib/aufzeichnung');
const { attrappe } = require('./lib/adapterattrappe');

const ID = '000155555555';

function mitInstanzen(namen, config = {}, standard = '') {
    const a = attrappe(config);
    a.gesendet = [];
    a.getObjectViewAsync = async () => ({
        rows: namen.map(n => ({
            id: `system.adapter.${n}`,
            value: { common: { getHistory: !n.startsWith('javascript') } },
        })),
    });
    a.getForeignObjectAsync = async id =>
        id === 'system.config' ? { common: { defaultHistory: standard } } : null;
    a.getForeignStateAsync = async () => ({ val: true });
    a.sendTo = (inst, cmd, msg, cb) => {
        a.gesendet.push({ inst, cmd, msg });
        cb && cb({ success: true });
    };
    return a;
}

describe('Verlaufsinstanz', () => {
    it('Admin bietet jede Datenquelle mit getHistory an; Vorgabe bleibt history.0', () => {
        const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'admin', 'jsonConfig.json'), 'utf8'));
        const f = j.items.tabHistory.items.historyInstance;
        expect(f.adapter).to.equal('_dataSources');
        expect(f.default).to.equal('history.0');
    });

    describe('waehlen', () => {
        it('eingestellte Instanz gilt, wenn es sie gibt', () => {
            expect(aufz.waehlen('history.0', ['history.0', 'influxdb.0'], 'influxdb.0')).to.equal('history.0');
            expect(aufz.waehlen('sql.1', ['sql.1'], '')).to.equal('sql.1');
        });
        it('fehlt sie, gilt die Standard-History des Systems', () => {
            expect(aufz.waehlen('history.0', ['influxdb.0'], 'influxdb.0')).to.equal('influxdb.0');
        });
        it('fehlen beide: keine', () => {
            expect(aufz.waehlen('history.0', ['influxdb.0'], '')).to.equal('');
            expect(aufz.waehlen('history.0', [], 'sql.0')).to.equal('');
        });
    });

    const eintrag = { energyKwh: 0.5, waterL: null, dauerS: 3600, ende: 1_797_000_000_000 };

    it('schreibt die vorhandenen Werte mit dem Zeitstempel des Programmendes', async () => {
        const a = mitInstanzen(['influxdb.0'], { historyInstance: 'influxdb.0' });
        await aufz.zyklusSchreiben(a, ID, eintrag);
        expect(a.gesendet).to.deep.equal([
            {
                inst: 'influxdb.0',
                cmd: 'storeState',
                msg: {
                    id: `miele-local.0.${ID}.history.energyKwh`,
                    state: { val: 0.5, ts: eintrag.ende, ack: true },
                },
            },
            {
                inst: 'influxdb.0',
                cmd: 'storeState',
                msg: { id: `miele-local.0.${ID}.history.durationMin`, state: { val: 60, ts: eintrag.ende, ack: true } },
            },
        ]);
    });
    it('nicht installierte Instanz: nichts senden, kein Objekt anfassen, einmal melden', async () => {
        const a = mitInstanzen(['javascript.0'], { historyInstance: 'history.0' });
        await aufz.zyklusSchreiben(a, ID, eintrag);
        await aufz.zyklusSchreiben(a, ID, eintrag);
        expect(a.gesendet).to.deep.equal([]);
        expect(a.objekte).to.deep.equal({});
        expect(a.zeilen.filter(z => z.stufe === 'info' && /history\.0/.test(z.text))).to.have.length(1);
    });
    it('abgeschaltet: nichts', async () => {
        const a = mitInstanzen(['history.0'], { historyWrite: false });
        await aufz.zyklusSchreiben(a, ID, eintrag);
        expect(a.gesendet).to.deep.equal([]);
    });
    it('Instanz laeuft nicht: Hinweis, was fehlt', async () => {
        const a = mitInstanzen(['sql.0'], { historyInstance: 'sql.0' });
        a.getForeignStateAsync = async () => ({ val: false });
        await aufz.zyklusSchreiben(a, ID, eintrag);
        expect(a.gesendet).to.deep.equal([]);
        expect(a.zeilen.some(z => z.stufe === 'warn' && /sql\.0.*not running/.test(z.text))).to.equal(true);
    });
    it('Fehlerantwort (z. B. Datenbank weg) steht im Log', async () => {
        const a = mitInstanzen(['influxdb.0'], { historyInstance: 'influxdb.0' });
        a.sendTo = (_i, _c, _m, cb) => cb({ error: '1 errors happened', errors: ['connect ECONNREFUSED'] });
        await aufz.zyklusSchreiben(a, ID, eintrag);
        expect(a.zeilen.some(z => z.stufe === 'warn' && /ECONNREFUSED/.test(z.text))).to.equal(true);
    });
    it('Instanzliste nicht lesbar: die eingestellte Instanz gilt weiter', async () => {
        const a = mitInstanzen([], {});
        a.getObjectViewAsync = async () => {
            throw new Error('db');
        };
        await aufz.zyklusSchreiben(a, ID, eintrag);
        expect(a.gesendet.map(g => g.inst)).to.deep.equal(['history.0', 'history.0']);
    });
});
