'use strict';

const { expect } = require('chai');
const { registerUsedResource } = require('../lib/usedResources');

/**
 * Adapter-Ersatz: zeichnet Aufrufe von registerUsedResource und Warnungen auf.
 *
 * @param {object} opt  {feature: Antwort von supportsFeature, fehler: Fehler, mit dem registerUsedResource ablehnt, ohneApi: keine Methode}
 * @returns {object} Ersatz-Adapter
 */
function adapter(opt = {}) {
    const a = {
        aufrufe: [],
        warnungen: [],
        log: { warn: m => a.warnungen.push(m) },
        supportsFeature: name => (name === 'CONTROLLER_USED_RESOURCES' ? opt.feature !== false : false),
    };
    if (!opt.ohneApi) {
        a.registerUsedResource = async (type, data) => {
            a.aufrufe.push({ type, data });
            if (opt.fehler) {
                throw opt.fehler;
            }
        };
    }
    return a;
}

describe('Belegte Ports an den js-controller melden (lib/usedResources)', () => {
    it('meldet den Port, wenn der js-controller die Liste führt', async () => {
        const a = adapter();
        const ok = await registerUsedResource(a, 'tcpPort', { port: 18082, bind: '0.0.0.0' });
        expect(ok).to.equal(true);
        expect(a.aufrufe).to.deep.equal([{ type: 'tcpPort', data: { port: 18082, bind: '0.0.0.0' } }]);
        expect(a.warnungen).to.deep.equal([]);
    });

    it('tut nichts bei einem js-controller ohne die Funktion (vor 8)', async () => {
        const a = adapter({ feature: false });
        expect(await registerUsedResource(a, 'tcpPort', { port: 8780 })).to.equal(false);
        expect(a.aufrufe).to.deep.equal([]);
        const b = adapter({ ohneApi: true });
        expect(await registerUsedResource(b, 'tcpPort', { port: 8780 })).to.equal(false);
        const c = { log: { warn: () => {} } };
        expect(await registerUsedResource(c, 'tcpPort', { port: 8780 })).to.equal(false);
    });

    it('wirft nie: eine Ablehnung des Hosts landet nur als Warnung im Log', async () => {
        const a = adapter({ fehler: new Error('Timeout exceeded') });
        const ok = await registerUsedResource(a, 'tcpPort', { port: 8780 });
        expect(ok).to.equal(false);
        expect(a.warnungen).to.have.length(1);
        expect(a.warnungen[0]).to.contain('8780').and.to.contain('Timeout exceeded');
    });
});

describe('Push-Empfänger meldet seinen Port erst, wenn er lauscht', () => {
    const net = require('node:net');
    const { MielePushListener } = require('../lib/push');

    /** @returns {Promise<number>} ein gerade freier Port */
    function freierPort() {
        return new Promise((resolve, reject) => {
            const s = net.createServer();
            s.once('error', reject);
            s.listen(0, '0.0.0.0', () => {
                const { port } = /** @type {import('node:net').AddressInfo} */ (s.address());
                s.close(() => resolve(port));
            });
        });
    }

    it('meldet tcpPort mit bind 0.0.0.0 nach dem Start', async () => {
        const a = adapter();
        const port = await freierPort();
        const push = new MielePushListener({ port, adapter: a, log: { warn: () => {}, debug: () => {} } });
        push._startHttp();
        try {
            await new Promise(r => push.server.once('listening', () => setImmediate(r)));
            await new Promise(r => setImmediate(r));
            expect(a.aufrufe).to.deep.equal([{ type: 'tcpPort', data: { port, bind: '0.0.0.0' } }]);
        } finally {
            await push.stop();
        }
    });

    it('meldet nichts, wenn der Port schon belegt ist', async () => {
        const a = adapter();
        const port = await freierPort();
        const besetzt = net.createServer();
        await new Promise(r => besetzt.listen(port, '0.0.0.0', r));
        const warnungen = [];
        const push = new MielePushListener({ port, adapter: a, log: { warn: m => warnungen.push(m), debug: () => {} } });
        push._startHttp();
        try {
            await new Promise(r => push.server.once('error', () => setImmediate(r)));
            expect(a.aufrufe).to.deep.equal([]);
            expect(warnungen.join(' ')).to.contain('EADDRINUSE');
        } finally {
            await push.stop();
            await new Promise(r => besetzt.close(r));
        }
    });
});
