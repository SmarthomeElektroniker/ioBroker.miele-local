'use strict';

/*
 * Push-Empfaenger im Netz sind keine Geraete (PR #38 von meistermopper), an allen drei Stellen, die suchen:
 * Start und Hintergrundsuche, Knopf "Geraete suchen", Anmeldung.
 *
 * Ohne den Filter stand der Empfaenger in info.discoveredDevices, wurde bei jeder Suche dreimal vergeblich
 * gefragt und bekam eine Warnung, die zum Stromlosmachen eines Geraets riet.
 */

const { expect } = require('chai');
const { attrappe } = require('./lib/adapterattrappe');
const { mdnsErsetzen } = require('./lib/mdnsattrappe');
const { keinGeraetWeil } = require('../lib/discovery');

const GRUPPE = 'AAAAAAAAAAAAAAAA';
const WASCHMASCHINE = { name: 'Miele WCR860', port: 80, ip: '192.0.2.1', txt: { group: GRUPPE, devicetype: '1' } };
// so sagt sich lib/push.js an - dieselbe Gruppe, Geraeteart 2 wie ein Trockner
const EMPFAENGER = {
    name: 'ioBroker 000999000001',
    port: 18082,
    ip: '192.0.2.2',
    txt: { group: GRUPPE, devicetype: '2' },
};

describe('Suche: Push-Empfaenger sind keine Geraete (PR #38)', () => {
    let zurueck = () => {};
    afterEach(() => zurueck());

    function adapter(dienste) {
        zurueck = mdnsErsetzen(dienste);
        const a = attrappe({ groupId: GRUPPE });
        a.mc = {};
        a.gefragt = [];
        a.initDevice = async f => {
            a.gefragt.push(f.ip);
            if (f.ip === EMPFAENGER.ip) {
                throw Object.assign(new Error('GET /Devices/ → HTTP 404'), { status: 404 });
            }
        };
        return a;
    }

    it('Start und Hintergrundsuche: nur das Geraet wird gefragt, keine Warnung', async () => {
        const a = adapter([WASCHMASCHINE, EMPFAENGER]);
        await a.discoverDevices();
        expect(a.gefragt).to.deep.equal(['192.0.2.1']);
        expect(a.zeilen.filter(z => z.stufe === 'warn')).to.deep.equal([]);
        expect(JSON.parse(a.zustaende['info.discoveredDevices'].val).map(d => d.ip)).to.deep.equal(['192.0.2.1']);
    });

    it('das Protokoll sagt auf debug, was aussortiert wurde - ohne die Nummer', async () => {
        const a = adapter([EMPFAENGER]);
        await a.discoverDevices();
        const zeile = a.zeilen.find(z => /skipped/.test(z.text));
        expect(zeile.stufe).to.equal('debug');
        expect(zeile.text).to.match(/"ioBroker" on port 18082.*push listener/);
        expect(zeile.text).to.not.match(/000999/);
    });

    it('ein frueher faelschlich gemeldeter Empfaenger verschwindet aus info.discoveredDevices', async () => {
        const a = adapter([EMPFAENGER]);
        a.zustaende['info.discoveredDevices'] = { val: '[{"ip":"192.0.2.2"}]', ack: true };
        await a.discoverDevices();
        expect(a.zustaende['info.discoveredDevices'].val).to.equal('[]');
    });

    it('Knopf "Geraete suchen" nennt nur das Geraet', async () => {
        const a = adapter([WASCHMASCHINE, EMPFAENGER]);
        let antwort;
        a.sendTo = (von, befehl, inhalt) => (antwort = inhalt);
        await a.onMessage({ command: 'discover', from: 'admin', callback: {}, message: {} });
        expect(antwort.devices.map(d => d.ip)).to.deep.equal(['192.0.2.1']);
        expect(antwort.result).to.equal('1 appliance(s) found: WCR860 (192.0.2.1)');
    });

    it('Anmeldung: die Gruppe eines Empfaengers zaehlt nicht als Geraet im Netz', async () => {
        const cloud = require('../lib/cloud');
        const echt = { exchangeCode: cloud.exchangeCode, alleHaushalte: cloud.alleHaushalte };
        const h = { groupId: 'BBBBBBBBBBBBBBBB', groupKey: 'x', devices: [{}], region: 'EU' };
        cloud.exchangeCode = async () => ({ access_token: 'x' });
        cloud.alleHaushalte = async () => ({ haushalte: [h], ausgefallen: [], gemeldet: [] });
        try {
            const a = adapter([EMPFAENGER]);
            a.oauth = { s1: { state: 's1', cc: 'de' } };
            let antwort;
            a.sendTo = (von, befehl, inhalt) => (antwort = inhalt);
            await a.onMessage({
                command: 'submitRedirect',
                from: 'admin',
                callback: {},
                message: { redirectUrl: 'miele://oauth2-code/?code=x&state=s1' },
            });
            expect(a.zeilen.filter(z => z.stufe === 'warn')).to.deep.equal([]);
            expect(antwort.native.groupId).to.equal(h.groupId);
        } finally {
            Object.assign(cloud, echt);
        }
    });

    describe('Regel', () => {
        const faelle = [
            ['Geraet', 'Miele WCR860', 80, {}, null],
            ['zwei gleiche Geraete', 'Miele WCR860 (2)', 80, {}, null],
            ['Geraet auf unerwartetem Port bleibt', 'Miele H7164BP', 8080, {}, null],
            ['Geraet ohne Portangabe bleibt', 'Miele G5840', undefined, {}, null],
            ['unbekannter Name auf Port 80 bleibt im Zweifel', 'Waschkeller', 80, {}, null],
            ['unbekannter Name auf anderem Port', 'Waschkeller', 18082, {}, /port 18082/],
            ['Home Assistant, auch umbenannt', 'HomeAssistant 000999000001-2', 80, {}, /push listener/],
            ['Platzhalter-Geraeteart', 'Miele X', 80, { devicetype: '2147483647' }, /push listener/],
            ['ioBroker auf Port 80 umgeleitet', 'ioBroker 000999000001', 80, {}, /push listener/],
            ['Zeitdienst', 'Miele Zeit', 80, { type: 'TimeServer' }, /time server/],
        ];
        for (const [titel, name, port, txt, soll] of faelle) {
            it(titel, () => {
                const grund = keinGeraetWeil({ name, port, txt });
                if (soll) {
                    expect(grund).to.match(soll);
                } else {
                    expect(grund).to.equal(null);
                }
            });
        }
    });
});
