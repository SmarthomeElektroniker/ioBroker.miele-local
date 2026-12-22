'use strict';

/*
 * Issue #36: Geraete per mDNS gefunden, GET /Devices/ antwortet immer mit 404 - der Adapter meldete
 * danach "No Miele devices found" und liess den Nutzer mit der Netzwerksuche allein.
 *
 * Am 22.12.2026 an drei eigenen Geraeten gelesen (WCR860 und G5840 mit EK037 04.05, H2469BP mit EK057
 * 08.37): fremde GroupID -> 404, richtige GroupID mit falschem GroupKey -> 403.
 */

const { expect } = require('chai');
const anmeldung = require('../lib/anmeldung');
const cloud = require('../lib/cloud');
const { attrappe } = require('./lib/adapterattrappe');

const EIGENE = '0123456789ABCDEF';
const fehler = status => Object.assign(new Error(`GET /Devices/ → HTTP ${status}`), { status });

describe('Abgelehnte Anmeldung (Issue #36)', () => {
    describe('gruppeVergleichen', () => {
        it('gleich, fremd, fehlt - Gross/Klein egal', () => {
            expect(anmeldung.gruppeVergleichen(EIGENE.toLowerCase(), EIGENE)).to.equal('gleich');
            expect(anmeldung.gruppeVergleichen('FEDCBA9876543210', EIGENE)).to.equal('fremd');
            expect(anmeldung.gruppeVergleichen('', EIGENE)).to.equal('fehlt');
            expect(anmeldung.gruppeVergleichen(undefined, EIGENE)).to.equal('fehlt');
        });
    });

    describe('ablehnung', () => {
        it('404 nennt die GroupID, 403 den GroupKey, anderes ist keine Ablehnung', () => {
            expect(anmeldung.ablehnung(404)).to.match(/GroupID/);
            expect(anmeldung.ablehnung(403)).to.match(/GroupKey/);
            expect(anmeldung.ablehnung(500)).to.equal(null);
            expect(anmeldung.ablehnung(undefined)).to.equal(null);
        });
        it('je nach mDNS-Ansage ein anderer Rat, nie eine GroupID im Text', () => {
            const texte = ['gleich', 'fremd', 'fehlt', undefined].map(g => anmeldung.ablehnung(404, g));
            expect(new Set(texte).size).to.equal(4);
            for (const t of texte) {
                expect(t).to.not.match(/[0-9A-F]{16}/i);
                expect(t).to.match(/sign in again|Miele app|power/i);
            }
        });
    });

    describe('Adapter', () => {
        function mitGeraet(status) {
            const a = attrappe();
            a.config.groupId = EIGENE;
            a.config.autoDiscover = false;
            a.config.ipFallbackScan = false;
            a.config.devices = [{ ip: '192.0.2.10' }];
            a.mc = {};
            a.initDevice = async () => {
                throw fehler(status);
            };
            return a;
        }
        const warnungen = a => a.zeilen.filter(z => z.stufe === 'warn').map(z => z.text);

        it('404: eine Warnung mit Ursache, bei der naechsten Suche keine zweite', async () => {
            const a = mitGeraet(404);
            await a.discoverDevices();
            await a.discoverDevices();
            expect(warnungen(a)).to.have.length(1);
            expect(warnungen(a)[0]).to.match(/192\.0\.2\.10.*404.*GroupID/);
        });
        it('Zeitueberschreitung: keine Warnung ueber Zugangsdaten', async () => {
            const a = mitGeraet(undefined);
            await a.discoverDevices();
            expect(warnungen(a)).to.deep.equal([]);
        });
        it('Schlussmeldung: "gefunden, aber abgelehnt" statt "nicht gefunden"', async () => {
            const a = mitGeraet(404);
            await a.discoverDevices();
            expect(a.nichtsGefundenText()).to.match(/refused/).and.not.match(/VLAN/);
            const b = mitGeraet(undefined);
            await b.discoverDevices();
            expect(b.nichtsGefundenText()).to.match(/VLAN/);
        });
        it('nur Geraete eines fremden Haushalts im Netz: Schlussmeldung sagt es', async () => {
            const a = mitGeraet(404);
            a.config.devices = [];
            a.fremdeGeraete = new Set(['192.0.2.20']);
            expect(a.nichtsGefundenText()).to.match(/different household/);
        });
    });

    describe('haushaltWaehlen', () => {
        const h = id => ({ groupId: id, groupKey: 'x', devices: [] });
        it('ein Haushalt: dieser', () => {
            expect(cloud.haushaltWaehlen([h('AA')], ['BB']).groupId).to.equal('AA');
        });
        it('mehrere: der, dessen GroupID die Geraete im Netz ansagen', () => {
            expect(cloud.haushaltWaehlen([h('AA'), h('BB')], ['bb']).groupId).to.equal('BB');
        });
        it('mehrere ohne Treffer: der erste, wie bisher', () => {
            expect(cloud.haushaltWaehlen([h('AA'), h('BB')], []).groupId).to.equal('AA');
        });
        it('mehrere Treffer: der mit den meisten Geraeten im Netz', () => {
            expect(cloud.haushaltWaehlen([h('AA'), h('BB')], ['AA', 'BB', 'BB']).groupId).to.equal('BB');
        });
    });
});
