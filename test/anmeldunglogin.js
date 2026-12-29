'use strict';

/*
 * Login (Issue #36): beide Miele-Server nach allen Haushalten fragen, den im Netz angesagten nehmen, sonst sagen,
 * dass keiner passt. Alle Antworten sind nachgestellt - es geht keine Anfrage an Miele hinaus.
 */

const { expect } = require('chai');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const suche = require('../lib/discovery');
const cloud = require('../lib/cloud');
const schema = require('../admin/jsonConfig.json').items.tabLogin.items.fetchKey;
const { attrappe } = require('./lib/adapterattrappe');

const A = 'AAAAAAAAAAAAAAAA';
const B = 'BBBBBBBBBBBBBBBB';
const C = 'CCCCCCCCCCCCCCCC';
const EU = 'rest-eu.domestic.miele-iot.com';
const EU2 = 'rest-eu2.domestic.miele-iot.com';
const AS = 'rest-as.domestic.miele-iot.com';
const gruppe = (groupId, n = 1) => ({ groupId, groupKey: `geheim-${groupId[0]}`, devices: Array(n).fill({}) });

describe('Login: Haushalt aus beiden Miele-Servern (Issue #36)', () => {
    const echt = { request: https.request, discover: suche.discover };
    /** Host -> Haushalte, HTTP-Status oder Error */
    let server;
    let gefragt;
    /** Info-Zeilen des letzten Logins */
    let zeilen;

    beforeEach(() => {
        gefragt = [];
        https.request = (opt, antworten) => {
            const req = new EventEmitter();
            req.write = () => {};
            req.destroy = e => req.emit('error', e);
            req.end = () =>
                setImmediate(() => {
                    gefragt.push(opt.hostname);
                    const a = opt.path.endsWith('/token')
                        ? { access_token: 'zugang', refresh_token: 'neu' }
                        : server[opt.hostname];
                    if (a instanceof Error) {
                        req.emit('error', a);
                        return;
                    }
                    const res = new EventEmitter();
                    res.statusCode = typeof a === 'number' ? a : a ? 200 : 599;
                    res.headers = {};
                    antworten(res);
                    res.emit('data', Buffer.from(typeof a === 'number' ? 'stoerung' : JSON.stringify(a || null)));
                    res.emit('end');
                });
            return req;
        };
    });
    afterEach(() => {
        https.request = echt.request;
        suche.discover = echt.discover;
    });

    /** Login durchspielen; netz = angesagte Gruppen */
    async function login(netz, { config = {}, region = 'EU' } = {}) {
        suche.discover = async () => netz.map((g, i) => ({ ip: `192.0.2.${i + 1}`, port: 80, txt: { group: g } }));
        const a = attrappe(config);
        a.oauth = { s1: { state: 's1', cc: 'de', clientId: 'c', verifier: 'v' } };
        let antwort;
        a.sendTo = (von, befehl, inhalt) => (antwort = inhalt);
        await a.onMessage({
            command: 'submitRedirect',
            from: 'admin',
            callback: {},
            message: { redirectUrl: 'miele://oauth2-code/?code=x&state=s1', region },
        });
        // Der Admin setzt args in den Text der jsonConfig ein; geprueft wird, was der Nutzer liest.
        if (antwort.result) {
            expect(schema.result[antwort.result], 'Ergebnis in der jsonConfig').to.match(/%s/);
            antwort = { ...antwort, result: antwort.args[0] };
            delete antwort.args;
        }
        const alles = JSON.stringify([antwort.result, antwort.error, a.zeilen]);
        expect(alles, 'keine Werte im Text oder Log').to.not.match(/[ABC]{16}|geheim|zugang/);
        zeilen = a.zeilen.filter(z => z.stufe === 'info').map(z => z.text);
        return { ...antwort, warnungen: a.zeilen.filter(z => z.stufe === 'warn').length };
    }

    it('ein Haushalt, passt: Antwort wie bisher', async () => {
        server = { [EU]: [gruppe(A, 3)], [AS]: [] };
        const r = await login([A.toLowerCase(), A]);
        expect(r).to.deep.equal({
            native: { groupId: A, groupKey: 'geheim-A', refreshToken: 'neu', country: 'de', region: 'EU' },
            saveConfig: true,
            result: '3 device(s) found in household. GroupKey saved.',
            warnungen: 0,
        });
        expect(gefragt).to.include.members([EU, AS]);
    });

    it('ein Haushalt, kein Geraet im Netz zu sehen (Docker): Antwort wie bisher', async () => {
        server = { [EU]: [gruppe(A, 3)], [AS]: 500 };
        const r = await login([]);
        expect(r.native.groupId).to.equal(A);
        expect(r.result).to.equal('3 device(s) found in household. GroupKey saved.');
        expect(r.warnungen).to.equal(0);
    });

    it('der passende Haushalt liegt auf dem zweiten Server', async () => {
        server = { [EU]: [gruppe(A, 0)], [AS]: [gruppe(B, 2)] };
        const r = await login([B]);
        expect(r.native).to.include({ groupId: B, groupKey: 'geheim-B', region: 'AS' });
        expect(r.result).to.match(/^2 device.*1 of 2 households.*matches/);
    });

    it('Region AS eingestellt: EU ist der zweite; EU2 bleibt EU2', async () => {
        server = { [AS]: [gruppe(A)], [EU]: [gruppe(B)] };
        expect((await login([B], { region: 'AS' })).native.region).to.equal('EU');
        server = { [EU2]: [gruppe(A)], [AS]: [] };
        expect((await login([A], { region: 'EU2' })).native.region).to.equal('EU2');
    });

    it('derselbe Haushalt auf beiden Servern zaehlt einmal, der eingestellte Server gilt', async () => {
        server = { [EU]: [gruppe(A, 2)], [AS]: [gruppe(A.toLowerCase(), 5)] };
        const r = await login([A]);
        expect(r.result).to.equal('2 device(s) found in household. GroupKey saved.');
        expect(r.native.region).to.equal('EU');
    });

    it('ein Server faellt aus (HTTP-Fehler, Zeitueberschreitung, leer): der andere zaehlt', async () => {
        for (const stoerung of [500, new Error('HTTPS Timeout'), []]) {
            server = { [EU]: stoerung, [AS]: [gruppe(B)] };
            expect((await login([B])).native.groupId).to.equal(B);
            server = { [EU]: [gruppe(A)], [AS]: stoerung };
            expect((await login([A])).native.groupId).to.equal(A);
        }
    });

    it('je Haushalt eine Zeile, auch ohne GroupKey, und nie eine GroupID', async () => {
        const ohne = { groupId: B, devices: [{}, {}, {}] };
        server = { [EU]: [gruppe(A, 1), ohne], [AS]: [gruppe(C, 0)] };
        const r = await login([B, B.toLowerCase()]);
        expect(r.warnungen).to.equal(1);
        expect(zeilen.filter(z => z.startsWith('Login: household'))).to.deep.equal([
            'Login: household 1 of 3: server EU, 1 device(s), with GroupKey, announced by 0 of 2 appliance(s) in your network',
            'Login: household 2 of 3: server EU, 3 device(s), WITHOUT GroupKey, announced by 2 of 2 appliance(s) in your network',
            'Login: household 3 of 3: server AS, 0 device(s), with GroupKey, announced by 0 of 2 appliance(s) in your network',
        ]);
    });

    it('nur ein Haushalt ohne GroupKey: Fehlermeldung, die Zeile steht trotzdem im Log', async () => {
        server = { [EU]: [{ groupId: B, devices: [{}] }], [AS]: [] };
        const r = await login([]);
        expect(r.error).to.be.a('string');
        expect(r.native).to.equal(undefined);
        expect(zeilen).to.include(
            'Login: household 1 of 1: server EU, 1 device(s), WITHOUT GroupKey, no appliance found in your network to compare with',
        );
    });

    it('beide ohne Haushalt oder gestoert: Fehlermeldung, nichts gespeichert', async () => {
        server = { [EU]: [], [AS]: [] };
        expect((await login([A])).error).to.match(/No household returned/);
        server = { [EU]: [], [AS]: 503 };
        expect((await login([A])).error).to.match(/HTTP 503/);
        server = { [EU]: 500, [AS]: 503 };
        const r = await login([A]);
        expect(r.error).to.match(/HTTP 500/);
        expect(r.native).to.equal(undefined);
    });

    it('keiner passt: Anzahl, Rat und Warnung im Log', async () => {
        server = { [EU]: [gruppe(A)], [AS]: [] };
        let r = await login([C, C, C]);
        expect(r.result).to.match(/only household.*does not match the 3 appliance.*again in the Miele app/);
        expect(r.warnungen).to.equal(1);
        server = { [EU]: [gruppe(A)], [AS]: [gruppe(B)] };
        r = await login([C]);
        expect(r.result).to.match(/None of the 2 households/);
    });

    it('keiner passt und ein Server fehlt: erst spaeter wiederholen, nicht neu anlernen', async () => {
        server = { [EU]: [gruppe(A)], [AS]: 500 };
        const r = await login([C]);
        expect(r.result).to.match(/repeat the login later/).and.not.match(/set up the/);
    });

    it('keiner passt, aber der gespeicherte Schluessel passt: nicht ueberschreiben', async () => {
        server = { [EU]: [gruppe(A)], [AS]: [] };
        const r = await login([C], { config: { groupId: C, groupKey: 'alt' } });
        expect(r.native).to.equal(undefined);
        expect(r.error).to.match(/Nothing was saved/);
    });

    it('nur leere Haushalte, keiner passt (Issue #36, woupi): Land pruefen statt neu anlernen', async () => {
        server = { [EU]: [gruppe(A, 0)], [AS]: [gruppe(B, 0)] };
        const r = await login([C, C, C]);
        expect(r.result).to.match(/None of the 2 households.*country "de".*Do not set up the appliances again/);
        expect(r.warnungen).to.equal(1);
    });

    it('der Aufbau der Antwort steht im Log, Werte und Kennungen nicht', async () => {
        server = { [EU]: [{ ...gruppe(A, 1), name: 'Zuhause', '000111111111': 1 }], [AS]: { items: [], next: 'x' } };
        await login([A]);
        expect(zeilen).to.include(
            'Login: answer of server EU: list with 1 entries; fields: groupId, groupKey, devices, name, ?; no paging headers',
        );
        expect(zeilen).to.include('Login: answer of server AS: no list but fields: items, next; no paging headers');
        expect(zeilen.join()).to.not.match(/Zuhause|000111111111/);
        expect(cloud.aufbauText([], { link: 'geheim', date: 'x' })).to.match(/paging headers: link$/);
    });

    it('ohne Vergleich im Netz: der erste Haushalt mit Geraeten', () => {
        expect(cloud.haushaltBestimmen([gruppe(A, 0), gruppe(B, 1)], []).haushalt.groupId).to.equal(B);
        expect(cloud.haushaltBestimmen([gruppe(A, 0), gruppe(B, 0)], []).haushalt.groupId).to.equal(A);
    });
});
