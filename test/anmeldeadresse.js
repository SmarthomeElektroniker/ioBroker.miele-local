'use strict';

/*
 * Polen und Italien haben bei Miele eine eigene Anmeldeadresse; auf der alten erschien nur eine Fehlerseite
 * (29.12.2026 abgefragt, ohne Konto). Alle Antworten sind nachgestellt.
 */

const { expect } = require('chai');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const cloud = require('../lib/cloud');
const { attrappe } = require('./lib/adapterattrappe');

const PL = 'https://api.miele.com/v1/ciam/oidc/op/kennung';
const land = basis => ({
    ciam: { endpoints: [{ type: 'authorize', uri: `${basis}/authorize` }, { type: 'token', uri: `${basis}/token` }] },
});

describe('Anmeldeadresse je Land', () => {
    const echt = https.request;
    let gefragt;
    let antwort;
    beforeEach(() => {
        gefragt = [];
        https.request = (opt, cb) => {
            const req = new EventEmitter();
            req.write = () => {};
            req.end = () =>
                setImmediate(() => {
                    gefragt.push(`${opt.hostname}${opt.path}`);
                    if (antwort instanceof Error) return req.emit('error', antwort);
                    const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {} });
                    cb(res);
                    res.emit('data', Buffer.from(typeof antwort === 'string' ? antwort : JSON.stringify(antwort)));
                    res.emit('end');
                });
            return req;
        };
    });
    afterEach(() => (https.request = echt));

    async function loginSeite(country) {
        const a = attrappe({});
        a.oauth = {};
        let r;
        a.sendTo = (von, befehl, inhalt) => (r = inhalt);
        await a.onMessage({ command: 'getAuthUrl', from: 'admin', callback: {}, message: { country } });
        return { url: r.openUrl, challenge: Object.values(a.oauth)[0] };
    }

    it('eigene Adresse: Anmeldeseite und Token-Abruf gehen dorthin', async () => {
        antwort = land(PL);
        const { url, challenge } = await loginSeite('pl');
        expect(gefragt).to.deep.equal(['rest-eu.domestic.miele-iot.com/V3/Locales?org=PL']);
        expect(url.split('?')[0]).to.equal(`${PL}/authorize`);
        expect(new URL(url).searchParams.get('client_id')).to.equal(cloud.CONSUMER_CLIENT_IDS.pl);
        antwort = { access_token: 'x' };
        await cloud.exchangeCode(challenge, 'code');
        expect(gefragt[1]).to.equal('api.miele.com/v1/ciam/oidc/op/kennung/token');
    });

    it('Standardadresse, Stoerung, unbrauchbare oder fremde Antwort: alles wie bisher', async () => {
        for (const a of [
            land('https://prod.map.miele-iot.com/de'),
            new Error('ETIMEDOUT'),
            'kein JSON',
            [],
            {},
            land('https://miele.com.example.org/op'),
            land('http://api.miele.com/op'),
        ]) {
            antwort = a;
            const { url, challenge } = await loginSeite('de');
            expect(url.split('?')[0]).to.equal('https://prod.map.miele-iot.com/de/authorize');
            antwort = { access_token: 'x' };
            await cloud.exchangeCode(challenge, 'code');
            expect(gefragt.pop()).to.equal('prod.map.miele-iot.com/de/token');
        }
    });
});
